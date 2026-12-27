# Visual Pipeline DAG canvas (`/workflow-dag`)

The Workflow DAG canvas is a visual node-and-edge editor for parallel fan-out / fan-in pipelines with upstream-result conditions, human approval gates, auto-layout and live run polling. It executes through the existing pipeline engine (`PipelineTemplate`, `PipelineRun`, `PipelineRunStep`, `services_pipelines`), so runs and tasks are visible on `/pipelines` as well as in the builder.

## Storage & engine mapping

- **`workflow_dag_specs`** (`api/app/models_workflow_dag.py`) stores canvas/condition extras keyed by `template_id` (unique FK to `pipeline_templates.id`, `ON DELETE CASCADE`):
  - `nodes_meta`: JSON list of `{ key, x, y, kind: "task" | "approval", condition: { from_step, operator, value } | null }`.
  - `created_at`, `updated_at`.
- **`PipelineTemplate`** rows hold core-validated `steps` (`key, title, description, role_hint, depends_on`) and `mode = "parallel"`. Every step is saved with an **explicit** `depends_on` list — `depends_on: []` is a parallel root and never falls back to "previous step".
- Approval steps append `\n[Human approval gate required before downstream steps]` to their stored step description (stripped again when hydrating canvas nodes); the authoritative `kind` lives in `nodes_meta`.
- Active runs freeze `steps` into `PipelineRun.template_snapshot` and `PipelineRunStep` rows at creation, plus a snapshot of `workflow_dag_nodes_meta` so later template edits never mutate in-flight runs.

## Endpoints (human users only)

All `/api/mc/workflow-dag...` endpoints require a human session principal (`principal.kind == "user"`). Agent bearer tokens receive **403** on every endpoint (including GETs). Static routes (`/templates`, `/validate`, `/save`, `/run`, `/runs`) are registered before parameter routes so none are shadowed.

| Method | Path | Behavior |
| --- | --- | --- |
| GET | `/api/mc/workflow-dag/templates` | Non-archived `PipelineTemplate` rows with `has_dag_spec`, `id`, `name`, `description`, `mode`, `steps`, `step_count`, `updated_at` -> `{ items, total }`. |
| POST | `/api/mc/workflow-dag/validate` | Pure validation (no DB writes). Body `{ nodes, edges? }` (`extra="forbid"`). Returns `{ valid, errors, warnings, topological_order, levels }`. |
| POST | `/api/mc/workflow-dag/save` | Validates DAG, upserts `PipelineTemplate` + `WorkflowDagSpec`. Returns 200 with `{ template_id, name, description, mode, steps, nodes (hydrated with x, y, kind, condition), created }`. Invalid graph returns **422** with `detail = { "message": "Invalid DAG", "errors": [...] }`. Missing/archived `template_id` returns 404. |
| GET | `/api/mc/workflow-dag/templates/{template_id}` | Hydrated `{ template_id, name, description, mode, nodes, created_at, updated_at }` (default wave layout when no spec exists; 404 if missing). |
| POST | `/api/mc/workflow-dag/run` | Body `{ template_id, project_id, assignee_agent_id? }`. Creates a real `PipelineRun` via the core run-creation flow. If `assignee_agent_id` is given it must belong to the project (400 otherwise). Returns `{ run_id, template_id, status, steps: [{ step_key, title, status, task_id, kind }], tasks_created }` and audits `workflow_dag.run_started`. |
| GET | `/api/mc/workflow-dag/runs` | Recent DAG runs (`{ items, total }`), optional `template_id` filter. Reconciles active runs before responding. |
| GET | `/api/mc/workflow-dag/runs/{run_id}` | Run summary `{ run_id, template_id, status, project_id, steps: [{ step_id, step_key, title, status, task_id, kind, position }], edges: [{ from, to }] }`. Runs condition/approval/fan-in reconciliation on poll and commits updates. |

### Validation rules (`analyze_dag`)

