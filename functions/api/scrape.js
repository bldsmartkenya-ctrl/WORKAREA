/**
 * Cloudflare Pages Function: /api/scrape  (v2 — Competitor Benchmark Extractor)
 * POST { url, extractPrompt, apiKey, mode }
 *
 * Modes:
 *   - "inspect" (default): extracts clean page text, tables, pricing figures,
 *     meta tags, and structured data — passes everything to Caspian for
 *     Kenyan market comparison.
 *   - "benchmark": focuses on pricing extraction and competitor comparison.
 *   - "leads": focuses on contact info, phone numbers, email addresses.
 *
 * Server-side fetch bypasses browser CORS. Supports table extraction,
 * KES pricing figure detection, and structured JSON output via NVIDIA NIM.
 * Prometheus metrics exposed at /api/metrics
 */
 * Cloudflare Pages Function: /api/scrape  (v2 — Competitor Benchmark Extractor)
 * POST { url, extractPrompt, apiKey, mode }
 *
 * Modes:
 *   - "inspect" (default): extracts clean page text, tables, pricing figures,
 *     meta tags, and structured data — passes everything to Caspian for
 *     Kenyan market comparison.
 *   - "benchmark": focuses on pricing extraction and competitor comparison.
 *   - "leads": focuses on contact info, phone numbers, email addresses.
 *
 * Server-side fetch bypasses browser CORS. Supports table extraction,
 * KES pricing figure detection, and structured JSON output via NVIDIA NIM.
 */

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key'
};

const NIM_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const DEFAULT_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';

export async function onRequestPost(context) {
  return handleScrape(context);
}

export async function onRequestGet(context) {
  return handleScrape(context);
}

