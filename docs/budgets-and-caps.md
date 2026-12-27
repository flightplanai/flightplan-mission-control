# Budgets, Burn Alerts & Hard-Stop Caps

Wave 3 (W32) adds daily and monthly USD and token budgets per **project** or **agent**, computed from real `usage_events` rows. Budget policies can hold breaching workloads in review or pause them outright, and notify operators via SSRF-validated webhooks and Mission Control's internal event bus.

All `/api/mc/budgets...` endpoints are **human-only** (`principal.kind == "user"`). Agent bearer tokens receive **403** on every budget endpoint; unauthenticated requests receive **401**. The operator UI lives at **`/budgets`** (`Budgets & spend caps`).

## How spend is measured

- Usage comes from `usage_events` (`cost_usd`, `tokens_in`, `tokens_out`, `created_at`), the same table populated by `POST /api/mc/usage/events`.
- All window boundaries are computed in **UTC** (`day_start` = 00:00 UTC today, `month_start` = 00:00 UTC on the 1st of the current month) and compared against `UsageEvent.created_at` exactly like `routers/core.py` `usage_summary` (`created_at >= start`, normalized by `UTCDateTime`).
- Project-scoped policies sum rows with `project_id == scope_id`. Agent-scoped policies sum rows with `agent_id == scope_id` (regardless of which project the run belonged to). Both `agent_id` and `project_id` are recorded on normal agent usage reports.
- Token totals are `COALESCE(tokens_in, 0) + COALESCE(tokens_out, 0)`.

### Policy evaluation fields

`evaluate_policy` (embedded under `"status"` on policy responses and listed in `/api/mc/budgets/status`) returns:

| Field | Meaning |
| --- | --- |
| `daily_used_usd`, `monthly_used_usd` | USD spend in current UTC day / month (rounded to 6 decimals) |
| `daily_tokens`, `monthly_tokens` | Combined input + output tokens in current UTC day / month |
| `usage_ratio` / `max_ratio` | Highest `used / limit` across configured positive limits (`0.0` when no positive limit set) |
| `exceeded` | `true` when `usage_ratio >= 1.0` (i.e. any configured cap reached or passed) |
| `warning` | `true` when `usage_ratio >= 0.8` and not `exceeded` |
| `status` | `"exceeded"`, `"warning"` or `"ok"` |
| `projected_monthly_usd` | `monthly_used_usd / days_elapsed_in_month * total_days_in_month` (6 decimals) |
| `daily_burn_rate_usd_per_hour` | `daily_used_usd / max(elapsed_hours_today, 1.0)` |
| `projected_exhaust_hours` | `(daily_limit_usd - daily_used_usd) / burn_rate` capped at 24 hours when daily USD cap > used, else `null` |

## Hard-stop enforcement (guards)

`services_budgets.py` registers two pure module-level callbacks with `services_guards` once on module import (never closures over test state and never removed by `reset_task_guards()` in tests):

