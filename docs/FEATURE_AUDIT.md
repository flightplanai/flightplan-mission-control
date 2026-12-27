# Tiers 1–3 Feature Audit Matrix

This matrix maps every new feature in Tiers 1, 2, and 3 to its API endpoints,
frontend routes, automated unit/integration tests, live cross-feature HTTP/runtime
verification, and real-browser Playwright verification. Current test totals are
reported by CI and local `make test` runs; the feature-to-file mapping below is
the durable reference.

## Test coverage by domain

| Feature | Domain API test file (new tests) | Web unit tests (`web/lib/*.test.ts`) | Live runtime / HTTP check (`scripts/audit-all-features.py`) | Real-browser Playwright check |
| --- | --- | --- | --- | --- |
| T1.1 Deep-link task detail | `test_run_events_live.py` (shared 17) | `runEvents.test.ts` | Run events & task completion (`05`) | `route /tasks/[id]`, `ui:tasks detail edit result + comment + run events` |
| T1.2 Directives triage | `test_approval_lifecycle.py` (shared 17) + existing `test_directives.py` | `directivesApprovals.test.ts` | Real agent directive lifecycle (`06`) | `route /directives`, `ui:directives create + runtime completion` |
| T1.3 Run-event timelines & Live sessions | `test_run_events_live.py` (17) | `runEvents.test.ts` | `05` (timeline + `live` feed) | `route /live`, `route /sessions/[id]`, `ui:session detail chat roundtrip` |
| T1.4 Secretless pairing, Onboarding, Launch | `test_pairing.py` (18) | `pairingLaunch.test.ts` | Real `fmc agent pair` CLI, 0600 file, single-use 401 (`01`) | `route /connect`, `/onboarding`, `/launch`, `ui:connect mint`, `ui:launch wizard 4 steps` |
| T1.5 Artifacts & deliverables | `test_artifacts.py` (31) | `artifacts.test.ts` | Multipart upload, traversal-safe filename, sha256, preview, download, delete (`11`) | `route /artifacts`, `ui:artifacts upload via modal + preview text` |
| T2.6 Alert rules & dry-run | `test_alerts.py` (32) | `alerts.test.ts` | Non-sending dry-run, real local webhook POST, cooldown suppression (`09`) | `route /settings/alerts`, `ui:settings/alerts create rule + dry-run preview` |
| T2.7 Queue, worker roster, leases | `test_leases_queue.py` (35) | `leasesQueue.test.ts` | Task & resource mutual-exclusion leases, release (`08`) | `route /queue`, `/workers`, `/leases`, `ui:queue workers leases show live fleet data` |
| T2.8 Approval expiry, cancel & history | `test_approval_lifecycle.py` (17) | `directivesApprovals.test.ts` | Cancel, TTL expiry, sweep, history consistency (`10`) | `route /approvals`, `/approvals/history`, `ui:approvals cancel modal + history + CSV export` |
| T3.9 Pipelines | `test_pipelines.py` (25) | `pipelines.test.ts` | Real `AgentRuntime` auto-completes sequential steps via task hook (`07`) | `route /pipelines`, `/pipelines/runs/[id]`, `ui:pipelines template create modal` |
| T3.10 BYOK profiles & model policy | `test_memory_models.py` (shared 28) | `memoryModels.test.ts` | Effective policy precedence (`role_override` vs `project_default`) (`02`), secret absence from audit/export (`15`) | `route /settings/providers`, `/projects/[id]/models`, `ui:providers create` (DOM leak check), `ui:project model policy save` |
| T3.11 Workspace Memory | `test_memory_models.py` (shared 28) | `memoryModels.test.ts` | Context block injected into real HTTP model prompt (`04`, plus projectless global context fix) | `route /memory`, `ui:memory create + context preview` |
| T3.12 Governed Skills | `test_governance.py` (shared 55) | `governance.test.ts` | Reject gate 409, warn privileged approval, clean publish, agent pull of assigned skills (`12`) | `route /skills`, `ui:skills create + publish clean skill` |
| T3.13 Refusals log & Git overview | `test_governance.py` (shared 55) | `governance.test.ts` | Agent-token 401/403, redaction, runtime git report into overview (`05`, `13`) | `route /refusals`, `/git`, `ui:refusals list`, `ui:git connect repository` |
| T3.14 Voice conversation | `test_voice.py` (18) | `voice.test.ts` | Voice turn -> real agent reply -> voice sync -> end -> 409 (`14`) | `route /voice`, `ui:voice turn -> live agent echo reply` + `Permissions-Policy` mic check |
| Cross-feature & logo | `test_cross_feature_integration.py` (7), `test_security_hardening_fixes.py` (19) + `test_memory_global_integration.py` (1), `test_runtime_security_fixes.py` (4) | `proxy.test.ts` (+1 mic policy test), `logo.test.ts` | 15/16 then **16/16** after runtime global-memory fix | **66/66** browser checks: all 23 desktop routes, 17 UI workflows, logo favicon, 23 mobile 390px checks, 0 page errors, 0 HTTP 5xx |

## Automated test suites

