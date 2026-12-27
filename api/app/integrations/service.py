"""Public views and mutations for integration configuration."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from . import store
from .config import (
    FIELD_SPECS,
    INTEGRATION_TYPES,
    LABELS,
    effective_config,
    ensure_known_type,
    missing_fields,
    required_fields,
    stored_secrets,
    validate_patch,
)


def _public_last_test(last_test: Any) -> Optional[Dict[str, Any]]:
    if not isinstance(last_test, dict):
        return None
    return {
        "ok": bool(last_test.get("ok")),
        "message": last_test.get("message") or "",
        "details": last_test.get("details"),
        "at": last_test.get("at"),
    }


def build_view(integration_type: str, record: Dict[str, Any]) -> Dict[str, Any]:
    ensure_known_type(integration_type)
    cfg = effective_config(integration_type, record)
    secrets = stored_secrets(record)
    required = required_fields(integration_type, cfg)
    missing = missing_fields(integration_type, cfg, secrets)
    configured = not missing
    enabled = bool(cfg.get("enabled"))
    last_test = record.get("last_test") if isinstance(record.get("last_test"), dict) else None
    last_checked_at = record.get("last_checked_at")

    if not enabled:
        status = "disabled"
        message = "Integration is disabled."
    elif not configured:
        status = "unconfigured"
        message = "Missing required field(s): %s." % ", ".join(missing)
    elif last_test and not last_test.get("ok"):
        status = "error"
        message = last_test.get("message") or "Last connection test failed."
    elif last_test:
        status = "ok"
        message = last_test.get("message") or "Connection test passed."
    else:
        status = "ok"
        message = "Configured; not tested yet."

    fields: List[Dict[str, Any]] = []
    for spec in FIELD_SPECS[integration_type]:
        if spec.secret:
            item: Dict[str, Any] = {
                "name": spec.name,
                "label": spec.label,
                "type": "secret",
                "secret": True,
                "configured": bool(secrets.get(spec.name)),
                "required": spec.name in required,
            }
        else:
            item = {
                "name": spec.name,
                "label": spec.label,
                "type": spec.kind,
                "secret": False,
                "value": cfg.get(spec.name),
                "required": spec.name in required,
            }
            if spec.options:
                item["options"] = list(spec.options)
        if spec.help:
            item["help"] = spec.help
        fields.append(item)

    return {
        "type": integration_type,
        "label": LABELS[integration_type],
        "enabled": enabled,
        "configured": configured,
        "status": status,
        "fields": fields,
        "config": {
            spec.name: cfg.get(spec.name)
            for spec in FIELD_SPECS[integration_type]
            if not spec.secret
        },
        "secrets_configured": {
            spec.name: bool(secrets.get(spec.name))
            for spec in FIELD_SPECS[integration_type]
            if spec.secret
        },
        "missing_fields": missing,
        "last_checked_at": last_checked_at,
        "last_test": _public_last_test(last_test),
        "message": message,
    }


def list_views() -> Dict[str, Any]:
    records = store.all_integrations()
    items = [build_view(integration_type, records[integration_type]) for integration_type in INTEGRATION_TYPES]
    return {"items": items, "total": len(items)}


def get_view(integration_type: str) -> Dict[str, Any]:
    ensure_known_type(integration_type)
    return build_view(integration_type, store.get_integration(integration_type))


def patch_integration(integration_type: str, payload: Any) -> Dict[str, Any]:
    ensure_known_type(integration_type)
    config_updates, secret_updates, clear_secrets = validate_patch(integration_type, payload)
    record, _changed = store.update_integration(
        integration_type, config_updates, secret_updates, clear_secrets
    )
    return build_view(integration_type, record)


def record_test_result(
    integration_type: str,
    ok: bool,
    message: str,
    details: Optional[Dict[str, Any]] = None,
    checked_at: Optional[str] = None,
) -> Dict[str, Any]:
    ensure_known_type(integration_type)
    result: Dict[str, Any] = {"ok": bool(ok), "message": message}
    if details is not None:
        result["details"] = details
    record = store.set_test_result(integration_type, result, checked_at)
    return build_view(integration_type, record)
