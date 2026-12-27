# Agent Blueprints & Demo Fleet (Wave 3 — W33)

Mission Control ships six built-in agent role blueprints and a reversible demo fleet seeder so you can populate a realistic workspace in seconds **without a model API key**. Both features are human-only and never create dedicated database tables — they create real projects, agents, tasks, memories, knowledge documents (with FTS5 indexing) and schedules.

All routes below require a human session token (`kind == "user"`). Agent bearer tokens receive **403** on every blueprint and demo-seed endpoint; unauthenticated requests receive **401**.

## Built-in blueprints

`GET /api/mc/blueprints` returns `{ "items": [...], "total": 6 }` in fixed catalog order:

| Key | Name | Role | Scopes |
| --- | --- | --- | --- |
| `release-manager` | Release Manager | `worker` | All 5 scopes (`tasks:read`, `tasks:write`, `messages:read`, `messages:write`, `approvals:request`) |
| `security-auditor` | Security Auditor | `worker` | All 5 scopes |
| `research-analyst` | Research Analyst | `worker` | `tasks:read`, `tasks:write`, `messages:read` |
| `qa-reviewer` | QA Reviewer | `worker` | All 5 scopes |
| `devops-oncall` | DevOps On-Call | `worker` | All 5 scopes |
| `knowledge-curator` | Knowledge Curator | `worker` | `tasks:read`, `tasks:write`, `messages:read`, `messages:write` |

Each catalog item includes `key`, `name`, `tagline`, `description`, `role`, `scopes`, `model_provider` (`"openai_compatible"`), `model_id`, rich multi-paragraph `instructions`, 3 `sample_tasks` (`{title, description, priority}`) and a `starter_schedule` (`{name, cron_expr, timezone: "UTC", prompt}`).

### Model selection

Agents are created with `model_provider="openai_compatible"` and `model_id` read from `FMC_DEFAULT_MODEL_ID` at call time (falling back to `TEE/deepseek-v4.1-flash`). Configure the matching provider base URL and key in Settings before connecting a runtime. Newly deployed and demo agents are created with `status="offline"` (and the demo agents stay offline until a runtime connects) — no background model calls or spend happen just from deploying a blueprint or seeding the demo fleet.

## Deploying a blueprint

`POST /api/mc/blueprints/{key}/deploy` returns **201 Created** (unknown key: **404**).

Request body (`extra="forbid"` — unknown fields such as `base_url` or token overrides are rejected with 422):

```json
{
  "project_id": "existing-project-id-or-omit",
  "new_project_name": "Used when project_id is omitted",
  "name_override": "Optional custom agent name",
  "with_starter_tasks": true,
  "with_schedule": false,
  "seed_instructions_memory": true
}
```

Rules:
- Exactly **one** of `project_id` or `new_project_name` is required; supplying neither, both, or a whitespace-only `new_project_name` returns **422**.
- An unknown `project_id` returns **404**. `new_project_name` creates a `Project` with a kebab-cased slug plus 6 random hex characters (`require_review=False`, `auto_dispatch=True`).
- Every deploy provisions a **fresh agent** (`201`), and name collisions on `name_override` (or the default blueprint name) are deterministically suffixed `-2`, `-3`, etc. There is no silent reuse path (`200` is not used). `agent.projects` membership is set via the ORM relationship so project membership is immediately effective.
- `with_starter_tasks=True` creates the 3 sample tasks with `status="queued"` and the catalog priority, assigned to the new agent and prefixed with concise operating instructions.
- `with_schedule=True` opts in to an **enabled** `Schedule` row with `next_run_at` computed by `services_schedules.compute_next_run`. It defaults to `false` so one-click deploys never start spending model tokens unexpectedly.
- `seed_instructions_memory=True` (default) stores the full playbook text as a project `MemoryItem` with `kind="preference"` (pinned, tagged `["blueprint", key]`), and a short tagline is stored on `agent.description`.

Response shape:

```json
{
  "blueprint_key": "release-manager",
  "agent": {
    "id": "...",
    "name": "Release Manager",
    "role": "worker",
    "scopes": ["tasks:read", "..."],
    "model_id": "TEE/deepseek-v4.1-flash",
    "status": "offline",
    "project_ids": ["..."]
  },
  "project_id": "...",
  "project_created": true,
  "tasks_created": 3,
  "task_ids": ["...", "...", "..."],
  "schedule_created": false,
  "schedule_id": null,
  "memory_created": true
}
```

