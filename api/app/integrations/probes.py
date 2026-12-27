"""Connection probes for each integration type.

Every probe is bounded by a short httpx timeout, never raises to the caller
and never includes secret values in its message or details.
"""

from __future__ import annotations

from typing import Any, Dict, Optional

import httpx

from . import docker_driver, http_client, storage
from .config import (
    effective_config,
    ensure_known_type,
    missing_fields,
    stored_secrets,
)
from . import store

PROBE_TIMEOUT = 5.0


def probe_flightplan(
    base_url: str,
    token: str,
    timeout: float = PROBE_TIMEOUT,
    default_base: Optional[str] = None,
) -> Dict[str, Any]:
    base = (base_url or default_base or "").strip().rstrip("/")
    if not base:
        return {"ok": False, "message": "FlightPlan base URL is not configured."}
    headers = {
        "Authorization": "Bearer %s" % token,
        "Accept": "application/json",
    }
    last_status: Optional[int] = None
    for endpoint in ("/api/health", "/v1/models"):
        try:
            response = http_client.request(
                "GET", base + endpoint, headers=headers, timeout=timeout
            )
        except httpx.TimeoutException:
            return {
                "ok": False,
                "message": "FlightPlan API timed out after %gs." % timeout,
                "details": {"endpoint": endpoint},
            }
        except httpx.HTTPError as exc:
            return {
                "ok": False,
                "message": "Could not reach FlightPlan API (%s)." % type(exc).__name__,
                "details": {"endpoint": endpoint},
            }
        except Exception as exc:  # defensive: offline environments vary
            return {
                "ok": False,
                "message": "Could not reach FlightPlan API (%s)." % type(exc).__name__,
                "details": {"endpoint": endpoint},
            }
        if 200 <= response.status_code < 300:
            return {
                "ok": True,
                "message": "FlightPlan API is reachable.",
                "details": {
                    "status_code": response.status_code,
                    "endpoint": endpoint,
                },
            }
        last_status = response.status_code
        if response.status_code != 404:
            break
    return {
        "ok": False,
        "message": "FlightPlan API returned HTTP %s." % last_status,
        "details": {"status_code": last_status},
    }


def probe_local_models(cfg: Dict[str, Any], secrets: Dict[str, str]) -> Dict[str, Any]:
    base_url = (cfg.get("base_url") or "").strip()
    provider = cfg.get("provider") or "openai_compatible"
    if not base_url:
        return {
            "ok": False,
            "message": "Local model base URL is not configured.",
            "details": {"provider": provider},
        }
    stripped = base_url.rstrip("/")
    url = stripped if stripped.lower().endswith("/models") else stripped + "/models"
    headers = {"Accept": "application/json"}
    api_key = secrets.get("api_key")
    if api_key:
        headers["Authorization"] = "Bearer %s" % api_key
    try:
        response = http_client.request(
            "GET", url, headers=headers, timeout=PROBE_TIMEOUT
        )
    except httpx.TimeoutException:
        return {
            "ok": False,
            "message": "Local model endpoint timed out after %gs." % PROBE_TIMEOUT,
            "details": {"provider": provider},
        }
    except httpx.HTTPError as exc:
        return {
            "ok": False,
            "message": "Could not reach local model endpoint (%s)." % type(exc).__name__,
            "details": {"provider": provider},
        }
    except Exception as exc:
        return {
            "ok": False,
            "message": "Could not reach local model endpoint (%s)." % type(exc).__name__,
            "details": {"provider": provider},
        }
    if 200 <= response.status_code < 300:
        details: Dict[str, Any] = {
            "status_code": response.status_code,
            "provider": provider,
        }
        try:
            payload = response.json()
            if isinstance(payload, dict) and isinstance(payload.get("data"), list):
                details["model_count"] = len(payload["data"])
            elif isinstance(payload, list):
                details["model_count"] = len(payload)
        except Exception:
            pass
        return {
            "ok": True,
            "message": "Local model endpoint is reachable.",
            "details": details,
        }
    return {
        "ok": False,
        "message": "Local model endpoint returned HTTP %s." % response.status_code,
        "details": {"status_code": response.status_code, "provider": provider},
    }


def probe_s3(cfg: Dict[str, Any], secrets: Dict[str, str]) -> Dict[str, Any]:
    ok, message, details = storage.test_storage(cfg, secrets)
    return {"ok": ok, "message": message, "details": details}


def probe_hosting(
    integration_type: str, cfg: Dict[str, Any], secrets: Dict[str, str]
) -> Dict[str, Any]:
    driver = cfg.get("driver") or "local_docker"
    if driver == "local_docker":
        available, message = docker_driver.docker_status()
        if available:
            return {
                "ok": True,
                "message": "Docker is available.",
                "details": {"driver": "local_docker"},
            }
        return {
            "ok": False,
            "message": message,
            "details": {"driver": "local_docker"},
        }
    if driver == "flightplan":
        base_url = (cfg.get("flightplan_base_url") or "").strip()
        token = secrets.get("flightplan_token") or ""
        if not base_url:
            return {"ok": False, "message": "FlightPlan base URL is not configured."}
        if not token:
            return {"ok": False, "message": "FlightPlan token is not configured."}
        result = probe_flightplan(base_url, token)
        details = dict(result.get("details") or {})
        details["driver"] = "flightplan"
        out: Dict[str, Any] = {
            "ok": bool(result.get("ok")),
            "message": result.get("message") or "",
            "details": details,
        }
        return out
    return {"ok": False, "message": "Unsupported hosting driver."}


def run_test(integration_type: str) -> Dict[str, Any]:
    """Execute a bounded connection test and persist the outcome."""
    ensure_known_type(integration_type)
    record = store.get_integration(integration_type)
    cfg = effective_config(integration_type, record)
    secrets = stored_secrets(record)
    missing = missing_fields(integration_type, cfg, secrets)

    if integration_type == "flightplan":
        if missing:
            outcome = {
                "ok": False,
                "message": "Missing required field(s): %s." % ", ".join(missing),
            }
        else:
            outcome = probe_flightplan(
                cfg.get("base_url") or "",
                secrets.get("api_key") or "",
                default_base="https://flightplan.ai",
            )
    elif integration_type == "local_models":
        if missing:
            outcome = {
                "ok": False,
                "message": "Missing required field(s): %s." % ", ".join(missing),
            }
        else:
            outcome = probe_local_models(cfg, secrets)
    elif integration_type == "s3":
        if missing:
            outcome = {
                "ok": False,
                "message": "Missing required field(s): %s." % ", ".join(missing),
            }
        else:
            outcome = probe_s3(cfg, secrets)
    elif integration_type in ("hosting", "agentic_hosting"):
        if missing:
            outcome = {
                "ok": False,
                "message": "Missing required field(s): %s." % ", ".join(missing),
            }
        else:
            outcome = probe_hosting(integration_type, cfg, secrets)
    else:  # pragma: no cover - guarded by ensure_known_type earlier
        outcome = {"ok": False, "message": "Unknown integration type."}

    ok = bool(outcome.get("ok"))
    message = str(outcome.get("message") or "")
    details = outcome.get("details")
    if details is not None and not isinstance(details, dict):
        details = {"value": details}
    record = store.set_test_result(
        integration_type, {"ok": ok, "message": message, "details": details}
    )
    checked_at = record.get("last_checked_at")
    result: Dict[str, Any] = {
        "ok": ok,
        "message": message,
        "type": integration_type,
        "checked_at": checked_at,
    }
    if details is not None:
        result["details"] = details
    return result
