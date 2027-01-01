/**
 * Cloudflare Pages Function: /api/live
 * Zero-dependency Gemini Live API (gemini-4-live) WebSocket bridge & status endpoint
 * Note: For Node/Express full-stack dev & production, /api/live-ws runs in server.ts via @google/genai.
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

export async function onRequestGet(context) {
  const { request, env = {} } = context;

  if (request.headers.get('Upgrade') === 'websocket') {
    if (!env.GEMINI_API_KEY) {
      return new Response(JSON.stringify({ ok: false, error: 'GEMINI_API_KEY is not configured.' }), {
        status: 503,
        headers: CORS
      });
    }
    const upstreamUrl = `https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
    return fetch(upstreamUrl, {
      headers: {
        Upgrade: 'websocket'
      }
    });
  }

  return new Response(JSON.stringify({
    ok: true,
    model: 'gemini-4-live',
    apiVersion: 'v1beta',
    configured: Boolean(env.GEMINI_API_KEY)
  }), {
    status: 200,
    headers: CORS
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
