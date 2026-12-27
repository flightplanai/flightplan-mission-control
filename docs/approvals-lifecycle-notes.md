# Approval lifecycle & Directives triage (W2 notes)

## Lifecycle model & endpoints

`approval_lifecycle` is a side table keyed by `approval_id` (`approvals.id` FK with `ON DELETE CASCADE`) with `expires_at` (indexed), `cancelled_at`, `cancel_reason` (<=500 chars) and `expired_at`. Core `Approval` columns and `models.py` are untouched.

Routes live in `app/routers/approval_lifecycle.py` with full `/api/mc/...` paths, exported as `router` (tags `["approval-lifecycle"]`). `main.py` mounts this router before `core_router`, so `/api/mc/approvals/history` and `/api/mc/approvals/summary/lifecycle` are never shadowed by `/api/mc/approvals/{approval_id}`.

- `POST /api/mc/approvals/{approval_id}/expiry` — human session only; body `{ttl_minutes}` (1..43200) or `{expires_at}`. Sets `expires_at` on a pending approval (does not itself run a sweep, so a past-due pending approval can still be extended before a sweep runs). Returns 409 for non-pending, 404 for missing/invisible.
- `POST /api/mc/approvals/{approval_id}/cancel` — human session only; body `{reason?}` (<=500). Sets `status="cancelled"`, `decided_at`, `decided_by = user.email or user.id`, `decision_note = reason or "Cancelled"` and side-table `cancelled_at`/`cancel_reason`. Writes `approval.cancelled` audit (metadata only includes `reason_provided`, never raw reason text) and publishes SSE `approval.updated` after commit.
  - Idempotency: cancelling an already `cancelled` or `expired` approval returns 200 unchanged without extra audit/SSE. Cancelling `approved` or `rejected` returns 409.
- `POST /api/mc/approvals/lifecycle/sweep` — human session only. Calls `sweep_approvals(db)`:
  - Pending approvals past `expires_at` -> `status="expired"`, `expired_at` set, counted in `expired_count`.
  - Pending approvals whose linked task is in `("done", "failed", "cancelled")` -> `status="expired"`, `expired_at` set and `cancel_reason="Linked task closed"`, counted in `auto_cancelled_count` (intentional: keeps the return keys stable while using the `expired` status as specified).
  - Writes `approval.expired` audit rows and publishes one `approval.updated` SSE event per changed approval. No-op sweeps commit nothing and write no audits.
- `GET /api/mc/approvals/history?status=&project_id=&limit=&offset=` — runs `sweep_approvals(db)` first, returns `{items, total}` with `status IN (approved, rejected, expired, cancelled)` sorted by `coalesce(decided_at, created_at)` descending. `status` accepts only those four values (422 otherwise; omit for all). `limit` 1..500 (default 100), `offset` >=0. Items include all core approval fields plus `expires_at`, `cancelled_at`, `cancel_reason`, `expired_at`, `effective_status`.
- `GET /api/mc/approvals/summary/lifecycle` — runs sweep and returns `{pending, expiring_soon, expired, cancelled, approved, rejected, total}` (`expiring_soon` = pending expiring within 15 minutes).

Because terminal statuses are written to `Approval.status`, core pending queries (`status == "pending"`), overview counts and `decide_approval` (409 for non-pending) all behave consistently without modifying `core.py`.

## Frontend clients, CSV safety & integration notes

- `web/lib/directivesApprovals.ts` exports `approvalLifecycle` (setExpiry, cancel, sweep, history, summary), `directiveActions` (ack, complete — `api.directives` in `api.ts` only exposes list/create), `fetchAllApprovalHistory` (paged fetch with dedupe) and pure helpers `sortDirectives`, `filterDirectives`, `formatElapsedWait`, `directiveBadgeTone`, `escapeCsvCell`, `buildApprovalsCsv`.
- `buildApprovalsCsv` escapes RFC 4180 quotes/commas/newlines and prefixes cells starting (after whitespace) with `=`, `+`, `-`, `@` with `'` to block spreadsheet formula injection.
- New pages: `/directives` and `/approvals/history`; `/approvals` upgraded (sweep on load, Cancel + Expiry actions on pending cards, `Decision history` link, expired/cancelled filters).
- **Lead integration:** AppShell navigation is a shared file not touched by W2 — add a nav item for `/directives` (`Directives`) if desired. `/approvals/history` is linked from `/approvals`.
