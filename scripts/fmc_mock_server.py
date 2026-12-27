#!/usr/bin/env python3
"""In-memory Mission Control mock server for offline demos and smoke tests.

This is a development helper -- not a production server. It implements just
enough of the frozen `/api/mc/*` contract (see docs/CONTRACTS.md) for
`scripts/agent-demo.sh`:

    python3 scripts/fmc_mock_server.py --port 4199

Auth:
  * ``Authorization: Bearer user-demo-token`` acts as the demo admin user
    (also returned by ``POST /api/auth/login`` for any non-empty credentials).
  * Agent tokens minted by ``POST /api/mc/agents/{id}/tokens`` (``fmc_...``)
    act as that agent.

Extras:
  * ``GET /__state`` returns the full in-memory state without auth (demo only).
  * Enrolling an agent token seeds one queued task and one chat message for it.
"""
from __future__ import annotations

import argparse
import json
import secrets
import threading
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

USER_TOKEN = "user-demo-token"
USER = {"id": "user-demo", "email": "demo@example.com", "name": "Demo Admin", "role": "admin"}
PROJECT = {"id": "proj-demo", "name": "Demo Project", "slug": "demo", "description": "Seeded by fmc_mock_server", "status": "active"}
TASK_STATUSES = ("queued", "in_progress", "blocked", "done", "failed", "cancelled")
INTEGRATION_TYPES = ("flightplan", "local_models", "s3", "hosting", "agentic_hosting")
MCP_TOOLS = [
    {
        "name": "list_projects",
        "description": "List Mission Control projects",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "create_task",
        "description": "Create a task in a project",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "title": {"type": "string"},
                "description": {"type": "string"},
            },
            "required": ["title"],
        },
    },
    {
        "name": "post_message",
        "description": "Post a chat message to a project",
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string"}, "body": {"type": "string"}},
            "required": ["body"],
        },
    },
    {
        "name": "request_approval",
        "description": "Request a human approval",
        "inputSchema": {
            "type": "object",
            "properties": {"title": {"type": "string"}, "description": {"type": "string"}, "project_id": {"type": "string"}},
            "required": ["title"],
        },
    },
]


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def new_id(prefix):
    return "%s-%s" % (prefix, uuid.uuid4())


class State:
    def __init__(self, seed_task_title="Say hello to Mission Control"):
        self.lock = threading.Lock()
        self.seed_task_title = seed_task_title
        self.agents = {}
        self.tokens = {}
        self.tasks = {}
        self.messages = []
        self.approvals = {}
        self.usage_events = []

    # -- helpers (call with lock held) -----------------------------------
    def public_agent(self, agent):
        return {k: v for k, v in agent.items() if k not in ("token_hash",)}

    def find_agent_by_name(self, name):
        for agent in self.agents.values():
            if agent["name"] == name:
                return agent
        return None

    def auth(self, header):
        if not header or not header.lower().startswith("bearer "):
            return None
        token = header.split(" ", 1)[1].strip()
        if token == USER_TOKEN:
            return ("user", USER["id"])
        agent_id = self.tokens.get(token)
        if agent_id and agent_id in self.agents:
            return ("agent", agent_id)
        return None

    def seed_agent_work(self, agent):
        task = {
            "id": new_id("task"),
            "project_id": PROJECT["id"],
            "title": self.seed_task_title,
            "description": "Reply with a short greeting so the demo shows a completed task.",
            "status": "queued",
            "assignee_agent_id": agent["id"],
            "result": None,
            "created_by": USER["id"],
            "created_at": now_iso(),
            "updated_at": now_iso(),
        }
        self.tasks[task["id"]] = task
        self.messages.append(
            {
                "id": new_id("msg"),
                "project_id": PROJECT["id"],
                "agent_id": agent["id"],
                "sender_type": "user",
                "sender_id": USER["id"],
                "body": "Hi %s, please confirm you are online." % agent["name"],
                "created_at": now_iso(),
            }
        )
        return task

    def snapshot(self):
        return {
            "projects": [PROJECT],
            "agents": [self.public_agent(a) for a in self.agents.values()],
            "tasks": list(self.tasks.values()),
            "messages": list(self.messages),
            "approvals": list(self.approvals.values()),
            "usage_events": list(self.usage_events),
        }


