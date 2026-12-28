/**
 * Cloudflare Pages Function: /api/chat
 * Proxies POST requests to NVIDIA NIM / OpenRouter LLM endpoints server-side.
 * Explicitly forces stream=false and robustly parses SSE data chunks if returned.
 */
export async function onRequestPost(context) {
  try {
    const { request } = context;
    const body = await request.json();
    const { endpoint, apiKey, payload, customHeaders, method } = body;

    const targetEndpoint = endpoint || 'https://integrate.api.nvidia.com/v1/chat/completions';
    const isRenderApi = targetEndpoint.startsWith('https://global-auditor-api.onrender.com');
    const httpMethod = (method || (targetEndpoint.includes('/models') || targetEndpoint.includes('/health') ? 'GET' : 'POST')).toUpperCase();
    const isGet = httpMethod === 'GET' || httpMethod === 'HEAD';

    if (!apiKey && !isRenderApi) {
      return new Response(JSON.stringify({ error: 'API key is required' }), {
        status: 400,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-key'
        }
      });
    }

    // Explicitly set stream to false for LLM chat completions
    if (payload && !isRenderApi && !isGet) {
      payload.stream = false;
    }

    const fetchHeaders = {
      'Content-Type': 'application/json'
    };
    if (apiKey) {
      fetchHeaders['Authorization'] = `Bearer ${apiKey}`;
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
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-admin-key'
        }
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
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
      }
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message || 'Proxy internal error' }), {
      status: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
      }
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
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
      }
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
      }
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
