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

import { adminJson, corsHeaders, requireAdmin } from './_admin.js';

export async function onRequestGet(context) {
  const { request, env = {} } = context;
  const denied = requireAdmin(request, env);
  if (denied) return adminJson(request, { error: denied.error }, denied.status, 'GET, OPTIONS');
  return handleMetrics(context);
}

export async function onRequestPost(context) {
  const { request, env = {} } = context;
  const denied = requireAdmin(request, env);
  if (denied) return adminJson(request, { error: denied.error }, denied.status, 'GET, POST, OPTIONS');
  return adminJson(request, { error: 'Metrics only supports GET.' }, 405, 'GET, POST, OPTIONS');
}

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: corsHeaders(request, 'GET, POST, OPTIONS') });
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
    headers: {
      ...corsHeaders(context.request, 'GET, OPTIONS'),
      'Content-Type': 'text/plain; version=0.0.4; charset=utf-8'
    }
  });
}