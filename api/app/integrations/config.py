"""Schema, defaults and validation for the optional integration types.

Secret fields are write-only from the API's perspective: they are stored in a
separate ``secrets`` map and only their presence is ever exposed.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

from .errors import ConfigValidationError, UnknownIntegrationType

INTEGRATION_TYPES: Tuple[str, ...] = (
    "flightplan",
    "local_models",
    "s3",
    "hosting",
    "agentic_hosting",
)

LABELS: Dict[str, str] = {
    "flightplan": "FlightPlan",
    "local_models": "Local models",
    "s3": "Artifact storage (S3)",
    "hosting": "Hosting",
    "agentic_hosting": "Agentic hosting",
}


@dataclass(frozen=True)
class FieldSpec:
    name: str
    label: str
    kind: str  # bool | string | int | url | enum | secret
    default: Any = None
    secret: bool = False
    options: Tuple[str, ...] = ()
    help: str = ""
    max_length: int = 2048
    minimum: Optional[int] = None
    maximum: Optional[int] = None


FIELD_SPECS: Dict[str, List[FieldSpec]] = {
    "flightplan": [
        FieldSpec("enabled", "Enabled", "bool", default=False),
        FieldSpec(
            "base_url",
            "Base URL",
            "url",
            default="https://flightplan.ai",
            help="FlightPlan API base URL.",
        ),
        FieldSpec(
            "api_key",
            "API key",
            "secret",
            secret=True,
            help="Model routing / inference key. Write-only.",
        ),
        FieldSpec(
            "account_token",
            "Account token (optional)",
            "secret",
            secret=True,
            help="Optional FlightPlan account token. Write-only.",
        ),
        FieldSpec("default_model", "Default model", "string", default=""),
        FieldSpec(
            "agent_token",
            "Agent token (optional)",
            "secret",
            secret=True,
            help="Optional FlightPlan agent token. Write-only.",
        ),
    ],
    "local_models": [
        FieldSpec("enabled", "Enabled", "bool", default=False),
        FieldSpec(
            "provider",
            "Provider",
            "enum",
            default="openai_compatible",
            options=("openai_compatible", "ollama"),
        ),
        FieldSpec(
            "base_url",
            "Base URL",
            "url",
            default="",
            help="e.g. http://host.docker.internal:11434/v1",
        ),
        FieldSpec(
            "api_key",
            "API key (optional)",
            "secret",
            secret=True,
            help="Optional bearer token for the local model server. Write-only.",
        ),
        FieldSpec("default_model", "Default model", "string", default=""),
    ],
    "s3": [
        FieldSpec("enabled", "Enabled", "bool", default=False),
        FieldSpec(
            "driver",
            "Driver",
            "enum",
            default="local",
            options=("local", "minio", "s3_compatible", "flightplan"),
        ),
        FieldSpec("endpoint", "Endpoint", "url", default=""),
        FieldSpec("region", "Region", "string", default="us-east-1"),
        FieldSpec("bucket", "Bucket", "string", default=""),
        FieldSpec(
            "access_key",
            "Access key",
            "secret",
            secret=True,
            help="S3 access key. Write-only.",
        ),
        FieldSpec(
            "secret_key",
            "Secret key",
            "secret",
            secret=True,
            help="S3 secret key. Write-only.",
        ),
        FieldSpec("prefix", "Prefix", "string", default=""),
    ],
    "hosting": [
        FieldSpec("enabled", "Enabled", "bool", default=False),
        FieldSpec(
            "driver",
            "Driver",
            "enum",
            default="local_docker",
            options=("local_docker", "flightplan"),
        ),
        FieldSpec("flightplan_base_url", "FlightPlan base URL", "url", default=""),
        FieldSpec(
            "flightplan_token",
            "FlightPlan token",
            "secret",
            secret=True,
            help="Bearer token for the FlightPlan hosting API. Write-only.",
        ),
        FieldSpec("default_image", "Default image", "string", default=""),
    ],
    "agentic_hosting": [
        FieldSpec("enabled", "Enabled", "bool", default=False),
        FieldSpec(
            "driver",
            "Driver",
            "enum",
            default="local_docker",
            options=("local_docker", "flightplan"),
        ),
        FieldSpec("flightplan_base_url", "FlightPlan base URL", "url", default=""),
        FieldSpec(
            "flightplan_token",
            "FlightPlan token",
            "secret",
            secret=True,
            help="Bearer token for the FlightPlan agentic hosting API. Write-only.",
        ),
        FieldSpec(
            "max_agents",
            "Max agents",
            "int",
            default=4,
            minimum=1,
            maximum=100,
        ),
    ],
}


def ensure_known_type(integration_type: str) -> str:
    if integration_type not in FIELD_SPECS:
        raise UnknownIntegrationType(
            "Unknown integration type '%s'. Valid types: %s."
            % (integration_type, ", ".join(INTEGRATION_TYPES))
        )
    return integration_type


def specs_by_name(integration_type: str) -> Dict[str, FieldSpec]:
    ensure_known_type(integration_type)
    return {spec.name: spec for spec in FIELD_SPECS[integration_type]}


def secret_field_names(integration_type: str) -> List[str]:
    return [spec.name for spec in FIELD_SPECS[integration_type] if spec.secret]


def defaults_for(integration_type: str) -> Dict[str, Any]:
    ensure_known_type(integration_type)
    return {
        spec.name: spec.default
        for spec in FIELD_SPECS[integration_type]
        if not spec.secret
    }


def effective_config(integration_type: str, record: Dict[str, Any]) -> Dict[str, Any]:
    """Merge defaults with stored non-secret values. Secrets are never included."""
    cfg = defaults_for(integration_type)
    stored = (record or {}).get("config") or {}
    for spec in FIELD_SPECS[integration_type]:
        if spec.secret:
            continue
        if spec.name in stored:
            cfg[spec.name] = stored[spec.name]
    return cfg


def stored_secrets(record: Dict[str, Any]) -> Dict[str, str]:
    secrets = (record or {}).get("secrets") or {}
    return {
        key: value
        for key, value in secrets.items()
        if isinstance(value, str) and value
    }


def required_fields(integration_type: str, cfg: Dict[str, Any]) -> List[str]:
    if integration_type == "flightplan":
        return ["api_key"]
    if integration_type == "local_models":
        return ["base_url"]
    if integration_type == "s3":
        if (cfg.get("driver") or "local") == "local":
            return []
        return ["endpoint", "bucket", "access_key", "secret_key"]
    if integration_type in ("hosting", "agentic_hosting"):
        if (cfg.get("driver") or "local_docker") == "local_docker":
            return []
        return ["flightplan_base_url", "flightplan_token"]
    return []


def _is_present(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    return bool(value)


def missing_fields(
    integration_type: str, cfg: Dict[str, Any], secrets: Dict[str, str]
) -> List[str]:
    missing = []
    for name in required_fields(integration_type, cfg):
        value = secrets.get(name) if name in secret_field_names(integration_type) else cfg.get(name)
        if not _is_present(value):
            missing.append(name)
    return missing


def is_configured(
    integration_type: str, cfg: Dict[str, Any], secrets: Dict[str, str]
) -> bool:
    return not missing_fields(integration_type, cfg, secrets)


def _is_http_url(value: str) -> bool:
    if not value or any(ch.isspace() for ch in value):
        return False
    try:
        parsed = urlparse(value)
    except ValueError:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    if not parsed.hostname:
        return False
    # Never allow credentials embedded in a URL: URLs are returned to clients.
    if parsed.username or parsed.password:
        return False
    return True


def _normalize_clear(integration_type: str, raw: Any) -> List[str]:
    specs = specs_by_name(integration_type)
    secrets = [spec.name for spec in specs.values() if spec.secret]
    if raw is None or raw is False or raw == [] or raw == {}:
        return []
    if raw is True:
        return secrets
    if isinstance(raw, str):
        names = [raw]
    elif isinstance(raw, list):
        if not all(isinstance(item, str) for item in raw):
            raise ConfigValidationError(
                "clear_secret must contain secret field names as strings."
            )
        names = list(raw)
    elif isinstance(raw, dict):
        if not all(isinstance(value, bool) for value in raw.values()):
            raise ConfigValidationError(
                "clear_secret object values must be booleans."
            )
        names = [key for key, value in raw.items() if value]
    else:
        raise ConfigValidationError(
            "clear_secret must be a boolean, a field name, a list of field names or an object."
        )
    if not names:
        return []
    invalid = sorted({name for name in names if name not in specs or not specs[name].secret})
    if invalid:
        raise ConfigValidationError(
            "clear_secret only accepts secret fields of '%s'; invalid: %s."
            % (integration_type, ", ".join(invalid))
        )
    return sorted(set(names))


def validate_patch(
    integration_type: str, payload: Any
) -> Tuple[Dict[str, Any], Dict[str, str], List[str]]:
    """Validate a PATCH body.

    Returns ``(config_updates, secret_updates, clear_secrets)``. Empty or
    omitted secret values are preserved (no update); ``None`` is treated as
    omitted for every field.
    """
    ensure_known_type(integration_type)
    if not isinstance(payload, dict):
        raise ConfigValidationError("Request body must be a JSON object.")
    specs = specs_by_name(integration_type)
    unknown = sorted(
        key for key in payload.keys() if key not in specs and key != "clear_secret"
    )
    if unknown:
        raise ConfigValidationError(
            "Unknown field(s) for '%s': %s." % (integration_type, ", ".join(unknown))
        )

    clear = _normalize_clear(integration_type, payload.get("clear_secret"))
    config_updates: Dict[str, Any] = {}
    secret_updates: Dict[str, str] = {}

    for name, value in payload.items():
        if name == "clear_secret":
            continue
        spec = specs[name]
        if spec.kind == "secret":
            if value is None or value == "":
                # Preserve any existing secret.
                continue
            if not isinstance(value, str):
                raise ConfigValidationError("'%s' must be a string." % name)
            if len(value) > 8192:
                raise ConfigValidationError("'%s' is too long." % name)
            if "\n" in value or "\r" in value:
                raise ConfigValidationError("'%s' must not contain newlines." % name)
            secret_updates[name] = value
            continue

        if spec.kind == "bool":
            if not isinstance(value, bool):
                raise ConfigValidationError("'%s' must be a boolean." % name)
            config_updates[name] = value
            continue

        if spec.kind == "int":
            if isinstance(value, bool):
                raise ConfigValidationError("'%s' must be an integer." % name)
            if isinstance(value, int):
                parsed_int = value
            elif isinstance(value, str) and value.strip().lstrip("-").isdigit():
                parsed_int = int(value.strip())
            else:
                raise ConfigValidationError("'%s' must be an integer." % name)
            if spec.minimum is not None and parsed_int < spec.minimum:
                raise ConfigValidationError(
                    "'%s' must be >= %d." % (name, spec.minimum)
                )
            if spec.maximum is not None and parsed_int > spec.maximum:
                raise ConfigValidationError(
                    "'%s' must be <= %d." % (name, spec.maximum)
                )
            config_updates[name] = parsed_int
            continue

        if spec.kind == "enum":
            if not isinstance(value, str) or value not in spec.options:
                raise ConfigValidationError(
                    "'%s' must be one of: %s." % (name, ", ".join(spec.options))
                )
            config_updates[name] = value
            continue

        # string / url
        if value is None:
            value = ""
        if not isinstance(value, str):
            raise ConfigValidationError("'%s' must be a string." % name)
        text = value.strip()
        if len(text) > spec.max_length:
            raise ConfigValidationError("'%s' is too long." % name)
        if spec.kind == "url":
            if text and not _is_http_url(text):
                raise ConfigValidationError(
                    "'%s' must be an http(s) URL without embedded credentials." % name
                )
        if "\n" in text or "\r" in text:
            raise ConfigValidationError("'%s' must not contain newlines." % name)
        config_updates[name] = text

    conflicts = sorted(set(clear) & set(secret_updates.keys()))
    if conflicts:
        raise ConfigValidationError(
            "Cannot set and clear the same secret field(s) in one request: %s."
            % ", ".join(conflicts)
        )
    return config_updates, secret_updates, clear
