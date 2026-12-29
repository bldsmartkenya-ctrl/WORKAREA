const CORS_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-key'
};

// Default model when none provided - fast, active, good for drafting
const DEFAULT_MODEL = 'meta/llama-3.3-70b-instruct';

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
  try {
    const { request, env } = context;
    const body = await request.json();
    const { endpoint, apiKey, payload, customHeaders, method, enableActions } = body;

    // Use server-side env key if browser doesn't provide one
    const effectiveApiKey = apiKey || env?.NVIDIA_API_KEY;
    const targetEndpoint = endpoint || 'https://integrate.api.nvidia.com/v1/chat/completions';
    const isRenderApi = targetEndpoint.startsWith('https://global-auditor-api.onrender.com');
    const httpMethod = (method || (targetEndpoint.includes('/models') || targetEndpoint.includes('/health') ? 'GET' : 'POST')).toUpperCase();
    const isGet = httpMethod === 'GET' || httpMethod === 'HEAD';

    if (!effectiveApiKey && !isRenderApi) {
      return new Response(JSON.stringify({ error: 'API key is required (provide in request or set NVIDIA_API_KEY env)' }), {
        status: 400,
        headers: CORS_HEADERS
      });
    }

    // Ensure payload has a model - use fast active default if none provided
    if (payload && !isRenderApi && !isGet) {
      payload.stream = false;
      if (!payload.model) {
        payload.model = DEFAULT_MODEL;
      }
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
    if (effectiveApiKey) {
      fetchHeaders['Authorization'] = `Bearer ${effectiveApiKey}`;
    }
    if (customHeaders && typeof customHeaders === 'object') {
      for (const [k, v] of Object.entries(customHeaders)) {
        if (v !== undefined && v !== null && v !== '') {
          fetchHeaders[k] = String(v);
        }
      }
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
        headers: CORS_HEADERS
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
      headers: CORS_HEADERS
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message || 'Proxy internal error' }), {
      status: 500,
      headers: CORS_HEADERS
    });
  }
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const endpoint = url.searchParams.get('endpoint') || 'https://global-auditor-api.onrender.com/health';
  try {
    const res = await fetch(endpoint, { method: 'GET' });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    return new Response(JSON.stringify(data), {
      status: res.status,
      headers: CORS_HEADERS
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: CORS_HEADERS
    });
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-key'
    }
  });
}