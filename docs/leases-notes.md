# W6 — Queue, Worker Roster & Leases (Tier 2.7)

## Endpoints (router `app.routers.leases.router`, tags `["leases"]`, no prefix; mounted before core)

- `POST /api/mc/tasks/{task_id}/claim` (`get_principal`) — body `{ttl_seconds?: int (15..86400, default 300), agent_id?: str}`.
  - Agents always claim for `principal.id` and need `tasks:write` scope; operators (`kind == "user"`) must supply `agent_id` (400 if omitted, 404 if unknown agent) and may reassign a task assigned to a different agent.
  - Returns **200** on both create and same-agent renew (idempotent). Same-agent renew updates `expires_at` and `heartbeat_at` without creating a duplicate row.
  - **409** if task is terminal (`done`/`failed`/`cancelled`), if another agent holds an unexpired active lease (`Task is already leased by another agent`), or (for agents) if task `assignee_agent_id` is a different agent and there is no own lease (`Task is assigned to another agent`). Invisible tasks return **404**.
  - Fresh claim sets `task.assignee_agent_id = agent_id` and transitions `queued` -> `in_progress` (claiming ready work starts it).
  - Audits `lease.claimed`; after commit publishes SSE `lease.updated` (targeted `agent_id`) and `task.updated`.
- `POST /api/mc/tasks/{task_id}/release` (`get_principal`, optional body `{reason?: str}`) — agents release only their own lease (cross-agent **403**); users release any visible task's active lease. Sets lease `released`, sets `in_progress` tasks back to `queued` (keeps `assignee_agent_id`). Idempotent: returns `{released: false, lease: null, task_id, task_status}` with 200 when no active lease exists.
- `POST /api/mc/leases/{lease_id}/heartbeat` (`get_principal`, body `{ttl_seconds?: int}` or `?ttl_seconds=`) — extends `expires_at = now + ttl`, updates `heartbeat_at`. Cross-agent **403**; released or expired lease **409**.
- `POST /api/mc/leases/{lease_id}/reclaim` (`get_current_user`) — operator-only force release (`status='released'`, task `in_progress` -> `queued`), audits `lease.reclaimed`, SSE `lease.updated`.
- `GET /api/mc/leases?status=active|all|expired|released&agent_id=&limit=100&offset=` — returns `{items, total}`. Items include `effective_status` (computed live against `expires_at` so un-swept past-expiry rows never serialize as active) and `remaining_seconds`. Agents are always restricted to their own leases (query `agent_id` cannot widen scope).
- `POST /api/mc/resource-leases` (`get_principal`, 201 fresh / 200 same-agent renew) — named mutual-exclusion locks. `resource_key` validated against `^[A-Za-z0-9._:/-]{1,200}$` (422 on spaces/control chars). Agent principals lock for self (`tasks:write` scope required); users must pass `agent_id` (400 if omitted). Different-agent holder gets **409** (`Resource already leased by another agent`).
- `GET /api/mc/resource-leases?status=active|all|expired|released&agent_id=&limit=100&offset=` — agents see ONLY their own resource locks; users see all (optional `agent_id` filter).
- `POST /api/mc/resource-leases/{lease_id}/release` (`get_principal`) — holder agent or operator user; cross-agent 403; idempotent `{released, lease}` response.
- `GET /api/mc/queue` (`get_principal`) — `{ready_unassigned (<=100, created_at asc), total_ready_unassigned, workloads[], availability{...}, generated_at}`. `ready_unassigned` contains only `status='queued'` AND `assignee_agent_id IS NULL`. `availability.free_agents` counts `online`/`stale` non-disabled agents with 0 `in_progress` tasks.
- `GET /api/mc/workers/availability` (`get_principal`) — `{items: [{agent_id, agent_name, role, status, availability: free|busy|offline|disabled, in_progress_tasks[], queued_tasks_count, active_leases_count, last_seen_at, last_heartbeat_age_seconds}], total}`.

## Expiry & sweep semantics

`app.services_leases.expire_stale_leases(db, now=None) -> int` flushes (does not commit) transitions of:
- `status='active'` task leases with `expires_at <= now` -> `expired`, `released_at=now`.
- Active task leases whose task is already in `('done', 'failed', 'cancelled')` -> `released`, `released_at=now`.
- Active resource leases past `expires_at` -> `expired`.

Tasks that are still `in_progress` for the expiring lease's agent and have no other active unexpired lease are returned to `queued` keeping `assignee_agent_id` (so the owner can re-claim/retry), with `lease.expired` audit event. Endpoints run the sweep via `run_sweep_and_commit`, which commits when rows changed and publishes post-commit `task.updated` / `lease.updated` SSE events.

## Frontend pages

- `/queue` — summary StatCards, ready/unassigned task list with project + unassigned/assigned filters, 'Assign' (PATCH assignee only, keeps task queued) and 'Assign & start' (user claim on behalf of agent -> starts task + lease), agent workloads table with availability badges. Polls 6s.
- `/workers` — availability tabs (All/Free/Busy/Offline/Disabled), name/role search, worker cards with tasks, counts, relative last-seen, Chat (`/messages?agent_id=...`) and View agent links. Polls 8s.
- `/leases` — Task leases / Resource leases tabs, status filter (Active/All/Expired/Released), 1s local countdown ticking using server-clock skew estimation, Reclaim (ConfirmDialog), Release task, Extend 5m, resource Release, and Acquire resource lease modal. Polls 8s.
