# Dashboard Guide

The Aether Proxy dashboard is a single-page app served at `http://localhost:8787/`.

## Overview Tab

- Live stats cards: total requests, input/output tokens, errors, average latency, uptime
- Active model indicator
- Recent requests table

## Models Tab

- Grid of all available models from the backend and custom endpoints
- Click any model to switch the active model
- Active model is highlighted
- Refresh button to re-fetch models from the backend

## Custom Endpoints Tab

- Form to add new OpenAI-compatible endpoints
- Each endpoint has: name, URL, API key, model ID
- Edit, delete, and test buttons for each endpoint
- Test sends a simple prompt to verify connectivity and measure latency

## Request Log Tab

- Searchable table of recent requests (last 200)
- Click a row to see full request/response details
- Filter by model, endpoint, status
- Clear all logs button

## Settings Tab

- Proxy settings: max tokens, temperature, truncation limits
- Langfuse settings: base URL, public key, secret key
- All changes are saved to `config.json` immediately

## Auto-Refresh

The Overview and Request Log tabs auto-refresh every 5 seconds.
