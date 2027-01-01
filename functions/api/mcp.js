/**
 * Cloudflare Pages Function: /api/mcp
 * Zero-Dependency Unified HTTP MCP Tool Hub
 *
 * GET  /api/mcp -> returns the MCP tool manifest
 * POST /api/mcp -> executes { tool, args } across 5 live system tools:
 *   1. check_platforms
 *   2. run_platform_audit
 *   3. paystack_revenue
 *   4. github_commits
 *   5. trigger_social_post
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const PLATFORMS = [
  { id: 'buildsmart', name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya2.pages.dev', niche: 'construction' },
  { id: 'garismart', name: 'GariSmart Kenya', url: 'https://gari-smart.pages.dev', niche: 'mechanic' },
  { id: 'freightcheck', name: 'FreightCheck Kenya', url: 'https://freight-61x.pages.dev', niche: 'freight' },
  { id: 'shambashield', name: 'ShambaShield Kenya', url: 'https://shambashield.pages.dev', niche: 'land' },
  { id: 'leaseshield', name: 'LeaseShield Kenya', url: 'https://lease-dxh.pages.dev', niche: 'lease' }
];

const RENDER_HEALTH_URL = 'https://global-auditor-api.onrender.com/health';
const RENDER_BASE_URL = 'https://global-auditor-api.onrender.com';

const GITHUB_ORG = 'bldsmartkenya-ctrl';
const GITHUB_REPOS = [
  'WORKAREA',
  'buildsmart-kenya2',
  'Gari_Smart',
  'freight',
  'shambashield',
  'LEASE'
];

const TOOL_MANIFEST = [
  {
    name: 'check_platforms',
    description: 'Pings all 5 core BuildSmart .pages.dev platforms plus global-auditor-api.onrender.com/health and returns live HTTP status codes and response times.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: []
    }
  },
  {
    name: 'run_platform_audit',
    description: 'Sends a test or custom JSON payload to any of the 5 platforms /api/ endpoints (or Render auditor) and returns the live audit response.',
    inputSchema: {
      type: 'object',
      properties: {
        platform: { type: 'string', description: 'Platform id (buildsmart, garismart, freightcheck, shambashield, leaseshield) or full base URL' },
        endpoint: { type: 'string', description: 'Optional path under /api/, e.g. /api/audit or /api/health' },
        payload: { type: 'object', description: 'JSON payload to send in the POST request' }
      },
      required: ['platform']
    }
  },
  {
    name: 'paystack_revenue',
    description: 'Queries GET https://api.paystack.co/transaction?perPage=10 using server PAYSTACK_SECRET_KEY and returns recent Kenyan KES M-Pesa/Card transactions and totals.',
    inputSchema: {
      type: 'object',
      properties: {
        perPage: { type: 'number', description: 'Number of transactions to fetch (default 10, max 50)' }
      },
      required: []
    }
  },
  {
    name: 'github_commits',
    description: 'Checks the latest commits across bldsmartkenya-ctrl (WORKAREA, buildsmart-kenya2, Gari_Smart, freight, shambashield, LEASE).',
    inputSchema: {
      type: 'object',
      properties: {
        repos: { type: 'array', items: { type: 'string' }, description: 'Optional subset of repository names' },
        githubToken: { type: 'string', description: 'Optional GitHub token fallback if GITHUB_TOKEN is not configured server-side' }
      },
      required: []
    }
  },
  {
    name: 'trigger_social_post',
    description: 'Dispatches { content, link, platform } directly to SOCIAL_WEBHOOK_URL (Make) to publish immediately to Facebook and LinkedIn.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Post copy to publish' },
        link: { type: 'string', description: 'Target platform URL' },
        platform: { type: 'string', description: 'Brand/platform name (e.g. BuildSmart Kenya, GariSmart)' }
      },
      required: ['content']
    }
  }
];

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}

async function pingEndpoint(name, url) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { 'User-Agent': 'BuildSmart-MCP/1.0' }
    });
    const latencyMs = Date.now() - started;
    let detail = null;
    if (url.endsWith('/health')) {
      try {
        detail = await res.clone().json();
      } catch {
        detail = null;
      }
    }
    return {
      name,
      url,
      status: res.status,
      ok: res.ok,
      latencyMs,
      ...(detail ? { detail } : {})
    };
  } catch (err) {
    return {
      name,
      url,
      status: 0,
      ok: false,
      latencyMs: Date.now() - started,
      error: err && err.name === 'AbortError' ? 'Timeout (8s)' : (err?.message || 'Fetch error')
    };
  } finally {
    clearTimeout(timer);
  }
}

async function handleCheckPlatforms() {
  const checks = [
    ...PLATFORMS.map(p => pingEndpoint(p.name, p.url)),
    pingEndpoint('Render Auditor API (/health)', RENDER_HEALTH_URL)
  ];
  const results = await Promise.all(checks);
  const online = results.filter(r => r.ok).length;
  return {
    tool: 'check_platforms',
    checkedAt: new Date().toISOString(),
    online,
    total: results.length,
    allHealthy: online === results.length,
    platforms: results
  };
}

async function handleRunPlatformAudit(args = {}, env = {}) {
  const rawPlatform = String(args.platform || 'buildsmart').trim().toLowerCase();
  const matched = PLATFORMS.find(
    p => p.id === rawPlatform ||
      p.name.toLowerCase() === rawPlatform ||
      p.url.toLowerCase() === rawPlatform ||
      p.url.toLowerCase().includes(rawPlatform)
  );

  let targetUrl = '';
  if (matched) {
    const ep = String(args.endpoint || '/api/audit').trim();
    const safePath = ep.startsWith('/api/') ? ep : `/api/${ep.replace(/^\/+/, '')}`;
    targetUrl = `${matched.url}${safePath}`;
  } else if (rawPlatform.includes('onrender.com') || rawPlatform === 'render') {
    const ep = String(args.endpoint || '/health').trim();
    const safePath = ep.startsWith('/') ? ep : `/${ep}`;
    targetUrl = `${RENDER_BASE_URL}${safePath}`;
  } else {
    return {
      tool: 'run_platform_audit',
      ok: false,
      error: 'Unknown platform. Allowed: buildsmart, garismart, freightcheck, shambashield, leaseshield, or render.'
    };
  }

  const payload = (args.payload && typeof args.payload === 'object')
    ? args.payload
    : {
        audit_type: matched ? matched.niche : 'construction',
        text: 'MCP automated connectivity & audit check for 3-bedroom residential build BOQ in Kiambu County.',
        country: 'Kenya',
        currency: 'KES',
        site: matched ? matched.id : 'workarea'
      };

  const started = Date.now();
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'BuildSmart-MCP/1.0'
  };
  if (env.AUDITOR_API_KEY) headers['x-api-key'] = env.AUDITOR_API_KEY;

  try {
    const isHealthGet = targetUrl.endsWith('/health') && !args.payload;
    const res = await fetch(targetUrl, {
      method: isHealthGet ? 'GET' : 'POST',
      headers,
      ...(isHealthGet ? {} : { body: JSON.stringify(payload) })
    });
    const text = await res.text();
    let parsed;
    try { parsed = JSON.parse(text); } catch { parsed = { raw: text.slice(0, 1000) }; }
    return {
      tool: 'run_platform_audit',
      platform: matched ? matched.name : 'Render Auditor API',
      targetUrl,
      status: res.status,
      ok: res.ok,
      latencyMs: Date.now() - started,
      response: parsed
    };
  } catch (err) {
    return {
      tool: 'run_platform_audit',
      targetUrl,
      ok: false,
      latencyMs: Date.now() - started,
      error: err?.message || 'Audit request failed'
    };
  }
}

async function handlePaystackRevenue(args = {}, env = {}) {
  const secretKey = env.PAYSTACK_SECRET_KEY || '';
  if (!secretKey) {
    return {
      tool: 'paystack_revenue',
      configured: false,
      ok: false,
      error: 'PAYSTACK_SECRET_KEY is not configured in Cloudflare Pages environment variables.',
      totalKes: 0,
      transactions: []
    };
  }

  const perPage = Math.min(Math.max(Number(args.perPage) || 10, 1), 50);
  try {
    const res = await fetch(`https://api.paystack.co/transaction?perPage=${perPage}`, {
      headers: {
        'Authorization': `Bearer ${secretKey}`,
        'Accept': 'application/json',
        'User-Agent': 'BuildSmart-MCP/1.0'
      }
    });
    const data = await res.json();
    if (!res.ok || data.status === false) {
      return {
        tool: 'paystack_revenue',
        configured: true,
        ok: false,
        status: res.status,
        error: data.message || `Paystack API HTTP ${res.status}`
      };
    }

    const rawTx = Array.isArray(data.data) ? data.data : [];
    const transactions = rawTx.map(t => ({
      reference: t.reference,
      amountKes: Math.round((Number(t.amount) || 0) / 100),
      currency: t.currency || 'KES',
      status: t.status,
      channel: t.channel || 'unknown',
      email: t.customer?.email || '',
      paidAt: t.paid_at || t.created_at
    }));

    const successful = transactions.filter(t => t.status === 'success');
    const totalKes = successful
      .filter(t => t.currency === 'KES')
      .reduce((sum, t) => sum + t.amountKes, 0);

    return {
      tool: 'paystack_revenue',
      configured: true,
      ok: true,
      fetchedAt: new Date().toISOString(),
      count: transactions.length,
      successfulCount: successful.length,
      totalKes,
      transactions
    };
  } catch (err) {
    return {
      tool: 'paystack_revenue',
      configured: true,
      ok: false,
      error: err?.message || 'Failed to query Paystack'
    };
  }
}

async function handleGithubCommits(args = {}, env = {}, body = {}) {
  const token = env.GITHUB_TOKEN || args.githubToken || body.githubToken || '';
  const requested = Array.isArray(args.repos) && args.repos.length > 0
    ? args.repos.filter(r => GITHUB_REPOS.includes(r))
    : GITHUB_REPOS;

  const headers = {
    'Accept': 'application/vnd.github.v3+json',
    'User-Agent': 'BuildSmart-MCP/1.0'
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const repos = await Promise.all(requested.map(async repo => {
    try {
      const res = await fetch(
        `https://api.github.com/repos/${GITHUB_ORG}/${repo}/commits?per_page=3`,
        { headers }
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return {
          repo,
          fullName: `${GITHUB_ORG}/${repo}`,
          ok: false,
          status: res.status,
          error: errData.message || `HTTP ${res.status}`
        };
      }
      const commits = await res.json();
      return {
        repo,
        fullName: `${GITHUB_ORG}/${repo}`,
        ok: true,
        commits: (Array.isArray(commits) ? commits : []).map(c => ({
          sha: c.sha?.substring(0, 7),
          message: c.commit?.message?.split('\n')[0] || '',
          author: c.commit?.author?.name || '',
          date: c.commit?.author?.date || '',
          url: c.html_url || ''
        }))
      };
    } catch (err) {
      return {
        repo,
        fullName: `${GITHUB_ORG}/${repo}`,
        ok: false,
        error: err?.message || 'GitHub fetch failed'
      };
    }
  }));

  return {
    tool: 'github_commits',
    org: GITHUB_ORG,
    authenticated: Boolean(token),
    checkedAt: new Date().toISOString(),
    repos
  };
}

async function handleTriggerSocialPost(args = {}, env = {}) {
  const webhookUrl = env.SOCIAL_WEBHOOK_URL || '';
  const content = String(args.content || '').trim();
  const link = String(args.link || 'https://buildsmart-kenya2.pages.dev').trim();
  const platform = String(args.platform || 'BuildSmart Kenya').trim();

  if (!content) {
    return {
      tool: 'trigger_social_post',
      ok: false,
      error: 'Missing required argument: content'
    };
  }
  if (!webhookUrl) {
    return {
      tool: 'trigger_social_post',
      ok: false,
      configured: false,
      error: 'SOCIAL_WEBHOOK_URL is not configured server-side in Cloudflare Pages.'
    };
  }

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content,
        link,
        platform,
        channels: ['facebook', 'linkedin'],
        source: 'workarea-mcp',
        dispatchedAt: new Date().toISOString()
      })
    });
    const raw = await res.text();
    return {
      tool: 'trigger_social_post',
      ok: res.ok,
      status: res.status,
      platform,
      link,
      webhookResponse: raw.slice(0, 400)
    };
  } catch (err) {
    return {
      tool: 'trigger_social_post',
      ok: false,
      error: err?.message || 'Webhook dispatch failed'
    };
  }
}

export async function onRequestGet() {
  return json({
    protocol: 'mcp-http-v1',
    server: {
      name: 'buildsmart-workarea-mcp',
      version: '1.0.0',
      description: 'Zero-dependency Unified HTTP MCP Tool Hub for BuildSmart Systems'
    },
    tools: TOOL_MANIFEST
  });
}

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  try {
    const body = await request.json().catch(() => ({}));
    const tool = body.tool || body.name || '';
    const args = body.args || body.arguments || {};

    if (!tool) {
      return json({
        error: 'Missing required field: tool',
        availableTools: TOOL_MANIFEST.map(t => t.name)
      }, 400);
    }

    let result;
    switch (tool) {
      case 'check_platforms':
        result = await handleCheckPlatforms();
        break;
      case 'run_platform_audit':
        result = await handleRunPlatformAudit(args, env);
        break;
      case 'paystack_revenue':
        result = await handlePaystackRevenue(args, env);
        break;
      case 'github_commits':
        result = await handleGithubCommits(args, env, body);
        break;
      case 'trigger_social_post':
        result = await handleTriggerSocialPost(args, env);
        break;
      default:
        return json({
          error: `Unknown MCP tool: ${tool}`,
          availableTools: TOOL_MANIFEST.map(t => t.name)
        }, 404);
    }

    return json({ ok: true, ...result });
  } catch (err) {
    return json({ error: err?.message || 'MCP execution error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
