# Security Policy

## Reporting Vulnerabilities

If you discover a security vulnerability, please **do not** open a public issue. Instead, email 10xdev4u@gmail.com with the details.

## API Key Handling

- API keys are stored in `config.json`, which is **gitignored** and never committed
- Dashboard API masks keys in responses (shows first 4 + last 4 chars only)
- Use `config.example.json` as a template — it contains placeholder values only
- Environment variables (`.env`) are also gitignored

## Best Practices

- Never commit `config.json` or `.env` files
- Rotate API keys if they are accidentally exposed
- Use the least-privileged API keys possible for custom endpoints
- Run behind a reverse proxy (nginx, caddy) for TLS termination in production
