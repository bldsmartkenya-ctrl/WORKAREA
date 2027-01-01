const GITHUB_API = 'https://api.github.com';
const ALLOWED_OWNERS = new Set(['bldsmartkenya-ctrl', 'buildsmartkenya-agents']);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS },
  });
}

export async function onRequest(context) {
  const { request, env = {}, params = {} } = context;

  if (!env.GITHUB_TOKEN) {
    return json({ error: 'GITHUB_TOKEN must be configured server-side.' }, 503);
  }

  const method = request.method.toUpperCase();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return json({ error: 'Method not allowed.' }, 405);
  }

  const pathParts = Array.isArray(params.path) ? params.path : [params.path || ''];
  const path = pathParts.join('/');
  if (path.includes('..') || path.includes('\\')) {
    return json({ error: 'Invalid GitHub API path.' }, 400);
  }

  const repoMatch = path.match(/^repos\/([^/]+)\/([^/]+)(?:\/|$)/);
  const orgMatch = path.match(/^orgs\/([^/]+)(?:\/|$)/);
  if (
    (repoMatch && !ALLOWED_OWNERS.has(repoMatch[1])) ||
    (orgMatch && !ALLOWED_OWNERS.has(orgMatch[1])) ||
    (!repoMatch && !orgMatch)
  ) {
    return json({ error: 'Only approved BuildSmart GitHub organizations are allowed.' }, 403);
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
      headers: CORS,
    });
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : 'GitHub API request failed.' },
      502
    );
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: CORS,
  });
}
