# MCP Project & Agent Onboarding Tools

`POST /api/mc/mcp` (also reachable over stdio via `fmc mcp serve`) exposes three onboarding tools alongside the existing read/write tools. All tool errors (HTTP 403/404/409/422 from handlers) follow the standard MCP convention: HTTP 200 JSON-RPC response with `result.isError: true` and the detail message in `content[0].text`. Authorization (`require_scope` plus role/admin checks) always runs before input validation or any database write, and failed calls roll back cleanly.

## Tools and permission rules

- **`create_project`** (scope: `tasks:write`)
  - Human users (any role, mirroring REST `POST /api/mc/projects`): may attach any valid agents via `agent_ids`.
  - Agent callers: must have role `coordinator` (`tasks:write` alone is insufficient; managers and workers get 403). An agent can only attach itself: non-empty `agent_ids` containing any other id is denied with 403 before any row is created. Omitting `agent_ids` attaches the caller automatically, giving immediate project membership for `list_projects` and `create_task`.
  - Slug rules match REST `create_project`: optional custom slug is slugified and checked for conflict (409 `Project slug already in use`); otherwise a unique slug is derived from `name`.
  - Writes `project.created` audit (`actor_type` user/agent, `actor_id` of caller).

- **`create_agent`** (scope: `tasks:write`)
  - Human admin users only (`user.role == "admin"`). All agent tokens (even full-scope coordinators) and non-admin users get 403 `Admin user required`.
  - Creates agent metadata only (`name`, `role`, `description`, `status` default `never_connected`, `model_provider`, `model_id`, `scopes`, `project_ids`). Project ids are validated before insert (404 on unknown project). No agent token is created or returned; credentials are handed off via pairing.
  - Writes `agent.created` audit with `project_ids` metadata.

- **`create_enrollment_code`** (scope: `tasks:write`)
  - Human admin users only (same gate as `create_agent`).
  - Mirrors `EnrollmentCodeCreate` (`label`, `name`, `agent_id`, `project_ids`, `scopes`, `ttl_minutes` default 30, min 1, max 1440) and validates referenced `agent_id` / `project_ids` (404 before insert).
  - Returns raw `fpair_...` code ONCE along with `id`, `code_prefix`, `label`, `scopes`, `project_ids`, `agent_id`, `expires_at` (ISO-8601), and `pair_command: "fmc agent pair"`. Only the hash is stored (`code_hash`); audit metadata records only `code_prefix`, `label`, and `scopes` — never the raw code. The code is single-use and works with `POST /api/mc/enrollment-codes/claim` (replay returns 401).

Agent tool discovery (`tools/list` / `/api/mc/mcp/info`) only advertises `create_project` to coordinators with `tasks:write`; `create_agent` and `create_enrollment_code` are only listed for human users.
