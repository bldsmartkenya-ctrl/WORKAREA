/**
 * Cloudflare Pages Function: /api/clone-repo
 * POST { sourceRepo, targetRepo, newBrandName, githubToken, cloudflareAccountId?, cloudflareApiToken? }
 * Creates targetRepo under bldsmartkenya-ctrl, copies entire file tree from sourceRepo
 * via GitHub Git Trees/Blobs API, replaces brand names/rates, commits ready-to-deploy site,
 * then deploys via Cloudflare Pages Direct Upload (no GitHub source) so https://${targetRepo}.pages.dev goes live immediately.
 * Cloudflare credentials fall back to server env: CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const GH_API = 'https://api.github.com';
const ORG = 'bldsmartkenya-ctrl';

export async function onRequestPost(context) {
  try {
    const body = await context.request.json();
    const env = context.env || {};
    const {
          sourceRepo = '',
          targetRepo = '',
          newBrandName = '',
          githubToken = '',
          cloudflareAccountId = '',
          cloudflareApiToken = '',
          cfAccountId = '',
          cfToken = '',
          brandReplacements = null
        } = body;

        // Fallback to server environment variables
        const ghToken = githubToken || env.GITHUB_TOKEN;
        const accountId = cloudflareAccountId || cfAccountId || env.CLOUDFLARE_ACCOUNT_ID;
        const cfTokenResolved = cloudflareApiToken || cfToken || env.CLOUDFLARE_API_TOKEN;

    if (!sourceRepo || !targetRepo) {
      return json({ error: 'Missing required: sourceRepo and targetRepo' }, 400);
    }

    if (!ghToken) {
          return json({ error: 'GitHub token required for clone operation' }, 400);
        }

    if (!accountId || !cfTokenResolved) {
      return json({ error: 'Cloudflare accountId and apiToken required (body or server env CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN)' }, 400);
    }

    const headers = {
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json',
          'User-Agent': 'Caspian-Clone/1.0',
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

    // Step 1: Create target repo if it doesn't exist
    let targetCreated = false;
    try {
      await gh(`/repos/${ORG}/${targetRepo}`);
    } catch {
      await gh(`/user/repos`, {
        method: 'POST',
        body: JSON.stringify({
          name: targetRepo,
          description: `${newBrandName || targetRepo} — BuildSmart Systems client site`,
          private: false,
          has_issues: true,
          has_wiki: false,
          has_pages: true,
          auto_init: true
        })
      });
      targetCreated = true;
      await new Promise(r => setTimeout(r, 3000));
    }

    // Step 1b: If repo exists but is empty (no commits), initialize with README.md
    try {
      const ref = await gh(`/repos/${ORG}/${targetRepo}/git/refs/heads/main`);
      // If we get here, main branch exists - check if it has commits
    } catch {
      // No main branch - repo is empty, initialize with README.md
      const readmeContent = `# ${newBrandName || targetRepo}\n\nBuildSmart Systems client site — initialized by Caspian clone.`;
      const readmeBlob = await gh(`/repos/${ORG}/${targetRepo}/git/blobs`, {
        method: 'POST',
        body: JSON.stringify({ content: readmeContent, encoding: 'utf-8' })
      });
      const readmeTree = await gh(`/repos/${ORG}/${targetRepo}/git/trees`, {
        method: 'POST',
        body: JSON.stringify({
          tree: [{ path: 'README.md', mode: '100644', type: 'blob', sha: readmeBlob.sha }],
          base_tree: ''
        })
      });
      const initCommit = await gh(`/repos/${ORG}/${targetRepo}/git/commits`, {
        method: 'POST',
        body: JSON.stringify({
          message: `Initial commit: ${newBrandName || targetRepo} site scaffold`,
          tree: readmeTree.sha
        })
      });
      await gh(`/repos/${ORG}/${targetRepo}/git/refs`, {
        method: 'POST',
        body: JSON.stringify({ ref: 'refs/heads/main', sha: initCommit.sha })
      });
    }

    // Step 2: Get source repo's default branch and tree
    const sourceInfo = await gh(`/repos/${ORG}/${sourceRepo}`);
    const defaultBranch = sourceInfo.default_branch || 'main';

    const tree = await gh(`/repos/${ORG}/${sourceRepo}/git/trees/${defaultBranch}?recursive=1`);
    const treeItems = (tree.tree || []).filter(t => t.type === 'blob');

    if (treeItems.length === 0) {
      return json({ error: `Source repo ${sourceRepo} has no files on branch ${defaultBranch}` }, 400);
    }

    // Step 3: Build brand replacements
    const replacements = brandReplacements || {
      'BuildSmart Kenya': newBrandName || targetRepo,
      'BuildSmart Systems': newBrandName || 'BuildSmart Systems',
      'buildsmartkenya': (newBrandName || targetRepo).toLowerCase().replace(/\s+/g, ''),
      'BUILDSMART': (newBrandName || 'BUILDSMART').toUpperCase(),
      'bldsmartkenya': (newBrandName || targetRepo).toLowerCase().replace(/\s+/g, '-')
    };

    // Step 4: Copy files in batches, collect file contents for Direct Upload
    const copiedFiles = [];
    const skippedFiles = [];
    const errors = [];
    const deployFiles = new Map(); // path -> { content, contentType }

    const batchSize = 10;
    for (let i = 0; i < treeItems.length; i += batchSize) {
      const batch = treeItems.slice(i, i + batchSize);

      for (const file of batch) {
        try {
          const blob = await gh(`/repos/${ORG}/${sourceRepo}/git/blobs/${file.sha}`);
          let content = blob.encoding === 'base64'
            ? atob((blob.content || '').replace(/\n/g, ''))
            : (blob.content || '');

          // Apply brand replacements
          let modified = content;
          for (const [oldStr, newStr] of Object.entries(replacements)) {
            if (newStr && oldStr) {
              modified = modified.split(oldStr).join(newStr);
            }
          }

          // Create blob in target repo (for Git history)
          const newBlob = await gh(`/repos/${ORG}/${targetRepo}/git/blobs`, {
            method: 'POST',
            body: JSON.stringify({
              content: modified,
              encoding: modified === content ? 'base64' : 'utf-8'
            })
          });

          copiedFiles.push({
            path: file.path,
            sha: newBlob.sha,
            size: modified.length,
            modified: modified !== content
          });

          // Store for Cloudflare Direct Upload
          const contentType = getContentType(file.path);
          deployFiles.set(file.path, { content: modified, contentType });
        } catch (err) {
          errors.push({ file: file.path, error: err.message });
          skippedFiles.push(file.path);
        }
      }
    }

    // Step 5: Create tree and commit to GitHub
    if (copiedFiles.length === 0) {
      return json({ success: false, error: 'No files were copied', errors, skipped: skippedFiles }, 500);
    }

    let targetTreeSha;
    try {
      const targetRef = await gh(`/repos/${ORG}/${targetRepo}/git/refs/heads/main`);
      targetTreeSha = targetRef.object.sha;
    } catch {
      const emptyTree = await gh(`/repos/${ORG}/${targetRepo}/git/trees`, {
        method: 'POST',
        body: JSON.stringify({ tree: [] })
      });
      targetTreeSha = emptyTree.sha;
    }

    const newTreeItems = copiedFiles.map(f => ({
      path: f.path,
      mode: '100644',
      type: 'blob',
      sha: f.sha
    }));

    const newTree = await gh(`/repos/${ORG}/${targetRepo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ tree: newTreeItems, base_tree: targetTreeSha })
    });

    let parentSha = '';
    try {
      const ref = await gh(`/repos/${ORG}/${targetRepo}/git/refs/heads/main`);
      parentSha = ref.object.sha;
    } catch {
      // First commit
    }

    const commitBody = {
      message: `Caspian clone: ${sourceRepo} → ${targetRepo}${newBrandName ? ` (branded: ${newBrandName})` : ''}\n\nCopied ${copiedFiles.length} files from ${sourceRepo}@${defaultBranch}`,
      tree: newTree.sha
    };
    if (parentSha) commitBody.parents = [parentSha];

    const commit = await gh(`/repos/${ORG}/${targetRepo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify(commitBody)
    });

    try {
      await gh(`/repos/${ORG}/${targetRepo}/git/refs/heads/main`, {
        method: 'PATCH',
        body: JSON.stringify({ sha: commit.sha })
      });
    } catch {
      await gh(`/repos/${ORG}/${targetRepo}/git/refs`, {
        method: 'POST',
        body: JSON.stringify({ ref: 'refs/heads/main', sha: commit.sha })
      });
    }

    // Step 6: Update Client Projects Registry in WORKAREA (best-effort)
    try {
      const projectsRes = await gh(`/repos/${ORG}/WORKAREA/contents/data/client-projects.json`);
      let existingContent = '';
      if (projectsRes.message === 'Not Found') {
        existingContent = '{"projects":[]}';
      } else if (projectsRes.content) {
        existingContent = atob(projectsRes.content.replace(/_/g, '/').replace(/-/g, '+'));
      }
      const projectsData = JSON.parse(existingContent);
      projectsData.projects.push({
        id: Date.now().toString(),
        clientName: newBrandName || targetRepo,
        templateSource: sourceRepo,
        repoName: targetRepo,
        liveUrl: `https://${targetRepo}.pages.dev`,
        kesPrice: 0,
        status: 'Demo',
        createdAt: new Date().toISOString()
      });
      projectsData.last_updated = new Date().toISOString();
      const newContent = btoa(JSON.stringify(projectsData, null, 2));
      await gh(`/repos/${ORG}/WORKAREA/contents/data/client-projects.json`, {
        method: 'PATCH',
        body: JSON.stringify({
          message: `Caspian clone: add ${newBrandName || targetRepo} client project`,
          content: newContent,
          ...(projectsRes.sha && { sha: projectsRes.sha })
        })
      });
    } catch (e) {
      // Best-effort: don't block the clone response if registry update fails
    }

    // Step 7: Cloudflare Pages Direct Upload deployment
    let deployUrl = `https://${targetRepo}.pages.dev`;
    let deployId = '';
    try {
      const cfHeaders = {
        'Authorization': `Bearer ${cfTokenResolved}`
      };

      // 7a: Create Pages project (Direct Upload - no source object)
      const projectRes = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects`,
        {
          method: 'POST',
          headers: { ...cfHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: targetRepo,
            production_branch: 'main'
          })
        }
      );

      const projectData = await projectRes.json();
      if (!projectRes.ok) {
        // Project might already exist, continue to deployment
        if (!projectData.errors?.some(e => e.code === 10016 || e.message?.includes('already exists'))) {
          throw new Error(`Cloudflare project create failed: ${JSON.stringify(projectData.errors)}`);
        }
      }

      // 7b: Build FormData for deployment
      const formData = new FormData();
      for (const [path, { content, contentType }] of deployFiles) {
        // Cloudflare expects files under a "files" key with path as filename
        const blob = new Blob([content], { type: contentType });
        formData.append('files', blob, path);
      }

      // 7c: Deploy directly
      const deployRes = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects/${targetRepo}/deployments`,
        {
          method: 'POST',
          headers: cfHeaders,
          body: formData
        }
      );

      const deployData = await deployRes.json();
      if (!deployRes.ok) {
        throw new Error(`Cloudflare deployment failed: ${JSON.stringify(deployData.errors)}`);
      }

      deployId = deployData.result?.id || '';
      // Deployment URL format: https://<project-name>.<deployment-id>.pages.dev or production
      if (deployData.result?.url) {
        deployUrl = deployData.result.url;
      }
    } catch (cfErr) {
      // Don't fail the whole request if CF deploy fails - GitHub repo is ready
      errors.push({ file: 'cloudflare-deploy', error: cfErr.message });
    }

    return json({
      success: true,
      source: `${ORG}/${sourceRepo}`,
      target: `${ORG}/${targetRepo}`,
      brand: newBrandName,
      created: targetCreated,
      files_copied: copiedFiles.length,
      files_modified: copiedFiles.filter(f => f.modified).length,
      files_skipped: skippedFiles.length,
      errors: errors.length,
      commit_sha: commit.sha,
      commit_url: `https://github.com/${ORG}/${targetRepo}/commit/${commit.sha}`,
      deploy_url: deployUrl,
      deploy_id: deployId,
      copied_at: new Date().toISOString()
    });

  } catch (error) {
    return json({ error: error.message || 'Clone repo internal error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}

function getContentType(path) {
  const ext = path.split('.').pop()?.toLowerCase();
  const types = {
    html: 'text/html',
    css: 'text/css',
    js: 'application/javascript',
    json: 'application/json',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    eot: 'application/vnd.ms-fontobject',
    txt: 'text/plain',
    md: 'text/markdown',
    xml: 'application/xml',
    pdf: 'application/pdf'
  };
  return types[ext] || 'application/octet-stream';
}