# Workspace Memory, BYOK Provider Profiles & Model Policy (Tier 3.10 / 3.11)

## Memory (`/api/mc/memory`)

- **Kinds**: `fact`, `preference`, `decision`, `context`. Content is trimmed, 1–2000 characters. Up to 10 tags (each <= 40 chars).
- **Scopes**: `project_id = NULL` is workspace-wide global memory; a set `project_id` scopes the note to that project.
- **Visibility & permissions**:
  - Human users (admin and member) read/create/edit/delete memories. `created_by` stores `principal.id`.
  - Agents require `messages:read` to list memories and `messages:write` to create/update/delete. Agents see global memories plus memories in projects they belong to.
  - Agents can only edit or delete memories they created (`mem.created_by == principal.id`); human operators can edit/delete any memory. Cross-project access returns 404 via `services.get_project_for_principal`.
  - `source` is always derived server-side (`user:<email>` or `agent:<agent_id>`); client-supplied `source` values are ignored.
- **Context block** `GET /api/mc/memory/context?project_id=<optional>`:
  - Returns `{context_text, items, count}` with `context_text` formatted under fixed section headers `PREFERENCES:`, `DECISIONS:`, `FACTS:`, `CONTEXT:` and `- <content>` single-line bullets (newlines collapsed). Items within each section are ordered pinned first, then `created_at` ascending.
  - When `project_id` is given: active global + project memories (membership enforced). When omitted: **global memories only**, so project-specific notes never leak across projects.
  - Hard budget is 2000 characters (strictly below the 2100 ceiling). Items that do not fit whole are truncated at a word boundary with `…` when enough room remains, otherwise skipped. Empty context returns `context_text: ""`, `items: []`, `count: 0`.
  - `items` contains exactly the memories included in `context_text`; `count == len(items)` == number of `- ` bullet lines.
- **Search**: `q` is case-insensitive with SQL LIKE wildcards (`%`, `_`, `\`) escaped so literal `%` searches only match a literal percent sign.

## BYOK Provider Profiles (`/api/mc/provider-profiles`)

- Supported providers: `openai`, `anthropic`, `kimi`, `openrouter`, `local_models`, `custom`.
- Default `base_url` when omitted:
  - `openai`: `https://api.openai.com/v1`
  - `anthropic`: `https://api.anthropic.com`
  - `kimi`: `https://api.moonshot.ai/v1`
  - `openrouter`: `https://openrouter.ai/api/v1`
  - `local_models`: `http://127.0.0.1:11434/v1`
  - `custom`: `http://127.0.0.1:8000/v1`
- `base_url` must be http(s) with no `user:pass@` userinfo and no whitespace/control characters (422 otherwise).
- Secrets are required for non-local providers; `local_models` and `custom` allow an empty secret. On PATCH, omitting `secret` (or `None`/`""`) leaves the stored secret unchanged; non-empty `secret` rotates it; `clear_secret: true` clears it.
- Secrets are stored locally in the instance SQLite/Postgres database (`provider_profiles.secret_value`), never in plaintext logs or audit metadata. `ProfileOut` and `serialize_profile` never expose `secret_value`, returning only `has_secret: bool` and `secret_last_four` (at most 4 characters).
- Management is admin-only for create/update/delete (`require_admin`), human-user-only for list/get (`get_current_user`, so agent tokens get 401). Audit and workspace export never include raw secrets.
- Deleting a profile clears `credential_profile_id` on `ProjectModelPolicy` rows and nulls any matching references inside `role_overrides`.

## Project Model Policy (`/api/mc/projects/{project_id}/model-policy`)

- GET returns an empty policy object (`200`) if none is configured. PUT and DELETE are human-user-only (`get_current_user`). Role names must match `^[A-Za-z0-9_-]{1,40}$`, max 20 roles, unknown nested keys rejected (`extra="forbid"`). Dangling `credential_profile_id` values return 400.
- Effective resolution `GET .../model-policy/effective?role=&agent_id=` (never returns secrets):
  1. `role_override`: when `role_overrides[role]` sets `provider` or `model`, those values win; missing model/provider fields inherit project default, then target agent (`model_provider`/`model_id`), then instance default.
  2. `project_default`: project `default_provider`/`default_model` (no role model/provider override active).
  3. `agent_model`: target agent (`agent_id` query, or calling agent principal's own row when `agent_id` omitted). Agent principals must have `tasks:read` scope and can only resolve themselves (403 for another `agent_id`); cross-project access 404s.
  4. `instance_default`: `instance_settings.default_model_provider` / `default_model_id`.
  5. `none`: all null when nothing is configured.
- `credential_profile_id` resolves from override -> project policy -> null. `base_url` resolves from override `base_url` -> referenced profile `base_url` -> null.
