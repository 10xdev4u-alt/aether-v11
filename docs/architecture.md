# Claude Code Proxy v11 — Architecture Plan

## Vision

Transform the existing single-file proxy into a **full-featured proxy + dashboard** on a single port (8787). Claude Code talks to it as before, but now you get a browser-based dashboard to switch models, add custom endpoints, and inspect every request/response flowing through the proxy.

## Performance Fixes from v10

The v10 proxy has critical performance issues that v11 fixes:

| v10 Problem | v11 Fix |
|---|---|
| `totalOutput++` counts SSE chunks, not tokens — completely wrong token counts | Estimate tokens from character count (~4 chars/token) or extract from backend `usage` chunk |
| `max_tokens: body.max_tokens \|\| 8192` caps output at 8K | Default to `16384`, always pass through Claude Code's `max_tokens` when provided |
| `await response.text()` buffers entire SSE stream before re-emitting — adds latency | **Stream-through** — transform and re-emit each SSE chunk as it arrives, zero buffering |
| `inputTokens` stays 0 when backend doesn't send usage in stream | Estimate from input message length, or parse final usage chunk if available |
| System prompt truncated to 2000 chars — loses important context | **No truncation by default** (0 = pass through). Configurable limit if needed for token-constrained models |
| Tool descriptions truncated to 200 chars — loses parameter info | **No truncation by default** (0 = pass through). Configurable limit if needed |

---

## Route Map

All routes live on **port 8787**. The router distinguishes between dashboard UI, dashboard API, and proxy traffic.

| Route | Method | Purpose |
|---|---|---|
| `/` | GET | Dashboard UI — single HTML page |
| `/v1/messages` | POST | **Proxy** — Anthropic ↔ OpenAI translation |
| `/v1/models` | GET | **Proxy** — Claude-compatible model list |
| `/v1/messages/count_tokens` | POST | **Proxy** — Token count stub |
| `/health` | GET | Health check |
| `/api/models` | GET | List all available models from backend |
| `/api/models/active` | GET/PUT | Get or switch the active model |
| `/api/endpoints` | GET | List custom endpoints |
| `/api/endpoints` | POST | Add a custom endpoint |
| `/api/endpoints/:id` | PUT/DELETE | Update or delete a custom endpoint |
| `/api/endpoints/:id/test` | POST | Test connectivity to a custom endpoint |
| `/api/logs` | GET | Get recent request/response logs |
| `/api/logs/:id` | GET | Get a specific log entry with full details |
| `/api/logs` | DELETE | Clear all logs |
| `/api/config` | GET/PUT | Get or update proxy configuration |
| `/api/stats` | GET | Live stats — total requests, tokens, errors, uptime |

---

## Architecture Diagram

```mermaid
flowchart TB
    subgraph Port 8787 - Bun Server
        Router[Router - Bun.serve]
        
        Router -->|/v1/*| Proxy[Proxy Handler]
        Router -->|/api/*| API[Dashboard API]
        Router -->|/| UI[Dashboard HTML SPA]
        
        Proxy --> ModelReg[Model Registry]
        Proxy --> ReqLog[Request Logger]
        Proxy --> LF[Langfuse Module]
        
        API --> ModelReg
        API --> ReqLog
        API --> ConfigMgr[Config Manager]
        
        ModelReg --> ConfigMgr
        ConfigMgr --> File[config.json]
    end
    
    Proxy -->|OpenAI Format| Backend[LLM Backend]
    LF -->|Batch Ingest| LangfuseCloud[Langfuse Cloud]
```

---

## Data Flow — Proxy Request

```mermaid
sequenceDiagram
    participant CC as Claude Code
    participant PX as Proxy v11
    participant MR as Model Registry
    participant RL as Request Logger
    participant BE as LLM Backend
    participant LF as Langfuse

    CC->>PX: POST /v1/messages - Anthropic format
    PX->>MR: Get active model + endpoint
    MR-->>PX: model config with URL + key
    PX->>RL: Log request start
    PX->>BE: POST /chat/completions - OpenAI format
    BE-->>PX: SSE stream or JSON
    PX->>PX: Translate OpenAI → Anthropic format
    PX->>RL: Log response + tokens + latency
    PX->>LF: Send generation span
    PX-->>CC: Anthropic-format response
```

---

## File Structure

