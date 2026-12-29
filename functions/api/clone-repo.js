/**
 * Cloudflare Pages Function: /api/clone-repo
 * POST { sourceRepo, targetRepo, clientName, githubToken, cloudflareAccountId?, cloudflareApiToken? }
 * Creates targetRepo under bldsmartkenya-ctrl with auto_init: true,
 * generates a standalone mobile-ready index.html calculator tailored to clientName/sourceRepo,
 * deploys via Cloudflare Pages Direct Upload (no GitHub source),
 * returns { ok: true, repoUrl, liveUrl, cfStatus }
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
      clientName = '',
      githubToken = '',
      cloudflareAccountId = '',
      cloudflareApiToken = '',
      cfAccountId = '',
      cfToken = ''
    } = body;

    // Fallback to server environment variables
    const ghToken = githubToken || env.GITHUB_TOKEN;
    const accountId = cloudflareAccountId || cfAccountId || env.CLOUDFLARE_ACCOUNT_ID;
    const cfTokenResolved = cloudflareApiToken || cfToken || env.CLOUDFLARE_API_TOKEN;

    if (!sourceRepo || !targetRepo) {
      return json({ ok: false, error: 'Missing required: sourceRepo and targetRepo' }, 400);
    }

    if (!ghToken) {
      return json({ ok: false, error: 'GitHub token required for clone operation' }, 400);
    }

    if (!accountId || !cfTokenResolved) {
      return json({ ok: false, error: 'Cloudflare accountId and apiToken required (body or server env CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN)' }, 400);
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

    // Step 1: Create target repo with auto_init: true
    let targetCreated = false;
    try {
      await gh(`/repos/${ORG}/${targetRepo}`);
    } catch {
      await gh(`/user/repos`, {
        method: 'POST',
        body: JSON.stringify({
          name: targetRepo,
          description: `${clientName || targetRepo} — BuildSmart Systems client calculator site`,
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

    // Step 2: Generate standalone calculator HTML tailored to clientName and sourceRepo
    const calculatorHtml = generateCalculatorHtml(clientName || targetRepo, sourceRepo);

    // Step 3: Cloudflare Pages Direct Upload deployment
    let deployUrl = `https://${targetRepo}.pages.dev`;
    let deployId = '';
    let cfStatus = 'pending';
    let cfError = null;

    try {
      const cfHeaders = {
        'Authorization': `Bearer ${cfTokenResolved}`
      };

      // 3a: Create Pages project (Direct Upload - no source object)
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

      // 3b: Build FormData for deployment (only index.html)
      const formData = new FormData();
      const blob = new Blob([calculatorHtml], { type: 'text/html' });
      formData.append('files', blob, 'index.html');

      // 3c: Deploy directly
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
        cfStatus = 'failed';
        cfError = deployData.errors ? JSON.stringify(deployData.errors) : `HTTP ${deployRes.status}`;
        throw new Error(`Cloudflare deployment failed: ${cfError}`);
      }

      cfStatus = 'success';
      deployId = deployData.result?.id || '';
      if (deployData.result?.url) {
        deployUrl = deployData.result.url;
      }
    } catch (cfErr) {
      cfStatus = cfStatus === 'pending' ? 'failed' : cfStatus;
      cfError = cfError || cfErr.message;
    }

    const repoUrl = `https://github.com/${ORG}/${targetRepo}`;

    return json({
      ok: cfStatus === 'success',
      repoUrl,
      liveUrl: deployUrl,
      cfStatus,
      cfError,
      clientName: clientName || targetRepo,
      sourceRepo,
      targetRepo,
      deployedAt: new Date().toISOString()
    });

  } catch (error) {
    return json({ ok: false, error: error.message || 'Clone repo internal error' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}

/**
 * Generate a standalone, mobile-ready calculator HTML tailored to client/platform
 * @param {string} clientName - The client/platform name (e.g., "BuildSmart Kenya", "GariSmart")
 * @param {string} sourceRepo - The source template repo name
 * @returns {string} Complete HTML document
 */
