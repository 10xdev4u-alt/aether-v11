/**
 * Claude Code Proxy v11 — Proxy Handler
 *
 * Translates Anthropic API format ↔ OpenAI API format.
 * Key improvements over v10:
 *   - Stream-through (no full buffering) for lower latency
 *   - Better token estimation (~4 chars/token)
 *   - No truncation by default (configurable)
 *   - Uses Model Registry for dynamic model/endpoint switching
 *   - Logs every request through the Request Logger
 */

import { randomUUID } from 'node:crypto'
import { getProxySettings } from './config'
import { sendGeneration } from './langfuse'
import { logRequest } from './logger'
import { getActiveConfig, getAllModels } from './models'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function safeJsonParse(str: string): unknown {
  try {
    return JSON.parse(str)
  } catch {
    return {}
  }
}

function makeSSE(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

function estimateTokens(text: string): number {
  if (!text) return 0
  return Math.ceil(text.length / 4)
}

function truncateTool(tool: any, maxLen: number): any {
  const desc =
    maxLen > 0 && tool.description?.length > maxLen ? tool.description.substring(0, maxLen) : tool.description || ''
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: desc,
      parameters: tool.input_schema,
    },
  }
}

function truncateText(text: string, maxLen: number): string {
  if (!text) return text
  if (maxLen > 0 && text.length > maxLen) return `${text.substring(0, maxLen)}\n\n...[truncated]`
  return text
}

// ---------------------------------------------------------------------------
// Anthropic → OpenAI message conversion
// ---------------------------------------------------------------------------

function convertMessages(body: any, settings: { systemPromptTruncation: number }): any[] {
  const messages: any[] = []

  // System prompt
  if (body.system) {
    let systemText = ''
    if (typeof body.system === 'string') {
      systemText = truncateText(body.system, settings.systemPromptTruncation)
    } else if (Array.isArray(body.system)) {
      systemText = truncateText(
        body.system
          .filter((b: any) => b.type === 'text')
          .map((b: any) => b.text)
          .join('\n'),
        settings.systemPromptTruncation,
      )
    }
    if (systemText) messages.push({ role: 'system', content: systemText })
  }

  // Convert messages
  for (const m of body.messages || []) {
    if (m.role === 'user' && Array.isArray(m.content)) {
      const textParts: string[] = []
      const toolResults: any[] = []

      for (const block of m.content) {
        if (block.type === 'text') {
          textParts.push(block.text)
        } else if (block.type === 'tool_result') {
          const content = Array.isArray(block.content)
            ? block.content
                .filter((b: any) => b.type === 'text')
                .map((b: any) => b.text)
                .join('\n')
            : block.content || ''
          toolResults.push({
            role: 'tool',
            tool_call_id: block.tool_use_id || block.id || randomUUID(),
            content,
          })
        }
      }

      if (textParts.length) messages.push({ role: 'user', content: textParts.join('\n') })
      messages.push(...toolResults)
    } else if (m.role === 'assistant' && Array.isArray(m.content)) {
      const toolCalls: any[] = []
      const textParts: string[] = []

      for (const block of m.content) {
        if (block.type === 'text') textParts.push(block.text)
        else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id || randomUUID(),
            type: 'function',
            function: {
              name: block.name || 'unknown',
              arguments: JSON.stringify(block.input || {}),
            },
          })
        }
      }

      messages.push({
        role: 'assistant',
        content: textParts.length ? textParts.join('\n') : null,
        tool_calls: toolCalls.length ? toolCalls : undefined,
      })
    } else {
      messages.push(m)
    }
  }

  return messages
}

// ---------------------------------------------------------------------------
// Streaming proxy — stream-through with minimal buffering
// ---------------------------------------------------------------------------

