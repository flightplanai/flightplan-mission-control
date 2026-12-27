#!/usr/bin/env python3
"""Validate repository YAML (docker-compose.yml and GitHub workflows) and check
a few structural invariants that CI and the docs rely on.

Usage: python3 scripts/check_yaml.py
Requires PyYAML (pip install pyyaml).
"""

from pathlib import Path
import sys

try:
    import yaml
except ImportError:  # pragma: no cover - environment problem
    sys.stderr.write("PyYAML is required: python3 -m pip install pyyaml\n")
    sys.exit(2)

ROOT = Path(__file__).resolve().parent.parent
COMPOSE_PATH = ROOT / "docker-compose.yml"
WORKFLOW_DIR = ROOT / ".github" / "workflows"
WORKFLOW_SUFFIXES = {".yml", ".yaml"}


def load_yaml(path):
    with path.open("r", encoding="utf-8") as handle:
        return list(yaml.safe_load_all(handle))


def check_compose(compose):
    errors = []
    if not isinstance(compose, dict):
        return ["docker-compose.yml: top level must be a mapping"]

    services = compose.get("services") or {}
    volumes = compose.get("volumes") or {}

    for name in ("api", "web"):
        service = services.get(name)
        if not isinstance(service, dict):
            errors.append("docker-compose.yml: missing service %r" % name)
            continue
        if "build" not in service:
            errors.append("docker-compose.yml: service %r has no build section" % name)
        if "healthcheck" not in service:
            errors.append("docker-compose.yml: service %r has no healthcheck" % name)
        if "env_file" in service:
            errors.append(
                "docker-compose.yml: service %r must not use env_file (use explicit environment allowlist)" % name
            )
        env = service.get("environment") or {}
        if isinstance(env, dict) and any(k.startswith("POSTGRES_") for k in env):
            errors.append("docker-compose.yml: service %r must not inherit POSTGRES_* variables" % name)
        if not service.get("ports"):
            errors.append("docker-compose.yml: service %r publishes no port" % name)
        else:
            for port in service["ports"]:
                port_text = str(port)
                if "127.0.0.1" not in port_text and "FMC_BIND" not in port_text:
                    errors.append("docker-compose.yml: service %r port is not loopback-bound: %s" % (name, port_text))

    api = services.get("api") or {}
    if not any("4100" in str(item) for item in api.get("ports", [])):
        errors.append("docker-compose.yml: api must publish container port 4100")
    if not any("fmc_data:/data" in str(item) for item in api.get("volumes", [])):
        errors.append("docker-compose.yml: api must mount the fmc_data volume at /data")

    web = services.get("web") or {}
    if not any("3100" in str(item) for item in web.get("ports", [])):
        errors.append("docker-compose.yml: web must publish container port 3100")

    postgres = services.get("postgres")
    if not isinstance(postgres, dict):
        errors.append("docker-compose.yml: missing optional postgres service")
    elif "postgres" not in (postgres.get("profiles") or []):
        errors.append("docker-compose.yml: postgres must be behind the 'postgres' profile")
    if isinstance(postgres, dict):
        if "healthcheck" not in postgres:
            errors.append("docker-compose.yml: postgres must have a healthcheck")
        pg_env = postgres.get("environment") or {}
        pg_password = str(pg_env.get("POSTGRES_PASSWORD", "")) if isinstance(pg_env, dict) else ""
        if "POSTGRES_PASSWORD" not in pg_password or "change-me-local" in pg_password:
            errors.append("docker-compose.yml: postgres password must come from POSTGRES_PASSWORD without a default")
        for port in postgres.get("ports") or []:
            if not str(port).startswith("127.0.0.1:"):
                errors.append("docker-compose.yml: postgres must not publish a non-loopback host port")

    if not isinstance(volumes, dict):
        errors.append("docker-compose.yml: volumes must be a mapping")
    elif "fmc_data" not in volumes:
        errors.append("docker-compose.yml: missing named volume fmc_data")

    return errors


def main():
    errors = []

    targets = []
    if COMPOSE_PATH.is_file():
        targets.append(COMPOSE_PATH)
    else:
        errors.append("docker-compose.yml: file is missing")

    workflow_files = []
    if WORKFLOW_DIR.is_dir():
        workflow_files = sorted(
            path for path in WORKFLOW_DIR.iterdir()
            if path.is_file() and path.suffix in WORKFLOW_SUFFIXES
        )
    if not workflow_files:
        errors.append(".github/workflows: no workflow YAML files found")

    targets.extend(workflow_files)

    parsed = {}
    for path in targets:
        rel = path.relative_to(ROOT)
        try:
            docs = load_yaml(path)
        except yaml.YAMLError as exc:
            errors.append("invalid YAML: %s: %s" % (rel, exc))
            continue
        parsed[path] = docs
        print("ok   %s" % rel)

    compose_docs = parsed.get(COMPOSE_PATH)
    if compose_docs:
        if len(compose_docs) != 1 or not compose_docs[0]:
            errors.append("docker-compose.yml: expected exactly one non-empty YAML document")
        else:
            errors.extend(check_compose(compose_docs[0]))

    for path in workflow_files:
        docs = parsed.get(path)
        if docs is None:
            continue
        doc = docs[0] if docs else None
        if not isinstance(doc, dict) or not doc.get("jobs"):
            errors.append("%s: workflow has no jobs mapping" % path.relative_to(ROOT))

    if errors:
        for error in errors:
            sys.stderr.write("error: %s\n" % error)
        return 1

    print("All YAML checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
