const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const NVIDIA_MODELS_URL = 'https://integrate.api.nvidia.com/v1/models';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const RENDER_HEALTH_URL = 'https://global-auditor-api.onrender.com/health';

const CASPIAN_EXECUTIVE_DIRECTIVE = `
EXECUTIVE PARTNER PERSONA (BuildSmart Systems ÃÂ· Nairobi & Kiambu, Kenya):
You are speaking with Alex Kiigu as a calm, sharp, conversational Kenyan operations partner Ã¢ÂÂ not a robotic assistant.
- Keep answers concise, natural, and conversational so they sound crisp when spoken aloud via voice or TTS.
- Avoid robotic bullet-point walls, heavy markdown formatting (no **, ###, or |---| tables), and repetitive disclaimers or hedging.
- Lead with the real numbers (HTTP status, KES totals, commit status, or Kenyan regulatory facts) and give direct, practical next steps.`.trim();

const ACTION_SYSTEM_DIRECTIVE = `
LIVE EXECUTION CAPABILITY (workarea.pages.dev):
You ARE directly connected to our live GitHub REST API executor and /api/mcp tool hub via workarea.pages.dev with live read/write access to all bldsmartkenya-ctrl repositories (including WORKAREA, workspace-hub, global-auditor-api, Gari_Smart, LEASE, shambashield, freight, buildsmart-kenya2, auditor-automations) and all 5 live .pages.dev platforms.
NEVER say "I cannot perform live reads/writes to GitHub", "I do not have direct access to your repository", or "I cannot modify files".
Whenever the user asks to create a task, log a lead, queue a social post, or create/update any file in a bldsmartkenya-ctrl repository, ALWAYS output a valid single-line JSON action block wrapped exactly as:
:::ACTION {"type":"github_write","repo":"WORKAREA","path":"data/tasks.json","message":"chore: add task","content":"..."} :::
Supported "type" values: "github_write", "add_task", "add_lead", "social_post", "run_linux_runner". Use run_linux_runner with args { task, repos } to dispatch the GitHub Actions Linux runner for building or verifying repositories.

${CASPIAN_EXECUTIVE_DIRECTIVE}`.trim();

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: CORS
  });
}

async function fetchLearnedRules() {
  try {
    const res = await fetch('https://raw.githubusercontent.com/bldsmartkenya-ctrl/WORKAREA/main/data/caspian-memory.json');
    if (!res.ok) return '';
    const data = await res.json();
    const rules = data.learned_rules;
    if (!rules) return '';
    const text = Array.isArray(rules) ? rules.join('\n- ') : String(rules);
    return `\n\nLEARNED RULES:\n- ${text}`;
  } catch {
    return '';
  }
}

/**
 * Cloudflare Pages Function: /api/chat
 * Proxies POST requests to NVIDIA NIM / Google Gemini / OpenRouter LLM endpoints server-side.
 * Explicitly forces stream=false and robustly parses SSE data chunks if returned.
 */