- API pytest suite (`api/tests/`), including domain tests for every feature above.
- Agent runtime pytest suite (`agent/tests/`) and CLI pytest suite (`cli/tests/`).
- Web Vitest unit tests (`web/lib/*.test.ts`) and web TypeScript `tsc --noEmit` typecheck.
- Route-table audit: no duplicate `(method, path)` registrations or static routes shadowed by parameterized routes.
- `scripts/verify-all-features.py`: baseline live HTTP/SSE checks against a disposable spawned uvicorn instance.

## Defects found and fixed during integration and audit

1. **Global memory missing on direct chat** (`agent/fmc_agent/runtime.py`):
   `_memory_context_for` skipped lookup when `project_id` was `None`, so
   workspace-global memories never reached operator-to-agent direct chat (which
   posts without `project_id`), even though `/api/mc/memory/context` returns
   global context for `None`. Fixed with distinct cache key `__global__`, verified
   by a new unit test and live check `04` (memory marker now present inside
   `[WORKSPACE MEMORY]` in the model prompt).
2. **Orphaned artifact blobs on project delete** (`api/app/routers/core.py`):
   deleting a project cascade-deleted artifact DB rows via SQLite FKs, leaving
   `<artifact_id>.bin` files in `$FMC_DATA_DIR/artifacts`. Added path-contained
   blob cleanup in `delete_project` and a cross-domain test asserting both row and
   file removal (task delete still detaches via `SET NULL` so artifacts survive).
3. **Browser microphone blocked by Permissions-Policy** (`web/proxy.ts`):
   global `microphone=()` blocked `SpeechRecognition` capture on `/voice`, and
   browser document policy does not update on SPA `<Link>` navigations. Final
   policy allows `microphone=(self)` on all routes so client-side navigation
   into `/voice` retains capture, unit-tested in `proxy.test.ts` and asserted
   on real HTTP response headers.
4. **Audit harness race / defaults (harness-only, not product bugs)**: first-run
   setup token scope defaults (`issue_token` inherits agent scopes), task-delete
   terminal guard (`409 Cancel open tasks before deleting them.`), pipeline modal
   starting with 2 step rows, and upload modal requiring project selection were
   verified against live code and tests adjusted to real contracts.


## Independent security and code-review audit (3 parallel auditors + hardening fixes)

After the first full green pass, three independent read-only audit agents reviewed
API security/isolation, `fmc_agent`/`fmc` CLI security, and frontend UX/security.
All verified high/medium findings were fixed and covered with regression tests:

- **Lease mutual exclusion under concurrency**: partial unique indexes
  `uq_task_leases_one_active_per_task` and `uq_resource_leases_one_active_per_key`
  (`WHERE status = 'active'`) backed by `IntegrityError` -> 409 rollback handling;
  concurrent multi-agent claim tests assert exactly 1 active lease.
- **Scope & isolation tightening**: `tasks:read` required on agent reads of artifacts,
  pipelines, leases, queue, git and skills; memory context requires `tasks:read` or
  `messages:read`; `/pipeline-runs/{id}/sync` requires `tasks:write` for agents because
  it can materialize tasks.
- **Pipeline hook & state-machine consistency**: task-status hook moved into
  `services.update_task_record` so MCP `update_task` promotes pipeline steps too;
  `/sync` row-locks run; cancelled/deleted linked tasks reset their step to `waiting`
  and auto-recover with a fresh task instead of hanging; retrying a failed step in a
  `paused` run preserves `paused`.
- **Memory prompt-injection guard**: agents can no longer create global memories or
  move memories to global scope (`project_id=NULL`) — only project-scoped memories in
  projects they belong to; only human operators write global memories.
- **Webhook SSRF hardening**: non-canonical numeric IPs (decimal/hex forms), IPv4-mapped
  and NAT64 IPv6 encodings of link-local addresses, and DNS hostnames resolving to
  link-local metadata addresses are all rejected; negative thresholds rejected;
  `task_stuck_count` uses a clean fixed 2h idle cutoff with `threshold` as pure count comparison.
- **Artifact DoS cap**: uploads stream request bytes incrementally and abort with 413
  as soon as the size limit is exceeded (works without `Content-Length`); blob unlinking
  on project delete moved after `db.commit()` so a rollback never deletes live files.
- **Pairing & runtime/CLI hardening**: claim response `expires_at` is `null` (agent
  tokens are non-expiring — no false TTL promise); CLI `pair` preflights the output
  directory before consuming the single-use code; `_handled_task_ids` only marks tasks
  after a successful claim (transient 503 no longer skips a task permanently);
  `_scrub_secrets` masks `model.api_key` and `fmc_`/`sk-`/`Bearer`/pairing token shapes in
  run-event bodies; task-specific 404s no longer disable run events for the session;
  `role` config field restored for role-based model policy lookups; git commands run
  once per interval instead of per project.
- **Frontend policy & stale-state fixes**: `Permissions-Policy` now sets
  `microphone=(self)` on all routes so SPA `<Link>` navigation into `/voice` doesn't
  inherit a stale `microphone=()` document policy; stale-response request-sequence
  guards added on session, approval-history, skills, memory, leases and voice loads;
  version actions verify `versionDetail.id === selectedVersionId`; `mergeRunEvents`
  capped at newest 200; project deep links fixed; nested `<a><button>` markup removed;
  Safari-safe delayed blob URL revocation and malformed-URI guard on repo URLs.
