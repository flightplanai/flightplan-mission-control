# Tier 3.9 Pipelines — implementation & operator notes

## Models & migrations
New tables live in `api/app/models_pipelines.py` (auto-discovered by `database.register_extension_models()`):
- `pipeline_templates` — reusable library items; `archived` is a soft-archive flag.
- `pipeline_runs` — run instance with frozen `template_snapshot` (`{name, description, steps}` deep copy), `status` (`active` | `paused` | `completed` | `cancelled` | `failed`), `default_assignee_agent_id`, and `assignee_by_step` for per-step default assignees.
- `pipeline_run_steps` — step instances (`waiting` | `ready` | `running` | `done` | `failed` | `skipped`) linked to real `tasks` rows (`task_id` FK `SET NULL`).

## Step & dependency semantics (`validate_steps` in `services_pipelines.py`)
- 1..50 step dicts; `title` required (trimmed, max 300), `description` default `""` (max 4000), `role_hint` optional (max 80).
- `key` must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$` and be unique. If omitted/blank it is assigned `step-{i+1}` deterministically.
- **Dependency rules (per step):**
  - `depends_on` omitted (or `null`) → depends on the previous step (`[]` for the first step).
  - `depends_on: []` explicitly → parallel root with no dependencies.
  - `depends_on: ["a", "b"]` → depends on those specific step keys (DAG fan-in / fan-out).
- Duplicate keys, self-dependencies, unknown dependency keys, empty titles, and cycles (detected via Kahn's topological sort) return HTTP 422 (`Pipeline steps contain a dependency cycle` for cycles).

## Automatic promotion & transaction safety
- `routers/pipelines.py` registers `on_task_status_changed` via `services_task_hooks.register_task_status_hook` on import.
- Hook is stateless, never calls `db.commit()` (only `db.flush()` via `reconcile_run`), ignores non-pipeline tasks immediately, and runs **inside the same transaction** as `PATCH /api/mc/tasks/{id}`.
- Both the hook and `POST /api/mc/pipeline-runs/{id}/sync` call the same `reconcile_run()` helper:
  - Maps linked task status (`done`→`done`, `in_progress`→`running`, `queued`/`blocked`→`ready`, `failed`→`failed`, `cancelled`→`ready` while `task_status` stays `cancelled`).
  - Materializes a task **only** when run `status == 'active'`, step `status == 'waiting'`, `step.task_id is None`, and all `depends_on` steps are `'done'`. Re-saving a completed task therefore never spawns duplicates.
  - Sets run `status='failed'` if any step fails; sets run `status='completed'` + `completed_at` when all steps are `done`/`skipped`.
  - SSE `pipeline_run.updated` is published **after commit** only by HTTP endpoints; hook-created promotions are observed by the run detail UI's 4s polling.

## Pause / cancel / retry semantics
- **Pause** stops new task materialization while still syncing statuses of already-linked tasks. **Resume** flips back to `active` and immediately materializes any newly unblocked steps.
- **Cancel** sets `status='cancelled'` + `completed_at` and marks taskless non-done steps `'skipped'`. Existing linked tasks are left untouched (operators manage them directly), and their later completion never promotes new steps.
- **Failure & retry**: a failed task marks the step and run `failed`. `POST /api/mc/pipeline-runs/{run_id}/steps/{step_id}/retry` creates a fresh replacement `Task` for that failed step (old failed task kept in project task history), points the step at the new task (`ready`), and returns the run to `active`.
- **Template archive / delete**: `POST .../archive`, `POST .../unarchive`, `PATCH archived`, and `DELETE` (soft-archive, 204) only toggle `archived` on the template. Starting a run from an archived template returns 409 (`Template is archived`). Editing a template never alters existing runs or their snapshots.

## Permissions
- Template create/update/archive/unarchive/delete: `require_admin`. Template read: `get_principal`.
- Start run / list runs / get run / sync / retry: `get_principal`. Agents require `tasks:write` to start/retry and must belong to the target project (`services.get_project_for_principal` → 404 for cross-project non-disclosure). All users with `tasks:write` pass scope check.
- Pause / resume / cancel: `get_current_user` (human operators, member or admin), project visibility checked.

## Frontend
- `/pipelines` — template library (active/archived toggle), Recent runs list with progress & status badges, admin-only New/Edit/Archive buttons, New run launch modal for all users.
- `/pipelines/runs/[id]` — run header actions (Pause/Resume/Cancel with confirmations, Refresh, Sync), step timeline with linked task status + `/tasks/<task_id>` link, Retry on failed steps, collapsible frozen snapshot JSON viewer. Polls every 4s while `active`; shows a friendly not-found card on 404.
