#!/usr/bin/env node
/**
 * Caspian Autonomous Health & Auto-Publish Watch
 * Runs automatically via GitHub Actions every 6 hours and on each 3x/day social wave:
 *   1. Pings all 5 live Kenyan .pages.dev platforms + global-auditor-api.onrender.com/health
 *   2. Auto-triggers a fresh Cloudflare Pages deployment via Deploy Hook / Cloudflare API
 *      and logs a priority: "URGENT" alert in data/tasks.json if any platform returns non-200
 *   3. Optionally summarizes recent Paystack transactions when PAYSTACK_SECRET_KEY is configured
 *   4. Invokes scripts/social-autoposter.js so fresh Kenyan posts + video_url dispatch to
 *      SOCIAL_WEBHOOK_URL (Make -> Facebook, LinkedIn, TikTok) with zero manual clicks
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { runSocialAutoposter } from './social-autoposter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const TASKS_FILE = path.join(WORKSPACE_ROOT, 'data', 'tasks.json');
const BRIEF_FILE = path.join(WORKSPACE_ROOT, 'data', 'daily-brief.json');
const CF_API = 'https://api.cloudflare.com/client/v4';

const PLATFORMS = [
  {
    id: 'buildsmart',
    name: 'BuildSmart Kenya',
    url: 'https://buildsmart-kenya.pages.dev',
    projectName: 'buildsmart-kenya',
    repoName: 'buildsmart-kenya2',
    hookEnv: 'CF_HOOK_BUILDSMART'
  },
  {
    id: 'garismart',
    name: 'GariSmart Kenya',
    url: 'https://gari-smart.pages.dev',
    projectName: 'gari-smart',
    repoName: 'Gari_Smart',
    hookEnv: 'CF_HOOK_GARISMART'
  },
  {
    id: 'freightcheck',
    name: 'FreightCheck Kenya',
    url: 'https://freight-61x.pages.dev',
    projectName: 'freight-61x',
    repoName: 'freight',
    hookEnv: 'CF_HOOK_FREIGHT'
  },
  {
    id: 'shambashield',
    name: 'ShambaShield Kenya',
    url: 'https://shambashield.pages.dev',
    projectName: 'shambashield',
    repoName: 'shambashield',
    hookEnv: 'CF_HOOK_SHAMBASHIELD'
  },
  {
    id: 'leaseshield',
    name: 'LeaseShield Kenya',
    url: 'https://lease-dxh.pages.dev',
    projectName: 'lease-dxh',
    repoName: 'LEASE',
    hookEnv: 'CF_HOOK_LEASE'
  }
];

const RENDER_HEALTH_URL = 'https://global-auditor-api.onrender.com/health';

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

async function pingUrl(target, timeoutMs = 15000) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(target.url, {
      method: 'GET',
      signal: controller.signal,
      headers: { 'User-Agent': 'Caspian-Autonomous-Watch/1.0' }
    });
    const latencyMs = Date.now() - started;
    let bodyDetail = null;
    if (target.isRender) {
      bodyDetail = await res.json().catch(() => null);
    }
    const ok = res.status === 200 && (!target.isRender || bodyDetail?.status === 'ok' || res.ok);
    return {
      ...target,
      status: res.status,
      ok,
      latencyMs,
      ...(bodyDetail ? { detail: bodyDetail } : {})
    };
  } catch (err) {
    return {
      ...target,
      status: 0,
      ok: false,
      latencyMs: Date.now() - started,
      error: err?.name === 'AbortError' ? `Timeout (${timeoutMs}ms)` : (err?.message || 'Network error')
    };
  } finally {
    clearTimeout(timer);
  }
}

async function resolveCloudflareAccountId(cfToken) {
  if (process.env.CLOUDFLARE_ACCOUNT_ID) return process.env.CLOUDFLARE_ACCOUNT_ID.trim();
  const res = await fetch(`${CF_API}/accounts?per_page=10`, {
    headers: {
      'Authorization': `Bearer ${cfToken}`,
      'Content-Type': 'application/json'
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(data.result) || data.result.length === 0) {
    throw new Error(`Unable to resolve Cloudflare Account ID (HTTP ${res.status})`);
  }
  return data.result[0].id;
}

async function listPagesProjects(cfToken, accountId) {
  const res = await fetch(`${CF_API}/accounts/${accountId}/pages/projects`, {
    headers: {
      'Authorization': `Bearer ${cfToken}`,
      'Content-Type': 'application/json'
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    throw new Error(`Cloudflare Pages project list failed (HTTP ${res.status})`);
  }
  return Array.isArray(data.result) ? data.result : [];
}

async function triggerCloudflareRedeploy(platform, cfContext) {
  // 1. Prefer explicit Deploy Hook URL if set for this platform
  const hookUrl = process.env[platform.hookEnv] || process.env.CLOUDFLARE_DEPLOY_HOOK || '';
  if (hookUrl && !process.env.CLOUDFLARE_API_TOKEN) {
    const res = await fetch(hookUrl, { method: 'POST' });
    return {
      platform: platform.name,
      method: 'deploy_hook',
      triggered: res.ok,
      status: res.status
    };
  }

  // 2. If specific per-platform hook is configured, fire it directly
  if (process.env[platform.hookEnv]) {
    const res = await fetch(process.env[platform.hookEnv], { method: 'POST' });
    if (res.ok) {
      return {
        platform: platform.name,
        method: 'deploy_hook',
        triggered: true,
        status: res.status
      };
    }
  }

  // 3. Use Cloudflare Pages API with CLOUDFLARE_API_TOKEN
  const cfToken = process.env.CLOUDFLARE_API_TOKEN || '';
  if (!cfToken) {
    if (hookUrl) {
      const res = await fetch(hookUrl, { method: 'POST' });
      return { platform: platform.name, method: 'deploy_hook', triggered: res.ok, status: res.status };
    }
    return {
      platform: platform.name,
      method: 'none',
      triggered: false,
      error: 'Neither CLOUDFLARE_API_TOKEN nor Deploy Hook is configured'
    };
  }

  try {
    if (!cfContext.accountId) {
      cfContext.accountId = await resolveCloudflareAccountId(cfToken);
      cfContext.projects = await listPagesProjects(cfToken, cfContext.accountId);
    }

    const hostPrefix = platform.url.replace(/^https?:\/\//, '').split('.')[0].toLowerCase();
    const matched = (cfContext.projects || []).find(p => {
      const subdomain = String(p.subdomain || '').toLowerCase();
      const name = String(p.name || '').toLowerCase();
      const repo = String(p.source?.config?.repo_name || '').toLowerCase();
      const domains = Array.isArray(p.domains) ? p.domains.map(d => String(d).toLowerCase()) : [];
      return (
        subdomain === `${hostPrefix}.pages.dev` ||
        domains.includes(`${hostPrefix}.pages.dev`) ||
        name === platform.projectName.toLowerCase() ||
        name === hostPrefix ||
        (platform.repoName && repo === platform.repoName.toLowerCase())
      );
    });

    const projectId = matched?.name || platform.projectName;
    const res = await fetch(`${CF_API}/accounts/${cfContext.accountId}/pages/projects/${encodeURIComponent(projectId)}/deployments`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${cfToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ branch: 'main' })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success !== false) {
      return {
        platform: platform.name,
        project: projectId,
        method: 'cloudflare_api',
        triggered: true,
        deploymentId: data.result?.id || null,
        stage: data.result?.latest_stage?.name || 'queued'
      };
    }

    // Fallback to global deploy hook if API returned error
    if (hookUrl) {
      const hookRes = await fetch(hookUrl, { method: 'POST' });
      return {
        platform: platform.name,
        project: projectId,
        method: 'deploy_hook_fallback',
        triggered: hookRes.ok,
        status: hookRes.status,
        apiError: JSON.stringify(data.errors || data).slice(0, 180)
      };
    }

    return {
      platform: platform.name,
      project: projectId,
      method: 'cloudflare_api',
      triggered: false,
      status: res.status,
      error: JSON.stringify(data.errors || data).slice(0, 200)
    };
  } catch (err) {
    return {
      platform: platform.name,
      method: 'cloudflare_api',
      triggered: false,
      error: err?.message || 'Cloudflare redeploy error'
    };
  }
}

async function fetchPaystackSnapshot() {
  const secret = process.env.PAYSTACK_SECRET_KEY || '';
  if (!secret) return { configured: false };
  try {
    const res = await fetch('https://api.paystack.co/transaction?perPage=10', {
      headers: { 'Authorization': `Bearer ${secret}`, 'Accept': 'application/json' }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.status === false) {
      return { configured: true, ok: false, status: res.status, error: data.message || 'Paystack error' };
    }
    const tx = Array.isArray(data.data) ? data.data : [];
    const totalKes = tx
      .filter(t => t.status === 'success' && (t.currency || 'KES') === 'KES')
      .reduce((sum, t) => sum + Math.round((Number(t.amount) || 0) / 100), 0);
    return { configured: true, ok: true, count: tx.length, totalKes };
  } catch (err) {
    return { configured: true, ok: false, error: err?.message || 'Paystack fetch error' };
  }
}

const MARKET_INTEL_FILE = path.join(WORKSPACE_ROOT, 'data', 'market-intel.json');

async function runWeeklyMarketIntelRefresh({ isDryRun = false, forceMarket = false } = {}) {
  const existing = readJsonSafe(MARKET_INTEL_FILE, { domains: {} });
  const lastMs = existing.lastRefreshedAt ? Date.parse(existing.lastRefreshedAt) : 0;
  const ageDays = lastMs ? (Date.now() - lastMs) / (1000 * 60 * 60 * 24) : 999;

  if (!forceMarket && ageDays < 7 && existing?.domains?.kra_crsp && existing?.domains?.nca_construction) {
    console.log(`--- Market Intel fresh (${ageDays.toFixed(1)}d old; weekly threshold 7d). Skipping refresh. ---`);
    return { refreshed: false, ageDays: Number(ageDays.toFixed(1)) };
  }

  console.log('--- Running Weekly Kenyan Market & Regulatory Refresh (KRA / NCA / KPA / ArdhiSasa) ---');
  if (isDryRun) {
    console.log('[dry-run] Would refresh Kenyan KRA / NCA / KPA / ArdhiSasa benchmarks into data/market-intel.json');
    return { refreshed: false, dryRun: true };
  }

  const prompt = [
    'Generate updated Kenyan market & regulatory calculator benchmarks across 4 sectors for BuildSmart Systems:',
    '1. kra_crsp (GariSmart: 8-year KEBS KS 1515:2000 rule, 25% import duty, excise, 16% VAT, 2.5% IDF, 2.0% RDL)',
    '2. nca_construction (BuildSmart Kenya: KES/sqm residential cost Nairobi/Kiambu, cement 50kg KES, rebar D12 KES, NCA registration threshold)',
    '3. kpa_cfs_tariffs (FreightCheck: KPA free days, 20ft/40ft CFS handling USD, SGR Mombasa-Nairobi ICD rate)',
    '4. ardhisasa_stamp_duty (ShambaShield: 4% urban municipal vs 2% rural stamp duty, ArdhiSasa official search KES 500)',
    'Return valid JSON with keys: lastSummary (string), kra_summary, nca_summary, kpa_summary, ardhisasa_summary.'
  ].join('\n');

  let aiSummary = null;
  const nvidiaKey = process.env.NVIDIA_API_KEY || '';
  const geminiKey = process.env.GEMINI_API_KEY || '';

  if (nvidiaKey) {
    for (const model of ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia/nemotron-3.5-lightning-30b-a3b', 'deepseek-ai/deepseek-v4.1-flash']) {
      try {
        const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${nvidiaKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            stream: false,
            messages: [
              { role: 'system', content: 'Return JSON only with Kenyan market & regulatory summaries.' },
              { role: 'user', content: prompt }
            ],
            temperature: 0.2,
            max_tokens: 900
          })
        });
        const data = await res.json().catch(() => ({}));
        const raw = data?.choices?.[0]?.message?.content || '';
        if (res.ok && raw) {
          const m = raw.match(/```json\s*([\s\S]*?)\s*```/) || raw.match(/(\{[\s\S]*\})/);
          if (m) aiSummary = JSON.parse(m[1]);
          break;
        }
      } catch {
        // try next fallback
      }
    }
  } else if (geminiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 900 }
          })
        }
      );
      const data = await res.json().catch(() => ({}));
      const raw = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
      const m = raw.match(/```json\s*([\s\S]*?)\s*```/) || raw.match(/(\{[\s\S]*\})/);
      if (m) aiSummary = JSON.parse(m[1]);
    } catch {
      // keep verified baseline
    }
  }

  const now = new Date().toISOString();
  const updated = {
    organization: existing.organization || 'BuildSmart Systems',
    region: existing.region || 'Kenya (Nairobi / Kiambu / Mombasa)',
    currency: 'KES',
    lastRefreshedAt: now,
    refreshCadenceDays: 7,
    domains: {
      kra_crsp: {
        ...(existing.domains?.kra_crsp || {}),
        label: 'KRA CRSP Vehicle Import Duty',
        platform: 'GariSmart Kenya',
        url: 'https://gari-smart.pages.dev',
        summary: aiSummary?.kra_summary || existing.domains?.kra_crsp?.summary || 'KRA CRSP schedule with 25% import duty, 16% VAT, 2.5% IDF, 2% RDL under 8-year KEBS cap.',
        updatedAt: now
      },
      nca_construction: {
        ...(existing.domains?.nca_construction || {}),
        label: 'NCA Construction & Material Rates',
        platform: 'BuildSmart Kenya',
        url: 'https://buildsmart-kenya.pages.dev',
        summary: aiSummary?.nca_summary || existing.domains?.nca_construction?.summary || 'Nairobi & Kiambu residential BOQ material rates and NCA registration benchmarks.',
        updatedAt: now
      },
      kpa_cfs_tariffs: {
        ...(existing.domains?.kpa_cfs_tariffs || {}),
        label: 'KPA / CFS Mombasa Port Clearing Tariffs',
        platform: 'FreightCheck Kenya',
        url: 'https://freight-61x.pages.dev',
        summary: aiSummary?.kpa_summary || existing.domains?.kpa_cfs_tariffs?.summary || 'Mombasa port KPA storage free days, CFS fees, and SGR ICD corridor benchmarks.',
        updatedAt: now
      },
      ardhisasa_stamp_duty: {
        ...(existing.domains?.ardhisasa_stamp_duty || {}),
        label: 'ArdhiSasa Title Search & Land Stamp Duty',
        platform: 'ShambaShield Kenya',
        url: 'https://shambashield.pages.dev',
        summary: aiSummary?.ardhisasa_summary || existing.domains?.ardhisasa_stamp_duty?.summary || 'ArdhiSasa encumbrance verification & 4% urban / 2% rural stamp duty.',
        updatedAt: now
      }
    },
    lastSummary: aiSummary?.lastSummary || `Weekly Kenyan KRA/NCA/KPA/ArdhiSasa market & regulatory refresh completed at ${now}.`
  };

  writeJsonSafe(MARKET_INTEL_FILE, updated);
  console.log('✓ Updated data/market-intel.json with weekly Kenyan benchmarks.');
  return { refreshed: true, refreshedAt: now, usedAi: Boolean(aiSummary) };
}

export async function runCaspianWatch({ isDryRun = false, forceSocial = false, forceMarket = false } = {}) {
  const checkedAt = new Date().toISOString();
  console.log(`=== Caspian Autonomous Watch Started (${checkedAt}) ===`);

  const targets = [
    ...PLATFORMS.map(p => ({ ...p, isRender: false })),
    { id: 'render-auditor', name: 'Render Auditor API', url: RENDER_HEALTH_URL, isRender: true }
  ];

  const checks = await Promise.all(targets.map(t => pingUrl(t, t.isRender ? 45000 : 15000)));
  for (const c of checks) {
    console.log(`  ${c.ok ? '✓' : '✗'} ${c.name} (${c.url}) -> HTTP ${c.status} (${c.latencyMs}ms)${c.error ? ' | ' + c.error : ''}`);
  }

  const failures = checks.filter(c => c.status !== 200 || !c.ok);
  const redeployResults = [];

  if (failures.length > 0 && !isDryRun) {
    const cfContext = { accountId: null, projects: [] };
    for (const fail of failures) {
      if (!fail.isRender) {
        console.log(`! Triggering Cloudflare Pages redeploy for ${fail.name}...`);
        const deployRes = await triggerCloudflareRedeploy(fail, cfContext);
        redeployResults.push(deployRes);
        console.log(`  -> Deploy result: ${JSON.stringify(deployRes)}`);
      } else if (process.env.RENDER_DEPLOY_HOOK_URL) {
        const renderHook = await fetch(process.env.RENDER_DEPLOY_HOOK_URL, { method: 'POST' }).catch(e => ({ ok: false, status: 0, error: e.message }));
        redeployResults.push({
          platform: fail.name,
          method: 'render_deploy_hook',
          triggered: Boolean(renderHook.ok),
          status: renderHook.status || 0
        });
      } else {
        redeployResults.push({
          platform: fail.name,
          method: 'none',
          triggered: false,
          note: 'Render /health failed and RENDER_DEPLOY_HOOK_URL is not set'
        });
      }
    }

    // Log urgent alert in data/tasks.json
    const tasksData = readJsonSafe(TASKS_FILE, { tasks: [] });
    if (!Array.isArray(tasksData.tasks)) tasksData.tasks = [];

    const failedSummary = failures.map(f => `${f.name} (${f.url} -> HTTP ${f.status}${f.error ? ' ' + f.error : ''})`).join('; ');
    tasksData.tasks.unshift({
      id: `tsk_caspian_urgent_${Date.now()}`,
      title: `URGENT: Platform health alert (${failures.map(f => f.name).join(', ')})`,
      priority: 'URGENT',
      bot: 'Caspian',
      column: 'blocked',
      status: 'Needs Your OK',
      aiDraft: [
        `Checked At: ${checkedAt}`,
        `Failed Endpoints: ${failedSummary}`,
        `Auto-Redeploy Actions: ${JSON.stringify(redeployResults, null, 2)}`,
        '',
        'Telemetry:',
        ...checks.map(c => `- ${c.name}: HTTP ${c.status} (${c.latencyMs}ms)`)
      ].join('\n'),
      createdAt: checkedAt
    });
    writeJsonSafe(TASKS_FILE, { tasks: tasksData.tasks.slice(0, 100) });
    console.log(`! Logged URGENT alert in data/tasks.json for ${failures.length} endpoint(s).`);
  }

  // Weekly Kenyan market & regulatory refresh (KRA / NCA / KPA / ArdhiSasa -> data/market-intel.json)
  const marketIntel = await runWeeklyMarketIntelRefresh({ isDryRun, forceMarket });

  // Paystack snapshot + daily-brief update
  const paystack = isDryRun ? { dryRun: true } : await fetchPaystackSnapshot();

  if (!isDryRun) {
    const brief = readJsonSafe(BRIEF_FILE, {});
    brief.caspian_watch = {
      checkedAt,
      healthy: failures.length === 0,
      online: checks.filter(c => c.ok).length,
      total: checks.length,
      platforms: checks.map(c => ({
        id: c.id,
        name: c.name,
        url: c.url,
        status: c.status,
        ok: c.ok,
        latencyMs: c.latencyMs,
        ...(c.error ? { error: c.error } : {})
      })),
      redeployResults,
      marketIntel,
      paystack
    };
    writeJsonSafe(BRIEF_FILE, brief);
  }

  // Automatically run Kenyan social publisher so fresh posts + video_url go to SOCIAL_WEBHOOK_URL
  console.log('--- Running Kenyan Social Autoposter ---');
  const socialResult = await runSocialAutoposter({ isDryRun, force: forceSocial });

  console.log(`=== Caspian Autonomous Watch Complete (failures=${failures.length}, socialPublished=${socialResult?.published || 0}) ===`);
  return {
    checkedAt,
    healthy: failures.length === 0,
    failures: failures.length,
    redeployResults,
    marketIntel,
    paystack,
    socialResult
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const isDryRun = process.argv.includes('--dry-run');
  const forceSocial = process.argv.includes('--force-social');
  const forceMarket = process.argv.includes('--force-market');
  runCaspianWatch({ isDryRun, forceSocial, forceMarket }).catch(err => {
    console.error('Caspian Autonomous Watch fatal error:', err);
    process.exit(1);
  });
}
