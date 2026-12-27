# Governance Slice Notes (W9: Skills, Refusals, Git)

All endpoints live in `api/app/routers/governance.py` (`router = APIRouter(tags=["governance"])`, no prefix, full `/api/mc/...` paths, mounted before `core_router`). Models are new tables in `api/app/models_governance.py` (auto-imported by `database.register_extension_models()`).

## W3 runtime contracts consumed by agents
- `POST /api/mc/refusals` (`get_principal`): `{action, reason, detail?, target_type?, target_id?}` -> 201 `{id, actor_type, actor_id, agent_id, action, reason, detail, target_type, target_id, created_at}`. Agent principals always record `actor_type="agent"`, `actor_id=agent_id=principal.id` (extra `agent_id`/`actor_id` fields in body are ignored, never spoofable). Control chars are collapsed to single-line spaces; `fmc_...`, `sk-...`, `ghp_...`, `Bearer ...` and `api_key=...` substrings are replaced with `[redacted]` before storage. Publishes SSE `refusal.created` after commit and stages audit action `policy.refusal`.
- `GET /api/mc/refusals` (`get_current_user` — human sessions only; agent tokens get 401): `agent_id` exact filter, `reason` exact-match filter, `limit` (default 100, 1..500), `offset` (default 0) -> `{items, total}` ordered `created_at` desc.
- `POST /api/mc/git/report` (`get_principal`): agent principals must have `tasks:read` scope and pass `services.get_project_for_principal`; returns **404** `detail="Git binding not configured"` if no binding row exists. Validates `commit_sha` `^[0-9a-fA-F]{7,64}$` (422 via Pydantic), `branch` without control chars (<=200), single-line `commit_subject` <=200. Sets `last_reported_at=utcnow()` and `status` serializes as `reporting` (`stale` when `last_reported_at` is older than 15 minutes).
- `PUT/GET/DELETE /api/mc/projects/{project_id}/git`: PUT/DELETE are admin-only (`require_admin`); GET uses `get_project_for_principal` and returns 200 `configured: false` with `status: "unconfigured"` when unconfigured.
- `GET /api/mc/git/overview` (`get_current_user`): `{items: [...with project_name and configured flag], total}` including unconfigured projects (`status: "unconfigured"`); optional `configured_only=true`.

## Governed skills shipping gates
- Two separate version columns: `review_state` (`unreviewed` | `clean` | `warn` | `reject`) and `published` boolean, plus `privileged_override` boolean + `override_note`.
- Version bodies are immutable — create new versions via `POST /api/mc/skills/{package_id}/versions` (409 on duplicate version string). There is no PATCH body endpoint.
- Create and re-run review both invoke the deterministic scanner (`services_governance.scan_skill_body`). Re-running review wipes `privileged_override` and `override_note`, and unpublishes a version that now scans `reject`.
- `POST /api/mc/skills/versions/{id}/decision`:
  - `approve`: `reject` -> 409; `clean` -> marks reviewed/approved (`privileged_override=False`); `warn` -> requires explicit admin decision and sets `privileged_override=True`.
  - `publish`: `unreviewed` -> 409 `'Review the version before publishing'`; `reject` -> 409 `'Rejected content cannot ship'`; `warn` without `privileged_override` -> 409 `'Warned content requires an explicit privileged decision before shipping'`; otherwise `published=True`.
  - `reject`: sets `review_state='reject'`, unpublishes, clears override — later `approve` returns 409.
  - `unpublish`: sets `published=False` (assignment rows remain, but agent pulls filter `published=True` and assignment endpoint rejects unpublished versions with 409).
- `POST /api/mc/skills/versions/{id}/assign` (admin): only `published=True` versions can be assigned; idempotent 200. Unassign: `DELETE /api/mc/skills/versions/{id}/assign/{agent_id}` (idempotent 204).
- `GET /api/mc/skills/assignments?agent_id=`: agent principals may only query themselves (else 403) and only receive `published=True` versions with `body` populated. `GET /api/mc/skills/versions/{id}` (also nested under package) returns `body` to human users, or to an agent principal only if assigned to that published version (else 403). Secret-like tokens inside `body` are redacted to `[redacted secret-like value]` in API responses as well as in finding snippets.

## Web pages
- `/skills` (`SkillsWorkspace`): registry list/search, version selector, review badges, findings evidence with plain-text `<code>` snippets (never `dangerouslySetInnerHTML`), admin review/approve-with-note/publish/reject/unpublish actions surfacing 409 server detail in Alerts, assign/unassign UI gated on `published`, new package & new version modals.
- `/refusals` (`RefusalsWorkspace`): agent filter, exact-match reason input, refresh + optional 10s auto-refresh, newest-first table, pagination (`limit=50` + `offset`) using `total`, clean empty state.
- `/git` (`GitWorkspace`): project cards including unconfigured projects, status/dirty/commit/dirty badges, admin connect/edit modal with client URL secret guard (`validateRepoUrlClient`) and server 422 Alerts, ConfirmDialog for removal. Never renders repository URLs as clickable links with untrusted schemes (plain `<code>`).