async function handleStreamingProxy(
  body: any,
  openaiBody: any,
  response: Response,
  activeConfig: ReturnType<typeof getActiveConfig>,
  generationId: string,
  startTime: number,
  requestedModel: string,
  _settings: ReturnType<typeof getProxySettings>,
): Promise<Response> {
  const messageId = `msg_${randomUUID().replace(/-/g, '')}`

  // Accumulators for tool calls and logging
  const toolAccum: Record<number, { id?: string; name?: string; args: string }> = {}
  let textContent = ''
  let contentIndex = 0
  let hasOpenBlock = false
  let hasEmittedStart = false
  let inputTokens = 0
  let totalOutputChars = 0

  // Create a ReadableStream that processes SSE chunks as they arrive
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder()
      const reader = response.body?.getReader()
      if (!reader) {
        controller.close()
        return
      }

      let lineBuffer = ''

      function emit(data: string) {
        controller.enqueue(encoder.encode(data))
      }

      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          lineBuffer += new TextDecoder().decode(value, { stream: true })
          const lines = lineBuffer.split('\n')
          // Keep the last potentially incomplete line in the buffer
          lineBuffer = lines.pop() || ''

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue
            const dataStr = line.slice(6).trim()

            if (dataStr === '[DONE]') {
              // Emit any accumulated tool calls
              for (const idx of Object.keys(toolAccum)
                .map(Number)
                .sort((a, b) => a - b)) {
                const tc = toolAccum[idx]
                if (tc.name) {
                  if (hasOpenBlock) {
                    emit(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex }))
                    contentIndex++
                    hasOpenBlock = false
                  }
                  emit(
                    makeSSE('content_block_start', {
                      type: 'content_block_start',
                      index: contentIndex,
                      content_block: {
                        type: 'tool_use',
                        id: tc.id || `tool_${randomUUID().replace(/-/g, '')}`,
                        name: tc.name,
                        input: {},
                      },
                    }),
                  )
                  if (tc.args) {
                    emit(
                      makeSSE('content_block_delta', {
                        type: 'content_block_delta',
                        index: contentIndex,
                        delta: { type: 'input_json_delta', partial_json: tc.args },
                      }),
                    )
                  }
                  emit(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex }))
                  contentIndex++
                }
              }

              if (hasOpenBlock) {
                emit(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex }))
                contentIndex++
                hasOpenBlock = false
              }

              const estimatedOutputTokens = estimateTokens(textContent)
              emit(
                makeSSE('message_delta', {
                  type: 'message_delta',
                  delta: { stop_reason: 'end_turn', stop_sequence: null },
                  usage: { output_tokens: estimatedOutputTokens },
                }),
              )
              emit(makeSSE('message_stop', { type: 'message_stop' }))
              continue
            }

            try {
              const parsed = JSON.parse(dataStr)

              // Extract usage if provided
              if (parsed.usage) {
                inputTokens = parsed.usage.prompt_tokens ?? inputTokens
                totalOutputChars = parsed.usage.completion_tokens
                  ? parsed.usage.completion_tokens * 4 // rough reverse estimate
                  : totalOutputChars
              }

              const choice = parsed.choices?.[0]
              if (!choice) continue
              const delta = choice.delta
              const finishReason = choice.finish_reason

              // Emit message_start on first chunk
              if (!hasEmittedStart) {
                emit(
                  makeSSE('message_start', {
                    type: 'message_start',
                    message: {
                      id: messageId,
                      type: 'message',
                      role: 'assistant',
                      content: [],
                      model: requestedModel,
                      stop_reason: null,
                      stop_sequence: null,
                      usage: { input_tokens: inputTokens, output_tokens: 0 },
                    },
                  }),
                )
                hasEmittedStart = true
              }

              // Handle tool calls — accumulate, don't emit yet
              if (delta?.tool_calls) {
                console.log(`  🛠️ TOOL CALL: ${JSON.stringify(delta.tool_calls).substring(0, 200)}`)
                if (hasOpenBlock) {
                  emit(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex }))
                  contentIndex++
                  hasOpenBlock = false
                }
                for (const tc of delta.tool_calls) {
                  const idx = tc.index ?? 0
                  if (!toolAccum[idx]) toolAccum[idx] = { args: '' }
                  if (tc.id) toolAccum[idx].id = tc.id
                  if (tc.function?.name) toolAccum[idx].name = tc.function.name
                  if (tc.function?.arguments) toolAccum[idx].args += tc.function.arguments
                }
                continue
              }

              // Handle text content — emit immediately for low latency
              if (delta?.content) {
                if (!hasOpenBlock) {
                  emit(
                    makeSSE('content_block_start', {
                      type: 'content_block_start',
                      index: contentIndex,
                      content_block: { type: 'text', text: '' },
                    }),
                  )
                  hasOpenBlock = true
                }
                emit(
                  makeSSE('content_block_delta', {
                    type: 'content_block_delta',
                    index: contentIndex,
                    delta: { type: 'text_delta', text: delta.content },
                  }),
                )
                textContent += delta.content
                totalOutputChars += delta.content.length
              }

              // Handle finish
              if (finishReason) {
                if (hasOpenBlock) {
                  emit(makeSSE('content_block_stop', { type: 'content_block_stop', index: contentIndex }))
                  contentIndex++
                  hasOpenBlock = false
                }

                const estimatedOutputTokens = estimateTokens(textContent)
                console.log(`  Finish: ${finishReason} | Tokens: ~${inputTokens} in / ~${estimatedOutputTokens} out`)

                emit(
                  makeSSE('message_delta', {
                    type: 'message_delta',
                    delta: { stop_reason: 'end_turn', stop_sequence: null },
                    usage: { output_tokens: estimatedOutputTokens },
                  }),
                )
                emit(makeSSE('message_stop', { type: 'message_stop' }))
              }
            } catch {
              // Skip malformed JSON chunks
            }
          }
        }
      } catch (err: any) {
        console.error(`  ❌ Stream error: ${err.message}`)
      } finally {
        const latency = Date.now() - startTime
        const estimatedInputTokens = inputTokens || estimateTokens(JSON.stringify(openaiBody.messages))
        const estimatedOutputTokens = estimateTokens(textContent)

        // Build output for logging
        const output: any = { content: textContent }
        const toolCallNames = Object.values(toolAccum)
          .map((tc) => tc.name)
          .filter(Boolean)
        if (toolCallNames.length > 0) output.tool_calls = toolCallNames

        // Log to request logger
        logRequest({
          timestamp: new Date().toISOString(),
          method: 'POST',
          path: '/v1/messages',
          model: activeConfig.modelId,
          endpoint: activeConfig.endpointId,
          request: {
            model: requestedModel,
            messages: body.messages?.length || 0,
            tools: body.tools?.length || 0,
            stream: true,
            systemPromptLength: body.system?.length || 0,
          },
          response: {
            status: 200,
            contentPreview: textContent.substring(0, 200),
            toolCalls: toolCallNames as string[],
            outputTokens: estimatedOutputTokens,
            inputTokens: estimatedInputTokens,
          },
          latencyMs: latency,
          error: null,
        })

        // Send to Langfuse
        sendGeneration(
          generationId,
          { model: requestedModel, messages: body.messages?.length, tools: body.tools?.length },
          output,
          activeConfig.modelId,
          { inputTokens: estimatedInputTokens, outputTokens: estimatedOutputTokens },
          latency,
        )

        controller.close()
      }
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}

