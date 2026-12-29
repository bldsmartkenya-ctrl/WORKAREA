/**
 * BuildSmart Systems — Autonomous Daily Agent Script
 * Runs 3x daily via GitHub Actions cron (07:00 AM, 12:00 PM, 6:00 PM EAT)
 * Generates 5 high-converting Kenyan social posts via NVIDIA NIM,
 * appends them to data/social-queue.json with status "queued",
 * and auto-publishes when social credentials are configured.
 *
 * Requires: NVIDIA_API_KEY, optionally SOCIAL_WEBHOOK_URL, X_BEARER_TOKEN, LINKEDIN_ACCESS_TOKEN
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs';
import { dirname } from 'path';

// ===== CONFIGURATION =====
var penv = globalThis.process.env;
var NVIDIA_API_KEY = penv.NVIDIA_API_KEY;
if (!NVIDIA_API_KEY) {
  console.error('NVIDIA_API_KEY environment variable not set');
  globalThis.process.exit(1);
}

var RENDER_HEALTH_URL = 'https://global-auditor-api.onrender.com/health';
var NIM_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
var NIM_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';

var SOCIAL_WEBHOOK_URL = penv.SOCIAL_WEBHOOK_URL || '';
var X_BEARER_TOKEN = penv.X_BEARER_TOKEN || '';
var LINKEDIN_ACCESS_TOKEN = penv.LINKEDIN_ACCESS_TOKEN || '';

// Platform registry with exact *.pages.dev links and niche descriptions
const PLATFORMS = [
  {
    name: 'BuildSmart Kenya',
    url: 'https://buildsmart-kenya.pages.dev',
    niche: 'Home building quote calculators & floor plan AI scans'
  },
  {
    name: 'GariSmart',
    url: 'https://gari-smart.pages.dev',
    niche: 'Car import & KRA customs duty audit (Japan/UK/Dubai to Kenya)'
  },
  {
    name: 'FreightCheck',
    url: 'https://freight-61x.pages.dev',
    niche: 'China/Dubai sea LCL, air cargo & Mombasa port customs audit'
  },
  {
    name: 'ShambaShield',
    url: 'https://shambashield.pages.dev',
    niche: 'Land due diligence, title search & sale agreement audit (Kenya)'
  },
  {
    name: 'LeaseShield',
    url: 'https://lease-dxh.pages.dev',
    niche: 'Commercial lease & service charge (CAM) audit'
  }
];

// ===== HELPERS =====
async function callNIM(prompt, systemMessage) {
  var payload = {
    model: NIM_MODEL,
    stream: false,
    max_tokens: 2048,
    messages: []
  };

  if (systemMessage) {
    payload.messages.push({ role: 'system', content: systemMessage });
  }
  payload.messages.push({ role: 'user', content: prompt });

  var response = await fetch(NIM_ENDPOINT, {
    method: 'POST',
    headers: {
      'Authorization': '***' + NVIDIA_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    var errText = await response.text();
    throw new Error('NIM API error ' + response.status + ': ' + errText);
  }

  var data = await response.json();
  return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || JSON.stringify(data);
}

function saveJSONFile(filePath, data) {
  var dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  writeFileSync(filePath, JSON.stringify(data, null, 2));
  console.log('Saved: ' + filePath);
}

function loadJSONFile(filePath, fallback) {
  try {
    if (existsSync(filePath)) {
      return JSON.parse(readFileSync(filePath, 'utf-8'));
    }
  } catch (e) {
    console.warn('Could not read ' + filePath + ': ' + e.message);
  }
  return fallback;
}

// ===== 1. RENDER Health Audit =====
async function renderHealthAudit() {
  console.log('=== 1. Render Health Audit ===');
  try {
    var startTime = Date.now();
    var response = await fetch(RENDER_HEALTH_URL);
    var latency = Date.now() - startTime;
    var json = await response.json();
    console.log('Render Status: ' + response.status + ' | Latency: ' + latency + 'ms');
    saveJSONFile('data/render-health.json', {
      timestamp: new Date().toISOString(),
      status: response.status,
      latency_ms: latency,
      response: json
    });
    return { status: response.status, latency: latency, json: json };
  } catch (error) {
    console.error('Render health check failed: ' + error.message);
    return { status: 0, latency: 0, error: error.message };
  }
}

// ===== 2. Generate Executive Daily Brief =====
async function generateDailyBrief() {
  console.log('\n=== 2. Generate Executive Daily Brief ===');

  var prompt = 'You are an executive assistant for BuildSmart Systems Principal Alex Mwangi. Generate a Daily Brief covering our 5 platforms (BuildSmart Kenya, GariSmart, FreightCheck, ShambaShield, LeaseShield) and KES growth priorities. Include KES 500 single audit pricing, KES 8k-15k trial bundle, KES 10k funnel activation, and KES 2,000/mo care plan status. Output as JSON with keys: title, summary, kes_priorities (array of strings).';

  try {
    var briefText = await callNIM(prompt, 'You are BuildSmart Systems executive brief generator. Output ONLY valid JSON.');
    var briefData;
    try {
      var jsonMatch = briefText.match(/\{[\s\S]*\}/);
      briefData = jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(briefText);
    } catch (e) {
      briefData = { raw_brief: briefText, title: 'Daily Brief', summary: briefText.substring(0, 500), kes_priorities: [] };
    }
    console.log('Brief: ' + (briefData.title || 'OK'));
    saveJSONFile('data/daily-brief.json', Object.assign({}, briefData, { timestamp: new Date().toISOString() }));
    return briefData;
  } catch (error) {
    console.error('Daily brief failed: ' + error.message);
    return { title: 'Daily Brief', summary: 'Error: ' + error.message, kes_priorities: [] };
  }
}

// ===== 3. Generate 5 High-Converting Kenyan Social Posts =====
async function generateSocialQueue() {
  console.log('\n=== 3. Generate 5 Kenyan Social Media Posts ===');

  // Load existing queue (preserve published posts)
  var existing = loadJSONFile('data/social-queue.json', { posts: [] });
  var existingPosts = existing.posts || [];

  var platformDescriptions = PLATFORMS.map(function(p, i) {
    return (i + 1) + '. ' + p.name + ': ' + p.niche + ' -- Link: ' + p.url;
  }).join('\n');

  var prompt = 'You are a social media copywriter for BuildSmart Systems (Kenya). Generate 5 high-converting social media posts -- one for each platform below. Each post MUST include:\n\n' +
    '1. A compelling hook for the Kenyan market (use local context, KES pricing, and relevant pain points)\n' +
    '2. The EXACT platform link (*.pages.dev) -- copy it precisely from the list below\n' +
    '3. A call-to-action mentioning the KES 500 single audit offer and WhatsApp contact: wa.me/254740692214\n' +
    '4. Relevant hashtags for Kenya (#Kenya, #BuildSmart, etc.)\n\n' +
    'Platforms:\n' + platformDescriptions + '\n\n' +
    'For EACH platform, generate a post for X/Twitter (max 280 chars) AND a LinkedIn post (max 300 words). Output as a JSON array with this exact structure:\n\n' +
    '[\n' +
    '  {\n' +
    '    "platform": "BuildSmart Kenya",\n' +
    '    "channel": "x",\n' +
    '    "content": "post text with exact link and CTA",\n' +
    '    "link": "https://buildsmart-kenya.pages.dev"\n' +
    '  },\n' +
    '  {\n' +
    '    "platform": "BuildSmart Kenya",\n' +
    '    "channel": "linkedin",\n' +
    '    "content": "longer LinkedIn post",\n' +
    '    "link": "https://buildsmart-kenya.pages.dev"\n' +
    '  }\n' +
    ']\n\n' +
    'Output ONLY the JSON array, no markdown fences.';

  try {
    var socialText = await callNIM(prompt, 'You are a Kenyan social media marketing expert for BuildSmart Systems. Output ONLY a valid JSON array.');

    var newPosts;
    try {
      var jsonMatch = socialText.match(/\[[\s\S]*\]/);
      newPosts = jsonMatch ? JSON.parse(jsonMatch[0]) : JSON.parse(socialText);
    } catch (e) {
      console.warn('Could not parse NIM response as JSON, generating fallback posts');
      newPosts = [];
      PLATFORMS.forEach(function(p) {
        newPosts.push({
          platform: p.name,
          channel: 'x',
          content: 'Planning a ' + p.niche.toLowerCase() + ' project in Kenya? Get a professional audit for just KES 500. Instant report. WhatsApp: wa.me/254740692214 ' + p.url + ' #Kenya #BuildSmart',
          link: p.url
        });
        newPosts.push({
          platform: p.name,
          channel: 'linkedin',
          content: p.niche + ' -- Now available for Kenyan businesses.\n\nWe provide comprehensive audits with instant delivery. Starting at just KES 500 per audit.\n\nLink: ' + p.url + '\nWhatsApp: wa.me/254740692214\n\n#Kenya #Business #Audit',
          link: p.url
        });
      });
    }

    // Normalize and add metadata
    var timestamp = new Date().toISOString();
    var normalizedPosts = (Array.isArray(newPosts) ? newPosts : []).map(function(post, idx) {
      var matchedPlatform = PLATFORMS.find(function(p) { return p.name === post.platform; });
      return {
        id: 'post_' + Date.now() + '_' + idx,
        platform: post.platform || 'BuildSmart Kenya',
        channel: post.channel || 'x',
        content: post.content || '',
        link: post.link || (matchedPlatform ? matchedPlatform.url : 'https://buildsmart-kenya.pages.dev'),
        status: 'queued',
        createdAt: timestamp,
        publishedAt: null
      };
    });

    // Append new posts to existing (preserve published ones, deduplicate by content)
    var existingContentSet = new Set(existingPosts.map(function(p) { return p.content; }));
    var uniqueNewPosts = normalizedPosts.filter(function(p) { return !existingContentSet.has(p.content); });

    var allPosts = existingPosts.concat(uniqueNewPosts);

    saveJSONFile('data/social-queue.json', {
      posts: allPosts,
      lastGenerated: timestamp,
      generatedBy: 'BuildSmart Systems Autonomous Agent',
      totalQueued: allPosts.filter(function(p) { return p.status === 'queued'; }).length,
      totalPublished: allPosts.filter(function(p) { return p.status === 'published'; }).length
    });

    console.log('Generated ' + uniqueNewPosts.length + ' new posts (' + allPosts.length + ' total in queue)');
    return { posts: allPosts, newPosts: uniqueNewPosts };
  } catch (error) {
    console.error('Social media generation failed: ' + error.message);
    // Fallback: generate template posts
    var timestamp2 = new Date().toISOString();
    var fallbackPosts = [];
    PLATFORMS.forEach(function(p, idx) {
      fallbackPosts.push({
        id: 'post_fb_' + Date.now() + '_x_' + idx,
        platform: p.name,
        channel: 'x',
        content: 'Planning a ' + p.niche.toLowerCase() + ' project in Kenya? Get a professional audit for just KES 500.\n\nInstant verification & report\nDirect WhatsApp support\n\nLink: ' + p.url + '\nWhatsApp: wa.me/254740692214\n\n#Kenya #BuildSmart',
        link: p.url,
        status: 'queued',
        createdAt: timestamp2,
        publishedAt: null
      });
      fallbackPosts.push({
        id: 'post_fb_' + Date.now() + '_li_' + idx,
        platform: p.name,
        channel: 'linkedin',
        content: p.niche + ' -- Now available for Kenyan businesses.\n\nWe provide comprehensive audits with instant delivery. Starting at just KES 500 per audit.\n\nLink: ' + p.url + '\nWhatsApp: wa.me/254740692214\n\n#Kenya #Business #Audit',
        link: p.url,
        status: 'queued',
        createdAt: timestamp2,
        publishedAt: null
      });
    });

    var allPostsFallback = (existing.posts || []).concat(fallbackPosts);
    saveJSONFile('data/social-queue.json', {
      posts: allPostsFallback,
      lastGenerated: timestamp2,
      generatedBy: 'BuildSmart Systems Autonomous Agent (Fallback)',
      totalQueued: allPostsFallback.filter(function(p) { return p.status === 'queued'; }).length,
      totalPublished: allPostsFallback.filter(function(p) { return p.status === 'published'; }).length
    });

    return { posts: allPostsFallback, newPosts: fallbackPosts, error: error.message };
  }
}

// ===== 4. Auto-Publish Queued Posts =====
async function autoPublishPosts(socialQueue) {
  var queuedPosts = (socialQueue.posts || []).filter(function(p) { return p.status === 'queued'; });
  if (queuedPosts.length === 0) {
    console.log('No queued posts to publish.');
    return;
  }

  var hasAnyPublisher = SOCIAL_WEBHOOK_URL || X_BEARER_TOKEN || LINKEDIN_ACCESS_TOKEN;
  if (!hasAnyPublisher) {
    console.log('No publishing credentials configured (SOCIAL_WEBHOOK_URL, X_BEARER_TOKEN, LINKEDIN_ACCESS_TOKEN). Skipping auto-publish.');
    return;
  }

  console.log('\n=== 4. Auto-Publishing ' + queuedPosts.length + ' queued post(s) ===');

  var publishedCount = 0;

  for (var i = 0; i < queuedPosts.length; i++) {
    var post = queuedPosts[i];
    try {
      var published = false;

      // Option 1: Direct X/Twitter publishing
      if (X_BEARER_TOKEN && post.channel === 'x') {
        var xRes = await fetch('https://api.x.com/2/tweets', {
          method: 'POST',
          headers: {
            'Authorization': '***' + X_BEARER_TOKEN,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ text: post.content })
        });
        if (xRes.ok) {
          var xData = await xRes.json();
          console.log('Published to X: ' + post.platform + ' (' + (xData.data && xData.data.id ? xData.data.id : 'ok') + ')');
          published = true;
        } else {
          console.warn('X publish failed for ' + post.platform + ': ' + xRes.status);
        }
      }

      // Option 2: Direct LinkedIn publishing
      if (LINKEDIN_ACCESS_TOKEN && post.channel === 'linkedin' && !published) {
        var liRes = await fetch('https://api.linkedin.com/v2/ugcPosts', {
          method: 'POST',
          headers: {
            'Authorization': '***' + LINKEDIN_ACCESS_TOKEN,
            'Content-Type': 'application/json',
            'X-Restli-Protocol-Version': '2.0.0'
          },
          body: JSON.stringify({
            author: 'urn:li:person:' + (process.env.LINKEDIN_AUTHOR_URN || 'me'),
            lifecycleState: 'PUBLISHED',
            specificContent: {
              'com.linkedin.ugc.ShareContent': {
                shareCommentary: { text: post.content },
                shareMediaCategory: 'NONE'
              }
            },
            visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' }
          })
        });
        if (liRes.ok) {
          console.log('Published to LinkedIn: ' + post.platform);
          published = true;
        } else {
          console.warn('LinkedIn publish failed for ' + post.platform + ': ' + liRes.status);
        }
      }

      // Option 3: Webhook (Make.com / Buffer / Zapier)
      if (SOCIAL_WEBHOOK_URL && !published) {
        var whRes = await fetch(SOCIAL_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: post.platform,
            channel: post.channel,
            content: post.content,
            link: post.link,
            timestamp: new Date().toISOString()
          })
        });
        if (whRes.ok) {
          console.log('Dispatched to webhook: ' + post.platform + ' (' + post.channel + ')');
          published = true;
        } else {
          console.warn('Webhook dispatch failed for ' + post.platform + ': ' + whRes.status);
        }
      }

      if (published) {
        post.status = 'published';
        post.publishedAt = new Date().toISOString();
        publishedCount++;
      }
    } catch (err) {
      console.error('Publish error for ' + post.platform + ' (' + post.channel + '): ' + err.message);
    }
  }

  // Save updated queue
  saveJSONFile('data/social-queue.json', {
    posts: socialQueue.posts,
    lastGenerated: socialQueue.lastGenerated,
    generatedBy: socialQueue.generatedBy,
    totalQueued: socialQueue.posts.filter(function(p) { return p.status === 'queued'; }).length,
    totalPublished: socialQueue.posts.filter(function(p) { return p.status === 'published'; }).length,
    lastPublishAttempt: new Date().toISOString()
  });

  console.log('Auto-published ' + publishedCount + ' of ' + queuedPosts.length + ' posts');
}

// ===== 5. Keeper Audit & Task Generation =====
function keeperAudit(briefData, socialData) {
  console.log('\n=== 5. Keeper Audit & Task Generation ===');

  var tasks = [];

  // Validate KES pricing in brief
  if (briefData.kes_priorities) {
    briefData.kes_priorities.forEach(function(item) {
      if (item.includes('KES') || item.includes('kes')) {
        tasks.push({
          id: 'kes_verify_' + item.substring(0, 20).replace(/\s+/g, '_'),
          task: 'Verify KES pricing: ' + item,
          status: 'pending',
          platform: 'all',
          priority: 'high'
        });
      }
    });
  }

  // Social post tasks
  var queuedCount = (socialData.posts || []).filter(function(p) { return p.status === 'queued'; }).length;
  if (queuedCount > 0) {
    tasks.push({
      id: 'social_publish_pending',
      task: 'Publish ' + queuedCount + ' queued social post(s)',
      status: 'pending',
      platform: 'social',
      priority: 'high'
    });
  }

  saveJSONFile('data/tasks.json', tasks);
  console.log('Generated ' + tasks.length + ' actionable tasks');
  return tasks;
}

// ===== MAIN =====
async function main() {
  console.log('BuildSmart Systems Autonomous Daily Agent');
  console.log('Started: ' + new Date().toISOString());
  console.log('============================================================');

  await renderHealthAudit();
  var briefData = await generateDailyBrief();
  var socialData = await generateSocialQueue();
  await autoPublishPosts(socialData);
  keeperAudit(briefData, socialData);

  console.log('\n============================================================');
  console.log('Daily agent cycle complete');
  console.log('Completed: ' + new Date().toISOString());
}

main().catch(function(err) {
  console.error('Daily agent fatal error:', err);
  process.exit(1);
});