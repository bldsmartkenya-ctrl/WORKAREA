#!/usr/bin/env node
/**
 * 05 & 06 - Content & Video Factory + Niche Opportunity Scout — Migrated from n8n to Node ESM
 * - Content Factory (06): rotates US/UK/Kenya sample audits, generates TikTok/Shorts script + Facebook/LinkedIn post, queues to data/social-queue.json
 * - Niche Scout (05): scans Hacker News "overcharged" pain points weekly, ranks 3 new /audit/ verticals via NVIDIA NIM, adds Scout card to data/tasks.json
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const SOCIAL_FILE = path.join(WORKSPACE_ROOT, 'data', 'social-queue.json');
const TASKS_FILE = path.join(WORKSPACE_ROOT, 'data', 'tasks.json');
const BRIEF_FILE = path.join(WORKSPACE_ROOT, 'data', 'daily-brief.json');

const SAMPLES = [
  { niche: 'construction', platform: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev', country: 'Kenya', currency: 'KES', text: 'Roofing quote 3-bedroom house: 120 mabati sheets KES 780 each, timber KES 95,000, nails and ridge KES 18,000, fundi labour KES 120,000, transport KES 25,000. Total KES 351,600.' },
  { niche: 'mechanic', platform: 'GariSmart', url: 'https://gari-smart.pages.dev', country: 'United Kingdom', currency: 'GBP', text: 'Garage quote: front brake pads GBP 95, discs GBP 180, labour 3 hrs GBP 270, diagnostic fee GBP 60, shop supplies GBP 35. Total GBP 640.' },
  { niche: 'solar', platform: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev', country: 'United States', currency: 'USD', text: '12x 450W panels $5,400, 5kW inverter $2,200, 10kWh battery $4,800, install $2,130. Total $14,530.' },
  { niche: 'medical', platform: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev', country: 'United States', currency: 'USD', text: 'ER Visit Statement: 99284 Emergency Dept Visit $1,850, IV Saline Bag 1000mL $320, Ibuprofen 800mg tab $45, Duplicate Lab Panel 80053 $410, 80053 $410. Total: $3,035.' },
  { niche: 'lease', platform: 'LeaseShield', url: 'https://lease-dxh.pages.dev', country: 'United States', currency: 'USD', text: 'Monthly rent $1,800, security deposit $5,400, admin fee $350, early termination fee 3 months rent, annual 8% escalation.' }
];

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

function writeJson(p, data) {
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + '\n');
}

async function askNim(systemPrompt, userPrompt) {
  const apiKey = process.env.NVIDIA_API_KEY || '';
  if (!apiKey) return '';
  try {
    const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ]
      })
    });
    const d = await res.json();
    return d?.choices?.[0]?.message?.content?.trim() || '';
  } catch {
    return '';
  }
}

export async function runContentFactory({ isDryRun = false, force = false } = {}) {
  console.log('=== 06 - Content & Video Factory Started ===');
  const brief = readJson(BRIEF_FILE, {});
  const lastContentAt = brief.content_factory?.lastRunAt ? new Date(brief.content_factory.lastRunAt).getTime() : 0;
  const hoursSinceLast = (Date.now() - lastContentAt) / 3600000;

  if (!force && hoursSinceLast < 60 && lastContentAt > 0) {
    console.log(`Content Factory ran ${Math.round(hoursSinceLast)}h ago (< 60h cadence); skipping.`);
    return { skipped: true };
  }

  const day = Math.floor(Date.now() / 86400000);
  const sample = SAMPLES[day % SAMPLES.length];
  let auditSummary = `Sample ${sample.niche} (${sample.country}/${sample.currency}): ${sample.text}`;

  const auditorKey = process.env.AUDITOR_API_KEY || '';
  if (auditorKey && !isDryRun) {
    try {
      const res = await fetch(`https://global-auditor-api.onrender.com/audit/${sample.niche}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': auditorKey },
        body: JSON.stringify({ text: sample.text, document_urls: [], context_hint: 'Auto-detect', country: sample.country, currency: sample.currency })
      });
      const a = await res.json().catch(() => ({}));
      if (res.ok && !a.error) auditSummary = JSON.stringify(a).slice(0, 2200);
    } catch { /* use sample text */ }
  }

  if (isDryRun) {
    console.log(`[dry-run] Would generate TikTok + LinkedIn/Facebook pack from sample [${sample.niche}/${sample.country}]`);
    return { skipped: false, dryRun: true, sample: sample.niche };
  }

  const tiktokScript =
    (await askNim(
      'Write a 30-second TikTok / YouTube Shorts script checking a SAMPLE example quote (clearly label it as a sample case). Mention KES 500 instant checks & WhatsApp +254 740 692 214. Output only the script.',
      `Platform: ${sample.platform} (${sample.url})\nSample Audit:\n${auditSummary}`
    )) ||
    `[HOOK 0-3s] Example ${sample.niche} quote audit — spot the hidden markup!\n[BODY] On this sample ${sample.country} quote, checking line items prevents overpaying.\n[CTA] Test your own quote for KES 500 at ${sample.url} or WhatsApp +254 740 692 214.`;

  const socialPost =
    (await askNim(
      'Write a concise 4-line Facebook/LinkedIn teardown of this SAMPLE quote example (state clearly it is an example). Include the URL and WhatsApp +254 740 692 214.',
      `Platform: ${sample.platform} (${sample.url})\nSample Audit:\n${auditSummary}`
    )) ||
    `Sample ${sample.niche} quote breakdown (${sample.country}): Always benchmark labour, materials, and hidden fees before signing.\n\nTry ${sample.platform}: ${sample.url} (KES 500 instant audit)\nWhatsApp: +254 740 692 214`;

  const socialData = readJson(SOCIAL_FILE, { posts: [] });
  if (!Array.isArray(socialData.posts)) socialData.posts = [];

  socialData.posts.unshift(
    {
      id: `factory_fb_${Date.now()}`,
      platform: sample.platform,
      channel: 'facebook',
      content: socialPost,
      link: sample.url,
      status: 'queued',
      generatedBy: 'Content Factory (06)',
      createdAt: new Date().toISOString(),
      publishedAt: null
    },
    {
      id: `factory_tiktok_${Date.now() + 1}`,
      platform: sample.platform,
      channel: 'tiktok',
      content: tiktokScript,
      link: sample.url,
      status: 'queued',
      generatedBy: 'Content Factory (06)',
      createdAt: new Date().toISOString(),
      publishedAt: null
    }
  );
  socialData.totalQueued = socialData.posts.filter(p => p.status === 'queued').length;
  socialData.totalPublished = socialData.posts.filter(p => p.status === 'published').length;
  writeJson(SOCIAL_FILE, socialData);

  brief.content_factory = {
    lastRunAt: new Date().toISOString(),
    sampleNiche: sample.niche,
    sampleCountry: sample.country,
    assetsQueued: 2
  };
  writeJson(BRIEF_FILE, brief);
  console.log(`✓ Queued TikTok script & Facebook teardown for ${sample.niche} (${sample.country})`);
  return { queued: 2, sample: sample.niche };
}

