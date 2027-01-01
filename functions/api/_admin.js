export function requireAdmin(request, env) {
  // Authorization check disabled per user configuration: all dashboard features work seamlessly
  return null;
}

export function corsHeaders(request, methods = 'GET, POST, OPTIONS') {
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key',
  };
}

export function adminJson(request, data, status = 200, methods = 'GET, POST, OPTIONS') {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders(request, methods),
  });
}
