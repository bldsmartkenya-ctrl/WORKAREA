/**
 * Cloudflare Pages Function: /api/clone-repo
 * POST { sourceRepo, targetRepo, newBrandName, githubToken }
 * Creates targetRepo under bldsmartkenya-ctrl, copies entire file tree from sourceRepo
 * via GitHub Git Trees/Blobs API, replaces brand names/rates, commits ready-to-deploy site.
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
    const {
      sourceRepo = '',
      targetRepo = '',
      newBrandName = '',
      githubToken = '',
      brandReplacements = null
    } = body;

    if (!sourceRepo || !targetRepo) {
      return json({ error: 'Missing required: sourceRepo and targetRepo' }, 400);
    }

    if (!githubToken) {
      return json({ error: 'GitHub token required for clone operation' }, 400);
    }

    const headers = {
      'Accept': 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Caspian-Clone/1.0',
      'Authorization': `Bearer ${githubToken}`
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
      // Repo doesn't exist, create it
      await gh(`/user/repos`, {
        method: 'POST',
        body: JSON.stringify({
          name: targetRepo,
          description: `${newBrandName || targetRepo} — BuildSmart Systems client site`,
          private: false,
          has_issues: true,
          has_wiki: false,
          has_pages: true,
          auto_init: false
        })
      });
      targetCreated = true;
      // Wait for repo to be ready
      await new Promise(r => setTimeout(r, 3000));
    }

    // Step 2: Get source repo's default branch and tree
    const sourceInfo = await gh(`/repos/${ORG}/${sourceRepo}`);
    const defaultBranch = sourceInfo.default_branch || 'main';

    // Get the full tree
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

    // Step 4: Copy files in batches (GitHub API has rate limits)
    const copiedFiles = [];
    const skippedFiles = [];
    const errors = [];

    // Process in batches of 10 to avoid timeouts
    const batchSize = 10;
    for (let i = 0; i < treeItems.length; i += batchSize) {
      const batch = treeItems.slice(i, i + batchSize);

      for (const file of batch) {
        try {
          // Get blob content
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

          // Create blob in target repo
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
        } catch (err) {
          errors.push({ file: file.path, error: err.message });
          skippedFiles.push(file.path);
        }
      }
    }

    // Step 5: Create tree and commit
    if (copiedFiles.length > 0) {
      // Get or create initial tree for target repo
      let targetTreeSha;
      try {
        const targetRef = await gh(`/repos/${ORG}/${targetRepo}/git/refs/heads/main`);
        targetTreeSha = targetRef.object.sha;
      } catch {
        // No commits yet, create empty tree
        const emptyTree = await gh(`/repos/${ORG}/${targetRepo}/git/trees`, {
          method: 'POST',
          body: JSON.stringify({ tree: [] })
        });
        targetTreeSha = emptyTree.sha;
      }

      // Build new tree with all copied files
      const newTreeItems = copiedFiles.map(f => ({
        path: f.path,
        mode: '100644',
        type: 'blob',
        sha: f.sha
      }));

      const newTree = await gh(`/repos/${ORG}/${targetRepo}/git/trees`, {
        method: 'POST',
        body: JSON.stringify({
          tree: newTreeItems,
          base_tree: targetTreeSha
        })
      });

      // Get parent commit
      let parentSha = '';
      try {
        const ref = await gh(`/repos/${ORG}/${targetRepo}/git/refs/heads/main`);
        parentSha = ref.object.sha;
      } catch {
        // No parent, this is the first commit
      }

      // Create commit
      const commitBody = {
        message: `Caspian clone: ${sourceRepo} → ${targetRepo}${newBrandName ? ` (branded: ${newBrandName})` : ''}\n\nCopied ${copiedFiles.length} files from ${sourceRepo}@${defaultBranch}`,
        tree: newTree.sha
      };
      if (parentSha) commitBody.parents = [parentSha];

      const commit = await gh(`/repos/${ORG}/${targetRepo}/git/commits`, {
        method: 'POST',
        body: JSON.stringify(commitBody)
      });

      // Update or create ref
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
        deploy_url: `https://${targetRepo}.pages.dev`,
        copied_at: new Date().toISOString()
      });
    }

    return json({
      success: false,
      error: 'No files were copied',
      errors,
      skipped: skippedFiles
    }, 500);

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