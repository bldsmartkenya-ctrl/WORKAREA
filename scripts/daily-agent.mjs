/**
 * BuildSmart Systems - Autonomous Daily Agent Script
 * Runs daily at 04:00 UTC / 07:00 AM EAT via GitHub Actions cron
 * Powers: Keep-Alive health audit, Daily Brief generation, Social media queue,
 * Keeper audit & risk guard, GitHub data push
 * 
 * Requires: NVIDIA_API_KEY GitHub Secret
 */

import { createWriteStream, mkdirSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import { execSync } from 'child_process';
import { writeFile } from 'fs/promises';

// ===== CONFIGURATION =====
const NVIDIA_API_KEY = process.env.NVIDIA_API_KEY;
if (!NVIDIA_API_KEY) {
  console.error('❌ NVIDIA_API_KEY environment variable not set');
  process.exit(1);
}

const RENDER_HEALTH_URL = 'https://global-auditor-api.onrender.com/health';
const NIM_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';

// ===== HELPER: Call NVIDIA NIM =====
async function callNIM(prompt, systemMessage = '') {
  const payload = {
    model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
    stream: false,
    messages: []
  };
  
  if (systemMessage) {
    payload.messages.push({ role: 'system', content: systemMessage });
  }
  payload.messages.push({ role: 'user', content: prompt });

  const response = await fetch(NIM_ENDPOINT, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${NVIDIA_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`NIM API error ${response.status}: ${errText}`);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content || JSON.stringify(data);
}

// ===== HELPER: Save JSON to file =====
function saveJSONFile(filePath, data) {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  writeFileSync(filePath, JSON.stringify(data, null, 2));
  console.log(`✅ Saved: ${filePath}`);
}

// ===== 1. RENDER Health Audit & Keep-Alive =====
async function renderHealthAudit() {
  console.log('=== 1. Render Health Audit & Keep-Alive ===');
  try {
    const startTime = Date.now();
    const response = await fetch(RENDER_HEALTH_URL);
    const latency = Date.now() - startTime;
    const status = response.status;
    const json = await response.json();
    
    console.log(`Render Status: ${status}`);
    console.log(`Latency: ${latency}ms`);
    console.log(`Response: ${JSON.stringify(json).substring(0, 200)}...`);
    
    // Save health check result
    saveJSONFile('data/render-health.json', {
      timestamp: new Date().toISOString(),
      status,
      latency_ms: latency,
      response: json
    });
    
    return { status, latency, json };
  } catch (error) {
    console.error(`❌ Render health check failed: ${error.message}`);
    saveJSONFile('data/render-health.json', {
      timestamp: new Date().toISOString(),
      status: 0,
      latency_ms: 0,
      error: error.message
    });
    return { status: 0, latency: 0, error: error.message };
  }
}

// ===== 2. Generate Executive Daily Brief =====
async function generateDailyBrief() {
  console.log('\n=== 2. Generate Executive Daily Brief ===');
  
  const prompt = `You are an executive assistant for BuildSmart Systems Principal Alex Mwangi. Generate a 07:00 AM EAT Daily Brief covering our 5 platforms (BuildSmart Kenya, GariSmart, Freight & Clearing, ShambaShield, LeaseShield) and KES growth priorities. Include KES 500 single audit pricing, KES 8k-15k trial bundle, KES 10k funnel activation, and KES 2,000/mo care plan status. Output as JSON with keys: title, summary, kes_priorities (array of strings).`;
  
  try {
    const briefText = await callNIM(prompt, 'You are BuildSmart Systems executive brief generator. Output ONLY valid JSON.');
    
    // Try to parse JSON from the response
    let briefData;
    try {
      // Extract JSON if wrapped in text
      const jsonMatch = briefText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        briefData = JSON.parse(jsonMatch[0]);
      } else {
        briefData = JSON.parse(briefText);
      }
    } catch (e) {
      console.warn('⚠️ Could not parse brief as JSON, using raw text');
      briefData = { raw_brief: briefText, title: 'Daily Brief', summary: briefText.substring(0, 500), kes_priorities: [] };
    }
    
    console.log('Daily Brief generated successfully');
    console.log(`Title: ${briefData.title || 'N/A'}`);
    console.log(`Summary length: ${briefData.summary ? briefData.summary.length : 0} chars`);
    console.log(`KES Priorities: ${briefData.kes_priorities?.length || 0} items`);
    
    saveJSONFile('data/daily-brief.json', {
      ...briefData,
      timestamp: new Date().toISOString()
    });
    
    return briefData;
  } catch (error) {
    console.error(`❌ Daily brief generation failed: ${error.message}`);
    saveJSONFile('data/daily-brief.json', {
      title: 'Daily Brief',
      summary: `Failed to generate brief: ${error.message}`,
      kes_priorities: [],
      timestamp: new Date().toISOString(),
      generation_error: error.message
    });
    return { title: 'Daily Brief', summary: `Error: ${error.message}`, kes_priorities: [] };
  }
}

// ===== 3. Generate Kenyan Social Media Posts =====
async function generateSocialQueue() {
  console.log('\n=== 3. Generate Kenyan Social Media Posts ===');
  
  const prompt = `Generate ready-to-publish Kenyan social media posts for BuildSmart Systems (Alex Mwangi) covering all 5 platforms (BuildSmart Kenya, GariSmart, Freight & Clearing, ShambaShield, LeaseShield). Posts should be optimized for: X/Twitter (280 chars max), LinkedIn (300 words max), WhatsApp Status (short update). Output as JSON with keys: x_twitter, linkedin, whatsapp_status, platform, date. Use KES currency references where appropriate.`;
  
  try {
    const socialText = await callNIM(prompt, 'You are BuildSmart Systems social media manager. Output ONLY valid JSON with social media posts for Kenyan audiences.');
    
    let socialData;
    try {
      const jsonMatch = socialText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        socialData = JSON.parse(jsonMatch[0]);
      } else {
        socialData = JSON.parse(socialText);
      }
    } catch (e) {
      console.warn('⚠️ Could not parse social posts as JSON');
      socialData = { raw_social: socialText, x_twitter: '', linkedin: '', whatsapp_status: '', platform: 'all', date: new Date().toISOString() };
    }
    
    console.log('Social media posts generated successfully');
    console.log(`X/Twitter: ${socialData.x_twitter ? '✓' : '✗'}`);
    console.log(`LinkedIn: ${socialData.linkedin ? '✓' : '✗'}`);
    console.log(`WhatsApp Status: ${socialData.whatsapp_status ? '✓' : '✗'}`);
    
    saveJSONFile('data/social-queue.json', {
      ...socialData,
      timestamp: new Date().toISOString()
    });
    
    return socialData;
  } catch (error) {
    console.error(`❌ Social media generation failed: ${error.message}`);
    saveJSONFile('data/social-queue.json', {
      x_twitter: '',
      linkedin: '',
      whatsapp_status: '',
      platform: 'all',
      date: new Date().toISOString(),
      generation_error: error.message
    });
    return { x_twitter: '', linkedin: '', whatsapp_status: '', platform: 'all', date: new Date().toISOString(), error: error.message };
  }
}

