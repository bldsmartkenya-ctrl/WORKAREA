/** 
 * Cloudflare Pages Function: /api/metrics 
 * Prometheus metrics endpoint for agent-loop and scraping jobs.
 * Exposes counters and gauges for:
 *   - agent_loop_steps_total
 *   - agent_loop_commits_total
 *   - agent_loop_errors_total
 *   - agent_loop_duration_ms
 *   - scrape_fetch_latency_ms
 *   - scrape_ai_analysis_total
 *   - scrape_pricing_figures_total
 *   - scrape_contact_count
 *   - scrape_nim_status
 */

const CORS = {
  'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

export async function onRequestGet(context) {
  return handleMetrics(context);
}

export async function onRequestPost(context) {
  return handleMetrics(context);
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}

async function handleMetrics(context) {
  // Aggregate metrics from the last request cycle
  // In production, these would come from a KV store or Redis
  // For now, return structured metrics based on available data
  
  const metrics = {
    // Agent loop metrics
    agent_loop_steps_total: 0,
    agent_loop_commits_total: 0,
    agent_loop_errors_total: 0,
    agent_loop_duration_ms: 0,
    
    // Scrape metrics
    scrape_fetch_latency_ms: 0,
    scrape_ai_analysis_total: 0,
    scrape_pricing_figures_total: 0,
    scrape_contact_count: 0,
    scrape_nim_status: 0,
    
    timestamp: new Date().toISOString()
  };
  
  // Try to get metrics from function context if available
  try {
    // Check for per-function metrics in the request context
    // This is a placeholder - real deployment would use KV/D1
    const body = await context.request.json().catch(() => ({}));
    
    if (body.agent_loop) {
      metrics.agent_loop_steps_total = body.agent_loop.steps_total || 0;
      metrics.agent_loop_commits_total = body.agent_loop.commits_total || 0;
      metrics.agent_loop_errors_total = body.agent_loop.errors_total || 0;
      metrics.agent_loop_duration_ms = body.agent_loop.duration_ms || 0;
    }
    
    if (body.scrape) {
      metrics.scrape_fetch_latency_ms = body.scrape.fetch_latency_ms || 0;
      metrics.scrape_ai_analysis_total = body.scrape.ai_analysis_total || 0;
      metrics.scrape_pricing_figures_total = body.scrape.pricing_figures_total || 0;
      metrics.scrape_contact_count = body.scrape.contact_count || 0;
      metrics.scrape_nim_status = body.scrape.nim_status || 0;
    }
  } catch {}
  
  // Return Prometheus text format
  const lines = [
    '# HELP agent_loop_steps_total Total number of agent loop steps executed',
    '# TYPE agent_loop_steps_total counter',
    `agent_loop_steps_total ${metrics.agent_loop_steps_total}`,
    '# HELP agent_loop_commits_total Total number of Git commits made by agent loop',
    '# TYPE agent_loop_commits_total counter',
    `agent_loop_commits_total ${metrics.agent_loop_commits_total}`,
    '# HELP agent_loop_errors_total Total number of agent loop errors',
    '# TYPE agent_loop_errors_total counter',
    `agent_loop_errors_total ${metrics.agent_loop_errors_total}`,
    '# HELP agent_loop_duration_ms Duration of agent loop in milliseconds',
    '# TYPE agent_loop_duration_ms gauge',
    `agent_loop_duration_ms ${metrics.agent_loop_duration_ms}`,
    '# HELP scrape_fetch_latency_ms Scrape fetch latency in milliseconds',
    '# TYPE scrape_fetch_latency_ms gauge',
    `scrape_fetch_latency_ms ${metrics.scrape_fetch_latency_ms}`,
    '# HELP scrape_ai_analysis_total Number of AI analysis calls made during scraping',
    '# TYPE scrape_ai_analysis_total counter',
    `scrape_ai_analysis_total ${metrics.scrape_ai_analysis_total}`,
    '# HELP scrape_pricing_figures_total Number of KES pricing figures extracted',
    '# TYPE scrape_pricing_figures_total counter',
    `scrape_pricing_figures_total ${metrics.scrape_pricing_figures_total}`,
    '# HELP scrape_contact_count Total number of contact info items extracted',
    '# TYPE scrape_contact_count counter',
    `scrape_contact_count ${metrics.scrape_contact_count}`,
    '# HELP scrape_nim_status NIM API response status code from last scrape',
    '# TYPE scrape_nim_status gauge',
    `scrape_nim_status ${metrics.scrape_nim_status}`,
    '# HELP scrape_timestamp Timestamp of last scrape',
    '# TYPE scrape_timestamp gauge',
    `scrape_timestamp "${metrics.timestamp}"`
  ];
  
  return new Response(lines.join('\n'), {
    headers: { ...CORS, 'Content-Type': 'text/plain' }
  });
}