function generateCalculatorHtml(clientName, sourceRepo) {
  // Platform-specific configurations
  const platformConfigs = {
    'buildsmart kenya': {
      title: 'Home Builder Quote Calculator',
      subtitle: 'Instant KES estimate for your building project. WhatsApp to confirm.',
      currency: 'KES',
      vatRate: 0.16,
      whatsappNumber: '254740692214',
      fields: [
        { key: 'town', label: 'County / Town', type: 'select', options: ['Nairobi','Mombasa','Kisumu','Nakuru','Eldoret','Thika','Kitengela','Ruiru','Machakos','Kikuyu','Ngong','Limuru','Juja','Kiserian','Ongata Rongai'], default: 'Nairobi' },
        { key: 'houseType', label: 'House Type', type: 'select', options: ['Bungalow','Maisonette','Bedsitter'], default: 'Bungalow' },
        { key: 'bedrooms', label: 'Bedrooms', type: 'select', options: ['1','2','3','4','5','6'], default: '3' },
        { key: 'areaSqm', label: 'Estimated Area (sqm)', type: 'number', placeholder: 'e.g. 120', min: 30, max: 1200 },
        { key: 'roofType', label: 'Roof Type', type: 'select', options: ['Pitched Mabati','Stone-Coated Tiles','Hidden Parapet','Flat Slab'], default: 'Pitched Mabati' },
        { key: 'finishTier', label: 'Finish Tier', type: 'select', options: ['Standard','Premium','Luxury'], default: 'Standard' },
      ],
      rates: {
        Standard: { Bungalow: 28000, Maisonette: 32000, Bedsitter: 22000 },
        Premium:  { Bungalow: 42000, Maisonette: 48000, Bedsitter: 34000 },
        Luxury:   { Bungalow: 65000, Maisonette: 75000, Bedsitter: 52000 },
      },
      townMultipliers: { Nairobi: 1.00, Mombasa: 1.05, Kisumu: 0.95, Nakuru: 0.98, Eldoret: 0.97, Thika: 0.99, Kitengela: 0.96, Ruiru: 0.97, Machakos: 0.94, Kikuyu: 0.98, Ngong: 0.99, Limuru: 1.01, Juja: 0.96, Kiserian: 0.95, 'Ongata Rongai': 0.97 },
      roofMultipliers: { 'Pitched Mabati': 1.00, 'Stone-Coated Tiles': 1.15, 'Hidden Parapet': 1.10, 'Flat Slab': 1.05 },
      waMessageTemplate: (data, totals) => `*${clientName} Quote*\nTown: ${data.town}\nHouse: ${data.houseType} \u00b7 ${data.bedrooms} bed \u00b7 ${data.areaSqm} sqm\nRoof: ${data.roofType} \u00b7 Finish: ${data.finishTier}\nSubtotal: ${totals.subtotal.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nTotal: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
    },
    'garismart': {
      title: 'Car Import Duty Calculator',
      subtitle: 'Instant KES estimate for KRA customs duty. WhatsApp to confirm.',
      currency: 'KES',
      vatRate: 0.16,
      whatsappNumber: '254740692214',
      fields: [
        { key: 'origin', label: 'Country of Origin', type: 'select', options: ['Japan','United Kingdom','Dubai/UAE','Germany','USA','South Africa'], default: 'Japan' },
        { key: 'year', label: 'Year of Manufacture', type: 'number', placeholder: 'e.g. 2019', min: 2000, max: new Date().getFullYear() },
        { key: 'engineCc', label: 'Engine Capacity (cc)', type: 'number', placeholder: 'e.g. 1998', min: 600, max: 6000 },
        { key: 'cifValue', label: 'CIF Value (USD)', type: 'number', placeholder: 'e.g. 15000', min: 1000, max: 500000, step: 100 },
        { key: 'vehicleType', label: 'Vehicle Type', type: 'select', options: ['Saloon','SUV/4x4','Pickup','Van','Bus','Motorcycle'], default: 'Saloon' },
      ],
      // KRA duty calculation constants
      importDutyRate: 0.25,
      exciseDutyRates: { 'Saloon': 0.20, 'SUV/4x4': 0.30, 'Pickup': 0.10, 'Van': 0.10, 'Bus': 0.10, 'Motorcycle': 0.10 },
      idfRate: 0.035,
      rdlRate: 0.02,
      pvlRate: 0.02,
      usdToKes: 135, // Approximate rate, user can override
      waMessageTemplate: (data, totals) => `*${clientName} Car Import Quote*\nOrigin: ${data.origin}\nYear: ${data.year} \u00b7 Engine: ${data.engineCc}cc \u00b7 Type: ${data.vehicleType}\nCIF: $${data.cifValue}\nImport Duty (25%): ${totals.importDuty.toLocaleString()} KES\nExcise Duty: ${totals.exciseDuty.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nIDF (3.5%): ${totals.idf.toLocaleString()} KES\nRDL (2%): ${totals.rdl.toLocaleString()} KES\nPVL (2%): ${totals.pvl.toLocaleString()} KES\nTotal Payable: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
    },
    'freightcheck': {
      title: 'Freight & Clearing Cost Calculator',
      subtitle: 'Instant KES estimate for sea/air freight + Mombasa clearing. WhatsApp to confirm.',
      currency: 'KES',
      vatRate: 0.16,
      whatsappNumber: '254740692214',
      fields: [
        { key: 'mode', label: 'Shipping Mode', type: 'select', options: ['Sea LCL (Consolidated)','Sea FCL (20ft)','Sea FCL (40ft)','Air Cargo'], default: 'Sea LCL (Consolidated)' },
        { key: 'origin', label: 'Origin Port', type: 'select', options: ['Shanghai/Ningbo (China)','Dubai/Jebel Ali (UAE)','Mumbai/Nhava Sheva (India)','Rotterdam (Netherlands)','Singapore'], default: 'Shanghai/Ningbo (China)' },
        { key: 'volumeCbm', label: 'Volume (CBM)', type: 'number', placeholder: 'e.g. 10', min: 0.5, max: 100, step: 0.5 },
        { key: 'weightKg', label: 'Weight (kg)', type: 'number', placeholder: 'e.g. 5000', min: 50, max: 28000 },
        { key: 'goodsType', label: 'Goods Category', type: 'select', options: ['General Cargo','Machinery','Vehicles','Electronics','Textiles','Chemicals'], default: 'General Cargo' },
      ],
      seaLclRatePerCbm: 45000, // KES per CBM
      seaFcl20ftRate: 180000,
      seaFcl40ftRate: 280000,
      airRatePerKg: 180,
      clearingFeePercent: 0.025,
      waMessageTemplate: (data, totals) => `*${clientName} Freight Quote*\nMode: ${data.mode}\nOrigin: ${data.origin}\nVolume: ${data.volumeCbm} CBM \u00b7 Weight: ${data.weightKg} kg\nGoods: ${data.goodsType}\nFreight: ${totals.freight.toLocaleString()} KES\nClearing (2.5%): ${totals.clearing.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nTotal: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
    },
    'shambashield': {
      title: 'Land Due Diligence Cost Calculator',
      subtitle: 'Instant KES estimate for title search, survey & agreement. WhatsApp to confirm.',
      currency: 'KES',
      vatRate: 0.16,
      whatsappNumber: '254740692214',
      fields: [
        { key: 'county', label: 'County', type: 'select', options: ['Nairobi','Kiambu','Machakos','Kajiado','Muranga','Kirinyaga','Nakuru','Mombasa','Kisumu','Other'], default: 'Kiambu' },
        { key: 'landSize', label: 'Land Size (acres)', type: 'number', placeholder: 'e.g. 0.125', min: 0.025, max: 100, step: 0.025 },
        { key: 'searchType', label: 'Search Scope', type: 'select', options: ['Official Search Only','Official + Green Card','Full Due Diligence (Search + Survey + History)'], default: 'Full Due Diligence (Search + Survey + History)' },
        { key: 'hasTitleDeed', label: 'Title Deed Status', type: 'select', options: ['Yes - Freehold','Yes - Leasehold','No - Allocation Letter','No - Letter of Offer'], default: 'Yes - Freehold' },
      ],
      searchFees: { 'Official Search Only': 5000, 'Official + Green Card': 12000, 'Full Due Diligence (Search + Survey + History)': 45000 },
      surveyRatePerAcre: 15000,
      stampDutyRate: 0.04, // 4% for urban
      legalFeePercent: 0.015, // 1.5% of value
      waMessageTemplate: (data, totals) => `*${clientName} Land DD Quote*\nCounty: ${data.county}\nSize: ${data.landSize} acres\nScope: ${data.searchType}\nTitle: ${data.hasTitleDeed}\nSearch: ${totals.search.toLocaleString()} KES\nSurvey: ${totals.survey.toLocaleString()} KES\nStamp Duty (4%): ${totals.stampDuty.toLocaleString()} KES\nLegal (1.5%): ${totals.legal.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nTotal: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
    },
    'leaseshield': {
      title: 'Commercial Lease & CAM Audit Calculator',
      subtitle: 'Instant KES estimate for lease review & service charge audit. WhatsApp to confirm.',
      currency: 'KES',
      vatRate: 0.16,
      whatsappNumber: '254740692214',
      fields: [
        { key: 'propertyType', label: 'Property Type', type: 'select', options: ['Office','Retail','Warehouse','Mixed Use'], default: 'Office' },
        { key: 'areaSqft', label: 'Leased Area (sq ft)', type: 'number', placeholder: 'e.g. 2500', min: 100, max: 100000 },
        { key: 'rentPerSqft', label: 'Base Rent (KES/sq ft/month)', type: 'number', placeholder: 'e.g. 120', min: 20, max: 1000 },
        { key: 'camPerSqft', label: 'Service Charge/CAM (KES/sq ft/month)', type: 'number', placeholder: 'e.g. 35', min: 0, max: 500 },
        { key: 'leaseTermYears', label: 'Lease Term (years)', type: 'select', options: ['1','2','3','4','5','6','7','8','9','10'], default: '5' },
        { key: 'auditScope', label: 'Audit Scope', type: 'select', options: ['Lease Review Only','CAM Reconciliation Only','Full Lease + CAM Audit'], default: 'Full Lease + CAM Audit' },
      ],
      auditFees: { 'Lease Review Only': 25000, 'CAM Reconciliation Only': 35000, 'Full Lease + CAM Audit': 65000 },
      waMessageTemplate: (data, totals) => `*${clientName} Lease Audit Quote*\nProperty: ${data.propertyType} \u00b7 ${data.areaSqft} sq ft\nRent: ${data.rentPerSqft}/sq ft \u00b7 CAM: ${data.camPerSqft}/sq ft\nTerm: ${data.leaseTermYears} years\nScope: ${data.auditScope}\nAnnual Rent: ${totals.annualRent.toLocaleString()} KES\nAnnual CAM: ${totals.annualCam.toLocaleString()} KES\nAudit Fee: ${totals.auditFee.toLocaleString()} KES\nVAT (16%): ${totals.vat.toLocaleString()} KES\nTotal: ${totals.total.toLocaleString()} KES\n\nPlease confirm and send payment details.`
    }
  };

  // Normalize client name to find config
  const normalized = clientName.toLowerCase().replace(/[^a-z0-9]/g, '');
  let config = platformConfigs[normalized];

  // Fallback: try partial matches
  if (!config) {
    for (const [key, value] of Object.entries(platformConfigs)) {
      if (normalized.includes(key) || key.includes(normalized)) {
        config = value;
        break;
      }
    }
  }

  // Default to BuildSmart Kenya if no match
  if (!config) {
    config = platformConfigs['buildsmart kenya'];
  }

  // Generate the HTML
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Instant Quote Calculator \u2014 ${escapeHtml(clientName)}</title>
<meta name="description" content="Instant ${config.currency} quote calculator for ${escapeHtml(clientName)}. Mobile-first, WhatsApp order routing, print-friendly.">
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
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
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
  .kes { color: #22c55e; font-weight: 700; }
  .hint { font-size: 12px; color: #64748b; margin-top: 4px; }
  .print-btn { margin-top: 10px; padding: 10px; background: #334155; color: #f8fafc; border: none; border-radius: 8px; font-size: 13px; cursor: pointer; width: 100%; transition: background 0.15s; }
  .print-btn:hover { background: #475569; }
  .whatsapp-text { font-size: 12px; color: #94a3b8; margin-top: 8px; text-align: center; }
  .currency-toggle { display: flex; gap: 8px; margin-bottom: 16px; padding: 8px; background: #0f172a; border: 1px solid #334155; border-radius: 8px; }
  .currency-toggle button { flex: 1; padding: 8px; background: #1e293b; border: 1px solid #334155; border-radius: 6px; color: #94a3b8; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.15s; }
  .currency-toggle button.active { background: #38bdf8; border-color: #38bdf8; color: #0f172a; }
  .usd-field { display: none; }
  .usd-field.show { display: block; }
  @media (max-width: 480px) {
    body { padding: 8px; }
    .card { padding: 16px; border-radius: 12px; }
    .btn { padding: 16px; font-size: 17px; }
  }
</style>
</head>
<body>
<div class="card">
  <div class="header">
    <div class="logo">${escapeHtml(clientName.toUpperCase())}</div>
    <div class="tag">INSTANT QUOTE</div>
  </div>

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
// ================= CONFIG (injected from server) =================
const CONFIG = ${JSON.stringify(config, null, 2)};
// =================================================================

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

// Currency toggle
function setCurrency(currency) {
  currentCurrency = currency;
  document.getElementById('currency-kes').classList.toggle('active', currency === 'KES');
  document.getElementById('currency-usd').classList.toggle('active', currency === 'USD');
  document.getElementById('usd-field').classList.toggle('show', currency === 'USD');
  // Recalculate if result is showing
  if (document.getElementById('result').classList.contains('show')) {
    calculate();
  }
}

document.getElementById('usd-rate').addEventListener('input', (e) => {
  usdRate = parseFloat(e.target.value) || 135;
  if (document.getElementById('result').classList.contains('show')) {
    calculate();
  }
});

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function formatCurrency(amount, currency) {
  if (currency === 'USD') {
    return '$' + (amount / usdRate).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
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

  // Platform-specific calculation logic
  if (CONFIG.title.includes('Home Builder') || CONFIG.title.includes('Builder')) {
    // BuildSmart Kenya calculation
    const area = parseFloat(data.areaSqm) || 0;
    const tierRate = CONFIG.rates[data.finishTier]?.[data.houseType] || 28000;
    const subtotal = Math.round(area * tierRate * (CONFIG.townMultipliers[data.town] || 1) * (CONFIG.roofMultipliers[data.roofType] || 1));
    const vat = Math.round(subtotal * CONFIG.vatRate);
    const total = subtotal + vat;
    totals = { subtotal, vat, total };

    document.getElementById('result').innerHTML =
      '<div class="result-row"><span>Subtotal</span><span id="res-subtotal">' + formatCurrency(subtotal, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>VAT (16%)</span><span id="res-vat">' + formatCurrency(vat, currentCurrency) + '</span></div>' +
      '<div class="result-row total"><span>Total Payable</span><span id="res-total" class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';

  } else if (CONFIG.title.includes('Car Import')) {
    // GariSmart calculation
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

    document.getElementById('result').innerHTML =
      '<div class="result-row"><span>Import Duty (25%)</span><span>' + formatCurrency(importDuty, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>Excise Duty</span><span>' + formatCurrency(exciseDuty, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>VAT (16%)</span><span>' + formatCurrency(vat, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>IDF (3.5%)</span><span>' + formatCurrency(idf, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>RDL (2%)</span><span>' + formatCurrency(rdl, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>PVL (2%)</span><span>' + formatCurrency(pvl, currentCurrency) + '</span></div>' +
      '<div class="result-row total"><span>Total Payable</span><span class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';

  } else if (CONFIG.title.includes('Freight')) {
    // FreightCheck calculation
    let freight = 0;
    if (data.mode === 'Sea LCL (Consolidated)') {
      freight = Math.round(parseFloat(data.volumeCbm) * CONFIG.seaLclRatePerCbm);
    } else if (data.mode === 'Sea FCL (20ft)') {
      freight = CONFIG.seaFcl20ftRate;
    } else if (data.mode === 'Sea FCL (40ft)') {
      freight = CONFIG.seaFcl40ftRate;
    } else if (data.mode === 'Air Cargo') {
      freight = Math.round(parseFloat(data.weightKg) * CONFIG.airRatePerKg);
    }
    const clearing = Math.round(freight * CONFIG.clearingFeePercent);
    const vat = Math.round((freight + clearing) * CONFIG.vatRate);
    const total = freight + clearing + vat;
    totals = { freight, clearing, vat, total };

    document.getElementById('result').innerHTML =
      '<div class="result-row"><span>Freight</span><span>' + formatCurrency(freight, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>Clearing (2.5%)</span><span>' + formatCurrency(clearing, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>VAT (16%)</span><span>' + formatCurrency(vat, currentCurrency) + '</span></div>' +
      '<div class="result-row total"><span>Total</span><span class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';

  } else if (CONFIG.title.includes('Land Due Diligence')) {
    // ShambaShield calculation
    const search = CONFIG.searchFees[data.searchType] || 45000;
    const survey = Math.round(parseFloat(data.landSize) * CONFIG.surveyRatePerAcre);
    // Estimate land value for stamp duty (simplified)
    const landValue = parseFloat(data.landSize) * 2000000; // 2M KES/acre baseline
    const stampDuty = Math.round(landValue * CONFIG.stampDutyRate);
    const legal = Math.round(landValue * CONFIG.legalFeePercent);
    const vat = Math.round((search + survey + stampDuty + legal) * CONFIG.vatRate);
    const total = search + survey + stampDuty + legal + vat;
    totals = { search, survey, stampDuty, legal, vat, total };

    document.getElementById('result').innerHTML =
      '<div class="result-row"><span>Search</span><span>' + formatCurrency(search, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>Survey</span><span>' + formatCurrency(survey, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>Stamp Duty (4%)</span><span>' + formatCurrency(stampDuty, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>Legal (1.5%)</span><span>' + formatCurrency(legal, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>VAT (16%)</span><span>' + formatCurrency(vat, currentCurrency) + '</span></div>' +
      '<div class="result-row total"><span>Total</span><span class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';

  } else if (CONFIG.title.includes('Lease')) {
    // LeaseShield calculation
    const area = parseFloat(data.areaSqft) || 0;
    const rent = parseFloat(data.rentPerSqft) || 0;
    const cam = parseFloat(data.camPerSqft) || 0;
    const annualRent = Math.round(area * rent * 12);
    const annualCam = Math.round(area * cam * 12);
    const auditFee = CONFIG.auditFees[data.auditScope] || 65000;
    const vat = Math.round(auditFee * CONFIG.vatRate);
    const total = auditFee + vat;
    totals = { annualRent, annualCam, auditFee, vat, total };

    document.getElementById('result').innerHTML =
      '<div class="result-row"><span>Annual Rent</span><span>' + formatCurrency(annualRent, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>Annual CAM</span><span>' + formatCurrency(annualCam, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>Audit Fee</span><span>' + formatCurrency(auditFee, currentCurrency) + '</span></div>' +
      '<div class="result-row"><span>VAT (16%)</span><span>' + formatCurrency(vat, currentCurrency) + '</span></div>' +
      '<div class="result-row total"><span>Total</span><span class="kes">' + formatCurrency(total, currentCurrency) + '</span></div>';

  } else {
    // Generic fallback
    totals = { subtotal: 0, vat: 0, total: 0 };
    document.getElementById('result').innerHTML = '<div class="result-row"><span>Configure calculator for this platform</span><span>KES 0</span></div>';
  }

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
}