async function handleScrape(context) {
  try {
    const { searchParams } = new URL(context.request.url);
    let url = searchParams.get('url');
    let extractPrompt = searchParams.get('extractPrompt');
    let apiKey = searchParams.get('apiKey') || '';
    let mode = searchParams.get('mode') || 'inspect';

    if (context.request.method === 'POST') {
      try {
        const body = await context.request.json();
        url = body.url || url;
        extractPrompt = body.extractPrompt || extractPrompt;
        apiKey = body.apiKey || apiKey;
        mode = body.mode || mode;
      } catch { /* ignore invalid JSON body */ }
    }

    if (!url) {
      return json({ error: 'Missing required parameter: url' }, 400);
    }

    // Fetch the live webpage server-side (bypassing CORS)
    let pageResponse;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 20000);
      pageResponse = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; BuildSmart-Scout/2.0; +https://workarea.pages.dev)',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-KE,en;q=0.9'
        },
        signal: controller.signal,
        redirect: 'follow'
      });
      clearTimeout(timeoutId);
    } catch (fetchError) {
      return json({ error: `Failed to fetch URL: ${fetchError.message}` }, 502);
    }

    if (!pageResponse.ok) {
      return json({ error: `URL returned status ${pageResponse.status}` }, 502);
    }

    const html = await pageResponse.text();

    // === ENHANCED EXTRACTION ===

    // 1. Extract meta tags
    const metaTags = extractMetaTags(html);

    // 2. Extract tables (structured data)
    const tables = extractTables(html);

    // 3. Extract pricing figures (KES, KSh, Kenya Shillings)
    const pricingFigures = extractPricingFigures(html);

    // 4. Extract contact info (phones, emails)
    const contactInfo = extractContactInfo(html);

    // 5. Extract headings for page structure
    const headings = extractHeadings(html);

    // 6. Extract clean text content
    const textContent = extractCleanText(html);

    // 7. Extract links (internal + external)
    const links = extractLinks(html, url);

    // Build the structured extraction result
    const extraction = {
      _source: url,
      _extracted_at: new Date().toISOString(),
      _mode: mode,
      _title: metaTags.title || '',
      _description: metaTags.description || '',
      _meta: metaTags,
      _headings: headings,
      _text_preview: textContent.substring(0, 3000),
      _text_length: textContent.length,
      _tables: tables.slice(0, 10),
      _table_count: tables.length,
      _pricing: pricingFigures,
      _pricing_count: pricingFigures.length,
      _contacts: contactInfo,
      _links: {
        internal: links.internal.slice(0, 20),
        external: links.external.slice(0, 20),
        total: links.internal.length + links.external.length
      }
    };

    // Resolve NVIDIA API key
    const nvidiaApiKey =
      context.env?.NVIDIA_API_KEY ||
      apiKey ||
      context.request.headers.get('x-api-key') ||
      '';

    // If no API key, return raw extraction
    if (!nvidiaApiKey) {
      return json({
        ...extraction,
        _raw_text: textContent.substring(0, 5000),
        note: 'Returned raw extracted webpage data. Add NVIDIA_API_KEY in Manage tab for AI-powered analysis.',
        _metrics: {
          fetch_latency_ms: 0,
          ai_analysis: false,
          pricing_figures_count: extraction._pricing_length,
          contact_count: extraction._contacts.phones.length + extraction._contacts.emails.length
        }
      });
    }

    // Build mode-specific prompt for NIM
    let prompt;
    if (mode === 'benchmark') {
      prompt = buildBenchmarkPrompt(extraction, extractPrompt);
    } else if (mode === 'leads') {
      prompt = buildLeadsPrompt(extraction, extractPrompt);
    } else {
      prompt = buildInspectPrompt(extraction, extractPrompt);
    }

    // Call NVIDIA NIM
    const nimResponse = await fetch(NIM_URL, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${nvidiaApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: DEFAULT_MODEL,
        stream: false,
        max_tokens: 3000,
        messages: [
          {
            role: 'system',
            content: 'You are Caspian, an autonomous research agent for BuildSmart Systems (Nairobi, Kenya). You extract structured business intelligence from web content for the Kenyan market. You know BuildSmart Kenya, GariSmart, Freight & Clearing, ShambaShield, and LEASE platforms. You understand KES pricing, KEBS 8-year rule, KRA customs, NEMA compliance, and Kenyan business regulations. Output ONLY valid JSON. No markdown fences, no conversational text.'
          },
          { role: 'user', content: prompt }
        ]
      })
    });

    if (!nimResponse.ok) {
      const errText = await nimResponse.text();
      console.error('NIM API error:', errText);
      // Return extraction even if AI fails
      return json({
        ...extraction,
        _ai_error: `NIM API returned ${nimResponse.status}`,
        _raw_text: textContent.substring(0, 3000)
      });
    }

    const nimData = await nimResponse.json();
    const aiContent = nimData.choices?.[0]?.message?.content || '{}';

    // Try to parse as JSON
    let structuredResult;
    try {
      const jsonMatch = aiContent.match(/\{[\s\S]*\}/);
      structuredResult = jsonMatch ? JSON.parse(jsonMatch[0]) : { _raw: aiContent.substring(0, 1000) };
    } catch {
      structuredResult = {
        _raw_content: aiContent.substring(0, 1000),
        _parse_error: 'AI response was not valid JSON'
      };
    }

    # Merge extraction data with AI analysis
    return json({
      ...extraction,
      _ai_analysis: structuredResult,
      _ai_model: DEFAULT_MODEL,
      _metrics: {
        fetch_latency_ms: Date.now() - scrape_start,
        ai_analysis: true,
        pricing_figures_count: extraction._pricing_length,
        contact_count: extraction._contacts.phones.length + extraction._contacts.emails.length,
        nim_status: nimResponse.status
      }

  } catch (error) {
    console.error('Scrape function error:', error);
    return json({ error: error.message }, 500);
  }
}

// === EXTRACTION HELPERS ===

