/**
 * Cloudflare Pages Function: /api/cf-deploy
 * POST { action, projectId, cfApiToken, cfAccountId, githubToken }
 * Actions:
 *   - deploy: trigger fresh Cloudflare Pages deployment
 *   - status: check deployment status for a project
 *   - logs: check live build logs
 *   - list: list all deployments for a project
 *   - domains: check live status across all 5 customer .pages.dev domains
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const CF_API = 'https://api.cloudflare.com/client/v4';
const GH_API = 'https://api.github.com';
const ORG = 'bldsmartkenya-ctrl';

// Known customer pages.dev domains
const CUSTOMER_DOMAINS = [
  'workarea.pages.dev',
  'buildsmart-kenya.pages.dev',
  'garismart.pages.dev',
  'freight-clearing.pages.dev',
  'shambashield.pages.dev'
];

export async function onRequestPost(context) {
  try {
    const body = await context.request.json();
    const {
      action = 'status',
      projectId = '',
      cfApiToken = '',
      cfAccountId = '',
      githubToken = '',
      repo = ''
    } = body;

    // Resolve CF credentials from body or env
    const token = cfApiToken || context.env?.CF_API_TOKEN || '';
    const accountId = cfAccountId || context.env?.CF_ACCOUNT_ID || '';

    if (!token || !accountId) {
      return json({
        error: 'Cloudflare API Token and Account ID required. Set them in the Manage tab or pass cfApiToken and cfAccountId.',
        hint: 'Go to Manage tab → Cloudflare Pages section → enter your API Token and Account ID'
      }, 400);
    }

    const cfHeaders = {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json'
    };

    async function cf(path, opts = {}) {
      const res = await fetch(`${CF_API}${path}`, { ...opts, headers: { ...cfHeaders, ...(opts.headers || {}) } });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(`Cloudflare API error: ${JSON.stringify(data.errors || data)}`);
      }
      return data;
    }

    switch (action.toLowerCase()) {
      case 'deploy': {
        if (!projectId && !repo) {
          return json({ error: 'Missing projectId or repo for deploy' }, 400);
        }

        // If repo is given, try to find the matching Pages project
        let resolvedProjectId = projectId;
        if (!resolvedProjectId && repo) {
          const projects = await cf(`/accounts/${accountId}/pages/projects`);
          const match = (projects.result || []).find(p =>
            p.name === repo ||
            p.source?.repo_full_name === `${ORG}/${repo}` ||
            p.production_branch === 'main'
          );
          if (match) resolvedProjectId = match.name || match.id;
        }

        if (!resolvedProjectId) {
          return json({ error: `Could not find Pages project for: ${repo || projectId}` }, 404);
        }

        // Trigger deployment via GitHub (push to trigger CF Pages build)
        // Or use CF API to create a deployment
        const deployment = await cf(`/accounts/${accountId}/pages/projects/${resolvedProjectId}/deployments`, {
          method: 'POST',
          body: JSON.stringify({
            branch: 'main',
            // CF Pages auto-deploys on push, but we can also trigger via API
            avoid_alias: false
          })
        });

        return json({
          success: true,
          action: 'deploy',
          project: resolvedProjectId,
          deployment_id: deployment.result?.id,
          status: deployment.result?.latest_stage?.name || 'queued',
          url: deployment.result?.aliases?.[0] || `https://${resolvedProjectId}.pages.dev`,
          message: `Deployment triggered for ${resolvedProjectId}`,
          triggered_at: new Date().toISOString()
        });
      }

      case 'status': {
        if (!projectId) {
          return json({ error: 'Missing projectId for status check' }, 400);
        }

        const deployments = await cf(`/accounts/${accountId}/pages/projects/${projectId}/deployments?per_page=5`);
        const latest = deployments.result?.[0];

        return json({
          success: true,
          action: 'status',
          project: projectId,
          latest_deployment: latest ? {
            id: latest.id,
            status: latest.latest_stage?.status || 'unknown',
            stage_name: latest.latest_stage?.name,
            branch: latest.branch,
            deploy_url: latest.aliases?.[0] || `https://${projectId}.pages.dev`,
            created_on: latest.created_on,
            modified_on: latest.modified_on,
            environment: latest.environment
          } : null,
          total_deployments: deployments.result?.length || 0
        });
      }

      case 'logs': {
        if (!projectId) {
          return json({ error: 'Missing projectId for logs' }, 400);
        }

        // Get latest deployment
        const deployments = await cf(`/accounts/${accountId}/pages/projects/${projectId}/deployments?per_page=1`);
        const latest = deployments.result?.[0];

        if (!latest) {
          return json({ error: 'No deployments found for this project' }, 404);
        }

        // Get deployment logs
        const logs = await cf(`/accounts/${accountId}/pages/projects/${projectId}/deployments/${latest.id}/logs`);

        return json({
          success: true,
          action: 'logs',
          project: projectId,
          deployment_id: latest.id,
          status: latest.latest_stage?.status,
          logs: (logs.result || []).map(entry => ({
            timestamp: entry.timestamp,
            message: entry.message,
            type: entry.type
          })),
          log_count: (logs.result || []).length
        });
      }

      case 'list': {
        if (!projectId) {
          return json({ error: 'Missing projectId' }, 400);
        }

        const deployments = await cf(`/accounts/${accountId}/pages/projects/${projectId}/deployments?per_page=20`);

        return json({
          success: true,
          action: 'list',
          project: projectId,
          deployments: (deployments.result || []).map(d => ({
            id: d.id,
            branch: d.branch,
            status: d.latest_stage?.status,
            url: d.aliases?.[0],
            created: d.created_on,
            environment: d.environment
          })),
          count: deployments.result?.length || 0
        });
      }

      case 'domains': {
        // Check all customer domains
        const results = [];
        for (const domain of CUSTOMER_DOMAINS) {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 8000);
            const res = await fetch(`https://${domain}`, {
              method: 'HEAD',
              signal: controller.signal
            });
            clearTimeout(timeoutId);
            results.push({
              domain,
              status: res.status,
              status_text: res.statusText,
              ok: res.ok,
              checked_at: new Date().toISOString()
            });
          } catch (err) {
            results.push({
              domain,
              status: 0,
              error: err.message,
              ok: false,
              checked_at: new Date().toISOString()
            });
          }
        }

        const online = results.filter(r => r.ok).length;
        return json({
          success: true,
          action: 'domains',
          total: results.length,
          online,
          offline: results.length - online,
          domains: results,
          checked_at: new Date().toISOString()
        });
      }

      default:
        return json({
          error: `Unknown action: ${action}. Valid: deploy, status, logs, list, domains`
        }, 400);
    }

  } catch (error) {
    return json({ error: error.message || 'CF deploy internal error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}