# FlightPlan Mission Control — Web

Next.js (App Router) + TypeScript + Tailwind UI for Mission Control. The panel is a
local-first client of the Mission Control API: it talks to `NEXT_PUBLIC_API_URL`
(default `http://localhost:4100`) with a bearer token stored in `localStorage`
under `fmc_token`.

## Develop

```bash
cd web
npm install
npm run dev        # http://localhost:3100
```

The API should be running on port 4100 (override with `NEXT_PUBLIC_API_URL`).
On a fresh instance, the app redirects to `/setup` to create the first admin.

```bash
NEXT_PUBLIC_API_URL=http://localhost:4100 npm run build
npm run start
```

## Checks

```bash
npm run typecheck  # tsc --noEmit
npm run lint       # eslint .
npm test           # vitest run
npm run build      # production build (output: standalone)
```

## Routes

| Route group | Purpose |
| --- | --- |
| `/setup`, `/login` | First-run admin creation and email/password sign-in |
| `/`, `/coordinator`, `/office`, `/system` | Dashboard, coordinator briefing, visual fleet rooms and host/DB metrics |
| `/board`, `/projects`, `/projects/[id]`, `/tasks/[id]`, `/search` | Kanban board, projects, task detail and global search |
| `/agents`, `/agents/[id]`, `/workers`, `/queue`, `/leases` | Agent registration, scoped tokens, roster availability, ready queue and leases |
| `/messages`, `/directives`, `/live`, `/sessions/[id]` | Operator chat, directives, live sessions and session controls |
| `/approvals`, `/approvals/history`, `/reviews` | Approval workflow, history/CSV export and review gates with completion receipts |
| `/pipelines`, `/pipelines/runs/[id]`, `/workflow-dag` | Sequential/DAG pipeline templates, runs and visual DAG builder |
| `/connect`, `/onboarding`, `/launch`, `/blueprints` | One-time pairing, onboarding, launch wizard and agent blueprints / demo fleet |
| `/artifacts`, `/memory`, `/retrieval`, `/knowledge` | Deliverables, workspace memory, hybrid search and knowledge graph |
| `/skills`, `/refusals`, `/git`, `/git-workflows`, `/security` | Skill governance, refusals, repo overview, sandboxed git workflows and prompt guard |
| `/budgets`, `/reports`, `/schedules`, `/standup` | Budgets/hard caps, notification channels/reports, cron schedules and standup |
| `/alerts` (`/settings/alerts`), `/voice`, `/notifications`, `/audit`, `/usage` | Alert rules with dry-run, voice, notifications, audit log and usage/cost breakdowns |
| `/settings`, `/settings/integrations`, `/settings/integrations/issues`, `/settings/providers`, `/settings/mcp`, `/settings/coordinator-integrations` | Instance settings, optional integrations, BYOK model providers and MCP setup |
| `/docs`, `/docs/guides/[slug]`, `/docs/reference` | Illustrated how-to guide hub, individual guide viewer and API/config reference manual |

## Structure

- `app/` — routes; `layout.tsx` wraps every page in `components/AppShell.tsx`
  (auth guard, responsive sidebar/topbar, API health indicator).
- `components/ui/` — buttons, fields, cards, badges, modal/confirm dialog,
  loading/empty/error states, copy button.
- `lib/api.ts` — fetch wrapper, bearer auth, 401 handling, endpoint helpers and
  list normalisation (`unwrapList` / `asItems` accept arrays or `{items,total}`).
- `lib/auth.ts` — session storage, setup/login helpers, safe redirects.
- `lib/types.ts` — contract types; `lib/format.ts` — formatting helpers.

## Notes

- No mock backend is bundled: every page calls the real API. Errors surface
  inline with retry actions; a `401` clears the token and returns to `/login`.
- Project and agent chat receive SSE push updates and also run continuous
  6-second polling alongside SSE (directives use a 5-second interval in the
  agent chat pane) so views stay fresh when a stream reconnects.
- Services run offline; the UI only contacts `NEXT_PUBLIC_API_URL`.
