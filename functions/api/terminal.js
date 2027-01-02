/**
 * Cloudflare Pages Function: /api/terminal
 * Zero-dependency server-side proxy for Cloud Terminal operations.
 * Falls back cleanly to Cloudflare env secrets (GITHUB_TOKEN, NVIDIA_API_KEY)
 * whenever Manage localStorage fields are empty on new devices/browsers.
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const GH_API = 'https://api.github.com';
const NIM_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const RENDER_HEALTH_URL = 'https://global-auditor-api.onrender.com/health';
const ALLOWED_OWNERS = new Set(['bldsmartkenya-ctrl', 'buildsmartkenya-agents']);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}

function parseRepo(rawRepo) {
  const cleaned = String(rawRepo || 'bldsmartkenya-ctrl/WORKAREA').trim();
  const fullRepo = cleaned.includes('/') ? cleaned : `bldsmartkenya-ctrl/${cleaned}`;
  const parts = fullRepo.split('/');
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!ALLOWED_OWNERS.has(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
  return { owner, repo, fullRepo: `${owner}/${repo}` };
}

function sanitizeFilePath(rawPath) {
  const cleaned = String(rawPath || 'index.html').trim().replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('\\') || cleaned.length > 260) {
    return null;
  }
  return cleaned;
}

function b64decodeUtf8(b64) {
  const binary = atob(String(b64 || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function b64encodeUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || 'repos').trim().toLowerCase();
    const githubToken = (body.githubToken || env.GITHUB_TOKEN || '').trim();
    const nvidiaKey = (body.apiKey || body.nvidiaKey || env.NVIDIA_API_KEY || '').trim();

    const ghHeaders = {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'BuildSmart-Terminal/1.0'
    };
    if (githubToken) ghHeaders['Authorization'] = `Bearer ${githubToken}`;

    if (action === 'list_repos') {
      const res = await fetch(`${GH_API}/orgs/buildsmartkenya-agents/repos?per_page=50`, { headers: ghHeaders });
      if (!res.ok) {
        return json({ ok: false, repos: [], status: res.status });
      }
      const repos = await res.json().catch(() => []);
      return json({
        ok: true,
        repos: Array.isArray(repos) ? repos.map(r => ({ value: r.full_name, name: r.full_name })) : []
      });
    }

    if (action === 'render_health') {
      const started = Date.now();
      const res = await fetch(RENDER_HEALTH_URL, { method: 'GET' });
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { data = { raw: text }; }
      return json({
        ok: res.ok,
        status: res.status,
        statusText: res.statusText,
        latencyMs: Date.now() - started,
        data
      });
    }

    const parsedRepo = parseRepo(body.repo);
    if (!parsedRepo) {
      return json({ ok: false, error: 'Repository must belong to bldsmartkenya-ctrl or buildsmartkenya-agents.' }, 400);
    }

    if (action === 'repos' || action === 'status') {
      const res = await fetch(`${GH_API}/repos/${parsedRepo.fullRepo}/commits?per_page=3`, { headers: ghHeaders });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return json({ ok: false, error: errData.message || `GitHub API HTTP ${res.status}` }, res.status);
      }
      const commits = await res.json();
      return json({
        ok: true,
        repo: parsedRepo.fullRepo,
        commits: (Array.isArray(commits) ? commits : []).map(c => ({
          sha: c.sha?.substring(0, 7) || '',
          message: c.commit?.message?.split('\n')[0] || '',
          date: c.commit?.author?.date || ''
        }))
      });
    }

    if (action === 'check_file') {
      const filePath = sanitizeFilePath(body.filePath || 'agent-os-state.json');
      if (!filePath) return json({ ok: false, error: 'Invalid filePath' }, 400);
      const res = await fetch(`${GH_API}/repos/${parsedRepo.fullRepo}/contents/${filePath}`, { headers: ghHeaders });
      if (!res.ok) {
        return json({ ok: false, error: `GitHub HTTP ${res.status}` }, res.status);
      }
      const data = await res.json();
      return json({ ok: true, repo: parsedRepo.fullRepo, filePath, sha: data.sha || '', hasContent: Boolean(data.content) });
    }

    if (action === 'build' || action === 'update' || action === 'fix') {
      const filePath = sanitizeFilePath(body.filePath || 'index.html');
      const instructions = String(body.instructions || '').trim();
      const model = String(body.model || 'nvidia/nemotron-3.5-super-vl-120b-a12b').trim();
      if (!filePath) return json({ ok: false, error: 'Invalid filePath' }, 400);
      if (!instructions) return json({ ok: false, error: 'Missing build/update instructions' }, 400);
      if (!githubToken) {
        return json({ ok: false, error: 'GITHUB_TOKEN is not configured server-side or in Manage.' }, 503);
      }
      if (!nvidiaKey) {
        return json({ ok: false, error: 'NVIDIA_API_KEY is not configured server-side or in Manage.' }, 503);
      }

      const fileRes = await fetch(`${GH_API}/repos/${parsedRepo.fullRepo}/contents/${filePath}`, { headers: ghHeaders });
      if (!fileRes.ok) {
        return json({ ok: false, error: `Failed to fetch ${filePath} from GitHub (HTTP ${fileRes.status})` }, fileRes.status);
      }
      const fileData = await fileRes.json();
      const originalContent = b64decodeUtf8(fileData.content || '');
      const fileSha = fileData.sha;

      const prompt = `You are an expert software engineer. Given the following source code for "${filePath}", update it according to these instructions: "${instructions}". Return ONLY the complete, updated raw source code without markdown code fences or conversational text.`;
      const nimRes = await fetch(NIM_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${nvidiaKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [
            { role: 'system', content: 'You are an expert coding assistant. Output raw updated code only.' },
            { role: 'user', content: `Source code:\n${originalContent}\n\nInstructions: ${prompt}` }
          ]
        })
      });

      const nimJson = await nimRes.json().catch(() => ({}));
      const updatedCode = nimJson.choices?.[0]?.message?.content || '';
      if (!nimRes.ok || !updatedCode) {
        return json({ ok: false, error: nimJson.error?.message || nimJson.error || `NVIDIA NIM failed (HTTP ${nimRes.status})` }, nimRes.ok ? 502 : nimRes.status);
      }

      let cleanCode = updatedCode.trim();
      if (cleanCode.startsWith('```')) {
        cleanCode = cleanCode.replace(/^```[a-z]*\n?/i, '').replace(/```$/, '').trim();
      }

      const commitRes = await fetch(`${GH_API}/repos/${parsedRepo.fullRepo}/contents/${filePath}`, {
        method: 'PUT',
        headers: { ...ghHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `Build: ${instructions}`,
          content: b64encodeUtf8(cleanCode),
          sha: fileSha,
          branch: 'main'
        })
      });
      const commitData = await commitRes.json().catch(() => ({}));
      if (!commitRes.ok) {
        return json({ ok: false, error: `GitHub commit failed: ${commitData.message || commitRes.status}` }, commitRes.status);
      }

      return json({
        ok: true,
        repo: parsedRepo.fullRepo,
        filePath,
        sha: commitData.commit?.sha?.substring(0, 7) || '',
        fullSha: commitData.commit?.sha || '',
        model
      });
    }

    return json({ ok: false, error: `Unsupported terminal action: ${action}` }, 400);
  } catch (error) {
    return json({ ok: false, error: error?.message || 'Terminal endpoint error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
