# Contributing

Thanks for your interest in FlightPlan Mission Control (Open Source). This
project is a local-first control panel for agent fleets, and contributions of
all sizes are welcome: bug reports, documentation fixes, tests, UI polish,
integration adapters and new agent runtimes.

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
By submitting a contribution you agree it is licensed under the [MIT License](LICENSE).

## Read the contracts first

The API routes, payload shapes, frontend routes and package boundaries are
documented in:

- [`docs/CONTRACTS.md`](docs/CONTRACTS.md) - frozen functional contracts.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) - components, modes and domains.

Do not silently change a route, field name or status code. If a contract is
wrong or incomplete, update the docs in the same pull request and explain why
in the description.

## Repository layout

| Path | Purpose |
| --- | --- |
| `api/` | FastAPI + SQLAlchemy API, served on port 4100 |
| `web/` | Next.js App Router panel, served on port 3100 |
| `cli/` | `fmc` command-line tool |
| `agent/` | `fmc_agent` local agent runtime package |
| `docs/` | Contracts and architecture |
| `scripts/` | Local dev, smoke-test and validation helpers |
| `Dockerfile.*`, `docker-compose.yml` | Container packaging |
| `.github/workflows/` | CI (tests, typecheck, build, packaging sanity) |

## Local setup

Prerequisites: Python 3.12, Node.js 22 and npm. Docker is optional unless you
want to test the container images.

```bash
cp .env.example .env   # used by Docker Compose; scripts/dev.sh reads shell env instead
make dev               # runs API on http://localhost:4100 and web on http://localhost:3100
```

`make dev` delegates to `scripts/dev.sh`, which creates a root `.venv`,
installs Python dependencies from `api/requirements.txt` or `api/pyproject.toml`
when needed, installs web dependencies when `web/node_modules` is missing, and
stores local data in `.dev-data/`.

Container workflow:

```bash
make build
make compose-up
make smoke
make compose-down
```

## Tests and checks

- `make test` runs every available test suite (API pytest, web Vitest, CLI pytest,
  agent pytest). It does not typecheck the web app.
- `make typecheck` runs the web TypeScript typecheck (`tsc --noEmit`).
- `make test-api`, `make test-web`, `make test-cli`, `make test-agent` run one suite.
- `make check-yaml` validates `docker-compose.yml` and the workflow YAML.
- `./scripts/smoke.sh` exercises a running stack (API health, auth status,
  auth guard, web shell).
- `bash -n scripts/*.sh` (and `shellcheck scripts/*.sh` if installed) checks
  the shell helpers.

Guidelines for tests:

- Tests must run offline. Mock external HTTP calls (for example with `respx`)
  and never require a FlightPlan account, an S3 bucket or a real model server.
- Use temporary directories/databases; do not write into the repository data
  directory or mutate a developer's `.env`.
- Keep tests deterministic and fast enough for CI. Add regression tests for
  every bug fix and contract-level behavior.

CI runs separate jobs for the API, the web app, the CLI and agent packages, and
a packaging sanity job. Every job is a required signal: do not merge with a red
run.

## Coding guidelines

- Keep changes scoped to the component you are touching; avoid unrelated
  refactors in the same pull request.
- Match existing patterns in the package (FastAPI routers and Pydantic/SQLAlchemy
  models in `api/`, App Router pages and shared components in `web/`,
  `argparse`/click-style commands in `cli/`).
- Never return secrets (API keys, agent tokens, tokens hashes, passwords) from
  API responses or log them. Secret fields in integration settings are
  write-only.
- Validate and sanitize external input; avoid shell injection in agent/CLI code.
  Use timeouts for outbound HTTP calls and never block the app on an unreachable
  optional integration.
- Do not add production credentials, personal data, internal hostnames or
  internal documentation links to the repository. Examples must use local or
  documentation-safe values.
- Keep accessibility and responsive behavior in mind for UI changes; use the
  shared design tokens and `data-testid` attributes for key controls.

## Pull requests

1. Open an issue for larger changes first so the approach can be discussed.
2. Create a focused branch and commit with clear messages.
3. Add or update tests and documentation.
4. Run `make test` and `make typecheck` (plus `make build` / `make smoke` for packaging changes).
5. Describe what changed, how it was tested and any security impact in the PR.

Please do not include generated build output (`node_modules/`, `.next/`,
`.venv/`, databases) or a filled-in `.env` in commits.

## Reporting security issues

Do not open a public issue for a vulnerability. Follow
[SECURITY.md](SECURITY.md) instead.
