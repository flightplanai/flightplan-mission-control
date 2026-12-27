# Tier 2.6 Alert Rules — Implementation Notes

## Scope and files
Self-contained slice; no shared files, dependencies or core tables modified.

- Tables: `alert_rules`, `alert_deliveries` (`api/app/models_alerts.py`). Deleting a rule explicitly removes its `alert_deliveries` rows in the same transaction (works regardless of SQLite FK pragma) and relies on `ON DELETE CASCADE` at the schema level.
- Service layer (`api/app/services_alerts.py`): `CONDITIONS` allowlist registry (8 conditions), URL validator, pure DB condition evaluator, comparison operators, explanation formatter and `httpx.post` webhook helper.
- Router (`api/app/routers/alerts.py`): `router = APIRouter(tags=["alerts"])`, full `/api/mc/alerts/...` paths, mounted before `core_router`.

## Endpoints and roles
- Member/admin user (`get_current_user`): `GET /conditions`, `GET /rules` (`enabled`, `limit`, `offset`), `GET /rules/{id}`, `POST /dry-run` (inline unsaved config), `POST /rules/{id}/dry-run`, `GET /deliveries` (`rule_id`, `limit` default 50, `offset`).
- Admin only (`require_admin`): `POST /rules` (201), `PATCH /rules/{id}`, `DELETE /rules/{id}` (204), `POST /evaluate` (optional `{rule_ids}` body), `POST /rules/{id}/test-webhook`.
- Agent bearer tokens are rejected by `get_current_user` (401).

## Semantics worth knowing
- **Dry-run never sends or persists**: neither inline nor saved-rule dry-run calls HTTP, writes `alert_deliveries`, touches cooldown or publishes SSE. `would_deliver_webhook` is always `false`.
- **`task_stuck_count` threshold**: per spec, threshold is the idle cutoff in hours (`in_progress` tasks with `updated_at < now - threshold hours`); the resulting count is then compared with the rule's operator and the same threshold value. Default `gt 2` (idle > 2h, then count > 2). All datetimes are normalized to aware UTC before subtraction.
- **`fired` / `delivered` counters on `/evaluate`**:
  - `evaluated` = number of enabled rules evaluated.
  - `fired` = rules matching outside cooldown (actually fired). `results[].fired` follows the same rule; a cooldown-suppressed rule has `fired: false` and `delivery_status: "suppressed_cooldown"` in `results[]` while `suppressed` counts it.
  - `delivered` = non-failed deliveries, including internal `'logged'` deliveries when no `webhook_url` is configured. `fired = delivered + failed`.
  - Non-matching rules create no delivery rows and have `delivery_status: null`.
- **Cooldown**: `cooldown_minutes > 0` and `now - last_triggered_at < cooldown` suppresses external sends and SSE. Suppressed evaluations insert an auditable `suppressed_cooldown` delivery row and leave `last_triggered_at` unchanged.
- **Webhook failure resilience**: `last_triggered_at` is updated on any non-suppressed fire, even if the webhook fails, preventing retry storms. Errors store only the exception class name (e.g. `ConnectError`) or `HTTP <status>`, never URL query strings. Redirects are never followed (`follow_redirects=False`), preventing 3xx redirect to link-local metadata IPs.
- **SSRF policy**: `http`/`https` only, no userinfo (`@`), no fragment, non-empty hostname, blocks `metadata.google.internal` and link-local IPs (including `169.254.0.0/16`). Ordinary `localhost`/`127.x` and private LAN URLs remain allowed for local-first n8n/Automation receivers.
- **SSE and audit**: successful non-suppressed fires publish `alert.fired` after commit with safe summary fields only (never webhook URL). Rule CRUD audits `alert_rule.created` / `.updated` / `.deleted` include rule name and booleans only — never webhook URLs or query tokens.
