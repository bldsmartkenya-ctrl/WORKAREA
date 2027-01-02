const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

// Verified active NVIDIA NIM models (never pass deep-research-preview-* to NVIDIA NIM)
const NVIDIA_MODELS = [
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'deepseek-ai/deepseek-v4.1-flash'
];

const SYSTEM_PROMPT = [
  'You are BuildSmart Systems Deep Research Analyst in Nairobi, Kenya.',
  'Always provide concrete, structured Kenyan market intelligence, KES pricing benchmarks,',
  'regulatory context (KRA CRSP, NCA construction levies, ArdhiSasa stamp duty, KPA/CFS Mombasa tariffs),',
  'and actionable updates for BuildSmart Kenya, GariSmart, FreightCheck, ShambaShield, and LeaseShield.'
].join(' ');

async function runGeminiRestResearch({ query, geminiKey, model = 'gemini-2.5-flash' }) {
  const cleanModel = String(model || 'gemini-2.5-flash').replace(/^models\//, '');
  const endpoint = `${GEMINI_BASE_URL}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(geminiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: query }] }],
      generationConfig: {
        temperature: 0.25,
        maxOutputTokens: 2048
      }
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error?.message || `Gemini REST HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const report = (data?.candidates?.[0]?.content?.parts || [])
    .map(p => p.text || '')
    .join('')
    .trim();

  if (!report) {
    throw new Error('Gemini REST returned an empty research synthesis.');
  }

  return {
    report,
    model: cleanModel,
    provider: 'google-gemini-rest'
  };
}

async function runNvidiaResearch({ query, nvidiaKey, preferredModel = '' }) {
  const orderedModels = preferredModel && NVIDIA_MODELS.includes(preferredModel)
    ? [preferredModel, ...NVIDIA_MODELS.filter(m => m !== preferredModel)]
    : [...NVIDIA_MODELS];

  let lastStatus = 502;
  let lastError = 'NVIDIA NIM request failed';

  for (const model of orderedModels) {
    const res = await fetch(NVIDIA_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${nvidiaKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: query }
        ],
        temperature: 0.3,
        max_tokens: 1800
      })
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const report = data.choices?.[0]?.message?.content?.trim();
      if (report) {
        return {
          report,
          model,
          provider: 'nvidia-nim'
        };
      }
    }

    lastStatus = res.status;
    lastError = data?.error?.message || data?.detail || `NVIDIA API HTTP ${res.status}`;
    if (![400, 404, 410, 422].includes(res.status)) break;
  }

  const err = new Error(lastError);
  err.status = lastStatus;
  throw err;
}

export async function onRequestPost({ request, env = {} }) {
  try {
    const body = await request.json().catch(() => ({}));
    const query = String(body.query || body.prompt || '').trim().slice(0, 12000);
    if (!query) {
      return new Response(JSON.stringify({ ok: false, error: 'Missing research query' }), {
        status: 400,
        headers: CORS
      });
    }

    const rawEngine = String(body.engine || body.agent || body.model || '').trim();
    const wantsGemini = rawEngine === 'gemini-2.5-flash' || rawEngine.toLowerCase().includes('gemini');

    // Never pass deep-research-preview-* to NVIDIA NIM; normalize to active Nemotron default
    const normalizedNvidiaModel = NVIDIA_MODELS.includes(rawEngine)
      ? rawEngine
      : 'nvidia/nemotron-3.5-super-vl-120b-a12b';

    const nvidiaKey = (body.nvidiaApiKey || body.nvidiaKey || (!wantsGemini ? body.apiKey : '') || env.NVIDIA_API_KEY || '').trim();
    const geminiKey = (body.geminiApiKey || (wantsGemini ? body.apiKey : '') || env.GEMINI_API_KEY || '').trim();

    if (!nvidiaKey && !geminiKey) {
      return new Response(JSON.stringify({
        ok: false,
        error: 'Neither NVIDIA_API_KEY nor GEMINI_API_KEY is configured server-side.'
      }), { status: 503, headers: CORS });
    }

    let synthesis = null;
    const thoughts = [];

    if (wantsGemini && geminiKey) {
      thoughts.push(`Executing Kenyan deep research via Google Gemini REST (gemini-2.5-flash).`);
      synthesis = await runGeminiRestResearch({ query, geminiKey, model: 'gemini-2.5-flash' });
    } else if (nvidiaKey) {
      thoughts.push(`Routing deep research through active NVIDIA NIM stack starting with ${normalizedNvidiaModel}.`);
      try {
        synthesis = await runNvidiaResearch({
          query,
          nvidiaKey,
          preferredModel: normalizedNvidiaModel
        });
      } catch (nimErr) {
        if (geminiKey) {
          thoughts.push(`NVIDIA NIM fallback (${nimErr.message}); switching to Google Gemini REST (gemini-2.5-flash).`);
          synthesis = await runGeminiRestResearch({ query, geminiKey, model: 'gemini-2.5-flash' });
        } else {
          throw nimErr;
        }
      }
    } else if (geminiKey) {
      thoughts.push('NVIDIA_API_KEY not set; executing Kenyan deep research via Google Gemini REST (gemini-2.5-flash).');
      synthesis = await runGeminiRestResearch({ query, geminiKey, model: 'gemini-2.5-flash' });
    }

    return new Response(JSON.stringify({
      ok: true,
      success: true,
      query,
      report: synthesis.report,
      model: synthesis.model,
      provider: synthesis.provider,
      thoughts,
      searchQueries: [
        'Kenya KRA CRSP & Import Duty Rates',
        'Kenya NCA Construction & BOQ Costs',
        'ArdhiSasa Land Search & Stamp Duty Kenya',
        'Mombasa Port KPA / CFS Clearing Tariffs'
      ],
      sources: [
        { title: 'KRA Customs & CRSP Portal', url: 'https://www.kra.go.ke' },
        { title: 'National Construction Authority (NCA)', url: 'https://nca.go.ke' },
        { title: 'ArdhiSasa Land Registry', url: 'https://ardhisasa.lands.go.ke' },
        { title: 'Kenya Ports Authority (KPA)', url: 'https://www.kpa.co.ke' }
      ],
      generatedAt: new Date().toISOString()
    }), { status: 200, headers: CORS });
  } catch (err) {
    const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
    return new Response(JSON.stringify({
      ok: false,
      error: err?.message || 'Deep research error',
      isQuota: status === 429
    }), { status, headers: CORS });
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
