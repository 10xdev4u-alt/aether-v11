# Contributing to Aether Proxy

Thanks for your interest! Here's how to get started.

## Development Setup

```bash
git clone https://github.com/10xdev4u-alt/aether-proxy.git
cd aether-proxy
cp config.example.json config.json
# Edit config.json with your API keys
bun install
bun run dev
```

## Code Style

- TypeScript with strict mode
- 2-space indentation
- Single quotes
- Trailing commas
- Run `bun run format` before committing

## Commit Conventions

Use conventional commit prefixes:

- `feat:` — New feature
- `fix:` — Bug fix
- `docs:` — Documentation
- `chore:` — Tooling, config, cleanup
- `refactor:` — Code restructuring
- `test:` — Test additions

## Pull Requests

1. Fork the repo
2. Create a feature branch
3. Make your changes
4. Run `bun run lint` and `bun run typecheck`
5. Submit a PR with a clear description

## Security

**Never commit API keys or secrets.** The `config.json` file is gitignored for this reason. Use `config.example.json` as a template.
