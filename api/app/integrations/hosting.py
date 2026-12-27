"""Hosting / agentic hosting products and instances.

Drivers:
- ``local_docker``: local Docker CLI. Returns clear 503 stubs when Docker is
  absent; never crashes.
- ``flightplan``: proxies to the configured FlightPlan hosting API over httpx
  with a bounded timeout. Never returns upstream bodies or tokens verbatim.
"""

from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional
from urllib.parse import quote

import httpx

from . import docker_driver, http_client, store
from .config import effective_config, missing_fields, stored_secrets
from .errors import ConfigValidationError, HostingError, NotFoundError

DRIVER_TIMEOUT = 8.0
RUN_TIMEOUT = 30.0

LOCAL_PRODUCTS: List[Dict[str, Any]] = [
    {
        "id": "agent-runtime",
        "name": "Agent runtime",
        "description": "Run a local agent runtime container on the Docker daemon.",
        "image": "python:3.12-slim",
        "category": "agent",
    },
    {
        "id": "custom-image",
        "name": "Custom image",
        "description": "Run a custom Docker image as a managed instance.",
        "image": None,
        "category": "custom",
    },
]

_INSTANCE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$")
_IMAGE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,255}$")
_ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")


def _product_image(product_id: Optional[str]) -> Optional[str]:
    if not product_id:
        return None
    for product in LOCAL_PRODUCTS:
        if product["id"] == product_id:
            return product.get("image")
    return None


def _hosting_selection(requested: Optional[str] = None):
    if requested and requested not in ("hosting", "agentic_hosting"):
        raise ConfigValidationError("type must be 'hosting' or 'agentic_hosting'.")
    records = {
        name: store.get_integration(name) for name in ("hosting", "agentic_hosting")
    }
    configs = {
        name: effective_config(name, record) for name, record in records.items()
    }
    secrets = {
        name: stored_secrets(record) for name, record in records.items()
    }
    if requested:
        selected = requested
    else:
        selected = "agentic_hosting" if configs["agentic_hosting"].get("enabled") else "hosting"
        if not configs[selected].get("enabled"):
            other = "hosting" if selected == "agentic_hosting" else "agentic_hosting"
            if configs[other].get("enabled"):
                selected = other
    cfg = configs[selected]
    sec = secrets[selected]
    if not cfg.get("enabled"):
        raise HostingError(
            "Hosting is disabled. Enable the hosting or agentic_hosting integration "
            "in Settings > Integrations.",
            503,
        )
    missing = missing_fields(selected, cfg, sec)
    if missing:
        raise HostingError(
            "%s is not configured; missing: %s." % (selected, ", ".join(missing)),
            503,
        )
    driver = cfg.get("driver") or "local_docker"
    return selected, driver, cfg, sec


def _fp_request(
    method: str,
    cfg: Dict[str, Any],
    secrets: Dict[str, str],
    path: str,
    body: Optional[Any] = None,
):
    base = (cfg.get("flightplan_base_url") or "").strip().rstrip("/")
    if not base:
        raise HostingError(
            "FlightPlan hosting base URL is not configured.", 503
        )
    token = secrets.get("flightplan_token") or ""
    if not token:
        raise HostingError("FlightPlan hosting token is not configured.", 503)
    headers = {
        "Authorization": "Bearer %s" % token,
        "Accept": "application/json",
    }
    if body is not None:
        headers["Content-Type"] = "application/json"
    try:
        response = http_client.request(
            method,
            base + path,
            headers=headers,
            json=body,
            timeout=DRIVER_TIMEOUT,
        )
    except httpx.TimeoutException:
        raise HostingError(
            "FlightPlan hosting API timed out after %gs." % DRIVER_TIMEOUT, 504
        )
    except httpx.HTTPError as exc:
        raise HostingError(
            "Could not reach FlightPlan hosting API (%s)." % type(exc).__name__, 502
        )
    except Exception as exc:
        raise HostingError(
            "Could not reach FlightPlan hosting API (%s)." % type(exc).__name__, 502
        )
    if not 200 <= response.status_code < 300:
        raise HostingError(
            "FlightPlan hosting API returned HTTP %s." % response.status_code, 502
        )
    if response.status_code == 204:
        return None
    try:
        return response.json()
    except Exception:
        raise HostingError(
            "FlightPlan hosting API returned an invalid JSON response.", 502
        )