Each deploy records a `blueprint.deployed` audit event with `metadata={"blueprint": key, "project_id": project_id}`.

## Reversible Demo Fleet seeder

The demo fleet uses fictional companies and product names (`Northstar` launch, `Blue Harbor` pilot cohort) and deterministic slugs:

- **`Demo: Product Launch`** (`slug="demo-product-launch"`, `require_review=True`, `auto_dispatch=False`)
- **`Demo: Platform Reliability`** (`slug="demo-platform-reliability"`, `require_review=False`, `auto_dispatch=False`)

Both descriptions contain the marker `[fmc-demo-seed]`. Seeded contents:
- **4 demo agents** (`demo-launch-reviewer`, `demo-release-writer`, `demo-risk-scout` — a member of *both* demo projects — and `demo-ops-analyst`).
- **14 tasks** spread across Kanban columns: 4 `queued` (priorities `high`, `normal`, `urgent`, `low`), 2 `in_progress`, 3 `review` on Product Launch with substantive written `result` deliverables (immediately visible and approvable in `/api/mc/reviews/queue` and `/reviews`), 1 `blocked`, and 4 `done`.
- **4 knowledge documents** (*Northstar Launch Brief*, *Gateway Canary Playbook*, *Release Sign-off Checklist*, *Incident Response Runbook*) with multi-paragraph markdown and bullet lists, indexed into `knowledge_fts` so `/api/mc/knowledge` list, search and the knowledge graph show them right away.
- **3 memories** (`kind="preference"`, tagged `["demo"]`).
- **1 schedule** (*"Demo — Monday release readiness check"*, `cron_expr="0 9 * * 1"`, `timezone="UTC"`, computed `next_run_at`) with **`enabled=False`** so demo mode never auto-spends model tokens.

### Endpoints

- `GET /api/mc/demo-seed/status` -> `{ "seeded": bool, "demo_project_ids": [...], "counts": { "projects", "agents", "tasks", "docs", "memories", "schedules" } }`. `seeded` is `true` iff demo projects exist; counts reflect entities in the demo projects (distinct member agents for `agents`).
- `POST /api/mc/demo-seed` — optional body `{ "reset": false }`:
  - First call creates the demo fleet and returns `{ "seeded": true, "created": true, "demo_project_ids": [...], "counts": {...} }` and writes a single `demo.seeded` audit event.
  - Repeat calls are true no-ops: `{ "created": false, ... }`, identical counts, no duplicates, no extra audit event.
  - `{ "reset": true }` removes existing demo rows first and recreates a fresh demo fleet (`created: true`).
- `DELETE /api/mc/demo-seed` — removes only demo entities:
  - Deletes child rows tied to demo tasks (`CompletionReceipt`, `TaskReviewEvent`, `TaskRunEvent`, task messages) before deleting demo tasks, then demo schedules, memories, knowledge docs (and FTS rows) and demo project association rows.
  - Deletes only exact-named demo agents that belong to a demo project. If a demo-named agent is also a member of a non-demo project (or shares a demo name without belonging to a demo project at all), the agent is preserved and merely unlinked from the demo projects.
  - Never touches non-demo projects, agents, tasks or memories. Audits `demo.removed` and returns `{ "removed": true, "counts": {...removed counts...} }`.
  - A second DELETE returns `{ "removed": false, "counts": { "projects": 0, "agents": 0, "tasks": 0, "docs": 0, "memories": 0, "schedules": 0 } }` with HTTP 200.

## Frontend

The page lives at **`/blueprints`** (`web/app/blueprints/page.tsx`, linked from AppShell):
- **Demo fleet banner**: one-click load/remove with loading states, inline errors, live status line (`"Not loaded"` or `"Demo fleet active — X projects, Y agents, Z tasks"`) and links to `/board` and `/reviews` once seeded.
- **Blueprint gallery**: live filter input (`blueprints-filter-input`), 6 cards with model badges, scope chips and sample task titles, and a deploy modal (`blueprint-deploy-modal`) supporting existing-project selection or a new project name, agent name override, starter tasks toggle (checked by default) and opt-in starter schedule toggle (unchecked by default).
- Pure helpers live in `web/lib/blueprints.ts` (`buildDeployPayload`, `filterBlueprints`, `formatScopeList`, `formatDemoSeedStatus`, `extractProjectOptions`) with Vitest unit tests in `web/lib/blueprints.test.ts`.
