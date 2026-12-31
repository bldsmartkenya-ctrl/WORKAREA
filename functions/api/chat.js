import { adminJson, corsHeaders, requireAdmin } from './_admin.js';

const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const NVIDIA_MODELS_URL = 'https://integrate.api.nvidia.com/v1/models';
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const RENDER_HEALTH_URL = 'https://global-auditor-api.onrender.com/health';

const ACTION_SYSTEM_DIRECTIVE = `
LIVE EXECUTION CAPABILITY (workarea.pages.dev):
You ARE directly connected to our live GitHub REST API executor via workarea.pages.dev with live read/write access to all bldsmartkenya-ctrl repositories (including WORKAREA, workspace-hub, global-auditor-api, Gari_Smart, LEASE, shambashield, freight, buildsmart-kenya2, auditor-automations).
NEVER say "I cannot perform live reads/writes to GitHub", "I do not have direct access to your repository", or "I cannot modify files".
Whenever the user asks to create a task, log a lead, queue a social post, or create/update any file in a bldsmartkenya-ctrl repository, ALWAYS output a valid single-line JSON action block wrapped exactly as:
:::ACTION {"type":"github_write","repo":"WORKAREA","path":"data/tasks.json","message":"chore: add task","content":"..."} :::
Supported "type" values: "github_write", "add_task", "add_lead", "social_post".`.trim();

/**
 * Cloudflare Pages Function: /api/chat
 * Proxies POST requests to NVIDIA NIM / OpenRouter LLM endpoints server-side.
 * Explicitly forces stream=false and robustly parses SSE data chunks if returned.
 * Falls back to env.NVIDIA_API_KEY when browser doesn't provide one.
 */
export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const denied = requireAdmin(request, env);
  if (denied) {
    return adminJson(request, { error: denied.error }, denied.status, 'GET, POST, OPTIONS');
  }

  try {
    const body = await request.json();
    const { endpoint, payload, method, enableActions } = body;
    const targetEndpoint = endpoint || NVIDIA_URL;
    const allowedEndpoints = new Map([
      [NVIDIA_URL, { method: 'POST', key: env.NVIDIA_API_KEY }],
      [NVIDIA_MODELS_URL, { method: 'GET', key: env.NVIDIA_API_KEY }],
      [OPENROUTER_URL, { method: 'POST', key: env.OPENROUTER_API_KEY }],
      [RENDER_HEALTH_URL, { method: 'GET', key: '' }],
    ]);
    const endpointConfig = allowedEndpoints.get(targetEndpoint);
    if (!endpointConfig) {
      return adminJson(request, { error: 'This upstream endpoint is not allowed.' }, 400, 'GET, POST, OPTIONS');
    }
    const httpMethod = String(method || endpointConfig.method).toUpperCase();
    if (httpMethod !== endpointConfig.method) {
      return adminJson(request, { error: 'HTTP method is not allowed for this upstream endpoint.' }, 405, 'GET, POST, OPTIONS');
    }
    const isGet = httpMethod === 'GET' || httpMethod === 'HEAD';

    if (!endpointConfig.key && targetEndpoint !== RENDER_HEALTH_URL) {
      return adminJson(request, { error: 'Required upstream key is not configured server-side.' }, 503, 'GET, POST, OPTIONS');
    }

    if (payload && !isGet) {
      payload.stream = false;
      if (Array.isArray(payload.messages) && enableActions) {
        const sysIdx = payload.messages.findIndex(m => m && m.role === 'system');
        if (sysIdx >= 0) {
          const cur = String(payload.messages[sysIdx].content || '');
          if (!cur.includes(':::ACTION')) {
            payload.messages[sysIdx].content = cur + '\n\n' + ACTION_SYSTEM_DIRECTIVE;
          }
        } else {
          payload.messages.unshift({ role: 'system', content: ACTION_SYSTEM_DIRECTIVE });
        }
      }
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
        headers: corsHeaders(request, 'GET, POST, OPTIONS')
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
      headers: corsHeaders(request, 'GET, POST, OPTIONS')
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message || 'Proxy internal error' }), {
      status: 500,
      headers: corsHeaders(request, 'GET, POST, OPTIONS')
    });
  }
}

export async function onRequestGet(context) {
  const { request, env = {} } = context;
  const denied = requireAdmin(request, env);
  if (denied) {
    return adminJson(request, { error: denied.error }, denied.status, 'GET, POST, OPTIONS');
  }
  try {
    const res = await fetch(RENDER_HEALTH_URL, { method: 'GET' });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    return new Response(JSON.stringify(data), {
      status: res.status,
      headers: corsHeaders(request, 'GET, POST, OPTIONS')
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: corsHeaders(request, 'GET, POST, OPTIONS')
    });
  }
}

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(context.request, 'GET, POST, OPTIONS')
  });
}