// ---------------------------------------------------------------------------
// Non-streaming proxy
// ---------------------------------------------------------------------------

async function handleNonStreamingProxy(
  body: any,
  openaiBody: any,
  response: Response,
  activeConfig: ReturnType<typeof getActiveConfig>,
  generationId: string,
  startTime: number,
  requestedModel: string,
): Promise<Response> {
  const data = await response.json()
  const choice = data.choices?.[0]
  const message = choice?.message ?? {}
  const latency = Date.now() - startTime

  const contentBlocks: any[] = []
  if (message.content) contentBlocks.push({ type: 'text', text: message.content })
  if (message.tool_calls) {
    for (const tc of message.tool_calls) {
      contentBlocks.push({
        type: 'tool_use',
        id: tc.id,
        name: tc.function.name,
        input: safeJsonParse(tc.function.arguments),
      })
    }
  }

  const inputTokens = data.usage?.prompt_tokens ?? estimateTokens(JSON.stringify(openaiBody.messages))
  const outputTokens = data.usage?.completion_tokens ?? estimateTokens(message.content || '')

  // Log request
  logRequest({
    timestamp: new Date().toISOString(),
    method: 'POST',
    path: '/v1/messages',
    model: activeConfig.modelId,
    endpoint: activeConfig.endpointId,
    request: {
      model: requestedModel,
      messages: body.messages?.length || 0,
      tools: body.tools?.length || 0,
      stream: false,
      systemPromptLength: body.system?.length || 0,
    },
    response: {
      status: 200,
      contentPreview: (message.content || '').substring(0, 200),
      toolCalls: (message.tool_calls || []).map((tc: any) => tc.function?.name),
      outputTokens,
      inputTokens,
    },
    latencyMs: latency,
    error: null,
  })

  // Send to Langfuse
  sendGeneration(
    generationId,
    openaiBody,
    { content: message.content, tool_calls: message.tool_calls },
    activeConfig.modelId,
    { inputTokens, outputTokens },
    latency,
  )

  return new Response(
    JSON.stringify({
      id: data.id || `msg_${randomUUID().replace(/-/g, '')}`,
      type: 'message',
      role: 'assistant',
      model: requestedModel,
      content: contentBlocks.length ? contentBlocks : [{ type: 'text', text: '' }],
      stop_reason: choice?.finish_reason === 'tool_calls' ? 'tool_use' : 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: inputTokens, output_tokens: outputTokens },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    },
  )
}

