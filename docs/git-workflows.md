# Sandboxed Git Workflows — Issue → Worktree → Draft PR → CI

Wave-3 slice **W34** (`git_workflows`) provides an opt-in local pipeline: a Mission Control task is materialized into an isolated git worktree, a headless coding CLI (`claude`, `codex` or `hermes`) runs inside that worktree, changes are committed on a task branch only, and (only when explicitly enabled) a **draft** pull request is opened on GitHub with CI check-run tracking.

## Non-negotiable safety & review model

- **Disabled by default.** `FMC_GIT_WORKFLOW_ENABLED` defaults to OFF and is evaluated dynamically on **every** request (`1`, `true`, `yes`, `on` case-insensitive enable). When OFF, every route except `GET /api/mc/git-workflow/status` returns **403** — even for admin users and even before body validation.
- **Human-only management.** Agent tokens get **403** on list, prepare, execute, open-pr, refresh-ci and delete. Agents may read `GET /api/mc/git-workflow/status` (returns booleans and repo directory names only — never the workspace path or env values).
- **Server-only tokens.** `GITHUB_TOKEN` / `GH_TOKEN` are read from server environment at call time only. Request schemas use `extra="forbid"`: sending `token`, `github_token` or `base_url` in a request body returns **422**. GitHub REST base URL is fixed to `https://api.github.com` with `follow_redirects=False`. Tokens never appear in git argv, `.git/config` on disk, audit summaries/metadata, `last_output` or API responses.
- **Path containment.**
  - Browser input never supplies absolute paths. `repo_name` must match `^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$` (no leading dot/hyphen, no slashes, no `..`).
  - Repos resolve to `realpath(workspace_root / repo_name)` and must be strictly inside `realpath(FMC_GIT_WORKSPACE_ROOT)` with an initialized `.git` directory. Symlinks inside the workspace pointing outside are rejected with **400**.
  - Worktrees live ONLY at `<realpath(workspace_root)>/.mc-worktrees/<task.id[:12]>` and branch names are `mc/task-<task.id[:12]>` (validated against `^mc/[A-Za-z0-9._/-]+$` and never starting with `-`).
  - `worktree_path` is an internal server field and is **omitted** from every API response.
  - `DELETE` verifies realpath containment inside a `.mc-worktrees` directory before calling `git worktree remove --force` (best-effort) or `shutil.rmtree` (fallback only after re-verifying containment). Forged paths outside `.mc-worktrees` are never removed from disk.
- **Subprocess hygiene.**
  - Git runs as argv lists (`shell=False`), `GIT_TERMINAL_PROMPT=0`, clean env (`PATH`, `HOME`, `USER`, `LANG=C.UTF-8`) plus explicit `extra_env` for push auth only, and hard timeouts.
  - CLI child processes run `shell=False`, `start_new_session=True` and `os.killpg(SIGKILL)` on timeout (`timeout_seconds` `1..1800`, default `600` for production; `1` exists for fast tests).
  - Child CLI env is strictly allowlisted: `PATH, HOME, USER, LANG, TMPDIR, XDG_CONFIG_HOME, XDG_CACHE_HOME` (present values only) + `NO_COLOR=1`. `FMC_*` vars, `FMC_MODEL_API_KEY`, `GITHUB_TOKEN` and `GH_TOKEN` are **never** forwarded.
  - Captured output is redacted for common token patterns (`sk-…`, `fmc_…`, `ghp_…`, `github_pat_…`, Bearer strings) and exact server `GITHUB_TOKEN`/`GH_TOKEN`/`FMC_MODEL_API_KEY` values (`[REDACTED]`), storing the last 6000 chars in `last_output`.

## Environment variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `FMC_GIT_WORKFLOW_ENABLED` | `false` | Master opt-in switch for git workflow endpoints (dynamic per request). |
| `FMC_GIT_WORKSPACE_ROOT` | unset | Server directory holding git repos. Unset on prepare → **503**. |
| `FMC_GIT_PUSH_ENABLED` | `false` | Enables pushing task branches to GitHub. |
| `GITHUB_TOKEN` or `GH_TOKEN` | unset | Server token for HTTPS push and GitHub REST API calls. |

`push_enabled` (returned by `/status` and checked by `open-pr`) is `true` **iff** `FMC_GIT_PUSH_ENABLED` is truthy **and** a server token is configured.

## API routes (mounted at `/api/mc`, tag `git_workflows`)

