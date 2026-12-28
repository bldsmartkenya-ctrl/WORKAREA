/**
 * Cloudflare Pages Function: /api/scrape
 * Accepts { url, extractPrompt }, fetches live public webpage text server-side,
 * passes the extracted content to NVIDIA NIM, returns structured insights.
 * 
 * This bypasses browser CORS by fetching the page on the server.
 * Wire this into Scout and Cloud Terminal (inspect: <url>) so you can paste
 * any Kenyan directory, competitor calculator, or tender page from your phone
 * and have Scout extract actionable leads or benchmark data in seconds.
 */

export async function onRequestPost(context) {
  return handleScrape(context);
}

export async function onRequestGet(context) {
  return handleScrape(context);
}

async function handleScrape(context) {
  const corsHeaders = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-api-key'
  };

  try {
    const { searchParams } = new URL(context.request.url);
    let url = searchParams.get('url');
    let extractPrompt = searchParams.get('extractPrompt');
    let bodyApiKey = '';

    if (context.request.method === 'POST') {
      try {
        const body = await context.request.json();
        url = body.url || url;
        extractPrompt = body.extractPrompt || extractPrompt;
        bodyApiKey = body.apiKey || '';
      } catch (e) {
        // ignore invalid JSON body
      }
    }

    if (!url) {
      return new Response(
        JSON.stringify({ error: 'Missing required parameter: url' }),
        { status: 400, headers: corsHeaders }
      );
    }

    // Fetch the live webpage server-side (bypassing CORS)
    let pageResponse;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);
      pageResponse = await fetch(url, {
        headers: {
          'User-Agent': 'BuildSmart-Systems-Scout/1.0 (compatible; research-bot)'
        },
        signal: controller.signal
      });
      clearTimeout(timeoutId);
    } catch (fetchError) {
      return new Response(
        JSON.stringify({ error: `Failed to fetch URL: ${fetchError.message}` }),
        { status: 502, headers: corsHeaders }
      );
    }

    if (!pageResponse.ok) {
      return new Response(
        JSON.stringify({ error: `URL returned status ${pageResponse.status}` }),
        { status: 502, headers: corsHeaders }
      );
    }

    // Extract text content from the page
    const html = await pageResponse.text();

    // Simple text extraction - remove scripts, styles, and nav elements
    const textContent = html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ') // Remove scripts
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ') // Remove styles
      .replace(/<[^>]+>/g, ' ') // Remove remaining tags
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' ') // Normalize whitespace
      .trim();

    // Limit content size to avoid exceeding token limits
    const maxLength = 8000;
    const contentToAnalyze = textContent.length > maxLength ? 
      textContent.substring(0, maxLength) + '...' : 
      textContent;

    if (contentToAnalyze.length < 50) {
      return new Response(
        JSON.stringify({ error: 'Could not extract meaningful content from the URL' }),
        { status: 400, headers: corsHeaders }
      );
    }

    // Build the prompt for NVIDIA NIM
    let prompt;
    if (extractPrompt) {
      prompt = `You are Scout for BuildSmart Systems. Extract and structure the following web content for business insights. 
      
      Extract Prompt: "${extractPrompt}"
      
      Web Content:
      ${contentToAnalyze}
      
      Provide a structured JSON response with relevant business insights, pricing data, lead information, or compliance details relevant to BuildSmart Systems' 5 platforms (BuildSmart Kenya, GariSmart, Freight & Clearing, ShambaShield, LeaseShield). Focus on KES pricing, Kenyan regulatory compliance, and actionable lead data. Output as valid JSON only.`;

    } else {
      prompt = `You are Scout for BuildSmart Systems. Extract and structure the following web content for business insights.
      
      Web Content:
      ${contentToAnalyze}
      
      Provide a structured JSON response with: 
      - detected platform (from: BuildSmart Kenya, GariSmart, Freight & Clearing, ShambaShield, LeaseShield)
      - key business information (pricing, services, compliance, contact details)
      - lead potential (yes/no with brief rationale)
      - KES pricing if applicable
      - Kenyan regulatory notes (KEBS 8-year rule, KRA customs, etc.)
      
      Output as valid JSON only.`;

    }

    const nvidiaApiKey =
      context.env?.NVIDIA_API_KEY ||
      (typeof process !== 'undefined' ? process.env?.NVIDIA_API_KEY : '') ||
      bodyApiKey ||
      context.request.headers.get('x-api-key') ||
      '';

    if (!nvidiaApiKey) {
      return new Response(
        JSON.stringify({
          _source: url,
          _extracted_at: new Date().toISOString(),
          raw_text_preview: contentToAnalyze.substring(0, 1200),
          note: 'Returned raw extracted webpage text (add NVIDIA_API_KEY to analyze with AI).'
        }),
        { status: 200, headers: corsHeaders }
      );
    }

    // Call NVIDIA NIM
    const nimResponse = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${nvidiaApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        stream: false,
        messages: [
          {
            role: 'system',
            content: 'You are Scout, an autonomous research agent for BuildSmart Systems. Extract structured business intelligence from web content. Output ONLY valid JSON. No conversational text, no markdown fences.'
          },
          { role: 'user', content: prompt }
        ]
      })
    });

    if (!nimResponse.ok) {
      const errText = await nimResponse.text();
      console.error('NIM API error:', errText);
      return new Response(
        JSON.stringify({ error: `NIM API error: ${nimResponse.status}` }),
        { status: 502, headers: corsHeaders }
      );
    }

    const nimData = await nimResponse.json();
    const aiContent = nimData.choices?.[0]?.message?.content || '{}';

    // Try to parse as JSON, wrap in standard format if valid
    let structuredResult;
    try {
      structuredResult = JSON.parse(aiContent);
      // Ensure it has a source field
      if (structuredResult && typeof structuredResult === 'object') {
        structuredResult._source = url;
        structuredResult._extracted_at = new Date().toISOString();
      }
    } catch (e) {
      // If not valid JSON, wrap the raw content
      structuredResult = {
        _raw_content: aiContent.substring(0, 500),
        _source: url,
        _extracted_at: new Date().toISOString(),
        _parse_error: 'AI response was not valid JSON'
      };
    }

    return new Response(
      JSON.stringify(structuredResult),
      { status: 200, headers: corsHeaders }
    );

  } catch (error) {
    console.error('❌ Scrape function error:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: corsHeaders }
    );
  }
}

export async function onRequestOptions(context) {
  // Handle CORS preflight requests
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    }
  });
}