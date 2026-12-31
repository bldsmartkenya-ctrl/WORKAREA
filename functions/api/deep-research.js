const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json().catch(() => ({}));
    const query = (body.query || body.prompt || '').trim();
    if (!query) {
      return new Response(JSON.stringify({ ok: false, error: 'Missing research query' }), { status: 400, headers: CORS });
    }

    const nvidiaKey = (body.apiKey || env.NVIDIA_API_KEY || '').trim();
    if (!nvidiaKey) {
      return new Response(JSON.stringify({ ok: false, error: 'NVIDIA_API_KEY not configured' }), { status: 400, headers: CORS });
    }

    const res = await fetch('https://nvidia.com', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${nvidiaKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'meta/llama-3.3-70b-instruct',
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

    const data = await res.json();
    if (!res.ok) {
      return new Response(JSON.stringify({ ok: false, error: data.error?.message || `NVIDIA API ${res.status}` }), { status: 500, headers: CORS });
    }

    const report = data.choices?.[0]?.message?.content || 'No research output returned.';
    return new Response(JSON.stringify({ ok: true, report, model: 'meta/llama-3.3-70b-instruct' }), { status: 200, headers: CORS });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message || 'Deep research error' }), { status: 500, headers: CORS });
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
