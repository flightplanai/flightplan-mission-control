"""Regression tests for Docker/Compose, secret scanning, and package-index hygiene."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tomllib
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
DOCKERIGNORE_FILES = (
    ".dockerignore",
    "Dockerfile.api.dockerignore",
    "Dockerfile.web.dockerignore",
)


def _ignore_lines(rel: str) -> list[str]:
    lines = []
    for raw in (ROOT / rel).read_text(encoding="utf-8").splitlines():
        stripped = raw.strip()
        if stripped and not stripped.startswith("#"):
            lines.append(stripped)
    return lines


@pytest.mark.parametrize("rel", DOCKERIGNORE_FILES)
def test_dockerignore_blocks_nested_secrets_and_context_artifacts(rel: str):
    lines = _ignore_lines(rel)
    for pattern in (
        "**/.env",
        "**/.env.*",
        "**/*.pem",
        "**/*.key",
        "**/.npmrc",
        "**/.git",
        "**/node_modules",
        "**/.next",
        "**/__pycache__",
    ):
        assert pattern in lines, f"{rel} is missing {pattern}"

    # The example template may be sent, and its negation must come after .env.*.
    assert "!**/.env.example" in lines
    assert lines.index("!**/.env.example") > lines.index("**/.env.*")

    # Dockerfile-specific ignore files override root .dockerignore when
    # building from context `.`, so neither may leak a sibling's local env.
    assert "**/data" not in lines  # guard against over-broad source exclusions


def test_dockerfile_specific_ignores_cover_subdirectory_context_layouts():
    api_lines = _ignore_lines("Dockerfile.api.dockerignore")
    assert "/api/tests" in api_lines and "tests" in api_lines
    assert "/api/data" in api_lines and "data" in api_lines
    assert "/web" in api_lines

    web_lines = _ignore_lines("Dockerfile.web.dockerignore")
    assert "/api" in web_lines
    assert "/docs" in web_lines


def test_compose_does_not_inherit_or_leak_db_secrets_and_binds_ports_safely():
    compose = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
    services = compose["services"]

    for name in ("api", "web"):
        service = services[name]
        assert "env_file" not in service, f"{name} must use an explicit environment allowlist"
        env = service.get("environment") or {}
        assert "POSTGRES_PASSWORD" not in env
        assert "POSTGRES_USER" not in env
        assert "POSTGRES_DB" not in env

    assert "POSTGRES_PASSWORD" not in (services["web"].get("environment") or {})

    pg = services["postgres"]
    pg_password = str((pg.get("environment") or {}).get("POSTGRES_PASSWORD", ""))
    assert "change-me-local" not in pg_password
    assert "POSTGRES_PASSWORD" in pg_password
    assert "postgres" in pg["profiles"]
    assert pg.get("healthcheck")
    # PostgreSQL stays internal to the Compose network (no public host port).
    for port in pg.get("ports") or []:
        assert str(port).startswith("127.0.0.1:")

    for name, port_var, container_port in (("api", "API_PORT", "4100"), ("web", "WEB_PORT", "3100")):
        ports = [str(p) for p in services[name]["ports"]]
        assert len(ports) == 1
        assert port_var in ports[0] and container_port in ports[0]
        assert "FMC_BIND" in ports[0]
        assert "127.0.0.1" in ports[0]
        assert "0.0.0.0:" not in ports[0]

    env_example = (ROOT / ".env.example").read_text(encoding="utf-8")
    assert "POSTGRES_PASSWORD=change-me-local" not in env_example
    m = re.search(r"(?m)^POSTGRES_PASSWORD=(.*)$", env_example)
    assert m and m.group(1).strip() == ""

    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "check_yaml.py")],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_resolved_compose_environment_does_not_leak_env_file_secrets(tmp_path):
    import shutil

    if not shutil.which("docker"):
        pytest.skip("docker CLI not installed")
    probe = subprocess.run(["docker", "compose", "version"], capture_output=True, text=True)
    if probe.returncode != 0:
        pytest.skip("docker compose plugin not installed")

    env_file = tmp_path / "compose.env"
    env_file.write_text(
        "POSTGRES_PASSWORD=canary-postgres-password-987654\n"
        "UNRELATED_SECRET=canary-unrelated-secret-123456\n"
        "DATABASE_URL=\n",
        encoding="utf-8",
    )
    result = subprocess.run(
        [
            "docker", "compose", "--env-file", str(env_file),
            "--profile", "postgres", "config", "--format", "json",
        ],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    resolved = json.loads(result.stdout)["services"]
    for name in ("api", "web"):
        env = resolved[name]["environment"]
        assert "POSTGRES_PASSWORD" not in env
        assert "UNRELATED_SECRET" not in env
        assert "canary-postgres-password-987654" not in json.dumps(env)
        assert "canary-unrelated-secret-123456" not in json.dumps(env)
    assert resolved["postgres"]["environment"]["POSTGRES_PASSWORD"] == "canary-postgres-password-987654"
    for name in ("api", "web"):
        assert resolved[name]["ports"][0]["host_ip"] == "127.0.0.1"


def test_gitleaks_extends_defaults_uses_narrow_allowlist_and_runs_in_ci():
    config = tomllib.loads((ROOT / ".gitleaks.toml").read_text(encoding="utf-8"))
    assert config.get("extend", {}).get("useDefault") is True
    allowlist = config.get("allowlist") or {}
    assert allowlist.get("condition") == "AND"
    assert allowlist.get("regexTarget") == "secret"
    assert allowlist.get("paths"), "allowlist must be restricted to fixture paths"
    assert allowlist.get("regexes")
    for regex in allowlist["regexes"]:
        assert regex.startswith("^") and regex.endswith("$"), f"unanchored allowlist regex: {regex}"

    workflow_text = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    workflow = yaml.safe_load(workflow_text)
    jobs = workflow.get("jobs") or {}
    secret_jobs = [
        job
        for job in jobs.values()
        if "gitleaks" in json.dumps(job).lower()
    ]
    assert secret_jobs, "CI must define a gitleaks secret-scanning job"
    job = secret_jobs[0]
    steps = job.get("steps") or []
    checkouts = [s for s in steps if str(s.get("uses", "")).startswith("actions/checkout@")]
    assert checkouts and str(checkouts[0].get("with", {}).get("fetch-depth")) == "0"
    assert any("gitleaks git" in str(s.get("run", "")) for s in steps)
    # Pinned binary download must verify its published SHA-256 checksum.
    assert any("sha256sum -c" in str(s.get("run", "")) for s in steps)


def test_local_packages_are_never_resolved_by_unpublished_registry_names():
    cli_pyproject = tomllib.loads((ROOT / "cli" / "pyproject.toml").read_text(encoding="utf-8"))
    deps = cli_pyproject["project"]["dependencies"]
    assert not any(d.split()[0].split(">")[0].split("=")[0].strip().startswith("fmc-agent") for d in deps)

    ts_pkg = json.loads((ROOT / "sdk" / "typescript" / "package.json").read_text(encoding="utf-8"))
    assert ts_pkg.get("private") is True

    connectors = (ROOT / "api" / "app" / "routers" / "connectors.py").read_text(encoding="utf-8")
    assert "npm install @flightplan/fmc-sdk" not in connectors
    assert "./sdk/typescript" in connectors

    for rel in ("README.md", "cli/README.md", "agent/README.md", "docs/AGENT_RUNTIME.md", "docs/docker-quickstart.md"):
        text = (ROOT / rel).read_text(encoding="utf-8")
        assert not re.search(r"npm install @flightplan/fmc-sdk", text), rel
        assert not re.search(r"pip install\s+(?:-U\s+)?fmc-(?:agent|cli|sdk)(?:\s|$)", text), rel

    # Public package downloads in CI and Docker use one explicit official index
    # (never an extra-index fallback that enables cross-index confusion).
    ci_text = (ROOT / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    dockerfile_api = (ROOT / "Dockerfile.api").read_text(encoding="utf-8")
    assert "https://pypi.org/simple" in ci_text
    assert "https://pypi.org/simple" in dockerfile_api
    assert "--extra-index-url" not in ci_text
    assert "--extra-index-url" not in dockerfile_api
