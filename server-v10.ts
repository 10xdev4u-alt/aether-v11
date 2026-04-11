/**
 * Claude Code Proxy v10 — Langfuse Observability (FIXED: single trace per session)
 * 
 * Key fix: All API calls in the same Claude Code session share ONE trace.
 * Each API call creates a separate generation span within that trace.
 * Tool calls are properly captured in each generation's output.
 */

import { randomUUID } from 'crypto'

const CONFIG = {
  port: parseInt(process.env.PROXY_PORT || '8787', 10),
  backendUrl: process.env.BACKEND_URL ?? 'https://openai.good.hidns.vip/v1',
  backendApiKey: process.env.BACKEND_API_KEY ?? 'https://github.com/smanx/free-api',
  backendModel: process.env.BACKEND_MODEL ?? 'z-ai/glm5',
  langfuseUrl: process.env.LANGFUSE_BASE_URL ?? 'https://cloud.langfuse.com',
  langfusePublicKey: process.env.LANGFUSE_PUBLIC_KEY ?? '',
  langfuseSecretKey: process.env.LANGFUSE_SECRET_KEY ?? '',
}

// Single trace for the entire proxy session
const sessionId = `claude-proxy-${Date.now()}`
const sessionTraceId = `trace-${randomUUID().replace(/-/g, '')}`
let traceSent = false

function safeJsonParse(str: string): unknown {
  try { return JSON.parse(str) } catch { return {} }
}

function makeSSE(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

function truncateTool(tool: any): any {
  return { type: 'function', function: { name: tool.name, description: tool.description?.substring(0, 200) || '', parameters: tool.input_schema } }
}

function truncateSystemText(text: string): string {
  if (text.length > 2000) return text.substring(0, 2000) + '\n\n...[truncated]'
  return text
}

// ---------------------------------------------------------------------------
// Langfuse — Batch ingestion API
// ---------------------------------------------------------------------------

const langfuseBatch: any[] = []
let langfuseFlushTimer: any = null

function flushLangfuse() {
  if (langfuseBatch.length === 0) return
  const batch = [...langfuseBatch]
  langfuseBatch.length = 0

  const body = JSON.stringify({ batch })
  const auth = Buffer.from(`${CONFIG.langfusePublicKey}:${CONFIG.langfuseSecretKey}`).toString('base64')

  fetch(`${CONFIG.langfuseUrl}/api/public/ingestion`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
    body,
  }).then(async r => {
    const resp = await r.json().catch(() => ({}))
    const successes = resp.successes?.length ?? 0
    const errors = resp.errors?.length ?? 0
    console.log(`  📊 Langfuse: ${batch.length} events → ${r.status} | ✅ ${successes} | ❌ ${errors}`)
    if (errors > 0) console.log(`  ❌ Errors:`, JSON.stringify(resp.errors).substring(0, 300))
  }).catch(err => {
    console.log(`  ❌ Langfuse network error: ${err.message}`)
  })
}

function scheduleFlush() {
  if (langfuseFlushTimer) clearTimeout(langfuseFlushTimer)
  langfuseFlushTimer = setTimeout(flushLangfuse, 500)
}

function addLangfuseEvent(type: string, body: any) {
  if (!CONFIG.langfusePublicKey || !CONFIG.langfuseSecretKey) return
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
      metadata: { proxy: 'claude-code-openai-proxy-v10' },
    })
    traceSent = true
  }
}

