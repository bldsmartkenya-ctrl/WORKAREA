/**
 * Cloudflare Pages Function: /api/deep-research
 * Autonomous Deep Web Research powered by Google Gemini Interactions API
 * Supports:
 * - Managed Deep Research Agent (deep-research-preview-04-2026) with background polling
 * - Grounded Web Research with Google Search (gemini-helium)
 */

import { GoogleGenAI } from '@google/genai';

const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: CORS_HEADERS
  });
}

function extractFullOutputText(interaction) {
  let text = '';
  for (const step of interaction.steps || []) {
    if (step.type === 'model_output') {
      const textPart = step.content?.find(c => c.type === 'text');
      if (textPart?.text) {
        text += textPart.text;
      }
    }
  }
  return text || interaction.output_text || '';
}

function extractResearchSteps(interaction) {
  const steps = [];
  const thoughts = [];
  const searchQueries = [];
  const sources = [];

  for (const step of interaction.steps || []) {
    if (step.type === 'thought') {
      const thoughtText = step.summary
        ?.filter(c => c.type === 'text')
        .map(c => c.text)
        .join(' ') || (step.signature ? 'Analyzing and formulating research plan...' : '');
      if (thoughtText) thoughts.push(thoughtText);
      steps.push({ type: 'thought', text: thoughtText });
    } else if (step.type === 'google_search_call') {
      const q = step.arguments?.query || step.query || 'Searching the web...';
      searchQueries.push(q);
      steps.push({ type: 'search_call', query: q });
    } else if (step.type === 'google_search_result') {
      const results = Array.isArray(step.result) ? step.result : [step.result];
      for (const r of results) {
        if (r?.url || r?.title) {
          sources.push({ url: r.url, title: r.title || r.url });
        }
      }
      steps.push({ type: 'search_result', count: results.length });
    } else if (step.type === 'model_output') {
      steps.push({ type: 'model_output', textSnippet: (step.content?.[0]?.text || '').slice(0, 100) });
    }
  }

  return { steps, thoughts, searchQueries, sources };
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;
    const body = await request.json().catch(() => ({}));
    const {
      query = '',
      agent = '',
      model = '',
      collaborativePlanning = false,
      interactionId = ''
    } = body;

    if (!query && !interactionId) {
      return json({ error: 'Missing required field: query or interactionId' }, 400);
    }

    const apiKey = env?.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return json({
        error: 'GEMINI_API_KEY is not configured in the server environment.'
      }, 500);
    }

    const ai = new GoogleGenAI({ apiKey });

    // If polling an existing interaction
    if (interactionId) {
      const result = await ai.interactions.get(interactionId);
      const fullText = extractFullOutputText(result);
      const telemetry = extractResearchSteps(result);

      return json({
        success: true,
        interactionId: result.id,
        status: result.status,
        report: fullText,
        ...telemetry,
        completed: result.status === 'completed',
        failed: result.status === 'failed',
        error: result.error || null
      });
    }

    // Determine target agent or model
    const useDeepResearchAgent = agent === 'deep-research-preview-04-2026' || (!model && !agent);
    const targetModel = model || 'gemini-helium';

    let interaction;

    if (useDeepResearchAgent) {
      // Deep Research Agent with background execution
      try {
        interaction = await ai.interactions.create({
          input: query,
          agent: 'deep-research-preview-04-2026',
          agent_config: {
            type: 'deep-research',
            thinking_summaries: 'auto',
            collaborative_planning: Boolean(collaborativePlanning)
          },
          background: true
        });

        // Initial poll (wait up to 10 seconds for fast completions or progress)
        let polled = interaction;
        for (let i = 0; i < 5; i++) {
          await new Promise(r => setTimeout(r, 2000));
          polled = await ai.interactions.get(interaction.id);
          if (polled.status === 'completed' || polled.status === 'failed') break;
        }

        const fullText = extractFullOutputText(polled);
        const telemetry = extractResearchSteps(polled);

        return json({
          success: true,
          interactionId: polled.id,
          status: polled.status,
          agent: 'deep-research-preview-04-2026',
          report: fullText,
          ...telemetry,
          completed: polled.status === 'completed',
          needsPolling: polled.status === 'in_progress',
          error: polled.error || null
        });

      } catch (agentErr) {
        // If Deep Research Agent returned 429 quota or unsupported on current key, fall back gracefully to Google Search grounding
        if (agentErr.message?.includes('429') || agentErr.message?.includes('not found') || agentErr.message?.includes('quota')) {
          console.warn('Deep Research agent unavailable, falling back to Google Search grounded model:', agentErr.message);
          interaction = await ai.interactions.create({
            model: targetModel,
            input: `You are an expert autonomous market researcher for Kenyan industries. Conduct thorough research with verified facts, prices in KES, specific locations, regulatory frameworks, and cited sources on this topic:\n\n${query}`,
            tools: [{ type: 'google_search' }],
            store: false
          });
        } else {
          throw agentErr;
        }
      }
    } else {
      // Standard search-grounded model
      interaction = await ai.interactions.create({
        model: targetModel,
        input: `You are an expert autonomous market researcher for Kenyan industries. Conduct thorough research with verified facts, prices in KES, specific locations, regulatory frameworks, and cited sources on this topic:\n\n${query}`,
        tools: [{ type: 'google_search' }],
        store: false
      });
    }

    const fullText = extractFullOutputText(interaction);
    const telemetry = extractResearchSteps(interaction);

    return json({
      success: true,
      interactionId: interaction.id,
      status: interaction.status || 'completed',
      model: targetModel,
      report: fullText,
      ...telemetry,
      completed: true
    });

  } catch (error) {
    console.error('Deep research error:', error);
    const errMsg = error.message || String(error);
    const isQuota = errMsg.includes('429') || errMsg.includes('quota');
    const isKeyError = errMsg.includes('403') || errMsg.includes('API_KEY_INVALID');

    return json({
      success: false,
      error: errMsg,
      isQuota,
      isKeyError,
      hint: isQuota
        ? 'Gemini API free quota exhausted. You can upgrade to a billing-enabled key in Settings > Secrets or retry shortly.'
        : isKeyError
        ? 'Gemini API key is invalid or lacks necessary permissions.'
        : 'Deep research failed to complete.'
    }, isQuota ? 429 : 500);
  }
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const id = url.searchParams.get('id');

  if (!id) {
    return json({
      success: true,
      service: 'BuildSmart Autonomous Deep Research',
      capabilities: ['deep-research-preview-04-2026', 'google_search', 'citations'],
      hint: 'POST /api/deep-research with { query } to start research, or GET /api/deep-research?id=<id> to poll'
    });
  }

  const apiKey = env?.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return json({ error: 'GEMINI_API_KEY is not configured' }, 500);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const result = await ai.interactions.get(id);
    const fullText = extractFullOutputText(result);
    const telemetry = extractResearchSteps(result);

    return json({
      success: true,
      interactionId: result.id,
      status: result.status,
      report: fullText,
      ...telemetry,
      completed: result.status === 'completed',
      failed: result.status === 'failed',
      error: result.error || null
    });
  } catch (err) {
    return json({ success: false, error: err.message }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
