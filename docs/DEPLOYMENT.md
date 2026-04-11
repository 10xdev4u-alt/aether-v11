# Deployment Guide

## Option 1: Direct (Bun)

```bash
# Install Bun
curl -fsSL https://bun.sh/install | bash

# Clone and configure
git clone https://github.com/10xdev4u-alt/aether-proxy.git
cd aether-proxy
cp config.example.json config.json
cp .env.example .env

# Edit config with your keys
nano config.json
nano .env

# Start
bun run server.ts
```

## Option 2: systemd

```bash
# Copy the service file
sudo cp aether-proxy-v11.service /etc/systemd/system/

# Create .env file with your variables
cp .env.example .env
nano .env

# Enable and start
sudo systemctl daemon-reload
sudo systemctl enable aether-proxy-v11
sudo systemctl start aether-proxy-v11

# Check status
sudo systemctl status aether-proxy-v11
journalctl -u aether-proxy-v11 -f
```

## Option 3: Docker

```bash
# Build and run
docker compose up -d

# View logs
docker compose logs -f

# Stop
docker compose down
```

## Reverse Proxy (Production)

For TLS and domain support, put Aether Proxy behind nginx or Caddy:

### nginx
```nginx
server {
    listen 443 ssl;
    server_name proxy.example.com;

    ssl_certificate /path/to/cert.pem;
    ssl_certificate_key /path/to/key.pem;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 86400;
    }
}
```

### Caddy
```
proxy.example.com {
    reverse_proxy localhost:8787
}
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PROXY_PORT` | 8787 | Port to listen on |
| `BACKEND_URL` | — | Default backend API URL |
| `BACKEND_API_KEY` | — | Default backend API key |
| `BACKEND_MODEL` | — | Default model ID |
| `LANGFUSE_BASE_URL` | https://cloud.langfuse.com | Langfuse instance URL |
| `LANGFUSE_PUBLIC_KEY` | — | Langfuse public key |
| `LANGFUSE_SECRET_KEY` | — | Langfuse secret key |
