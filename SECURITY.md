# Security Policy

FlightPlan Mission Control (Open Source) is a self-hosted, local-first
application. This document explains how to report vulnerabilities and how the
default deployment is intended to be secured.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes (initial open-source release line) |

Older or unreleased snapshots may not receive fixes. Please reproduce issues
against the latest code on `main` when possible.

## Reporting a vulnerability

Do not open a public issue, discussion or pull request that contains exploit
details, tokens, secrets or personal data.

Use **GitHub Private Vulnerability Reporting** on the public GitHub repository:
open the repository's **Security** tab, go to **Advisories**, and select
**Report a vulnerability** (the repository path `/security/advisories/new` on
github.com). This submits a private report visible only to you and the repository
maintainers.

Include a description of the issue, affected component and version/commit,
reproduction steps, and impact. Maintainers will acknowledge the report,
investigate, and coordinate remediation, disclosure and credit with you.

If Private Vulnerability Reporting is not yet enabled on the repository, do not
post exploit details publicly: open a minimal public issue asking the
maintainers to enable private reporting or arrange a private channel, without
disclosing the vulnerability itself.

## Scope and threat model

Mission Control manages projects, tasks, agents, approvals, messages, audit and
usage data. In scope:

- Authentication and authorization in the API (local bearer sessions, agent
  tokens, MCP endpoint, admin/member roles).
- Secret handling: integration secrets must never be returned by API responses
  or written to logs; agent tokens are shown only when created or rotated.
- Injection issues (SQL, command, template, SSRF through integration URLs).
- Access-control gaps between projects, agents, tasks and artifacts.
- Container/packaging issues in `Dockerfile.*`, `docker-compose.yml` and the
  helper scripts.

Out of scope for this policy: vulnerabilities in third-party dependencies with
no project-specific impact (report those upstream), and issues that require an
already-compromised host or database.

## Security model in v0.1

- **Local auth only.** The first admin is created in the setup flow; later users
  sign in with email and password. There is no SSO/OIDC, MFA or external
  identity provider. The instance is single-tenant.
- **Loopback by default.** Compose publishes ports on `127.0.0.1`
  (override with `FMC_BIND`). There is no TLS terminator in the Compose stack.
- **Secrets at rest.** Integration secrets and other configuration are stored
  in the local database (SQLite under `FMC_DATA_DIR` or PostgreSQL). v0.1 does
  not provide application-level encryption at rest or a KMS integration; the
  database and data volume must be protected with operating-system permissions,
  disk encryption and backups you control.
- **Settings feature filtering.** The existing admin GET/PATCH settings workflow
  returns admin-supplied `features` values so administrators can read and update
  them. Non-admin member GET responses and admin exports instead share a
  recursive filter that omits credential-named mapping entries at every depth.
  Key matching ignores casing and camelCase/snake_case/kebab-case/space/compact
  style. It covers password/passwd/passphrase, token/secret/credential classes,
  API/access/private/secret/encryption/signing/master/session keys (including
  secret access keys), authorization/cookie values, and connection strings.
  Their value/material/JSON/string/text forms are covered, as are
  PEM/DER/base64/hex/hash/digest suffixes on already-sensitive bases. Valid
  JSON-encoded objects and lists are filtered recursively, including nested
  encoded values; changed strings are re-encoded as compact JSON, while
  unchanged strings keep their original representation. Non-secret values and
  harmless metadata such as `contentHash`, `token_count`,
  `credentials_enabled`, `secretary`, `primaryKey`, `publicKey`,
  `authorization_policy`, `cookie_preferences`, and `passphrase_policy` are
  preserved. Sensitive entries are omitted, not masked. New credentials should
  be stored through the write-only integration configuration APIs, not
  `features`.
- **Agent tokens.** Tokens are displayed only at creation/rotation time and
  are not retrievable afterwards. Revoke or rotate a token if it may have
  leaked; remove unused agents.
- **Agents and approvals.** Approvals are a workflow control, not a sandbox.
  Agent runtimes execute tasks with their own operating-system and network
  permissions outside Mission Control.
- **Hosting driver.** The local Docker hosting driver may need access to a
  Docker daemon/socket. Treat that access as privileged and keep it disabled
  unless you need it.
