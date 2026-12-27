# Run Events & Live Sessions (W1) — Integration Notes

## Backend

- New table `task_run_events` (`app/models_run_events.py`, `TaskRunEvent`). Auto-registered by
  `register_extension_models()` — no edits to `database.py` or `models.py`.
  - Columns: `id`, `task_id` (FK `tasks.id` CASCADE, indexed), `agent_id` (String(36) nullable,
    indexed, no FK so history survives agent deletion), `project_id` (FK `projects.id` CASCADE,
    indexed), `event_type` (String(32)), `body` (Text default `""`), `metadata` (JSON default `{}`;
    Python attribute is `event_metadata` because `metadata` is reserved on DeclarativeBase),
    `tokens_in`, `tokens_out`, `cost_usd`, `created_at` (UTCDateTime indexed).
- Schemas in `app/schemas_run_events.py` (`RunEventCreate`, `RunEventOut`, `RunEventList`,
  `LiveSessionItem`, `LiveResponse`).
- Router `app/routers/run_events.py` exports `router = APIRouter(tags=["run-events"])` with full paths:
  - `POST /api/mc/tasks/{task_id}/run-events` (201)
    - Agent principals: `tasks:write` scope required; task visibility via
      `services.get_task_for_principal` (assignee OR project member; 404 non-disclosure otherwise).
      `agent_id` forced to `principal.id`; supplying a different `agent_id` in body returns 403.
    - User principals: task visibility via `services.get_task_for_principal`. Optional `agent_id`
      in body validated to exist (404 if unknown); defaults to `task.assignee_agent_id`.
    - `event_type` limited to `progress`, `status`, `output`, `usage`, `error`, `started`, `completed`
      (422 otherwise). `body` max 4000 chars, token/cost fields `>= 0`.
    - `metadata` filtered through `filter_sensitive_data`. Audit `run_event.created` records only
      `event_type` and `task_id` (no body/metadata secrets).
    - After commit publishes SSE `run_event.created` with full `RunEventOut` JSON dict
      (`agent_id` set to run agent so operator stream gets all and agent stream gets its own).
  - `GET /api/mc/tasks/{task_id}/run-events?limit=&offset=` -> `{items, total}` ascending `created_at`.
  - `GET /api/mc/run-events?task_id=&agent_id=&event_type=&limit=&offset=` -> `{items, total}`
    descending `created_at`. Agent principals only see events on tasks visible to them; passing
    `agent_id` different from self returns 403.
  - `GET /api/mc/live` (`tasks:read` scope) -> `{items, total, generated_at}`. Items per agent:
    presence `status` (same logic as `serialize_agent`), `current_task` (in_progress > queued >
    blocked), `active_task_count` (open tasks `in_progress|queued|blocked`), `last_event`,
    `last_message`, and SQL-summed `tokens_in`/`tokens_out`/`cost_usd` from run events. Ordered
    active-task sessions first then `agent_name`. Agent principals only see shared-project agents
    and visible tasks/messages/run events.

## Frontend

- `web/lib/runEvents.ts` — types, `runEventsApi` client (`apiFetch` based) and pure merge/dedupe/
  timeline/format/filter helpers, unit-tested in `web/lib/runEvents.test.ts` (vitest).
- `web/components/runlive/` — `useRunLiveStream` (authenticated fetch-reader SSE on
  `${API_BASE}/api/mc/events/stream`, same pattern as chat `useChatEventStream.ts`), status pill,
  and run-event/unified activity timeline components.
- Routes: `/tasks/[id]` (deep-linkable task detail with 404 card, status PATCH buttons, edit form,
  task messages thread, approvals filtered from `/api/mc/approvals?limit=200`, live run-event
  timeline with 6s polling fallback, terminal-only delete via `canDeleteTask`, deliverables link),
  `/live` (multi-session cards, SSE + 6s polling, inline `POST /api/mc/messages` quick composer,
  filter input, empty-roster CTA to `/connect`), and `/sessions/[id]` (agent session view, tasks,
  unified run-event + message stream with `event_type` filter, SSE + polling, operator composer).
