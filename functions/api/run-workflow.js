/**
 * Cloudflare Pages Function: /api/run-workflow
 * POST { task, target_url, towns, workflow, repo }
 * Triggers GitHub Actions workflow_dispatch on bldsmartkenya-ctrl repos
 * with custom JSON inputs so Caspian can run real Python scripts and
 * bulk SEO/lead-scraping jobs in the cloud on demand.
 */

import { adminJson, corsHeaders, requireAdmin } from './_admin.js';

const GH_API = 'https://api.github.com';
const ORG = 'bldsmartkenya-ctrl';

// Known workflows
const WORKFLOWS = {
  'seo-scan': {
    repo: 'auditor-automations',
    file: 'seo-scan.yml',
    description: 'Run SEO audit across target URLs and towns'
  },
  'lead-scrape': {
    repo: 'auditor-automations',
    file: 'lead-scrape.yml',
    description: 'Scraping leads from directories for target towns'
  },
  'bulk-audit': {
    repo: 'auditor-automations',
    file: 'bulk-audit.yml',
    description: 'Run bulk property audits across multiple locations'
  },
  'price-monitor': {
    repo: 'auditor-automations',
    file: 'price-monitor.yml',
    description: 'Monitor competitor pricing across Kenyan market'
  },
  'report-gen': {
    repo: 'WORKAREA',
    file: 'report-gen.yml',
    description: 'Generate weekly performance report'
  },
  'autonomous-bots': {
    repo: 'WORKAREA',
    file: 'autonomous-bots.yml',
    description: 'Run 24/7 specialist agent chain and bot-to-bot handoffs'
  },
  'social-pilot-3x': {
    repo: 'WORKAREA',
    file: 'social-pilot-3x.yml',
    description: 'Generate and publish scheduled Social Pilot wave (07:00, 12:00, 18:00 EAT)'
  },
  'lead-qa-pipeline': {
    repo: 'WORKAREA',
    file: 'lead-qa-pipeline.yml',
    description: 'Scan Reddit leads, generate content/niche insights, and verify Render QA health'
  }
};

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const json = (data, status = 200) =>
    adminJson(request, data, status, 'GET, POST, OPTIONS');
  const denied = requireAdmin(request, env);
  if (denied) return json({ error: denied.error }, denied.status);

  try {
    const body = await request.json();
    const {
      task = '',
      target_url = '',
      towns = '',
      workflow = '',
      repo = '',
      inputs = {}
    } = body;

    const ghToken = env.GITHUB_TOKEN || '';

    if (!task && !workflow) {
      return json({ error: 'Missing required: task or workflow name' }, 400);
    }

    if (!ghToken) {
      return json({ error: 'GITHUB_TOKEN must be configured server-side.' }, 503);
    }

    const headers = {
      'Accept': 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Caspian-Workflow/1.0',
      'Authorization': `Bearer ${ghToken}`
    };

    async function gh(path, opts = {}) {
      const res = await fetch(`${GH_API}${path}`, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
      if (!res.ok) {
        const text = await res.text();
        const err = new Error(`GitHub ${res.status}: ${text.substring(0, 300)}`);
        err.status = res.status;
        err.raw = text;
        throw err;
      }
      if (res.status === 204) {
        return null;
      }
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    }

    // Resolve workflow
    let wfRepo = repo;
    let wfFile = workflow;
    let wfInputs = (inputs && typeof inputs === 'object') ? { ...inputs } : {};

    if (!wfFile && task) {
      // Try to match task to known workflow
      const taskLower = task.toLowerCase();
      for (const [key, wf] of Object.entries(WORKFLOWS)) {
        if (taskLower.includes(key) || key.includes(taskLower)) {
          wfRepo = wf.repo;
          wfFile = wf.file;
          break;
        }
      }
    }

    if (!wfRepo) wfRepo = 'auditor-automations';
    if (!wfFile) wfFile = `${task}.yml`;
    if (!wfFile.endsWith('.yml') && !wfFile.endsWith('.yaml')) wfFile = `${wfFile}.yml`;
    const allowedWorkflow = Object.values(WORKFLOWS).find(
      (item) => item.repo === wfRepo && item.file === wfFile
    );
    if (!allowedWorkflow) {
      return json({ error: 'Workflow is not in the approved workflow list.' }, 400);
    }

    // Build workflow inputs ONLY if explicitly supplied by caller.
    // Do NOT inject synthetic undeclared keys (task, triggered_by, triggered_at)
    // because GitHub rejects undeclared inputs with 422 if workflow_dispatch has no matching schema.
    const workflowInputs = {};
    if (target_url) workflowInputs.target_url = target_url;
    if (towns) workflowInputs.towns = towns;
    for (const [k, v] of Object.entries(wfInputs)) {
      if (v !== '' && v !== null && v !== undefined) {
        workflowInputs[k] = typeof v === 'string' ? v : String(v);
      }
    }

    const hasInputs = Object.keys(workflowInputs).length > 0;
    const dispatchPayload = { ref: 'main' };
    if (hasInputs) {
      dispatchPayload.inputs = workflowInputs;
    }

    // Trigger workflow_dispatch with automatic 422 fallback
    let dispatchedWithoutInputs = false;
    try {
      await gh(
        `/repos/${ORG}/${wfRepo}/actions/workflows/${wfFile}/dispatches`,
        {
          method: 'POST',
          body: JSON.stringify(dispatchPayload)
        }
      );
    } catch (dispatchErr) {
      // If GitHub returned 422 "Unexpected inputs provided", immediately retry with { ref: 'main' } without inputs
      const isUnexpectedInputs = dispatchErr.status === 422 ||
        (dispatchErr.message && dispatchErr.message.includes('Unexpected inputs provided')) ||
        (dispatchErr.raw && dispatchErr.raw.includes('Unexpected inputs provided'));

      if (isUnexpectedInputs && dispatchPayload.inputs) {
        await gh(
          `/repos/${ORG}/${wfRepo}/actions/workflows/${wfFile}/dispatches`,
          {
            method: 'POST',
            body: JSON.stringify({ ref: 'main' })
          }
        );
        dispatchedWithoutInputs = true;
      } else {
        throw dispatchErr;
      }
    }

    // GitHub returns 204 No Content on success
    // Now poll for the workflow run
    await new Promise(r => setTimeout(r, 2000));

    // Get recent runs to find our triggered one
    let runId = null;
    let runStatus = 'queued';
    try {
      const runs = await gh(`/repos/${ORG}/${wfRepo}/actions/runs?per_page=5&event=workflow_dispatch`);
      const recentRun = (runs?.workflow_runs || [])[0];
      if (recentRun) {
        runId = recentRun.id;
        runStatus = recentRun.status;
      }
    } catch {
      // Workflow might not exist or no runs yet
    }

    return json({
      success: true,
      action: 'workflow_dispatch',
      repo: `${ORG}/${wfRepo}`,
      workflow: wfFile,
      task: task || wfFile,
      inputs: dispatchedWithoutInputs ? {} : (hasInputs ? workflowInputs : {}),
      run_id: runId,
      run_status: runStatus,
      run_url: runId ? `https://github.com/${ORG}/${wfRepo}/actions/runs/${runId}` : `https://github.com/${ORG}/${wfRepo}/actions/workflows/${wfFile}`,
      message: `Workflow ${wfFile} triggered on ${ORG}/${wfRepo}${runId ? ` (run #${runId})` : ''}`,
      triggered_at: new Date().toISOString()
    });

  } catch (error) {
    return json({ error: error.message || 'Run workflow internal error' }, 500);
  }
}

export async function onRequestGet(context) {
  const { request, env = {} } = context;
  const denied = requireAdmin(request, env);
  if (denied) {
    return adminJson(request, { error: denied.error }, denied.status, 'GET, POST, OPTIONS');
  }
  // List available workflows
  return adminJson(request, {
    success: true,
    available_workflows: Object.entries(WORKFLOWS).map(([key, wf]) => ({
      name: key,
      repo: wf.repo,
      file: wf.file,
      description: wf.description
    })),
    hint: 'POST with { task, target_url, towns } to trigger a workflow'
  }, 200, 'GET, POST, OPTIONS');
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(context.request, 'GET, POST, OPTIONS'),
  });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}