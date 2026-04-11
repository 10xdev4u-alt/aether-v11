/**
 * Claude Code Proxy v11 — Shared Types
 */

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface LangfuseConfig {
  baseUrl: string
  publicKey: string
  secretKey: string
}

export interface ProxySettings {
  maxTokens: number
  temperature: number
  systemPromptTruncation: number  // 0 = no truncation
  toolDescriptionTruncation: number // 0 = no truncation
}

export interface CustomEndpoint {
  id: string
  name: string
  url: string
  apiKey: string
  modelId: string
  addedAt: string
}

export interface ProxyConfig {
  port: number
  activeModelId: string
  activeEndpointId: string  // "default" = use BACKEND_URL
  langfuse: LangfuseConfig
  customEndpoints: CustomEndpoint[]
  proxySettings: ProxySettings
}

export const DEFAULT_CONFIG: ProxyConfig = {
  port: 8787,
  activeModelId: 'z-ai/glm5',
  activeEndpointId: 'default',
  langfuse: {
    baseUrl: 'https://cloud.langfuse.com',
    publicKey: '',
    secretKey: '',
  },
  customEndpoints: [],
  proxySettings: {
    maxTokens: 16384,
    temperature: 0.7,
    systemPromptTruncation: 0,
    toolDescriptionTruncation: 0,
  },
}

// ---------------------------------------------------------------------------
// Model Registry
// ---------------------------------------------------------------------------

export interface BackendModel {
  id: string
  object: string
  created: number
  owned_by: string
}

export interface ModelInfo {
  id: string
  name: string
  owner: string
  source: 'backend' | 'custom'
  endpointId: string  // "default" or custom endpoint id
}

export interface ActiveModelConfig {
  endpointUrl: string
  apiKey: string
  modelId: string
  endpointId: string
}

// ---------------------------------------------------------------------------
// Request Logger
// ---------------------------------------------------------------------------

export interface LogEntry {
  id: string
  timestamp: string
  method: string
  path: string
  model: string
  endpoint: string
  request: {
    model: string
    messages: number
    tools: number
    stream: boolean
    systemPromptLength: number
  }
  response: {
    status: number
    contentPreview: string
    toolCalls: string[]
    outputTokens: number
    inputTokens: number
  }
  latencyMs: number
  error: string | null
}

export interface LogStats {
  totalRequests: number
  totalInputTokens: number
  totalOutputTokens: number
  totalErrors: number
  avgLatencyMs: number
  uptime: number
}

// ---------------------------------------------------------------------------
// Dashboard API
// ---------------------------------------------------------------------------

export interface ApiResponse<T = unknown> {
  success: boolean
  data?: T
  error?: string
}

export interface SwitchModelRequest {
  modelId: string
  endpointId?: string
}

export interface AddEndpointRequest {
  name: string
  url: string
  apiKey: string
  modelId: string
}

export interface UpdateEndpointRequest {
  name?: string
  url?: string
  apiKey?: string
  modelId?: string
}

export interface TestEndpointResult {
  success: boolean
  latencyMs: number
  model?: string
  error?: string
  responsePreview?: string
}
