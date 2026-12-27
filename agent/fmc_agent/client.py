"""Minimal Mission Control REST client shared by the agent runtime and CLI."""
from __future__ import annotations

import json
import time
from typing import Any, Dict, List, Optional
from urllib.parse import quote

import httpx

from . import __version__
from .config import DEFAULT_API_URL

RETRYABLE_STATUSES = (408, 425, 429, 500, 502, 503, 504)
IDEMPOTENT_METHODS = ("GET", "HEAD", "OPTIONS")
_OMIT = object()


class ApiError(Exception):
    """Non-2xx response or protocol failure from the Mission Control API."""

    def __init__(
        self,
        message: str,
        status: Optional[int] = None,
        detail: Optional[str] = None,
        method: Optional[str] = None,
        path: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.detail = detail if detail is not None else message
        self.method = method
        self.path = path

    @property
    def is_auth(self) -> bool:
        # 401 = invalid/expired token. 403 = insufficient scope when the server says
        # "Missing required scope"; other 403s (invalid/disabled agent token) still stop.
        if self.status == 401:
            return True
        if self.status == 403:
            return "missing required scope" not in str(self.detail or "").lower()
        return False

    @property
    def is_not_found(self) -> bool:
        return self.status in (404, 405)


class ApiConnectionError(ApiError):
    """Transport-level failure (DNS, refused connection, timeout)."""

    def __init__(self, message: str, method: Optional[str] = None, path: Optional[str] = None) -> None:
        super().__init__(message, status=None, detail=message, method=method, path=path)

    @property
    def timed_out(self) -> bool:
        return "timed out" in self.detail.lower()


def _extract_detail(response: httpx.Response) -> str:
    fallback = (response.reason_phrase or ("HTTP %d" % response.status_code)).strip()
    try:
        data = response.json()
    except Exception:
        text = (response.text or "").strip()
        return text[:300] if text else fallback
    if isinstance(data, dict):
        detail = data.get("detail", data.get("message", data.get("error")))
        if isinstance(detail, str):
            return detail[:300]
        if isinstance(detail, list):
            parts: List[str] = []
            for item in detail:
                if isinstance(item, dict):
                    parts.append(str(item.get("msg") or item.get("message") or item))
                else:
                    parts.append(str(item))
            return "; ".join(parts)[:300]
        if detail is not None:
            try:
                return json.dumps(detail)[:300]
            except (TypeError, ValueError):
                return str(detail)[:300]
        return fallback
    if isinstance(data, str):
        return data[:300]
    return str(data)[:300]


def _quote(value: Any) -> str:
    return quote(str(value), safe="")


def _items(data: Any) -> List[Dict[str, Any]]:
    """Normalise list responses that may be either arrays or ``{items,total}``."""
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    if isinstance(data, dict):
        for key in ("items", "tasks", "messages", "agents", "approvals"):
            value = data.get(key)
            if isinstance(value, list):
                return [item for item in value if isinstance(item, dict)]
    return []


class MissionControlClient:
    """Thin synchronous client for the frozen ``/api/mc/*`` contracts."""

    def __init__(
        self,
        api_url: str = DEFAULT_API_URL,
        token: Optional[str] = None,
        timeout: float = 10.0,
        transport: Optional[httpx.BaseTransport] = None,
        retries: Optional[int] = None,
        get_retries: Optional[int] = None,
        retry_backoff: float = 0.5,
        sleep: Any = None,
        user_agent: Optional[str] = None,
    ) -> None:
        api_url = (api_url or DEFAULT_API_URL).strip().rstrip("/")
        if not api_url.startswith(("http://", "https://")):
            raise ValueError("api_url must start with http:// or https:// (got %r)" % api_url)
        self.api_url = api_url
        self.timeout = float(timeout)
        self.retries = retries
        self.get_retries = 2 if get_retries is None else int(get_retries)
        self.retry_backoff = float(retry_backoff)
        self._sleep = sleep or time.sleep
        self._token = token or None
        headers = {
            "Accept": "application/json",
            "User-Agent": user_agent or ("fmc-agent/%s" % __version__),
        }
        if self._token:
            headers["Authorization"] = "Bearer %s" % self._token
        self._client = httpx.Client(
            base_url=api_url,
            timeout=httpx.Timeout(self.timeout),
            headers=headers,
            transport=transport,
            follow_redirects=False,
        )

    # -- lifecycle -------------------------------------------------------
    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> "MissionControlClient":
        return self

    def __exit__(self, *exc_info: Any) -> None:
        self.close()

    # -- transport -------------------------------------------------------
    def _retries_for(self, method: str) -> int:
        if self.retries is not None:
            return max(0, int(self.retries))
        return max(0, int(self.get_retries)) if method in IDEMPOTENT_METHODS else 0

    def request(
        self,
        method: str,
        path: str,
        json_body: Any = _OMIT,
        params: Optional[Dict[str, Any]] = None,
        timeout: Optional[float] = None,
        retries: Optional[int] = None,
    ) -> httpx.Response:
        """Send a request, retrying transient failures with exponential backoff.

        ``json_body`` defaults to :data:`_OMIT` (no body). Pass a value to send
        it as JSON; pass ``None`` to send no body explicitly.
        """
        method = method.upper()
        body = None if (json_body is _OMIT or json_body is None) else json_body
        max_attempts = (self._retries_for(method) if retries is None else max(0, int(retries))) + 1
        attempt = 0
        while True:
            attempt += 1
            eff_timeout = self.timeout if timeout is None else float(timeout)
            try:
                response = self._client.request(
                    method,
                    path,
                    json=body,
                    params=params,
                    timeout=httpx.Timeout(eff_timeout),
                )
            except httpx.TimeoutException:
                error = ApiConnectionError(
                    "request timed out after %gs: %s %s" % (eff_timeout, method, path),
                    method=method,
                    path=path,
                )
                if attempt < max_attempts:
                    self._sleep(self.retry_backoff * (2 ** (attempt - 1)))
                    continue
                raise error
            except httpx.HTTPError as exc:
                error = ApiConnectionError(
                    "cannot reach Mission Control API at %s (%s %s): %s"
                    % (self.api_url, method, path, type(exc).__name__),
                    method=method,
                    path=path,
                )
                if attempt < max_attempts:
                    self._sleep(self.retry_backoff * (2 ** (attempt - 1)))
                    continue
                raise error

            if response.status_code >= 400:
                detail = _extract_detail(response)
                error = ApiError(
                    "%s %s failed with HTTP %d: %s" % (method, path, response.status_code, detail),
                    status=response.status_code,
                    detail=detail,
                    method=method,
                    path=path,
                )
                if response.status_code in RETRYABLE_STATUSES and attempt < max_attempts:
                    self._sleep(self.retry_backoff * (2 ** (attempt - 1)))
                    continue
                raise error
            return response

    def request_json(
        self,
        method: str,
        path: str,
        json_body: Any = _OMIT,
        params: Optional[Dict[str, Any]] = None,
        timeout: Optional[float] = None,
        retries: Optional[int] = None,
    ) -> Any:
        """Send a request and decode the JSON response (``None`` for 204/empty)."""
        response = self.request(
            method, path, json_body=json_body, params=params, timeout=timeout, retries=retries
        )
        if response.status_code == 204 or not response.content:
            return None
        try:
            return response.json()
        except ValueError:
            raise ApiError(
                "%s %s returned invalid JSON" % (method.upper(), path),
                status=response.status_code,
                detail="invalid JSON response",
                method=method.upper(),
                path=path,
            )

    # -- public / auth ---------------------------------------------------
    def health(self) -> Any:
        return self.request_json("GET", "/api/health")

    def auth_status(self) -> Any:
        return self.request_json("GET", "/api/auth/status")

    def login(self, email: str, password: str) -> Dict[str, Any]:
        return self.request_json("POST", "/api/auth/login", json_body={"email": email, "password": password})

    def setup(self, email: str, password: str, name: Optional[str] = None) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"email": email, "password": password}
        if name:
            payload["name"] = name
        return self.request_json("POST", "/api/auth/setup", json_body=payload)

    def me(self) -> Any:
        return self.request_json("GET", "/api/auth/me")

    # -- agents ----------------------------------------------------------
    def list_agents(self, params: Optional[Dict[str, Any]] = None) -> Any:
        return self.request_json("GET", "/api/mc/agents", params=params)

    def create_agent(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self.request_json("POST", "/api/mc/agents", json_body=payload)

    def get_agent(self, agent_id: str) -> Dict[str, Any]:
        return self.request_json("GET", "/api/mc/agents/%s" % _quote(agent_id))

    def update_agent(self, agent_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self.request_json("PATCH", "/api/mc/agents/%s" % _quote(agent_id), json_body=payload)

    def delete_agent(self, agent_id: str) -> None:
        self.request("DELETE", "/api/mc/agents/%s" % _quote(agent_id))

    def heartbeat(self, agent_id: str, payload: Optional[Dict[str, Any]] = None) -> Any:
        return self.request_json(
            "POST",
            "/api/mc/agents/%s/heartbeat" % _quote(agent_id),
            json_body=payload if payload is not None else {"status": "online"},
        )

    def create_agent_token(
        self, agent_id: str, payload: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        return self.request_json(
            "POST",
            "/api/mc/agents/%s/tokens" % _quote(agent_id),
            json_body=payload if payload is not None else {},
        )

    def list_agent_tokens(self, agent_id: str) -> Any:
        return self.request_json("GET", "/api/mc/agents/%s/tokens" % _quote(agent_id))

    # -- tasks -----------------------------------------------------------
    def list_tasks(self, params: Optional[Dict[str, Any]] = None) -> Any:
        return self.request_json("GET", "/api/mc/tasks", params=params)

    def create_task(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self.request_json("POST", "/api/mc/tasks", json_body=payload)

    def get_task(self, task_id: str) -> Dict[str, Any]:
        return self.request_json("GET", "/api/mc/tasks/%s" % _quote(task_id))

    def claim_next_task(self, project_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """Atomically claim the next unassigned queued task from /api/mc/tasks/claim-next.

        Returns None on 404 (no eligible task) or 409 (lost race / ineligible).
        """
        body = {"project_id": project_id} if project_id else {}
        try:
            data = self.request_json("POST", "/api/mc/tasks/claim-next", json_body=body)
        except ApiError as exc:
            if exc.status in (404, 409):
                return None
            raise
        return data if isinstance(data, dict) and data.get("id") else None

    def update_task(self, task_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self.request_json("PATCH", "/api/mc/tasks/%s" % _quote(task_id), json_body=payload)

    def get_task_messages(self, task_id: str) -> Any:
        return self.request_json("GET", "/api/mc/tasks/%s/messages" % _quote(task_id))

    def post_task_message(self, task_id: str, body: str) -> Any:
        return self.request_json(
            "POST", "/api/mc/tasks/%s/messages" % _quote(task_id), json_body={"body": body}
        )

    # -- chat messages ---------------------------------------------------
    def list_messages(self, params: Optional[Dict[str, Any]] = None) -> Any:
        return self.request_json("GET", "/api/mc/messages", params=params)

    def post_message(self, payload: Dict[str, Any]) -> Any:
        return self.request_json("POST", "/api/mc/messages", json_body=payload)

    # -- approvals -------------------------------------------------------
    def list_approvals(self, params: Optional[Dict[str, Any]] = None) -> Any:
        return self.request_json("GET", "/api/mc/approvals", params=params)

    def create_approval(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self.request_json("POST", "/api/mc/approvals", json_body=payload)

    def complete_directive(self, directive_id: str, result: str = "") -> Any:
        return self.request_json(
            "POST",
            "/api/mc/directives/%s/complete" % _quote(directive_id),
            json_body={"result": result},
        )

    def create_directive(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self.request_json("POST", "/api/mc/directives", json_body=payload)

    def list_directives(self, params: Optional[Dict[str, Any]] = None) -> Any:
        return self.request_json("GET", "/api/mc/directives", params=params)

    def ack_directive(self, directive_id: str) -> Any:
        return self.request_json(
            "POST", "/api/mc/directives/%s/ack" % _quote(directive_id), json_body={}
        )

    def post_usage(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self.request_json("POST", "/api/mc/usage/events", json_body=payload)

    def decide_approval(self, approval_id: str, decision: str, note: Optional[str] = None) -> Any:
        body: Dict[str, Any] = {"decision": decision}
        if note:
            body["note"] = note
        return self.request_json(
            "POST", "/api/mc/approvals/%s/decide" % _quote(approval_id), json_body=body
        )

    # -- usage -----------------------------------------------------------
    def post_usage_event(self, payload: Dict[str, Any]) -> Any:
        return self.request_json("POST", "/api/mc/usage/events", json_body=payload)

    # -- MCP / integrations ----------------------------------------------
    def mcp_info(self) -> Any:
        return self.request_json("GET", "/api/mc/mcp/info")

    def mcp(self, payload: Any, timeout: Optional[float] = None) -> Any:
        return self.request_json("POST", "/api/mc/mcp", json_body=payload, timeout=timeout)

    def test_integration(self, integration_type: str, timeout: Optional[float] = None) -> Any:
        return self.request_json(
            "POST", "/api/mc/integrations/%s/test" % _quote(integration_type), timeout=timeout
        )

    # -- tier runtime extensions (W1 / W8 / W9 endpoints) -----------------
    def post_run_event(self, task_id: str, payload: Dict[str, Any]) -> Any:
        return self.request_json(
            "POST",
            "/api/mc/tasks/%s/run-events" % _quote(task_id),
            json_body=payload,
        )

    def list_run_events(self, task_id: str, params: Optional[Dict[str, Any]] = None) -> Any:
        return self.request_json(
            "GET",
            "/api/mc/tasks/%s/run-events" % _quote(task_id),
            params=params,
        )

    def get_memory_context(self, project_id: Optional[str] = None) -> Dict[str, Any]:
        params = {"project_id": project_id} if project_id else None
        data = self.request_json("GET", "/api/mc/memory/context", params=params)
        return data if isinstance(data, dict) else {}

    def get_effective_model_policy(
        self,
        project_id: str,
        role: Optional[str] = None,
        agent_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        params = {
            key: value
            for key, value in (("role", role), ("agent_id", agent_id))
            if value is not None
        }
        data = self.request_json(
            "GET",
            "/api/mc/projects/%s/model-policy/effective" % _quote(project_id),
            params=params or None,
        )
        return data if isinstance(data, dict) else {}

    def post_refusal(self, payload: Dict[str, Any]) -> Any:
        return self.request_json("POST", "/api/mc/refusals", json_body=payload)

    def report_git(self, project_id: str, payload: Dict[str, Any]) -> Any:
        body = dict(payload or {})
        body["project_id"] = project_id
        return self.request_json("POST", "/api/mc/git/report", json_body=body)
