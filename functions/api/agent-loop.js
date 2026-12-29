/**
 * Cloudflare Pages Function: /api/agent-loop
 * POST { goal, agentPrompt, githubToken, nvidiaKey, model, repo }
 * Executes up to 6 autonomous server-side steps against GitHub REST API + NVIDIA NIM.
 * Steps: search_code, read_tree, read_file, patch_file, write_file, done
 * Returns live step-by-step execution trace and final commit SHAs.
 * Prometheus metrics exposed at /api/metrics
 */
 * Cloudflare Pages Function: /api/agent-loop
 * POST { goal, agentPrompt, githubToken, nvidiaKey, model, repo }
 * Executes up to 6 autonomous server-side steps against GitHub REST API + NVIDIA NIM.
 * Steps: search_code, read_tree, read_file, patch_file, write_file, done
 * Returns live step-by-step execution trace and final commit SHAs.
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const GH_API = 'https://api.github.com';
const NIM_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';

export async function onRequestPost(context) {
  try {
    const body = await context.request.json();
    const {
      goal = '',
      agentPrompt = '',
      githubToken = '',
      nvidiaKey = '',
      model = 'nvidia/nemotron-3.5-lightning-30b-a3b',
      repo = 'bldsmartkenya-ctrl/WORKAREA',
      branch = 'main',
      maxSteps = 6
    } = body;

    if (!goal && !agentPrompt) {
      return json({ error: 'Missing required: goal or agentPrompt' }, 400);
    }

    const trace = [];
    const commits = [];
    let stepsRun = 0;

    // Helper: GitHub API call
    async function gh(path, opts = {}) {
      const url = `${GH_API}${path}`;
      const headers = {
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'User-Agent': 'Caspian-Agent/1.0'
      };
      if (githubToken) headers['Authorization'] = `Bearer ${githubToken}`;
      const res = await fetch(url, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`GitHub API ${res.status}: ${text.substring(0, 200)}`);
      }
      return res.json();
    }

    // Helper: NIM call
    async function nim(messages) {
      const res = await fetch(NIM_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ model, stream: false, messages, max_tokens: 2048 })
      });
      if (!res.ok) {
        const t = await res.text();
        throw new Error(`NIM API ${res.status}: ${t.substring(0, 200)}`);
      }
      const data = await res.json();
      return data.choices?.[0]?.message?.content || '';
    }

    // Helper: base64 decode
    function b64decode(str) {
      return atob(str.replace(/\n/g, ''));
    }

    // Helper: base64 encode
    function b64encode(str) {
      return btoa(unescape(encodeURIComponent(str)));
    }

    // Parse [repo:path] references from goal
    const repoMatches = goal.match(/\[([^\]]+):([^\]]+)\]/g) || [];
    const fileRefs = repoMatches.map(m => {
      const inner = m.slice(1, -1);
      const [r, p] = inner.split(':');
      return { repo: r, path: p };
    });

    // Use first file ref or default repo
    const targetRepo = fileRefs[0]?.repo || repo;
    const [owner, repoName] = targetRepo.split('/');

    // Load skills registry for brain injection
        let skillCatalogPrompt = '';
        try {
          const regRes = await fetch(new URL('/data/skills-registry.json', context.request.url).href);
          if (regRes.ok) {
            const reg = await regRes.json();
            if (reg.skills && reg.tools) {
              skillCatalogPrompt = `\n\nACTIVE SKILL CATALOG (${reg.stats?.total_skills || reg.skills.length} skills, ${reg.stats?.total_tools || reg.tools.length} tools):\n`;
              skillCatalogPrompt += 'Skill categories: ' + (reg.categories || []).map(c => `${c.name}(${c.skill_count})`).join(', ') + '\n';
              skillCatalogPrompt += 'Tool routing: ' + Object.entries(reg.tool_routing || {}).map(([k,v]) => `${k}→${v.join(',')}`).join('; ') + '\n';
              skillCatalogPrompt += 'Available tools: ' + reg.tools.map(t => t.name).join(', ') + '\n';
            }
          }
        } catch (e) { /* skills registry unavailable, continue without */ }

        // Step loop
        while (stepsRun < maxSteps) {
      stepsRun++;
      const stepStart = Date.now();
      let stepAction = '';
      let stepDetail = '';
      let stepResult = '';

      try {
        // Ask NIM what to do next — with  tag support for live reasoning trace
        const systemPrompt = `You are Caspian, an autonomous coding agent for BuildSmart Systems. You have access to GitHub REST API and can search, read, write, and patch files.${skillCatalogPrompt}

        Current goal: ${goal}
        ${agentPrompt ? `Additional instructions: ${agentPrompt}` : ''}

RESPONSE FORMAT — Use  tags for your step-by-step reasoning, then output a single JSON action:

First, wrap your reasoning in  tags:
``
Analyzing the repo structure. I need to find audit_engine.py first, then patch it.
``

Then output ONLY the JSON action on a new line:
{"action":"read_file","path":"src/audit_engine.py"}

Available actions:
- {"action":"search_code","query":"<search term>"} — search code in the repo
- {"action":"read_tree","path":"<dir or file>"} — read directory listing or file content
- {"action":"read_file","path":"<file path>"} — read a specific file
- {"action":"patch_file","path":"<file>","old":"<old text>","new":"<new text>"} — patch a file
- {"action":"write_file","path":"<file>","content":"<full file content>"} — write/create a file
- {"action":"done","summary":"<what was accomplished>"} — finish

Steps completed so far: ${stepsRun - 1} of ${maxSteps}.`;

        const nimRaw = await nim([
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Goal: ${goal}\n\nExecute the next step.` }
        ]);

        // Parse the action and extract  reasoning
        let action;
        let reasoning = '';
        try {
          // Extract  content for live trace
          const thinkMatch = nimRaw.match(/<think>([\s\S]*?)<\/think>/);
          if (thinkMatch) {
            reasoning = thinkMatch[1].trim();
          }
          
          // Try to extract JSON from the response (after  block)
          const jsonMatch = nimRaw.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            action = JSON.parse(jsonMatch[0]);
          } else {
            action = { action: 'done', summary: nimRaw.substring(0, 200) };
          }
        } catch {
          action = { action: 'done', summary: 'Completed analysis: ' + nimRaw.substring(0, 200) };
        }

        stepAction = action.action || 'unknown';

        // Add reasoning trace entry if  was present
        if (reasoning) {
          trace.push({
            step: stepsRun,
            action: 'reasoning',
            detail: `Step ${stepsRun}/${maxSteps}`,
            result: reasoning,
            reasoning: true,
            duration_ms: 0,
            timestamp: new Date().toISOString()
          });
        }

        switch (stepAction) {
          case 'search_code': {
            const query = action.query || goal;
            stepDetail = `Searching for: ${query}`;
            const results = await gh(`/search/code?q=${encodeURIComponent(query)}+repo:${owner}/${repoName}`);
            stepResult = `Found ${results.total_count || 0} results`;
            if (results.items?.length > 0) {
              stepResult += ': ' + results.items.slice(0, 5).map(i => i.path).join(', ');
            }
            break;
          }

          case 'read_tree':
          case 'read_file': {
            const filePath = action.path || 'index.html';
            stepDetail = `Reading: ${filePath}`;
            // First get the tree to find the SHA
            const tree = await gh(`/repos/${owner}/${repoName}/git/trees/${branch}?recursive=1`);
            const fileEntry = (tree.tree || []).find(t => t.path === filePath);
            if (fileEntry && fileEntry.type === 'blob') {
              const blob = await gh(`/repos/${owner}/${repoName}/git/blobs/${fileEntry.sha}`);
              const content = b64decode(blob.content || '');
              stepResult = `Read ${content.length} chars from ${filePath}`;
              // Store for potential patching
              action._content = content;
              action._sha = fileEntry.sha;
            } else {
              stepResult = `File not found: ${filePath}`;
            }
            break;
          }

          case 'patch_file': {
            const filePath = action.path;
            const oldText = action.old || '';
            const newText = action.new || '';
            stepDetail = `Patching: ${filePath}`;

            // Get current file
            const tree = await gh(`/repos/${owner}/${repoName}/git/trees/${branch}?recursive=1`);
            const fileEntry = (tree.tree || []).find(t => t.path === filePath);
            if (!fileEntry) {
              stepResult = `File not found for patching: ${filePath}`;
              break;
            }

            const blob = await gh(`/repos/${owner}/${repoName}/git/blobs/${fileEntry.sha}`);
            const content = b64decode(blob.content || '');

            if (!content.includes(oldText)) {
              stepResult = `Old text not found in ${filePath} — patch skipped`;
              break;
            }

            const patched = content.replace(oldText, newText);

            // Create new blob
            const newBlob = await gh(`/repos/${owner}/${repoName}/git/blobs`, {
              method: 'POST',
              body: JSON.stringify({ content: patched, encoding: 'utf-8' })
            });

            // Update tree
            const newTree = await gh(`/repos/${owner}/${repoName}/git/trees/${branch}`, {
              method: 'POST',
              body: JSON.stringify({
                tree: [{ path: filePath, mode: '100644', type: 'blob', sha: newBlob.sha }]
              })
            });

            // Create commit
            const commit = await gh(`/repos/${owner}/${repoName}/git/commits`, {
              method: 'POST',
              body: JSON.stringify({
                message: `Caspian agent: patch ${filePath}\n\nGoal: ${goal}`,
                tree: newTree.sha,
                parents: [fileEntry.sha ? (await gh(`/repos/${owner}/${repoName}/git/refs/heads/${branch}`)).object.sha : '']
              })
            });

            // Update ref
            await gh(`/repos/${owner}/${repoName}/git/refs/heads/${branch}`, {
              method: 'PATCH',
              body: JSON.stringify({ sha: commit.sha })
            });

            commits.push(commit.sha);
            stepResult = `Patched ${filePath} → commit ${commit.sha.substring(0, 7)}`;
            break;
          }

          case 'write_file': {
            const filePath = action.path;
            const fileContent = action.content || '';
            stepDetail = `Writing: ${filePath}`;

            // Check if file exists
            const tree = await gh(`/repos/${owner}/${repoName}/git/trees/${branch}?recursive=1`);
            const existingEntry = (tree.tree || []).find(t => t.path === filePath);

            // Create blob
            const newBlob = await gh(`/repos/${owner}/${repoName}/git/blobs`, {
              method: 'POST',
              body: JSON.stringify({ content: fileContent, encoding: 'utf-8' })
            });

            // Build tree update
            const treeUpdate = [{ path: filePath, mode: '100644', type: 'blob', sha: newBlob.sha }];
            const baseTree = existingEntry ? existingEntry.sha : undefined;

            const newTree = await gh(`/repos/${owner}/${repoName}/git/trees`, {
              method: 'POST',
              body: JSON.stringify({
                tree: treeUpdate,
                ...(baseTree ? { base_tree: baseTree } : {})
              })
            });

            // Get current branch HEAD
            const refData = await gh(`/repos/${owner}/${repoName}/git/refs/heads/${branch}`);
            const parentSha = refData.object.sha;

            // Create commit
            const commit = await gh(`/repos/${owner}/${repoName}/git/commits`, {
              method: 'POST',
              body: JSON.stringify({
                message: `Caspian agent: write ${filePath}\n\nGoal: ${goal}`,
                tree: newTree.sha,
                parents: [parentSha]
              })
            });

            // Update ref
            await gh(`/repos/${owner}/${repoName}/git/refs/heads/${branch}`, {
              method: 'PATCH',
              body: JSON.stringify({ sha: commit.sha })
            });

            commits.push(commit.sha);
            stepResult = `Wrote ${filePath} (${fileContent.length} chars) → commit ${commit.sha.substring(0, 7)}`;
            break;
          }

          case 'done':
          default: {
            stepAction = 'done';
            stepDetail = 'Agent completed';
            stepResult = action.summary || 'Goal achieved';
            trace.push({
              step: stepsRun,
              action: stepAction,
              detail: stepDetail,
              result: stepResult,
              duration_ms: Date.now() - stepStart,
              timestamp: new Date().toISOString()
            });
            return json({
              success: true,
              goal,
              repo: targetRepo,
              steps_run: stepsRun,
              commits,
              trace,
              summary: stepResult,
              completed_at: new Date().toISOString()
            });
          }
        }
      } catch (err) {
        stepResult = `ERROR: ${err.message}`;
        trace.push({
          step: stepsRun,
          action: stepAction || 'error',
          detail: '',
          result: stepResult,
          duration_ms: Date.now() - stepStart,
          timestamp: new Date().toISOString(),
          error: true
        });
        // On error, try to finish gracefully
        break;
      }

      trace.push({
        step: stepsRun,
        action: stepAction,
        detail: stepDetail,
        result: stepResult,
        duration_ms: Date.now() - stepStart,
        timestamp: new Date().toISOString()
      });
    }

    return json({
      success: true,
      goal,
      repo: targetRepo,
      steps_run: stepsRun,
      commits,
      trace,
      summary: `Completed ${stepsRun} steps`,
      completed_at: new Date().toISOString()
      // Prometheus metrics
      _metrics: {
        steps_total: stepsRun,
        commits_total: commits.length,
        errors_total: trace.filter(t => t.error).length,
        duration_ms: trace.reduce((sum, t) => sum + (t.duration_ms || 0), 0)
      }
    });

  } catch (error) {
    return json({ error: error.message || 'Agent loop internal error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}