- **Audit data.** Audit events are exposed as an append-only API trail, but
  anyone with direct database or volume access can modify stored data. Keep the
  data directory and volumes restricted.
- **Files.** Uploaded artifacts are stored on the local filesystem or in the
  configured S3-compatible bucket. Protect the data volume and bucket
  credentials accordingly.

## Hardening checklist for shared or network-exposed deployments

- Keep `FMC_BIND=127.0.0.1`
  unless the stack is behind an HTTPS reverse proxy with authentication and
  network controls.
- Set a strong, non-default `POSTGRES_PASSWORD` (required; Compose ships no
  default password), use a dedicated database user and keep PostgreSQL
  unpublished on the internal Compose network.
- Protect `.env`, the `mc-data` and `fmc_pgdata` volumes, and backups; `.env`
  may contain the database password. Compose never injects `.env` wholesale
  into `api` or `web` containers (explicit environment allowlist only).
- Install `agent/`, `cli/` and `sdk/` packages from the local checkout only
  (`python -m pip install ./agent ./cli`, `npm install ./sdk/typescript`).
  They are not published to PyPI/npm under those names; CI pins the official
  PyPI index and runs gitleaks with default rules enabled across full history.
- Use consistent database-level backups (for example SQLite online backup into a fresh
  file/volume, or `pg_dump` for PostgreSQL) rather than copying a live SQLite database
  file alone.
- Use a strong, unique admin password; create separate member accounts instead
  of sharing the admin account.
- Review agent scopes and tokens regularly; rotate on suspected exposure.
- Keep base images, dependencies and the host patched; rebuild images after
  dependency updates.
- Do not expose the API, MCP endpoint or database ports directly to the public
  internet.

## Known limitations

The 0.1.x line prioritizes a small, auditable local deployment. It does not
include multi-tenant isolation, SSO/MFA, fine-grained role management,
application-level encryption at rest, built-in TLS, or a sandbox for agent
processes. API rate limiting is process-local; a multi-worker deployment needs
a shared or edge limiter rather than treating each worker's counters as global.
Documented limitations are not vulnerabilities; reports that demonstrate a
concrete impact beyond the documented model are still welcome.


## Additional controls in the Tiers 1–3 expansion

- **Enrollment pairing codes** (`POST /api/mc/enrollment-codes`, `.../claim`): admin-only minting;
  raw `fpair_...` code is returned once and only its SHA-256 hash is stored. Claim is public but
  rate-limited (10/min/client IP), atomically single-use (`UPDATE ... WHERE claimed_at IS NULL`),
  and returns a uniform 401 for unknown, expired, revoked or already-claimed codes so codes cannot
  be probed or reused. Audit records never include raw codes or resulting agent tokens.
- **BYOK provider profiles** (`/api/mc/provider-profiles`): stored in the local database
  unencrypted at rest (same caveat as integration secrets — protect `FMC_DATA_DIR` permissions).
  Only admins can create/update/delete profiles; list/get/mutate responses never return the secret
  value (only `has_secret` and up to 4 trailing characters). Profile secrets are not part of
  workspace export or audit metadata; model-policy endpoints return only profile IDs and non-secret model/base URLs.
- **Alert webhooks**: `webhook_url` must be `http`/`https`, without URL userinfo or fragments, and
  link-local/cloud-metadata addresses (`169.254.0.0/16`, `metadata.google.internal`) are blocked.
  Delivery uses `httpx.post` with a 5-second timeout and `follow_redirects=False` (no redirect-based
  SSRF to metadata endpoints). Delivery failure logs record exception class names rather than full
  URLs that might carry query tokens; outbound alert bodies contain no message/prompt bodies or secrets.
  Dry-run endpoints never perform outbound HTTP requests.
- **Artifacts storage**: local files are written under `$FMC_DATA_DIR/artifacts/<uuid>.bin` with
  resolved-path containment checks (never user-supplied paths), bounded at 8 MiB per upload (413 when
  exceeded). Filenames are reduced to sanitized basenames with CRLF stripped before `Content-Disposition`
  headers. Previews are returned only as plain text for text/markdown/JSON types and rendered in `<pre>`
  text nodes (no `dangerouslySetInnerHTML`). Deleting an artifact is restricted to authenticated human users.
