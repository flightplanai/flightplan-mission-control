# Integrations backend

Optional, self-contained integrations module for FlightPlan Mission Control.
It is mounted by `api/app/main.py` via:

```python
from .integrations.router import router as integrations_router
app.include_router(integrations_router)
```

`router` uses full paths, so no prefix is required. `register(app)` is also
exported as a convenience hook.

## Routes

- `GET /api/mc/integrations` — list all integration types and non-secret fields
- `GET /api/mc/integrations/{type}` — one integration
- `PATCH /api/mc/integrations/{type}` — update non-secret fields; secret fields
  are write-only. An empty or omitted secret preserves the stored value.
  `clear_secret` accepts `true`, a field name, a list of field names, or
  `{field: true}` and removes stored secrets.
- `POST /api/mc/integrations/{type}/test` — bounded connection probe
  (`{ok, message, details?, type, checked_at}`)
- `GET /api/mc/files` — list artifacts metadata (`{items,total}`, `limit`/`offset`)
- `POST /api/mc/files` — upload an artifact. Accepts `multipart/form-data` with a
  `file` part (uses `python-multipart` when installed, with a stdlib fallback so
  the default API dependencies work) or a raw request body with a `filename`
  query parameter / `X-Filename` header.
- `GET /api/mc/files/{id}`, `GET /api/mc/files/{id}/download`,
  `DELETE /api/mc/files/{id}` — artifact metadata, download and delete
- `GET /api/mc/hosting/products`, `GET|POST /api/mc/hosting/instances`,
  `DELETE /api/mc/hosting/instances/{id}` — hosting / agentic hosting

Integration types: `flightplan`, `local_models`, `s3`, `hosting`,
`agentic_hosting` (field definitions live in `config.py`).

## Config storage and secret handling

- Config is stored in `$FMC_DATA_DIR/integrations.json` (default `./data`),
  written atomically with mode `0600`. Artifact metadata is stored in
  `$FMC_DATA_DIR/files_index.json` (mode `0600`).
- Secrets are never returned by the API. Responses include `configured: true`,
  per-field `configured` flags (`secrets_configured`) and field descriptors
  with `secret: true`; secret values themselves are omitted.
- Secrets are never written to logs, error messages, or probe details.
- **Limitation (v0.1):** secrets are stored in plaintext inside the `0600`
  JSON file. There is no at-rest encryption or KMS integration yet; protect
  the data directory and back it up accordingly. This is acceptable for the
  local-first v0.1 profile and documented in line with `docs/CONTRACTS.md`.

## Environment

- `FMC_DATA_DIR` — data directory (default `./data`). Artifact blobs for the
  local S3 driver are stored in `$FMC_DATA_DIR/files`.
- `FMC_MAX_UPLOAD_BYTES` — maximum upload size (default 52428800 / 50 MiB).

## Drivers

- **local_models** — `httpx` GET to `{base_url}/models` with a 5 s timeout.
- **flightplan** — `httpx` GET to `{base_url}/api/health`, falling back to
  `/v1/models` on 404 (5 s timeout).
- **s3** — `local` stores blobs under `FMC_DATA_DIR/files`. `minio`,
  `s3_compatible` and `flightplan` use boto3 (optional dependency, lazy
  import); when boto3 is missing or the endpoint is unreachable the API
  returns a clear 503/`ok:false` result instead of crashing. Tests inject a
  fake client via `storage.make_s3_client`.
- **hosting / agentic_hosting** — `local_docker` shells out to the Docker CLI
  with argument lists and timeouts (no shell); if Docker is absent the test
  endpoint returns `ok:false` and hosting routes return a clear 503 stub.
  `flightplan` proxies to `{flightplan_base_url}/api/hosting/...` with a
  bearer token and 8 s timeout.

## Auth

Routes depend on `from ..deps import get_current_user` (provided by api-core).
When `api/app/deps.py` is absent (standalone worktree/tests) a fallback that
returns 401 is defined; tests override `app.dependency_overrides[get_current_user]`.