- `GET /api/mc/git-workflow/status` — `{ enabled, workspace_configured, push_enabled, github_token_configured, allowed_repo_names }`.
- `GET /api/mc/git-workflow` — `{ items, total }` newest first, each with resolved `task_title` (and no `worktree_path`).
- `POST /api/mc/git-workflow/prepare` — body `{ task_id, repo_name, base_branch="main", owner_repo?, external_ref? }`. Idempotent per `task_id`: returns `200` with `created: true` on first prepare and `created: false` (no branch/worktree recreation) on repeats. Verifies `base_branch` ref exists via `git rev-parse --verify`, runs `git worktree add <wt> -b mc/task-… <base_branch>`.
- `POST /api/mc/git-workflow/{item_id}/execute` — body `{ tool: "claude"|"codex"|"hermes" = "claude", timeout_seconds = 600 }`.
  - Argv: `claude -p <prompt>`, `codex exec --skip-git-repo-check <prompt>`, `hermes -z <prompt>`.
  - After exit, if working tree is dirty the **service** commits on the task branch (`git add -A` inside the isolated worktree + `git -c user.name=FlightPlan Agent -c user.email=agent@localhost commit -m "mc task …"`), guaranteeing local commits even if the CLI forgot. Never pushes, never merges `main`.
  - Updates `item.status` to `review` on exit 0 (or `error` on non-zero/timeout) and always moves linked `task.status` to **`review`** with `task.result` holding the `git diff --stat` and last 1500 chars of redacted output. Emits `task.updated` after commit and calls task status hooks before commit.
- `POST /api/mc/git-workflow/{item_id}/open-pr` — requires `push_enabled` and `item.owner_repo` (else **403** with clear detail on missing env var). Requires item in `review`/`pr_open`/CI states with `head_sha` (else 400). Idempotent when `pr_number` already set.
  - Verifies `git remote get-url origin` starts with `https://github.com/` (SSH remotes rejected with **400**).
  - Pushes with **token via env config, never argv**:
    - `GIT_CONFIG_COUNT=1`
    - `GIT_CONFIG_KEY_0=http.https://github.com/.extraheader`
    - `GIT_CONFIG_VALUE_0=Authorization: Bearer <token>`
    - command: `git push origin HEAD:refs/heads/<branch>`. `GIT_CONFIG_VALUE_0` never appears in `ps` command lines or on-disk config. Non-zero push exits return **502** with token-redacted stderr.
  - Calls `POST /repos/{owner_repo}/pulls` with `draft: true` (`head` task branch, `base` `base_branch`). Never marks ready for review and never merges. Idempotent: if `pr_number` is already set returns the item without re-creating the PR.
- `POST /api/mc/git-workflow/{item_id}/refresh-ci` — calls `GET /repos/{owner_repo}/commits/{head_sha}/check-runs` (token attached only when configured, so public repos work unauthenticated).
  - Exact `ci_status` mapping: `total_count == 0` / no runs → `pending`; any conclusion in `failure`, `timed_out`, `cancelled`, `action_required` → `failed`; else any run `status != "completed"` → `running`; else (all completed `success`/`neutral`/`skipped`) → `passed`.
  - Maps item status `ci_failed` / `ci_passed` / `ci_running` and **never touches linked task status** — CI pass never bypasses human review.
- `DELETE /api/mc/git-workflow/{item_id}` — cleans up the worktree under `.mc-worktrees` and deletes the DB row (`{ deleted: true, id }`). Never deletes the task.

### Audit events

`git_workflow.prepared`, `git_workflow.executed`, `git_workflow.pr_opened`, `git_workflow.ci_checked`, `git_workflow.deleted` — metadata contains only IDs, names, status and counts (no tokens, no host filesystem paths).

## Frontend (`/git-workflows`)

Page: `web/app/git-workflows/page.tsx` — root `data-testid="git-workflow-page"`.

- Banner `git-workflow-banner` + badge `git-workflow-enabled-badge`; prominent `"Git workflows are disabled on this server"` notice when disabled.
- Prepare form `git-prepare-form`: `git-task-select`, `git-repo-input` (placeholder `repo-name` + datalist of `allowed_repo_names`), `git-owner-repo-input` (placeholder `owner/repo`), `git-prepare-button` (disabled when disabled), `git-prepare-error`.
- Cards: `data-testid="git-workflow-card"` with `data-item-id="{item.id}"`, inner badges `git-workflow-status` and `git-ci-badge`, draft PR external link, collapsible `<details>` `<pre>` (`max-h-48 overflow-auto break-words`), and **per-item testids**:
  - `git-run-tool-select-${item.id}`
  - `git-execute-button-${item.id}`
  - `git-open-pr-button-${item.id}`
  - `git-refresh-ci-button-${item.id}`
  - `git-delete-button-${item.id}`
- Pure helpers in `web/lib/gitWorkflows.ts`: `ciBadgeTone` (sky/amber/rose only), `statusLabel`, `buildPrepareBody` (omits blank `owner_repo`, rejects invalid `repo_name`), `canRunActions` (pure gating for execute / draft PR / refresh CI).