// ===== 4. Keeper Audit & Risk Guard =====
function keeperAudit(briefData, socialData) {
  console.log('\n=== 4. Keeper Audit & Risk Guard ===');
  
  const tasks = [];
  
  // Validate KES pricing in brief
  if (briefData.kes_priorities) {
    for (const item of briefData.kes_priorities) {
      if (item.includes('KES') || item.includes('kes')) {
        tasks.push({
          id: `kes_verify_${item.substring(0, 20).replace(/\s+/g, '_')}`,
          task: `Verify KES pricing: ${item}`,
          status: 'pending',
          platform: 'all',
          priority: 'high'
        });
      }
    }
  }
  
  // Add social posting tasks
  if (socialData.x_twitter) {
    tasks.push({
      id: 'social_post_x',
      task: `Post to X/Twitter: ${socialData.x_twitter.substring(0, 50)}...`,
      status: 'pending',
      platform: 'x',
      priority: 'medium'
    });
  }
  
  if (briefData.summary) {
    tasks.push({
      id: 'brief_publish',
      task: 'Publish daily brief to agent OS',
      status: 'pending',
      platform: 'mission-control',
      priority: 'high'
    });
  }
  
  // Save tasks to data/tasks.json
  saveJSONFile('data/tasks.json', tasks);
  
  console.log(`📋 Generated ${tasks.length} actionable tasks`);
  tasks.forEach(t => console.log(`  - [${t.priority}] ${t.task}`));
  
  return tasks;
}

// ===== MAIN: Run Daily Agent =====
async function main() {
  console.log('🚀 BuildSmart Systems Autonomous Daily Agent');
  console.log(`Started: ${new Date().toLocaleString('en-EAT', { timeZone: 'Africa/Nairobi' })}`);
  console.log('=' .repeat(60));
  
  // Step 1: Render health audit
  await renderHealthAudit();
  
  // Step 2: Generate Daily Brief
  const briefData = await generateDailyBrief();
  
  // Step 3: Generate Social Media Posts
  const socialData = await generateSocialQueue();
  
  // Step 4: Keeper Audit & Task Generation
  keeperAudit(briefData, socialData);
  
  console.log('\n' + '='.repeat(60));
  console.log('✅ Daily agent cycle complete');
  console.log(`Completed: ${new Date().toLocaleString('en-EAT', { timeZone: 'Africa/Nairobi' })}`);
}

main().catch(err => {
  console.error('❌ Daily agent fatal error:', err);
  process.exit(1);
});