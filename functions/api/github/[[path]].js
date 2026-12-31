import { adminJson, corsHeaders, requireAdmin } from '../_admin.js';

const GITHUB_API = 'https://api.github.com';
const ALLOWED_OWNERS = new Set(['bldsmartkenya-ctrl', 'buildsmartkenya-agents']);

export async function onRequest(context) {
  const { request, env = {}, params = {} } = context;
  const denied = requireAdmin(request, env);
  if (denied) {
    return adminJson(request, { error: denied.error }, denied.status, 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }

  if (!env.GITHUB_TOKEN) {
    return adminJson(request, { error: 'GITHUB_TOKEN must be configured server-side.' }, 503, 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }

  const method = request.method.toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return adminJson(request, { error: 'Method not allowed.' }, 405, 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }

  const pathParts = Array.isArray(params.path) ? params.path : [params.path || ''];
  const path = pathParts.join('/');
  if (path.includes('..') || path.includes('\\')) {
    return adminJson(request, { error: 'Invalid GitHub API path.' }, 400, 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }

  const repoMatch = path.match(/^repos\/([^/]+)\/([^/]+)(?:\/|$)/);
  const orgMatch = path.match(/^orgs\/([^/]+)(?:\/|$)/);
  if (
    (repoMatch && !ALLOWED_OWNERS.has(repoMatch[1])) ||
    (orgMatch && !ALLOWED_OWNERS.has(orgMatch[1])) ||
    (!repoMatch && !orgMatch)
  ) {
    return adminJson(request, { error: 'Only approved BuildSmart GitHub organizations are allowed.' }, 403, 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }

  const incomingUrl = new URL(request.url);
  const upstreamUrl = `${GITHUB_API}/${path}${incomingUrl.search}`;
  const headers = new Headers({
    Accept: request.headers.get('Accept') || 'application/vnd.github.v3+json',
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    'User-Agent': 'BuildSmart-Workarea/1.0',
  });
  const contentType = request.headers.get('Content-Type');
  if (contentType) headers.set('Content-Type', contentType);

  try {
    const response = await fetch(upstreamUrl, {
      method,
      headers,
      ...(method === 'GET' || method === 'HEAD' ? {} : { body: await request.text() }),
    });
    return new Response(await response.text(), {
      status: response.status,
      headers: corsHeaders(request, 'GET, POST, PUT, PATCH, DELETE, OPTIONS'),
    });
  } catch (error) {
    return adminJson(
      request,
      { error: error instanceof Error ? error.message : 'GitHub API request failed.' },
      502,
      'GET, POST, PUT, PATCH, DELETE, OPTIONS'
    );
  }
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(context.request, 'GET, POST, PUT, PATCH, DELETE, OPTIONS'),
  });
}
