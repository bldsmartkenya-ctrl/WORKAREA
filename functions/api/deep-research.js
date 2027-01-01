const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const MODELS = [
  'meta/llama-3.3-70b-instruct',
  'meta/llama-3.1-70b-instruct',
  'deepseek-ai/deepseek-r1'
];

export async function onRequestPost({ request, env = {} }) {
  try {
    const body = await request.json().catch(() => ({}));
    const query = String(body.query || body.prompt || '').trim().slice(0, 12000);
    if (!query) {
      return new Response(JSON.stringify({ ok: false, error: 'Missing research query' }), { status: 400, headers: CORS });
    }

    const nvidiaKey = String(body.apiKey || env.NVIDIA_API_KEY || '').trim();
    if (!nvidiaKey) {
      return new Response(JSON.stringify({ ok: false, error: 'NVIDIA_API_KEY not configured server-side' }), { status: 503, headers: CORS });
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
        return new Response(JSON.stringify({ ok: true, success: true, report, model }), { status: 200, headers: CORS });
      }
      if (![400, 404, 410].includes(lastResponse.status)) break;
    }

    return new Response(JSON.stringify({
      ok: false,
      error: data?.error?.message || `NVIDIA API ${lastResponse?.status || 502}`
    }), { status: lastResponse?.status || 502, headers: CORS });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message || 'Deep research error' }), { status: 500, headers: CORS });
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
