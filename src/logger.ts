/**
 * Claude Code Proxy v11 — Request/Response Logger
 * 
 * Circular buffer storing the last N requests with full details.
 * Provides stats aggregation and paginated access.
 */

import { randomUUID } from 'crypto'
import type { LogEntry, LogStats } from './types'

const MAX_LOG_SIZE = 200

const logs: LogEntry[] = []
let totalRequests = 0
let totalInputTokens = 0
let totalOutputTokens = 0
let totalErrors = 0
let totalLatencyMs = 0
const startTime = Date.now()

/**
 * Add a log entry to the circular buffer.
 */
export function logRequest(entry: Omit<LogEntry, 'id'>): string {
  const id = `req-${randomUUID().replace(/-/g, '').substring(0, 12)}`
  const fullEntry: LogEntry = { id, ...entry }

  logs.push(fullEntry)
  if (logs.length > MAX_LOG_SIZE) logs.shift()

  // Update stats
  totalRequests++
  totalInputTokens += entry.response.inputTokens
  totalOutputTokens += entry.response.outputTokens
  totalLatencyMs += entry.latencyMs
  if (entry.error) totalErrors++

  return id
}

/**
 * Get recent log entries with optional pagination.
 */
export function getLogs(limit: number = 50, offset: number = 0): LogEntry[] {
  return logs.slice(offset, offset + limit)
}

/**
 * Get a specific log entry by ID.
 */
export function getLog(id: string): LogEntry | undefined {
  return logs.find(l => l.id === id)
}

/**
 * Clear all logs.
 */
export function clearLogs(): void {
  logs.length = 0
}

/**
 * Get aggregate stats.
 */
export function getStats(): LogStats {
  return {
    totalRequests,
    totalInputTokens,
    totalOutputTokens,
    totalErrors,
    avgLatencyMs: totalRequests > 0 ? Math.round(totalLatencyMs / totalRequests) : 0,
    uptime: Math.round((Date.now() - startTime) / 1000),
  }
}

/**
 * Get the number of stored logs.
 */
export function getLogCount(): number {
  return logs.length
}
