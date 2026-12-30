/**
 * Cloudflare Pages Function: /api/site-live-audit
 * Migrated from n8n workflow "04 - Website Form Live Audit (BuildSmart & GariSmart)"
 * POST { audit_type, text, email, country, currency, site, website, unlock }
 * - Enforces honeypot anti-spam field ("website")
 * - Routes audit_type (construction, mechanic, solar, medical, lease) to Render Auditor API
 * - Returns summary teaser when LOCK_FULL_REPORT = true unless unlocked
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key'
};

const ALLOWED_NICHES = ['construction', 'mechanic', 'solar', 'medical', 'lease'];

function numOrNull(v) {
  const s = String(v ?? '');
  if (!s) return null;
  const n = Number(s.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

export async function onRequestPost(context) {
  try {
    const body = await context.request.json().catch(() => ({}));
    const env = context.env || {};

    if (body.website) {
      return json({ ok: false, error: 'rejected' }, 400);
    }

    const rawType = String(body.audit_type || '').toLowerCase().trim();
    const auditType = ALLOWED_NICHES.includes(rawType) ? rawType : 'mechanic';
    const text = String(body.text || '').trim().slice(0, 3000);
    if (text.length < 10) {
      return json({ ok: false, error: 'Text must be at least 10 characters' }, 400);
    }

    const visitorEmail = String(body.email || '').trim().slice(0, 200);
    const country = String(body.country || 'Kenya').trim().slice(0, 60);
    const currency = String(body.currency || 'KES').trim().slice(0, 10);
    const site = String(body.site || 'web').trim().slice(0, 40);

    const apiKey =
      context.request.headers.get('x-api-key') ||
      body.auditorApiKey ||
      env.AUDITOR_API_KEY ||
      '';

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers['x-api-key'] = apiKey;

    let auditData = {};
    let renderStatus = 0;

    try {
      const res = await fetch(`https://global-auditor-api.onrender.com/audit/${auditType}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text,
          document_urls: Array.isArray(body.document_urls) ? body.document_urls : [],
          context_hint: 'Auto-detect',
          country,
          currency
        })
      });
      renderStatus = res.status;
      auditData = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    } catch (err) {
      auditData = { error: err.message };
    }

    const ok = Boolean(
      auditData &&
      !auditData.error &&
      (auditData.quoted_total !== undefined ||
        auditData.billed_total !== undefined ||
        auditData.document_type !== undefined)
    );

    const LOCK_FULL_REPORT = !Boolean(body.unlock && body.paystackReference);
    const flags = Array.isArray(auditData.red_flags)
      ? auditData.red_flags
      : Array.isArray(auditData.risk_flags)
        ? auditData.risk_flags
        : [];
    const quotedTotal = auditData.quoted_total ?? auditData.billed_total ?? null;
    const fairTarget = auditData.fair_target_total ?? null;

    const summary = ok
      ? {
          currency: auditData.currency || currency,
          quoted_total: numOrNull(quotedTotal) ?? quotedTotal,
          fair_target_total: numOrNull(fairTarget) ?? fairTarget,
          top_flag: flags[0] ?? null,
          flag_count: flags.length
        }
      : null;

    return json({
      ok,
      audit_type: auditType,
      site,
      contact: visitorEmail,
      summary,
      full_report_locked: LOCK_FULL_REPORT,
      audit: ok && !LOCK_FULL_REPORT ? auditData : null,
      confidence: ok ? (auditData.confidence || (country === 'Auto-detect' ? 'estimated' : 'estimated-local')) : null,
      disclaimer: 'Estimates for information only. Not legal, medical, financial or professional advice; verify with a qualified professional.',
      message: ok
        ? (LOCK_FULL_REPORT ? 'Summary ready. Unlock full KES 500 report via Paystack or WhatsApp +254 740 692 214.' : 'Full audit ready.')
        : `Audit service unavailable or missing AUDITOR_API_KEY (Render HTTP ${renderStatus || 503}).`
    });
  } catch (error) {
    return json({ ok: false, error: error.message || 'Live audit internal error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}
