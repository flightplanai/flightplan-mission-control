"""Agent enrollment: create/reuse an agent, mint a token, store it (0600)."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
import os
import re
import tempfile
from typing import Any, Dict, List, Mapping, Optional

import httpx

from fmc_agent.client import ApiError, MissionControlClient
from fmc_agent.config import ConfigError
from fmc_agent.store import ensure_private_dir, write_private_json

DEFAULT_RUNTIME_SCOPES = [
    "tasks:read",
    "tasks:write",
    "messages:read",
    "messages:write",
    "approvals:request",
]


@dataclass
class EnrollResult:
    agent_id: str
    agent_name: str
    created_agent: bool
    token_last_four: str
    token_id: Optional[str]
    agent_config_path: str
    agent: Dict[str, Any] = field(default_factory=dict)


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _extract_agents(data: Any) -> List[Dict[str, Any]]:
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    if isinstance(data, dict) and isinstance(data.get("items"), list):
        return [item for item in data["items"] if isinstance(item, dict)]
    return []


def _find_agent_by_name(client: MissionControlClient, name: str) -> Optional[Dict[str, Any]]:
    for agent in _extract_agents(client.list_agents()):
        if str(agent.get("name") or "") == name:
            return agent
    return None


def enroll_agent(
    client: MissionControlClient,
    *,
    name: Optional[str] = None,
    role: Optional[str] = None,
    description: Optional[str] = None,
    project_ids: Optional[List[str]] = None,
    agent_id: Optional[str] = None,
    scopes: Optional[List[str]] = None,
    token_label: str = "fmc-cli",
    handler: str = "echo",
    model: Optional[Mapping[str, Any]] = None,
    output_path: Optional[str] = None,
) -> EnrollResult:
    """Create (or reuse) an agent and write its runtime config with the new token.

    Omitted scopes receive the safe runtime defaults ``DEFAULT_RUNTIME_SCOPES``;
    explicit scopes are preserved. Manager/coordinator role checks still apply.
    The admin/user token on ``client`` is used for the API calls; the returned
    agent token (``fmc_...``) is written to ``output_path`` with mode 0600 and
    is never printed or logged by this function.
    """
    created_agent = False
    agent: Dict[str, Any] = {}

    if agent_id:
        agent = client.get_agent(agent_id)
        if not isinstance(agent, dict) or not agent.get("id"):
            raise ApiError("GET /api/mc/agents/%s returned an unexpected response" % agent_id)
        if not name:
            name = str(agent.get("name") or "") or None
    else:
        if not name:
            raise ConfigError("--name is required to enroll a new agent")
        payload: Dict[str, Any] = {"name": name}
        if role:
            payload["role"] = role
        if description:
            payload["description"] = description
        if project_ids:
            payload["project_ids"] = list(project_ids)
        try:
            created = client.create_agent(payload)
            if not isinstance(created, dict) or not created.get("id"):
                raise ApiError("POST /api/mc/agents did not return an agent id")
            agent = created
            created_agent = True
        except ApiError as exc:
            if exc.status != 409:
                raise
            # An agent with this name already exists: reuse it and issue a new token.
            existing = _find_agent_by_name(client, name)
            if not existing or not existing.get("id"):
                raise
            agent = existing
        agent_id = str(agent["id"])
        name = str(agent.get("name") or name)

    resolved_id = str(agent_id or agent.get("id") or "")
    if not resolved_id:
        raise ApiError("could not determine the enrolled agent id")
    if not name:
        name = str(agent.get("name") or "") or None

    token_payload: Dict[str, Any] = {
        "label": token_label,
        "scopes": list(scopes) if scopes is not None else list(DEFAULT_RUNTIME_SCOPES),
    }
    token_data = client.create_agent_token(resolved_id, token_payload)
    token = token_data.get("token") if isinstance(token_data, dict) else None
    if not token:
        raise ApiError("POST /api/mc/agents/%s/tokens did not return a token" % resolved_id)
    token = str(token)
    last_four = str(token_data.get("token_last_four") or token[-4:])

    record: Dict[str, Any] = {
        "api_url": client.api_url,
        "agent_id": resolved_id,
        "agent_name": name or "agent",
        "token": token,
        "token_last_four": last_four,
        "enrolled_at": _iso_now(),
        "handler": {"type": handler or "echo"},
    }
    resolved_role = role or agent.get("role")
    if resolved_role:
        record["role"] = resolved_role
    if isinstance(model, Mapping):
        clean_model = {
            str(key): str(value)
            for key, value in model.items()
            if value is not None and str(value) != ""
        }
        if clean_model:
            record["model"] = clean_model

    if not output_path:
        raise ConfigError("an output path for the agent config is required")
    saved = write_private_json(Path(output_path).expanduser(), record)
    return EnrollResult(
        agent_id=resolved_id,
        agent_name=name or "agent",
        created_agent=created_agent,
        token_last_four=last_four,
        token_id=str(token_data.get("id")) if token_data.get("id") else None,
        agent_config_path=str(saved),
        agent=agent,
    )


_SECRET_PATTERN = re.compile(r"(?:fmc_|fpair_)[A-Za-z0-9_-]+")


def _redact_pairing_text(text: Any, code: str = "") -> str:
    value = str(text or "")
    if code:
        value = value.replace(code, "[redacted]")
    return _SECRET_PATTERN.sub("[redacted]", value)[:500]


@dataclass
class PairResult:
    agent_id: str
    agent_name: str
    token_last_four: str
    agent_config_path: str


def _preflight_output_target(target: Path) -> None:
    """Verify local destination is writable before consuming the one-time code."""
    if target.exists() and target.is_dir():
        raise ConfigError("output path is a directory: %s" % target)
    ensure_private_dir(target.parent)
    fd = None
    tmp_name = None
    try:
        fd, tmp_name = tempfile.mkstemp(prefix=".pair-preflight-", dir=str(target.parent))
        os.close(fd)
        fd = None
        os.unlink(tmp_name)
        tmp_name = None
    except OSError as exc:
        raise ConfigError("output directory is not writable: %s (%s)" % (target.parent, type(exc).__name__)) from None
    finally:
        if fd is not None:
            try:
                os.close(fd)
            except OSError:
                pass
        if tmp_name:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass


def pair_agent(
    code: str,
    api_url: str,
    name: Optional[str] = None,
    output_path: Optional[str] = None,
    timeout: float = 15.0,
) -> PairResult:
    """Claim a one-time enrollment code publicly and save the agent token (0600).

    No user/admin bearer token is sent. The raw pairing code and token are never
    logged or returned in exception messages.
    """
    clean_code = str(code or "").strip()
    if len(clean_code) < 8 or len(clean_code) > 200:
        raise ConfigError("enrollment code must be 8..200 characters")
    base_url = str(api_url or "").strip().rstrip("/")
    if not base_url.startswith(("http://", "https://")):
        raise ConfigError("api_url must start with http:// or https:// (got %r)" % api_url)
    target = Path(output_path or "").expanduser() if output_path else None
    if target is None:
        from fmc_agent.config import default_agent_config_path

        target = default_agent_config_path()

    _preflight_output_target(target)

    request_body: Dict[str, Any] = {"code": clean_code}
    if name and name.strip():
        request_body["name"] = name.strip()[:200]

    try:
        with httpx.Client(
            base_url=base_url,
            timeout=httpx.Timeout(float(timeout)),
            follow_redirects=False,
        ) as http_client:
            response = http_client.post("/api/mc/enrollment-codes/claim", json=request_body)
    except httpx.TimeoutException:
        raise ApiError(
            "pairing request timed out after %gs" % float(timeout),
            method="POST",
            path="/api/mc/enrollment-codes/claim",
        ) from None
    except httpx.HTTPError as exc:
        raise ApiError("cannot reach pairing API at %s (%s)" % (base_url, type(exc).__name__)) from None

    if response.status_code >= 400:
        detail: Any = (response.reason_phrase or "request failed").strip()
        try:
            parsed = response.json()
            if isinstance(parsed, dict) and isinstance(parsed.get("detail"), str):
                detail = parsed["detail"]
        except ValueError:
            if response.text:
                detail = response.text[:300]
        clean_detail = _redact_pairing_text(detail, clean_code)
        raise ApiError(
            "pairing failed with HTTP %d: %s" % (response.status_code, clean_detail),
            status=response.status_code,
            detail=clean_detail,
            method="POST",
            path="/api/mc/enrollment-codes/claim",
        )

    try:
        data = response.json()
    except ValueError:
        raise ApiError("pairing response was not valid JSON", status=response.status_code) from None
    token = data.get("token") if isinstance(data, dict) else None
    agent_id = data.get("agent_id") if isinstance(data, dict) else None
    if not isinstance(token, str) or not token or not isinstance(agent_id, str) or not agent_id:
        raise ApiError("pairing response did not include a token and agent_id", status=response.status_code)

    agent_name = (name or "").strip() or str(data.get("agent_name") or "Paired agent")
    saved = write_private_json(
        target,
        {
            "api_url": base_url,
            "token": token,
            "agent_id": agent_id,
            "agent_name": agent_name,
        },
    )
    return PairResult(
        agent_id=agent_id,
        agent_name=agent_name,
        token_last_four=token[-4:],
        agent_config_path=str(saved),
    )
