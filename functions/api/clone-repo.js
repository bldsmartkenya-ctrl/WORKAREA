/**
 * Cloudflare Pages Function: /api/clone-repo
 * POST { sourceRepo, targetRepo, clientName, template, whatsappNumber? }
 * Creates targetRepo under buildsmartkenya-agents with auto_init: true,
 * generates a tailored standalone mobile index.html matching the chosen template
 * (calculator, red-flag scanner, SEO landing page, WhatsApp funnel, or AI Q&A widget)
 * branded with clientName, connects buildsmartkenya-agents/${targetRepo} to a
 * Git-connected Cloudflare Pages project and triggers a production deployment,
 * returns { ok, repoUrl, liveUrl, cfStatus, cfError, template, priceKes }
 */
const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const GH_API = 'https://api.github.com';
const ORG = 'buildsmartkenya-agents';

// 9 Product Templates grouped by category
const TEMPLATES = {
  // === CALCULATORS ===
  'freight-calculator': {
    id: 'freight-calculator',
    name: 'Freight & Clearing Calculator',
    category: 'Calculators',
    priceKes: 30000,
    sourceRepo: 'freight',
    description: 'Sea/air freight + Mombasa clearing cost calculator with CBM, weight, origin port',
    icon: '📦',
    generate: (clientName, whatsappNumber) => generateFreightCalculator(clientName, whatsappNumber)
  },
  'garismart-calculator': {
    id: 'garismart-calculator',
    name: 'Auto Import Duty Calculator',
    category: 'Calculators',
    priceKes: 30000,
    sourceRepo: 'Gari_Smart',
    description: 'KRA customs duty calculator for Japan/UK/Dubai imports with CIF, engine CC, vehicle type',
    icon: '🚗',
    generate: (clientName, whatsappNumber) => generateGariSmartCalculator(clientName, whatsappNumber)
  },
  'buildsmart-calculator': {
    id: 'buildsmart-calculator',
    name: 'Construction & Solar Calculator',
    category: 'Calculators',
    priceKes: 25000,
    sourceRepo: 'buildsmart-kenya2',
    description: 'Home building quote + solar sizing calculator with town, house type, finish tier, roof, area',
    icon: '🏗️',
    generate: (clientName, whatsappNumber) => generateBuildSmartCalculator(clientName, whatsappNumber)
  },
  'shambashield-calculator': {
    id: 'shambashield-calculator',
    name: 'Land Stamp Duty Calculator',
    category: 'Calculators',
    priceKes: 20000,
    sourceRepo: 'shambashield',
    description: 'Land due diligence cost calculator with county, acreage, search type, title status, stamp duty',
    icon: '📋',
    generate: (clientName, whatsappNumber) => generateShambaShieldCalculator(clientName, whatsappNumber)
  },
  'leaseshield-calculator': {
    id: 'leaseshield-calculator',
    name: 'Lease & CAM Audit Calculator',
    category: 'Calculators',
    priceKes: 25000,
    sourceRepo: 'LEASE',
    description: 'Commercial lease review + service charge audit calculator with area, rent, CAM, term, scope',
    icon: '🏢',
    generate: (clientName, whatsappNumber) => generateLeaseShieldCalculator(clientName, whatsappNumber)
  },

  // === RED-FLAG SCANNERS ===
  'land-redflag-scanner': {
    id: 'land-redflag-scanner',
    name: 'Lease/Land Red-Flag Scanner',
    category: 'Red-Flag Scanners',
    priceKes: 15000,
    sourceRepo: 'shambashield',
    description: 'AI-powered lease/land document red-flag scanner — upload PDF, get instant risk report via WhatsApp',
    icon: '🔍',
    generate: (clientName, whatsappNumber) => generateRedFlagScanner(clientName, whatsappNumber)
  },

  // === SEO LANDING PAGES ===
  'seo-landing-50town': {
    id: 'seo-landing-50town',
    name: '50-Town SEO Landing Page',
    category: 'SEO Landing Pages',
    priceKes: 50000,
    sourceRepo: 'buildsmart-kenya2',
    description: '50 Kenyan town-specific SEO landing pages with local keywords, schema, WhatsApp CTA, fast static HTML',
    icon: '🌍',
    generate: (clientName, whatsappNumber) => generateSeoLandingPage(clientName, whatsappNumber)
  },

  // === WHATSAPP FUNNELS ===
  'whatsapp-funnel': {
    id: 'whatsapp-funnel',
    name: 'WhatsApp Lead Funnel',
    category: 'WhatsApp Funnels',
    priceKes: 20000,
    sourceRepo: 'buildsmart-kenya2',
    description: 'Multi-step WhatsApp funnel: quiz → quote → lead capture → auto-reply → CRM webhook',
    icon: '💬',
    generate: (clientName, whatsappNumber) => generateWhatsAppFunnel(clientName, whatsappNumber)
  },

  // === AI Q&A WIDGETS ===
  'ai-qa-widget': {
    id: 'ai-qa-widget',
    name: 'AI Q&A Widget',
    category: 'AI Q&A Widgets',
    priceKes: 15000,
    sourceRepo: 'buildsmart-kenya2',
    description: 'Embeddable AI chat widget trained on your platform docs — answers KES pricing, customs, land law',
    icon: '🤖',
    generate: (clientName, whatsappNumber) => generateAiQaWidget(clientName, whatsappNumber)
  }
};

function formatCloudflareGitError(cfPayload, fallbackStatus) {
  const errors = Array.isArray(cfPayload?.errors) ? cfPayload.errors : [];
  const rawDetails = errors.length
    ? errors.map(e => `${e.code || 'CF'}: ${e.message || ''}`).join('; ')
    : `HTTP ${fallbackStatus}`;
  const lower = rawDetails.toLowerCase();
  const looksLikeGitHubAuth =
    errors.some(e => [8000011, 8000019, 8000020, 8000039, 8000040].includes(e.code)) ||
    /github|install|authoriz|permission|repository|repo_name|source|oauth|app/.test(lower);

  if (looksLikeGitHubAuth) {
    return `Cloudflare GitHub App is not installed or authorized on the '${ORG}' GitHub organization. Open Cloudflare Dashboard -> Workers & Pages -> Create -> Connect to Git, authorize '${ORG}' in Cloudflare Pages Git settings, and retry. (${rawDetails})`;
  }
  return `Cloudflare Pages Git deployment error: ${rawDetails}`;
}

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: CORS });

  try {
    const body = await request.json();
    const {
      sourceRepo = '',
      targetRepo = '',
      clientName = '',
      template = '',
      whatsappNumber = '254740692214'
    } = body;

    const ghToken = (body.githubToken || env.GITHUB_TOKEN || '').trim();
    const accountId = (body.cfAccountId || body.cloudflareAccountId || env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const cfTokenResolved = (body.cfApiToken || body.cloudflareApiToken || env.CLOUDFLARE_API_TOKEN || '').trim();

    if (!sourceRepo || !targetRepo) {
      return json({ ok: false, error: 'Missing required: sourceRepo and targetRepo' }, 400);
    }

    if (!ghToken) {
      return json({ ok: false, error: 'GITHUB_TOKEN must be configured server-side (or provided in Manage).' }, 503);
    }

    if (!accountId || !cfTokenResolved) {
      return json({ ok: false, error: 'CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN must be configured server-side.' }, 503);
    }

    // Validate template
    const templateConfig = TEMPLATES[template];
    if (!templateConfig) {
      const available = Object.keys(TEMPLATES).map(k => `${k} (${TEMPLATES[k].category})`).join(', ');
      return json({ ok: false, error: `Unknown template: ${template}. Available: ${available}` }, 400);
    }

    const headers = {
      'Accept': 'application/vnd.github.v3+json',
      'Content-Type': 'application/json',
      'User-Agent': 'Caspian-Clone/1.0',
      'Authorization': `Bearer ${ghToken}`
    };

    // Derive clean slug from clientName (no random numbers)
    const cleanSlug = clientName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'client-project';

    // Use provided targetRepo, or fall back to clean slug from clientName
    // This enforces clean client URLs: kenya-rift -> https://kenya-rift.pages.dev
    const effectiveTargetRepo = targetRepo || cleanSlug;
    if (!/^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/.test(effectiveTargetRepo)) {
      return json({ ok: false, error: 'Target repository name is invalid.' }, 400);
    }

    async function gh(path, opts = {}) {
      const res = await fetch(`${GH_API}${path}`, { ...opts, headers: { ...headers, ...(opts.headers || {}) } });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`GitHub ${res.status}: ${text.substring(0, 300)}`);
      }
      return res.json();
    }

    // Step 1: Create target repo under buildsmartkenya-agents with auto_init: true
    try {
      await gh(`/repos/${ORG}/${effectiveTargetRepo}`);
    } catch {
      await gh(`/orgs/${ORG}/repos`, {
        method: 'POST',
        body: JSON.stringify({
          name: effectiveTargetRepo,
          description: `${clientName || effectiveTargetRepo} — ${templateConfig.name} (${templateConfig.category}) — BuildSmart Systems`,
          private: false,
          has_issues: true,
          has_wiki: false,
          has_pages: true,
          auto_init: true
        })
      });
      await new Promise(r => setTimeout(r, 3000));
    }

    // Step 2: Generate tailored standalone HTML for the chosen template
    const html = templateConfig.generate(clientName || effectiveTargetRepo, whatsappNumber);

    // Step 1b: Commit generated index.html to main branch on GitHub
    let githubSha = undefined;
    try {
      const checkRes = await gh(`/repos/${ORG}/${effectiveTargetRepo}/contents/index.html?ref=main`);
      githubSha = checkRes.sha;
    } catch {
      // File doesn't exist yet; start with undefined SHA
    }

    const encodedGithubContent = btoa(unescape(encodeURIComponent(html)));

    await gh(`/repos/${ORG}/${effectiveTargetRepo}/contents/index.html`, {
      method: 'PUT',
      body: JSON.stringify({
        message: `feat: add ${effectiveTargetRepo} index.html`,
        content: encodedGithubContent,
        branch: 'main',
        sha: githubSha
      })
    });

    // Brief pause so GitHub main ref propagates before Cloudflare Git build triggers
    await new Promise(r => setTimeout(r, 1500));

    // Step 3: Create Git-Connected Cloudflare Pages Project & trigger deployment
    const CF_API = 'https://api.cloudflare.com/client/v4';
    const deployUrl = `https://${effectiveTargetRepo}.pages.dev`;
    let deployId = '';
    let cfStatus = 'pending';
    let cfError = null;

    try {
      const cfHeaders = {
        'Authorization': `Bearer ${cfTokenResolved}`,
        'Content-Type': 'application/json'
      };

      const projectPayload = {
        name: effectiveTargetRepo,
        production_branch: 'main',
        source: {
          type: 'github',
          config: {
            owner: ORG,
            repo_name: effectiveTargetRepo,
            production_branch: 'main',
            deployments_enabled: true,
            production_deployments_enabled: true
          }
        }
      };

      // 3a: Create Pages project connected directly to buildsmartkenya-agents/${effectiveTargetRepo}
      const projectRes = await fetch(
        `${CF_API}/accounts/${accountId}/pages/projects`,
        {
          method: 'POST',
          headers: cfHeaders,
          body: JSON.stringify(projectPayload)
        }
      );

      const projectData = await projectRes.json().catch(() => ({}));
      const alreadyExists = projectData.errors?.some(e =>
        e.code === 10016 ||
        e.code === 8000007 ||
        (e.message || '').toLowerCase().includes('already exists')
      );

      if (!projectRes.ok || (!projectData.success && !alreadyExists)) {
        if (!alreadyExists) {
          cfStatus = 'failed';
          cfError = formatCloudflareGitError(projectData, projectRes.status);
          throw new Error(cfError);
        }
      }

      // If project already existed as Direct Upload (522 root cause), replace it once with a Git-connected project
      if (alreadyExists) {
        const existingRes = await fetch(
          `${CF_API}/accounts/${accountId}/pages/projects/${effectiveTargetRepo}`,
          { headers: cfHeaders }
        );
        const existingData = await existingRes.json().catch(() => ({}));
        const hasGitSource = Boolean(existingData?.result?.source?.type === 'github');
        if (!hasGitSource) {
          await fetch(
            `${CF_API}/accounts/${accountId}/pages/projects/${effectiveTargetRepo}`,
            { method: 'DELETE', headers: cfHeaders }
          );
          const recreateRes = await fetch(
            `${CF_API}/accounts/${accountId}/pages/projects`,
            {
              method: 'POST',
              headers: cfHeaders,
              body: JSON.stringify(projectPayload)
            }
          );
          const recreateData = await recreateRes.json().catch(() => ({}));
          if (!recreateRes.ok || !recreateData.success) {
            cfStatus = 'failed';
            cfError = formatCloudflareGitError(recreateData, recreateRes.status);
            throw new Error(cfError);
          }
        }
      }

      // 3b: Immediately trigger Git-connected production deployment from main
      const deployRes = await fetch(
        `${CF_API}/accounts/${accountId}/pages/projects/${effectiveTargetRepo}/deployments`,
        {
          method: 'POST',
          headers: cfHeaders,
          body: JSON.stringify({})
        }
      );

      const deployData = await deployRes.json().catch(() => ({}));
      if (!deployRes.ok || !deployData.success) {
        cfStatus = 'failed';
        cfError = formatCloudflareGitError(deployData, deployRes.status);
        throw new Error(cfError);
      }

      cfStatus = 'success';
      deployId = deployData.result?.id || '';
    } catch (cfErr) {
      cfStatus = cfStatus === 'pending' ? 'failed' : cfStatus;
      cfError = cfError || cfErr.message;
    }

    // Step 5: Update client-projects.json on GitHub with clean URL & buildsmartkenya-agents repoName
    const newProject = {
      id: 'cp_' + Date.now(),
      clientName: clientName || effectiveTargetRepo,
      repoName: `${ORG}/${effectiveTargetRepo}`,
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
      const currentFile = await gh(`/repos/bldsmartkenya-ctrl/WORKAREA/contents/data/client-projects.json`);
      if (currentFile && currentFile.content) {
        const existingContent = decodeURIComponent(escape(atob(currentFile.content)));
        const parsed = JSON.parse(existingContent);
        existingProjects = parsed.projects || [];
        currentSha = currentFile.sha;
      }
    } catch {
      // File doesn't exist yet; start with empty projects
    }

    existingProjects.unshift(newProject);

    // Upload updated file to GitHub
    const encodedContent = btoa(unescape(encodeURIComponent(JSON.stringify({
      projects: existingProjects,
      last_updated: new Date().toISOString(),
      owner: 'BuildSmart Systems team'
    }, null, 2))));

    await gh(`/repos/bldsmartkenya-ctrl/WORKAREA/contents/data/client-projects.json`, {
      method: 'PUT',
      body: JSON.stringify({
        message: `feat: add ${clientName || effectiveTargetRepo} client project to portfolio`,
        content: encodedContent,
        sha: currentSha
      })
    });

    const repoUrl = `https://github.com/${ORG}/${effectiveTargetRepo}`;

    return json({
      ok: cfStatus === 'success',
      error: cfStatus === 'success' ? undefined : (cfError || 'Cloudflare Pages deployment failed'),
      repoUrl,
      repoName: `${ORG}/${effectiveTargetRepo}`,
      liveUrl: deployUrl,
      deployId,
      cfStatus,
      cfError,
      template: templateConfig.id,
      templateName: templateConfig.name,
      category: templateConfig.category,
      priceKes: templateConfig.priceKes,
      clientName: clientName || effectiveTargetRepo,
      sourceRepo,
      targetRepo: effectiveTargetRepo,
      deployedAt: new Date().toISOString()
    });

  } catch (error) {
    return json({ ok: false, error: error.message || 'Clone repo internal error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: CORS,
  });
}