export async function runNicheScout({ isDryRun = false, force = false } = {}) {
  console.log('=== 05 - Niche Opportunity Scout Started ===');
  const brief = readJson(BRIEF_FILE, {});
  const lastScoutAt = brief.niche_scout?.lastRunAt ? new Date(brief.niche_scout.lastRunAt).getTime() : 0;
  const daysSinceLast = (Date.now() - lastScoutAt) / 86400000;

  if (!force && daysSinceLast < 6.5 && lastScoutAt > 0) {
    console.log(`Niche Scout ran ${daysSinceLast.toFixed(1)}d ago (< 7d weekly cadence); skipping.`);
    return { skipped: true };
  }

  let titlesText = '';
  try {
    const res = await fetch('https://hn.algolia.com/api/v1/search?query=overcharged&tags=story&hitsPerPage=20');
    const data = await res.json();
    const hits = (data?.hits || []).filter(h => h.title).slice(0, 20);
    titlesText = hits.map((h, i) => `${i + 1}. ${h.title}`).join('\n');
  } catch (err) {
    console.log(`HN Scout fetch skipped: ${err.message}`);
  }

  if (!titlesText) return { skipped: true, reason: 'No HN hits' };
  if (isDryRun) {
    console.log('[dry-run] Would rank 3 new /audit/ niches from Hacker News pain points');
    return { dryRun: true };
  }

  const report =
    (await askNim(
      'You are a SaaS product scout. We already sell 5 AI document auditors (construction BOQ, auto mechanic, solar quote, medical bill, lease contract) in Kenya and globally.',
      `Based on these recent overcharge/billing posts, suggest 3 NEW high-pain document/fee audit niches with target buyer and suggested endpoint path:\n\n${titlesText}`
    )) ||
    `Weekly Hacker News Overcharge Signals:\n${titlesText.split('\n').slice(0, 5).join('\n')}`;

  const tasksData = readJson(TASKS_FILE, { tasks: [] });
  if (!Array.isArray(tasksData.tasks)) tasksData.tasks = [];
  tasksData.tasks.unshift({
    id: `tsk_niche_scout_${Date.now()}`,
    title: `Weekly Niche Scout: 3 new high-pain /audit/ verticals (${new Date().toISOString().slice(0, 10)})`,
    bot: 'Scout',
    column: 'review',
    status: 'Needs Your OK',
    aiDraft: report,
    createdAt: new Date().toISOString()
  });
  writeJson(TASKS_FILE, { tasks: tasksData.tasks.slice(0, 100) });

  brief.niche_scout = {
    lastRunAt: new Date().toISOString(),
    topSummary: report.slice(0, 260)
  };
  writeJson(BRIEF_FILE, brief);
  console.log('✓ Niche Scout weekly opportunities added to tasks.json & daily-brief.json');
  return { addedTask: true };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const isDryRun = process.argv.includes('--dry-run');
  const force = process.argv.includes('--force');
  const mode = process.argv.find(a => a.startsWith('--mode='))?.split('=')[1] || 'all';
  Promise.resolve()
    .then(() => (mode === 'all' || mode === 'content' ? runContentFactory({ isDryRun, force }) : null))
    .then(() => (mode === 'all' || mode === 'scout' ? runNicheScout({ isDryRun, force }) : null))
    .catch(err => {
      console.error('Content/Scout fatal:', err);
      process.exit(1);
    });
}
