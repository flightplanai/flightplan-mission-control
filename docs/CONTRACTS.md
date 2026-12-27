# Current functional contracts

Base URLs: web `http://localhost:3100`, API `http://localhost:4100`.

## API conventions

- JSON; errors `{ "detail": "message" }` with appropriate HTTP status.
- Auth: `Authorization: Bearer <token>` for every `/api/mc/*` route. Public: `GET /api/health`, `GET /api/auth/status`, `POST /api/auth/setup`, `POST /api/auth/login`, and `POST /api/mc/enrollment-codes/claim` (rate-limited 10/min/IP, single-use codes).
- Auth responses: `{ "token": "...", "user": { "id": "...", "email": "...", "name": "...", "role": "admin"|"member" } }`.
- IDs are UUID strings; timestamps ISO-8601 UTC.
- Pagination optional via `limit`/`offset`, responses for lists are either arrays or `{ "items": [...], "total": N }` (prefer `{items,total}` for collection endpoints; frontend accepts both via helper).

### Auth

- `GET /api/auth/status` → `{ "setup_required": bool, "local_enabled": true }`
- `POST /api/auth/setup` `{email,password,name?}` → creates first admin only when no users exist; returns auth response. 409 if already initialized.
- `POST /api/auth/login` `{email,password}` → auth response. 401 invalid.
- `GET /api/auth/me` → `{ "user": {...} }`; `POST /api/auth/logout` → `{ok:true}` (deletes the bearer session row).
- `GET /api/auth/users` (admin only) → `{items:[{id,email,name,role}],total}`; `POST /api/auth/users` (admin only) `{email,password (8+),name?,role:"admin"|"member"}` → 201 `UserOut` (409 duplicate email, 403 non-admin).

### Mission Control core (all require bearer)

