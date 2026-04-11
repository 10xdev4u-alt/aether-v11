# Changelog

## v11.0.0

Complete rewrite from single-file proxy to modular architecture with dashboard.

### Added
- Modular source structure (`src/` directory)
- Browser-based dashboard UI on same port
- Hot-swap model switching from dashboard
- Custom endpoint management (add, edit, delete, test)
- Request/response logging with circular buffer
- Langfuse observability with batch ingestion
- Dashboard REST API (`/api/*` routes)
- Config persistence via `config.json`
- Streaming SSE passthrough (zero buffering)
- Better token estimation (~4 chars/token)
- Configurable truncation for system prompts and tool descriptions
- Health check endpoint

### Changed from v10
- Single file → modular `server.ts` + `src/` directory
- Hardcoded model → dynamic model switching via dashboard
- No UI → full dashboard SPA on same port
- No persistence → `config.json` survives restarts
- No request logging → circular buffer with full details
- No custom endpoints → add any OpenAI-compatible endpoint
- Buffered SSE → stream-through for lower latency