```
api_pxy/
├── server.ts              # Entry point — Bun.serve + router
├── src/
│   ├── config.ts          # Config manager — load/save config.json
│   ├── proxy.ts           # Proxy logic — Anthropic ↔ OpenAI translation
│   ├── langfuse.ts        # Langfuse observability module
│   ├── models.ts          # Model registry — backend models + custom endpoints
│   ├── logger.ts          # Request/response circular buffer logger
│   ├── dashboard-api.ts   # Dashboard API route handlers
│   └── types.ts           # Shared TypeScript types/interfaces
├── ui/
│   └── index.html         # Dashboard SPA — single HTML file with embedded CSS/JS
├── config.json            # Persisted configuration — auto-created on first run
└── plans/
    └── architecture.md    # This file
```

---

## Module Details

### 1. `server.ts` — Entry Point + Router

- Starts `Bun.serve` on port 8787
- Routes requests to the appropriate handler:
  - `/v1/*` → proxy handler
  - `/api/*` → dashboard API handler
  - `/` → serve `ui/index.html`
- Initializes all modules on startup
- Graceful shutdown handling

### 2. `src/config.ts` — Configuration Manager

**Persisted config structure** (`config.json`):
```json
{
  "port": 8787,
  "activeModelId": "z-ai/glm5",
  "activeEndpointId": "default",
  "langfuse": {
    "baseUrl": "https://cloud.langfuse.com",
    "publicKey": "",
    "secretKey": ""
  },
  "customEndpoints": [
    {
      "id": "modal-glm5",
      "name": "Modal GLM-5.1",
      "url": "https://api.us-west-2.modal.direct/v1",
      "apiKey": "Bearer modalresearch_IaTpt5dRuznYSnZEZTgOc4Aw2Ww38-OH-8iu9KQO8m8",
      "modelId": "zai-org/GLM-5.1-FP8",
      "addedAt": "2026-04-11T12:00:00Z"
    }
  ],
  "proxySettings": {
    "maxTokens": 16384,
    "temperature": 0.7,
    "systemPromptTruncation": 0,
    "toolDescriptionTruncation": 0
  }
}
```

- `load()` — Read config.json, create with defaults if missing
- `save()` — Write config.json atomically
- `get()` / `set()` — Runtime access with auto-save
- Watches for config changes and hot-reloads

### 3. `src/models.ts` — Model Registry

**Two sources of models:**

1. **Backend models** — Fetched from the default backend's `/v1/models` endpoint on startup and cached. These are the 29 models from `openai.good.hidns.vip`.

2. **Custom endpoints** — User-added endpoints stored in config. Each has its own URL, API key, and model ID.

**Active model resolution:**
```
activeEndpointId === "default"  →  use BACKEND_URL + BACKEND_API_KEY + activeModelId
activeEndpointId === "modal-glm5"  →  use that endpoint's URL + key + modelId
```

**Key functions:**
- `fetchBackendModels()` — Hit the backend `/v1/models` and cache results
- `getAllModels()` — Merge backend models + custom endpoint models
- `getActiveConfig()` — Resolve the currently active endpoint + model
- `setActiveModel(modelId)` — Switch the active model
- `setActiveEndpoint(endpointId)` — Switch to a custom endpoint
- `addCustomEndpoint(endpoint)` — Add new custom endpoint
- `removeCustomEndpoint(id)` — Remove a custom endpoint
- `testEndpoint(id)` — Send a test request to verify connectivity

### 4. `src/logger.ts` — Request/Response Logger

**Circular buffer** storing the last N requests (default: 100).

**Log entry structure:**
```json
{
  "id": "req-abc123",
  "timestamp": "2026-04-11T12:00:00Z",
  "method": "POST",
  "path": "/v1/messages",
  "model": "z-ai/glm5",
  "endpoint": "default",
  "request": {
    "model": "claude-sonnet-4-6",
    "messages": 5,
    "tools": 3,
    "stream": true,
    "systemPromptLength": 1500
  },
  "response": {
    "status": 200,
    "contentPreview": "I'll help you with that...",
    "toolCalls": ["Read", "Write"],
    "outputTokens": 450,
    "inputTokens": 1200
  },
  "latencyMs": 2300,
  "error": null
}
```

**Key functions:**
- `logRequest(entry)` — Add entry to buffer
- `getLogs(limit?, offset?)` — Get recent logs with pagination
- `getLog(id)` — Get specific log with full details
- `clearLogs()` — Clear the buffer
- `getStats()` — Aggregate stats

### 5. `src/proxy.ts` — Proxy Handler

Extracted from `server-v10.ts` with improvements:
- Uses Model Registry to resolve active endpoint + model
- Logs every request through the Request Logger
- Same Anthropic ↔ OpenAI translation logic
- **Improvement**: Stream-through instead of buffering full SSE (if possible, otherwise keep current approach)
- Better error handling with more detail in logs

### 6. `src/langfuse.ts` — Langfuse Module

