/**
 * Cloudflare Pages Function: /api/research-apply
 * Zero-dependency endpoint that converts Deep Research findings into:
 *   1. A Caspian/Specialist update task in data/tasks.json
 *   2. Updated benchmark notes in platforms-registry.json
 *   3. Updated Kenyan market intel in data/market-intel.json
 *   4. A fresh Kenyan social post queued in data/social-queue.json
 * Commits changes cleanly to bldsmartkenya-ctrl/WORKAREA main branch when GITHUB_TOKEN is available.
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const GH_API = 'https://api.github.com';
const REPO = 'bldsmartkenya-ctrl/WORKAREA';
const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

function b64encodeUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function b64decodeUtf8(b64) {
  const binary = atob(String(b64 || '').replace(/\n/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function detectTargetPlatform(query, report) {
  const text = `${query} ${report}`.toLowerCase();
  if (/kra|crsp|car|vehicle|kebs|gari/.test(text)) {
    return { id: 'garismart', name: 'GariSmart', url: 'https://gari-smart.pages.dev', domainKey: 'kra_crsp' };
  }
  if (/freight|mombasa|kpa|cfs|sgr|cargo|clearing/.test(text)) {
    return { id: 'freightcheck', name: 'FreightCheck', url: 'https://freight-61x.pages.dev', domainKey: 'kpa_cfs_tariffs' };
  }
  if (/ardhisasa|land|plot|stamp duty|title|shamba/.test(text)) {
    return { id: 'shambashield', name: 'ShambaShield', url: 'https://shambashield.pages.dev', domainKey: 'ardhisasa_stamp_duty' };
  }
  if (/lease|tenant|cam|landlord|rent/.test(text)) {
    return { id: 'leaseshield', name: 'LeaseShield', url: 'https://lease-dxh.pages.dev', domainKey: 'ardhisasa_stamp_duty' };
  }
  return { id: 'buildsmart-kenya', name: 'BuildSmart Kenya', url: 'https://buildsmart-kenya.pages.dev', domainKey: 'nca_construction' };
}

async function generateCaspianSocialAndBenchmarks({ query, report, platform, env, body }) {
  const prompt = [
    `Based on this Kenyan research topic ("${query}") for ${platform.name} (${platform.url}):`,
    report.slice(0, 2200),
    '',
    'Output valid JSON ONLY with:',
    '- benchmarkSummary: 1-sentence calculator benchmark update for Kenya',
    '- socialPost: crisp Kenyan social post under 120 words including ' + platform.url + ', KES 500 audit offer, and WhatsApp +254 740 692 214',
    '- actionTitle: concise Kanban task title under 80 chars'
  ].join('\n');

  const nvidiaKey = String(env.NVIDIA_API_KEY || body.nvidiaApiKey || body.apiKey || '').trim();
  const geminiKey = String(env.GEMINI_API_KEY || body.geminiApiKey || '').trim();

  let raw = '';
  if (nvidiaKey) {
    for (const model of ['nvidia/nemotron-3.5-super-vl-120b-a12b', 'nvidia/nemotron-3.5-lightning-30b-a3b', 'deepseek-ai/deepseek-v4.1-flash']) {
      const res = await fetch(NVIDIA_URL, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${nvidiaKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          messages: [
            { role: 'system', content: 'You are Caspian, orchestrator for BuildSmart Systems Kenya. Return JSON only.' },
            { role: 'user', content: prompt }
          ],
          temperature: 0.25,
          max_tokens: 700
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.choices?.[0]?.message?.content) {
        raw = data.choices[0].message.content;
        break;
      }
      if (![400, 404, 410, 422].includes(res.status)) break;
    }
  } else if (geminiKey) {
    const res = await fetch(
      `${GEMINI_BASE_URL}/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.25, maxOutputTokens: 700 }
        })
      }
    );
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      raw = (data?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    }
  }

  let parsed = null;
  if (raw) {
    const match = raw.match(/```json\s*([\s\S]*?)\s*```/) || raw.match(/(\{[\s\S]*\})/);
    if (match) {
      try { parsed = JSON.parse(match[1]); } catch { parsed = null; }
    }
  }

  return {
    benchmarkSummary: parsed?.benchmarkSummary || report.split('\n').find(l => l.trim().length > 20)?.trim().slice(0, 220) || 'Updated Kenyan regulatory & pricing benchmark.',
    socialPost: parsed?.socialPost || `${platform.name} Market Update: ${query.slice(0, 90)}. Run a verified KES 500 check before paying.\n${platform.url}\nWhatsApp: +254 740 692 214`,
    actionTitle: parsed?.actionTitle || `Apply ${platform.name} benchmark update: ${query.slice(0, 48)}`
  };
}

export async function onRequestPost({ request, env = {} }) {
  try {
    const body = await request.json().catch(() => ({}));
    const query = String(body.query || 'Kenyan Regulatory & Pricing Research').trim();
    const report = String(body.report || '').trim();
    if (!report) {
      return new Response(JSON.stringify({ ok: false, error: 'Missing research report to apply.' }), {
        status: 400,
        headers: CORS
      });
    }

    const platform = detectTargetPlatform(query, report);
    const caspianOut = await generateCaspianSocialAndBenchmarks({ query, report, platform, env, body });
    const now = new Date().toISOString();

    const ghToken = String(env.GITHUB_TOKEN || body.githubToken || '').trim();
    let githubCommitted = false;
    let commitSha = null;

    if (ghToken) {
      const ghHeaders = {
        'Accept': 'application/vnd.github.v3+json',
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${ghToken}`,
        'User-Agent': 'Caspian-Research-Apply/1.0'
      };

      const readFile = async (filePath, fallback) => {
        const res = await fetch(`${GH_API}/repos/${REPO}/contents/${filePath}?ref=main`, { headers: ghHeaders });
        if (!res.ok) return fallback;
        const data = await res.json();
        try { return JSON.parse(b64decodeUtf8(data.content)); } catch { return fallback; }
      };

      const tasksData = await readFile('data/tasks.json', { tasks: [] });
      const registryData = await readFile('platforms-registry.json', { platforms: [] });
      const socialData = await readFile('data/social-queue.json', { posts: [] });
      const marketData = await readFile('data/market-intel.json', { domains: {} });

      if (!Array.isArray(tasksData.tasks)) tasksData.tasks = [];
      tasksData.tasks.unshift({
        id: `tsk_research_${Date.now()}`,
        title: caspianOut.actionTitle,
        bot: 'Caspian',
        column: 'review',
        status: 'Needs Your OK',
        aiDraft: `Benchmark Update (${platform.name}):\n${caspianOut.benchmarkSummary}\n\nFull Research:\n${report.slice(0, 1500)}`,
        createdAt: now
      });

      if (Array.isArray(registryData.platforms)) {
        const target = registryData.platforms.find(p => p.id === platform.id);
        if (target) {
          target.latestBenchmark = caspianOut.benchmarkSummary;
          target.benchmarkUpdatedAt = now;
        }
        registryData.lastResearchSync = now;
      }

      if (!Array.isArray(socialData.posts)) socialData.posts = [];
      socialData.posts.unshift({
        id: `research_post_${Date.now()}`,
        platform: platform.name,
        channel: 'linkedin',
        content: caspianOut.socialPost,
        link: platform.url,
        status: 'queued',
        generatedBy: 'Caspian Deep Research',
        createdAt: now,
        publishedAt: null
      });
      socialData.totalQueued = socialData.posts.filter(p => p.status === 'queued').length;

      marketData.lastRefreshedAt = now;
      marketData.lastSummary = caspianOut.benchmarkSummary;
      if (marketData.domains && marketData.domains[platform.domainKey]) {
        marketData.domains[platform.domainKey].summary = caspianOut.benchmarkSummary;
        marketData.domains[platform.domainKey].updatedAt = now;
      }

      const filesToUpdate = [
        { path: 'data/tasks.json', content: JSON.stringify({ tasks: tasksData.tasks.slice(0, 100) }, null, 2) + '\n' },
        { path: 'platforms-registry.json', content: JSON.stringify(registryData, null, 2) + '\n' },
        { path: 'data/social-queue.json', content: JSON.stringify(socialData, null, 2) + '\n' },
        { path: 'data/market-intel.json', content: JSON.stringify(marketData, null, 2) + '\n' }
      ];

      const refRes = await fetch(`${GH_API}/repos/${REPO}/git/refs/heads/main`, { headers: ghHeaders });
      if (refRes.ok) {
        const refData = await refRes.json();
        const latestSha = refData.object.sha;
        const commitRes = await fetch(`${GH_API}/repos/${REPO}/git/commits/${latestSha}`, { headers: ghHeaders });
        const commitData = await commitRes.json();
        const baseTreeSha = commitData.tree.sha;

        const treeItems = [];
        for (const f of filesToUpdate) {
          const blobRes = await fetch(`${GH_API}/repos/${REPO}/git/blobs`, {
            method: 'POST',
            headers: ghHeaders,
            body: JSON.stringify({ content: b64encodeUtf8(f.content), encoding: 'base64' })
          });
          const blob = await blobRes.json();
          treeItems.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
        }

        const treeRes = await fetch(`${GH_API}/repos/${REPO}/git/trees`, {
          method: 'POST',
          headers: ghHeaders,
          body: JSON.stringify({ base_tree: baseTreeSha, tree: treeItems })
        });
        const newTree = await treeRes.json();

        const newCommitRes = await fetch(`${GH_API}/repos/${REPO}/git/commits`, {
          method: 'POST',
          headers: ghHeaders,
          body: JSON.stringify({
            message: `chore(caspian): apply deep research benchmarks for ${platform.name}`,
            tree: newTree.sha,
            parents: [latestSha]
          })
        });
        const newCommit = await newCommitRes.json();

        const patchRes = await fetch(`${GH_API}/repos/${REPO}/git/refs/heads/main`, {
          method: 'PATCH',
          headers: ghHeaders,
          body: JSON.stringify({ sha: newCommit.sha })
        });
        if (patchRes.ok) {
          githubCommitted = true;
          commitSha = newCommit.sha;
        }
      }
    }

    return new Response(JSON.stringify({
      ok: true,
      success: true,
      platform: platform.name,
      url: platform.url,
      appliedAt: now,
      benchmarkSummary: caspianOut.benchmarkSummary,
      socialPost: caspianOut.socialPost,
      actionTitle: caspianOut.actionTitle,
      githubCommitted,
      commitSha
    }), { status: 200, headers: CORS });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err?.message || 'Failed to apply research findings' }), {
      status: 500,
      headers: CORS
    });
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}
