/**
 * Cloudflare Pages Function: /api/tts
 * Zero-dependency fallback endpoint for Gemini TTS (used when running on Cloudflare Pages).
 * On Node/Express (server.ts), /api/tts invokes @google/genai audioAi with gemini-3.8-flash-lite-tts.
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

export async function onRequestPost({ request, env = {} }) {
  try {
    const body = await request.json().catch(() => ({}));
    const text = String(body.text || '').trim().slice(0, 1500);
    if (!text) {
      return new Response(JSON.stringify({ ok: false, error: 'Missing required text' }), { status: 400, headers: CORS });
    }
    const apiKey = String(env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return new Response(JSON.stringify({ ok: false, error: 'GEMINI_API_KEY not configured on server' }), { status: 503, headers: CORS });
    }

    const voice = String(body.voice || 'Charon').trim() || 'Charon';
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/interactions?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Calm, sharp, conversational Kenyan executive operations partner speaking naturally and concisely to Alex Kiigu.'
              }
            ]
          }
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ language: 'en-US', voice }]
        },
        store: false
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return new Response(JSON.stringify({ ok: false, error: data?.error?.message || `TTS HTTP ${res.status}` }), {
        status: res.status,
        headers: CORS
      });
    }

    const audio = data?.output_audio;
    if (!audio?.data) {
      return new Response(JSON.stringify({ ok: false, error: 'No audio output returned' }), { status: 502, headers: CORS });
    }

    return new Response(JSON.stringify({
      ok: true,
      model: 'gemini-3.8-flash-lite-tts',
      voice,
      mimeType: audio.mime_type || 'audio/wav',
      audioBase64: audio.data
    }), { status: 200, headers: CORS });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err?.message || 'TTS error' }), { status: 500, headers: CORS });
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
