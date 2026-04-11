/**
 * Claude Code Proxy v11 — Langfuse Observability
 *
 * Batch ingestion API with single trace per session.
 * Each API call creates a separate generation span within that trace.
 */

import { randomUUID } from 'node:crypto'
import { getLangfuseConfig } from './config'

const sessionId = `claude-proxy-${Date.now()}`
const sessionTraceId = `trace-${randomUUID().replace(/-/g, '')}`
let traceSent = false

const langfuseBatch: any[] = []
let langfuseFlushTimer: any = null

function flushLangfuse() {
  if (langfuseBatch.length === 0) return
  const batch = [...langfuseBatch]
  langfuseBatch.length = 0

  const config = getLangfuseConfig()
  const body = JSON.stringify({ batch })
  const auth = Buffer.from(`${config.publicKey}:${config.secretKey}`).toString('base64')

  fetch(`${config.baseUrl}/api/public/ingestion`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
    body,
  })
    .then(async (r) => {
      const resp = await r.json().catch(() => ({}))
      const successes = resp.successes?.length ?? 0
      const errors = resp.errors?.length ?? 0
      console.log(`  📊 Langfuse: ${batch.length} events → ${r.status} | ✅ ${successes} | ❌ ${errors}`)
      if (errors > 0) console.log('  ❌ Errors:', JSON.stringify(resp.errors).substring(0, 300))
    })
    .catch((err) => {
      console.log(`  ❌ Langfuse network error: ${err.message}`)
    })
}

function scheduleFlush() {
  if (langfuseFlushTimer) clearTimeout(langfuseFlushTimer)
  langfuseFlushTimer = setTimeout(flushLangfuse, 500)
}

function addLangfuseEvent(type: string, body: any) {
  const config = getLangfuseConfig()
  if (!config.publicKey || !config.secretKey) return
  const event = { id: `evt-${randomUUID().replace(/-/g, '')}`, type, timestamp: new Date().toISOString(), body }
  console.log(`  📝 Langfuse: ${type} (batch: ${langfuseBatch.length + 1})`)
  langfuseBatch.push(event)
  scheduleFlush()
}

function ensureTrace(model: string, messages: number, tools: number) {
  if (!traceSent) {
    addLangfuseEvent('trace-create', {
      id: sessionTraceId,
      name: `Claude Code: ${model}`,
      sessionId,
      input: { model, messages, tools },
      metadata: { proxy: 'claude-code-openai-proxy-v11' },
    })
    traceSent = true
  }
}

/**
 * Send a generation span to Langfuse.
 */
export function sendGeneration(
  generationId: string,
  input: unknown,
  output: unknown,
  model: string,
  usage: { inputTokens: number; outputTokens: number },
  latency: number,
  statusMessage?: string,
) {
  ensureTrace(model, 0, 0)
  addLangfuseEvent('generation-create', {
    id: generationId,
    traceId: sessionTraceId,
    name: `LLM: ${model}`,
    input,
    output,
    model,
    modelParameters: { stream: true, temperature: 0.7 },
    usage: { input: usage.inputTokens, output: usage.outputTokens, total: usage.inputTokens + usage.outputTokens },
    startTime: new Date(Date.now() - latency).toISOString(),
    endTime: new Date().toISOString(),
    statusMessage,
    metadata: { latencyMs: latency },
  })
}

/**
 * Get the session trace ID.
 */
export function getTraceId(): string {
  return sessionTraceId
}

/**
 * Get the session ID.
 */
export function getSessionId(): string {
  return sessionId
}

/**
 * Check if Langfuse is configured.
 */
export function isLangfuseConfigured(): boolean {
  const config = getLangfuseConfig()
  return !!(config.publicKey && config.secretKey)
}

/**
 * Force flush any pending Langfuse events.
 */
export function forceFlush(): void {
  flushLangfuse()
}
