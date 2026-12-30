#!/usr/bin/env node
/**
 * 08 - 24/7 QA & Health Monitor Agent — Migrated from n8n to Node ESM
 * Checks https://global-auditor-api.onrender.com/health, optional synthetic /audit/mechanic,
 * and all 5 BuildSmart core .pages.dev properties. Records telemetry to data/daily-brief.json
 * and creates an urgent Keeper card in data/tasks.json if a service is unhealthy.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const BRIEF_FILE = path.join(WORKSPACE_ROOT, 'data', 'daily-brief.json');
const TASKS_FILE = path.join(WORKSPACE_ROOT, 'data', 'tasks.json');

const CORE_SITES = [
  'https://buildsmart-kenya.pages.dev',
  'https://gari-smart.pages.dev',
  'https://freight-61x.pages.dev',
  'https://shambashield.pages.dev',
  'https://lease-dxh.pages.dev'
];

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

function writeJson(p, data) {
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + '\n');
}

async function fetchWithTimeout(url, opts = {}, ms = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function runQaHealthMonitor({ isDryRun = false } = {}) {
  console.log('=== 08 - QA & Health Monitor Started ===');
  const checkedAt = new Date().toISOString();

  if (isDryRun) {
    console.log('[dry-run] Would check Render /health, synthetic /audit/mechanic, and 5 core .pages.dev sites');
    return { dryRun: true };
  }

  // 1. Render /health
  let renderHealthOk = false;
  let renderDetail = '';
  try {
    const res = await fetchWithTimeout('https://global-auditor-api.onrender.com/health', {}, 45000);
    const data = await res.json().catch(() => ({}));
    renderHealthOk = res.ok && data.status === 'ok';
    renderDetail = renderHealthOk ? 'ok' : `HTTP ${res.status} ${JSON.stringify(data).slice(0, 140)}`;
  } catch (err) {
    renderDetail = err.message;
  }

  // 2. Synthetic /audit/mechanic check (when AUDITOR_API_KEY configured)
  let syntheticAuditOk = null;
  let auditDetail = 'skipped (AUDITOR_API_KEY not set)';
  const apiKey = process.env.AUDITOR_API_KEY || '';
  if (apiKey) {
    try {
      const res = await fetchWithTimeout('https://global-auditor-api.onrender.com/audit/mechanic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify({
          text: 'Brake pads $280, labor $455, total $735',
          document_urls: [],
          context_hint: 'Auto-detect',
          country: 'Auto-detect',
          currency: 'Auto-detect'
        })
      }, 60000);
      const a = await res.json().catch(() => ({}));
      syntheticAuditOk = res.ok && !a.error && (a.document_type !== undefined || a.quoted_total !== undefined);
      auditDetail = syntheticAuditOk ? 'ok' : `HTTP ${res.status} ${JSON.stringify(a).slice(0, 140)}`;
    } catch (err) {
      syntheticAuditOk = false;
      auditDetail = err.message;
    }
  }

  // 3. Core 5 Cloudflare Pages sites
  const sites = [];
  for (const url of CORE_SITES) {
    try {
      const res = await fetchWithTimeout(url, { method: 'HEAD' }, 12000);
      sites.push({ url, status: res.status, ok: res.ok });
    } catch (err) {
      sites.push({ url, status: 0, ok: false, error: err.message });
    }
  }

  const failedSites = sites.filter(s => !s.ok);
  const overallHealthy = renderHealthOk && (syntheticAuditOk !== false) && failedSites.length === 0;

  const brief = readJson(BRIEF_FILE, {});
  brief.qa_health = {
    checkedAt,
    healthy: overallHealthy,
    renderHealthOk,
    renderDetail,
    syntheticAuditOk,
    auditDetail,
    sitesOk: sites.filter(s => s.ok).length,
    sitesTotal: sites.length,
    failedSites
  };
  writeJson(BRIEF_FILE, brief);

  if (!overallHealthy) {
    const tasksData = readJson(TASKS_FILE, { tasks: [] });
    if (!Array.isArray(tasksData.tasks)) tasksData.tasks = [];
    tasksData.tasks.unshift({
      id: `tsk_qa_alert_${Date.now()}`,
      title: `ALERT: QA Health Check failed (${!renderHealthOk ? 'Render /health' : failedSites.map(f => f.url).join(', ') || 'Audit check'})`,
      bot: 'Keeper',
      column: 'blocked',
      status: 'Needs Your OK',
      aiDraft: `Checked: ${checkedAt}\nRender /health: ${renderDetail}\nSynthetic Audit: ${auditDetail}\nFailed Sites: ${JSON.stringify(failedSites)}`,
      createdAt: checkedAt
    });
    writeJson(TASKS_FILE, { tasks: tasksData.tasks.slice(0, 100) });
  }

  console.log(`QA Health summary: healthy=${overallHealthy}, render=${renderHealthOk}, sites=${sites.filter(s => s.ok).length}/${sites.length}`);
  return brief.qa_health;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const isDryRun = process.argv.includes('--dry-run');
  runQaHealthMonitor({ isDryRun }).catch(err => {
    console.error('QA Monitor fatal:', err);
    process.exit(1);
  });
}
