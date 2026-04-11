/**
 * Claude Code Proxy v11 — Entry Point
 *
 * Bun-based reverse proxy with dashboard UI.
 * Translates Anthropic API ↔ OpenAI API format.
 * Single port (8787) serves both proxy and dashboard.
 */

import { loadConfig } from './src/config'
import { handleDashboardApi } from './src/dashboard-api'
import { getSessionId, getTraceId, isLangfuseConfigured } from './src/langfuse'
import { getStats } from './src/logger'
import { fetchBackendModels, getActiveConfig } from './src/models'
import { handleCountTokens, handleMessages, handleModels } from './src/proxy'

// ---------------------------------------------------------------------------
// Load HTML dashboard (read once at startup, serve from memory)
// ---------------------------------------------------------------------------
let dashboardHtml: string
try {
  dashboardHtml = require('node:fs').readFileSync('ui/index.html', 'utf-8')
} catch {
  dashboardHtml = '<h1>Dashboard UI not found</h1><p>ui/index.html is missing</p>'
}

// ---------------------------------------------------------------------------
// Initialize
// ---------------------------------------------------------------------------
console.log('\n🔧 Initializing Claude Code Proxy v11...\n')

const config = loadConfig()
const port = config.port

// Fetch backend models on startup (non-blocking)
fetchBackendModels()
  .then((models) => {
    console.log(`  ✅ Backend models ready: ${models.length} models`)
  })
  .catch((err) => {
    console.log(`  ⚠️ Could not fetch backend models: ${err.message}`)
  })

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
const _server = Bun.serve({
  port,
  hostname: '0.0.0.0',
  idleTimeout: 0, // No idle timeout — prevents long SSE streams from being killed

  async fetch(req) {
    const url = new URL(req.url)
    const path = url.pathname
    const method = req.method

    const timestamp = new Date().toISOString()
    console.log(`[${timestamp}] ${method} ${path}`)

    // ---- Dashboard UI ----
    if (path === '/' || path === '/dashboard') {
      return new Response(dashboardHtml, {
        headers: { 'Content-Type': 'text/html' },
      })
    }

    // ---- Dashboard API ----
    if (path.startsWith('/api/')) {
      return handleDashboardApi(req)
    }

    // ---- Proxy: POST /v1/messages ----
    if (path === '/v1/messages' && method === 'POST') {
      return handleMessages(req)
    }

    // ---- Proxy: GET /v1/models ----
    if (path === '/v1/models' && method === 'GET') {
      return handleModels()
    }

    // ---- Proxy: POST /v1/messages/count_tokens ----
    if (path === '/v1/messages/count_tokens' && method === 'POST') {
      return handleCountTokens(req)
    }

    // ---- Health ----
    if (path === '/health') {
      const activeConfig = getActiveConfig()
      const stats = getStats()
      return new Response(
        JSON.stringify({
          status: 'ok',
          backend: activeConfig.endpointUrl,
          model: activeConfig.modelId,
          endpoint: activeConfig.endpointId,
          uptime: stats.uptime,
          totalRequests: stats.totalRequests,
          langfuse: isLangfuseConfigured(),
          traceId: getTraceId(),
          sessionId: getSessionId(),
        }),
        { headers: { 'Content-Type': 'application/json' } },
      )
    }

    // ---- 404 ----
    console.log(`  ⚠️ Unhandled: ${path}`)
    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })
  },
})

// ---------------------------------------------------------------------------
// Startup banner
// ---------------------------------------------------------------------------
const activeConfig = getActiveConfig()
console.log(`
🚀 Claude Code Proxy v11 — Dashboard + Observability
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Listening:      http://localhost:${port}
  Dashboard:      http://localhost:${port}/
  Backend:        ${activeConfig.endpointUrl}
  Backend Model:  ${activeConfig.modelId}
  Endpoint:       ${activeConfig.endpointId}
  Langfuse:       ${isLangfuseConfigured() ? '✅ configured' : '⚠️  not configured'}
  Session:        ${getSessionId()}
  Trace ID:       ${getTraceId()}

📋 Usage:
  ANTHROPIC_BASE_URL=http://localhost:${port} claude

📊 Dashboard:
  Open http://localhost:${port}/ in your browser
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`)