// ---------------------------------------------------------------------------
// Main proxy handler — POST /v1/messages
// ---------------------------------------------------------------------------

export async function handleMessages(req: Request): Promise<Response> {
  const body = await req.json()
  const requestedModel = body.model
  const generationId = `gen-${randomUUID().replace(/-/g, '')}`
  const startTime = Date.now()
  const settings = getProxySettings()
  const activeConfig = getActiveConfig()

  console.log(`  Generation: ${generationId}`)
  console.log(`  Model: ${requestedModel} → ${activeConfig.modelId} @ ${activeConfig.endpointId}`)
  console.log(`  Stream: ${body.stream}`)
  console.log(`  Messages: ${body.messages?.length}`)
  console.log(`  Tools: ${body.tools?.length || 0}`)

  // Convert messages
  const messages = convertMessages(body, settings)

  // Convert tools
  const tools = body.tools?.length
    ? body.tools.map((t: any) => truncateTool(t, settings.toolDescriptionTruncation))
    : undefined

  // Build OpenAI request body
  const openaiBody: any = {
    model: activeConfig.modelId,
    messages,
    stream: true,
    max_tokens: body.max_tokens || settings.maxTokens,
    temperature: body.temperature ?? settings.temperature,
  }
  if (tools?.length) {
    openaiBody.tools = tools
    openaiBody.tool_choice = 'auto'
  }

  // Forward to backend
  const endpoint = `${activeConfig.endpointUrl.replace(/\/+$/, '')}/chat/completions`
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (activeConfig.apiKey) {
    headers.Authorization = activeConfig.apiKey.startsWith('Bearer ')
      ? activeConfig.apiKey
      : `Bearer ${activeConfig.apiKey}`
  }

  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(openaiBody),
      signal: req.signal,
    })
  } catch (err: any) {
    const latency = Date.now() - startTime
    const _estimatedInputTokens = estimateTokens(JSON.stringify(openaiBody.messages))

    logRequest({
      timestamp: new Date().toISOString(),
      method: 'POST',
      path: '/v1/messages',
      model: activeConfig.modelId,
      endpoint: activeConfig.endpointId,
      request: {
        model: requestedModel,
        messages: body.messages?.length || 0,
        tools: body.tools?.length || 0,
        stream: body.stream,
        systemPromptLength: body.system?.length || 0,
      },
      response: { status: 500, contentPreview: '', toolCalls: [], outputTokens: 0, inputTokens: 0 },
      latencyMs: latency,
      error: err.message,
    })

    sendGeneration(
      generationId,
      openaiBody,
      null,
      activeConfig.modelId,
      { inputTokens: 0, outputTokens: 0 },
      latency,
      err.message,
    )

    return new Response(
      JSON.stringify({
        type: 'error',
        error: { type: 'api_error', message: err.message },
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    )
  }

  // Handle non-OK responses
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    const latency = Date.now() - startTime

    logRequest({
      timestamp: new Date().toISOString(),
      method: 'POST',
      path: '/v1/messages',
      model: activeConfig.modelId,
      endpoint: activeConfig.endpointId,
      request: {
        model: requestedModel,
        messages: body.messages?.length || 0,
        tools: body.tools?.length || 0,
        stream: body.stream,
        systemPromptLength: body.system?.length || 0,
      },
      response: { status: response.status, contentPreview: '', toolCalls: [], outputTokens: 0, inputTokens: 0 },
      latencyMs: latency,
      error: `HTTP ${response.status}: ${err.error?.message || ''}`,
    })

    sendGeneration(
      generationId,
      openaiBody,
      err,
      activeConfig.modelId,
      { inputTokens: 0, outputTokens: 0 },
      latency,
      `HTTP ${response.status}`,
    )

    return new Response(
      JSON.stringify({
        type: 'error',
        error: { type: 'api_error', message: err.error?.message || `HTTP ${response.status}` },
      }),
      { status: response.status, headers: { 'Content-Type': 'application/json' } },
    )
  }

  // Determine response type
  const isStreaming = body.stream
  const contentType = response.headers.get('content-type') ?? ''
  const isSSE = contentType.includes('text/event-stream')

  if (isSSE && isStreaming) {
    return handleStreamingProxy(
      body,
      openaiBody,
      response,
      activeConfig,
      generationId,
      startTime,
      requestedModel,
      settings,
    )
  }

  if (isSSE && !isStreaming) {
    // Backend returned SSE but client doesn't want streaming — buffer and convert
    const fullText = await response.text()
    // Parse the SSE and extract the final result
    let finalData: any = null
    for (const line of fullText.split('\n')) {
      if (!line.startsWith('data: ')) continue
      const dataStr = line.slice(6).trim()
      if (dataStr === '[DONE]') break
      try {
        const parsed = JSON.parse(dataStr)
        if (parsed.choices?.[0]?.finish_reason) finalData = parsed
      } catch {}
    }

    if (finalData) {
      const choice = finalData.choices[0]
      const message = choice?.message || { content: '' }
      const latency = Date.now() - startTime
      const inputTokens = finalData.usage?.prompt_tokens ?? estimateTokens(JSON.stringify(openaiBody.messages))
      const outputTokens = finalData.usage?.completion_tokens ?? estimateTokens(message.content || '')

      const contentBlocks: any[] = []
      if (message.content) contentBlocks.push({ type: 'text', text: message.content })
      if (message.tool_calls) {
        for (const tc of message.tool_calls) {
          contentBlocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.function.name,
            input: safeJsonParse(tc.function.arguments),
          })
        }
      }

      logRequest({
        timestamp: new Date().toISOString(),
        method: 'POST',
        path: '/v1/messages',
        model: activeConfig.modelId,
        endpoint: activeConfig.endpointId,
        request: {
          model: requestedModel,
          messages: body.messages?.length || 0,
          tools: body.tools?.length || 0,
          stream: false,
          systemPromptLength: body.system?.length || 0,
        },
        response: {
          status: 200,
          contentPreview: (message.content || '').substring(0, 200),
          toolCalls: (message.tool_calls || []).map((tc: any) => tc.function?.name),
          outputTokens,
          inputTokens,
        },
        latencyMs: latency,
        error: null,
      })

      sendGeneration(
        generationId,
        openaiBody,
        { content: message.content, tool_calls: message.tool_calls },
        activeConfig.modelId,
        { inputTokens, outputTokens },
        latency,
      )

      return new Response(
        JSON.stringify({
          id: finalData.id || `msg_${randomUUID().replace(/-/g, '')}`,
          type: 'message',
          role: 'assistant',
          model: requestedModel,
          content: contentBlocks.length ? contentBlocks : [{ type: 'text', text: '' }],
          stop_reason: choice?.finish_reason === 'tool_calls' ? 'tool_use' : 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: inputTokens, output_tokens: outputTokens },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }

    // Fallback — couldn't parse SSE
    return new Response(
      JSON.stringify({
        type: 'error',
        error: { type: 'api_error', message: 'Failed to parse backend SSE response' },
      }),
      { status: 502, headers: { 'Content-Type': 'application/json' } },
    )
  }

  // Standard JSON response
  return handleNonStreamingProxy(body, openaiBody, response, activeConfig, generationId, startTime, requestedModel)
}