function sendGeneration(generationId: string, input: unknown, output: unknown, model: string, usage: { inputTokens: number; outputTokens: number }, latency: number, statusMessage?: string) {
  ensureTrace(model, 0, 0)
  addLangfuseEvent('generation-create', {
    id: generationId,
    traceId: sessionTraceId,
    name: `GLM-5: ${model}`,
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

// ---------------------------------------------------------------------------
// Proxy Server
// ---------------------------------------------------------------------------

const server = Bun.serve({
  port: CONFIG.port,
  hostname: '0.0.0.0',

  async fetch(req) {
    const url = new URL(req.url)
    console.log(`[${new Date().toISOString()}] ${req.method} ${url.pathname}`)

    if (url.pathname === '/v1/messages' && req.method === 'POST') {
      const body = await req.json()
      const requestedModel = body.model
      const generationId = `gen-${randomUUID().replace(/-/g, '')}`
      const startTime = Date.now()

      console.log(`  Generation: ${generationId}`)
      console.log(`  Model: ${requestedModel} → ${CONFIG.backendModel}`)
      console.log(`  Stream: ${body.stream}`)
      console.log(`  Messages: ${body.messages?.length}`)
      console.log(`  Tools: ${body.tools?.length || 0}`)

      // Build messages
      const messages: any[] = []
      if (body.system) {
        let systemText = ''
        if (typeof body.system === 'string') systemText = truncateSystemText(body.system)
        else if (Array.isArray(body.system)) systemText = truncateSystemText(body.system.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n'))
        if (systemText) messages.push({ role: 'system', content: systemText })
      }

      for (const m of body.messages) {
        if (m.role === 'user' && Array.isArray(m.content)) {
          const textParts: string[] = [], toolResults: any[] = []
          for (const block of m.content) {
            if (block.type === 'text') textParts.push(truncateSystemText(block.text))
            else if (block.type === 'tool_result') {
              const content = Array.isArray(block.content) ? block.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n') : block.content || ''
              toolResults.push({ role: 'tool', tool_call_id: block.tool_use_id || block.id || randomUUID(), content: truncateSystemText(content) })
            }
          }
          if (textParts.length) messages.push({ role: 'user', content: textParts.join('\n') })
          messages.push(...toolResults)
        } else if (m.role === 'assistant' && Array.isArray(m.content)) {
          const toolCalls: any[] = [], textParts: string[] = []
          for (const block of m.content) {
            if (block.type === 'text') textParts.push(block.text)
            else if (block.type === 'tool_use') toolCalls.push({ id: block.id || randomUUID(), type: 'function', function: { name: block.name || 'unknown', arguments: JSON.stringify(block.input || {}) } })
          }
          messages.push({ role: 'assistant', content: textParts.length ? textParts.join('\n') : null, tool_calls: toolCalls.length ? toolCalls : undefined })
        } else { messages.push(m) }
      }

      const tools = body.tools?.length ? body.tools.map(truncateTool) : undefined
      const openaiBody: any = { model: CONFIG.backendModel, messages, stream: true, max_tokens: body.max_tokens || 8192, temperature: body.temperature ?? 0.7 }
      if (tools?.length) { openaiBody.tools = tools; openaiBody.tool_choice = 'auto' }

      const endpoint = `${CONFIG.backendUrl.replace(/\/+$/, '')}/chat/completions`
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (CONFIG.backendApiKey) headers['Authorization'] = `Bearer ${CONFIG.backendApiKey}`

      let response: Response
      try {
        response = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(openaiBody), signal: req.signal })
      } catch (err: any) {
        const latency = Date.now() - startTime
        sendGeneration(generationId, openaiBody, null, CONFIG.backendModel, { inputTokens: 0, outputTokens: 0 }, latency, err.message)
        return new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message: err.message } }), { status: 500, headers: { 'Content-Type': 'application/json' } })
      }

      if (!response.ok) {
        const err = await response.json().catch(() => ({}))
        const latency = Date.now() - startTime
        sendGeneration(generationId, openaiBody, err, CONFIG.backendModel, { inputTokens: 0, outputTokens: 0 }, latency, `HTTP ${response.status}`)
        return new Response(JSON.stringify({ type: 'error', error: { type: 'api_error', message: err.error?.message || `HTTP ${response.status}` } }), { status: response.status, headers: { 'Content-Type': 'application/json' } })
      }

      const isStreaming = body.stream
      const contentType = response.headers.get('content-type') ?? ''
      const isSSE = contentType.includes('text/event-stream')

      if (isSSE) {
        const fullResponse = await response.text()
        const latency = Date.now() - startTime

        if (isStreaming) {
          const events: string[] = []
          const messageId = `msg_${randomUUID().replace(/-/g, '')}`
          let contentIndex = 0, hasOpenBlock = false, hasEmittedStart = false, totalOutput = 0, inputTokens = 0
          const toolAccum: Record<number, { id?: string; name?: string; args: string }> = {}
          let textContent = ''

          for (const line of fullResponse.split('\n')) {
            if (!line.startsWith('data: ')) continue
            const dataStr = line.slice(6).trim()
            if (dataStr === '[DONE]') {
              for (const idx of Object.keys(toolAccum).map(Number).sort((a, b) => a - b)) {
                const tc = toolAccum[idx]
                if (tc.name) {
                  if (hasOpenBlock) { events.push(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex })); contentIndex++; hasOpenBlock = false }
                  events.push(makeSSE('content_block_start', { type: 'content_block_start', index: contentIndex, content_block: { type: 'tool_use', id: tc.id || `tool_${randomUUID().replace(/-/g, '')}`, name: tc.name, input: {} } }))
                  if (tc.args) events.push(makeSSE('content_block_delta', { type: 'content_block_delta', index: contentIndex, delta: { type: 'input_json_delta', partial_json: tc.args } }))
                  events.push(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex }))
                  contentIndex++
                }
              }
              if (hasOpenBlock) { events.push(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex })); contentIndex++ }
              events.push(makeSSE('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: totalOutput } }))
              events.push(makeSSE('message_stop', { type: 'message_stop' }))
              continue
            }

            try {
              const parsed = JSON.parse(dataStr)
              if (parsed.usage) { inputTokens = parsed.usage.prompt_tokens ?? 0; totalOutput = parsed.usage.completion_tokens ?? totalOutput }
              const choice = parsed.choices?.[0]
              if (!choice) continue
              const delta = choice.delta
              const finishReason = choice.finish_reason

              if (!hasEmittedStart) {
                events.push(makeSSE('message_start', { type: 'message_start', message: { id: messageId, type: 'message', role: 'assistant', content: [], model: requestedModel, stop_reason: null, stop_sequence: null, usage: { input_tokens: inputTokens, output_tokens: 0 } } }))
                hasEmittedStart = true
              }

              if (delta?.tool_calls) {
                console.log(`  🛠️ TOOL CALL: ${JSON.stringify(delta.tool_calls).substring(0, 200)}`)
                if (hasOpenBlock) { events.push(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex })); contentIndex++; hasOpenBlock = false }
                for (const tc of delta.tool_calls) {
                  const idx = tc.index ?? 0
                  if (!toolAccum[idx]) toolAccum[idx] = { args: '' }
                  if (tc.id) toolAccum[idx].id = tc.id
                  if (tc.function?.name) toolAccum[idx].name = tc.function.name
                  if (tc.function?.arguments) toolAccum[idx].args += tc.function.arguments
                }
                continue
              }

              if (delta?.content) {
                if (!hasOpenBlock) { events.push(makeSSE('content_block_start', { type: 'content_block_start', index: contentIndex, content_block: { type: 'text', text: '' } })); hasOpenBlock = true }
                events.push(makeSSE('content_block_delta', { type: 'content_block_delta', index: contentIndex, delta: { type: 'text_delta', text: delta.content } }))
                textContent += delta.content
                totalOutput++
              }

              if (finishReason) {
                if (hasOpenBlock) { events.push(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex })); contentIndex++; hasOpenBlock = false }
                console.log(`  Finish: ${finishReason} | Tokens: ${inputTokens} in / ${totalOutput} out | Latency: ${latency}ms`)
                events.push(makeSSE('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: totalOutput } }))
                events.push(makeSSE('message_stop', { type: 'message_stop' }))
              }
            } catch {}
          }

          // Build output with BOTH text and tool calls
          const output: any = { content: textContent }
          const toolCalls = Object.values(toolAccum).map(tc => ({ name: tc.name, arguments: tc.args }))
          if (toolCalls.length > 0) output.tool_calls = toolCalls

          sendGeneration(generationId, { model: requestedModel, messages: body.messages?.length, tools: body.tools?.length }, output, CONFIG.backendModel, { inputTokens, outputTokens: totalOutput }, latency)

          return new Response(events.join(''), { status: 200, headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' } })
        }
      }

      const data = await response.json()
      const choice = data.choices?.[0]
      const message = choice?.message ?? {}
      const latency = Date.now() - startTime
      const contentBlocks: any[] = []
      if (message.content) contentBlocks.push({ type: 'text', text: message.content })
      if (message.tool_calls) for (const tc of message.tool_calls) contentBlocks.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input: safeJsonParse(tc.function.arguments) })

      sendGeneration(generationId, openaiBody, { content: message.content, tool_calls: message.tool_calls }, CONFIG.backendModel, { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 }, latency)

      return new Response(JSON.stringify({ id: data.id || `msg_${randomUUID().replace(/-/g, '')}`, type: 'message', role: 'assistant', model: requestedModel, content: contentBlocks.length ? contentBlocks : [{ type: 'text', text: '' }], stop_reason: choice?.finish_reason === 'tool_calls' ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: data.usage?.prompt_tokens ?? 0, output_tokens: data.usage?.completion_tokens ?? 0 } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/v1/models' && req.method === 'GET') {
      return new Response(JSON.stringify({ object: 'list', data: [
        { id: 'claude-sonnet-4-6', object: 'model', created: Date.now(), owned_by: 'library' },
        { id: 'claude-3-5-sonnet-20241022', object: 'model', created: Date.now(), owned_by: 'library' },
        { id: CONFIG.backendModel, object: 'model', created: Date.now(), owned_by: 'library' },
      ]}), { headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/v1/messages/count_tokens' && req.method === 'POST') {
      return new Response(JSON.stringify({ input_tokens: 0 }), { headers: { 'Content-Type': 'application/json' } })
    }

    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ status: 'ok', backend: CONFIG.backendUrl, model: CONFIG.backendModel, uptime: process.uptime(), langfuse: !!(CONFIG.langfusePublicKey && CONFIG.langfuseSecretKey), traceId: sessionTraceId }), { headers: { 'Content-Type': 'application/json' } })
    }

    console.log(`  ⚠️ Unhandled: ${url.pathname}`)
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
  },
})

console.log(`
🚀 Claude Code Proxy v10 — Langfuse Observability (Single Trace Per Session)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  Listening:     http://localhost:${CONFIG.port}
  Backend:       ${CONFIG.backendUrl}
  Backend Model: ${CONFIG.backendModel}
  Langfuse:      ${CONFIG.langfuseUrl} ${CONFIG.langfusePublicKey ? '✅ configured' : '⚠️  not configured'}
  Session:       ${sessionId}
  Trace ID:      ${sessionTraceId}

📋 Usage:
  ANTHROPIC_BASE_URL=http://localhost:${CONFIG.port} claude
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`)
