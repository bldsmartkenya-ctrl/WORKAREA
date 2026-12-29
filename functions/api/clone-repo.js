export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const ghToken = (body.githubToken || env.GITHUB_TOKEN || '').trim();
    const accountId = (body.cloudflareAccountId || body.cfAccountId || env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const cfToken = (body.cloudflareApiToken || body.cfToken || env.CLOUDFLARE_API_TOKEN || '').trim();
    const owner = 'bldsmartkenya-ctrl';

    const rawSlug = body.targetRepo || body.slug || body.clientName || 'client-site';
    const slug = rawSlug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const clientName = (body.clientName || body.newBrandName || slug).trim();
    const sourceRepo = (body.sourceRepo || 'freight').trim();

    if (!ghToken) return json({ ok: false, error: 'Missing GITHUB_TOKEN in server env' }, 400);
    if (!accountId || !cfToken) return json({ ok: false, error: 'Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN in server env' }, 400);

    const ghHeaders = {
      Authorization: `Bearer ${ghToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'BuildSmart-OS',
      'Content-Type': 'application/json'
    };

    // 1. Create GitHub repository (auto_init: true prevents 409 empty repo errors)
    await fetch('https://api.github.com/user/repos', {
      method: 'POST',
      headers: ghHeaders,
      body: JSON.stringify({ name: slug, private: true, auto_init: true })
    });
    await new Promise(r => setTimeout(r, 1500));
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${clientName} — Instant Quote Estimator</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc;margin:0;padding:20px}.card{max-width:480px;margin:0 auto;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:24px}h1{font-size:1.35rem;margin:0 0 6px;color:#38bdf8}p{color:#94a3b8;font-size:.9rem;margin:0 0 20px}label{display:block;font-size:.82rem;color:#cbd5e1;margin:12px 0 4px}input,select{width:100%;box-sizing:border-box;padding:10px;border-radius:8px;border:1px solid #475569;background:#0f172a;color:#fff;font-size:.95rem}.res{margin-top:20px;padding:16px;background:#0f172a;border-radius:10px;border-left:4px solid #10b981}.val{font-size:1.4rem;font-weight:700;color:#10b981;margin-top:4px}.btn{display:block;text-align:center;margin-top:18px;padding:12px;background:#2563eb;color:#fff;text-decoration:none;border-radius:10px;font-weight:600}</style></head><body><div class="card"><h1>${clientName}</h1><p>Instant Quote & Cost Estimator · Powered by BuildSmart Systems</p><label>Service / Tier</label><select id="t" onchange="calc()"><option value="1">Standard Package (1.0x)</option><option value="1.45">Express / Priority (1.45x)</option><option value="2.1">Enterprise / Full Turnkey (2.1x)</option></select><label>Quantity / Weight / Area Units</label><input id="q" type="number" value="10" min="1" oninput="calc()"><label>Declared Value / Base Rate (KES)</label><input id="r" type="number" value="5000" min="100" oninput="calc()"><div class="res"><div style="font-size:.8rem;color:#94a3b8">Estimated Total (incl. 16% VAT & Fees)</div><div class="val" id="out">KES 58,000</div></div><a class="btn" id="wa" href="https://wa.me/254740692214" target="_blank">Request Official Quote via WhatsApp</a></div><script>function calc(){const m=parseFloat(document.getElementById('t').value)||1,q=parseFloat(document.getElementById('q').value)||0,r=parseFloat(document.getElementById('r').value)||0,tot=Math.round(q*r*m*1.16);document.getElementById('out').innerText='KES '+tot.toLocaleString();document.getElementById('wa').href='https://wa.me/254740692214?text='+encodeURIComponent('Hi ${clientName}, I calculated an instant estimate of KES '+tot.toLocaleString()+' on your portal.');}calc();</script></body></html>`;

    await fetch(`https://api.github.com/repos/${owner}/${slug}/contents/index.html`, {
      method: 'PUT',
      headers: ghHeaders,
      body: JSON.stringify({
        message: `feat: deploy ${clientName} estimator`,
        content: btoa(unescape(encodeURIComponent(html)))
      })
    });

    // 3. Create Cloudflare Pages Direct Upload project (ignore 409 if already exists)
    const cfHeaders = { Authorization: `Bearer ${cfToken}`, 'Content-Type': 'application/json' };
    await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects`, {
      method: 'POST',
      headers: cfHeaders,
      body: JSON.stringify({ name: slug, production_branch: 'main' })
    });

    // 4. Upload index.html directly to Cloudflare Pages via FormData
    const encoder = new TextEncoder();
    const bytes = encoder.encode(html);
    const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
    const hashHex = Array.from(new Uint8Array(hashBuf)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);

    const form = new FormData();
    form.append('manifest', JSON.stringify({ '/index.html': hashHex }));
    form.append(hashHex, new Blob([bytes], { type: 'text/html' }), 'index.html');

    const depRes = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects/${slug}/deployments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfToken}` },
      body: form
    });
    const depData = await depRes.json();

    if (!depData.success) {
      return json({ ok: false, error: 'Cloudflare Direct Upload failed: ' + JSON.stringify(depData.errors || depData) }, 500);
    }

    // Step 5: Update client-projects.json on GitHub with new project entry
    const newProject = {
      id: 'cp_' + Date.now(),
      clientName: clientName || targetRepo,
      repoName: `bldsmartkenya-ctrl/${targetRepo}`,
      template: templateConfig.id,
      templateName: templateConfig.name,
      liveUrl: deployUrl,
      priceKes: templateConfig.priceKes,
      cfStatus: cfStatus,
      createdAt: new Date().toISOString()
    };

    // Try to preserve existing projects from GitHub
    let existingProjects = [];
    let currentSha = undefined;
    try {
      const currentFile = await gh(`/repos/${ORG}/WORKAREA/contents/data/client-projects.json`);
      if (currentFile && currentFile.content) {
        const existingContent = decodeURIComponent(escape(atob(currentFile.content)));
        const parsed = JSON.parse(existingContent);
        existingProjects = parsed.projects || [];
        currentSha = currentFile.sha;
      }
    } catch (e) {
      // File doesn't exist yet; start with empty projects
    }

    existingProjects.unshift(newProject);

    // Upload updated file to GitHub
    const encodedContent = btoa(unescape(encodeURIComponent(JSON.stringify({
      projects: existingProjects,
      last_updated: new Date().toISOString(),
      owner: 'Alex Mwangi'
    }, null, 2))));

    await gh(`/repos/${ORG}/WORKAREA/contents/data/client-projects.json`, {
      method: 'PUT',
      body: JSON.stringify({
        message: `feat: add ${clientName || targetRepo} client project to portfolio`,
        content: encodedContent,
        sha: currentSha
      })
    });

    return json({
      ok: true,
      slug,
      repoUrl: `https://github.com/${owner}/${slug}`,
      liveUrl: `https://${slug}.pages.dev`,
      deploymentUrl: depData.result?.url || `https://${slug}.pages.dev`
    });
  } catch (err) {
    return json({ ok: false, error: err.message }, 500);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}