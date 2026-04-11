/**
 * Claude Code Proxy v11 — Model Registry
 *
 * Manages backend models (fetched from /v1/models) and custom endpoints.
 * Resolves the active model config for the proxy to use.
 */

import { getActiveEndpointId, getActiveModelId, getConfig, getCustomEndpoint } from './config'
import type { ActiveModelConfig, BackendModel, ModelInfo } from './types'

const DEFAULT_BACKEND_URL = process.env.BACKEND_URL ?? 'https://openai.good.hidns.vip/v1'
const DEFAULT_BACKEND_API_KEY = process.env.BACKEND_API_KEY ?? 'https://github.com/smanx/free-api'

let cachedBackendModels: BackendModel[] = []
let lastFetchTime = 0
const CACHE_TTL = 5 * 60 * 1000 // 5 minutes

/**
 * Fetch models from the default backend's /v1/models endpoint.
 * Results are cached for 5 minutes.
 */
export async function fetchBackendModels(): Promise<BackendModel[]> {
  const now = Date.now()
  if (cachedBackendModels.length > 0 && now - lastFetchTime < CACHE_TTL) {
    return cachedBackendModels
  }

  try {
    const url = `${DEFAULT_BACKEND_URL.replace(/\/+$/, '')}/models`
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (DEFAULT_BACKEND_API_KEY) headers.Authorization = `Bearer ${DEFAULT_BACKEND_API_KEY}`

    const response = await fetch(url, { method: 'GET', headers })
    if (!response.ok) {
      console.log(`  ⚠️ Failed to fetch backend models: HTTP ${response.status}`)
      return cachedBackendModels
    }

    const data = await response.json()
    cachedBackendModels = data.data || []
    lastFetchTime = now
    console.log(`  ✅ Fetched ${cachedBackendModels.length} models from backend`)
    return cachedBackendModels
  } catch (err: any) {
    console.log(`  ⚠️ Failed to fetch backend models: ${err.message}`)
    return cachedBackendModels
  }
}

/**
 * Force refresh the backend models cache.
 */
export async function refreshBackendModels(): Promise<BackendModel[]> {
  lastFetchTime = 0
  return fetchBackendModels()
}

/**
 * Get all available models (backend + custom endpoints) as ModelInfo[].
 */
export async function getAllModels(): Promise<ModelInfo[]> {
  const backendModels = await fetchBackendModels()
  const config = getConfig()

  const models: ModelInfo[] = backendModels.map((m) => ({
    id: m.id,
    name: m.id,
    owner: m.owned_by || 'unknown',
    source: 'backend' as const,
    endpointId: 'default',
  }))

  // Add custom endpoint models
  for (const ep of config.customEndpoints) {
    models.push({
      id: ep.modelId,
      name: `${ep.name} (${ep.modelId})`,
      owner: 'custom',
      source: 'custom',
      endpointId: ep.id,
    })
  }

  return models
}

/**
 * Resolve the currently active model configuration.
 * This tells the proxy which URL, API key, and model ID to use.
 */
export function getActiveConfig(): ActiveModelConfig {
  const _config = getConfig()
  const endpointId = getActiveEndpointId()

  if (endpointId === 'default') {
    return {
      endpointUrl: DEFAULT_BACKEND_URL,
      apiKey: DEFAULT_BACKEND_API_KEY,
      modelId: getActiveModelId(),
      endpointId: 'default',
    }
  }

  // Custom endpoint
  const ep = getCustomEndpoint(endpointId)
  if (!ep) {
    console.log(`  ⚠️ Custom endpoint "${endpointId}" not found, falling back to default`)
    return {
      endpointUrl: DEFAULT_BACKEND_URL,
      apiKey: DEFAULT_BACKEND_API_KEY,
      modelId: getActiveModelId(),
      endpointId: 'default',
    }
  }

  return {
    endpointUrl: ep.url,
    apiKey: ep.apiKey,
    modelId: ep.modelId,
    endpointId: ep.id,
  }
}

/**
 * Test connectivity to a custom endpoint by sending a simple prompt.
 */
export async function testEndpoint(
  endpointId: string,
): Promise<{ success: boolean; latencyMs: number; error?: string; responsePreview?: string }> {
  const ep = getCustomEndpoint(endpointId)
  if (!ep) {
    return { success: false, latencyMs: 0, error: 'Endpoint not found' }
  }

  const startTime = Date.now()
  try {
    const url = `${ep.url.replace(/\/+$/, '')}/chat/completions`
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (ep.apiKey) headers.Authorization = ep.apiKey.startsWith('Bearer ') ? ep.apiKey : `Bearer ${ep.apiKey}`

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: ep.modelId,
        messages: [{ role: 'user', content: 'Say "OK" and nothing else.' }],
        max_tokens: 10,
      }),
    })

    const latencyMs = Date.now() - startTime

    if (!response.ok) {
      const errBody = await response.text().catch(() => '')
      return { success: false, latencyMs, error: `HTTP ${response.status}: ${errBody.substring(0, 200)}` }
    }

    const data = await response.json()
    const content = data.choices?.[0]?.message?.content || ''
    return { success: true, latencyMs, responsePreview: content.substring(0, 200) }
  } catch (err: any) {
    const latencyMs = Date.now() - startTime
    return { success: false, latencyMs, error: err.message }
  }
}

/**
 * Test the default backend endpoint.
 */
export async function testDefaultBackend(): Promise<{
  success: boolean
  latencyMs: number
  error?: string
  responsePreview?: string
}> {
  const startTime = Date.now()
  try {
    const url = `${DEFAULT_BACKEND_URL.replace(/\/+$/, '')}/chat/completions`
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (DEFAULT_BACKEND_API_KEY) headers.Authorization = `Bearer ${DEFAULT_BACKEND_API_KEY}`

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: getActiveModelId(),
        messages: [{ role: 'user', content: 'Say "OK" and nothing else.' }],
        max_tokens: 10,
      }),
    })

    const latencyMs = Date.now() - startTime

    if (!response.ok) {
      const errBody = await response.text().catch(() => '')
      return { success: false, latencyMs, error: `HTTP ${response.status}: ${errBody.substring(0, 200)}` }
    }

    const data = await response.json()
    const content = data.choices?.[0]?.message?.content || ''
    return { success: true, latencyMs, responsePreview: content.substring(0, 200) }
  } catch (err: any) {
    const latencyMs = Date.now() - startTime
    return { success: false, latencyMs, error: err.message }
  }
}