// ---------------------------------------------------------------------------
// GET /v1/models — Claude-compatible model list
// ---------------------------------------------------------------------------

export async function handleModels(): Promise<Response> {
  const models = await getAllModels()
  const config = getActiveConfig()

  // Always include the standard Claude models that Claude Code expects
  const claudeModels = [
    { id: 'claude-sonnet-4-6', object: 'model', created: Date.now(), owned_by: 'anthropic' },
    { id: 'claude-3-5-sonnet-20241022', object: 'model', created: Date.now(), owned_by: 'anthropic' },
  ]

  // Include the active backend model
  const backendModels = [{ id: config.modelId, object: 'model', created: Date.now(), owned_by: 'backend' }]

  // Include all available models from the registry
  const registryModels = models.map((m) => ({
    id: m.id,
    object: 'model',
    created: Date.now(),
    owned_by: m.owner,
  }))

  // Deduplicate by id
  const seen = new Set<string>()
  const allModels = [...claudeModels, ...backendModels, ...registryModels].filter((m) => {
    if (seen.has(m.id)) return false
    seen.add(m.id)
    return true
  })

  return new Response(JSON.stringify({ object: 'list', data: allModels }), {
    headers: { 'Content-Type': 'application/json' },
  })
}

// ---------------------------------------------------------------------------
// POST /v1/messages/count_tokens — Stub
// ---------------------------------------------------------------------------

export async function handleCountTokens(req: Request): Promise<Response> {
  const body = await req.json().catch(() => ({}))
  // Estimate tokens from the messages
  const text = JSON.stringify(body.messages || [])
  const estimatedTokens = estimateTokens(text)
  return new Response(JSON.stringify({ input_tokens: estimatedTokens }), {
    headers: { 'Content-Type': 'application/json' },
  })
}