- `GET /api/mc/overview` → `{ "projects": n, "agents": n, "tasks_open": n, "approvals_pending": n, "unread_messages": n, "recent_audit": [...] }`
- `GET /api/mc/notifications` → `{items:[{id,type,title,summary,severity,target,href,created_at,read_at}]}` derived from pending approvals, offline/disabled agents and stale active work; bounded at 100.
- `GET /api/mc/search?q=...&limit=12` → `{projects,tasks,agents,messages}` grouped bounded results. Non-empty query, maximum 120 characters and 50 results per group.
- `GET /api/mc/export` (human admin) → partial JSON workspace export with `schema_version:1`, timestamp and core collections; excludes users, sessions, tokens and integration secrets. It is not a full database backup and there is no API import endpoint. `settings.features` uses the shared recursive credential filter described below, including credentials inside JSON-encoded objects and lists.
- Projects: `GET|POST /api/mc/projects`; `GET|PATCH|DELETE /api/mc/projects/{id}`. Project object: `{id,name,slug?,description,status,created_at,updated_at,agent_ids:[...]}`.
- Agents: `GET|POST /api/mc/agents`; `GET|PATCH|DELETE /api/mc/agents/{id}`. Agent object: `{id,name,role?,description?,project_ids:[...],status:"online"|"stale"|"offline"|"never_connected"|"disabled",model_provider?,model_id?,scopes:[...],last_seen_at,created_at,token_last_four?}`. Never return raw tokens/token hashes.
- Agent tokens: `GET /api/mc/agents/{id}/tokens` (metadata only); `POST /api/mc/agents/{id}/tokens` `{label?,scopes?}` → `{token:"fmc_...",...metadata}` (secret only at creation); `POST /api/mc/agents/{id}/tokens/{token_id}/rotate` → new token; `DELETE /api/mc/agents/{id}/tokens/{token_id}` → 204.
- Tasks: `GET|POST /api/mc/tasks` (query `project_id` optional); `GET|PATCH|DELETE /api/mc/tasks/{id}`. Task: `{id,project_id,title,description,status:"queued"|"in_progress"|"blocked"|"done"|"failed"|"cancelled",assignee_agent_id?,result?,created_by?,created_at,updated_at}`. `DELETE` returns 409 `Cancel open tasks before deleting them.` for non-terminal statuses and 204 for terminal tasks (`done`/`completed`/`cancelled`/`failed`).
- Agents runtime helpers: `GET /api/mc/agents/me` (agent bearer token → own `AgentOut`, 403 for user principals) and `POST /api/mc/agents/{id}/heartbeat` (self agent token or user → touches `last_seen_at` and sets status `online`, cross-agent 403).
- Agent directives: `POST /api/mc/directives` (operator `messages:write`, 201 `DirectiveOut`); `GET /api/mc/directives` (`agent_id?`, `status?`, `limit` default 100 max 200, `offset` default 0 → `{items,total}`, agent principals restricted to their own directives); `POST /api/mc/directives/{id}/ack` and `POST /api/mc/directives/{id}/complete` `{result?}` (target agent or operator; cross-agent 403; idempotent). `DirectiveOut`: `{id,agent_id,project_id?,body,status:"pending"|"acknowledged"|"completed",created_by?,created_at,acknowledged_at?,completed_at?,result?}`.
- Server push (SSE + webhooks):
  - `GET /api/mc/events/stream` (operator bearer + `messages:read`) → `text/event-stream`: `: connected` on open, `: ping` keepalives every 15s, frames `event: <type>\ndata: {"type":...,"data":...}\n\n` with `MessageOut`, `DirectiveOut` or compact task objects. Event types: `message.created`, `directive.created`, `directive.updated`, `task.updated`.
  - `GET /api/mc/agents/{id}/events` (operator session OR that agent's bearer token; other agent token 403) → SSE stream filtered to non-agent messages with `agent_id == id`, directives for `id` (created/updated), and `task.updated` for tasks assigned to `id`.
  - Optional server webhooks (`FMC_PUSH_WEBHOOK_URLS`) POST `{type, data}` asynchronously in daemon threads (3s timeout; failures logged without bodies or query strings).
- Agent push + poll: `fmc_agent` continues periodic polling (`FMC_POLL_INTERVAL`, default 3s) and also subscribes to `GET /api/mc/agents/{id}/events` when `FMC_AGENT_PUSH_ENABLED` is true (default). Push events wake the poll wait immediately; on SSE disconnect/failure the agent reconnects with backoff up to `FMC_AGENT_PUSH_RECONNECT_MAX_SECONDS` (default 30s) while periodic polling continues unaffected.
- Task comments/messages: `GET|POST /api/mc/tasks/{id}/messages`; Message: `{id,project_id?,task_id?,agent_id?,sender_type:"user"|"agent"|"system",sender_id?,body,created_at}`. `agent_id` is the optional recipient; sender identity comes from authenticated `sender_type`/`sender_id`.
- Chat: `GET /api/mc/messages` (query `project_id`, `agent_id`, `task_id`, `after`, `limit`); `POST /api/mc/messages` `{project_id?,task_id?,agent_id?,body}` sends as the current user or agent. Agents can directly message teammates only in shared projects; visibility filters apply to every list/filter combination. The web panel at `/messages` (Chat) uses SSE (`GET /api/mc/events/stream`) for live push plus an always-on interval poll fallback (6s messages, 5s directives), and agent runtime instances also poll `GET /api/mc/messages` continuously with SSE wake.
- Approvals: `GET|POST /api/mc/approvals`; `GET /api/mc/approvals/{id}`; `POST /api/mc/approvals/{id}/decide` `{decision:"approve"|"reject",note?}`. Approval: `{id,project_id?,task_id?,title,description,requested_by,status:"pending"|"approved"|"rejected",decided_by?,decided_at?,decision_note?,created_at}`.
- Audit: `GET /api/mc/audit` (`limit`, `offset`, optional `action`, `actor`) → `{items:[{id,action,actor_type,actor_id,target_type,target_id,summary,metadata?,created_at}],total}`.
- Usage: `GET /api/mc/usage/summary` → `{period,requests,tokens_in,tokens_out,cost_usd,by_agent:[...],by_model:[...]}`; `POST /api/mc/usage/events` (agent/internal) optional.
- Settings: `GET|PATCH /api/mc/settings` → `{instance_name,default_model_provider?,default_model_id?,timezone?,features:{...}}`. Admin GET/PATCH retain the existing raw `features` read/write workflow. Non-admin GET and admin export share one recursive filter that omits sensitive mapping entries rather than masking them. Matching is case-insensitive across camelCase, snake_case, kebab-case, spaces and compact spellings; it covers password/passwd/passphrase, token/secret/credential classes, API/access/private/secret/encryption/signing/master/session keys (including secret access keys), authorization/cookie values, and connection strings, including their value/material/JSON/string/text forms and PEM/DER/base64/hex/hash/digest suffixes on already-sensitive bases. JSON-encoded objects/lists are recursively cleaned and re-encoded only when changed. Non-secret fields and harmless metadata such as `contentHash`, `token_count`, `credentials_enabled`, `secretary`, `primaryKey`, `publicKey`, `authorization_policy`, `cookie_preferences`, and `passphrase_policy` are preserved.
- MCP: `GET /api/mc/mcp/info` (credential-filtered capabilities/tools); `POST /api/mc/mcp` JSON-RPC 2.0 (`initialize`, `tools/list`, `tools/call`) with bearer token. Tools: `get_overview`, `list_projects`, `list_agents`, `list_tasks`, `get_task`, `list_messages`, `create_task`, `update_task`, `delegate_task`, `post_message`, `request_approval`, `coordinator_overview`, `coordinator_delegate`. Invocation enforces token scopes, project visibility and coordinator/manager role for delegation. Human tokens retain panel authority.

### Tier 1-3 extension routes (all require bearer unless noted)

All extension routers are mounted before `core_router` so static paths are never
shadowed by parameterized core paths. Exact schemas are in the committed
[`openapi.json`](../openapi.json), and cross-feature test coverage is mapped in
`docs/FEATURE_AUDIT.md`.

- Run events & Live: `POST|GET /api/mc/tasks/{task_id}/run-events` (`event_type` in `progress|status|output|usage|error|started|completed`; agent posters forced to self and `tasks:write` scope; metadata recursively redacted); `GET /api/mc/run-events` (`task_id?`, `agent_id?`, `event_type?`, `limit`, `offset`; agents scoped to visible tasks and cannot query other `agent_id`); `GET /api/mc/live` (per-agent session cards with current task, latest event/message and summed tokens/cost). Creates publish `run_event.created` over SSE after commit.
- Approval lifecycle: `POST /api/mc/approvals/{id}/expiry` `{ttl_minutes?}`; `POST /api/mc/approvals/{id}/cancel` `{reason?}` (idempotent on cancelled/expired, 409 on decided; cancelled/expired cannot be decided via core `/decide`); `POST /api/mc/approvals/lifecycle/sweep` (expires past TTL and auto-closes pending approvals whose linked task is terminal); `GET /api/mc/approvals/history` (`status?`, `project_id?`, `limit`, `offset`) and `GET /api/mc/approvals/summary/lifecycle` (static routes before `/approvals/{id}`).
- Pairing & launch: `POST /api/mc/enrollment-codes` (admin, 201; raw `code` returned ONLY once, stored as SHA-256 hash), `GET /api/mc/enrollment-codes` (admin, metadata only), `POST /api/mc/enrollment-codes/{id}/revoke` (admin); `POST /api/mc/enrollment-codes/claim` (public, rate-limited 10/min/IP, atomic single-use conditional update, uniform 401 for invalid/expired/revoked/used -> `{token, agent_id, token_type, expires_at}`); `GET|PUT /api/mc/launch-state` (per-user persisted 4-step wizard state, secret-filtered).
- Artifacts (local-first): `POST /api/mc/artifacts` (multipart `file` or JSON `{filename, content_base64, content_type?}`, max 8 MiB -> 413 over limit; `project_id` required and visibility-checked; `task_id` must belong to project; safe basename; agent uploaders cannot attribute to another agent), `GET /api/mc/artifacts` (`project_id?`, `task_id?`, `agent_id?`, `limit`, `offset`), `GET /api/mc/artifacts/{id}`, `GET /api/mc/artifacts/{id}/content` (exact bytes, safe attachment disposition), `GET /api/mc/artifacts/{id}/preview` (text/markdown/json only, 64 KiB cap, never HTML-executed), `DELETE /api/mc/artifacts/{id}` (operator human user, 204, removes row + blob). Task delete `SET NULL`s `task_id` (artifact survives); project delete removes rows and unlinks local blobs.
- Alerts: `GET /api/mc/alerts/conditions` (allowlist); `GET|POST /api/mc/alerts/rules` (`require_admin` to create/mutate; members can read and dry-run); `GET|PATCH|DELETE /api/mc/alerts/rules/{id}`; `POST /api/mc/alerts/dry-run` and `POST /api/mc/alerts/rules/{id}/dry-run` (evaluates current DB, returns `matched`, `observed_value`, `explanation` and up to 25 matched items; NEVER sends HTTP or writes delivery rows); `POST /api/mc/alerts/evaluate` (admin; fires matching rules, cooldown suppression inserts `suppressed_cooldown` delivery rows, updates `last_triggered_at`); `POST /api/mc/alerts/rules/{id}/test-webhook` (admin); `GET /api/mc/alerts/deliveries`. Webhook URLs must be http(s) without userinfo, fragments or link-local/metadata IPs; POSTs use 5s timeout and `follow_redirects=False` and never log URL query secrets.
- Queue, leases & availability: `GET /api/mc/queue` (`ready_unassigned`, `workloads`, `availability` summary); `GET /api/mc/workers/availability` (`free|busy|offline|disabled`); `POST /api/mc/tasks/{id}/claim` (agent self or operator user with `agent_id`, 409 conflict when leased by another agent, 409 on terminal tasks; same-agent renews idempotently); `POST /api/mc/tasks/{id}/release` (holder or operator, returns `in_progress` task to `queued`); `POST /api/mc/leases/{id}/heartbeat` and `/reclaim`; `GET /api/mc/leases` (agents restricted to own leases even with `agent_id` query); `POST|GET /api/mc/resource-leases` and `POST /api/mc/resource-leases/{id}/release` (named mutual-exclusion locks). Sweeps expire stale leases lazily and release leases on terminal tasks.
- Pipelines: `GET|POST /api/mc/pipelines/templates` (create admin; 1..50 steps, unique keys, DAG validation with cycle/self/unknown-dep 422, omitted `depends_on` defaults to sequential previous step and `[]` means parallel root); `GET|PATCH|DELETE /api/mc/pipelines/templates/{id}` (`DELETE` and `/archive` soft-archive; `POST .../unarchive`); `POST /api/mc/pipelines/runs` (`{template_id, project_id, assignee_agent_id?, assignee_by_step?}` -> freezes `snapshot`, creates real `Task` rows only for ready steps; 409 if template archived); `GET /api/mc/pipeline-runs` and `GET /api/mc/pipeline-runs/{id}`; `POST /api/mc/pipeline-runs/{id}/pause|resume|cancel|sync` and `POST .../steps/{step_id}/retry`. Registered stateless task-status hook advances steps in the same transaction when linked tasks are PATCHed `done` (idempotent materialization guard `status == waiting and task_id is None`).
- Memory, BYOK & model policy: `GET|POST /api/mc/memory` (`kind` in `fact|preference|decision|context`, content 1..2000 trimmed; global `project_id=NULL` or project-scoped with visibility), `PATCH|DELETE /api/mc/memory/{id}` (agents can edit/delete only their own records; human operators any visible); `GET /api/mc/memory/context?project_id=` (`{context_text, items, count}` bounded <=2000 chars, section order `PREFERENCES/DECISIONS/FACTS/CONTEXT`, global-only when `project_id` omitted so cross-project data never leaks); `GET|POST /api/mc/provider-profiles` (create admin `require_admin`; secret stored locally, responses/audits/exports NEVER include `secret_value` — only `has_secret` and `secret_last_four` <=4 chars), `GET|PATCH|DELETE /api/mc/provider-profiles/{id}` (deleting nulls profile refs in policies/JSON overrides); `GET|PUT|DELETE /api/mc/projects/{id}/model-policy` (`role_overrides` strict nested keys, extra keys rejected) and `GET .../model-policy/effective` (`{provider, model, base_url, credential_profile_id, role, source}` with precedence `role_override` -> `project_default` -> `agent_model` / `instance_default`; agent can query only itself).
- Skills, refusals & git: `GET|POST /api/mc/skills` (admin create; `extra="forbid"` so callers cannot inject `published`), `GET /api/mc/skills/{id}` and `/versions/{version_id}`, `POST /api/mc/skills/{id}/versions` (versions immutable once created; published bodies never mutable in place), `POST /api/mc/skills/versions/{vid}/review` (re-runs deterministic scanner and resets privileged override), `POST /api/mc/skills/versions/{vid}/decision` (`approve|reject|publish|unpublish` — `reject` can never be approved/published; `warn` requires explicit `approve` setting `privileged_override=True` before `publish`; manual `approve` sets override, `publish` alone on `warn` returns 409), `POST /api/mc/skills/versions/{vid}/assign` and `DELETE .../assign/{agent_id}` (only published versions assignable), `GET /api/mc/skills/assignments` (agent pulls only published assigned bodies, own `agent_id` only, cross-agent 403). Skill findings redact secret-like tokens from snippets and bodies. `POST /api/mc/refusals` (agent forced to self, token patterns redacted, SSE `refusal.created`), `GET /api/mc/refusals` (human users only; agents 401; `agent_id`, `reason` exact filters + pagination). `PUT|GET|DELETE /api/mc/projects/{id}/git` (admin to write binding; URLs with embedded passwords or `token=` query params 422), `POST /api/mc/git/report` (`tasks:read` + project visibility; 404 `Git binding not configured` when unbound), `GET /api/mc/git/overview` (human users; includes unconfigured projects, computes `stale` after 15 min without report).
- Voice: `GET /api/mc/voice/capabilities`; `GET|POST /api/mc/voice/sessions` and `GET|DELETE /api/mc/voice/sessions/{id}`; `POST /api/mc/voice/sessions/{id}/turns` (`{text, source: "text"|"speech"}` — agent-bound sessions route through `create_message_record` + `emit_message_created` identically to chat; 409 after session ended); `POST /api/mc/voice/sessions/{id}/sync` (dedupes by `message_id`, pulls new agent replies into session turns); `POST /api/mc/voice/sessions/{id}/end` (idempotent). All voice endpoints use `get_current_user` (agent tokens 401) and enforce strict owner-only access (non-owner 404, list scoped to caller).

### Integrations (optional; all authenticated)

Prefix `/api/mc/integrations`. Never return secret values; return `configured: bool`, `enabled: bool`, `status: "ok"|"error"|"unconfigured"|"disabled"`, non-secret fields and `last_checked_at`, `message`.

- `GET /api/mc/integrations` → `{items:[{type,label,enabled,configured,status,fields:[...non-secret],...}]}`
- `GET /api/mc/integrations/{type}`; `PATCH /api/mc/integrations/{type}` (body of fields; secret fields write-only; empty secret leaves existing; explicit `clear_secret` supported); `POST /api/mc/integrations/{type}/test` → `{ok,message,details?}` (bounded timeout; must not leak secrets).
- Types and config fields:
  - `flightplan`: `enabled`, `base_url` (default `https://flightplan.ai`), `api_key` (secret, model routing / inference key), `account_token` (secret optional), `default_model`, `agent_token` (secret optional).
  - `local_models`: `enabled`, `provider` (`openai_compatible`|`ollama`), `base_url` (e.g. `http://host.docker.internal:11434/v1`), `api_key` (secret optional), `default_model`.
  - `s3`: `enabled`, `driver` (`local`|`minio`|`s3_compatible`|`flightplan`), `endpoint`, `region`, `bucket`, `access_key` (secret), `secret_key` (secret), `prefix`; artifacts upload/list/download via API: `GET|POST /api/mc/files`, `GET /api/mc/files/{id}/download`, `DELETE /api/mc/files/{id}`. Local driver stores under `FMC_DATA_DIR/files`.
  - `hosting`: `enabled`, `driver` (`local_docker`|`flightplan`), `flightplan_base_url`, `flightplan_token` (secret), `default_image?`.
  - `agentic_hosting`: `enabled`, `driver` (`local_docker`|`flightplan`), `flightplan_base_url`, `flightplan_token` (secret), `max_agents`; local driver endpoints: `GET /api/mc/hosting/products`; `GET|POST /api/mc/hosting/instances`; `DELETE /api/mc/hosting/instances/{id}` (local driver may return clear unavailable stubs when Docker is absent).
- `POST /api/mc/integrations/{type}/test` behavior: validate config; for `local_models` probe `/models`; for `flightplan` probe health/models with short timeout; for `s3` list/put/delete tiny test object when enabled; for hosting/agentic probe configured API or local Docker; never fail the whole app when offline.

## Frontend routes and components

- Next.js App Router in `web/app/`; shared API client in `web/lib/api.ts` using `NEXT_PUBLIC_API_URL` default `http://localhost:4100`; token persisted localStorage `fmc_token`.
- Routes: `/`, `/agents`, `/agents/[id]`, `/approvals`, `/approvals/history`, `/artifacts`, `/audit`, `/blueprints`, `/board`, `/budgets`, `/connect`, `/coordinator`, `/directives`, `/docs`, `/docs/guides/[slug]`, `/docs/reference`, `/git`, `/git-workflows`, `/knowledge`, `/launch`, `/leases`, `/live`, `/login`, `/memory`, `/messages`, `/notifications`, `/office`, `/onboarding`, `/pipelines`, `/pipelines/runs/[id]`, `/projects`, `/projects/[id]`, `/projects/[id]/models`, `/queue`, `/refusals`, `/reports`, `/retrieval`, `/reviews`, `/schedules`, `/search`, `/security`, `/sessions/[id]`, `/settings`, `/settings/alerts`, `/settings/coordinator-integrations`, `/settings/integrations`, `/settings/integrations/issues`, `/settings/mcp`, `/settings/providers`, `/setup`, `/skills`, `/standup`, `/system`, `/tasks/[id]`, `/usage`, `/voice`, `/workers`, `/workflow-dag`.
- `/board` creates queued tasks in a selected project with optional project-member assignment. Delete controls appear only for terminal tasks (`done`, `failed`, `cancelled`), require confirmation, and remove the row after the API returns 204. Open work must be cancelled first.
- Navigation in `web/components/AppShell.tsx`; responsive sidebar/topbar; consistent design tokens/classes in `web/app/globals.css`.
- Do not use production secrets, production URLs beyond FlightPlan public base default, or proprietary internal docs. Keep styling clean, accessible, responsive; use `data-testid` for key controls.

## Agent runtime / CLI (`agent/`, `cli/`)

- `agent/` Python package `fmc_agent`: enroll (token/local or pairing config), heartbeats, poll tasks/messages/directives (SSE push wake + continuous poll fallback), emit task run events, prepend cached workspace/project/global memory context to prompts, include model-policy metadata in run events, report project git state when `FMC_REPORT_GIT=1`, and post throttled `refusals` on non-auth scope-403 denials (all additive endpoints tolerate 404 gracefully), chat auto-reply via configured command/HTTP local model or FlightPlan-compatible API, approval requests, result posting; `fmc-agent run --config ...`; no shell injection; timeouts; respects `FMC_API_URL`, `FMC_AGENT_TOKEN`, `FMC_AGENT_NAME`.
- `cli/` Python package `fmc_cli` installed as `fmc`: `fmc init`, `fmc login`, `fmc agent enroll`, `fmc agent pair --code <fpair_...> --api-url ... --output ...` (public one-time pairing claim; writes 0600 config and prints only token last four), `fmc agent run`, `fmc mcp serve` (stdio proxy to `/api/mc/mcp`), `fmc integration test flightplan|local_models|s3|hosting|agentic_hosting`.
- Tests with respx/mock HTTP; no real network required.

## Packaging / open-source hygiene

- `docker-compose.yml`: services `api` (port 4100), `web` (3100), optional `postgres` profile; volumes for data; healthchecks; env from `.env.example`.
- `Dockerfile.api`, `Dockerfile.web`; `.env.example` no secrets; `Makefile` targets dev/test/build/compose-up; GitHub Actions CI running backend/frontend/cli tests and lint/build.
- Open-source docs: README, LICENSE (MIT), CONTRIBUTING, SECURITY, CODE_OF_CONDUCT; no personal data, no production credentials, no internal URLs; integration docs explain with/without FlightPlan.
- All tests run offline; no deployment to production.

## Integration notes

- Backend and frontend tests must run with no network; mock external calls.
- Integration secrets are never returned by integration APIs; raw agent tokens are returned only at creation/rotation. The legacy admin settings GET/PATCH workflow can return admin-supplied `features` values, while non-admin settings reads and exports apply the recursive credential-filtering contract above.
- Errors should be clear and actionable; no stack traces to clients.
- Changes land on `main` through reviewed pull requests with passing CI and offline tests.

## Additional platform endpoints

The canonical machine-readable REST contract is committed at
[`../openapi.json`](../openapi.json) (verified by
`python3 scripts/check_openapi_sync.py` and `api/tests/test_openapi_parity.py`).

- Queue & dispatch: `POST /api/mc/tasks/claim-next`, `POST /api/mc/dispatch/run`.
- Reviews & receipts: `GET /api/mc/reviews/queue`,
  `POST /api/mc/tasks/{task_id}/review`, `GET /api/mc/tasks/{task_id}/receipts`,
  `GET /api/mc/completion-receipts`.
- Schedules & standup: `GET/POST /api/mc/schedules`,
  `GET/PATCH/DELETE /api/mc/schedules/{schedule_id}`,
  `POST /api/mc/schedules/{schedule_id}/run-now`,
  `GET /api/mc/schedules/{schedule_id}/tasks`, `POST /api/mc/schedules/preview`,
  `GET /api/mc/standup`, `POST /api/mc/standup/briefing`.
- Knowledge: `GET/POST /api/mc/knowledge`,
  `GET/PATCH/DELETE /api/mc/knowledge/{doc_id}`,
  `GET /api/mc/knowledge/search`, `GET /api/mc/knowledge-graph`.
- Security, system & session controls: `POST /api/mc/security/scan`,
  `GET /api/mc/security/posture`, `GET /api/mc/system/metrics`,
  `GET /api/mc/sessions/{session_id}/controls`,
  `POST /api/mc/sessions/{session_id}/interrupt`,
  `POST /api/mc/sessions/{session_id}/continue`.
- Optional external issue import (disabled unless
  `FMC_ISSUES_SYNC_ENABLED=true`): `GET /api/mc/integrations/issues/status`,
  `POST /api/mc/integrations/issues/preview`,
  `POST /api/mc/integrations/issues/import`.


## Governance, blueprint, workflow and retrieval endpoints

Canonical schema remains committed at [`../openapi.json`](../openapi.json).

- SDK & adapters: `POST /api/mc/connect` (public one-time pairing-code exchange),
  `GET /api/mc/adapters/manifest`.
- Budgets: `GET/POST /api/mc/budgets`, `GET /api/mc/budgets/status`,
  `GET/PATCH/DELETE /api/mc/budgets/{policy_id}`, `POST /api/mc/budgets/check`,
  `POST /api/mc/budgets/{policy_id}/test-webhook`.
- Blueprints & demo seed: `GET /api/mc/blueprints`,
  `POST /api/mc/blueprints/{key}/deploy`, `POST/DELETE /api/mc/demo-seed`
  and `GET /api/mc/demo-seed/status`.
- Git workflows (server-disabled unless `FMC_GIT_WORKFLOW_ENABLED=true`):
  `GET /api/mc/git-workflow/status`, `GET /api/mc/git-workflow`,
  `POST /api/mc/git-workflow/prepare`,
  `POST /api/mc/git-workflow/{item_id}/execute`,
  `POST /api/mc/git-workflow/{item_id}/open-pr`,
  `POST /api/mc/git-workflow/{item_id}/refresh-ci`,
  `DELETE /api/mc/git-workflow/{item_id}`.
- Workflow DAG: `GET /api/mc/workflow-dag/templates`,
  `GET /api/mc/workflow-dag/templates/{template_id}`,
  `POST /api/mc/workflow-dag/validate`, `POST /api/mc/workflow-dag/save`,
  `POST /api/mc/workflow-dag/run`, `GET /api/mc/workflow-dag/runs`,
  `GET /api/mc/workflow-dag/runs/{run_id}`.
- Hybrid retrieval: `GET /api/mc/memory/vector/status`,
  `POST /api/mc/memory/vector/reindex`, `GET /api/mc/memory/vector/search`.
- Notifications & reports: `GET/POST /api/mc/notifications/channels`,
  `GET/PATCH/DELETE /api/mc/notifications/channels/{channel_id}`,
  `POST /api/mc/notifications/channels/{channel_id}/test`,
  `POST /api/mc/notifications/emit`, `GET /api/mc/reports/operator`,
  `GET /api/mc/reports/operator/export`.

## Self-hosted assistant

Router prefix `/api/mc/assistant` (tag `assistant`). All five endpoints require a
logged-in human session via `Authorization: Bearer <session token>`
(`Depends(get_current_user)`); unauthenticated requests return `401`. Connection
rows live in local SQLite table `assistant_connections` (one per `user_id`).
Tokens are write-only and never returned, logged, audited or exported.

- `GET /api/mc/assistant/settings` -> `200`:
  `{configured, mode, provider, base_url, model, token_preview, updated_at}`.
  When unconfigured, `configured` is `false` and all other fields are `null`.
  `token_preview` is `<secret_prefix>...<secret_last_four>` (never the raw token).
- `PUT /api/mc/assistant/settings` -> body `{mode: "flightplan_token"|"byok",
  token: string (min 8), provider?, base_url?, model?}`. Verifies the token first
  via `GET <base_url>/models` (`Authorization: Bearer <token>`, 10s timeout) before
  upserting the caller's row. Defaults: `flightplan_token` ->
  `provider="flightplan"`, `base_url="https://flightplan.ai/v1"`,
  `model="deepseek/deepseek-v4.1-flash-1214"`; `byok` `deepseek` ->
  `https://api.deepseek.com/v1` + `deepseek-chat`; `byok` `openai` ->
  `https://api.openai.com/v1` + `gpt-4o-mini`; `byok` `custom` ->
  `http://127.0.0.1:11434/v1` if base URL omitted, `model` required (`422` otherwise).
  `base_url` must be http/https with a hostname and no embedded credentials (trailing
  `/` stripped) else `422`. Upstream non-2xx returns `400` (`"Token verification
  failed. Check your token and base URL."`); network/timeout errors return `400`
  (`"Could not reach the model endpoint to verify token."`). Success returns the
  same shape as GET with `configured: true`.
- `DELETE /api/mc/assistant/settings` -> idempotent `200` `{ok: true, configured: false}`.
- `POST /api/mc/assistant/token-request` -> body `{flightplan_base_url?}` (default
  `https://flightplan.ai`, invalid scheme `422`, makes no network calls) -> `200`
  `{request_id (uuid4), token_url: "<base>/keys", docs_url: "<base>/docs/guides/api-keys-complete-guide", expires_in: 900, instructions: [...]}`.
- `POST /api/mc/assistant/chat` -> body `{message: string (1..4000), history?: [{role: "user"|"assistant", content}] (last 20 kept, bad roles 422), conversation_id?}`.
  Unconfigured -> `409` (`"Assistant token not configured. Connect FlightPlan or add a BYOK token first."`).
  Runs an OpenAI-compatible tool loop against `<base_url>/chat/completions`
  (45s timeout per upstream call, max 4 tool rounds) and executes non-destructive
  local tools (`get_overview`, `list_projects`, `list_tasks`, `list_agents`,
  `list_approvals`, `list_schedules`, `search_knowledge`) and safe writes
  (`create_project`, `create_task`, `update_task_status` with status allowlist
  `queued`, `in_progress`, `blocked`, `review`, `done`) via in-process ASGI calls
  forwarding the caller's `Authorization` header (OSS RBAC/audit apply). Tool errors
  are returned as `{"error": ...}` tool results into the model loop. Upstream non-2xx,
  timeout or bad JSON -> `502` (`"Assistant model request failed. Check your token, model and endpoint."`).
  Success -> `200` `{reply: string, actions: [{tool, summary, status: "ok"|"error"}], model}`.