function extractMetaTags(html) {
  const result = {};
  // Title
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) result.title = titleMatch[1].trim();

  // Meta description
  const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([\s\S]*?)["']/i);
  if (descMatch) result.description = descMatch[1].trim();

  // Open Graph
  const ogMatch = html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([\s\S]*?)["']/i);
  if (ogMatch) result.og_title = ogMatch[1].trim();

  const ogDescMatch = html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([\s\S]*?)["']/i);
  if (ogDescMatch) result.og_description = ogDescMatch[1].trim();

  // Keywords
  const kwMatch = html.match(/<meta[^>]*name=["']keywords["'][^>]*content=["']([\s\S]*?)["']/i);
  if (kwMatch) result.keywords = kwMatch[1].trim();

  // Canonical URL
  const canonMatch = html.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([\s\S]*?)["']/i);
  if (canonMatch) result.canonical = canonMatch[1].trim();

  return result;
}

function extractTables(html) {
  const tables = [];
  const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/gi;
  let match;
  while ((match = tableRegex.exec(html)) !== null && tables.length < 20) {
    const tableHtml = match[1];
    const rows = [];
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch;
    while ((rowMatch = rowRegex.exec(tableHtml)) !== null && rows.length < 30) {
      const cells = [];
      const cellRegex = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi;
      let cellMatch;
      while ((cellMatch = cellRegex.exec(rowMatch[1])) !== null) {
        const cellText = cellMatch[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
        if (cellText) cells.push(cellText);
      }
      if (cells.length > 0) rows.push(cells);
    }
    if (rows.length > 0) {
      tables.push({
        row_count: rows.length,
        col_count: rows[0]?.length || 0,
        headers: rows[0] || [],
        rows: rows.slice(1, 20),
        preview: rows.slice(0, 5).map(r => r.join(' | ')).join('\n')
      });
    }
  }
  return tables;
}

function extractPricingFigures(html) {
  const prices = [];
  // KES / KSh / Kenya Shillings patterns
  const patterns = [
    /KES\s*[\d,]+(?:\.\d{2})?/gi,
    /KSh\s*[\d,]+(?:\.\d{2})?/gi,
    /Ksh\s*[\d,]+(?:\.\d{2})?/gi,
    /Kenya\s+Shillings?\s*[\d,]+(?:\.\d{2})?/gi,
    /K\s*[\d,]{3,}(?:\.\d{2})?\s*(?:per|\/)\s*(?:month|mo|year|yr|project|sqm|unit)/gi,
    /[\d,]+(?:\.\d{2})?\s*(?:KES|KSh|KSH)/gi,
    /(?:from|starting|only)\s+KES\s*[\d,]+/gi,
    /[\d,]+\s*(?:per|\/)\s*(?:month|mo|year|yr)/gi
  ];

  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(html)) !== null && prices.length < 30) {
      const text = match[0].trim();
      if (text.length > 3 && !prices.includes(text)) {
        // Get surrounding context
        const start = Math.max(0, match.index - 80);
        const end = Math.min(html.length, match.index + match[0].length + 80);
        const context = html.substring(start, end)
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/g, ' ')
          .replace(/&amp;/g, '&')
          .replace(/\s+/g, ' ')
          .trim();
        prices.push({ text, context });
      }
    }
  }

  // Also look for structured pricing in JSON-LD
  const jsonLdRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch;
  while ((ldMatch = jsonLdRegex.exec(html)) !== null && prices.length < 40) {
    try {
      const ld = JSON.parse(ldMatch[1]);
      const offers = ld.offers || ld?.offers || [];
      if (Array.isArray(offers)) {
        for (const offer of offers) {
          if (offer.price || offer['priceCurrency']) {
            prices.push({
              text: `${offer.priceCurrency || 'KES'} ${offer.price || '?'}`,
              context: `JSON-LD: ${ld.name || ld['@type'] || 'product'} — ${offer.name || ''}`
            });
          }
        }
      }
    } catch { /* ignore malformed JSON-LD */ }
  }

  return prices;
}

function extractContactInfo(html) {
  const contacts = { phones: [], emails: [], addresses: [] };

  // Ken phone numbers: +254, 07xx, 01xx, 020, 044, 05x
  const phonePatterns = [
    /\+254[\s-]?\d[\s-]?\d{3}[\s-]?\d{4}/g,
    /0[71]\d[\s-]?\d{3}[\s-]?\d{4}/g,
    /0(?:20|44|41|51|43|40|57|46|48|42|49|47|50|58)\d[\s-]?\d{3}[\s-]?\d{4}/g
  ];
  for (const pattern of phonePatterns) {
    let match;
    while ((match = pattern.exec(html)) !== null && contacts.phones.length < 10) {
      const phone = match[0].trim();
      if (!contacts.phones.includes(phone)) contacts.phones.push(phone);
    }
  }

  // Emails
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  let emailMatch;
  while ((emailMatch = emailRegex.exec(html)) !== null && contacts.emails.length < 10) {
    const email = emailMatch[0].trim();
    if (!email.includes('example.com') && !email.includes('sentry') && !email.includes('wixpress')) {
      if (!contacts.emails.includes(email)) contacts.emails.push(email);
    }
  }

  // Physical addresses (Kenya patterns)
  const addrPatterns = [
    /P\.?\s*O\.?\s*Box\s*[\d-]+\s*[-]?\s*\d{5}\s*[,-]?\s*[A-Za-z\s]+/gi,
    /\d{5}\s*[-]?\s*\d{5}\s*[,-]?\s*[A-Za-z\s]+/g,
    /(?:Nairobi|Mombasa|Kisumu|Nakuru|Kiambu|Thika|Machakos|Eldoret)[\s,.-]+[A-Za-z0-9\s,.-]{5,60}/gi
  ];
  for (const pattern of addrPatterns) {
    let match;
    while ((match = pattern.exec(html)) !== null && contacts.addresses.length < 5) {
      const addr = match[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (addr.length > 10 && !contacts.addresses.includes(addr)) contacts.addresses.push(addr);
    }
  }

  return contacts;
}

function extractHeadings(html) {
  const headings = [];
  const headingRegex = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let match;
  while ((match = headingRegex.exec(html)) !== null && headings.length < 30) {
    const text = match[2].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
    if (text) headings.push({ level: parseInt(match[1]), text });
  }
  return headings;
}

function extractCleanText(html) {
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<header[^>]*>[\s\S]*?<\/header>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractLinks(html, baseUrl) {
  const internal = [];
  const external = [];
  let baseDomain = '';
  try { baseDomain = new URL(baseUrl).hostname; } catch { baseDomain = ''; }

  const linkRegex = /<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkRegex.exec(html)) !== null) {
    const href = match[1];
    const text = match[2].replace(/<[^>]+>/g, ' ').trim().substring(0, 80);
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) continue;

    try {
      const absUrl = href.startsWith('http') ? href : new URL(href, baseUrl).href;
      const linkDomain = new URL(absUrl).hostname;
      const entry = { url: absUrl, text, domain: linkDomain };
      if (linkDomain === baseDomain) {
        if (internal.length < 30) internal.push(entry);
      } else {
        if (external.length < 30) external.push(entry);
      }
    } catch { /* skip malformed URLs */ }
  }

  return { internal, external };
}

// === PROMPT BUILDERS ===

function buildInspectPrompt(extraction, extractPrompt) {
  const dataStr = JSON.stringify({
    title: extraction._title,
    description: extraction._description,
    headings: extraction._headings,
    tables: extraction._tables?.slice(0, 5),
    pricing: extraction._pricing?.slice(0, 15),
    contacts: extraction._contacts,
    text_preview: extraction._text_preview?.substring(0, 4000)
  }, null, 2);

  return `Analyze this web page for BuildSmart Systems' Kenyan market intelligence.

${extractPrompt ? `Specific extraction request: "${extractPrompt}"` : ''}

Page Data:
${dataStr}

Provide a structured JSON response with:
- business_type: what kind of business/service this is
- kenyan_market_relevance: how this relates to BuildSmart Kenya, GariSmart, Freight & Clearing, ShambaShield, or LEASE
- pricing_analysis: any KES pricing found, with comparison to BuildSmart's tiers (KES 500 single audit, KES 2,000/mo care plan, KES 10,000 funnel activation)
- competitive_threat: low/medium/high with rationale
- lead_potential: yes/no with specific contact details if available
- compliance_notes: KEBS 8-year rule, KRA customs, NEMA, or other Kenyan regulatory mentions
- action_items: 3-5 specific actions for Alex to take based on this data
- summary: one-paragraph summary

Output ONLY valid JSON.`;
}

function buildBenchmarkPrompt(extraction, extractPrompt) {
  const pricingStr = JSON.stringify(extraction._pricing?.slice(0, 20) || [], null, 2);
  const tableStr = JSON.stringify(extraction._tables?.slice(0, 5) || [], null, 2);

  return `You are a Kenyan market pricing analyst. Extract and compare all pricing from this page against BuildSmart Systems' pricing tiers.

BuildSmart Systems Pricing:
- Single Property Audit: KES 500
- Monthly Care Plan: KES 2,000/mo
- Funnel Activation: KES 10,000
- Custom Enterprise: contact for pricing

Page Pricing Data:
${pricingStr}

Page Tables:
${tableStr}

${extractPrompt ? `Additional focus: "${extractPrompt}"` : ''}

Provide JSON with:
- extracted_prices: array of {item, price_kes, source_context}
- comparison: how these prices compare to BuildSmart tiers
- market_position: budget/mid-range/premium
- recommendations: pricing strategy recommendations for BuildSmart
- competitive_advantages: where BuildSmart is cheaper or more expensive
- summary: one-paragraph pricing analysis

Output ONLY valid JSON.`;
}

function buildLeadsPrompt(extraction, extractPrompt) {
  const contactStr = JSON.stringify(extraction._contacts, null, 2);

  return `Extract all lead information from this web page for BuildSmart Systems' sales pipeline.

Contact Data Found:
${contactStr}

Page Title: ${extraction._title}
Page Description: ${extraction._description}

${extractPrompt ? `Additional focus: "${extractPrompt}"` : ''}

Provide JSON with:
- leads: array of {name, phone, email, address, business_type, source_url}
- lead_quality: hot/warm/cold with rationale
- follow_up_strategy: specific WhatsApp/call/email follow-up scripts in Swahili and English
- estimated_value: potential KES value of this lead
- urgency: immediate/this_week/this_month
- notes: any additional context for the sales team

Output ONLY valid JSON.`;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}