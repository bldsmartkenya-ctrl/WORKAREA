/**
 * Cloudflare Pages Function: /api/run-workflow
 * POST { task, target_url, towns, githubToken, workflow, repo }
 * Triggers GitHub Actions workflow_dispatch on bldsmartkenya-ctrl repos
 * with custom JSON inputs so Caspian can run real Python scripts and
 * bulk SEO/lead-scraping jobs in the cloud on demand.
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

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
  try {
    const body = await context.request.json();
    const env = context.env || {};
    const {
      task = '',
      target_url = '',
      towns = '',
      githubToken = '',
      workflow = '',
      repo = '',
      inputs = {}
    } = body;

    const ghToken = githubToken || env.GITHUB_TOKEN || '';

    if (!task && !workflow) {
      return json({ error: 'Missing required: task or workflow name' }, 400);
    }

    if (!ghToken) {
      return json({ error: 'GitHub token required to trigger workflows (add in Manage tab)' }, 400);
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
        throw new Error(`GitHub ${res.status}: ${text.substring(0, 300)}`);
      }
      return res.json();
    }

    // Resolve workflow
    let wfRepo = repo;
    let wfFile = workflow;
    let wfInputs = { ...inputs };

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

    // Build workflow inputs
    const workflowInputs = {
      task: task || 'manual',
      target_url: target_url || '',
      towns: towns || '',
      triggered_by: 'caspian-cloud-terminal',
      triggered_at: new Date().toISOString(),
      ...wfInputs
    };

    // Remove empty values
    for (const [k, v] of Object.entries(workflowInputs)) {
      if (v === '' || v === null || v === undefined) delete workflowInputs[k];
    }

    // Trigger workflow_dispatch
    const dispatchResult = await gh(
      `/repos/${ORG}/${wfRepo}/actions/workflows/${wfFile}/dispatches`,
      {
        method: 'POST',
        body: JSON.stringify({
          ref: 'main',
          inputs: workflowInputs
        })
      }
    );

    // GitHub returns 204 No Content on success
    // Now poll for the workflow run
    await new Promise(r => setTimeout(r, 3000));

    // Get recent runs to find our triggered one
    let runId = null;
    let runStatus = 'queued';
    try {
      const runs = await gh(`/repos/${ORG}/${wfRepo}/actions/runs?per_page=5&event=workflow_dispatch`);
      const recentRun = (runs.workflow_runs || [])[0];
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
      task,
      inputs: workflowInputs,
      run_id: runId,
      run_status: runStatus,
      run_url: runId ? `https://github.com/${ORG}/${wfRepo}/actions/runs/${runId}` : null,
      message: `Workflow ${wfFile} triggered on ${ORG}/${wfRepo}${runId ? ` (run #${runId})` : ''}`,
      triggered_at: new Date().toISOString()
    });

  } catch (error) {
    return json({ error: error.message || 'Run workflow internal error' }, 500);
  }
}

export async function onRequestGet(context) {
  // List available workflows
  return json({
    success: true,
    available_workflows: Object.entries(WORKFLOWS).map(([key, wf]) => ({
      name: key,
      repo: wf.repo,
      file: wf.file,
      description: wf.description
    })),
    hint: 'POST with { task, target_url, towns, githubToken } to trigger a workflow'
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}