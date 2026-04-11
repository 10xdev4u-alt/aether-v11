FROM oven/bun:1 AS base
WORKDIR /app

FROM base AS install
COPY package.json bunfig.toml ./
RUN bun install --frozen-lockfile || true

FROM base AS release
COPY --from=install /app/node_modules ./node_modules
COPY . .

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -sf http://localhost:8787/health || exit 1

CMD ["bun", "run", "server.ts"]
