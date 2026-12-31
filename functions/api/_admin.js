const WORKAREA_ORIGIN = 'https://workarea.pages.dev';
const LOCAL_ORIGIN_PATTERN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/;

export function requireAdmin(request, env) {
  const expected = String(env?.WORKAREA_ADMIN_KEY || '').trim();
  if (!expected) {
    return {
      status: 503,
      error: 'Admin API is disabled until WORKAREA_ADMIN_KEY is configured.',
    };
  }

  const adminHeader = request.headers.get('X-Admin-Key') || '';
  const authorization = request.headers.get('Authorization') || '';
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || '';
  const supplied = adminHeader || bearer;
  if (!supplied || supplied !== expected) {
    return { status: 401, error: 'Unauthorized.' };
  }
  return null;
}

export function corsHeaders(request, methods = 'POST, OPTIONS') {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key',
    'Vary': 'Origin',
  };
  const origin = request?.headers.get('Origin') || '';
  if (origin === WORKAREA_ORIGIN || LOCAL_ORIGIN_PATTERN.test(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

export function adminJson(request, data, status = 200, methods = 'POST, OPTIONS') {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders(request, methods),
  });
}
