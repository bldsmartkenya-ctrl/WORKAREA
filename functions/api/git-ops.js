/**
 * Cloudflare Pages Function: /api/git-ops
 * POST { action, repo, ...params }
 * Actions:
 *   - diff <repo> <sha>: inspect exact line changes for a commit
 *   - branch <repo> <new-branch>: create feature branches
 *   - revert <repo> <target-sha>: instant 1-click rollback
 *   - log <repo> [limit]: recent commits
 *   - status <repo>: branch info and latest commit
 */

import { adminJson, corsHeaders, requireAdmin } from './_admin.js';

const GH_API = 'https://api.github.com';
const ORG = 'bldsmartkenya-ctrl';

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const json = (data, status = 200) => adminJson(request, data, status);
  const denied = requireAdmin(request, env);
  if (denied) return json({ error: denied.error }, denied.status);

  try {
    const body = await request.json();
    const {
      action = '',
      repo = '',
      sha = '',
      newBranch = '',
      targetSha = '',
      limit = 10
    } = body;

    if (!action) {
      return json({ error: 'Missing required: action (diff, branch, revert, log, status)' }, 400);
    }

    if (!repo) {
      return json({ error: 'Missing required: repo' }, 400);
    }

    const headers = {
      'Accept': 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Caspian-GitOps/1.0'
    };
    if (env.GITHUB_TOKEN) {
      headers['Authorization'] = `Bearer ${env.GITHUB_TOKEN}`;
    } else {
      return json({ error: 'GITHUB_TOKEN must be configured server-side.' }, 503);
    }

    async function gh(path, opts = {}) {
      if (!path.startsWith(`/repos/${ORG}/`)) {
        throw new Error('Only repositories in bldsmartkenya-ctrl are allowed.');
      }
      const res = await fetch(`${GH_API}${path}`, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`GitHub ${res.status}: ${text.substring(0, 300)}`);
      }
      return res.json();
    }

    const [owner, repoName] = repo.includes('/') ? repo.split('/') : [ORG, repo];
    const fullRepo = `${owner}/${repoName}`;
    if (owner !== ORG || !/^[A-Za-z0-9_.-]+$/.test(repoName)) {
      return json({ error: 'Only valid bldsmartkenya-ctrl repositories are allowed.' }, 400);
    }

    switch (action.toLowerCase()) {
      case 'diff': {
        if (!sha) return json({ error: 'Missing sha for diff' }, 400);

        // Get commit details
        const commit = await gh(`/repos/${fullRepo}/commits/${sha}`);

        // Get the diff/patch
        const diffRes = await fetch(`${GH_API}/repos/${fullRepo}/commits/${sha}`, {
          headers: { ...headers, 'Accept': 'application/vnd.github.v3.diff' }
        });
        const diffText = diffRes.ok ? await diffRes.text() : '';

        // Parse changed files
        const files = (commit.files || []).map(f => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          changes: f.changes,
          patch: f.patch ? f.patch.substring(0, 2000) : null
        }));

        return json({
          success: true,
          action: 'diff',
          repo: fullRepo,
          sha: commit.sha,
          message: commit.commit?.message,
          author: commit.commit?.author?.name,
          date: commit.commit?.author?.date,
          stats: {
            total_files: files.length,
            total_additions: commit.stats?.additions || 0,
            total_deletions: commit.stats?.deletions || 0
          },
          files,
          raw_diff: diffText.substring(0, 10000),
          html_url: commit.html_url
        });
      }

      case 'branch': {
        const branchName = newBranch || sha; // sha param reused for branch name
        if (!branchName) return json({ error: 'Missing new-branch name' }, 400);

        // Get current main HEAD
        const mainRef = await gh(`/repos/${fullRepo}/git/refs/heads/main`);
        const headSha = mainRef.object.sha;

        // Check if branch already exists
        try {
          await gh(`/repos/${fullRepo}/git/ref/heads/${branchName}`);
          // Branch exists, update it
          await gh(`/repos/${fullRepo}/git/refs/heads/${branchName}`, {
            method: 'PATCH',
            body: JSON.stringify({ sha: headSha })
          });
          return json({
            success: true,
            action: 'branch',
            repo: fullRepo,
            branch: branchName,
            sha: headSha,
            updated: true,
            message: `Branch ${branchName} updated to ${headSha.substring(0, 7)}`
          });
        } catch {
          // Create new branch
          await gh(`/repos/${fullRepo}/git/refs`, {
            method: 'POST',
            body: JSON.stringify({
              ref: `refs/heads/${branchName}`,
              sha: headSha
            })
          });
          return json({
            success: true,
            action: 'branch',
            repo: fullRepo,
            branch: branchName,
            sha: headSha,
            created: true,
            message: `Branch ${branchName} created from main at ${headSha.substring(0, 7)}`
          });
        }
      }

      case 'revert': {
        const revertTarget = targetSha || sha;
        if (!revertTarget) return json({ error: 'Missing target-sha for revert' }, 400);

        // Get the commit to revert
        const commit = await gh(`/repos/${fullRepo}/commits/${revertTarget}`);

        // Get current HEAD
        const headRef = await gh(`/repos/${fullRepo}/git/refs/heads/main`);
        const currentSha = headRef.object.sha;

        // Get the tree of the target commit (the state we want to revert TO)
        const targetTree = await gh(`/repos/${fullRepo}/git/trees/${revertTarget}?recursive=1`);

        // Create a new commit with the target tree
        const newCommit = await gh(`/repos/${fullRepo}/git/commits`, {
          method: 'POST',
          body: JSON.stringify({
            message: `Caspian revert: rolling back to ${revertTarget.substring(0, 7)}\n\nReverted from ${currentSha.substring(0, 7)}\nOriginal: ${commit.commit?.message?.substring(0, 100)}`,
            tree: targetTree.sha,
            parents: [currentSha]
          })
        });

        // Update main branch
        await gh(`/repos/${fullRepo}/git/refs/heads/main`, {
          method: 'PATCH',
          body: JSON.stringify({ sha: newCommit.sha })
        });

        return json({
          success: true,
          action: 'revert',
          repo: fullRepo,
          reverted_from: currentSha,
          reverted_to: revertTarget,
          new_commit: newCommit.sha,
          message: `Rolled back ${fullRepo} from ${currentSha.substring(0, 7)} to ${revertTarget.substring(0, 7)} (new commit: ${newCommit.sha.substring(0, 7)})`,
          commit_url: `https://github.com/${fullRepo}/commit/${newCommit.sha}`
        });
      }

      case 'log': {
        const commits = await gh(`/repos/${fullRepo}/commits?per_page=${Math.min(limit, 30)}`);
        return json({
          success: true,
          action: 'log',
          repo: fullRepo,
          commits: commits.map(c => ({
            sha: c.sha,
            short_sha: c.sha.substring(0, 7),
            message: c.commit?.message?.split('\n')[0],
            author: c.commit?.author?.name,
            date: c.commit?.author?.date,
            url: c.html_url
          })),
          count: commits.length
        });
      }

      case 'status': {
        const ref = await gh(`/repos/${fullRepo}/git/refs/heads/main`);
        const commit = await gh(`/repos/${fullRepo}/commits/${ref.object.sha}`);
        const branches = await gh(`/repos/${fullRepo}/branches?per_page=20`);

        return json({
          success: true,
          action: 'status',
          repo: fullRepo,
          branch: 'main',
          head_sha: ref.object.sha,
          latest_commit: {
            sha: commit.sha?.substring(0, 7),
            message: commit.commit?.message?.split('\n')[0],
            author: commit.commit?.author?.name,
            date: commit.commit?.author?.date
          },
          branches: branches.map(b => b.name),
          branch_count: branches.length
        });
      }

      default:
        return json({
          error: `Unknown action: ${action}. Valid: diff, branch, revert, log, status`
        }, 400);
    }

  } catch (error) {
    return json({ error: error.message || 'Git ops internal error' }, 500);
  }
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(context.request, 'POST, OPTIONS'),
  });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}