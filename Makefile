.PHONY: dev start lint format typecheck clean

dev:
	bun run --watch server.ts

start:
	bun run server.ts

lint:
	biome check src/ server.ts

format:
	biome format --write src/ server.ts

typecheck:
	tsc --noEmit

clean:
	rm -rf dist/ node_modules/

docker-build:
	docker compose build

docker-up:
	docker compose up -d

docker-down:
	docker compose down
