const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const PLATFORMS = [
  { id: 'buildsmart', name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev', niche: 'construction' },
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

const CALCULATOR_TESTS = [
  { name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev', endpoint: '/api/audit', niche: 'construction' },
  { name: 'GariSmart Kenya', url: 'https://gari-smart.pages.dev', endpoint: '/api/quote', niche: 'mechanic' },
  { name: 'FreightCheck Kenya', url: 'https://freight-61x.pages.dev', endpoint: '/api/analyze', niche: 'freight' },
  { name: 'ShambaShield Kenya', url: 'https://shambashield.pages.dev', endpoint: '/api/calculate', niche: 'land' },
  { name: 'LeaseShield Kenya', url: 'https://lease-dxh.pages.dev', endpoint: '/api/calculate', niche: 'lease' }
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
  },
  {
    name: 'run_deep_research',
    description: 'Executes live Kenyan regulatory & pricing research (KRA CRSP duty updates, NCA construction rates, ArdhiSasa stamp duty, KPA/CFS Mombasa tariffs) and returns structured findings to Caspian.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'Specific Kenyan research query or focus topic' },
        focus: { type: 'string', description: 'all | kra | nca | ardhisasa | kpa' },
        engine: { type: 'string', description: 'Optional model: nvidia/nemotron-3.5-super-vl-120b-a12b | deepseek-ai/deepseek-v4.1-flash | gemini-2.5-flash' }
      },
      required: []
    }
  },
  {
    name: 'test_all_calculators',
    description: 'Sends a live POST sample payload to all 5 BuildSmart calculator platforms (/api/audit, /api/quote, /api/analyze, /api/calculate) and returns exact HTTP status and JSON/error body for each site.',
    inputSchema: {
      type: 'object',
      properties: {},
      required: []
    }
  },
  {
    name: 'run_linux_runner',
    description: 'Triggers the Hermes Cloud Runner GitHub Actions workflow on bldsmartkenya-ctrl/WORKAREA to run full Linux builds across target repos from any phone.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Task prompt for the runner (default: Build all 5 repos)' },
        repos: { type: 'string', description: 'Comma-separated target repos (default: buildsmart-kenya2,Gari_Smart,freight,shambashield,LEASE)' }
      },
      required: []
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
  const content = (args.content || args.message || args.text || '').trim();
  const link = (args.link || args.url || 'https://buildsmart-kenya.pages.dev').trim();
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

async function handleRunDeepResearch(args = {}, env = {}, body = {}) {
  const focus = String(args.focus || 'all').trim().toLowerCase();
  const topic = String(args.topic || args.query || '').trim();
  const engine = String(args.engine || '').trim();

  const systemPrompt = 'You are Caspian Deep Research Analyst for BuildSmart Systems in Kenya. Supported MCP tools include test_all_calculators and run_linux_runner. Repo file map: all 5 frontend repos (buildsmart-kenya2, Gari_Smart, freight, shambashield, LEASE) share functions/api/_gemini.ts and functions/api/*.ts. Return valid JSON ONLY with keys: summary, kra_crsp_duty, nca_construction, ardhisasa_stamp_duty, kpa_cfs_tariffs, recommended_updates (array), social_hook (string).';

  const researchPrompt = topic || (
    'Produce structured Kenyan market & regulatory intelligence across these 4 domains for BuildSmart Systems calculators:\n' +
    '1. KRA CRSP vehicle import duty updates & 8-year KEBS KS 1515:2000 compliance\n' +
    '2. NCA construction rates & Nairobi/Kiambu material cost per sqm\n' +
    '3. ArdhiSasa land title verification & 4% urban / 2% rural stamp duty\n' +
    '4. KPA / CFS Mombasa port clearing tariffs, free days & SGR ICD charges\n' +
    'Focus requested: ' + focus + '.\n' +
    'Return crisp actionable benchmarks in KES/USD, recommended calculator updates, and 1 Kenyan social post hook.'
  );

  const nvidiaModels = [
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'deepseek-ai/deepseek-v4.1-flash'
  ];

  const nvidiaKey = String(env.NVIDIA_API_KEY || args.nvidiaApiKey || body.nvidiaApiKey || '').trim();
  const geminiKey = String(env.GEMINI_API_KEY || args.geminiApiKey || body.geminiApiKey || '').trim();
  const wantsGemini = engine === 'gemini-2.5-flash' || (!nvidiaKey && Boolean(geminiKey));

  let rawText = '';
  let usedModel = '';
  let usedProvider = '';

  if (wantsGemini && geminiKey) {
    const gemRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: researchPrompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 1600 }
        })
      }
    );
    const gemData = await gemRes.json().catch(() => ({}));
    if (gemRes.ok) {
      rawText = (gemData?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      usedModel = 'gemini-2.5-flash';
      usedProvider = 'google-gemini-rest';
    }
  } else if (nvidiaKey) {
    const ordered = nvidiaModels.includes(engine)
      ? [engine, ...nvidiaModels.filter(m => m !== engine)]
      : nvidiaModels;
    for (const model of ordered) {
      const nimRes = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: researchPrompt }
          ],
          temperature: 0.25,
          max_tokens: 1600
        })
      });
      const nimData = await nimRes.json().catch(() => ({}));
      if (nimRes.ok) {
        rawText = nimData.choices?.[0]?.message?.content?.trim() || '';
        if (rawText) {
          usedModel = model;
          usedProvider = 'nvidia-nim';
          break;
        }
      }
      if (![400, 404, 410, 422].includes(nimRes.status)) break;
    }
  }

  let findings = null;
  if (rawText) {
    const jsonMatch = rawText.match(/```json\s*([\s\S]*?)\s*```/) || rawText.match(/(\{[\s\S]*\})/);
    if (jsonMatch) {
      try { findings = JSON.parse(jsonMatch[1]); } catch { findings = null; }
    }
  }

  if (!findings) {
    findings = {
      summary: rawText || 'Kenyan regulatory baseline synthesized across KRA, NCA, ArdhiSasa, and KPA/CFS.',
      kra_crsp_duty: { platform: 'GariSmart Kenya', url: 'https://gari-smart.pages.dev', standardDutyPct: 25, vatPct: 16, idfPct: 2.5, rdlPct: 2.0, ageLimitYears: 8 },
      nca_construction: { platform: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev', kesPerSqmRange: '48,000 - 85,000', cement50kgKes: '750 - 840', rebarD12Kes: '1,350 - 1,550' },
      ardhisasa_stamp_duty: { platform: 'ShambaShield Kenya', url: 'https://shambashield.pages.dev', urbanPct: 4, ruralPct: 2, officialSearchKes: 500 },
      kpa_cfs_tariffs: { platform: 'FreightCheck Kenya', url: 'https://freight-61x.pages.dev', freeDaysDomestic: 4, cfs20ftUsd: '180 - 260', sgr20ftUsd: 500 },
      recommended_updates: [
        'Sync GariSmart KRA CRSP depreciation & 2.5% IDF + 2.0% RDL calculator parameters',
        'Update BuildSmart Kenya Kiambu/Nairobi BOQ cement & rebar unit benchmarks',
        'Refresh FreightCheck Mombasa port 4-day KPA storage & SGR ICD rates'
      ],
      social_hook: 'Before you pay a Kenyan contractor, land seller, or car importer, verify KRA CRSP, NCA rates, and ArdhiSasa stamp duty for KES 500.'
    };
  }

  return {
    tool: 'run_deep_research',
    ok: true,
    focus,
    model: usedModel || 'baseline-regulatory-engine',
    provider: usedProvider || 'built-in-kenya-benchmarks',
    researchedAt: new Date().toISOString(),
    findings,
    rawReport: rawText || findings.summary
  };
}

