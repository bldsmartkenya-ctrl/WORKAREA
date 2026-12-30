#!/usr/bin/env node
/**
 * 01 - Global Auto-Lead Auditor (Reddit, deduped) — Migrated from n8n to Node ESM
 * Scans r/solar, r/MechanicAdvice, r/Construction, r/Kenya, r/UKPersonalFinance, r/CarTalkUK
 * Filters quote/bill/KES/fundi/solar/lease posts, deduplicates against data/leads-feed.json,
 * audits up to 5 new posts via Render Auditor API (when AUDITOR_API_KEY set) or NVIDIA NIM,
 * and hands off drafts into data/tasks.json (Sales) + data/social-queue.json (Social Pilot).
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const LEADS_FILE = path.join(WORKSPACE_ROOT, 'data', 'leads-feed.json');
const TASKS_FILE = path.join(WORKSPACE_ROOT, 'data', 'tasks.json');
const SOCIAL_FILE = path.join(WORKSPACE_ROOT, 'data', 'social-queue.json');
const BRIEF_FILE = path.join(WORKSPACE_ROOT, 'data', 'daily-brief.json');

const FEEDS = [
  'https://old.reddit.com/r/SolarDIY/new/.rss',
  'https://old.reddit.com/r/MechanicAdvice/new/.rss',
  'https://old.reddit.com/r/Construction/new/.rss',
  'https://old.reddit.com/r/Kenya/new/.rss',
  'https://old.reddit.com/r/UKPersonalFinance/new/.rss',
  'https://old.reddit.com/r/CarTalkUK/new/.rss'
];

const REGIONS = {
  kenya: ['Kenya', 'KES'],
  nairobi: ['Kenya', 'KES'],
  ukpersonalfinance: ['United Kingdom', 'GBP'],
  cartalkuk: ['United Kingdom', 'GBP']
};

const KW_REGEX = /[$£€]\s?\d|\b(ksh|kes)\b|\bquote\b|\bestimate\b|\bproposal\b|\bbid\b|\binvoice\b|\bbill\b|\bovercharg|\blease\b|\bdeposit\b|\bkwh\b|\bkwp\b|\binverter\b|\bbrakes?\b|\brepair|\bfundi\b/i;

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

function writeJson(p, data) {
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + '\n');
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? decodeXmlEntities(m[1]).trim() : '';
}

function extractAtomLink(block) {
  const attr = block.match(/<link[^>]+href=["']([^"']+)["']/i);
  if (attr) return decodeXmlEntities(attr[1]);
  return extractTag(block, 'link');
}

function parseFeedXml(xml) {
  const entries = [];
  const itemMatches = xml.match(/<entry[\s\S]*?<\/entry>|<item[\s\S]*?<\/item>/gi) || [];
  for (const raw of itemMatches) {
    const title = extractTag(raw, 'title');
    const link = extractAtomLink(raw);
    const contentRaw = extractTag(raw, 'content') || extractTag(raw, 'description') || extractTag(raw, 'summary');
    const body = contentRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (link && title) entries.push({ title, link, body });
  }
  return entries;
}

function classifyNiche(text) {
  if (/\b(solar|inverter|kwh|kwp|pv panels?|solar panels?)\b/i.test(text)) return 'solar';
  if (/\b(mechanic|brakes?|rotors?|garage|engine|transmission|oil change|mot)\b/i.test(text)) return 'mechanic';
  if (/\b(hospital|medical|dental|cpt|clinic|er visit|copay|nhif|sha)\b/i.test(text)) return 'medical';
  if (/\b(lease|landlord|tenant|eviction|caretaker)\b/i.test(text)) return 'lease';
  if (/\b(contractor|renovation|remodel|roof|foundation|boq|bid|fundi|mabati|cabro)\b/i.test(text)) return 'construction';
  return null;
}

async function auditViaRender(item) {
  const apiKey = process.env.AUDITOR_API_KEY || '';
  if (!apiKey) return { skipped: true, reason: 'AUDITOR_API_KEY not set' };
  const res = await fetch(`https://global-auditor-api.onrender.com/audit/${item.niche}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey
    },
    body: JSON.stringify({
      text: item.clean_text,
      document_urls: [],
      context_hint: 'Auto-detect',
      country: item.country,
      currency: item.currency
    })
  });
  return res.json().catch(() => ({ error: `HTTP ${res.status}` }));
}

async function draftFallbackReply(item) {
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
          {
            role: 'system',
            content: 'Give a helpful, objective 3-bullet breakdown of potential overcharges or missing checks on this quote/situation without self-promotion links. End with "(Estimate only, not professional advice.)"'
          },
          {
            role: 'user',
            content: `Niche: ${item.niche} (${item.country}/${item.currency})\nPost:\n${item.clean_text.slice(0, 1400)}`
          }
        ]
      })
    });
    const d = await res.json();
    return d?.choices?.[0]?.message?.content?.trim() || '';
  } catch {
    return '';
  }
}

export async function runRedditLeadAuditor({ isDryRun = false } = {}) {
  console.log('=== 01 - Reddit Auto-Lead Auditor Started ===');
  const leadsData = readJson(LEADS_FILE, { leads: [] });
  if (!Array.isArray(leadsData.leads)) leadsData.leads = [];
  const seenUrls = new Set(leadsData.leads.map(l => l.post_url));

  const candidates = [];
  for (const url of FEEDS) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'BuildSmartOS-LeadScout/1.0 (+https://buildsmart-kenya.pages.dev)' }
      });
      if (!res.ok) {
        console.log(`• Feed ${url} returned HTTP ${res.status}`);
        continue;
      }
      const xml = await res.text();
      for (const entry of parseFeedXml(xml)) {
        if (seenUrls.has(entry.link)) continue;
        const clean = `${entry.title}\n\n${entry.body}`.slice(0, 4000);
        if (!KW_REGEX.test(clean)) continue;
        const niche = classifyNiche(clean);
        if (!niche) continue;
        const subMatch = entry.link.match(/\/r\/([^/]+)/i);
        const sub = subMatch ? subMatch[1].toLowerCase() : '';
        const [country, currency] = REGIONS[sub] || ['Auto-detect', 'Auto-detect'];
        seenUrls.add(entry.link);
        candidates.push({
          source: sub ? `reddit/${sub}` : 'rss',
          niche,
          country,
          currency,
          post_title: entry.title,
          post_url: entry.link,
          clean_text: clean
        });
      }
    } catch (err) {
      console.log(`• Feed fetch error (${url}): ${err.message}`);
    }
  }

  const batch = candidates.slice(0, 5);
  console.log(`Found ${candidates.length} new matching posts; processing batch of ${batch.length}`);

  const tasksData = readJson(TASKS_FILE, { tasks: [] });
  if (!Array.isArray(tasksData.tasks)) tasksData.tasks = [];
  const socialData = readJson(SOCIAL_FILE, { posts: [] });
  if (!Array.isArray(socialData.posts)) socialData.posts = [];

  let auditedOk = 0;
  for (const item of batch) {
    if (isDryRun) {
      console.log(`[dry-run] Would audit [${item.niche}] ${item.source}: ${item.post_title.slice(0, 70)}`);
      continue;
    }

    const audit = await auditViaRender(item);
    const renderOk = Boolean(audit && !audit.error && !audit.skipped && (audit.quoted_total !== undefined || audit.billed_total !== undefined || audit.document_type !== undefined));
    const cur = audit?.currency || (item.currency === 'Auto-detect' ? 'USD' : item.currency);
    const quoted = audit?.quoted_total ?? audit?.billed_total ?? null;
    const fair = audit?.fair_target_total ?? null;
    const flags = Array.isArray(audit?.red_flags || audit?.risk_flags) ? (audit.red_flags || audit.risk_flags) : [];

    let readyReply = '';
    if (renderOk) {
      auditedOk++;
      const flagLines = flags.slice(0, 3).map(f => '- ' + (typeof f === 'string' ? f : (f.issue || f.title || JSON.stringify(f)))).join('\n');
      readyReply = [
        `Quick breakdown (${cur} ${quoted ?? 'N/A'}):`,
        fair != null ? `Fair target: ~${cur} ${fair}` : '',
        flagLines,
        '(Estimate only, not professional advice.)'
      ].filter(Boolean).join('\n\n');
    } else {
      readyReply = await draftFallbackReply(item);
    }

    const leadEntry = {
      id: `lead_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      source: item.source,
      niche: item.niche,
      country: item.country,
      currency: cur,
      post_title: item.post_title,
      post_url: item.post_url,
      quoted_total: quoted,
      fair_target_total: fair,
      flag_count: flags.length,
      render_audited: renderOk,
      ready_reply: readyReply,
      status: 'DRAFT - review before replying',
      discovered_at: new Date().toISOString()
    };
    leadsData.leads.unshift(leadEntry);

    // Feed social-queue with anonymized teardown post when Render audit succeeded
    if (renderOk) {
      socialData.posts.unshift({
        id: `reddit_teardown_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        platform: item.niche === 'construction' || item.niche === 'solar' ? 'BuildSmart Kenya' : item.niche === 'lease' ? 'LeaseShield' : 'GariSmart',
        channel: 'facebook',
        content: `Real ${item.niche} quote teardown (${cur} ${quoted ?? 'N/A'} quoted vs ~${cur} ${fair ?? 'N/A'} fair target, ${flags.length} red flag(s) caught).\n\nVerify any Kenyan or international quote before paying: https://buildsmart-kenya.pages.dev\nWhatsApp: +254 740 692 214`,
        link: 'https://buildsmart-kenya.pages.dev',
        status: 'queued',
        generatedBy: 'Scout -> Reddit Lead Auditor',
        createdAt: new Date().toISOString(),
        publishedAt: null
      });
    }
  }

  if (!isDryRun) {
    if (batch.length > 0) {
      const top = batch[0];
      const existingTask = tasksData.tasks.find(t => t.sourceLeadUrl === top.post_url);
      if (!existingTask) {
        tasksData.tasks.unshift({
          id: `tsk_reddit_${Date.now()}`,
          title: `Review ${batch.length} new Reddit lead audit(s) (latest: ${top.source} - ${top.niche})`,
          bot: 'Sales',
          column: 'review',
          status: 'Needs Your OK',
          sourceLeadUrl: top.post_url,
          aiDraft: batch.map(b => `• [${b.source} / ${b.niche}] ${b.post_title} -> ${b.post_url}`).join('\n'),
          createdAt: new Date().toISOString()
        });
      }
      writeJson(TASKS_FILE, { tasks: tasksData.tasks.slice(0, 100) });
    }

    leadsData.leads = leadsData.leads.slice(0, 100);
    leadsData.totalDiscovered = leadsData.leads.length;
    leadsData.totalAudited = leadsData.leads.filter(l => l.render_audited).length;
    leadsData.lastRunAt = new Date().toISOString();
    writeJson(LEADS_FILE, leadsData);

    socialData.totalQueued = socialData.posts.filter(p => p.status === 'queued').length;
    socialData.totalPublished = socialData.posts.filter(p => p.status === 'published').length;
    writeJson(SOCIAL_FILE, socialData);

    const brief = readJson(BRIEF_FILE, {});
    brief.reddit_lead_auditor = {
      lastRunAt: leadsData.lastRunAt,
      newLeadsInLastRun: batch.length,
      renderAuditedInLastRun: auditedOk,
      totalStoredLeads: leadsData.totalDiscovered
    };
    writeJson(BRIEF_FILE, brief);
  }

  console.log(`Reddit Auditor summary: new=${batch.length}, renderAudited=${auditedOk}`);
  return { newLeads: batch.length, auditedOk };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const isDryRun = process.argv.includes('--dry-run');
  runRedditLeadAuditor({ isDryRun }).catch(err => {
    console.error('Reddit Lead Auditor fatal:', err);
    process.exit(1);
  });
}