def _normalize_upstream_items(payload: Any, driver: str, integration: str) -> Dict[str, Any]:
    if isinstance(payload, dict):
        raw_items = payload.get("items")
        if raw_items is None and isinstance(payload.get("instances"), list):
            raw_items = payload["instances"]
        if raw_items is None and isinstance(payload.get("products"), list):
            raw_items = payload["products"]
        if isinstance(raw_items, list):
            items = [dict(item) for item in raw_items if isinstance(item, dict)]
            for item in items:
                item.setdefault("driver", driver)
                item.setdefault("integration", integration)
            return {
                "items": items,
                "total": payload.get("total", len(items)),
                "driver": driver,
                "integration": integration,
            }
    if isinstance(payload, list):
        items = [dict(item) for item in payload if isinstance(item, dict)]
        for item in items:
            item.setdefault("driver", driver)
            item.setdefault("integration", integration)
        return {
            "items": items,
            "total": len(items),
            "driver": driver,
            "integration": integration,
        }
    raise HostingError("FlightPlan hosting API returned an unexpected response.", 502)


def list_products(requested: Optional[str] = None) -> Dict[str, Any]:
    selected, driver, cfg, secrets = _hosting_selection(requested)
    if driver == "flightplan":
        payload = _fp_request("GET", cfg, secrets, "/api/hosting/products")
        return _normalize_upstream_items(payload, "flightplan", selected)
    available, message = docker_driver.docker_status()
    items = []
    for product in LOCAL_PRODUCTS:
        item = dict(product)
        item["driver"] = "local_docker"
        item["integration"] = selected
        items.append(item)
    return {
        "items": items,
        "total": len(items),
        "driver": "local_docker",
        "integration": selected,
        "available": available,
        "message": message,
    }


def _local_instance(entry: Dict[str, Any], selected: str) -> Dict[str, Any]:
    labels = entry.get("Labels") or ""
    product_id = None
    if isinstance(labels, str) and "fmc.product=" in labels:
        tail = labels.split("fmc.product=", 1)[1]
        product_id = tail.split(",", 1)[0] or None
    name = entry.get("Names") or ""
    if isinstance(name, str):
        name = name.split(",", 1)[0]
    state = entry.get("State") or entry.get("Status") or "unknown"
    return {
        "id": entry.get("ID") or entry.get("Id") or "",
        "name": name or None,
        "image": entry.get("Image") or "",
        "status": state,
        "state": state,
        "status_text": entry.get("Status") or "",
        "product_id": product_id,
        "driver": "local_docker",
        "integration": selected,
        "created_at": entry.get("CreatedAt") or None,
    }


def list_instances(requested: Optional[str] = None) -> Dict[str, Any]:
    selected, driver, cfg, secrets = _hosting_selection(requested)
    if driver == "flightplan":
        payload = _fp_request("GET", cfg, secrets, "/api/hosting/instances")
        return _normalize_upstream_items(payload, "flightplan", selected)
    docker_driver.require_docker()
    completed = docker_driver.run_docker(
        ["ps", "-a", "--no-trunc", "--format", "{{json .}}"], timeout=6.0
    )
    if completed.returncode != 0:
        raise HostingError("Docker could not list hosting instances.", 502)
    items: List[Dict[str, Any]] = []
    for line in (completed.stdout or "").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if isinstance(entry, dict):
            items.append(_local_instance(entry, selected))
    return {
        "items": items,
        "total": len(items),
        "driver": "local_docker",
        "integration": selected,
    }


def _validate_env(env: Any) -> Dict[str, str]:
    if env is None:
        return {}
    if not isinstance(env, dict):
        raise ConfigValidationError("'env' must be an object of string values.")
    clean: Dict[str, str] = {}
    for key, value in env.items():
        if not isinstance(key, str) or not _ENV_KEY_RE.fullmatch(key):
            raise ConfigValidationError("'env' contains an invalid variable name.")
        if not isinstance(value, str) or len(value) > 4096 or "\n" in value:
            raise ConfigValidationError("'env' values must be single-line strings.")
        clean[key] = value
    return clean


def _validate_command(command: Any) -> List[str]:
    if command is None:
        return []
    if not isinstance(command, list) or not all(isinstance(part, str) for part in command):
        raise ConfigValidationError("'command' must be a list of strings.")
    if len(command) > 32:
        raise ConfigValidationError("'command' has too many arguments.")
    for part in command:
        if len(part) > 1024 or "\n" in part:
            raise ConfigValidationError("'command' contains an invalid argument.")
    return list(command)


