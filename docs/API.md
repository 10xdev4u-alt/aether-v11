# API Reference

Base URL: `http://localhost:8787`

## Proxy Endpoints

### POST /v1/messages

Translate and forward a message request from Anthropic to OpenAI format.

**Request:** Anthropic Messages API format

**Response:** Anthropic Messages API format (streaming or non-streaming)

### GET /v1/models

List available models in Anthropic-compatible format.

**Response:**
```json
{
  "object": "list",
  "data": [
    { "id": "model-id", "object": "model", "created": 1234567890, "owned_by": "provider" }
  ]
}
```

### POST /v1/messages/count_tokens

Estimate token count for a message.

**Response:**
```json
{ "input_tokens": 1234 }
```

### GET /health

Health check with current config info.

**Response:**
```json
{
  "status": "ok",
  "backend": "https://api.example.com/v1",
  "model": "model-id",
  "endpoint": "ep-abc123",
  "uptime": 3600,
  "totalRequests": 42,
  "langfuse": true,
  "traceId": "trace-abc123",
  "sessionId": "session-xyz"
}
```

---

## Dashboard API

### Models

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/models` | List all models (backend + custom) |
| POST | `/api/models/refresh` | Force refresh backend model cache |
| GET | `/api/models/active` | Get active model config |
| PUT | `/api/models/active` | Switch active model |

**PUT /api/models/active body:**
```json
{ "modelId": "new-model", "endpointId": "ep-abc123" }
```

### Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/endpoints` | List custom endpoints (keys masked) |
| POST | `/api/endpoints` | Add custom endpoint |
| GET | `/api/endpoints/:id` | Get endpoint details |
| PUT | `/api/endpoints/:id` | Update endpoint |
| DELETE | `/api/endpoints/:id` | Delete endpoint |
| POST | `/api/endpoints/:id/test` | Test endpoint connectivity |

**POST /api/endpoints body:**
```json
{ "name": "My Endpoint", "url": "https://api.example.com/v1", "apiKey": "key", "modelId": "model" }
```

### Logs

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/logs?limit=50&offset=0` | Paginated request logs |
| GET | `/api/logs/:id` | Specific log entry |
| DELETE | `/api/logs` | Clear all logs |

### Stats & Config

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/stats` | Live stats (requests, tokens, errors, uptime) |
| GET | `/api/config` | Current config (keys masked) |
| PUT | `/api/config` | Update config |
| GET | `/api/settings/proxy` | Proxy settings |
| PUT | `/api/settings/proxy` | Update proxy settings |
| GET | `/api/settings/langfuse` | Langfuse config (keys masked) |
| PUT | `/api/settings/langfuse` | Update Langfuse config |
