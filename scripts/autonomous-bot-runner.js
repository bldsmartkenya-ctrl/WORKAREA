#!/usr/bin/env node
/**
 * Autonomous Bot Runner (ESM) — Runs 24/7 via GitHub Actions
 * Executes pending tasks via NVIDIA NIM, performs bot-to-bot handoffs
 * (Specialists -> Writer -> Social Pilot -> Keeper), updates data/tasks.json,
 * stocks data/social-queue.json, and updates data/daily-brief.json.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { runSocialAutoposter } from './social-autoposter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const TASKS_FILE = path.join(WORKSPACE_ROOT, 'data', 'tasks.json');
const CLIENT_PROJECTS_FILE = path.join(WORKSPACE_ROOT, 'data', 'client-projects.json');
const SOCIAL_QUEUE_FILE = path.join(WORKSPACE_ROOT, 'data', 'social-queue.json');
const BRIEF_FILE = path.join(WORKSPACE_ROOT, 'data', 'daily-brief.json');

const MAX_TASKS_PER_RUN = 6;

const PLATFORM_URL_MAP = {
  'GariSmart Specialist': { name: 'GariSmart', url: 'https://gari-smart.pages.dev' },
  'ShambaShield Specialist': { name: 'ShambaShield', url: 'https://shambashield.pages.dev' },
  'FreightCheck Specialist': { name: 'FreightCheck', url: 'https://freight-61x.pages.dev' },
  'Freight': { name: 'FreightCheck', url: 'https://freight-61x.pages.dev' },
  'LeaseShield Specialist': { name: 'LeaseShield', url: 'https://lease-dxh.pages.dev' },
  'Scout': { name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev' },
  'Build': { name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev' },
  'Writer': { name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev' }
};

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n');
}

const BOTS = {
  'Scout': { name: 'Scout', role: 'Research & Discovery Agent', desc: 'Finds leads, audits competitors, maps 50-town SEO opportunities across BuildSmart, GariSmart, ShambaShield, LEASE, Freight.' },
  'Writer': { name: 'Writer', role: 'Content & Copy Agent', desc: 'Writes landing pages, WhatsApp funnels, SEO blogs, paywall copy, KES-priced service descriptions for Kenyan market.' },
  'Designer': { name: 'Designer', role: 'UI/UX & Visual Agent', desc: 'Designs calculator layouts, trust badges, WhatsApp chat widgets, mobile-first pages for 50 Kenyan towns.' },
  'Mentor': { name: 'Mentor', role: 'Strategy & Coaching Agent', desc: 'Plans funnel sequences, prices KES 500/2k/10k tiers, maps client journey from audit to Care Plan retention.' },
  'Keeper': { name: 'Keeper', role: 'Ops & Compliance Agent', desc: 'Verifies Paystack webhooks, Cloudflare deployments, SSL, uptime, KES receipts, NCA/KRA compliance logs.' },
  'Sales': { name: 'Sales', role: 'Kenyan Agency Outreach', desc: 'Pitches KES 8,000-15,000 trial bundles and KES 10,000 funnel activation to target agencies in Nairobi/Mombasa; follows up KES 500 single audit conversions.' },
  'Social Pilot': { name: 'Social Pilot', role: 'Facebook, LinkedIn, X & WhatsApp', desc: 'Manages the 07:00, 12:00, and 18:00 EAT social queue, platform promo links, and Kenyan outreach copy with KES 500 audit offers.' },
  'Paystack Ops': { name: 'Paystack Ops', role: 'KES Checkout & Leads', desc: 'Tracks Paystack M-Pesa & card conversion flows, reconciles settlement reports with Render Postgres leads, and audits KES 500 checkout funnels.' },
  'Deploy Engineer': { name: 'Deploy Engineer', role: 'Cloudflare & GitHub CI', desc: 'Monitors client deployments on .pages.dev, verifies HTTP 200 & SSL, and keeps GitHub Actions workflows synced.' },
  'Auditor': { name: 'Auditor', role: 'KES Consistency Auditor', desc: 'Audits KES 500 checkout consistency across all 5 BuildSmart platform pages; verifies Paystack webhook -> receipt logging.' },
  'DevOps': { name: 'DevOps', role: 'Autonomous Cron & Pipeline', desc: 'Manages autonomous cron execution, workflow scheduling, and pre-commit syntax verification.' },
  'Auto': { name: 'Auto', role: 'Task Dispatch & Automation', desc: 'Routes tasks across specialist bots and coordinates multi-agent handoffs.' },
  'Freight': { name: 'Freight', role: 'Freight Cost Optimization', desc: 'Develops Kenyan importer pricing models for Mombasa-East Africa corridor, CFS fees, and HS codes.' },
  'Build': { name: 'Build', role: 'Platform Feature Delivery', desc: 'Delivers KES 10,000 funnel activation modules and new features across all 5 BuildSmart platforms.' },
  'GariSmart Specialist': { name: 'GariSmart Specialist', role: 'KRA CRSP & Auto Imports', desc: 'Handles KRA CRSP depreciation tables, 8-year KEBS KS 1515:2000 import age limits, and car dealer funnel audits.' },
  'ShambaShield Specialist': { name: 'ShambaShield Specialist', role: 'ArdhiSasa & Title Audit', desc: 'Guides Kenyan land title red-flag screening, caveat/charge detection, and stamp duty estimates.' },
  'FreightCheck Specialist': { name: 'FreightCheck Specialist', role: 'Mombasa Clearing & Cargo', desc: 'Audits KPA port storage, CFS fees, HS code checks, and East Africa corridor haulage quotes.' },
  'LeaseShield Specialist': { name: 'LeaseShield Specialist', role: 'Tenancy & CAM Clauses', desc: 'Reviews residential and commercial lease clauses, CAM service charges, and deposit terms.' }
};

async function callChatApi(messages, model = 'meta/llama-3.3-70b-instruct') {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    throw new Error('NVIDIA_API_KEY not set in environment');
  }

  const response = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({ model, stream: false, messages })
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(`API error: ${JSON.stringify(data).slice(0, 200)}`);
  }

  return data.choices?.[0]?.message?.content || '';
}

async function runBotForTask(task, clientProjects) {
  const bot = BOTS[task.bot] || {
    name: task.bot || 'Caspian',
    role: 'Autonomous Specialist',
    desc: 'Executes BuildSmart Systems tasks in the Kenyan market.'
  };

  const activeSites = clientProjects.slice(0, 5).map(p => `${p.clientName} (${p.liveUrl})`).join(', ') || 'Core 5 BuildSmart pages';
  const systemPrompt = `You are ${bot.name}, ${bot.role}. ${bot.desc}. You work for BuildSmart Systems (BuildSmart Systems team, Nairobi/Kiambu, Kenya). Official pricing: KES 500 Single Audit (Paystack), KES 8,000-15,000 Trial Bundle, KES 10,000 Funnel Activation, KES 2,000/mo Care Plan; WhatsApp +254 740 692 214. Active client sites: ${activeSites}. Produce concise, practical, immediately usable work.`;

  const userPrompt = `Task: ${task.title}${task.handoffContext ? `\n\nUpstream Agent Context:\n${task.handoffContext}` : ''}\n\nProvide concrete output ready for handoff to the next agent (Writer / Social Pilot / Keeper).`;

  console.log(`Running ${bot.name} on: ${task.title}`);
  const draft = await callChatApi([
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ]);

  return {
    bot: bot.name,
    taskId: task.id,
    title: task.title,
    draft,
    timestamp: new Date().toISOString()
  };
}

async function createSocialPostFromHandoff(task, draftText, socialQueue) {
  const platformInfo = PLATFORM_URL_MAP[task.bot] || { name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev' };
  const channels = ['facebook', 'linkedin', 'x'];
  const queuedByChannel = channels.map(ch => ({
    ch,
    count: (socialQueue.posts || []).filter(p => p.channel === ch && p.status === 'queued').length
  }));
  queuedByChannel.sort((a, b) => a.count - b.count);
  const chosenChannel = queuedByChannel[0].ch;

  // Prevent flooding the queue
  if (queuedByChannel[0].count >= 4) return null;

  let postContent = '';
  try {
    postContent = await callChatApi([
      {
        role: 'system',
        content: `You are Social Pilot for BuildSmart Systems. Convert the upstream specialist brief into 1 crisp Kenyan-market ${chosenChannel} post under 120 words. Must include ${platformInfo.url}, KES 500 audit / KES 10,000 funnel offer, and WhatsApp +254 740 692 214. Output only the post copy.`
      },
      {
        role: 'user',
        content: `Source Bot: ${task.bot}\nTask: ${task.title}\nNotes:\n${draftText.slice(0, 700)}`
      }
    ]);
  } catch {
    postContent = `${platformInfo.name} Insight (${task.bot}): Verify before you commit in Kenya. Get an instant KES 500 audit or KES 10,000 agency funnel.\n${platformInfo.url}\nWhatsApp: +254 740 692 214`;
  }

  const newPost = {
    id: `handoff_${chosenChannel}_${Date.now()}`,
    platform: platformInfo.name,
    channel: chosenChannel,
    content: postContent.trim(),
    link: platformInfo.url,
    status: 'queued',
    generatedBy: `${task.bot} -> Writer -> Social Pilot`,
    sourceTaskId: task.id,
    createdAt: new Date().toISOString(),
    publishedAt: null
  };
  socialQueue.posts.unshift(newPost);
  return newPost;
}

function createDownstreamTask(task, draftText, allTasks) {
  if (task.handoffDone || task.autoHandoff) return null;

  const researchSpecialists = [
    'Scout', 'GariSmart Specialist', 'ShambaShield Specialist',
    'FreightCheck Specialist', 'LeaseShield Specialist', 'Freight'
  ];
  const deliveryBots = ['Writer', 'Build', 'Deploy Engineer'];
  const opsBots = ['Paystack Ops', 'Sales', 'Auditor'];

  const shortContext = draftText.replace(/\s+/g, ' ').slice(0, 400);

  if (researchSpecialists.includes(task.bot)) {
    const title = `Turn ${task.bot} findings into Kenyan outreach & funnel copy (${task.id})`;
    if (allTasks.some(t => t.sourceTaskId === task.id)) return null;
    return {
      id: `tsk_handoff_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      title,
      bot: 'Writer',
      column: 'backlog',
      status: 'Auto-Handoff',
      autoHandoff: true,
      sourceTaskId: task.id,
      handoffFrom: task.bot,
      handoffContext: shortContext,
      createdAt: new Date().toISOString()
    };
  }

  if (deliveryBots.includes(task.bot)) {
    const title = `Verify live readiness & Paystack compliance for: ${task.title.slice(0, 60)}`;
    if (allTasks.some(t => t.sourceTaskId === task.id)) return null;
    return {
      id: `tsk_handoff_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      title,
      bot: 'Keeper',
      column: 'backlog',
      status: 'Auto-Handoff',
      autoHandoff: true,
      sourceTaskId: task.id,
      handoffFrom: task.bot,
      handoffContext: shortContext,
      createdAt: new Date().toISOString()
    };
  }

  if (opsBots.includes(task.bot)) {
    const title = `Launch KES 500 & KES 10,000 promo push from ${task.bot} insights`;
    if (allTasks.some(t => t.sourceTaskId === task.id)) return null;
    return {
      id: `tsk_handoff_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      title,
      bot: 'Social Pilot',
      column: 'backlog',
      status: 'Auto-Handoff',
      autoHandoff: true,
      sourceTaskId: task.id,
      handoffFrom: task.bot,
      handoffContext: shortContext,
      createdAt: new Date().toISOString()
    };
  }

  return null;
}

async function checkDeploymentsHealth(projects) {
  const checked = [];
  for (const p of projects.slice(0, 5)) {
    if (!p.liveUrl) continue;
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(p.liveUrl, { method: 'HEAD', signal: controller.signal });
      clearTimeout(t);
      checked.push({ name: p.clientName, url: p.liveUrl, status: res.status });
    } catch {
      checked.push({ name: p.clientName, url: p.liveUrl, status: 'timeout' });
    }
  }
  return checked;
}

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const specificTaskId = process.argv.find(a => a.startsWith('--task='))?.split('=')[1];

  console.log('=== Autonomous Agent Chain Started ===');
  console.log(`Time: ${new Date().toISOString()} | Dry run: ${isDryRun}`);

  const tasksData = readJsonSafe(TASKS_FILE, { tasks: [] });
  const tasks = Array.isArray(tasksData.tasks) ? tasksData.tasks : [];
  const clientProjects = readJsonSafe(CLIENT_PROJECTS_FILE, { projects: [] }).projects || [];
  const socialQueue = readJsonSafe(SOCIAL_QUEUE_FILE, { posts: [] });
  if (!Array.isArray(socialQueue.posts)) socialQueue.posts = [];

  let pendingTasks = tasks.filter(t =>
    t.column === 'backlog' || t.column === 'progress' || t.column === 'blocked'
  );

  if (specificTaskId) {
    pendingTasks = pendingTasks.filter(t => t.id === specificTaskId);
  } else {
    pendingTasks = pendingTasks.slice(0, MAX_TASKS_PER_RUN);
  }

  console.log(`Processing ${pendingTasks.length} pending task(s) (max ${MAX_TASKS_PER_RUN}/run)`);

  const results = [];
  const handoffsCreated = [];
  const socialPostsQueued = [];

  for (const task of pendingTasks) {
    try {
      const result = await runBotForTask(task, clientProjects);
      results.push(result);

      task.aiDraft = result.draft;
      task.column = 'review';
      task.status = task.autoHandoff ? 'Handoff Complete' : 'Needs Your OK';
      task.updatedAt = new Date().toISOString();
      task.botRunAt = result.timestamp;

      // Handoff 1: Downstream Kanban task to next specialist
      const nextTask = createDownstreamTask(task, result.draft, tasks);
      if (nextTask) {
        tasks.unshift(nextTask);
        handoffsCreated.push(`${task.bot} -> ${nextTask.bot}`);
      }
      task.handoffDone = true;

      // Handoff 2: Feed Social Pilot queue from research / writer / sales outputs
      if (['Scout', 'Writer', 'Sales', 'Social Pilot', 'GariSmart Specialist', 'ShambaShield Specialist', 'FreightCheck Specialist', 'LeaseShield Specialist'].includes(task.bot)) {
        const queuedPost = await createSocialPostFromHandoff(task, result.draft, socialQueue);
        if (queuedPost) socialPostsQueued.push(`${queuedPost.channel}:${queuedPost.platform}`);
      }

      console.log(`✓ ${task.bot} completed "${task.title}"`);
      await new Promise(r => setTimeout(r, 1500));
    } catch (error) {
      console.error(`✗ Failed ${task.bot} on "${task.title}":`, error.message);
      if (!error.message.includes('NVIDIA_API_KEY not set')) {
        task.aiDraft = `[ERROR] ${error.message}`;
        task.column = 'blocked';
        task.errorAt = new Date().toISOString();
      }
    }
  }

  // Keeper / Deploy Engineer quick live health sweep
  const healthSummary = isDryRun ? [] : await checkDeploymentsHealth(clientProjects);

  if (!isDryRun) {
    writeJsonSafe(TASKS_FILE, { tasks });
    socialQueue.totalQueued = socialQueue.posts.filter(p => p.status === 'queued').length;
    socialQueue.totalPublished = socialQueue.posts.filter(p => p.status === 'published').length;
    writeJsonSafe(SOCIAL_QUEUE_FILE, socialQueue);

    const brief = readJsonSafe(BRIEF_FILE, {});
    brief.autonomous_status = {
      ...(brief.autonomous_status || {}),
      lastBotChainRun: new Date().toISOString(),
      tasksProcessedLastRun: results.length,
      handoffsCreated,
      socialPostsQueuedFromHandoffs: socialPostsQueued,
      siteHealthSample: healthSummary
    };
    writeJsonSafe(BRIEF_FILE, brief);
  }

  console.log(`Bot Chain summary: processed=${results.length}, handoffs=${handoffsCreated.length}, socialQueued=${socialPostsQueued.length}`);

  // Chain straight into Social Pilot Autoposter for the current EAT wave
  await runSocialAutoposter({ isDryRun });
  console.log('=== Autonomous Agent Chain Completed ===');
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});