class Handler(BaseHTTPRequestHandler):
    server_version = "fmc-mock/0.1"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # pragma: no cover - quiet unless enabled
        if getattr(self.server, "verbose", False):
            BaseHTTPRequestHandler.log_message(self, fmt, *args)

    # -- plumbing --------------------------------------------------------
    def _send(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}

    def _parts(self):
        return [part for part in urlparse(self.path).path.split("/") if part]

    def _query(self):
        return parse_qs(urlparse(self.path).query)

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PATCH(self):
        self._dispatch("PATCH")

    def do_DELETE(self):
        self._dispatch("DELETE")

    # -- dispatch --------------------------------------------------------
    def _dispatch(self, method):
        state = self.server.state
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)
        parts = self._parts()
        body = self._body() if method in ("POST", "PATCH", "PUT") else {}

        if path == "/__state" and method == "GET":
            with state.lock:
                self._send(200, state.snapshot())
            return
        if path == "/api/health" and method == "GET":
            self._send(200, {"status": "ok", "service": "fmc-mock", "version": "0.1.0"})
            return
        if path == "/api/auth/status" and method == "GET":
            self._send(200, {"setup_required": False, "local_enabled": True})
            return
        if path == "/api/auth/login" and method == "POST":
            if not body.get("email") or not body.get("password"):
                self._send(401, {"detail": "invalid email or password"})
                return
            user = dict(USER, email=str(body["email"]))
            self._send(200, {"token": USER_TOKEN, "user": user})
            return
        if path == "/api/auth/me" and method == "GET":
            self._send(200, {"user": USER})
            return

        if not path.startswith("/api/mc/"):
            self._send(404, {"detail": "not found"})
            return
        with state.lock:
            auth = state.auth(self.headers.get("Authorization"))
            if auth is None:
                self._send(401, {"detail": "invalid or missing bearer token"})
                return
            self._handle_mc(state, auth, method, parts, query, body)

    # -- /api/mc/* -------------------------------------------------------
    def _handle_mc(self, state, auth, method, parts, query, body):
        kind, actor_id = auth
        resource = parts[2] if len(parts) > 2 else ""

        # /api/mc/agents/me
        if resource == "agents" and len(parts) == 4 and parts[3] == "me" and method == "GET":
            agent = state.agents.get(actor_id)
            if kind != "agent" or not agent:
                self._send(404, {"detail": "not an agent token"})
                return
            self._send(200, state.public_agent(agent))
            return

        if resource == "agents":
            if len(parts) == 3 and method == "GET":
                self._send(200, {"items": [state.public_agent(a) for a in state.agents.values()], "total": len(state.agents)})
                return
            if len(parts) == 3 and method == "POST":
                if kind != "user":
                    self._send(403, {"detail": "user token required to create agents"})
                    return
                name = str(body.get("name") or "").strip()
                if not name:
                    self._send(422, {"detail": "name is required"})
                    return
                if state.find_agent_by_name(name):
                    self._send(409, {"detail": "an agent with this name already exists"})
                    return
                agent = {
                    "id": new_id("agent"),
                    "name": name,
                    "role": body.get("role"),
                    "description": body.get("description"),
                    "project_ids": list(body.get("project_ids") or []),
                    "status": "never_connected",
                    "model_provider": None,
                    "model_id": None,
                    "scopes": [],
                    "last_seen_at": None,
                    "created_at": now_iso(),
                    "updated_at": now_iso(),
                    "token_last_four": None,
                }
                state.agents[agent["id"]] = agent
                self._send(201, state.public_agent(agent))
                return
            if len(parts) >= 4:
                agent = state.agents.get(parts[3])
                if not agent:
                    self._send(404, {"detail": "agent not found"})
                    return
                if kind == "agent" and actor_id != agent["id"]:
                    self._send(403, {"detail": "agents may only access themselves"})
                    return
                if len(parts) == 4 and method == "GET":
                    self._send(200, state.public_agent(agent))
                    return
                if len(parts) == 4 and method == "PATCH":
                    for key in ("name", "role", "description", "project_ids", "status", "scopes"):
                        if key in body:
                            agent[key] = body[key]
                    agent["updated_at"] = now_iso()
                    self._send(200, state.public_agent(agent))
                    return
                if len(parts) == 5 and parts[4] == "heartbeat" and method == "POST":
                    if kind == "agent" and actor_id != agent["id"]:
                        self._send(403, {"detail": "agents may only heartbeat themselves"})
                        return
                    agent["status"] = "online"
                    agent["last_seen_at"] = now_iso()
                    self._send(200, {"ok": True, "agent": state.public_agent(agent)})
                    return
                if len(parts) == 5 and parts[4] == "tokens" and method == "POST":
                    if kind != "user":
                        self._send(403, {"detail": "user token required to issue agent tokens"})
                        return
                    token = "fmc_" + secrets.token_hex(16)
                    state.tokens[token] = agent["id"]
                    agent["token_last_four"] = token[-4:]
                    meta = {
                        "id": new_id("tok"),
                        "agent_id": agent["id"],
                        "label": body.get("label") or "default",
                        "scopes": list(body.get("scopes") or []),
                        "token_last_four": token[-4:],
                        "created_at": now_iso(),
                    }
                    if not any(t["assignee_agent_id"] == agent["id"] for t in state.tasks.values()):
                        state.seed_agent_work(agent)
                    self._send(201, dict(meta, token=token))
                    return
                if len(parts) == 5 and parts[4] == "tokens" and method == "GET":
                    self._send(200, {"items": [], "total": 0})
                    return

        if resource == "tasks":
            if len(parts) == 3 and method == "GET":
                items = list(state.tasks.values())
                if "project_id" in query:
                    items = [t for t in items if t["project_id"] == query["project_id"][0]]
                if "assignee_agent_id" in query:
                    items = [t for t in items if t.get("assignee_agent_id") == query["assignee_agent_id"][0]]
                if "status" in query:
                    items = [t for t in items if t["status"] == query["status"][0]]
                self._send(200, {"items": items, "total": len(items)})
                return
            if len(parts) == 3 and method == "POST":
                title = str(body.get("title") or "").strip()
                if not title:
                    self._send(422, {"detail": "title is required"})
                    return
                task = {
                    "id": new_id("task"),
                    "project_id": body.get("project_id") or PROJECT["id"],
                    "title": title,
                    "description": body.get("description") or "",
                    "status": body.get("status") or "queued",
                    "assignee_agent_id": body.get("assignee_agent_id"),
                    "result": None,
                    "created_by": actor_id,
                    "created_at": now_iso(),
                    "updated_at": now_iso(),
                }
                state.tasks[task["id"]] = task
                self._send(201, task)
                return
            if len(parts) >= 4:
                task = state.tasks.get(parts[3])
                if not task:
                    self._send(404, {"detail": "task not found"})
                    return
                if len(parts) == 4 and method == "GET":
                    self._send(200, task)
                    return
                if len(parts) == 4 and method == "PATCH":
                    if "status" in body:
                        if body["status"] not in TASK_STATUSES:
                            self._send(422, {"detail": "invalid task status"})
                            return
                        if kind == "agent" and task.get("assignee_agent_id") != actor_id:
                            self._send(403, {"detail": "agents may only update their own tasks"})
                            return
                        task["status"] = body["status"]
                    if "result" in body:
                        task["result"] = body["result"]
                    task["updated_at"] = now_iso()
                    self._send(200, task)
                    return
                if len(parts) == 5 and parts[4] == "messages":
                    if method == "GET":
                        items = [m for m in state.messages if m.get("task_id") == task["id"]]
                        self._send(200, {"items": items, "total": len(items)})
                        return
                    if method == "POST":
                        body_text = str(body.get("body") or "").strip()
                        if not body_text:
                            self._send(422, {"detail": "body is required"})
                            return
                        message = {
                            "id": new_id("msg"),
                            "project_id": task["project_id"],
                            "task_id": task["id"],
                            "sender_type": "agent" if kind == "agent" else "user",
                            "sender_id": actor_id,
                            "body": body_text,
                            "created_at": now_iso(),
                        }
                        state.messages.append(message)
                        self._send(201, message)
                        return

        if resource == "messages":
            if len(parts) == 3 and method == "GET":
                items = list(state.messages)
                if "task_id" in query:
                    items = [m for m in items if m.get("task_id") == query["task_id"][0]]
                elif "project_id" in query:
                    items = [m for m in items if m.get("project_id") == query["project_id"][0]]
                if "agent_id" in query:
                    items = [m for m in items if m.get("agent_id") == query["agent_id"][0]]
                if "after" in query:
                    items = [m for m in items if str(m.get("created_at") or "") > query["after"][0]]
                if "limit" in query:
                    try:
                        items = items[: int(query["limit"][0])]
                    except ValueError:
                        pass
                self._send(200, {"items": items, "total": len(items)})
                return
            if len(parts) == 3 and method == "POST":
                body_text = str(body.get("body") or "").strip()
                if not body_text:
                    self._send(422, {"detail": "body is required"})
                    return
                message = {
                    "id": new_id("msg"),
                    "project_id": body.get("project_id"),
                    "task_id": body.get("task_id"),
                    "sender_type": "agent" if kind == "agent" else "user",
                    "sender_id": actor_id,
                    "body": body_text,
                    "created_at": now_iso(),
                }
                if kind == "agent":
                    message["agent_id"] = body.get("agent_id") or actor_id
                elif body.get("agent_id"):
                    message["agent_id"] = body.get("agent_id")
                state.messages.append(message)
                self._send(201, message)
                return

        if resource == "approvals":
            if len(parts) == 3 and method == "GET":
                self._send(200, {"items": list(state.approvals.values()), "total": len(state.approvals)})
                return
            if len(parts) == 3 and method == "POST":
                title = str(body.get("title") or "").strip()
                if not title:
                    self._send(422, {"detail": "title is required"})
                    return
                approval = {
                    "id": new_id("apr"),
                    "project_id": body.get("project_id"),
                    "task_id": body.get("task_id"),
                    "title": title,
                    "description": body.get("description") or "",
                    "requested_by": body.get("requested_by") or actor_id,
                    "status": "pending",
                    "decided_by": None,
                    "decided_at": None,
                    "decision_note": None,
                    "created_at": now_iso(),
                }
                state.approvals[approval["id"]] = approval
                self._send(201, approval)
                return

        if resource == "usage" and len(parts) == 4 and parts[3] == "events" and method == "POST":
            state.usage_events.append(dict(body, created_at=now_iso()))
            self._send(201, {"ok": True})
            return

        if resource == "integrations" and len(parts) == 5 and parts[4] == "test" and method == "POST":
            integration = parts[3]
            if integration not in INTEGRATION_TYPES:
                self._send(404, {"detail": "unknown integration type"})
                return
            self._send(
                200,
                {
                    "ok": True,
                    "message": "mock: %s configuration accepted" % integration,
                    "details": {"integration": integration, "mock": True},
                },
            )
            return

        if resource == "mcp" and len(parts) == 3 and method == "POST":
            self._send(200, self._mcp(state, actor_id, body))
            return

        self._send(404, {"detail": "not found"})

    # -- MCP -------------------------------------------------------------
    @staticmethod
    def _mcp(state, actor_id, body):
        request_id = body.get("id")
        method = body.get("method")
        params = body.get("params") if isinstance(body.get("params"), dict) else {}

        def ok(result):
            return {"jsonrpc": "2.0", "id": request_id, "result": result}

        def fail(code, message):
            return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}

        if body.get("jsonrpc") != "2.0" or not isinstance(method, str):
            return fail(-32600, "Invalid Request")
        if method == "initialize":
            return ok(
                {
                    "protocolVersion": params.get("protocolVersion") or "2025-06-18",
                    "capabilities": {"tools": {"listChanged": False}},
                    "serverInfo": {"name": "fmc-mock", "version": "0.1.0"},
                }
            )
        if method == "ping":
            return ok({})
        if method == "tools/list":
            return ok({"tools": MCP_TOOLS})
        if method == "tools/call":
            name = params.get("name")
            arguments = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
            if name == "list_projects":
                return ok({"content": [{"type": "text", "text": json.dumps([PROJECT])}], "isError": False})
            if name == "create_task":
                title = str(arguments.get("title") or "").strip()
                if not title:
                    return fail(-32602, "title is required")
                task = {
                    "id": new_id("task"),
                    "project_id": arguments.get("project_id") or PROJECT["id"],
                    "title": title,
                    "description": arguments.get("description") or "",
                    "status": "queued",
                    "assignee_agent_id": None,
                    "result": None,
                    "created_by": actor_id,
                    "created_at": now_iso(),
                    "updated_at": now_iso(),
                }
                state.tasks[task["id"]] = task
                return ok({"content": [{"type": "text", "text": "Created task %s" % task["id"]}], "isError": False})
            if name == "post_message":
                text = str(arguments.get("body") or "").strip()
                if not text:
                    return fail(-32602, "body is required")
                state.messages.append(
                    {
                        "id": new_id("msg"),
                        "project_id": arguments.get("project_id") or PROJECT["id"],
                        "task_id": None,
                        "sender_type": "user",
                        "sender_id": actor_id,
                        "body": text,
                        "created_at": now_iso(),
                    }
                )
                return ok({"content": [{"type": "text", "text": "Message posted"}], "isError": False})
            if name == "request_approval":
                title = str(arguments.get("title") or "").strip()
                if not title:
                    return fail(-32602, "title is required")
                approval = {
                    "id": new_id("apr"),
                    "project_id": arguments.get("project_id") or PROJECT["id"],
                    "task_id": None,
                    "title": title,
                    "description": arguments.get("description") or "",
                    "requested_by": actor_id,
                    "status": "pending",
                    "created_at": now_iso(),
                }
                state.approvals[approval["id"]] = approval
                return ok({"content": [{"type": "text", "text": "Approval requested: %s" % approval["id"]}], "isError": False})
            return fail(-32602, "Unknown tool: %s" % name)
        return fail(-32601, "Method not found: %s" % method)


def build_server(host="127.0.0.1", port=4199, verbose=False, seed_task_title=None):
    server = ThreadingHTTPServer((host, port), Handler)
    server.state = State(seed_task_title or "Say hello to Mission Control")
    server.verbose = verbose
    return server


def main(argv=None):
    parser = argparse.ArgumentParser(description="In-memory Mission Control mock server (demo/smoke tests)")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4199)
    parser.add_argument("--verbose", action="store_true", help="Log every request to stderr")
    parser.add_argument("--seed-task", default="Say hello to Mission Control", help="Title of the task seeded when an agent token is issued")
    args = parser.parse_args(argv)
    server = build_server(args.host, args.port, verbose=args.verbose, seed_task_title=args.seed_task)
    print("fmc mock Mission Control listening on http://%s:%d" % (args.host, args.port), flush=True)
    print("demo user token: %s" % USER_TOKEN, flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:  # pragma: no cover
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
