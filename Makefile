SHELL := /bin/sh
PYTHON ?= python3
API_PORT ?= 4100
WEB_PORT ?= 3100
COMPOSE ?= docker compose

.DEFAULT_GOAL := help

.PHONY: help dev test test-api test-web test-cli test-agent test-ops typecheck build \
	compose-up compose-down compose-logs compose-postgres docker-up docker-down \
	docker-logs docker-build openapi openapi-check smoke check-yaml

help: ## Show available targets
	@awk 'BEGIN {FS = ":.*?## "} /^[a-zA-Z_-]+:.*?## / {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

dev: ## Run API (4100) and web (3100) locally with hot reload
	./scripts/dev.sh

test: test-api test-web test-cli test-agent test-ops ## Run API/web vitest/CLI/agent and packaging security tests

test-api: ## Run API tests with pytest (skipped when api/ is absent)
	@if [ -d api ] && ls api/tests/test_*.py >/dev/null 2>&1; then \
		echo "==> api: pytest"; \
		(cd api && $(PYTHON) -m pytest -q); \
	else \
		echo "==> api: no tests found, skipping"; \
	fi

test-web: ## Run web vitest tests (skipped when web/ is absent)
	@if [ -d web ]; then \
		echo "==> web: vitest"; \
		(cd web && npm test); \
	else \
		echo "==> web: missing, skipping"; \
	fi

test-cli: ## Run CLI tests with pytest (skipped when cli/ has none)
	@if [ -d cli ] && ls cli/tests/test_*.py >/dev/null 2>&1; then \
		echo "==> cli: pytest"; \
		(cd cli && PYTHONPATH=../agent:. $(PYTHON) -m pytest -q); \
	else \
		echo "==> cli: no tests found, skipping"; \
	fi

test-agent: ## Run agent runtime tests with pytest (skipped when agent/ has none)
	@if [ -d agent ] && ls agent/tests/test_*.py >/dev/null 2>&1; then \
		echo "==> agent: pytest"; \
		(cd agent && $(PYTHON) -m pytest -q); \
	else \
		echo "==> agent: no tests found, skipping"; \
	fi

test-ops: ## Run packaging/secret-scan/dependency-confusion regression tests
	$(PYTHON) -m pytest -q tests/test_packaging_security.py

typecheck: ## Typecheck the web app (skipped when web/ is absent)
	@if [ -d web ]; then \
		echo "==> web: typecheck"; \
		(cd web && npm run typecheck); \
	fi

openapi: ## Export FastAPI OpenAPI schema to openapi.json
	$(PYTHON) scripts/export_openapi.py

openapi-check: ## Verify committed openapi.json matches the live API schema
	$(PYTHON) scripts/check_openapi_sync.py

build docker-build: ## Build the API and web container images
	$(COMPOSE) build

docker-up: ## Build and start the stack in the background (detached)
	$(COMPOSE) up -d --build
	@echo "Web: http://localhost:3100  API: http://localhost:4100"

docker-down: ## Stop the stack (named volumes are kept)
	$(COMPOSE) down

docker-logs: ## Follow logs from the stack
	$(COMPOSE) logs -f

compose-up: docker-up ## Alias for docker-up

compose-down: docker-down ## Alias for docker-down

compose-logs: docker-logs ## Alias for docker-logs

compose-postgres: ## Start the stack with the optional postgres profile (set POSTGRES_PASSWORD and DATABASE_URL in .env first)
	$(COMPOSE) --profile postgres up --build -d

smoke: ## Smoke-test a running stack (API + web)
	./scripts/smoke.sh

check-yaml: ## Validate docker-compose.yml and workflow YAML (requires PyYAML)
	@$(PYTHON) scripts/check_yaml.py
