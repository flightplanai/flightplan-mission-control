# Docker Quickstart (Turnkey Local Stack)

This guide covers running FlightPlan Mission Control with Docker Compose and the helper
tooling added for container packaging, OpenAPI synchronization and the terminal dashboard.

## 1. Prerequisites

- Docker Engine 24+ with the Compose v2 plugin (`docker compose version`).
- Ports `3100` and `4100` free on the host.

## 2. Start the stack

```sh
cp .env.example .env
docker compose up -d --build
# or: make docker-up
```

- Web panel: <http://localhost:3100> (create the first admin at `/setup`).
- API: <http://localhost:4100/api/health> (interactive OpenAPI docs at `/docs`).

Follow logs or stop the stack:

```sh
make docker-logs      # docker compose logs -f
make docker-down      # docker compose down (keeps named volumes)
```

### Loopback-only binding (`FMC_BIND`)

Ports are published with `"${FMC_BIND:-127.0.0.1}:4100:4100"` and
`"${FMC_BIND:-127.0.0.1}:3100:3100"`. By default only processes on this machine can reach
the API and web UI. To expose them on a LAN/Tailscale interface set `FMC_BIND` in `.env`
(for example `FMC_BIND=0.0.0.0`) **only** behind a TLS-terminating reverse proxy and a
restricted network.

## 3. Storage, secrets and scheduler settings

- Named volume `mc-data` is mounted at `/data` in the `api` container; the API runs with
  `FMC_DATA_DIR=/data` and stores SQLite at `/data/mc.sqlite3` by default.
- API containers run as non-root `fmc` (UID/GID `10001`); `/data` is owned by `10001:10001`.
  If you migrate an older volume whose files are root-owned, run once:
  `docker run --rm -v flightplan-mission-control_mc-data:/data alpine chown -R 10001:10001 /data`
- `web` runs as the non-root `node` user on `node:22-alpine`.
- `api` has a Python stdlib `urllib.request` healthcheck against `/api/health` (10s interval,
  3s timeout, 15s start period, 5 retries). `web` uses `depends_on` with
  `condition: service_healthy`, so the panel only starts after the API passes health checks.
  Both services use `restart: unless-stopped`.
- `FMC_SECRET_KEY` in `.env.example` is optional and blank by default: `api/app/config.py`
  does not require a secret-key env var (browser sessions are random DB-backed bearer
  tokens), and local state persists in `/data`.
- `FMC_SCHEDULER_ENABLED=true` enables the cron/interval scheduler loop in the API.

## 4. API URL build arguments and standalone Next.js layout

`Dockerfile.web` is a three-stage `node:22-alpine` build (`deps` -> `build` -> `runner`).
Two build args are baked during `npm run build`:

| Build arg | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4100` | URL the browser uses to reach the API. |
| `FMC_API_INTERNAL_URL` | `http://api:4100` | URL used by the Next.js server-side `/api/*` rewrite inside Compose (`next.config.mjs` bakes rewrites at build time). |

Changing either value requires rebuilding the web image:
`docker compose up -d --build web`.

`web/next.config.mjs` sets `output: "standalone"` and does **not** set `outputFileTracingRoot`.
Because the build runs in `/web` with its own `package-lock.json`, Next emits
`.next/standalone/server.js` (not a nested monorepo subpath). The `build` stage copies the
standalone output (including minimal `node_modules` and `server.js`) into `/runtime`,
then copies `.next/static` into `/runtime/.next/static` and `public` (when present) into
`/runtime/public`. The `runner` stage places all of `/runtime` at `/app` and starts with
`CMD ["node", "server.js"]`. If `outputFileTracingRoot` is ever added and nests
`server.js` under a subdirectory, the Dockerfile's `find` fallback still normalizes it
so `/app/server.js` exists.

## 5. Image builds from the repository root

Both Compose services build with context `.` (repository root). BuildKit loads
`Dockerfile.api.dockerignore` / `Dockerfile.web.dockerignore` in preference to
root `.dockerignore`; all three exclude `.git`, `node_modules`, `.next`,
virtualenvs, nested `.env`/`.env.*` (except `.env.example`), private keys,
`.npmrc` and SQLite files at any depth. The API runtime image copies only
`api/app/` (never `tests/` or local data).

```sh
docker build -f Dockerfile.api -t flightplan-mission-control-api .
docker build -f Dockerfile.web \
  --build-arg NEXT_PUBLIC_API_URL=http://localhost:4100 \
  --build-arg FMC_API_INTERNAL_URL=http://api:4100 \
  -t flightplan-mission-control-web .
```

## 6. Optional PostgreSQL profile

The default stack needs no external database. To run PostgreSQL 16 as well:

1. In `.env` set `POSTGRES_PASSWORD` to a strong local password (there is no
   committed default password) and set matching
   `DATABASE_URL=postgresql+psycopg://fmc:<url-encoded-password>@postgres:5432/fmc`.
2. Run `docker compose --profile postgres up -d --build` (or `make compose-postgres`).

## 7. Makefile targets

- `make dev` — run API (4100) and web (3100) locally with hot reload (`scripts/dev.sh`).
- `make test` — run API pytest, web vitest, CLI pytest and agent pytest.
- `make openapi` — generate repository-root `openapi.json` from `app.main:app`.
- `make openapi-check` — verify `openapi.json` matches the live FastAPI schema.

## 8. OpenAPI export and sync check

Both scripts add `api/` to `sys.path` and set `DATABASE_URL` to in-memory SQLite via
`os.environ.setdefault(...)` before importing `app.main`, so they can be invoked from
any working directory without touching your local SQLite database:

```sh
python3 scripts/export_openapi.py                  # writes <repo>/openapi.json
python3 scripts/export_openapi.py --stdout         # prints JSON to stdout
python3 scripts/export_openapi.py --output /tmp/openapi.json
python3 scripts/check_openapi_sync.py              # exits 0 if in sync, 1 with guidance otherwise
python3 scripts/check_openapi_sync.py --spec /tmp/openapi.json
```

The committed `openapi.json` at the repository root is maintained by the release lead on
`main` — running `--output` with a temporary path is the recommended way to smoke-test.

## 9. Terminal dashboard (`fmc tui`)

`fmc` is packaged in `cli/` (`pip install -e ./cli` or run with `PYTHONPATH=cli:agent python -m fmc_cli`).
It reuses the stored `fmc login` session (or `--api-url` / `--token` / `FMC_API_URL` / `FMC_TOKEN` /
`FMC_AGENT_TOKEN`):

```sh
fmc tui                      # live refreshing dashboard (default 5s interval)
fmc tui --interval 2 --color # colored ANSI frame, 2s refresh
fmc tui --once               # print one plain frame and exit
```

`--once` is script-friendly: when the API is offline or returns an error, each request falls
back to an empty list, a `Warning:` line is shown in the frame, and the command still exits `0`.
Press `Ctrl+C` in interactive mode to clear ANSI state and exit `0`.
