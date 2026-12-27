# Operator Reports and Notification Channels

Open Source Mission Control lets human operators deliver alerts to external chat and webhook services and export printable operator handoff reports. All endpoints in this guide are **human-user only** — agent tokens receive `403 Forbidden`.

## Notification channels

Open **Reports** (`/reports`) in Mission Control, or call `/api/mc/notifications/channels`.

### Supported channel kinds

| Kind | Required fields | Notes |
| --- | --- | --- |
| `slack` | `name`, `url`, `events` | Slack Incoming Webhook URL. Text has `<`, `>` and `&` escaped so message content cannot trigger `<!channel>` mass pings. |
| `discord` | `name`, `url`, `events` | Discord webhook URL. Payload content is capped at 1,900 characters. |
| `webhook` | `name`, `url`, `events` | Generic JSON `POST` with `event`, `title`, `body`, `severity`, `project_id` and `timestamp`. |
| `ntfy` | `name`, `url`, `events` | Plain-text body `POST` with ASCII-safe `Title` header and `Priority: high` for `high`/`critical` severity. |
| `telegram` | `name`, `chat_id`, `events` | `chat_id` must match `^-?\d{1,20}$` (negative group IDs supported). `url` is rejected (`422`) and never stored. |

### Telegram bot token (server environment only)

The Telegram bot token is read **only** from the server environment variable `FMC_TELEGRAM_BOT_TOKEN` at send time:

```bash
export FMC_TELEGRAM_BOT_TOKEN="123456:replace-with-your-bot-token"
```

- Never enter the bot token in the browser or API request body. Sending `token` or `bot_token` in a request body fails with `422` (`extra="forbid"`).
- The token is never stored in the database, returned in API responses, written to `last_status`, or recorded in audit logs. It is interpolated into `https://api.telegram.org/bot<token>/sendMessage` only at the HTTP call boundary.
- With `FMC_TELEGRAM_BOT_TOKEN` unset, a Telegram dry-run returns `dry_run: true`, `would_send: false` and a clear message, while a real **Send test** returns HTTP `503` with detail `"Server env FMC_TELEGRAM_BOT_TOKEN is not configured"`. `GET /api/mc/notifications/channels` includes `telegram_token_configured` so the UI can show a setup hint.

### URL validation and secret hygiene

- Non-Telegram URLs must use `https`, or `http` on `localhost` / `127.0.0.1` for local development.
- URLs go through `services_alerts.validate_webhook_url`: non-HTTP schemes, fragments, link-local/cloud-metadata addresses (`169.254.169.254`), and embedded credentials (`user:pass@host`) are rejected with `422`.
- Delivery never follows HTTP redirects (`follow_redirects=False`) and uses a 6-second timeout. Network failures are caught and reported as `network_error` rather than HTTP 500.
- Full webhook URLs (including Slack path tokens) are **stored only server-side**. API responses return `url_masked` (for example `https://hooks.slack.com/***`) and `url_configured` — never the raw `url`.
- On `PATCH`, the stored URL is replaced **only** when a non-masked `url` value is supplied. Omitting `url`, sending `""`, or sending back `url_masked` leaves the stored URL unchanged.
- `last_status` stores only short codes such as `"ok 200"`, `"failed 502"` or `"network_error"`. Audit records store action metadata (`kind`, field names, dry-run flag) — never URLs or tokens.

### Events and project scoping

Subscribed `events` is a non-empty subset of:

- `"*"` (`All events`)
- `"budget.exceeded"`
- `"operator.test"`
- `"task.failed"`
- `"task.review_needed"`

Delivery rules for an event `(event_type, payload)`:

1. Channel must be `enabled`.
2. Channel `events` must contain `event_type` or `"*"`.
3. If `channel.project_id` is set, `payload["project_id"]` must equal it. Global channels (`project_id: null`) receive matching events for any project (including `None`).

Cross-feature events such as budget breaches published via `services_event_bus.publish_event("budget.exceeded", ...)` after the publisher commits trigger live deliveries automatically. The notification listener opens a fresh database session per event and is self-healing: every notification endpoint re-registers it idempotently in case a test or maintenance step cleared the listener registry.

### Testing and emitting alerts

- `POST /api/mc/notifications/channels/{id}/test` — body defaults to `{"dry_run": true}`. Dry runs perform **no network calls**, do not touch `last_status`/`last_sent_at`, and return a sanitized `preview` payload. `{"dry_run": false}` performs a real send and updates `last_status`.
- `POST /api/mc/notifications/emit` — body `{"event", "title", "body", "severity", "project_id", "dry_run"}` (`dry_run` defaults to `true`). Dry runs return `matching_channels` count only; live sends return `delivered`, `attempted` and per-channel `{channel_id, name, ok, status_code, summary}` without any URLs.

## Operator reports

- `GET /api/mc/reports/operator?days=7&project_id=...` (`days` 1–90; `project_id` optional, unknown project returns `404`) returns JSON with:
  - `generated_at`, `period_days`, `since`, `project_id`, `project_name`
  - `summary`: tasks created/done/in review/failed/cancelled/open, agent totals/online, approvals approved/rejected/pending, `tokens_in`, `tokens_out`, and `cost_usd` (window-filtered `UsageEvent` sums)
  - `cost_by_project`: per-project `cost_usd` and `tokens` in the window
  - `receipts`: last 50 completion receipts (with task title lookup, cost, tokens, reviewer type and summary snippet)
  - `approvals`: last 30 approvals in the window
  - `audit_highlights`: last 30 security/budget/policy/workflow/blueprint or denied/blocked/exceeded audit events (summary only, never raw metadata)
- `GET /api/mc/reports/operator/export?format=html|json|csv&days=7&project_id=...` downloads an attachment (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`).

### Export safety

- **HTML** is a standalone, light, print-friendly document. Every dynamic string is escaped with `html.escape(..., quote=True)` — user titles or summaries containing `<script>` render only as inert `&lt;script&gt;` text, and the output contains zero `<script>` tags. Use **Print / Save PDF** in the UI to save a PDF from the on-screen preview.
- **CSV** includes `receipt`, `project_cost` and `approval` rows. Every cell is screened against spreadsheet formula injection: values beginning with `=`, `+`, `-` or `@` (after leading whitespace) are prefixed with an apostrophe `'`.
- Browser downloads use an authenticated `fetch` with the session Bearer token against the relative `/api/mc/reports/operator/export` path (proxied by Next.js rewrites), convert the response blob to a temporary object URL, click a download anchor, and revoke the object URL afterward.
