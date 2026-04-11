# Aether Proxy v11

Bun-based reverse proxy that translates Anthropic API format to OpenAI format — with a built-in dashboard for model switching, custom endpoints, and request observability via Langfuse.

## Features

- **API Translation** — Transparently converts between Anthropic and OpenAI API formats
- **Streaming Support** — Low-latency SSE stream-through with zero buffering
- **Dashboard UI** — Browser-based dashboard on the same port for model management
- **Hot-Swap Models** — Switch models and endpoints without restarting
- **Custom Endpoints** — Add any OpenAI-compatible backend from the dashboard
- **Request Logging** — Circular buffer with full request/response details
- **Langfuse Integration** — Observability with batch ingestion to Langfuse Cloud
- **Single Port** — Everything runs on port 8787 (proxy + dashboard + API)

## Quick Start

```bash
# Install Bun (if not already)
curl -fsSL https://bun.sh/install | bash

# Clone and run
git clone https://github.com/10xdev4u-alt/aether-proxy.git
cd aether-proxy
cp config.example.json config.json
# Edit config.json with your API keys
bun run server.ts
```

Then point your client:
```bash
ANTHROPIC_BASE_URL=http://localhost:8787 your-client
```

Open the dashboard: http://localhost:8787/

## Architecture

```
Client (Anthropic format) → Proxy (:8787) → LLM Backend (OpenAI format)
                                    ↓
                          Dashboard UI + API
                          Request Logger
                          Langfuse Observability
```

## Routes

| Route | Method | Purpose |
|---|---|---|
| `/v1/messages` | POST | Proxy — Anthropic to OpenAI translation |
| `/v1/models` | GET | Proxy — Model list |
| `/v1/messages/count_tokens` | POST | Proxy — Token count estimation |
| `/health` | GET | Health check |
| `/` | GET | Dashboard UI |
| `/api/models` | GET | List all models |
| `/api/models/active` | GET/PUT | Get or switch active model |
| `/api/endpoints` | GET/POST | List or add custom endpoints |
| `/api/endpoints/:id` | GET/PUT/DELETE | Manage a specific endpoint |
| `/api/endpoints/:id/test` | POST | Test endpoint connectivity |
| `/api/logs` | GET/DELETE | Request logs |
| `/api/stats` | GET | Live stats |
| `/api/config` | GET/PUT | Proxy configuration |
| `/api/settings/proxy` | GET/PUT | Proxy settings |
| `/api/settings/langfuse` | GET/PUT | Langfuse settings |

## Configuration

Copy `config.example.json` to `config.json` and fill in your values:

```json
{
  "port": 8787,
  "activeModelId": "your-model-id",
  "activeEndpointId": "default",
  "langfuse": {
    "baseUrl": "https://cloud.langfuse.com",
    "publicKey": "",
    "secretKey": ""
  },
  "customEndpoints": [],
  "proxySettings": {
    "maxTokens": 16384,
    "temperature": 0.7,
    "systemPromptTruncation": 0,
    "toolDescriptionTruncation": 0
  }
}
```

Environment variables can also be used — see `.env.example`.

## Development

```bash
bun run dev      # Run with auto-reload
bun run lint     # Check code with Biome
bun run format   # Format code with Biome
```

## License

MIT
