/**
 * Cloudflare Pages Function: /api/code-search
 * POST { keyword, repos (optional array) }
 * Searches across all bldsmartkenya-ctrl repositories via GitHub Code Search API.
 * Returns matching file paths, line snippets, and repository names.
 */

import { adminJson, corsHeaders, requireAdmin } from './_admin.js';

const GH_API = 'https://api.github.com';
const ORG = 'bldsmartkenya-ctrl';

// Default repos to search if none specified
const DEFAULT_REPOS = [
  'WORKAREA',
  'buildsmart-kenya',
  'garismart',
  'freight-clearing',
  'shambashield',
  'lease',
  'auditor-automations',
  'admin-hub',
  'owner-hub',
  'platforms-hub'
];

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const denied = requireAdmin(request, env);
  if (denied) return adminJson(request, { error: denied.error }, denied.status, 'GET, POST, OPTIONS');
  try {
    const body = await request.json();
    const {
      keyword = '',
      repos = null,
      maxResults = 30
    } = body;

    if (!keyword) {
      return adminJson(request, { error: 'Missing required: keyword' }, 400, 'GET, POST, OPTIONS');
    }

    const headers = {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'Caspian-Search/1.0',
      ...(env.GITHUB_TOKEN ? { 'Authorization': `Bearer ${env.GITHUB_TOKEN}` } : {})
    };
    if (!env.GITHUB_TOKEN) {
      return adminJson(request, { error: 'GITHUB_TOKEN must be configured server-side.' }, 503, 'GET, POST, OPTIONS');
    }

    const searchRepos = Array.isArray(repos)
      ? repos.filter(repo => DEFAULT_REPOS.includes(repo))
      : DEFAULT_REPOS;
    const allResults = [];
    const repoErrors = [];

    // Search across repos
    for (const repoName of searchRepos) {
      try {
        const query = encodeURIComponent(`${keyword} repo:${ORG}/${repoName}`);
        const res = await fetch(`${GH_API}/search/code?q=${query}&per_page=10`, { headers });

        if (!res.ok) {
          const text = await res.text();
          repoErrors.push({ repo: repoName, status: res.status, error: text.substring(0, 100) });
          continue;
        }

        const data = await res.json();
        const items = data.items || [];

        for (const item of items) {
          allResults.push({
            repo: repoName,
            path: item.path,
            name: item.name,
            sha: item.sha,
            url: item.html_url,
            score: item.score || 0,
            // Try to get text matches from the search result
            text_matches: (item.text_matches || []).map(tm => ({
              fragment: tm.fragment || '',
              matches: (tm.matches || []).map(m => m.text || '')
            }))
          });
        }
      } catch (err) {
        repoErrors.push({ repo: repoName, error: err.message });
      }
    }

    // Sort by relevance (score) and limit
    allResults.sort((a, b) => b.score - a.score);
    const limited = allResults.slice(0, maxResults);

    // If we have a token, try to fetch actual file content for top results
    let enrichedResults = limited;
    if (limited.length > 0 && limited.length <= 10) {
      enrichedResults = [];
      for (const result of limited) {
        try {
          const blobRes = await fetch(
            `${GH_API}/repos/${ORG}/${result.repo}/git/blobs/${result.sha}`,
            { headers }
          );
          if (blobRes.ok) {
            const blob = await blobRes.json();
            const content = blob.encoding === 'base64'
              ? atob((blob.content || '').replace(/\n/g, ''))
              : (blob.content || '');

            // Find lines containing the keyword
            const lines = content.split('\n');
            const matchingLines = [];
            for (let i = 0; i < lines.length; i++) {
              if (lines[i].toLowerCase().includes(keyword.toLowerCase())) {
                matchingLines.push({
                  line_number: i + 1,
                  content: lines[i].substring(0, 200),
                  context_before: lines.slice(Math.max(0, i - 2), i).join('\n').substring(0, 100),
                  context_after: lines.slice(i + 1, Math.min(lines.length, i + 3)).join('\n').substring(0, 100)
                });
              }
              if (matchingLines.length >= 5) break;
            }

            enrichedResults.push({
              ...result,
              matching_lines: matchingLines,
              total_lines: lines.length,
              file_size: content.length
            });
          } else {
            enrichedResults.push(result);
          }
        } catch {
          enrichedResults.push(result);
        }
      }
    }

    return adminJson(request, {
      success: true,
      keyword,
      org: ORG,
      repos_searched: searchRepos.length,
      total_matches: allResults.length,
      results: enrichedResults,
      repo_errors: repoErrors.length > 0 ? repoErrors : undefined,
      searched_at: new Date().toISOString()
    }, 200, 'GET, POST, OPTIONS');

  } catch (error) {
    return adminJson(request, { error: error.message || 'Code search internal error' }, 500, 'GET, POST, OPTIONS');
  }
}

export async function onRequestGet(context) {
  const { request, env = {} } = context;
  const denied = requireAdmin(request, env);
  if (denied) return adminJson(request, { error: denied.error }, denied.status, 'GET, POST, OPTIONS');
  const url = new URL(context.request.url);
  const keyword = url.searchParams.get('q') || url.searchParams.get('keyword') || '';
  if (!keyword) {
    return adminJson(request, { error: 'Missing keyword parameter (q or keyword)' }, 400, 'GET, POST, OPTIONS');
  }
  return onRequestPost({
    request: new Request(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify({ keyword })
    }),
    env
  });
}

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: corsHeaders(request, 'GET, POST, OPTIONS') });
}