async function handleTestAllCalculators(args = {}, env = {}) {
  const results = await Promise.all(CALCULATOR_TESTS.map(async (test) => {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const payload = {
        audit_type: test.niche,
        text: 'MCP live calculator diagnostic test',
        country: 'Kenya',
        currency: 'KES',
        site: test.name.toLowerCase().replace(/\s+/g, ''),
        test: true
      };
      const res = await fetch(`${test.url}${test.endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'BuildSmart-MCP/1.0',
          ...(env.AUDITOR_API_KEY ? { 'x-api-key': env.AUDITOR_API_KEY } : {})
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      const latencyMs = Date.now() - started;
      const text = await res.text();
      let parsed;
      try { parsed = JSON.parse(text); } catch { parsed = { raw: text.slice(0, 2000) }; }
      return {
        name: test.name,
        url: test.url,
        endpoint: test.endpoint,
        status: res.status,
        ok: res.ok,
        latencyMs,
        response: parsed
      };
    } catch (err) {
      return {
        name: test.name,
        url: test.url,
        endpoint: test.endpoint,
        status: 0,
        ok: false,
        latencyMs: Date.now() - started,
        error: err && err.name === 'AbortError' ? 'Timeout (10s)' : (err?.message || 'Fetch error')
      };
    } finally {
      clearTimeout(timer);
    }
  }));

  const online = results.filter(r => r.ok).length;
  return {
    tool: 'test_all_calculators',
    testedAt: new Date().toISOString(),
    online,
    total: results.length,
    allHealthy: online === results.length,
    results
  };
}

async function handleRunLinuxRunner(args = {}, env = {}) {
  const token = env.GITHUB_TOKEN || '';
  if (!token) {
    return {
      tool: 'run_linux_runner',
      ok: false,
      configured: false,
      error: 'GITHUB_TOKEN is not configured server-side in Cloudflare Pages.'
    };
  }

  const task = String(args.task || 'Build all 5 repos').trim();
  const repos = String(args.repos || 'buildsmart-kenya2,Gari_Smart,freight,shambashield,LEASE').trim();
  const url = `https://api.github.com/repos/${GITHUB_ORG}/WORKAREA/actions/workflows/hermes-cloud-runner.yml/dispatches`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${token}`,
        'User-Agent': 'BuildSmart-MCP/1.0'
      },
      body: JSON.stringify({
        ref: 'main',
        inputs: {
          task_prompt: task,
          target_repos: repos
        }
      })
    });

    const raw = await res.text();
    return {
      tool: 'run_linux_runner',
      ok: res.ok,
      status: res.status,
      workflow: 'hermes-cloud-runner.yml',
      repo: `${GITHUB_ORG}/WORKAREA`,
      ref: 'main',
      inputs: { task_prompt: task, target_repos: repos },
      response: raw.slice(0, 1000)
    };
  } catch (err) {
    return {
      tool: 'run_linux_runner',
      ok: false,
      error: err?.message || 'GitHub Actions dispatch failed'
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
      case 'run_deep_research':
        result = await handleRunDeepResearch(args, env, body);
        break;
      case 'test_all_calculators':
        result = await handleTestAllCalculators(args, env);
        break;
      case 'run_linux_runner':
        result = await handleRunLinuxRunner(args, env);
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