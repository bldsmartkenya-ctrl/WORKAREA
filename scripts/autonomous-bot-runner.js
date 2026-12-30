#!/usr/bin/env node
/**
 * Autonomous Bot Runner - Runs 24/7 via GitHub Actions
 * Fetches pending tasks from Kanban, runs bots via /api/chat, updates task status
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const TASKS_FILE = path.join(WORKSPACE_ROOT, 'data', 'tasks.json');
const CLIENT_PROJECTS_FILE = path.join(WORKSPACE_ROOT, 'data', 'client-projects.json');

function loadTasks() {
  try {
    const content = fs.readFileSync(TASKS_FILE, 'utf8');
    return JSON.parse(content);
  } catch (e) {
    return { tasks: [] };
  }
}

function saveTasks(data) {
  fs.writeFileSync(TASKS_FILE, JSON.stringify(data, null, 2));
}

function loadClientProjects() {
  try {
    const content = fs.readFileSync(CLIENT_PROJECTS_FILE, 'utf8');
    return JSON.parse(content);
  } catch (e) {
    return { projects: [] };
  }
}

// Bot definitions matching the UI
const BOTS = {
  'Scout': {
    name: 'Scout',
    role: 'Research & Discovery Agent',
    desc: 'Finds leads, audits competitors, maps 50-town SEO opportunities across BuildSmart, GariSmart, ShambaShield, LEASE, Freight.'
  },
  'Writer': {
    name: 'Writer',
    role: 'Content & Copy Agent',
    desc: 'Writes landing pages, WhatsApp funnels, SEO blogs, paywall copy, KES-priced service descriptions for Kenyan market.'
  },
  'Designer': {
    name: 'Designer',
    role: 'UI/UX & Visual Agent',
    desc: 'Designs calculator layouts, trust badges, WhatsApp chat widgets, mobile-first pages for 50 Kenyan towns.'
  },
  'Mentor': {
    name: 'Mentor',
    role: 'Strategy & Coaching Agent',
    desc: 'Plans funnel sequences, prices KES 500/2k/10k tiers, maps client journey from audit to Care Plan retention.'
  },
  'Keeper': {
    name: 'Keeper',
    role: 'Ops & Compliance Agent',
    desc: 'Verifies Paystack webhooks, Cloudflare deployments, SSL, uptime, KES receipts, NCA/KRA compliance logs.'
  },
  'Sales': {
    name: 'Sales',
    role: 'Kenyan Agency Outreach',
    desc: 'Pitches KES 8,000-15,000 trial bundles and KES 10,000 funnel activation to target agencies in Nairobi/Mombasa; follows up KES 500 single audit conversions via Paystack M-Pesa flow.'
  },
  'Social Pilot': {
    name: 'Social Pilot',
    role: 'X, LinkedIn & WhatsApp',
    desc: 'Manages the 07:00, 12:00, and 18:00 EAT social queue, platform promo links, and high-conversion Kenyan outreach copy with KES 500 audit offers.'
  },
  'Paystack Ops': {
    name: 'Paystack Ops',
    role: 'KES Checkout & Leads',
    desc: 'Tracks Paystack M-Pesa & card conversion flows, reconciles settlement reports with Render Postgres leads, and audits KES 500 checkout conversion funnels.'
  },
  'Deploy Engineer': {
    name: 'Deploy Engineer',
    role: 'Cloudflare & GitHub CI',
    desc: 'Automates white-label client deployments to .pages.dev, checks Cloudflare deployment status, and ensures GitHub Actions workflows across bldsmartkenya-ctrl are current.'
  },
  'Auditor': {
    name: 'Auditor',
    role: 'KES Consistency Auditor',
    desc: 'Audits KES 500 checkout conversion consistency across all 5 BuildSmart platform pages; verifies Paystack webhook → receipt → dashboard logging integrity.'
  },
  'DevOps': {
    name: 'DevOps',
    role: 'Autonomous Cron & Pipeline',
    desc: 'Sets up autonomous cron for bot execution pipeline; schedules /api/agent-loop runs every 6 hours; manages GitHub Actions workflows and pre-commit syntax guards.'
  },
  'Auto': {
    name: 'Auto',
    role: 'Task Dispatch & Automation',
    desc: 'Automates task assignment and bot dispatch workflow; routes new tasks to appropriate specialist bots based on role and availability.'
  },
  'Freight': {
    name: 'Freight',
    role: 'Freight Cost Optimization',
    desc: 'Develops Kenyan importer pricing model for Mombasa-East Africa corridor; audits port storage, CFS fees, HS code checks, and corridor haulage quotes.'
  },
  'Build': {
    name: 'Build',
    role: 'Platform Feature Delivery',
    desc: 'Delivers KES 10,000 funnel activation module with Paystack integration; builds out new platform features across the 5 core BuildSmart niches.'
  },
  'GariSmart Specialist': {
    name: 'GariSmart Specialist',
    role: 'KRA CRSP & Auto Imports',
    desc: 'Handles KRA CRSP depreciation tables, 8-year KEBS KS 1515:2000 import age limits, IDF/RDL duty models, and car dealer funnel audits for Kenyan market.'
  },
  'ShambaShield Specialist': {
    name: 'ShambaShield Specialist',
    role: 'ArdhiSasa & Title Audit',
    desc: 'Guides Kenyan land title red-flag screening, caveat/charge detection, urban/rural stamp duty estimates, and conveyancer client workflows.'
  },
  'FreightCheck Specialist': {
    name: 'FreightCheck Specialist',
    role: 'Mombasa Clearing & Cargo',
    desc: 'Audits KPA port storage, CFS fees, HS code checks, and East Africa corridor haulage quotes for Kenyan importers and clearing agents.'
  },
  'LeaseShield Specialist': {
    name: 'LeaseShield Specialist',
    role: 'Tenancy & CAM Clauses',
    desc: 'Reviews residential and commercial lease clauses, CAM service charges, deposit terms, and termination notice compliance for Kenyan tenancies.'
  }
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
    body: JSON.stringify({
      model,
      stream: false,
      messages
    })
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(`API error: ${JSON.stringify(data)}`);
  }

  return data.choices?.[0]?.message?.content || '';
}

async function runBotForTask(task) {
  const bot = BOTS[task.bot];
  if (!bot) {
    throw new Error(`Unknown bot: ${task.bot}`);
  }

  const systemPrompt = `You are ${bot.name}, ${bot.role}. ${bot.desc}. You work for BuildSmart Systems, owned by Alex Mwangi in Nairobi/Kiambu, Kenya (KES pricing: KES 500 Single Audit, KES 8k-15k Trial Bundle, KES 10k Funnel Activation, KES 2k/mo Care Plan; WhatsApp +254 740 692 214). Generate a practical, ready-to-use draft for the task.`;

  const userPrompt = `Task: ${task.title}\n\nProvide a concrete, actionable draft output. Include specific steps, code snippets if applicable, and Kenyan market context (KES pricing, Nairobi/Kiambu regulations, 50-town SEO).`;

  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt }
  ];

  console.log(`Running ${bot.name} on: ${task.title}`);
  const draft = await callChatApi(messages);

  return {
    bot: bot.name,
    taskId: task.id,
    title: task.title,
    draft,
    timestamp: new Date().toISOString()
  };
}

async function main() {
  const isDryRun = process.argv.includes('--dry-run');
  const specificTaskId = process.argv.find(a => a.startsWith('--task='))?.split('=')[1];

  console.log('=== Autonomous Bot Runner Started ===');
  console.log(`Time: ${new Date().toISOString()}`);
  console.log(`Dry run: ${isDryRun}`);
  console.log(`Specific task: ${specificTaskId || 'all pending'}`);

  const tasksData = loadTasks();
  let tasks = tasksData.tasks || [];

  // Filter for tasks that need bot work (not completed, not in review)
  let pendingTasks = tasks.filter(t =>
    t.column === 'backlog' || t.column === 'progress' || t.column === 'blocked'
  );

  if (specificTaskId) {
    pendingTasks = pendingTasks.filter(t => t.id === specificTaskId);
  }

  console.log(`Found ${pendingTasks.length} pending tasks`);

  if (pendingTasks.length === 0) {
    console.log('No pending tasks to process');
    return;
  }

  const results = [];

  for (const task of pendingTasks) {
    try {
      const result = await runBotForTask(task);
      results.push(result);

      // Update task with AI draft and move to review column
      task.aiDraft = result.draft;
      task.column = 'review';
      task.updatedAt = new Date().toISOString();
      task.botRunAt = result.timestamp;

      console.log(`✓ ${task.bot} completed draft for "${task.title}"`);

      // Small delay to avoid rate limits
      await new Promise(r => setTimeout(r, 2000));
    } catch (error) {
      console.error(`✗ Failed to run ${task.bot} on "${task.title}":`, error.message);
      task.aiDraft = `[ERROR] ${error.message}`;
      task.column = 'blocked';
      task.errorAt = new Date().toISOString();
    }
  }

  // Save updated tasks
  if (!isDryRun) {
    saveTasks({ tasks });
    console.log('Updated tasks.json saved');
  }

  // Output summary
  console.log('\n=== Summary ===');
  console.log(`Processed: ${results.length} tasks`);
  console.log(`Successful: ${results.filter(r => !r.draft.startsWith('[ERROR]')).length}`);
  console.log(`Failed: ${results.filter(r => r.draft.startsWith('[ERROR]')).length}`);

  if (results.length > 0) {
    console.log('\nRecent drafts:');
    results.slice(-3).forEach(r => {
      console.log(`  - ${r.bot}: ${r.title} (${r.draft.length} chars)`);
    });
  }

  console.log('\n=== Autonomous Bot Runner Completed ===');
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});