- **`_budget_create_guard(db, project_id, assignee_agent_id)`** — runs inside `services.create_task_record` before the task row is built. It evaluates enabled policies for the project scope plus, when `assignee_agent_id` is set, that agent's scope:
  - If any exceeded policy has `action_on_exceed == "pause"`, it raises `HTTPException(429, detail={"code": "budget_exceeded", "message": ..., "policy_id": ..., "scope_type": ...})`. No task row is created. (The app's global HTTP exception handler serializes non-string `detail` objects as strings in JSON `{"detail": "..."}`; the code `budget_exceeded` remains present in the body, and direct service callers receive the structured `detail` dict.)
  - Otherwise, if any exceeded policy has `action_on_exceed == "review"`, it returns `{"status_value": "review"}` so new tasks land in `review` hold even if the caller requested `queued` or `in_progress`.
- **`_budget_pause_check(db, project_id)`** — registered via `register_project_pause_check`, consulted by lead's `services_dispatch.claim_next_for_agent` and `routers/dispatch.py` Auto-dispatch (`is_project_paused`).

### Exact enforcement scope

- **Project-scoped pause budgets** block:
  1. All new task creation in that project (assigned or unassigned).
  2. Agent task claims (`POST /api/mc/tasks/claim-next` and `claim_next_for_agent`) in that project — already-queued tasks are skipped, not mutated.
  3. Auto-dispatch (`POST /api/mc/dispatch/run`) for tasks in that project.
- **Agent-scoped pause budgets** block **new task creation targeting that agent** (`assignee_agent_id == scope_id`). They do **not** pause the whole project for other agents: lead's `is_project_paused(db, project_id)` hook only receives a `project_id`, so project-level pausing from an agent budget would wrongly block unrelated agents' claims and tasks. Creating unassigned tasks in the same project also remains allowed unless a project budget is exceeded. Existing in-flight runs are not terminated; caps stop *new* spend commitments.

Setting `enabled: false` (or raising the limit above current window usage) immediately lifts enforcement. Limits are `>= 0`, `null` means unlimited; at least one limit must be **positive** on create and after any `PATCH`.

## Alerts, cooldown & security

- An alert fires for an enabled policy only when:
  - it is currently `exceeded`,
  - `notify_on_exceed` is `true`, and
  - `last_alerted_at` is `null` or at least **1 hour** before the current UTC time.
- Firing stages `last_alerted_at = now` and an `budget.exceeded` audit row, then **commits**. Webhook delivery (`services_alerts.post_webhook`) and event-bus publication (`services_event_bus.publish_event("budget.exceeded", ...)`) run **after** the database commit so network/listener failures can never roll back policy state or crash the request.
- Event bus payloads contain `title`, `body`, `severity: "critical"`, `project_id` (for project-scoped policies, else `null`) and `policy_id`. `POST /api/mc/budgets/check` sums `publish_event`'s returned delivery count into `event_deliveries` and commits once for the whole batch.
- Webhook URLs are validated with `services_alerts.validate_webhook_url` on create, update, and before live test-webhook calls (invalid scheme, userinfo credentials, fragments, whitespace/control chars, link-local/metadata endpoints -> **422**).
- Audit `metadata` and summaries **never** include the full webhook URL or query strings — only `urlparse(url).hostname` in `webhook_host`, scope IDs, ratios and spend amounts.

## API reference

Base prefix: `/api/mc/budgets` (included with no extra router prefix).

| Method & path | Description | Success |
| --- | --- | --- |
| `GET /api/mc/budgets` | List all policies with computed `status` and `scope_name` | `200` `{items, total}` |
| `POST /api/mc/budgets` | Create policy (`extra="forbid"`) | `201` policy + `status` |
| `GET /api/mc/budgets/status` | `overall` totals, 14-day UTC `series` (zero days included), enabled `policies` evaluations; also triggers cooldown-eligible alerts | `200` |
| `POST /api/mc/budgets/check` | Evaluate all enabled policies, send due alerts once, commit once | `200` `{checked, exceeded, alerted, event_deliveries}` |
| `GET /api/mc/budgets/{policy_id}` | Fetch one policy + `status` | `200` |
| `PATCH /api/mc/budgets/{policy_id}` | Update `name`, limits, `action_on_exceed`, `alert_webhook_url` (`null` clears), `notify_on_exceed`, `enabled` | `200` |
| `DELETE /api/mc/budgets/{policy_id}` | Delete policy | `200` `{deleted: true, id}` |
| `POST /api/mc/budgets/{policy_id}/test-webhook` | Optional body `{"dry_run": true}` (`extra="forbid"`; URL override rejected with 422) | `200` |

`POST` body fields:

```json
{
  "name": "Production daily cap",
  "scope_type": "project",
  "scope_id": "<project uuid>",
  "daily_limit_usd": 50.0,
  "monthly_limit_usd": 1000.0,
  "daily_token_limit": null,
  "monthly_token_limit": null,
  "action_on_exceed": "pause",
  "alert_webhook_url": "https://hooks.example.com/budgets",
  "notify_on_exceed": true,
  "enabled": true
}
```

Error codes:

- **404** — `scope_id` project/agent does not exist on create, or unknown `policy_id`.
- **409** — a policy already exists for `(scope_type, scope_id)` (unique constraint `uq_budget_scope` backs the pre-check).
- **422** — no positive limit (`"At least one positive budget limit is required"`), negative limit, blank name, invalid `scope_type`/`action_on_exceed`, invalid/SSRF webhook URL, or extra/unknown body fields (including `scope_type`/`scope_id` changes via PATCH).

### Testing webhooks safely

`POST /api/mc/budgets/{policy_id}/test-webhook` defaults to `dry_run=True` (also when body is omitted):

- Dry run with configured URL: `{"dry_run": true, "would_send": true, "url_host": "<hostname>", "payload": {...sample alert...}}` — **zero network calls**.
- Live call (`{"dry_run": false}`): posts the sample payload via `post_webhook` and returns `{"dry_run": false, "ok": true|false, "status_code": <http status or null>}`.
- Policy without URL: `{"dry_run": <bool>, "would_send": false, "message": "No alert webhook configured on this budget"}`.

## UI overview (`/budgets`)

- KPI cards: Today spend, Month spend, Projected month spend, and Active / exceeded policy counts.
- Pure inline SVG 14-day bar chart (`role="img"`, `aria-label="14 day spend chart"`, bars scaled to max daily spend) with labeled dates — no chart library.
- Policy cards show scope badge + target name, `Exceeded` / `Warning` / `OK` status badge, highest-utilization progress bar, USD and token totals, projected monthly spend, and `Pause` or `Review hold` action badge. Each card has `Edit`, `Test webhook` (dry-run result shown inline) and `Delete` (confirmation dialog).
- `New budget` opens a create/edit modal with scope/project/agent selectors populated from `/api/mc/projects` and `/api/mc/agents`, inline API error details, and client-side validation requiring at least one positive limit.
- `Run budget check` calls `POST /api/mc/budgets/check`, refreshes live status and shows `Checked N policies — M exceeded`.
