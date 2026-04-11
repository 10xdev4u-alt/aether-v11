/**
 * Claude Code Proxy v11 — Configuration Manager
 *
 * Loads/saves config.json with runtime access and auto-save.
 */

import { randomUUID } from 'node:crypto'
import { type CustomEndpoint, DEFAULT_CONFIG, type LangfuseConfig, type ProxyConfig, type ProxySettings } from './types'

const CONFIG_PATH = 'config.json'

let config: ProxyConfig

export function loadConfig(): ProxyConfig {
  try {
    const data = require('node:fs').readFileSync(CONFIG_PATH, 'utf-8')
    const parsed = JSON.parse(data)
    // Merge with defaults to handle missing fields
    config = {
      ...DEFAULT_CONFIG,
      ...parsed,
      langfuse: { ...DEFAULT_CONFIG.langfuse, ...parsed.langfuse },
      proxySettings: { ...DEFAULT_CONFIG.proxySettings, ...parsed.proxySettings },
      customEndpoints: parsed.customEndpoints || [],
    }
    console.log('  ✅ Config loaded from config.json')
  } catch {
    config = { ...DEFAULT_CONFIG }
    // Apply environment variable overrides on first creation
    if (process.env.PROXY_PORT) config.port = Number.parseInt(process.env.PROXY_PORT, 10)
    if (process.env.BACKEND_MODEL) config.activeModelId = process.env.BACKEND_MODEL
    if (process.env.LANGFUSE_BASE_URL) config.langfuse.baseUrl = process.env.LANGFUSE_BASE_URL
    if (process.env.LANGFUSE_PUBLIC_KEY) config.langfuse.publicKey = process.env.LANGFUSE_PUBLIC_KEY
    if (process.env.LANGFUSE_SECRET_KEY) config.langfuse.secretKey = process.env.LANGFUSE_SECRET_KEY
    saveConfig()
    console.log('  ✅ Default config created and saved to config.json')
  }
  return config
}

export function saveConfig(): void {
  try {
    require('node:fs').writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2))
  } catch (err: any) {
    console.error(`  ❌ Failed to save config: ${err.message}`)
  }
}

export function getConfig(): ProxyConfig {
  return config
}

export function setConfig(updates: Partial<ProxyConfig>): ProxyConfig {
  config = { ...config, ...updates }
  saveConfig()
  return config
}

// Active model management
export function getActiveModelId(): string {
  return config.activeModelId
}

export function setActiveModel(modelId: string, endpointId?: string): void {
  config.activeModelId = modelId
  if (endpointId !== undefined) config.activeEndpointId = endpointId
  saveConfig()
}

export function getActiveEndpointId(): string {
  return config.activeEndpointId
}

export function setActiveEndpoint(endpointId: string): void {
  config.activeEndpointId = endpointId
  saveConfig()
}

// Custom endpoints management
export function getCustomEndpoints(): CustomEndpoint[] {
  return config.customEndpoints
}

export function addCustomEndpoint(endpoint: Omit<CustomEndpoint, 'id' | 'addedAt'>): CustomEndpoint {
  const newEndpoint: CustomEndpoint = {
    id: `ep-${randomUUID().replace(/-/g, '').substring(0, 8)}`,
    addedAt: new Date().toISOString(),
    ...endpoint,
  }
  config.customEndpoints.push(newEndpoint)
  saveConfig()
  return newEndpoint
}

export function updateCustomEndpoint(id: string, updates: Partial<CustomEndpoint>): CustomEndpoint | null {
  const idx = config.customEndpoints.findIndex((e) => e.id === id)
  if (idx === -1) return null
  config.customEndpoints[idx] = { ...config.customEndpoints[idx], ...updates }
  saveConfig()
  return config.customEndpoints[idx]
}

export function removeCustomEndpoint(id: string): boolean {
  const len = config.customEndpoints.length
  config.customEndpoints = config.customEndpoints.filter((e) => e.id !== id)
  if (config.customEndpoints.length === len) return false
  // If we removed the active endpoint, switch back to default
  if (config.activeEndpointId === id) {
    config.activeEndpointId = 'default'
  }
  saveConfig()
  return true
}

export function getCustomEndpoint(id: string): CustomEndpoint | undefined {
  return config.customEndpoints.find((e) => e.id === id)
}

// Proxy settings
export function getProxySettings(): ProxySettings {
  return config.proxySettings
}

export function setProxySettings(settings: Partial<ProxySettings>): ProxySettings {
  config.proxySettings = { ...config.proxySettings, ...settings }
  saveConfig()
  return config.proxySettings
}

// Langfuse settings
export function getLangfuseConfig(): LangfuseConfig {
  return config.langfuse
}

export function setLangfuseConfig(updates: Partial<LangfuseConfig>): LangfuseConfig {
  config.langfuse = { ...config.langfuse, ...updates }
  saveConfig()
  return config.langfuse
}

// Get config safe for display (mask API keys)
export function getConfigSafe(): Record<string, unknown> {
  return {
    ...config,
    langfuse: {
      ...config.langfuse,
      publicKey: config.langfuse.publicKey ? maskKey(config.langfuse.publicKey) : '',
      secretKey: config.langfuse.secretKey ? maskKey(config.langfuse.secretKey) : '',
    },
    customEndpoints: config.customEndpoints.map((ep) => ({
      ...ep,
      apiKey: ep.apiKey ? maskKey(ep.apiKey) : '',
    })),
  }
}

function maskKey(key: string): string {
  if (key.length <= 8) return '****'
  return `${key.substring(0, 4)}****${key.substring(key.length - 4)}`
}