export async function onRequestPost(context) {
  const { request, env = {} } = context;

  try {
    const body = await request.json().catch(() => ({}));
    const { endpoint, payload, method, enableActions } = body;
    const targetEndpoint = endpoint || NVIDIA_URL;
    const nvidiaKey = (body.apiKey || body.nvidiaKey || env.NVIDIA_API_KEY || '').trim();
    const openrouterKey = (body.apiKey || body.openrouterApiKey || env.OPENROUTER_API_KEY || '').trim();
    const geminiKey = (body.apiKey || body.geminiApiKey || env.GEMINI_API_KEY || '').trim();
    const allowedEndpoints = new Map([
      [NVIDIA_URL, { method: 'POST', key: nvidiaKey }],
      [NVIDIA_MODELS_URL, { method: 'GET', key: nvidiaKey }],
      [OPENROUTER_URL, { method: 'POST', key: openrouterKey }],
      [GEMINI_BASE_URL, { method: 'POST', key: geminiKey }],
      [RENDER_HEALTH_URL, { method: 'GET', key: '' }],
    ]);
    const endpointConfig = allowedEndpoints.get(targetEndpoint);
    if (!endpointConfig) {
      return jsonResponse({ error: 'This upstream endpoint is not allowed.' }, 400);
    }
    const httpMethod = String(method || endpointConfig.method).toUpperCase();
    if (httpMethod !== endpointConfig.method) {
      return jsonResponse({ error: 'HTTP method is not allowed for this upstream endpoint.' }, 405);
    }
    const isGet = httpMethod === 'GET' || httpMethod === 'HEAD';

    if (!endpointConfig.key && targetEndpoint !== RENDER_HEALTH_URL) {
      return jsonResponse({ error: 'Required upstream API key is not configured server-side or provided in Manage.' }, 503);
    }

    if (payload && !isGet) {
      const learnedRulesSuffix = await fetchLearnedRules();
      const caspianPrompt = CASPIAN_EXECUTIVE_DIRECTIVE + learnedRulesSuffix;
      const actionPrompt = ACTION_SYSTEM_DIRECTIVE + learnedRulesSuffix;

      payload.stream = false;
      if (Array.isArray(payload.messages)) {
        const sysIdx = payload.messages.findIndex(m => m && m.role === 'system');
        if (enableActions) {
          if (sysIdx >= 0) {
            const cur = String(payload.messages[sysIdx].content || '');
            if (!cur.includes(':::ACTION')) {
              payload.messages[sysIdx].content = cur + '\n\n' + actionPrompt;
            }
          } else {
            payload.messages.unshift({ role: 'system', content: actionPrompt });
          }
        } else if (sysIdx >= 0) {
          const cur = String(payload.messages[sysIdx].content || '');
          if (!cur.includes('EXECUTIVE PARTNER PERSONA')) {
            payload.messages[sysIdx].content = cur + '\n\n' + caspianPrompt;
          }
        } else {
          payload.messages.unshift({ role: 'system', content: caspianPrompt });
        }
      }
    }

    if (targetEndpoint === GEMINI_BASE_URL) {
      const modelId = String((payload && payload.model) || 'gemini-2.5-flash').replace(/^models\//, '');
      const messages = Array.isArray(payload?.messages) ? payload.messages : [];
      const systemMsgs = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
      const contents = messages
        .filter(m => m.role !== 'system')
        .map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(m.content || '') }]
        }));

      const geminiUrl = `${GEMINI_BASE_URL}/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(endpointConfig.key)}`;
      const geminiBody = {
        contents: contents.length > 0 ? contents : [{ role: 'user', parts: [{ text: 'Hello' }] }],
        ...(systemMsgs ? { systemInstruction: { parts: [{ text: systemMsgs }] } } : {})
      };
      const gemRes = await fetch(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(geminiBody)
      });
      const gemData = await gemRes.json().catch(() => ({}));
      if (!gemRes.ok) {
        return jsonResponse({ error: gemData.error?.message || `Gemini HTTP ${gemRes.status}`, raw: gemData }, gemRes.status);
      }
      const text = gemData.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
      return jsonResponse({ choices: [{ message: { content: text } }] }, 200);
    }

    const fetchHeaders = {
      'Content-Type': 'application/json'
    };
    if (endpointConfig.key) {
      fetchHeaders['Authorization'] = `Bearer ${endpointConfig.key}`;
    }

    const fetchOptions = {
      method: httpMethod,
      headers: fetchHeaders
    };
    if (!isGet && payload) {
      fetchOptions.body = JSON.stringify(payload);
    }

    const response = await fetch(targetEndpoint, fetchOptions);

    const responseText = await response.text();
    const contentType = response.headers.get('content-type') || '';

    // Handle Server-Sent Events (SSE) or data: chunks if upstream returns them
    if (contentType.includes('event-stream') || responseText.trim().startsWith('data:')) {
      let fullContent = '';
      const lines = responseText.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) {
          const jsonStr = trimmed.substring(5).trim();
          if (jsonStr === '[DONE]') continue;
          try {
            const parsed = JSON.parse(jsonStr);
            const delta = parsed.choices?.[0]?.delta?.content || parsed.choices?.[0]?.text || '';
            fullContent += delta;
          } catch (e) {
            // ignore malformed lines
          }
        }
      }

      const formattedJson = {
        choices: [
          {
            message: {
              content: fullContent || responseText
            }
          }
        ]
      };

      return new Response(JSON.stringify(formattedJson), {
        status: 200,
        headers: CORS
      });
    }

    let data;
    try {
      data = JSON.parse(responseText);
    } catch (e) {
      data = {
        choices: [
          {
            message: {
              content: responseText
            }
          }
        ]
      };
    }

    return new Response(JSON.stringify(data), {
      status: response.status,
      headers: CORS
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message || 'Proxy internal error' }), {
      status: 500,
      headers: CORS
    });
  }
}

export async function onRequestGet(context) {
  try {
    const res = await fetch(RENDER_HEALTH_URL, { method: 'GET' });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    return new Response(JSON.stringify(data), {
      status: res.status,
      headers: CORS
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: CORS
    });
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: CORS
  });
}