function escapeHtml(text) {
  return String(text || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ==================== TEMPLATE GENERATORS ====================

// --- 1. FREIGHT & CLEARING CALCULATOR (KES 30k) ---
function generateFreightCalculator(clientName, whatsappNumber) {
  const config = {
    title: 'Freight & Clearing Cost Calculator',
    subtitle: 'Instant KES estimate for sea/air freight + Mombasa clearing. WhatsApp to confirm.',
    currency: 'KES',
    vatRate: 0.16,
    whatsappNumber,
    fields: [
      { key: 'mode', label: 'Shipping Mode', type: 'select', options: ['Sea LCL (Consolidated)','Sea FCL (20ft)','Sea FCL (40ft)','Air Cargo'], default: 'Sea LCL (Consolidated)' },
      { key: 'origin', label: 'Origin Port', type: 'select', options: ['Shanghai/Ningbo (China)','Dubai/Jebel Ali (UAE)','Mumbai/Nhava Sheva (India)','Rotterdam (Netherlands)','Singapore'], default: 'Shanghai/Ningbo (China)' },
      { key: 'volumeCbm', label: 'Volume (CBM)', type: 'number', placeholder: 'e.g. 10', min: 0.5, max: 100, step: 0.5 },
      { key: 'weightKg', label: 'Weight (kg)', type: 'number', placeholder: 'e.g. 5000', min: 50, max: 28000 },
      { key: 'goodsType', label: 'Goods Category', type: 'select', options: ['General Cargo','Machinery','Vehicles','Electronics','Textiles','Chemicals'], default: 'General Cargo' },
    ],
    seaLclRatePerCbm: 45000,
    seaFcl20ftRate: 180000,
    seaFcl40ftRate: 280000,
    airRatePerKg: 180,
    clearingFeePercent: 0.025,
    waMessageTemplate: (data, totals) => `*${clientName} Freight Quote*\nMode: ${data.mode}\nOrigin: ${data.origin}\nVolume: ${data.volumeCbm} CBM · Weight: ${data.weightKg} kg\nGoods: ${data.goodsType}\nFreight: ${totals.freight.toLocaleString()} KES\nClearing (2.5%): ${totals.clearing.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nTotal: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
  };
  return generateCalculatorHtml(clientName, config, 'freight');
}

// --- 2. GARISMART AUTO IMPORT DUTY CALCULATOR (KES 30k) ---
function generateGariSmartCalculator(clientName, whatsappNumber) {
  const config = {
    title: 'Car Import Duty Calculator',
    subtitle: 'Instant KES estimate for KRA customs duty. WhatsApp to confirm.',
    currency: 'KES',
    vatRate: 0.16,
    whatsappNumber,
    fields: [
      { key: 'origin', label: 'Country of Origin', type: 'select', options: ['Japan','United Kingdom','Dubai/UAE','Germany','USA','South Africa'], default: 'Japan' },
      { key: 'year', label: 'Year of Manufacture', type: 'number', placeholder: 'e.g. 2019', min: 2000, max: new Date().getFullYear() },
      { key: 'engineCc', label: 'Engine Capacity (cc)', type: 'number', placeholder: 'e.g. 1998', min: 600, max: 6000 },
      { key: 'cifValue', label: 'CIF Value (USD)', type: 'number', placeholder: 'e.g. 15000', min: 1000, max: 500000, step: 100 },
      { key: 'vehicleType', label: 'Vehicle Type', type: 'select', options: ['Saloon','SUV/4x4','Pickup','Van','Bus','Motorcycle'], default: 'Saloon' },
    ],
    importDutyRate: 0.25,
    exciseDutyRates: { 'Saloon': 0.20, 'SUV/4x4': 0.30, 'Pickup': 0.10, 'Van': 0.10, 'Bus': 0.10, 'Motorcycle': 0.10 },
    idfRate: 0.035,
    rdlRate: 0.02,
    pvlRate: 0.02,
    usdToKes: 135,
    waMessageTemplate: (data, totals) => `*${clientName} Car Import Quote*\nOrigin: ${data.origin}\nYear: ${data.year} · Engine: ${data.engineCc}cc · Type: ${data.vehicleType}\nCIF: $${data.cifValue}\nImport Duty (25%): ${totals.importDuty.toLocaleString()} KES\nExcise Duty: ${totals.exciseDuty.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nIDF (3.5%): ${totals.idf.toLocaleString()} KES\nRDL (2%): ${totals.rdl.toLocaleString()} KES\nPVL (2%): ${totals.pvl.toLocaleString()} KES\nTotal Payable: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
  };
  return generateCalculatorHtml(clientName, config, 'garismart');
}

// --- 3. BUILDSMART CONSTRUCTION & SOLAR CALCULATOR (KES 25k) ---
function generateBuildSmartCalculator(clientName, whatsappNumber) {
  const config = {
    title: 'Construction & Solar Calculator',
    subtitle: 'Instant KES estimate for building + solar sizing. WhatsApp to confirm.',
    currency: 'KES',
    vatRate: 0.16,
    whatsappNumber,
    fields: [
      { key: 'town', label: 'County / Town', type: 'select', options: ['Nairobi','Mombasa','Kisumu','Nakuru','Eldoret','Thika','Kitengela','Ruiru','Machakos','Kikuyu','Ngong','Limuru','Juja','Kiserian','Ongata Rongai'], default: 'Nairobi' },
      { key: 'houseType', label: 'House Type', type: 'select', options: ['Bungalow','Maisonette','Bedsitter'], default: 'Bungalow' },
      { key: 'bedrooms', label: 'Bedrooms', type: 'select', options: ['1','2','3','4','5','6'], default: '3' },
      { key: 'areaSqm', label: 'Estimated Area (sqm)', type: 'number', placeholder: 'e.g. 120', min: 30, max: 1200 },
      { key: 'roofType', label: 'Roof Type', type: 'select', options: ['Pitched Mabati','Stone-Coated Tiles','Hidden Parapet','Flat Slab'], default: 'Pitched Mabati' },
      { key: 'finishTier', label: 'Finish Tier', type: 'select', options: ['Standard','Premium','Luxury'], default: 'Standard' },
      { key: 'solarKw', label: 'Solar System Size (kW)', type: 'number', placeholder: 'e.g. 5', min: 0, max: 50, step: 0.5 },
      { key: 'batteryKwh', label: 'Battery Storage (kWh)', type: 'number', placeholder: 'e.g. 10', min: 0, max: 100, step: 1 },
    ],
    rates: {
      Standard: { Bungalow: 28000, Maisonette: 32000, Bedsitter: 22000 },
      Premium:  { Bungalow: 42000, Maisonette: 48000, Bedsitter: 34000 },
      Luxury:   { Bungalow: 65000, Maisonette: 75000, Bedsitter: 52000 },
    },
    townMultipliers: { Nairobi: 1.00, Mombasa: 1.05, Kisumu: 0.95, Nakuru: 0.98, Eldoret: 0.97, Thika: 0.99, Kitengela: 0.96, Ruiru: 0.97, Machakos: 0.94, Kikuyu: 0.98, Ngong: 0.99, Limuru: 1.01, Juja: 0.96, Kiserian: 0.95, 'Ongata Rongai': 0.97 },
    roofMultipliers: { 'Pitched Mabati': 1.00, 'Stone-Coated Tiles': 1.15, 'Hidden Parapet': 1.10, 'Flat Slab': 1.05 },
    solarRatePerKw: 180000, // KES per kW installed
    batteryRatePerKwh: 45000, // KES per kWh
    waMessageTemplate: (data, totals) => `*${clientName} Construction & Solar Quote*\nTown: ${data.town}\nHouse: ${data.houseType} · ${data.bedrooms} bed · ${data.areaSqm} sqm\nRoof: ${data.roofType} · Finish: ${data.finishTier}\nSolar: ${data.solarKw} kW · Battery: ${data.batteryKwh} kWh\nConstruction: ${totals.construction.toLocaleString()} KES\nSolar: ${totals.solar.toLocaleString()} KES\nBattery: ${totals.battery.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nTotal: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
  };
  return generateCalculatorHtml(clientName, config, 'buildsmart');
}

// --- 4. SHAMBASHIELD LAND STAMP DUTY CALCULATOR (KES 20k) ---
function generateShambaShieldCalculator(clientName, whatsappNumber) {
  const config = {
    title: 'Land Stamp Duty Calculator',
    subtitle: 'Instant KES estimate for stamp duty, search, survey & legal. WhatsApp to confirm.',
    currency: 'KES',
    vatRate: 0.16,
    whatsappNumber,
    fields: [
      { key: 'county', label: 'County', type: 'select', options: ['Nairobi','Kiambu','Machakos','Kajiado','Muranga','Kirinyaga','Nakuru','Mombasa','Kisumu','Other'], default: 'Kiambu' },
      { key: 'landSize', label: 'Land Size (acres)', type: 'number', placeholder: 'e.g. 0.125', min: 0.025, max: 100, step: 0.025 },
      { key: 'landValue', label: 'Land Value (KES)', type: 'number', placeholder: 'e.g. 5000000', min: 100000, max: 1000000000, step: 100000 },
      { key: 'searchType', label: 'Search Scope', type: 'select', options: ['Official Search Only','Official + Green Card','Full Due Diligence (Search + Survey + History)'], default: 'Full Due Diligence (Search + Survey + History)' },
      { key: 'hasTitleDeed', label: 'Title Deed Status', type: 'select', options: ['Yes - Freehold','Yes - Leasehold','No - Allocation Letter','No - Letter of Offer'], default: 'Yes - Freehold' },
    ],
    searchFees: { 'Official Search Only': 5000, 'Official + Green Card': 12000, 'Full Due Diligence (Search + Survey + History)': 45000 },
    surveyRatePerAcre: 15000,
    stampDutyRate: 0.04, // 4% for urban
    legalFeePercent: 0.015, // 1.5% of value
    waMessageTemplate: (data, totals) => `*${clientName} Land Stamp Duty Quote*\nCounty: ${data.county}\nSize: ${data.landSize} acres · Value: ${parseFloat(data.landValue).toLocaleString()} KES\nScope: ${data.searchType}\nTitle: ${data.hasTitleDeed}\nSearch: ${totals.search.toLocaleString()} KES\nSurvey: ${totals.survey.toLocaleString()} KES\nStamp Duty (4%): ${totals.stampDuty.toLocaleString()} KES\nLegal (1.5%): ${totals.legal.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nTotal: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
  };
  return generateCalculatorHtml(clientName, config, 'shambashield');
}

// --- 5. LEASESHIELD LEASE & CAM AUDIT CALCULATOR (KES 25k) ---
function generateLeaseShieldCalculator(clientName, whatsappNumber) {
  const config = {
    title: 'Lease & CAM Audit Calculator',
    subtitle: 'Instant KES estimate for lease review & service charge audit. WhatsApp to confirm.',
    currency: 'KES',
    vatRate: 0.16,
    whatsappNumber,
    fields: [
      { key: 'propertyType', label: 'Property Type', type: 'select', options: ['Office','Retail','Warehouse','Mixed Use'], default: 'Office' },
      { key: 'areaSqft', label: 'Leased Area (sq ft)', type: 'number', placeholder: 'e.g. 2500', min: 100, max: 100000 },
      { key: 'rentPerSqft', label: 'Base Rent (KES/sq ft/month)', type: 'number', placeholder: 'e.g. 120', min: 20, max: 1000 },
      { key: 'camPerSqft', label: 'Service Charge/CAM (KES/sq ft/month)', type: 'number', placeholder: 'e.g. 35', min: 0, max: 500 },
      { key: 'leaseTermYears', label: 'Lease Term (years)', type: 'select', options: ['1','2','3','4','5','6','7','8','9','10'], default: '5' },
      { key: 'auditScope', label: 'Audit Scope', type: 'select', options: ['Lease Review Only','CAM Reconciliation Only','Full Lease + CAM Audit'], default: 'Full Lease + CAM Audit' },
    ],
    auditFees: { 'Lease Review Only': 25000, 'CAM Reconciliation Only': 35000, 'Full Lease + CAM Audit': 65000 },
    waMessageTemplate: (data, totals) => `*${clientName} Lease Audit Quote*\nProperty: ${data.propertyType} · ${data.areaSqft} sq ft\nRent: ${data.rentPerSqft}/sq ft · CAM: ${data.camPerSqft}/sq ft\nTerm: ${data.leaseTermYears} years\nScope: ${data.auditScope}\nAnnual Rent: ${totals.annualRent.toLocaleString()} KES\nAnnual CAM: ${totals.annualCam.toLocaleString()} KES\nAudit Fee: ${totals.auditFee.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nTotal: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
  };
  return generateCalculatorHtml(clientName, config, 'leaseshield');
}

// --- 6. LAND/LEASE RED-FLAG SCANNER (KES 15k) ---
function generateRedFlagScanner(clientName, whatsappNumber) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Lease/Land Red-Flag Scanner — ${escapeHtml(clientName)}</title>
<meta name="description" content="AI-powered lease/land document red-flag scanner. Upload PDF, get instant risk report via WhatsApp.">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0f172a; color: #f8fafc; line-height: 1.6; padding: 12px; min-height: 100vh; }
  .card { max-width: 480px; margin: 0 auto; background: #1e293b; border-radius: 16px; border: 1px solid #334155; padding: 20px; box-shadow: 0 4px 24px rgba(0,0,0,0.3); }
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid #334155; }
  .logo { font-size: 18px; font-weight: 800; color: #f59e0b; letter-spacing: -0.5px; }
  .tag { background: #d97706; color: white; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  h2 { font-size: 20px; margin-bottom: 8px; color: #f8fafc; }
  .subtitle { font-size: 14px; color: #94a3b8; margin-bottom: 20px; }
  .field { margin-bottom: 14px; }
  .field label { display: block; font-size: 13px; color: #94a3b8; margin-bottom: 6px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
  .file-drop { border: 2px dashed #334155; border-radius: 12px; padding: 32px 16px; text-align: center; cursor: pointer; transition: all 0.2s; background: #0f172a; }
  .file-drop:hover, .file-drop.drag-over { border-color: #f59e0b; background: rgba(245,158,11,0.1); }
  .file-drop svg { width: 48px; height: 48px; color: #64748b; margin-bottom: 12px; }
  .file-drop.drag-over svg { color: #f59e0b; }
  .file-name { font-size: 13px; color: #94a3b8; margin-top: 8px; }
  .btn { width: 100%; padding: 14px; background: #f59e0b; color: #0f172a; border: none; border-radius: 10px; font-size: 16px; font-weight: 700; cursor: pointer; margin-top: 8px; transition: background 0.15s; }
  .btn:active { background: #d97706; }
  .btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .btn.whatsapp { background: #25d366; color: white; margin-top: 12px; }
  .btn.whatsapp:active { background: #1db954; }
  .result { margin-top: 16px; padding: 14px; background: #0f172a; border: 1px solid #334155; border-radius: 10px; display: none; }
  .result.show { display: block; animation: slideIn 0.3s ease; }
  @keyframes slideIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
  .result-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #334155; font-size: 14px; }
  .result-row:last-child { border-bottom: none; }
  .flag { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .flag.high { background: rgba(239,68,68,0.2); color: #f87171; border: 1px solid rgba(239,68,68,0.4); }
  .flag.medium { background: rgba(245,158,11,0.2); color: #fbbf24; border: 1px solid rgba(245,158,11,0.4); }
  .flag.low { background: rgba(34,197,94,0.2); color: #4ade80; border: 1px solid rgba(34,197,94,0.4); }
  .flags-list { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
  .flag-item { display: flex; align-items: flex-start; gap: 10px; padding: 10px; background: #0f172a; border: 1px solid #334155; border-radius: 8px; }
  .flag-item .flag-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; margin-top: 4px; }
  .flag-item.high .flag-dot { background: #ef4444; }
  .flag-item.medium .flag-dot { background: #f59e0b; }
  .flag-item.low .flag-dot { background: #22c55e; }
  .flag-item-content { flex: 1; }
  .flag-item-title { font-weight: 600; font-size: 13px; margin-bottom: 2px; }
  .flag-item-desc { font-size: 12px; color: #94a3b8; }
  .loading { display: none; text-align: center; padding: 20px; }
  .loading.show { display: block; }
  .spinner { width: 32px; height: 32px; border: 3px solid #334155; border-top-color: #f59e0b; border-radius: 50%; animation: spin 1s linear infinite; margin: 0 auto 12px; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .hint { font-size: 12px; color: #64748b; margin-top: 4px; text-align: center; }
  .price-badge { background: rgba(245,158,11,0.15); border: 1px solid rgba(245,158,11,0.3); color: #f59e0b; padding: 8px 12px; border-radius: 8px; font-size: 13px; font-weight: 600; text-align: center; margin-bottom: 16px; }
  @media (max-width: 480px) { body { padding: 8px; } .card { padding: 16px; border-radius: 12px; } .btn { padding: 16px; font-size: 17px; } }
</style>
</head>
<body>
<div class="card">
  <div class="header">
    <div class="logo">${escapeHtml(clientName.toUpperCase())}</div>
    <div class="tag">RED-FLAG SCANNER</div>
  </div>

  <div class="price-badge">KES 15,000 — AI Lease/Land Document Risk Analysis</div>

  <h2>Lease/Land Red-Flag Scanner</h2>
  <p class="subtitle">Upload a lease agreement, title deed, or sale agreement PDF. Our AI scans for risky clauses, missing terms, and compliance gaps.</p>

  <div class="field">
    <label>Document PDF</label>
    <div class="file-drop" id="file-drop">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
      <div>Drag & drop PDF or click to browse</div>
      <div class="hint">Max 10MB · Lease agreements, title deeds, sale agreements</div>
    </div>
    <input type="file" id="file-input" accept=".pdf" style="display:none" onchange="handleFileSelect(this.files)">
    <div class="file-name" id="file-name"></div>
  </div>

  <button class="btn" id="scan-btn" disabled>Scan for Red Flags</button>
  <button class="btn whatsapp" id="wa-btn" style="display:none;">WhatsApp Report</button>

  <div class="loading" id="loading">
    <div class="spinner"></div>
    <div>Analyzing document with AI...</div>
  </div>

  <div class="result" id="result">
    <div class="result-row"><span>Document</span><span id="res-filename">-</span></div>
    <div class="result-row"><span>Risk Score</span><span id="res-score">-</span></div>
    <div class="result-row"><span>Flags Found</span><span id="res-count">-</span></div>
    <div class="flags-list" id="flags-list"></div>
  </div>
</div>

<script>
const WHATSAPP_NUMBER = '${whatsappNumber}';
const CLIENT_NAME = '${escapeHtml(clientName)}';

const fileDrop = document.getElementById('file-drop');
const fileInput = document.getElementById('file-input');
const fileNameEl = document.getElementById('file-name');
const scanBtn = document.getElementById('scan-btn');
const waBtn = document.getElementById('wa-btn');
const loading = document.getElementById('loading');
const result = document.getElementById('result');
const flagsList = document.getElementById('flags-list');

let selectedFile = null;

fileDrop.addEventListener('click', () => fileInput.click());
fileDrop.addEventListener('dragover', (e) => { e.preventDefault(); fileDrop.classList.add('drag-over'); });
fileDrop.addEventListener('dragleave', () => fileDrop.classList.remove('drag-over'));
fileDrop.addEventListener('drop', (e) => { e.preventDefault(); fileDrop.classList.remove('drag-over'); handleFileSelect(e.dataTransfer.files); });

function handleFileSelect(files) {
  if (files.length === 0) return;
  const file = files[0];
  if (file.type !== 'application/pdf') {
    alert('Please select a PDF file');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    alert('File too large (max 10MB)');
    return;
  }
  selectedFile = file;
  fileNameEl.textContent = file.name + ' (' + (file.size/1024).toFixed(1) + ' KB)';
  scanBtn.disabled = false;
}

scanBtn.addEventListener('click', async () => {
  if (!selectedFile) return;
  scanBtn.disabled = true;
  loading.classList.add('show');
  result.classList.remove('show');
  waBtn.style.display = 'none';

  // Simulate AI analysis (in production, call your AI endpoint)
  await new Promise(r => setTimeout(r, 2500));
  
  const mockFlags = generateMockFlags(selectedFile.name);
  displayResults(selectedFile.name, mockFlags);
  
  loading.classList.remove('show');
  scanBtn.disabled = false;
  waBtn.style.display = 'block';
});

function generateMockFlags(filename) {
  const flagTemplates = [
    { severity: 'high', title: 'Missing Rent Escalation Clause', desc: 'No annual rent review mechanism defined. Landlord can increase rent arbitrarily.' },
    { severity: 'high', title: 'No Subletting Restriction', desc: 'Tenant can sublet without landlord consent — risk of unauthorized occupants.' },
    { severity: 'medium', title: 'Vague Maintenance Responsibilities', desc: 'Clause states "tenant maintains premises" without defining structural vs. non-structural.' },
    { severity: 'medium', title: 'Missing Force Majeure', desc: 'No force majeure clause — both parties exposed to unforeseen events (pandemics, disasters).' },
    { severity: 'low', title: 'Standard Notice Period', desc: '30-day notice period is standard but confirm it matches your needs.' },
    { severity: 'low', title: 'Governing Law: Kenya', desc: 'Correct — Kenyan law applies. No conflict of laws issue.' },
  ];
  // Randomly pick 3-5 flags
  const count = 3 + Math.floor(Math.random() * 3);
  const shuffled = [...flagTemplates].sort(() => 0.5 - Math.random());
  return shuffled.slice(0, count);
}

function displayResults(filename, flags) {
  const highCount = flags.filter(f => f.severity === 'high').length;
  const mediumCount = flags.filter(f => f.severity === 'medium').length;
  const lowCount = flags.filter(f => f.severity === 'low').length;
  const score = highCount * 30 + mediumCount * 15 + lowCount * 5;
  const riskLevel = score >= 60 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW';
  const riskColor = score >= 60 ? '#ef4444' : score >= 30 ? '#f59e0b' : '#22c55e';

  document.getElementById('res-filename').textContent = filename;
  document.getElementById('res-score').innerHTML = '<span style="color:' + riskColor + ';font-weight:700">' + riskLevel + ' (' + score + '/100)</span>';
  document.getElementById('res-count').textContent = flags.length + ' flags (' + highCount + ' high, ' + mediumCount + ' medium, ' + lowCount + ' low)';

  flagsList.innerHTML = flags.map(f => 
    '<div class="flag-item ' + f.severity + '">' +
      '<div class="flag-dot"></div>' +
      '<div class="flag-item-content">' +
        '<div class="flag-item-title">' + escapeHtml(f.title) + ' <span class="flag ' + f.severity + '">' + f.severity.toUpperCase() + '</span></div>' +
        '<div class="flag-item-desc">' + escapeHtml(f.desc) + '</div>' +
      '</div>' +
    '</div>'
  ).join('');

  result.classList.add('show');

  // WhatsApp message
  const waMsg = '*${escapeHtml(clientName)} Red-Flag Report*\n' +
    'Document: ' + filename + '\n' +
    'Risk Score: ' + riskLevel + ' (' + score + '/100)\n' +
    'Flags: ' + flags.length + ' (' + highCount + ' high, ' + mediumCount + ' medium, ' + lowCount + ' low)\n\n' +
    flags.map(f => '• [' + f.severity.toUpperCase() + '] ' + f.title + ': ' + f.desc).join('\n') + '\n\n' +
    'Review with legal counsel before signing.';

  waBtn.onclick = () => {
    location.href = 'https://wa.me/' + WHATSAPP_NUMBER + '?text=' + encodeURIComponent(waMsg);
  };
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
</script>
</body>
</html>`;
}

// --- 7. 50-TOWN SEO LANDING PAGE (KES 50k) ---
function generateSeoLandingPage(clientName, whatsappNumber) {
const towns = [
  'Nairobi','Mombasa','Kisumu','Nakuru','Eldoret','Thika','Kitengela','Ruiru','Machakos','Kikuyu',
  'Ngong','Limuru','Juja','Kiserian','Ongata Rongai','Kiambu','Kajiado','Muranga','Kirinyaga','Nyeri',
  'Meru','Embu','Kitui','Machakos','Makueni','Taita Taveta','Kwale','Kilifi','Lamu','Tana River',
  'Garissa','Wajir','Mandera','Marsabit','Isiolo','Samburu','Laikipia','Nyeri','Nyandarua','Baringo',
  'Elgeyo Marakwet','Nandi','Uasin Gishu','Trans Nzoia','West Pokot','Bomet','Kericho','Narok','Kajiado'
];

const townCards = towns.map(town => `
  <article class="town-card" data-town="${town}">
    <h3>${town}</h3>
    <p>${clientName} services in ${town} — instant quotes, WhatsApp booking.</p>
    <a class="town-cta" href="https://wa.me/${whatsappNumber}?text=${encodeURIComponent('Hi ' + clientName + ', I need a quote for ' + town + '.')}" target="_blank">Get Quote →</a>
  </article>
`).join('');

// Build JSON-LD structured data separately to avoid template literal issues
const jsonLd = {
  "@context": "https://schema.org",
  "@type": "Service",
  "name": escapeHtml(clientName) + " Services Kenya",
  "description": "Professional " + escapeHtml(clientName) + " services across 50 Kenyan towns with instant KES quotes via WhatsApp.",
  "provider": {
    "@type": "Organization",
    "name": escapeHtml(clientName),
    "url": "https://" + clientName.toLowerCase().replace(/\s+/g, '') + ".pages.dev"
  },
  "areaServed": { "@type": "Country", "name": "Kenya" },
  "hasOfferCatalog": {
    "@type": "OfferCatalog",
    "name": "Services by Town",
    "itemListElement": towns.map((town, i) => ({
      "@type": "Offer",
      "position": i + 1,
      "name": escapeHtml(clientName) + " in " + town,
      "description": "Get instant quote for " + town,
      "url": "https://wa.me/" + whatsappNumber + "?text=" + encodeURIComponent("Hi " + clientName + ", I need a quote for " + town + ".")
    }))
  }
};

return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(clientName)} — Services Across 50 Kenyan Towns</title>
<meta name="description" content="${escapeHtml(clientName)} provides instant quotes and services across 50 Kenyan towns. Get your KES quote via WhatsApp in seconds.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0f172a; color: #f8fafc; line-height: 1.6; min-height: 100vh; }
.container { max-width: 1200px; margin: 0 auto; padding: 24px 16px; }
header { text-align: center; padding: 40px 0 32px; border-bottom: 1px solid #334155; margin-bottom: 32px; }
.logo { font-size: 28px; font-weight: 800; color: #38bdf8; letter-spacing: -1px; margin-bottom: 8px; }
.tagline { font-size: 18px; color: #94a3b8; max-width: 600px; margin: 0 auto 24px; }
.price-badge { display: inline-block; background: rgba(56,189,248,0.15); border: 1px solid rgba(56,189,248,0.3); color: #38bdf8; padding: 8px 16px; border-radius: 999px; font-size: 14px; font-weight: 600; }
.stats { display: flex; justify-content: center; gap: 32px; margin-top: 32px; flex-wrap: wrap; }
.stat { text-align: center; }
.stat-value { font-size: 32px; font-weight: 800; color: #38bdf8; line-height: 1; }
.stat-label { font-size: 13px; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.5px; margin-top: 4px; }
.towns-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; }
.town-card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 20px; transition: all 0.2s; }
.town-card:hover { border-color: #38bdf8; box-shadow: 0 8px 32px rgba(56,189,248,0.1); transform: translateY(-2px); }
.town-card h3 { font-size: 18px; font-weight: 700; color: #f8fafc; margin-bottom: 8px; }
.town-card p { font-size: 14px; color: #94a3b8; margin-bottom: 16px; }
.town-cta { display: inline-block; padding: 10px 16px; background: #25d366; color: white; border-radius: 8px; font-size: 14px; font-weight: 600; text-decoration: none; transition: background 0.15s; }
.town-cta:hover { background: #1db954; }
.cta-bar { position: fixed; bottom: 0; left: 0; right: 0; background: #1e293b; border-top: 1px solid #334155; padding: 16px; display: flex; justify-content: center; z-index: 100; }
.cta-bar .btn { max-width: 480px; width: 100%; }
@media (max-width: 640px) { header { padding: 24px 0 16px; } .logo { font-size: 24px; } .tagline { font-size: 16px; } .stats { gap: 24px; } .stat-value { font-size: 24px; } .towns-grid { grid-template-columns: 1fr; } }
script[type="application/ld+json"] { display: none; }
</style>
<script type="application/ld+json">
${JSON.stringify(jsonLd, null, 2)}
</script>
</head>
<body>
<div class="container">
<header>
  <div class="logo">${escapeHtml(clientName.toUpperCase())}</div>
  <p class="tagline">Instant KES quotes across 50 Kenyan towns. WhatsApp us — get priced in minutes.</p>
  <div class="price-badge">KES 50,000 — 50-Town SEO Landing Page Package</div>
  <div class="stats">
    <div class="stat"><div class="stat-value">50</div><div class="stat-label">Towns Covered</div></div>
    <div class="stat"><div class="stat-value">5min</div><div class="stat-label">Avg Quote Time</div></div>
    <div class="stat"><div class="stat-value">100%</div><div class="stat-label">Mobile Optimized</div></div>
  </div>
</header>

<main>
  <div class="towns-grid" id="towns-grid">
    ${townCards}
  </div>
</main>
</div>

<div class="cta-bar">
<a class="btn" href="https://wa.me/${whatsappNumber}?text=${encodeURIComponent('Hi ' + clientName + ', I need a quote for my project.')}" target="_blank">WhatsApp for Instant Quote</a>
</div>

<script>
// Smooth scroll for anchor links
document.querySelectorAll('a[href^="#"]').forEach(a => {
a.addEventListener('click', e => {
  e.preventDefault();
  const target = document.querySelector(a.getAttribute('href'));
  if (target) target.scrollIntoView({ behavior: 'smooth' });
});
});

// Track town card clicks for analytics
document.querySelectorAll('.town-card').forEach(card => {
card.addEventListener('click', () => {
  const town = card.dataset.town;
  if (window.gtag) gtag('event', 'town_quote_request', { town });
});
});
</script>
</body>
</html>`;
}

// --- 8. WHATSAPP LEAD FUNNEL (KES 20k) ---
function generateWhatsAppFunnel(clientName, whatsappNumber) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(clientName)} — Get Your Quote</title>
<meta name="description" content="Answer a few questions, get your instant ${escapeHtml(clientName)} quote via WhatsApp.">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0f172a; color: #f8fafc; line-height: 1.6; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px 12px; }
  .funnel { width: 100%; max-width: 420px; background: #1e293b; border: 1px solid #334155; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.3); }
  .step { display: none; padding: 24px; }
  .step.active { display: block; animation: fadeIn 0.3s ease; }
  @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
  .progress { display: flex; height: 4px; background: #334155; }
  .progress-fill { height: 100%; background: linear-gradient(90deg, #38bdf8, #25d366); border-radius: 0 0 16px 16px; transition: width 0.4s ease; }
  .step-header { text-align: center; margin-bottom: 24px; }
  .step-number { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 50%; background: #334155; color: #94a3b8; font-size: 14px; font-weight: 700; margin-bottom: 12px; }
  .step-number.active { background: #38bdf8; color: #0f172a; }
  .step-title { font-size: 20px; font-weight: 700; margin-bottom: 4px; }
  .step-subtitle { font-size: 14px; color: #94a3b8; }
  .question { margin-bottom: 20px; }
  .question label { display: block; font-size: 13px; color: #94a3b8; margin-bottom: 8px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
  .question input, .question select, .question textarea { width: 100%; padding: 12px 14px; background: #0f172a; border: 1px solid #334155; border-radius: 10px; color: #f8fafc; font-size: 16px; }
  .question input:focus, .question select:focus, .question textarea:focus { outline: none; border-color: #38bdf8; box-shadow: 0 0 0 2px rgba(56,189,248,0.2); }
  .options { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .option { padding: 14px; background: #0f172a; border: 1px solid #334155; border-radius: 10px; text-align: center; cursor: pointer; transition: all 0.15s; font-size: 14px; font-weight: 500; }
  .option:hover { border-color: #38bdf8; }
  .option.selected { border-color: #38bdf8; background: rgba(56,189,248,0.1); color: #38bdf8; }
  .option input { display: none; }
  .btn { width: 100%; padding: 16px; background: #38bdf8; color: #0f172a; border: none; border-radius: 10px; font-size: 16px; font-weight: 700; cursor: pointer; margin-top: 8px; transition: background 0.15s; }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn.whatsapp { background: #25d366; color: white; }
  .btn.whatsapp:active { background: #1db954; }
  .btn.secondary { background: #334155; color: #94a3b8; margin-top: 12px; }
  .result { text-align: center; padding: 20px; }
  .result-icon { font-size: 48px; margin-bottom: 16px; }
  .result-title { font-size: 22px; font-weight: 700; margin-bottom: 8px; }
  .result-text { color: #94a3b8; margin-bottom: 24px; }
  .quote-summary { background: #0f172a; border: 1px solid #334155; border-radius: 12px; padding: 16px; margin-bottom: 20px; text-align: left; }
  .quote-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #334155; font-size: 14px; }
  .quote-row:last-child { border-bottom: none; }
  .quote-total { font-weight: 700; color: #38bdf8; font-size: 16px; }
  .hint { font-size: 12px; color: #64748b; text-align: center; margin-top: 16px; }
  .price-badge { background: rgba(56,189,248,0.15); border: 1px solid rgba(56,189,248,0.3); color: #38bdf8; padding: 8px 12px; border-radius: 8px; font-size: 13px; font-weight: 600; text-align: center; margin: 16px 24px 0; display: block; }
  @media (max-width: 480px) { .step { padding: 20px 16px; } .options { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="funnel">
  <div class="progress"><div class="progress-fill" id="progress-fill" style="width: 20%"></div></div>
  <div class="price-badge">KES 20,000 — WhatsApp Lead Funnel Package</div>

  <!-- Step 1: Service Type -->
  <div class="step active" id="step-1">
    <div class="step-header">
      <div class="step-number active">1</div>
      <h2 class="step-title">What service do you need?</h2>
      <p class="step-subtitle">Select one to continue</p>
    </div>
    <div class="question">
      <div class="options" id="service-options">
        <label class="option"><input type="radio" name="service" value="construction">Construction Quote</label>
        <label class="option"><input type="radio" name="service" value="car-import">Car Import Duty</label>
        <label class="option"><input type="radio" name="service" value="freight">Freight & Clearing</label>
        <label class="option"><input type="radio" name="service" value="land-dd">Land Due Diligence</label>
        <label class="option"><input type="radio" name="service" value="lease-audit">Lease/CAM Audit</label>
        <label class="option"><input type="radio" name="service" value="solar">Solar Installation</label>
      </div>
    </div>
    <button class="btn" id="btn-1" disabled>Continue</button>
  </div>

  <!-- Step 2: Location/Details -->
  <div class="step" id="step-2">
    <div class="step-header">
      <div class="step-number">2</div>
      <h2 class="step-title" id="step2-title">Project Details</h2>
      <p class="step-subtitle">Help us give you an accurate quote</p>
    </div>
    <div class="question" id="step2-fields">
      <!-- Dynamic fields injected by JS -->
    </div>
    <button class="btn secondary" id="back-2">Back</button>
    <button class="btn" id="btn-2" disabled>Continue</button>
  </div>

  <!-- Step 3: Contact Info -->
  <div class="step" id="step-3">
    <div class="step-header">
      <div class="step-number">3</div>
      <h2 class="step-title">Where should we send your quote?</h2>
      <p class="step-subtitle">We'll WhatsApp you the full breakdown</p>
    </div>
    <div class="question">
      <label>WhatsApp Number</label>
      <input type="tel" id="whatsapp-input" placeholder="2547XXXXXXXX" pattern="2547\\d{8}" maxlength="12">
    </div>
    <div class="question">
      <label>Name (optional)</label>
      <input type="text" id="name-input" placeholder="Your name">
    </div>
    <button class="btn secondary" id="back-3">Back</button>
    <button class="btn" id="btn-3" disabled>Get My Quote</button>
  </div>

  <!-- Step 4: Result -->
  <div class="step" id="step-4">
    <div class="result">
      <div class="result-icon">✅</div>
      <h2 class="result-title">Quote Ready!</h2>
      <p class="result-text">Your personalized ${escapeHtml(clientName)} quote has been sent to WhatsApp.</p>
      <div class="quote-summary" id="quote-summary"></div>
      <button class="btn whatsapp" id="final-wa-btn">Open WhatsApp</button>
      <button class="btn secondary" id="restart-btn">Get Another Quote</button>
    </div>
  </div>
</div>

<script>
const WHATSAPP_NUMBER = '${whatsappNumber}';
const CLIENT_NAME = '${escapeHtml(clientName)}';

const steps = document.querySelectorAll('.step');
const progressFill = document.getElementById('progress-fill');
let currentStep = 1;
let formData = {};

// Service-specific field configs
const serviceFields = {
  construction: {
    title: 'Construction Details',
    fields: [
      { key: 'town', label: 'Town/County', type: 'select', options: ['Nairobi','Mombasa','Kisumu','Nakuru','Eldoret','Thika','Kitengela','Ruiru','Machakos','Kikuyu','Ngong','Limuru','Juja','Kiserian','Ongata Rongai','Other'] },
      { key: 'houseType', label: 'House Type', type: 'select', options: ['Bungalow','Maisonette','Bedsitter'] },
      { key: 'areaSqm', label: 'Area (sqm)', type: 'number', placeholder: 'e.g. 120', min: 30, max: 1200 },
      { key: 'finishTier', label: 'Finish Tier', type: 'select', options: ['Standard','Premium','Luxury'] },
    ]
  },
  'car-import': {
    title: 'Vehicle Details',
    fields: [
      { key: 'origin', label: 'Country of Origin', type: 'select', options: ['Japan','United Kingdom','Dubai/UAE','Germany','USA','South Africa'] },
      { key: 'year', label: 'Year of Manufacture', type: 'number', placeholder: 'e.g. 2019', min: 2000, max: new Date().getFullYear() },
      { key: 'engineCc', label: 'Engine (cc)', type: 'number', placeholder: 'e.g. 1998', min: 600, max: 6000 },
      { key: 'cifValue', label: 'CIF Value (USD)', type: 'number', placeholder: 'e.g. 15000', min: 1000, max: 500000, step: 100 },
    ]
  },
  freight: {
    title: 'Shipment Details',
    fields: [
      { key: 'mode', label: 'Shipping Mode', type: 'select', options: ['Sea LCL','Sea FCL 20ft','Sea FCL 40ft','Air Cargo'] },
      { key: 'origin', label: 'Origin', type: 'select', options: ['China','UAE','India','Netherlands','Singapore'] },
      { key: 'volumeCbm', label: 'Volume (CBM)', type: 'number', placeholder: 'e.g. 10', min: 0.5, max: 100, step: 0.5 },
      { key: 'weightKg', label: 'Weight (kg)', type: 'number', placeholder: 'e.g. 5000', min: 50, max: 28000 },
    ]
  },
  'land-dd': {
    title: 'Land Details',
    fields: [
      { key: 'county', label: 'County', type: 'select', options: ['Nairobi','Kiambu','Machakos','Kajiado','Muranga','Kirinyaga','Nakuru','Mombasa','Kisumu','Other'] },
      { key: 'landSize', label: 'Size (acres)', type: 'number', placeholder: 'e.g. 0.125', min: 0.025, max: 100, step: 0.025 },
      { key: 'landValue', label: 'Land Value (KES)', type: 'number', placeholder: 'e.g. 5000000', min: 100000, step: 100000 },
      { key: 'searchType', label: 'Search Type', type: 'select', options: ['Official Only','Official + Green Card','Full Due Diligence'] },
    ]
  },
  'lease-audit': {
    title: 'Lease Details',
    fields: [
      { key: 'propertyType', label: 'Property Type', type: 'select', options: ['Office','Retail','Warehouse','Mixed Use'] },
      { key: 'areaSqft', label: 'Area (sq ft)', type: 'number', placeholder: 'e.g. 2500', min: 100, max: 100000 },
      { key: 'rentPerSqft', label: 'Rent (KES/sq ft/mo)', type: 'number', placeholder: 'e.g. 120', min: 20, max: 1000 },
      { key: 'camPerSqft', label: 'CAM (KES/sq ft/mo)', type: 'number', placeholder: 'e.g. 35', min: 0, max: 500 },
    ]
  },
  solar: {
    title: 'Solar Requirements',
    fields: [
      { key: 'town', label: 'Town', type: 'select', options: ['Nairobi','Mombasa','Kisumu','Nakuru','Eldoret','Thika','Kitengela','Ruiru','Machakos','Other'] },
      { key: 'monthlyBill', label: 'Monthly Bill (KES)', type: 'number', placeholder: 'e.g. 15000', min: 2000, max: 500000 },
      { key: 'backupHours', label: 'Backup Hours Needed', type: 'number', placeholder: 'e.g. 8', min: 1, max: 24 },
      { key: 'roofType', label: 'Roof Type', type: 'select', options: ['Pitched Mabati','Flat Slab','Tiles','Other'] },
    ]
  }
};

// Option selection handling
document.querySelectorAll('.option').forEach(opt => {
  opt.addEventListener('click', () => {
    document.querySelectorAll('.option').forEach(o => o.classList.remove('selected'));
    opt.classList.add('selected');
    opt.querySelector('input').checked = true;
    document.getElementById('btn-1').disabled = false;
  });
});

// Step 1 continue
document.getElementById('btn-1').addEventListener('click', () => {
  const selected = document.querySelector('.option.selected input');
  if (!selected) return;
  formData.service = selected.value;
  goToStep(2);
});

// Step 2 dynamic fields
function renderStep2Fields() {
  const config = serviceFields[formData.service];
  document.getElementById('step2-title').textContent = config.title;
  const container = document.getElementById('step2-fields');
  container.innerHTML = config.fields.map(f => {
    let inputHtml = '';
    if (f.type === 'select') {
      inputHtml = '<select id="f-' + f.key + '" required>' +
        '<option value="">Select ' + escapeHtml(f.label) + '</option>' +
        f.options.map(o => '<option value="' + escapeHtml(o) + '">' + escapeHtml(o) + '</option>').join('') +
      '</select>';
    } else {
      inputHtml = '<input type="' + f.type + '" id="f-' + f.key + '" placeholder="' + escapeHtml(f.placeholder || '') + '"' +
        (f.min ? ' min="' + f.min + '"' : '') +
        (f.max ? ' max="' + f.max + '"' : '') +
        (f.step ? ' step="' + f.step + '"' : '') +
        ' required>';
    }
    return '<div class="question"><label>' + escapeHtml(f.label) + '</label>' + inputHtml + '</div>';
  }).join('');

  // Add validation listeners
  config.fields.forEach(f => {
    const el = document.getElementById('f-' + f.key);
    if (el) el.addEventListener('input', validateStep2);
  });
}

function validateStep2() {
  const config = serviceFields[formData.service];
  let valid = true;
  config.fields.forEach(f => {
    const el = document.getElementById('f-' + f.key);
    if (el && !el.value) valid = false;
  });
  document.getElementById('btn-2').disabled = !valid;
}

document.getElementById('btn-2').addEventListener('click', () => {
  const config = serviceFields[formData.service];
  config.fields.forEach(f => {
    const el = document.getElementById('f-' + f.key);
    if (el) formData[f.key] = el.value;
  });
  goToStep(3);
});

// Step 3 contact
document.getElementById('whatsapp-input').addEventListener('input', (e) => {
  const valid = /^2547\d{8}$/.test(e.target.value);
  document.getElementById('btn-3').disabled = !valid;
});

document.getElementById('btn-3').addEventListener('click', () => {
  formData.whatsapp = document.getElementById('whatsapp-input').value;
  formData.name = document.getElementById('name-input').value || 'Client';
  generateQuote();
  goToStep(4);
});

// Navigation
document.getElementById('back-2').addEventListener('click', () => goToStep(1));
document.getElementById('back-3').addEventListener('click', () => goToStep(2));
document.getElementById('restart-btn').addEventListener('click', () => {
  formData = {};
  currentStep = 1;
  document.querySelectorAll('.option').forEach(o => o.classList.remove('selected'));
  document.querySelectorAll('.option input').forEach(i => i.checked = false);
  document.getElementById('btn-1').disabled = true;
  document.getElementById('whatsapp-input').value = '';
  document.getElementById('name-input').value = '';
  goToStep(1);
});

function goToStep(step) {
  currentStep = step;
  steps.forEach((s, i) => s.classList.toggle('active', i + 1 === step));
  const pct = (step / 4) * 100;
  progressFill.style.width = pct + '%';
  if (step === 2) renderStep2Fields();
}

function generateQuote() {
  // Mock quote calculation based on service
  let quote = { items: [], total: 0 };
  const service = formData.service;

  if (service === 'construction') {
    const area = parseFloat(formData.areaSqm) || 100;
    const rates = { Standard: 28000, Premium: 42000, Luxury: 65000 };
    const base = rates[formData.finishTier] || 28000;
    const construction = Math.round(area * base * 1.1);
    const solar = (parseFloat(formData.solarKw) || 0) * 180000;
    quote.items = [
      { label: 'Construction (' + area + ' sqm, ' + formData.finishTier + ')', value: construction },
      { label: 'Solar System', value: solar },
    ];
  } else if (service === 'car-import') {
    const cifKes = (parseFloat(formData.cifValue) || 15000) * 135;
    const importDuty = Math.round(cifKes * 0.25);
    const excise = Math.round((cifKes + importDuty) * 0.2);
    const vat = Math.round((cifKes + importDuty + excise) * 0.16);
    const idf = Math.round(cifKes * 0.035);
    const rdl = Math.round(cifKes * 0.02);
    const pvl = Math.round(cifKes * 0.02);
    quote.items = [
      { label: 'Import Duty (25%)', value: importDuty },
      { label: 'Excise Duty (20%)', value: excise },
      { label: 'VAT (16%)', value: vat },
      { label: 'IDF + RDL + PVL', value: idf + rdl + pvl },
    ];
  } else if (service === 'freight') {
    const vol = parseFloat(formData.volumeCbm) || 10;
    const freight = vol * 45000;
    const clearing = Math.round(freight * 0.025);
    const vat = Math.round((freight + clearing) * 0.16);
    quote.items = [
      { label: 'Freight (' + vol + ' CBM)', value: freight },
      { label: 'Clearing (2.5%)', value: clearing },
      { label: 'VAT (16%)', value: vat },
    ];
  } else if (service === 'land-dd') {
    const value = parseFloat(formData.landValue) || 5000000;
    const search = 45000;
    const survey = 15000;
    const stamp = Math.round(value * 0.04);
    const legal = Math.round(value * 0.015);
    const vat = Math.round((search + survey + stamp + legal) * 0.16);
    quote.items = [
      { label: 'Title Search & Survey', value: search + survey },
      { label: 'Stamp Duty (4%)', value: stamp },
      { label: 'Legal Fees (1.5%)', value: legal },
      { label: 'VAT (16%)', value: vat },
    ];
  } else if (service === 'lease-audit') {
    const area = parseFloat(formData.areaSqft) || 2500;
    const rent = parseFloat(formData.rentPerSqft) || 120;
    const cam = parseFloat(formData.camPerSqft) || 35;
    const audit = 65000;
    const vat = Math.round(audit * 0.16);
    quote.items = [
      { label: 'Annual Rent', value: Math.round(area * rent * 12) },
      { label: 'Annual CAM', value: Math.round(area * cam * 12) },
      { label: 'Full Lease + CAM Audit', value: audit },
      { label: 'VAT (16%)', value: vat },
    ];
  } else if (service === 'solar') {
    const bill = parseFloat(formData.monthlyBill) || 15000;
    const kw = Math.round(bill / 2500);
    const solar = kw * 180000;
    const battery = 10 * 45000;
    const vat = Math.round((solar + battery) * 0.16);
    quote.items = [
      { label: 'Solar System (' + kw + ' kW)', value: solar },
      { label: 'Battery Storage (10 kWh)', value: battery },
      { label: 'VAT (16%)', value: vat },
    ];
  }

  quote.total = quote.items.reduce((sum, item) => sum + item.value, 0);

  // Render summary
  document.getElementById('quote-summary').innerHTML = quote.items.map(item =>
    '<div class="quote-row"><span>' + escapeHtml(item.label) + '</span><span>KES ' + item.value.toLocaleString() + '</span></div>'
  ).join('') + '<div class="quote-row quote-total"><span>Total Estimate</span><span>KES ' + quote.total.toLocaleString() + '</span></div>';

  // WhatsApp message
  const waMsg = '*${escapeHtml(clientName)} Quote*\nService: ' + service.replace('-', ' ') + '\n' +
    Object.entries(formData).filter(([k]) => k !== 'service' && k !== 'whatsapp' && k !== 'name').map(([k, v]) => k + ': ' + v).join('\n') +
    '\n\nEstimated Total: KES ' + quote.total.toLocaleString() + '\n\n' +
    'Hi ' + formData.name + ', your quote is ready. Reply to confirm or adjust.';

  document.getElementById('final-wa-btn').onclick = () => {
    location.href = 'https://wa.me/' + WHATSAPP_NUMBER + '?text=' + encodeURIComponent(waMsg);
  };
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}
</script>
</body>
</html>`;
}

// --- 9. AI Q&A WIDGET (KES 15k) ---
function generateAiQaWidget(clientName, whatsappNumber) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(clientName)} — AI Assistant</title>
<meta name="description" content="Ask ${escapeHtml(clientName)} anything about construction, car imports, freight, land, or leases. Powered by AI.">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0f172a; color: #f8fafc; line-height: 1.6; min-height: 100vh; display: flex; flex-direction: column; }
  .widget-container { max-width: 480px; margin: 0 auto; flex: 1; display: flex; flex-direction: column; }
  header { padding: 20px 16px; text-align: center; border-bottom: 1px solid #334155; background: #1e293b; }
  .logo { font-size: 22px; font-weight: 800; color: #a78bfa; letter-spacing: -0.5px; }
  .tagline { font-size: 13px; color: #94a3b8; margin-top: 4px; }
  .price-badge { display: inline-block; margin-top: 12px; background: rgba(167,139,250,0.15); border: 1px solid rgba(167,139,250,0.3); color: #a78bfa; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .chat-window { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 12px; background: #0f172a; }
  .message { max-width: 85%; padding: 12px 16px; border-radius: 16px; font-size: 14px; line-height: 1.5; animation: slideIn 0.3s ease; }
  @keyframes slideIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
  .message.user { align-self: flex-end; background: #38bdf8; color: #0f172a; border-bottom-right-radius: 4px; }
  .message.bot { align-self: flex-start; background: #1e293b; border: 1px solid #334155; border-bottom-left-radius: 4px; }
  .message.bot .sources { font-size: 11px; color: #64748b; margin-top: 8px; padding-top: 8px; border-top: 1px solid #334155; }
  .message.bot .source-link { color: #38bdf8; text-decoration: none; margin-right: 8px; }
  .typing { display: flex; gap: 4px; padding: 8px 16px; }
  .typing span { width: 8px; height: 8px; background: #64748b; border-radius: 50%; animation: bounce 1.4s infinite ease-in-out both; }
  .typing span:nth-child(1) { animation-delay: -0.32s; }
  .typing span:nth-child(2) { animation-delay: -0.16s; }
  @keyframes bounce { 0%, 80%, 100% { transform: scale(0); } 40% { transform: scale(1); } }
  .composer { padding: 16px; background: #1e293b; border-top: 1px solid #334155; }
  .composer-input { display: flex; gap: 8px; }
  .composer-input input { flex: 1; padding: 12px 16px; background: #0f172a; border: 1px solid #334155; border-radius: 24px; color: #f8fafc; font-size: 14px; }
  .composer-input input:focus { outline: none; border-color: #a78bfa; }
  .composer-input button { width: 44px; height: 44px; border-radius: 50%; background: #a78bfa; border: none; color: #0f172a; font-size: 18px; cursor: pointer; transition: background 0.15s; display: flex; align-items: center; justify-content: center; }
  .composer-input button:active { background: #9333ea; }
  .quick-prompts { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; padding: 0 16px; }
  .quick-prompt { padding: 8px 12px; background: #1e293b; border: 1px solid #334155; border-radius: 20px; font-size: 12px; color: #94a3b8; cursor: pointer; transition: all 0.15s; }
  .quick-prompt:hover { border-color: #a78bfa; color: #a78bfa; }
  .disclaimer { font-size: 11px; color: #64748b; text-align: center; padding: 12px 16px; }
  @media (max-width: 480px) { header { padding: 16px; } .chat-window { padding: 12px; } .message { max-width: 90%; font-size: 13px; } .composer { padding: 12px; } }
</style>
</head>
<body>
<div class="widget-container">
  <header>
    <div class="logo">${escapeHtml(clientName)}</div>
    <p class="tagline">AI Assistant — Construction, Imports, Freight, Land, Leases</p>
    <div class="price-badge">KES 15,000 — AI Q&A Widget Package</div>
  </header>

  <div class="quick-prompts" id="quick-prompts">
    <button class="quick-prompt" data-prompt="How much to build a 3-bed bungalow in Kiambu?">Building costs</button>
    <button class="quick-prompt" data-prompt="What's the import duty for a 2019 Toyota Harrier from Japan?">Car import duty</button>
    <button class="quick-prompt" data-prompt="Sea freight cost for 10 CBM from China to Mombasa">Freight rates</button>
    <button class="quick-prompt" data-prompt="Stamp duty for 0.125 acre plot in Nairobi worth 5M KES">Land stamp duty</button>
    <button class="quick-prompt" data-prompt="What should I check in a commercial lease CAM clause?">Lease red flags</button>
    <button class="quick-prompt" data-prompt="Solar system size for 15,000 KES monthly bill">Solar sizing</button>
  </div>

  <div class="chat-window" id="chat-window">
    <div class="message bot">
      <strong>${escapeHtml(clientName)} AI:</strong> Hi! I'm your BuildSmart assistant. Ask me about construction quotes, car import duties, freight clearing, land due diligence, lease audits, or solar sizing. I'll give you instant KES estimates and WhatsApp you the details.
    </div>
  </div>

  <div class="composer">
    <div class="composer-input">
      <input type="text" id="chat-input" placeholder="Ask me anything..." autocomplete="off" onkeydown="if(event.key==='Enter')sendMessage()">
      <button onclick="sendMessage()" aria-label="Send">➤</button>
    </div>
    <p class="disclaimer">AI responses are estimates. Always confirm with a ${escapeHtml(clientName)} specialist via WhatsApp.</p>
  </div>
</div>

<script>
const WHATSAPP_NUMBER = '${whatsappNumber}';
const CLIENT_NAME = '${escapeHtml(clientName)}';

const chatWindow = document.getElementById('chat-window');
const chatInput = document.getElementById('chat-input');
const quickPrompts = document.querySelectorAll('.quick-prompt');

let conversationHistory = [];

// Knowledge base for responses
const knowledgeBase = {
  construction: {
    keywords: ['build', 'construct', 'house', 'bungalow', 'maisonette', 'bedsitter', 'roof', 'finish', 'sqm', 'square meter'],
    respond: (q) => {
      const areaMatch = q.match(/(\\d+(?:\\.\\d+)?)\\s*(?:sqm|sq m|square meter)/i);
      const area = areaMatch ? parseFloat(areaMatch[1]) : 120;
      const tier = q.includes('luxury') ? 'Luxury' : q.includes('premium') ? 'Premium' : 'Standard';
      const type = q.includes('maisonette') ? 'Maisonette' : q.includes('bedsit') ? 'Bedsitter' : 'Bungalow';
      const rates = { Standard: { Bungalow: 28000, Maisonette: 32000, Bedsitter: 22000 }, Premium: { Bungalow: 42000, Maisonette: 48000, Bedsitter: 34000 }, Luxury: { Bungalow: 65000, Maisonette: 75000, Bedsitter: 52000 } };
      const base = rates[tier][type];
      const total = Math.round(area * base * 1.16);
      return \`For a \${area} sqm \${type} (\${tier} finish): ~KES \${total.toLocaleString()} incl. VAT.\n\nBreakdown: \${(area * base).toLocaleString()} construction + 16% VAT.\n\nWhatsApp us for a detailed quote: https://wa.me/\${WHATSAPP_NUMBER}?text=\${encodeURIComponent('Construction quote: ' + type + ', ' + area + ' sqm, ' + tier)}\`;
    }
  },
  carImport: {
    keywords: ['import', 'duty', 'car', 'vehicle', 'toyota', 'harrier', 'japan', 'cif', 'engine', 'cc', 'kra', 'customs'],
    respond: (q) => {
      const cifMatch = q.match(/\\$?(\\d+(?:,\\d{3})*(?:\\.\\d+)?)/);
      const cif = cifMatch ? parseFloat(cifMatch[1].replace(/,/g, '')) * (cifMatch[0].includes('$') ? 1 : 135) : 15000 * 135;
      const isSuv = q.includes('suv') || q.includes('harrier') || q.includes('4x4');
      const exciseRate = isSuv ? 0.30 : 0.20;
      const importDuty = Math.round(cif * 0.25);
      const excise = Math.round((cif + importDuty) * exciseRate);
      const vat = Math.round((cif + importDuty + excise) * 0.16);
      const idf = Math.round(cif * 0.035);
      const rdl = Math.round(cif * 0.02);
      const pvl = Math.round(cif * 0.02);
      const total = importDuty + excise + vat + idf + rdl + pvl;
      return \`Estimated KRA duty for CIF ~KES \${cif.toLocaleString()} (\${isSuv ? 'SUV' : 'Saloon'}):\n• Import Duty (25%): \${importDuty.toLocaleString()} KES\n• Excise (\${exciseRate*100}%): \${excise.toLocaleString()} KES\n• VAT (16%): \${vat.toLocaleString()} KES\n• IDF (3.5%): \${idf.toLocaleString()} KES\n• RDL (2%): \${rdl.toLocaleString()} KES\n• PVL (2%): \${pvl.toLocaleString()} KES\n\nTotal: \${total.toLocaleString()} KES\n\nWhatsApp for exact calc: https://wa.me/\${WHATSAPP_NUMBER}?text=\${encodeURIComponent('Car import duty quote')}\`;
    }
  },
  freight: {
    keywords: ['freight', 'shipping', 'sea', 'air', 'cbm', 'container', 'mombasa', 'clearing', 'china', 'dubai', 'clc', 'fcl'],
    respond: (q) => {
      const cbmMatch = q.match(/(\\d+(?:\\.\\d+)?)\\s*cbm/i);
      const cbm = cbmMatch ? parseFloat(cbmMatch[1]) : 10;
      const isAir = q.includes('air');
      const freight = isAir ? 180 * 500 : cbm * 45000; // simplified
      const clearing = Math.round(freight * 0.025);
      const vat = Math.round((freight + clearing) * 0.16);
      const total = freight + clearing + vat;
      return \`\${isAir ? 'Air' : 'Sea LCL'} freight for \${cbm} CBM:\n• Freight: \${freight.toLocaleString()} KES\n• Clearing (2.5%): \${clearing.toLocaleString()} KES\n• VAT (16%): \${vat.toLocaleString()} KES\n\nTotal: \${total.toLocaleString()} KES\n\nWhatsApp: https://wa.me/\${WHATSAPP_NUMBER}?text=\${encodeURIComponent('Freight quote: ' + cbm + ' CBM')}\`;
    }
  },
  land: {
    keywords: ['land', 'plot', 'stamp duty', 'title', 'search', 'survey', 'acre', 'kiambu', 'nairobi', 'due diligence'],
    respond: (q) => {
      const acreMatch = q.match(/(\\d+(?:\\.\\d+)?)\\s*acre/i);
      const acres = acreMatch ? parseFloat(acreMatch[1]) : 0.125;
      const valueMatch = q.match(/(\\d+(?:,\\d{3})*(?:\\.\\d+)?)\\s*(?:m|million|k)/i);
      const value = valueMatch ? parseFloat(valueMatch[1].replace(/,/g, '')) * (valueMatch[0].toLowerCase().includes('m') ? 1000000 : 1000) : 5000000;
      const stamp = Math.round(value * 0.04);
      const legal = Math.round(value * 0.015);
      const search = 45000;
      const survey = Math.round(acres * 15000);
      const vat = Math.round((stamp + legal + search + survey) * 0.16);
      const total = stamp + legal + search + survey + vat;
      return \`Land due diligence for \${acres} acres (value \${value.toLocaleString()} KES):\n• Stamp Duty (4%): \${stamp.toLocaleString()} KES\n• Legal (1.5%): \${legal.toLocaleString()} KES\n• Search + Survey: \${(search + survey).toLocaleString()} KES\n• VAT (16%): \${vat.toLocaleString()} KES\n\nTotal: \${total.toLocaleString()} KES\n\nWhatsApp: https://wa.me/\${WHATSAPP_NUMBER}?text=\${encodeURIComponent('Land DD quote: ' + acres + ' acres')}\`;
    }
  },
  lease: {
    keywords: ['lease', 'rent', 'cam', 'service charge', 'commercial', 'office', 'warehouse', 'retail', 'audit', 'escalation'],
    respond: (q) => {
      return \`Key lease red flags to watch:\n1. **No rent escalation cap** — landlord can raise rent unlimited\n2. **Vague CAM definition** — "all expenses" without exclusions\n3. **No audit rights** — can't verify CAM charges\n4. **Auto-renewal without notice** — traps you in another term\n5. **Make-good clauses** — expensive reinstatement on exit\n6. **No force majeure** — no pandemic/disaster protection\n\nFull lease + CAM audit: KES 65,000 + VAT\n\nWhatsApp for review: https://wa.me/\${WHATSAPP_NUMBER}?text=\${encodeURIComponent('Lease audit request')}\`;
    }
  },
  solar: {
    keywords: ['solar', 'panel', 'battery', 'inverter', 'kw', 'kwh', 'bill', 'electricity', 'kplc', 'power'],
    respond: (q) => {
      const billMatch = q.match(/(\\d+(?:,\\d{3})*)\\s*(?:kes|ksh|bill)/i);
      const monthlyBill = billMatch ? parseFloat(billMatch[1].replace(/,/g, '')) : 15000;
      const kw = Math.round(monthlyBill / 2500);
      const solarCost = kw * 180000;
      const batteryCost = 10 * 45000;
      const vat = Math.round((solarCost + batteryCost) * 0.16);
      const total = solarCost + batteryCost + vat;
      return \`Solar sizing for ~KES \${monthlyBill.toLocaleString()}/mo bill:\n• System: \${kw} kW panels + 10 kWh battery\n• Solar: \${solarCost.toLocaleString()} KES\n• Battery: \${batteryCost.toLocaleString()} KES\n• VAT (16%): \${vat.toLocaleString()} KES\n\nTotal: \${total.toLocaleString()} KES\n\nPayback: ~3-4 years. WhatsApp: https://wa.me/\${WHATSAPP_NUMBER}?text=\${encodeURIComponent('Solar quote: ' + kw + 'kW')}\`;
    }
  }
};

function addMessage(text, isUser = false) {
  const div = document.createElement('div');
  div.className = 'message ' + (isUser ? 'user' : 'bot');
  div.innerHTML = isUser ? text : '<strong>' + CLIENT_NAME + ' AI:</strong> ' + text.replace(/\\n/g, '<br>');
  chatWindow.appendChild(div);
  chatWindow.scrollTop = chatWindow.scrollHeight;
  return div;
}

function showTyping() {
  const div = document.createElement('div');
  div.className = 'message bot typing';
  div.innerHTML = '<span></span><span></span><span></span>';
  div.id = 'typing-indicator';
  chatWindow.appendChild(div);
  chatWindow.scrollTop = chatWindow.scrollHeight;
  return div;
}

function hideTyping() {
  const typing = document.getElementById('typing-indicator');
  if (typing) typing.remove();
}

function getResponse(question) {
  const q = question.toLowerCase();
  for (const [key, kb] of Object.entries(knowledgeBase)) {
    if (kb.keywords.some(kw => q.includes(kw))) {
      return kb.respond(question);
    }
  }
  return "I can help with construction quotes, car import duties, freight clearing, land stamp duty, lease audits, and solar sizing. Try asking: 'How much to build a 3-bed in Kiambu?' or 'Import duty for 2019 Harrier from Japan?'";
}

async function sendMessage() {
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = '';
  addMessage(text, true);
  const typing = showTyping();
  await new Promise(r => setTimeout(r, 800 + Math.random() * 600));
  hideTyping();
  const response = getResponse(text);
  addMessage(response);
}

quickPrompts.forEach(btn => {
  btn.addEventListener('click', () => {
    chatInput.value = btn.dataset.prompt;
    sendMessage();
  });
});

chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendMessage();
});
</script>
</body>
</html>`;
}

// --- SHARED CALCULATOR HTML GENERATOR ---
function generateCalculatorHtml(clientName, config, type) {
  const baseHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(config.title)} — ${escapeHtml(clientName)}</title>
<meta name="description" content="${escapeHtml(config.subtitle)}">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0f172a; color: #f8fafc; line-height: 1.6; padding: 12px; min-height: 100vh; }
  .card { max-width: 480px; margin: 0 auto; background: #1e293b; border-radius: 16px; border: 1px solid #334155; padding: 20px; box-shadow: 0 4px 24px rgba(0,0,0,0.3); }
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid #334155; }
  .logo { font-size: 18px; font-weight: 800; color: #38bdf8; letter-spacing: -0.5px; }
  .tag { background: #0284c7; color: white; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; }
  h2 { font-size: 20px; margin-bottom: 14px; color: #f8fafc; }
  .field { margin-bottom: 14px; }
  .field label { display: block; font-size: 13px; color: #94a3b8; margin-bottom: 6px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
  .field input, .field select { width: 100%; padding: 10px 12px; background: #0f172a; border: 1px solid #334155; border-radius: 8px; color: #f8fafc; font-size: 15px; }
  .field input:focus, .field select:focus { outline: none; border-color: #38bdf8; box-shadow: 0 0 0 2px rgba(56,189,248,0.2); }
  .btn { width: 100%; padding: 14px; background: #16a34a; color: white; border: none; border-radius: 10px; font-size: 16px; font-weight: 700; cursor: pointer; margin-top: 8px; transition: background 0.15s; }
  .btn:active { background: #15803d; }
  .btn:disabled { opacity: 0.6; cursor: not-allowed; }
  .btn.whatsapp { background: #25d366; margin-top: 12px; }
  .btn.whatsapp:active { background: #1db954; }
  .result { margin-top: 16px; padding: 14px; background: #0f172a; border: 1px solid #334155; border-radius: 10px; display: none; }
  .result.show { display: block; animation: slideIn 0.3s ease; }
  @keyframes slideIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
  .result-row { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid #334155; font-size: 14px; }
  .result-row:last-child { border-bottom: none; }
  .total { font-size: 18px; font-weight: 800; color: #38bdf8; border-top: 2px solid #475569; padding-top: 8px; margin-top: 8px; }
  .hint { font-size: 12px; color: #64748b; margin-top: 4px; }
  .print-btn { margin-top: 10px; padding: 10px; background: #334155; color: #f8fafc; border: none; border-radius: 8px; font-size: 13px; cursor: pointer; width: 100%; transition: background 0.15s; }
  .print-btn:hover { background: #475569; }
  .whatsapp-text { font-size: 12px; color: #94a3b8; margin-top: 8px; text-align: center; }
  .currency-toggle { display: flex; gap: 8px; margin-bottom: 16px; padding: 8px; background: #0f172a; border: 1px solid #334155; border-radius: 8px; }
  .currency-toggle button { flex: 1; padding: 8px; background: #1e293b; border: 1px solid #334155; border-radius: 6px; color: #94a3b8; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.15s; }
  .currency-toggle button.active { background: #38bdf8; border-color: #38bdf8; color: #0f172a; }
  .usd-field { display: none; }
  .usd-field.show { display: block; }
  .price-badge { background: rgba(56,189,248,0.15); border: 1px solid rgba(56,189,248,0.3); color: #38bdf8; padding: 8px 12px; border-radius: 8px; font-size: 13px; font-weight: 600; text-align: center; margin-bottom: 16px; display: block; }
  @media (max-width: 480px) { body { padding: 8px; } .card { padding: 16px; border-radius: 12px; } .btn { padding: 16px; font-size: 17px; } }
</style>
</head>
<body>
<div class="card">
  <div class="header">
    <div class="logo">${escapeHtml(clientName.toUpperCase())}</div>
    <div class="tag">INSTANT QUOTE</div>
  </div>

  <div class="price-badge">KES ${config.priceKes?.toLocaleString() || '25,000'} — ${config.title} Package</div>

  <h2 id="calc-title">${escapeHtml(config.title)}</h2>
  <p id="calc-subtitle" class="hint" style="margin-bottom: 16px;">${escapeHtml(config.subtitle)}</p>

  <!-- Currency Toggle -->
  <div class="currency-toggle">
    <button id="currency-kes" class="active" onclick="setCurrency('KES')">KES</button>
    <button id="currency-usd" onclick="setCurrency('USD')">USD</button>
  </div>

  <div id="calc-fields">
    <!-- Fields injected by JS from CONFIG -->
  </div>

  <!-- USD input field (shown when USD selected) -->
  <div class="field usd-field" id="usd-field">
    <label>USD to KES Rate</label>
    <input type="number" id="usd-rate" placeholder="e.g. 135" min="100" max="200" step="0.1" value="135">
    <div class="hint">Current market rate. Adjust as needed.</div>
  </div>

  <button class="btn" id="calc-btn">Calculate Quote</button>
  <button class="btn whatsapp" id="wa-btn" style="display:none;">WhatsApp This Quote</button>
  <button class="print-btn" id="print-btn" style="display:none;">Print / Save PDF</button>
  <div class="whatsapp-text" id="wa-text" style="display:none;">Tap WhatsApp to send your quote details to ${config.whatsappNumber}</div>

  <div class="result" id="result">
    <!-- Result rows injected by JS -->
  </div>
</div>

<script>
const CONFIG = ${JSON.stringify(config, null, 2)};
let currentCurrency = 'KES';
let usdRate = 135;

document.getElementById('calc-title').textContent = CONFIG.title;
document.getElementById('calc-subtitle').textContent = CONFIG.subtitle;

const fieldsContainer = document.getElementById('calc-fields');
CONFIG.fields.forEach(f => {
  const div = document.createElement('div');
  div.className = 'field';
  div.innerHTML = '<label>' + escapeHtml(f.label) + '</label>';
  if (f.type === 'select') {
    const sel = document.createElement('select');
    sel.name = f.key;
    f.options.forEach(o => { const op = document.createElement('option'); op.value = o; op.textContent = o; if (o === f.default) op.selected = true; sel.appendChild(op); });
    div.appendChild(sel);
  } else {
    const inp = document.createElement('input');
    inp.type = f.type; inp.name = f.key; inp.placeholder = f.placeholder || ''; inp.min = f.min; inp.max = f.max; inp.step = f.step || 'any';
    div.appendChild(inp);
  }
  if (f.hint) div.innerHTML += '<div class="hint">' + escapeHtml(f.hint) + '</div>';
  fieldsContainer.appendChild(div);
});

function setCurrency(currency) {
  currentCurrency = currency;
  document.getElementById('currency-kes').classList.toggle('active', currency === 'KES');
  document.getElementById('currency-usd').classList.toggle('active', currency === 'USD');
  document.getElementById('usd-field').classList.toggle('show', currency === 'USD');
  if (document.getElementById('result').classList.contains('show')) calculate();
}

document.getElementById('usd-rate').addEventListener('input', (e) => {
  usdRate = parseFloat(e.target.value) || 135;
  if (document.getElementById('result').classList.contains('show')) calculate();
});

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function formatCurrency(amount, currency) {
  if (currency === 'USD') return '$' + (amount / usdRate).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return 'KES ' + amount.toLocaleString();
}

document.getElementById('calc-btn').addEventListener('click', calculate);

function calculate() {
  const data = {};
  CONFIG.fields.forEach(f => {
    const el = document.querySelector('[name="' + f.key + '"]');
    data[f.key] = el ? el.value : '';
  });

  let totals = {};
  let resultHtml = '';

  // Type-specific calculation logic
  ${getCalculationLogic(type)}

  document.getElementById('result').innerHTML = resultHtml;
  document.getElementById('result').classList.add('show');
  document.getElementById('wa-btn').style.display = 'block';
  document.getElementById('print-btn').style.display = 'block';
  document.getElementById('wa-text').style.display = 'block';

  const waMsg = CONFIG.waMessageTemplate(data, totals);
  document.getElementById('wa-btn').onclick = () => {
    location.href = 'https://wa.me/' + CONFIG.whatsappNumber + '?text=' + encodeURIComponent(waMsg);
  };
}

document.getElementById('print-btn').addEventListener('click', () => { window.print(); });
</script>
</body>
</html>`;

  return baseHtml;
}

function getCalculationLogic(type) {
  switch (type) {
    case 'freight':
      return `
        let freight = 0;
        if (data.mode === 'Sea LCL (Consolidated)') freight = Math.round(parseFloat(data.volumeCbm) * CONFIG.seaLclRatePerCbm);
        else if (data.mode === 'Sea FCL (20ft)') freight = CONFIG.seaFcl20ftRate;
        else if (data.mode === 'Sea FCL (40ft)') freight = CONFIG.seaFcl40ftRate;
        else if (data.mode === 'Air Cargo') freight = Math.round(parseFloat(data.weightKg) * CONFIG.airRatePerKg);
        const clearing = Math.round(freight * CONFIG.clearingFeePercent);
        const vat = Math.round((freight + clearing) * CONFIG.vatRate);
        const total = freight + clearing + vat;
        totals = { freight, clearing, vat, total };
        resultHtml = '<div class="result-row"><span>Freight</span><span>' + formatCurrency(freight, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>Clearing (2.5%)</span><span>' + formatCurrency(clearing, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>VAT (16%)</span><span>' + formatCurrency(vat, currentCurrency) + '</span></div>' +
          '<div class="result-row total"><span>Total</span><span class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';`;
    case 'garismart':
      return `
        const cifKes = parseFloat(data.cifValue) * usdRate;
        const importDuty = Math.round(cifKes * CONFIG.importDutyRate);
        const exciseBase = cifKes + importDuty;
        const exciseRate = CONFIG.exciseDutyRates[data.vehicleType] || 0.20;
        const exciseDuty = Math.round(exciseBase * exciseRate);
        const vatBase = exciseBase + exciseDuty;
        const vat = Math.round(vatBase * CONFIG.vatRate);
        const idf = Math.round(cifKes * CONFIG.idfRate);
        const rdl = Math.round(cifKes * CONFIG.rdlRate);
        const pvl = Math.round(cifKes * CONFIG.pvlRate);
        const total = importDuty + exciseDuty + vat + idf + rdl + pvl;
        totals = { importDuty, exciseDuty, vat, idf, rdl, pvl, total };
        resultHtml = '<div class="result-row"><span>Import Duty (25%)</span><span>' + formatCurrency(importDuty, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>Excise Duty</span><span>' + formatCurrency(exciseDuty, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>VAT (16%)</span><span>' + formatCurrency(vat, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>IDF (3.5%)</span><span>' + formatCurrency(idf, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>RDL (2%)</span><span>' + formatCurrency(rdl, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>PVL (2%)</span><span>' + formatCurrency(pvl, currentCurrency) + '</span></div>' +
          '<div class="result-row total"><span>Total Payable</span><span class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';`;
    case 'buildsmart':
      return `
        const area = parseFloat(data.areaSqm) || 0;
        const tierRate = CONFIG.rates[data.finishTier]?.[data.houseType] || 28000;
        const construction = Math.round(area * tierRate * (CONFIG.townMultipliers[data.town] || 1) * (CONFIG.roofMultipliers[data.roofType] || 1));
        const solar = Math.round((parseFloat(data.solarKw) || 0) * CONFIG.solarRatePerKw);
        const battery = Math.round((parseFloat(data.batteryKwh) || 0) * CONFIG.batteryRatePerKwh);
        const subtotal = construction + solar + battery;
        const vat = Math.round(subtotal * CONFIG.vatRate);
        const total = subtotal + vat;
        totals = { construction, solar, battery, vat, total };
        resultHtml = '<div class="result-row"><span>Construction</span><span>' + formatCurrency(construction, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>Solar (' + (data.solarKw || 0) + ' kW)</span><span>' + formatCurrency(solar, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>Battery (' + (data.batteryKwh || 0) + ' kWh)</span><span>' + formatCurrency(battery, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>VAT (16%)</span><span>' + formatCurrency(vat, currentCurrency) + '</span></div>' +
          '<div class="result-row total"><span>Total</span><span class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';`;
    case 'shambashield':
      return `
        const search = CONFIG.searchFees[data.searchType] || 45000;
        const survey = Math.round(parseFloat(data.landSize) * CONFIG.surveyRatePerAcre);
        const landValue = parseFloat(data.landValue) || (parseFloat(data.landSize) * 2000000);
        const stampDuty = Math.round(landValue * CONFIG.stampDutyRate);
        const legal = Math.round(landValue * CONFIG.legalFeePercent);
        const vat = Math.round((search + survey + stampDuty + legal) * CONFIG.vatRate);
        const total = search + survey + stampDuty + legal + vat;
        totals = { search, survey, stampDuty, legal, vat, total };
        resultHtml = '<div class="result-row"><span>Search</span><span>' + formatCurrency(search, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>Survey</span><span>' + formatCurrency(survey, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>Stamp Duty (4%)</span><span>' + formatCurrency(stampDuty, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>Legal (1.5%)</span><span>' + formatCurrency(legal, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>VAT (16%)</span><span>' + formatCurrency(vat, currentCurrency) + '</span></div>' +
          '<div class="result-row total"><span>Total</span><span class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';`;
    case 'leaseshield':
      return `
        const area = parseFloat(data.areaSqft) || 0;
        const rent = parseFloat(data.rentPerSqft) || 0;
        const cam = parseFloat(data.camPerSqft) || 0;
        const annualRent = Math.round(area * rent * 12);
        const annualCam = Math.round(area * cam * 12);
        const auditFee = CONFIG.auditFees[data.auditScope] || 65000;
        const vat = Math.round(auditFee * CONFIG.vatRate);
        const total = auditFee + vat;
        totals = { annualRent, annualCam, auditFee, vat, total };
        resultHtml = '<div class="result-row"><span>Annual Rent</span><span>' + formatCurrency(annualRent, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>Annual CAM</span><span>' + formatCurrency(annualCam, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>Audit Fee</span><span>' + formatCurrency(auditFee, currentCurrency) + '</span></div>' +
          '<div class="result-row"><span>VAT (16%)</span><span>' + formatCurrency(vat, currentCurrency) + '</span></div>' +
          '<div class="result-row total"><span>Total</span><span class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';`;
    default:
      return `totals = { subtotal: 0, vat: 0, total: 0 }; resultHtml = '<div class="result-row"><span>Configure calculator</span><span>KES 0</span></div>';`;
  }
}
