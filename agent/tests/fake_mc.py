"""Stateful in-memory Mission Control fake served through httpx.MockTransport."""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

import httpx

from fmc_agent.runtime import iso_now


class FakeMC:
    def __init__(self, agent_id: str = "agent-1", token: str = "fmc_test_token_1234") -> None:
        self.agent_id = agent_id
        self.token = token
        self.requests: List[Tuple[str, str, Dict[str, List[str]], Any]] = []
        self.auth_headers: List[Optional[str]] = []
        self.messages: List[Dict[str, Any]] = []
        self.tasks: List[Dict[str, Any]] = []
        self.posted_messages: List[Dict[str, Any]] = []
        self.task_updates: List[Tuple[str, Dict[str, Any]]] = []
        self.task_comments: List[Tuple[str, Optional[str]]] = []
        self.approvals: List[Dict[str, Any]] = []
        self.usage_events: List[Dict[str, Any]] = []
        self.heartbeat_calls = 0
        self.heartbeat_status = 200
        self.force_auth_error: Optional[int] = None
        self.fail_tasks = 0
        self.fail_messages = 0
        self.message_after_filter = True
        self._counter = 0

    # -- helpers ---------------------------------------------------------
    def _next_id(self, prefix: str) -> str:
        self._counter += 1
        return "%s-%d" % (prefix, self._counter)

    @staticmethod
    def _json(status: int, payload: Any) -> httpx.Response:
        return httpx.Response(status, json=payload)

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handler)

    def make_message(
        self,
        body: str,
        sender_type: str = "user",
        sender_id: str = "user-1",
        project_id: Optional[str] = None,
        task_id: Optional[str] = None,
        created_at: Optional[str] = None,
        message_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        message = {
            "id": message_id or self._next_id("msg-in"),
            "body": body,
            "sender_type": sender_type,
            "sender_id": sender_id,
            "created_at": created_at or iso_now(),
        }
        if project_id:
            message["project_id"] = project_id
        if task_id:
            message["task_id"] = task_id
        return message

    def make_task(
        self,
        title: str,
        assignee_agent_id: Optional[str] = "__self__",
        status: str = "queued",
        description: str = "",
        project_id: str = "proj-1",
        task_id: Optional[str] = None,
        created_at: Optional[str] = None,
    ) -> Dict[str, Any]:
        assignee = self.agent_id if assignee_agent_id == "__self__" else assignee_agent_id
        stamp = created_at or iso_now()
        return {
            "id": task_id or self._next_id("task"),
            "project_id": project_id,
            "title": title,
            "description": description,
            "status": status,
            "assignee_agent_id": assignee,
            "result": None,
            "created_by": "user-1",
            "created_at": stamp,
            "updated_at": stamp,
        }

    # -- transport handler ----------------------------------------------
    def handler(self, request: httpx.Request) -> httpx.Response:
        body: Any = None
        if request.content:
            try:
                body = request.content and httpx.Response(200, content=request.content).json()
            except ValueError:
                body = None
        parsed = urlparse(str(request.url))
        query = parse_qs(parsed.query)
        path = parsed.path
        method = request.method
        self.requests.append((method, path, query, body))
        self.auth_headers.append(request.headers.get("authorization"))

        if path.startswith("/api/mc/"):
            if self.force_auth_error:
                return self._json(self.force_auth_error, {"detail": "invalid agent token"})
            if request.headers.get("authorization") != "Bearer " + self.token:
                return self._json(401, {"detail": "invalid agent token"})

        if path == "/api/mc/agents/me" and method == "GET":
            return self._json(200, {"id": self.agent_id, "name": "test-agent", "status": "online"})

        if path == "/api/mc/agents/%s/heartbeat" % self.agent_id and method == "POST":
            self.heartbeat_calls += 1
            if self.heartbeat_status != 200:
                return self._json(self.heartbeat_status, {"detail": "heartbeat unavailable"})
            return self._json(200, {"ok": True, "agent": {"id": self.agent_id, "status": "online"}})

        if path == "/api/mc/agents/%s" % self.agent_id and method == "GET":
            return self._json(200, {"id": self.agent_id, "name": "test-agent", "status": "online"})

        if path == "/api/mc/messages" and method == "GET":
            if self.fail_messages > 0:
                self.fail_messages -= 1
                return self._json(500, {"detail": "messages backend down"})
            items = list(self.messages)
            if self.message_after_filter and "after" in query:
                after = query["after"][0]
                items = [m for m in items if str(m.get("created_at") or "") > after]
            return self._json(200, {"items": items, "total": len(items)})

        if path == "/api/mc/messages" and method == "POST":
            payload = dict(body or {})
            self.posted_messages.append(payload)
            return self._json(
                201, {"id": self._next_id("msg-out"), "sender_type": "agent", "sender_id": self.agent_id, **payload}
            )

        if path == "/api/mc/tasks" and method == "GET":
            if self.fail_tasks > 0:
                self.fail_tasks -= 1
                return self._json(500, {"detail": "tasks backend down"})
            return self._json(200, {"items": [dict(t) for t in self.tasks], "total": len(self.tasks)})

        if path.startswith("/api/mc/tasks/") and path.endswith("/messages") and method == "POST":
            task_id = path.split("/")[4]
            self.task_comments.append((task_id, (body or {}).get("body")))
            return self._json(
                201,
                {"id": self._next_id("tmsg"), "task_id": task_id, "body": (body or {}).get("body"), "sender_type": "agent"},
            )

        if path.startswith("/api/mc/tasks/") and method == "PATCH":
            task_id = path.split("/")[4]
            payload = dict(body or {})
            self.task_updates.append((task_id, payload))
            for task in self.tasks:
                if task["id"] == task_id:
                    task.update(payload)
            return self._json(200, {"id": task_id, **payload})

        if path == "/api/mc/approvals" and method == "POST":
            payload = dict(body or {})
            self.approvals.append(payload)
            return self._json(201, {"id": self._next_id("apr"), "status": "pending", **payload})

        if path == "/api/mc/usage/events" and method == "POST":
            self.usage_events.append(dict(body or {}))
            return self._json(201, {"ok": True})

        return self._json(404, {"detail": "not found"})
