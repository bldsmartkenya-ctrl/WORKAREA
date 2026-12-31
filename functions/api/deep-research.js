import { adminJson, corsHeaders, requireAdmin } from './_admin.js';

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const MODELS = [
  'nvidia/nemotron-3-super-120b-a12b',
  'meta/llama-3.3-70b-instruct',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3-ultra-550b-a55b'
];

export async function onRequestPost({ request, env = {} }) {
  const denied = requireAdmin(request, env);
  if (denied) return adminJson(request, { ok: false, error: denied.error }, denied.status, 'POST, OPTIONS');
  try {
    const body = await request.json().catch(() => ({}));
    const query = String(body.query || body.prompt || '').trim().slice(0, 12000);
    if (!query) {
      return adminJson(request, { ok: false, error: 'Missing research query' }, 400, 'POST, OPTIONS');
    }

    const nvidiaKey = String(env.NVIDIA_API_KEY || '').trim();
    if (!nvidiaKey) {
      return adminJson(request, { ok: false, error: 'NVIDIA_API_KEY not configured server-side' }, 503, 'POST, OPTIONS');
    }

    let data;
    let lastResponse;
    for (const model of MODELS) {
      lastResponse = await fetch(NVIDIA_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [
            {
              role: 'system',
              content: 'You are BuildSmart Systems Deep Research Analyst in Nairobi, Kenya. Provide concrete, structured market intelligence, Kenyan KES pricing benchmarks, regulatory context, and actionable next steps.'
            },
            { role: 'user', content: query }
          ],
          temperature: 0.3,
          max_tokens: 1500
        })
      });
      data = await lastResponse.json().catch(() => ({}));
      if (lastResponse.ok) {
        const report = data.choices?.[0]?.message?.content;
        if (!report) break;
        return adminJson(request, { ok: true, success: true, report, model }, 200, 'POST, OPTIONS');
      }
      if (![400, 404, 410].includes(lastResponse.status)) break;
    }

    return adminJson(request, {
      ok: false,
      error: data?.error?.message || `NVIDIA API ${lastResponse?.status || 502}`
    }, lastResponse?.status || 502, 'POST, OPTIONS');
  } catch (err) {
    return adminJson(request, { ok: false, error: err.message || 'Deep research error' }, 500, 'POST, OPTIONS');
  }
}

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: corsHeaders(request, 'POST, OPTIONS') });
}