def create_instance(payload: Any, requested: Optional[str] = None) -> Dict[str, Any]:
    if not isinstance(payload, dict):
        raise ConfigValidationError("Request body must be a JSON object.")
    selected, driver, cfg, secrets = _hosting_selection(requested)

    product_id = payload.get("product_id")
    if product_id is not None and not isinstance(product_id, str):
        raise ConfigValidationError("'product_id' must be a string.")
    name = payload.get("name")
    if name is not None and (
        not isinstance(name, str) or not _NAME_RE.fullmatch(name)
    ):
        raise ConfigValidationError(
            "'name' must match [A-Za-z0-9][A-Za-z0-9_.-]{0,62}."
        )
    image = payload.get("image")
    if image is not None and (
        not isinstance(image, str) or not _IMAGE_RE.fullmatch(image)
    ):
        raise ConfigValidationError("'image' is not a valid image reference.")
    env = _validate_env(payload.get("env"))
    command = _validate_command(payload.get("command"))

    if driver == "flightplan":
        body: Dict[str, Any] = {}
        if product_id:
            body["product_id"] = product_id
        if name:
            body["name"] = name
        if image:
            body["image"] = image
        if env:
            body["env"] = env
        if command:
            body["command"] = command
        result = _fp_request("POST", cfg, secrets, "/api/hosting/instances", body=body)
        if not isinstance(result, dict):
            raise HostingError(
                "FlightPlan hosting API returned an unexpected response.", 502
            )
        instance = dict(result)
        instance.setdefault("driver", "flightplan")
        instance.setdefault("integration", selected)
        return instance

    resolved_image = image or cfg.get("default_image") or _product_image(product_id)
    if not resolved_image:
        raise ConfigValidationError(
            "An 'image' or a 'product_id' with a default image is required."
        )
    if isinstance(resolved_image, str):
        resolved_image = resolved_image.strip()
    if not isinstance(resolved_image, str) or not _IMAGE_RE.fullmatch(resolved_image):
        raise ConfigValidationError("The resolved hosting image is not valid.")

    docker_driver.require_docker()
    if selected == "agentic_hosting":
        try:
            max_agents = int(cfg.get("max_agents") or 0)
        except (TypeError, ValueError):
            max_agents = 0
        if max_agents > 0:
            try:
                probe = docker_driver.run_docker(
                    ["ps", "--no-trunc", "--format", "{{json .}}"], timeout=6.0
                )
            except Exception:
                probe = None
            if probe is not None and getattr(probe, "returncode", 1) == 0:
                running = 0
                for line in (getattr(probe, "stdout", "") or "").splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        entry = json.loads(line)
                    except ValueError:
                        continue
                    if not isinstance(entry, dict):
                        continue
                    state = str(entry.get("State") or entry.get("Status") or "").lower()
                    if not state.startswith(("exited", "dead", "removing")):
                        running += 1
                if running >= max_agents:
                    raise HostingError(
                        "Agentic hosting limit reached (%d running instances, max_agents=%d). "
                        "Remove an instance or raise max_agents first." % (running, max_agents),
                        409,
                    )
    args: List[str] = ["run", "-d"]
    label_product = product_id or "custom"
    args += ["--label", "fmc.product=%s" % label_product]
    if name:
        args += ["--name", name]
    for key in sorted(env):
        args += ["-e", "%s=%s" % (key, env[key])]
    args.append(resolved_image)
    args.extend(command)
    completed = docker_driver.run_docker(args, timeout=RUN_TIMEOUT)
    if completed.returncode != 0:
        stderr = (completed.stderr or "").strip().splitlines()
        hint = stderr[-1][:200] if stderr else "no error output"
        raise HostingError(
            "Docker could not start the instance (%s)." % hint, 502
        )
    container_id = ""
    lines = [line.strip() for line in (completed.stdout or "").splitlines() if line.strip()]
    if lines:
        container_id = lines[-1]
    if not container_id:
        raise HostingError("Docker did not return a container id.", 502)
    return {
        "id": container_id,
        "name": name or None,
        "image": resolved_image,
        "status": "starting",
        "state": "starting",
        "product_id": product_id,
        "driver": "local_docker",
        "integration": selected,
        "created_at": store.utc_now(),
    }


def delete_instance(instance_id: str, requested: Optional[str] = None) -> None:
    if not isinstance(instance_id, str) or not _INSTANCE_ID_RE.fullmatch(instance_id):
        raise ConfigValidationError("Invalid instance id.")
    selected, driver, cfg, secrets = _hosting_selection(requested)
    if driver == "flightplan":
        _fp_request(
            "DELETE",
            cfg,
            secrets,
            "/api/hosting/instances/%s" % quote(instance_id, safe=""),
        )
        return
    docker_driver.require_docker()
    completed = docker_driver.run_docker(["rm", "-f", instance_id], timeout=10.0)
    if completed.returncode != 0:
        stderr = completed.stderr or ""
        if "No such container" in stderr or "no such container" in stderr.lower():
            raise NotFoundError("Hosting instance '%s' was not found." % instance_id)
        raise HostingError("Docker could not remove the instance.", 502)