- **Governed skills**: versions are immutable; published version bodies cannot be edited in place.
  The built-in scanner is a deterministic heuristic review aid (destructive root deletion, pipe-to-shell,
  private-key paths, base64-exec and prompt-injection phrases produce `reject`; network POSTs, subprocess/eval
  calls, non-root recursive deletes and embedded secret-like tokens produce `warn`). `reject` versions can
  never be approved or published; `warn` versions ship only after an explicit admin `approve` decision that
  sets `privileged_override` and is cleared by any re-review. Heuristic findings are review evidence, not a
  formal safety guarantee. Agent skill pulls return only published versions assigned to that specific agent.
- **Voice privacy**: `/voice` uses the browser's built-in speech recognition and speech synthesis where
  available. Browser recognition may send audio to the browser vendor's speech service; the UI states this
  explicitly and always offers full text input which works offline without a microphone. Transcripts and
  voice sessions are strictly per-user (`get_current_user`, non-owners receive 404, agent bearer tokens 401).
  The `Permissions-Policy` header sets `microphone=(self)` on all routes (see the
  hardening note below); browser per-user microphone permission still applies.
- **Agent memory context**: `/api/mc/memory/context` returns global memories only when `project_id` is
  omitted and global + project memories only after verifying the caller's project membership/access when
  `project_id` is provided. Model context blocks are bounded to ~2000 characters to limit prompt bloat.


### Additional hardening applied after independent audit

- **Lease locks at the database level**: partial unique indexes on active task leases
  (`task_id`) and active resource leases (`resource_key`) plus `IntegrityError` -> 409
  handling prevent two concurrent requests from ever holding an active lease for the
  same task or resource simultaneously.
- **Global memory write boundary**: only human operators can create or move memories to
  workspace-global scope (`project_id = NULL`); agent tokens may write memories only
  inside projects they belong to, preventing cross-project prompt injection through
  shared global context. Agent reads on extension resources consistently require the
  corresponding read scope (`tasks:read` / `messages:read`).
- **Webhook DNS/numeric SSRF defenses**: non-canonical numeric IP encodings, IPv4-mapped
  and NAT64 IPv6 encodings of link-local addresses, and DNS names resolving to
  link-local metadata addresses are rejected in addition to literal IP checks.
- **Microphone Permissions-Policy**: `Permissions-Policy` uses `microphone=(self)`
  across routes because browser document policy does not update on SPA client
  navigations; the browser's per-user microphone permission prompt still applies on
  `/voice`, and no other route invokes speech capture.

## Authentication, transport and request boundaries

- **Password and token storage**: user passwords are PBKDF2 hashes; browser session,
  agent and MCP bearer credentials are stored as SHA-256 hashes. Agent token scopes
  (`tasks:read`, `tasks:write`, `messages:read`, `messages:write`, `approvals:request`)
  are enforced on API operations, not merely in the UI. Direct agent messages
  require a shared project, and cross-project task/message enumeration is denied.
- **Browser headers and CSP**: the Next.js server emits a per-request nonce CSP,
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` and
  cross-origin isolation headers. Browser bearer tokens are kept in `localStorage`
  under `fmc_token`; preserve the CSP and never render untrusted HTML.
- **Request limits**: declared bodies are capped at 32 KiB for login/setup, 256 KiB
  for MCP and 64 KiB for message creation; artifact uploads are capped at 8 MiB.
  Process-local sliding-window rate limits apply to login, setup and MCP endpoints
  by client IP and are not a distributed limiter behind multi-process deployments.
- **Workspace export**: `GET /api/mc/export` is admin-only and excludes users,
  password hashes, bearer tokens, token metadata and integration credentials.
- **MCP and external clients**: MCP tool discovery and invocation both enforce token
  scopes and coordinator role; keep human approval decisions in the panel and never
  enable anonymous MCP access. `fmc mcp serve` is the local stdio bridge. External
  Secure MCP Tunnel setups run on trusted hosts with a dedicated coordinator token;
  revoking the token (not merely removing the client/plugin) is required to cut access.
- **No remote shell API**: the API does not expose an arbitrary remote shell or
  process-kill endpoint; task and session controls go through authenticated task
  and session APIs.