Extracted from `server-v10.ts`, unchanged in functionality:
- Batch ingestion with 500ms flush
- Single trace per session
- Generation spans per request

### 7. `src/dashboard-api.ts` — Dashboard API

Handles all `/api/*` routes. Returns JSON. Validates input.

Key endpoints:
- `GET /api/models` — Returns merged model list from backend + custom
- `PUT /api/models/active` — Body: `{ modelId, endpointId? }` — switches active model
- `GET /api/endpoints` — List custom endpoints
- `POST /api/endpoints` — Add custom endpoint (validates URL format)
- `PUT /api/endpoints/:id` — Update endpoint
- `DELETE /api/endpoints/:id` — Remove endpoint
- `POST /api/endpoints/:id/test` — Test endpoint with a simple prompt
- `GET /api/logs?limit=50&offset=0` — Paginated log entries
- `GET /api/logs/:id` — Full log detail
- `DELETE /api/logs` — Clear logs
- `GET /api/stats` — Live stats
- `GET /api/config` — Current config (masks API keys)
- `PUT /api/config` — Update config

### 8. `ui/index.html` — Dashboard SPA

**Single HTML file** with embedded CSS and JavaScript. No build step, no framework — vanilla JS with a clean modern UI.

**Tabs/Sections:**

1. **Overview** — Live stats cards, active model indicator, recent requests table
2. **Models** — Grid of available models from backend, click to switch. Shows which is active.
3. **Custom Endpoints** — Form to add new endpoints, list of existing ones with edit/delete/test buttons
4. **Request Log** — Searchable/filterable table of requests. Click a row to expand and see full request/response details
5. **Settings** — Langfuse keys, proxy settings, truncation limits

**UI Tech:**
- CSS Grid + Flexbox layout
- Dark theme matching developer aesthetic
- Auto-refresh every 5s for Overview and Request Log
- Fetch API for all dashboard calls
- No external dependencies — fully self-contained

---

## Model Switching — How It Works

```mermaid
flowchart LR
    UI[Dashboard UI] -->|PUT /api/models/active| API[Dashboard API]
    API -->|setActiveModel| MR[Model Registry]
    MR -->|save| CFG[config.json]
    
    CC[Claude Code] -->|POST /v1/messages| PX[Proxy]
    PX -->|getActiveConfig| MR
    MR -->|URL + key + modelId| PX
    PX -->|Forward to correct backend| BE[LLM Backend]
```

When you switch models in the dashboard:
1. Dashboard sends `PUT /api/models/active` with the new model ID
2. Model Registry updates the active model and saves to `config.json`
3. **Next request** from Claude Code automatically uses the new model
4. No restart needed — hot-swap!

When you add a custom endpoint:
1. Dashboard sends `POST /api/endpoints` with URL, API key, model ID
2. Saved to `config.json` under `customEndpoints`
3. Appears in the Models tab as a switchable option
4. Can test it before switching to it

---

## Key Design Decisions

| Decision | Rationale |
|---|---|
| Single port 8787 | No separate UI server needed, simpler deployment |
| Vanilla HTML/CSS/JS for dashboard | No build step, no npm dependencies, Bun runs it directly |
| config.json for persistence | Survives restarts, human-readable, easy to edit manually |
| Circular buffer for logs | Memory-bounded, no database needed, last 100 requests |
| Hot-swap model switching | No restart needed, instant switching from dashboard |
| API keys masked in dashboard | Security — never expose full keys in the UI |
| Backend models cached on startup | Avoid hitting /v1/models on every request |

---

## Migration from v10 → v11

| v10 | v11 |
|---|---|
| Single file `server-v10.ts` | Modular `server.ts` + `src/` directory |
| Hardcoded model in CONFIG | Dynamic model switching via dashboard |
| No UI | Full dashboard SPA on same port |
| No persistence | `config.json` survives restarts |
| No request logging | Circular buffer with full req/res details |
| No custom endpoints | Add any OpenAI-compatible endpoint from dashboard |
| `server-v10.ts` kept as reference | New `server.ts` as entry point |

---

## Implementation Order

1. **Types** — `src/types.ts` — shared interfaces
2. **Config** — `src/config.ts` — load/save config.json
3. **Models** — `src/models.ts` — model registry + custom endpoints
4. **Logger** — `src/logger.ts` — request/response logging
5. **Langfuse** — `src/langfuse.ts` — extracted from v10
6. **Proxy** — `src/proxy.ts` — extracted + improved from v10
7. **Dashboard API** — `src/dashboard-api.ts` — all /api/* routes
8. **Dashboard UI** — `ui/index.html` — the SPA
9. **Server** — `server.ts` — entry point wiring everything together
10. **Testing** — manual testing with Claude Code