Errors reported for:
- 0 nodes (`Graph must have at least 1 node`) or more than 50 nodes.
- Empty, duplicate or malformed keys (must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$`).
- Empty titles or titles over 300 characters.
- `depends_on` referencing unknown keys, self-dependencies, self-loop `edges` (`from == to`), and dependency cycles (Kahn's algorithm; cycle error names the remaining cyclic keys).
- `edges` referencing unknown `from` or `to` node keys. Valid `edges` merge into `depends_on` (`from` added to `to`).
- `condition.from_step` not in the node's direct or transitive upstream dependency ancestor closure; condition `value` longer than 300 characters.

`topological_order` is deterministic Kahn over sorted waves and `levels` is the list of waves (level 0 = roots). Auto-layout positions are `x = 80 + level * 260`, `y = 80 + index_in_level * 150` unless explicit `nodes_meta` positions are supplied on save.

## Execution semantics: approvals, conditions, skipped fan-in

1. **Run creation**: uses core `validate_steps` and `services_pipelines.reconcile_run` / `_create_task_for_step` so `PipelineRun` and `PipelineRunStep` rows are created exactly like `/api/mc/pipelines/runs`. Root steps materialize immediately into real `Task` rows.
2. **Approval gates** (`kind == "approval"`): whenever a linked step task is materialized in `queued`, it is moved to `review`. Core `reconcile_run` leaves `review` tasks' steps open (`ready` with task linked) so downstream steps stay `waiting` until a human approves/completes the task (`done`).
3. **Conditions**: for a materialized step with a `condition` whose `from_step` dependency step is finished (`done` or `skipped`), the source task text is its `result` (or `status + title` fallback when result is empty). Operators are **case-insensitive**: `contains` (substring), `not_contains` (substring absence), and `equals` (trimmed exact match).
   - Condition **false**: the task is set to `status = "cancelled"` with `result = "Skipped by DAG condition: ..."` and its `PipelineRunStep.status` becomes `"skipped"`.
   - Core `reconcile_run` preserves `skipped` steps (never resets them back to `waiting`).
4. **No deadlock on skipped dependencies**: downstream `waiting` steps materialize once every `depends_on` step is in `{done, skipped}`. When all steps reach `done` or `skipped`, core `reconcile_run` marks the run `completed` (with `completed_at`).
5. **Self-healing task hook**: `services_workflow_dag.on_dag_task_status_changed` is registered on module import and re-registered idempotently via `ensure_hooks_registered()` at the start of every `/workflow-dag` endpoint. Even if tests call `clear_task_status_hooks()` (which also clears the core pipelines hook), the next DAG API call restores both hooks. DAG conditions and approvals are also reconciled on `GET /runs/{run_id}` polling, so browser polling always advances reliably.

## Frontend (`web/app/workflow-dag/page.tsx`, `web/lib/workflowDag.ts`)

- Pure React + inline SVG (`<path>` cubic bezier edges via `bezierPath`, arrow markers), no external canvas packages.
- Draggable node cards using pointer events (`pointerdown` on card, `pointermove`/`pointerup`/`pointercancel` on `window` with cleanup in `useEffect`), click-to-select, and keyboard nudging (`ArrowLeft`/`Right`/`Up`/`Down` by 20px on focused cards, plus inspector Move buttons).
- Dependency editing uses accessible `Depends on` checkboxes (`data-testid="dag-dep-checkbox"`) of all other nodes; removing a node (`removeNode`) strips it from every other node's `depends_on`.
- Mobile responsiveness (390px): right inspector stacks below canvas (`grid-cols-1` to `lg:grid-cols-3`); the fixed `min-w-[900px]` canvas lives inside a `w-full overflow-x-auto` wrapper so only the canvas scrolls horizontally and `document.documentElement.scrollWidth` never exceeds the viewport. Theme uses FlightPlan sky/cyan/blue/slate tokens only.
- Pure helpers in `web/lib/workflowDag.ts` (`slugifyNodeKey`, `removeNode`, `computeAutoLayout` with cycle fallback, `clientSideValidate`, `buildDagSavePayload`, `bezierPath`) are unit-tested with Vitest.
