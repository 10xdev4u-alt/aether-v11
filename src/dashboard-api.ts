/**
 * Claude Code Proxy v11 — Dashboard API
 *
 * Handles all /api/* routes for the dashboard.
 * Returns JSON responses.
 */

import {
  addCustomEndpoint,
  getConfig,
  getConfigSafe,
  getCustomEndpoint,
  getCustomEndpoints,
  getLangfuseConfig,
  getProxySettings,
  removeCustomEndpoint,
  setActiveModel,
  setConfig,
  setLangfuseConfig,
  setProxySettings,
  updateCustomEndpoint,
} from './config'
import { clearLogs, getLog, getLogCount, getLogs, getStats } from './logger'
import { getActiveConfig, getAllModels, refreshBackendModels, testDefaultBackend, testEndpoint } from './models'
import type { AddEndpointRequest, ApiResponse, SwitchModelRequest, UpdateEndpointRequest } from './types'

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  })
}

function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ success: false, error: message } as ApiResponse, status)
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------

export async function handleDashboardApi(req: Request): Promise<Response> {
  const url = new URL(req.url)
  const path = url.pathname
  const method = req.method

  // CORS preflight
  if (method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    })
  }

  try {
    // ---- Models ----
    if (path === '/api/models' && method === 'GET') {
      const models = await getAllModels()
      return jsonResponse({ success: true, data: models })
    }

    if (path === '/api/models/refresh' && method === 'POST') {
      const models = await refreshBackendModels()
      return jsonResponse({ success: true, data: models })
    }

    if (path === '/api/models/active' && method === 'GET') {
      const config = getActiveConfig()
      return jsonResponse({
        success: true,
        data: {
          modelId: getConfig().activeModelId,
          endpointId: getConfig().activeEndpointId,
          resolvedModel: config.modelId,
          resolvedEndpoint: config.endpointUrl,
        },
      })
    }

    if (path === '/api/models/active' && method === 'PUT') {
      const body: SwitchModelRequest = await req.json()
      if (!body.modelId) return errorResponse('modelId is required')

      setActiveModel(body.modelId, body.endpointId)
      const config = getActiveConfig()
      return jsonResponse({
        success: true,
        data: {
          modelId: getConfig().activeModelId,
          endpointId: getConfig().activeEndpointId,
          resolvedModel: config.modelId,
          resolvedEndpoint: config.endpointUrl,
        },
      })
    }

    // ---- Endpoints ----
    if (path === '/api/endpoints' && method === 'GET') {
      const endpoints = getCustomEndpoints()
      // Mask API keys
      const safe = endpoints.map((ep) => ({
        ...ep,
        apiKey: ep.apiKey ? `${ep.apiKey.substring(0, 8)}****` : '',
      }))
      return jsonResponse({ success: true, data: safe })
    }

    if (path === '/api/endpoints' && method === 'POST') {
      const body: AddEndpointRequest = await req.json()
      if (!body.name || !body.url || !body.modelId) {
        return errorResponse('name, url, and modelId are required')
      }
      // Validate URL format
      try {
        new URL(body.url)
      } catch {
        return errorResponse('Invalid URL format')
      }

      const endpoint = addCustomEndpoint({
        name: body.name,
        url: body.url,
        apiKey: body.apiKey || '',
        modelId: body.modelId,
      })
      return jsonResponse({ success: true, data: endpoint }, 201)
    }

    // Endpoint by ID — match /api/endpoints/:id
    const endpointMatch = path.match(/^\/api\/endpoints\/([a-zA-Z0-9_-]+)$/)
    if (endpointMatch) {
      const id = endpointMatch[1]

      if (method === 'GET') {
        const ep = getCustomEndpoint(id)
        if (!ep) return errorResponse('Endpoint not found', 404)
        return jsonResponse({
          success: true,
          data: { ...ep, apiKey: ep.apiKey ? `${ep.apiKey.substring(0, 8)}****` : '' },
        })
      }

      if (method === 'PUT') {
        const body: UpdateEndpointRequest = await req.json()
        const updated = updateCustomEndpoint(id, body)
        if (!updated) return errorResponse('Endpoint not found', 404)
        return jsonResponse({
          success: true,
          data: { ...updated, apiKey: updated.apiKey ? `${updated.apiKey.substring(0, 8)}****` : '' },
        })
      }

      if (method === 'DELETE') {
        const removed = removeCustomEndpoint(id)
        if (!removed) return errorResponse('Endpoint not found', 404)
        return jsonResponse({ success: true })
      }
    }

    // Test endpoint — /api/endpoints/:id/test
    const testMatch = path.match(/^\/api\/endpoints\/([a-zA-Z0-9_-]+)\/test$/)
    if (testMatch && method === 'POST') {
      const id = testMatch[1]
      if (id === 'default') {
        const result = await testDefaultBackend()
        return jsonResponse({ success: true, data: result })
      }
      const result = await testEndpoint(id)
      return jsonResponse({ success: true, data: result })
    }

    // ---- Logs ----
    if (path === '/api/logs' && method === 'GET') {
      const limit = Number.parseInt(url.searchParams.get('limit') || '50', 10)
      const offset = Number.parseInt(url.searchParams.get('offset') || '0', 10)
      const logs = getLogs(limit, offset)
      return jsonResponse({ success: true, data: logs, total: getLogCount() })
    }

    if (path === '/api/logs' && method === 'DELETE') {
      clearLogs()
      return jsonResponse({ success: true })
    }

    // Log by ID — /api/logs/:id
    const logMatch = path.match(/^\/api\/logs\/([a-zA-Z0-9_-]+)$/)
    if (logMatch && method === 'GET') {
      const log = getLog(logMatch[1])
      if (!log) return errorResponse('Log not found', 404)
      return jsonResponse({ success: true, data: log })
    }

    // ---- Stats ----
    if (path === '/api/stats' && method === 'GET') {
      const stats = getStats()
      const activeConfig = getActiveConfig()
      return jsonResponse({
        success: true,
        data: {
          ...stats,
          activeModel: getConfig().activeModelId,
          activeEndpoint: getConfig().activeEndpointId,
          resolvedModel: activeConfig.modelId,
          resolvedEndpoint: activeConfig.endpointUrl,
        },
      })
    }

    // ---- Config ----
    if (path === '/api/config' && method === 'GET') {
      return jsonResponse({ success: true, data: getConfigSafe() })
    }

    if (path === '/api/config' && method === 'PUT') {
      const body = await req.json()
      const updated = setConfig(body)
      return jsonResponse({
        success: true,
        data: {
          ...updated,
          langfuse: { ...updated.langfuse, publicKey: '****', secretKey: '****' },
          customEndpoints: updated.customEndpoints.map((ep) => ({ ...ep, apiKey: '****' })),
        },
      })
    }

    // ---- Proxy Settings ----
    if (path === '/api/settings/proxy' && method === 'GET') {
      return jsonResponse({ success: true, data: getProxySettings() })
    }

    if (path === '/api/settings/proxy' && method === 'PUT') {
      const body = await req.json()
      const updated = setProxySettings(body)
      return jsonResponse({ success: true, data: updated })
    }

    // ---- Langfuse Settings ----
    if (path === '/api/settings/langfuse' && method === 'GET') {
      const config = getLangfuseConfig()
      return jsonResponse({
        success: true,
        data: {
          ...config,
          publicKey: config.publicKey ? `${config.publicKey.substring(0, 8)}****` : '',
          secretKey: config.secretKey ? `${config.secretKey.substring(0, 8)}****` : '',
        },
      })
    }

    if (path === '/api/settings/langfuse' && method === 'PUT') {
      const body = await req.json()
      const updated = setLangfuseConfig(body)
      return jsonResponse({
        success: true,
        data: {
          ...updated,
          publicKey: updated.publicKey ? `${updated.publicKey.substring(0, 8)}****` : '',
          secretKey: updated.secretKey ? `${updated.secretKey.substring(0, 8)}****` : '',
        },
      })
    }

    // ---- 404 ----
    return errorResponse(`API route not found: ${path}`, 404)
  } catch (err: any) {
    console.error(`  ❌ Dashboard API error: ${err.message}`)
    return errorResponse(err.message, 500)
  }
}
