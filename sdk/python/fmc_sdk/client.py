"""Minimal stdlib HTTP client and core Mission Control adapter."""

from __future__ import annotations

import json
import os
import stat
import urllib.error
import urllib.request
from typing import Any

HEARTBEAT_URL = "/api/mc/agents/{agent_id}/heartbeat"
CLAIM_NEXT_URL = "/api/mc/tasks/claim-next"
TASKS_URL = "/api/mc/tasks"
MCP_URL = "/api/mc/mcp"
USAGE_EVENTS_URL = "/api/mc/usage/events"


class FMCApiError(Exception):
    """Raised when Mission Control returns a non-2xx response."""

    def __init__(self, status_code: int, detail: str) -> None:
        self.status_code = status_code
        self.detail = detail
        super().__init__(f"Mission Control API error {status_code}: {detail}")


class FMCClient:
    """Small JSON HTTP client using only Python's standard library."""

    def __init__(self, server_url: str, token: str | None = None, timeout: float = 15) -> None:
        self.server_url = server_url.rstrip("/")
        self.token = token
        self.timeout = timeout

    def request(self, method: str, path: str, json_body: Any = None) -> Any:
        url = path if path.startswith(("http://", "https://")) else f"{self.server_url}/{path.lstrip('/')}"
        return self._transport(
            method.upper(),
            url,
            payload=json_body,
            token=self.token,
            timeout=self.timeout,
        )

    def _transport(
        self,
        method: str,
        url: str,
        payload: dict | None = None,
        token: str | None = None,
        timeout: float = 15,
    ) -> Any:
        """Execute one HTTP request with ``urllib.request``. Never logs tokens."""
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        headers = {"Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if token:
            headers["Authorization"] = f"Bearer {token}"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - caller-provided server URL
                raw = resp.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            detail: str = str(exc.reason or "Request failed")
            try:
                raw_err = exc.read().decode("utf-8")
                if raw_err:
                    parsed = json.loads(raw_err)
                    if isinstance(parsed, dict) and "detail" in parsed:
                        value = parsed["detail"]
                        detail = value if isinstance(value, str) else json.dumps(value)
                    else:
                        detail = raw_err[:500]
            except Exception:
                pass
            raise FMCApiError(int(exc.code), detail) from None
        except urllib.error.URLError as exc:
            raise FMCApiError(0, f"Unable to reach Mission Control: {exc.reason}") from None

        if not raw or not raw.strip():
            return {}
        try:
            return json.loads(raw)
        except ValueError:
            raise FMCApiError(0, "Mission Control returned a non-JSON response") from None


def _write_private_config(config_path: str, data: dict[str, Any]) -> None:
    full_path = os.path.abspath(config_path)
    parent = os.path.dirname(full_path)
    missing: list[str] = []
    cursor = parent
    while cursor and not os.path.exists(cursor):
        missing.append(cursor)
        next_cursor = os.path.dirname(cursor)
        if next_cursor == cursor:
            break
        cursor = next_cursor
    os.makedirs(parent, mode=0o700, exist_ok=True)
    for created_dir in missing:
        os.chmod(created_dir, 0o700)
    fd = os.open(full_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2)
        handle.write("\n")
    os.chmod(full_path, 0o600)


class FMCAdapter:
    """Agent-side helper for heartbeat, claiming tasks and reporting results."""

    def __init__(
        self,
        client: FMCClient,
        agent_id: str,
        name: str = "",
        project_ids: list[str] | None = None,
        framework: str = "custom",
        urls: dict | None = None,
    ) -> None:
        self.client = client
        self.agent_id = agent_id
        self.name = name
        self.project_ids = list(project_ids or [])
        self.framework = framework
        defaults = {
            "heartbeat": HEARTBEAT_URL,
            "claim_next": CLAIM_NEXT_URL,
            "tasks": TASKS_URL,
            "mcp": MCP_URL,
        }
        self.urls = {**defaults, **(urls or {})}

    @classmethod
    def from_pairing_code(
        cls,
        server_url: str,
        code: str,
        framework: str = "custom",
        name: str | None = None,
        config_path: str | None = None,
    ) -> "FMCAdapter":
        """Exchange a one-time ``fpair_...`` code for a runtime token."""
        client = FMCClient(server_url)
        body: dict[str, Any] = {"code": code, "framework": framework}
        if name is not None:
            body["name"] = name
        response = client.request("POST", "/api/mc/connect", json_body=body)
        client.token = response["token"]
        adapter = cls(
            client,
            agent_id=response["agent_id"],
            name=response.get("name") or (name or ""),
            project_ids=response.get("project_ids"),
            framework=response.get("framework") or framework,
            urls=response.get("urls"),
        )
        if config_path:
            adapter.save_config(config_path)
        return adapter

    def save_config(self, config_path: str) -> None:
        """Persist runtime config with ``0600`` permissions (never prints token)."""
        _write_private_config(
            config_path,
            {
                "server_url": self.client.server_url,
                "token": self.client.token,
                "agent_id": self.agent_id,
                "name": self.name,
                "framework": self.framework,
                "urls": self.urls,
            },
        )

    @classmethod
    def load(cls, config_path: str) -> "FMCAdapter":
        """Load saved config. Auto-chmods group/world-readable files to ``0600``."""
        if stat.S_IMODE(os.stat(config_path).st_mode) & 0o077:
            os.chmod(config_path, 0o600)
        with open(config_path, "r", encoding="utf-8") as handle:
            data = json.load(handle)
        client = FMCClient(data["server_url"], token=data.get("token"))
        return cls(
            client,
            agent_id=data["agent_id"],
            name=data.get("name", ""),
            project_ids=data.get("project_ids"),
            framework=data.get("framework", "custom"),
            urls=data.get("urls"),
        )

    def _heartbeat_path(self) -> str:
        return self.urls.get("heartbeat") or HEARTBEAT_URL.format(agent_id=self.agent_id)

    def heartbeat(self, metadata: dict | None = None) -> dict:
        """POST to the real heartbeat route.

        Core ``POST /api/mc/agents/{agent_id}/heartbeat`` accepts no body; the
        optional ``metadata`` argument is accepted for caller compatibility and
        is not transmitted or stored.
        """
        del metadata
        path = self._heartbeat_path()
        if "{agent_id}" in path:
            path = path.replace("{agent_id}", self.agent_id)
        return self.client.request("POST", path)

    def claim_next_task(self, project_id: str | None = None) -> dict | None:
        """Claim the next queued task, returning ``None`` on an empty queue (404)."""
        body = {"project_id": project_id} if project_id is not None else {}
        try:
            return self.client.request("POST", self.urls.get("claim_next") or CLAIM_NEXT_URL, json_body=body)
        except FMCApiError as exc:
            if exc.status_code == 404:
                return None
            raise

    def report_result(self, task_id: str, result: str, status: str = "done") -> dict:
        """PATCH task ``status`` and ``result`` (``done`` or ``failed``)."""
        tasks_base = (self.urls.get("tasks") or TASKS_URL).rstrip("/")
        return self.client.request(
            "PATCH",
            f"{tasks_base}/{task_id}",
            json_body={"status": status, "result": result},
        )

    def report_progress(self, task_id: str, message: str) -> dict:
        """Post a progress comment on ``/api/mc/tasks/{task_id}/messages``."""
        tasks_base = (self.urls.get("tasks") or TASKS_URL).rstrip("/")
        return self.client.request(
            "POST",
            f"{tasks_base}/{task_id}/messages",
            json_body={"body": message},
        )

    def create_task(
        self,
        title: str,
        description: str = "",
        project_id: str | None = None,
        priority: str = "normal",
    ) -> dict:
        """Create a task via ``POST /api/mc/tasks``.

        Core ``POST /api/mc/tasks`` requires a human user token; for agent-only
        runtimes prefer claiming pre-queued tasks with ``claim_next_task()``.
        """
        body: dict[str, Any] = {"title": title, "description": description, "priority": priority}
        resolved_project = project_id or (self.project_ids[0] if self.project_ids else None)
        if resolved_project is not None:
            body["project_id"] = resolved_project
        return self.client.request("POST", self.urls.get("tasks") or TASKS_URL, json_body=body)

    def report_usage(
        self,
        tokens_in: int = 0,
        tokens_out: int = 0,
        cost_usd: float = 0.0,
        project_id: str | None = None,
        model_provider: str | None = None,
        model_id: str | None = None,
    ) -> dict:
        """Report token usage to ``POST /api/mc/usage/events`` (requires ``tasks:write``)."""
        body: dict[str, Any] = {
            "tokens_in": tokens_in,
            "tokens_out": tokens_out,
            "cost_usd": cost_usd,
        }
        resolved_project = project_id or (self.project_ids[0] if self.project_ids else None)
        if resolved_project is not None:
            body["project_id"] = resolved_project
        if model_provider is not None:
            body["model_provider"] = model_provider
        if model_id is not None:
            body["model_id"] = model_id
        return self.client.request("POST", USAGE_EVENTS_URL, json_body=body)
