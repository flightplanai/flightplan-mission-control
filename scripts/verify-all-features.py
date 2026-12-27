#!/usr/bin/env python3
"""End-to-end verification of FlightPlan Mission Control over real HTTP.

By default this script:
  * creates an isolated temporary FMC_DATA_DIR (and SQLite database),
  * launches a real `uvicorn app.main:app` subprocess on 127.0.0.1:4184 with
    PYTHONPATH pointing at this repo's `api/` directory,
  * polls `/api/health` (0.1s steps, 15s timeout) and runs numbered feature
    checks a-j over HTTP with `httpx`,
  * also verifies the directives API and `/api/mc/events/stream` SSE stream
    (pass `--skip-new-features` to run only a-j before those routes are merged),
  * always terminates only its own spawned uvicorn process and removes the
    temporary data directory in `finally`.

Usage:
  scripts/verify-all-features.py [--skip-new-features] [--base-url URL]
                                 [--python /path/to/python] [--port PORT]
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional

import httpx

REPO_ROOT = Path(__file__).resolve().parent.parent
API_DIR = REPO_ROOT / "api"
DEFAULT_PYTHON = sys.executable
DEFAULT_PORT = 4184

EMAIL = "verify-admin@example.test"
PASSWORD = "VerifyPassw0rd!123"
HOSTING_SECRET_MARKER = "never-leak-this-secret-xyz"


class StepFailure(Exception):
    pass


def expect(condition: bool, message: str) -> None:
    if not condition:
        raise StepFailure(message)


def expect_status(resp: httpx.Response, allowed: tuple[int, ...], context: str) -> Any:
    if resp.status_code not in allowed:
        snippet = resp.text[:400]
        raise StepFailure(f"{context}: expected HTTP {allowed}, got {resp.status_code}: {snippet}")
    if resp.status_code == 204:
        return None
    try:
        return resp.json()
    except ValueError as exc:
        raise StepFailure(f"{context}: response was not valid JSON: {resp.text[:200]}") from exc


def items_of(payload: Any) -> list:
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in ("items", "results", "data"):
            if isinstance(payload.get(key), list):
                return payload[key]
    return []


class Runner:
    def __init__(self, base_url: str, skip_new_features: bool, timeout: float = 10.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.skip_new_features = skip_new_features
        self.client = httpx.Client(base_url=self.base_url, timeout=timeout)
        self.failures: list[tuple[str, str]] = []
        self.passes: list[str] = []
        self.step_no = 0
        self.token: str = ""
        self.agent_id: str = ""
        self.agent_token_id: str = ""
        self.agent_token: str = ""
        self.project_id: str = ""
        self.task_id: str = ""

    def auth_headers(self, token: Optional[str] = None) -> dict[str, str]:
        return {"Authorization": f"Bearer {token or self.token}"}

    def run_step(self, title: str, fn: Callable[[], None]) -> None:
        self.step_no += 1
        label = f"{self.step_no:02d}. {title}"
        try:
            fn()
        except Exception as exc:  # noqa: BLE001 - report and continue remaining steps
            self.failures.append((label, f"{type(exc).__name__}: {exc}"))
            print(f"[FAIL] {label} -> {type(exc).__name__}: {exc}", flush=True)
        else:
            self.passes.append(label)
            print(f"[PASS] {label}", flush=True)

    # -- a: health + auth ---------------------------------------------------
    def step_a_health_auth(self) -> None:
        health = expect_status(self.client.get("/api/health"), (200,), "GET /api/health")
        expect(isinstance(health, dict), "health response should be a JSON object")

        status = expect_status(self.client.get("/api/auth/status"), (200,), "GET /api/auth/status")
        expect(isinstance(status.get("setup_required"), bool), "auth/status missing boolean setup_required")
        if status["setup_required"]:
            auth = expect_status(
                self.client.post(
                    "/api/auth/setup",
                    json={"email": EMAIL, "password": PASSWORD, "name": "Verify Admin"},
                ),
                (200, 201),
                "POST /api/auth/setup",
            )
        else:
            # Connecting to an already-initialized --base-url server.
            auth = expect_status(
                self.client.post(
                    "/api/auth/login",
                    json={"email": EMAIL, "password": PASSWORD},
                ),
                (200,),
                "POST /api/auth/login",
            )
        token = auth.get("token")
        expect(isinstance(token, str) and token, "setup/login did not return a bearer token")
        self.token = token

        me = expect_status(self.client.get("/api/auth/me", headers=self.auth_headers()), (200,), "GET /api/auth/me")
        user = me.get("user", me)
        expect(user.get("email") == EMAIL, f"unexpected /api/auth/me identity: {user}")

        unauth = self.client.get("/api/mc/overview")
        expect(unauth.status_code in (401, 403), f"unauthenticated /api/mc/overview returned {unauth.status_code}")

        # Re-setup must be rejected cleanly (409), never resetting the instance.
        duplicate_setup = self.client.post(
            "/api/auth/setup", json={"email": "other@example.test", "password": PASSWORD}
        )
        expect(duplicate_setup.status_code == 409, f"second /api/auth/setup returned {duplicate_setup.status_code}")

    # -- b: projects --------------------------------------------------------
    def step_b_projects(self) -> None:
        created = expect_status(
            self.client.post(
                "/api/mc/projects",
                json={"name": "Verifier Alpha Project", "description": "End-to-end verification project"},
                headers=self.auth_headers(),
            ),
            (200, 201),
            "POST /api/mc/projects",
        )
        pid = created.get("id")
        expect(isinstance(pid, str) and pid, "project response missing id")
        self.project_id = pid

        listing = expect_status(
            self.client.get("/api/mc/projects", headers=self.auth_headers()), (200,), "GET /api/mc/projects"
        )
        ids = [item.get("id") for item in items_of(listing)]
        expect(pid in ids, "created project not present in GET /api/mc/projects")

        fetched = expect_status(
            self.client.get(f"/api/mc/projects/{pid}", headers=self.auth_headers()),
            (200,),
            "GET /api/mc/projects/{id}",
        )
        expect(fetched.get("name") == "Verifier Alpha Project", "GET project returned wrong name")

        patched = expect_status(
            self.client.patch(
                f"/api/mc/projects/{pid}",
                json={"description": "Patched description from verifier"},
                headers=self.auth_headers(),
            ),
            (200,),
            "PATCH /api/mc/projects/{id}",
        )
        expect(patched.get("description") == "Patched description from verifier", "PATCH project did not persist description")
        reread = self.client.get(f"/api/mc/projects/{pid}", headers=self.auth_headers())
        expect(reread.status_code == 200 and reread.json().get("description") == "Patched description from verifier", "project patch not persisted on re-read")

    # -- c: agents + tokens + scope boundary -------------------------------
    def step_c_agents_tokens(self) -> None:
        scopes = ["tasks:read", "tasks:write", "messages:read", "messages:write", "approvals:request"]
        agent = expect_status(
            self.client.post(
                "/api/mc/agents",
                json={
                    "name": f"verify-agent-{int(time.time())}",
                    "role": "worker",
                    "scopes": scopes,
                    "project_ids": [self.project_id],
                },
                headers=self.auth_headers(),
            ),
            (200, 201),
            "POST /api/mc/agents",
        )
        self.agent_id = agent["id"]

        # Put the agent into the project so agent scope membership checks apply.
        patch = self.client.patch(
            f"/api/mc/agents/{self.agent_id}",
            json={"project_ids": [self.project_id]},
            headers=self.auth_headers(),
        )
        expect(patch.status_code in (200, 404, 405, 422), f"unexpected agent PATCH status {patch.status_code}")

        issued = expect_status(
            self.client.post(
                f"/api/mc/agents/{self.agent_id}/tokens",
                json={"label": "verify-token", "scopes": scopes},
                headers=self.auth_headers(),
            ),
            (200, 201),
            "POST /api/mc/agents/{id}/tokens",
        )
        expect(issued.get("token", "").startswith("fmc_"), "issued agent token missing fmc_ prefix")
        self.agent_token = issued["token"]
        self.agent_token_id = issued["id"]

        me = expect_status(
            self.client.get("/api/mc/tasks?limit=5", headers=self.auth_headers(self.agent_token)),
            (200,),
            "agent token GET /api/mc/tasks",
        )
        expect(isinstance(me, (dict, list)), "agent token task listing should return JSON")

        # Agent token must NOT be allowed to administer tokens or register agents.
        forbidden_tokens = self.client.get(
            f"/api/mc/agents/{self.agent_id}/tokens", headers=self.auth_headers(self.agent_token)
        )
        expect(forbidden_tokens.status_code in (401, 403), f"agent token listed tokens: {forbidden_tokens.status_code}")
        forbidden_create = self.client.post(
            "/api/mc/agents", json={"name": "forbidden-agent"}, headers=self.auth_headers(self.agent_token)
        )
        expect(forbidden_create.status_code in (401, 403), f"agent token created an agent: {forbidden_create.status_code}")

        listed_tokens = expect_status(
            self.client.get(f"/api/mc/agents/{self.agent_id}/tokens", headers=self.auth_headers()),
            (200,),
            "admin GET agent tokens",
        )
        expect(
            self.agent_token not in json.dumps(listed_tokens),
            "raw agent token leaked in token listing",
        )

    # -- d: direct chat -----------------------------------------------------
    def step_d_direct_chat(self) -> None:
        body_text = "Direct verification hello from operator"
        sent = expect_status(
            self.client.post(
                "/api/mc/messages",
                json={"body": body_text, "agent_id": self.agent_id},
                headers=self.auth_headers(),
            ),
            (200, 201),
            "POST /api/mc/messages",
        )
        mid = sent.get("id")
        listed = expect_status(
            self.client.get(
                f"/api/mc/messages?agent_id={self.agent_id}", headers=self.auth_headers()
            ),
            (200,),
            "GET /api/mc/messages?agent_id=",
        )
        found = [m for m in items_of(listed) if m.get("id") == mid or m.get("body") == body_text]
        expect(bool(found), "operator direct message did not appear in GET /api/mc/messages?agent_id=")

    # -- e: task lifecycle + comments --------------------------------------
    def step_e_tasks(self) -> None:
        task = expect_status(
            self.client.post(
                "/api/mc/tasks",
                json={
                    "project_id": self.project_id,
                    "title": "Verifier task lifecycle",
                    "description": "Create, transition, comment",
                    "assignee_agent_id": self.agent_id,
                    "status": "queued",
                },
                headers=self.auth_headers(),
            ),
            (200, 201),
            "POST /api/mc/tasks",
        )
        tid = task["id"]
        self.task_id = tid

        bad_status = self.client.patch(
            f"/api/mc/tasks/{tid}", json={"status": "not_a_real_status"}, headers=self.auth_headers()
        )
        expect(bad_status.status_code == 422, f"invalid task status returned {bad_status.status_code}")

        for new_status in ("in_progress", "done"):
            updated = expect_status(
                self.client.patch(
                    f"/api/mc/tasks/{tid}", json={"status": new_status}, headers=self.auth_headers()
                ),
                (200,),
                f"PATCH task status {new_status}",
            )
            expect(updated.get("status") == new_status, f"task status not updated to {new_status}: {updated.get('status')}")

        comment_body = "Verifier task comment"
        comment = expect_status(
            self.client.post(
                f"/api/mc/tasks/{tid}/messages",
                json={"body": comment_body},
                headers=self.auth_headers(),
            ),
            (200, 201),
            "POST task comment",
        )
        cid = comment.get("id")
        msgs = expect_status(
            self.client.get(f"/api/mc/tasks/{tid}/messages", headers=self.auth_headers()),
            (200,),
            "GET /api/mc/tasks/{id}/messages",
        )
        expect(
            any(m.get("id") == cid or m.get("body") == comment_body for m in items_of(msgs)),
            "task comment missing from GET /api/mc/tasks/{id}/messages",
        )

        # Backend task visibility for an assigned agent token.
        agent_tasks = expect_status(
            self.client.get("/api/mc/tasks?limit=50", headers=self.auth_headers(self.agent_token)),
            (200,),
            "agent token GET /api/mc/tasks",
        )
        expect(tid in [t.get("id") for t in items_of(agent_tasks)], "assigned task not visible to agent token")

    # -- f: approvals + audit ----------------------------------------------
    def step_f_approvals_audit(self) -> None:
        approval = expect_status(
            self.client.post(
                "/api/mc/approvals",
                json={
                    "title": "Verifier deployment approval",
                    "description": "Approve end-to-end rollout",
                    "project_id": self.project_id,
                    "task_id": self.task_id,
                },
                headers=self.auth_headers(),
            ),
            (200, 201),
            "POST /api/mc/approvals",
        )
        aid = approval["id"]

        note = "Approved by verify-all-features"
        decided = expect_status(
            self.client.post(
                f"/api/mc/approvals/{aid}/decide",
                json={"decision": "approve", "note": note},  # ApprovalDecide schema key is `note`
                headers=self.auth_headers(),
            ),
            (200,),
            "POST approval decide",
        )
        expect(decided.get("status") == "approved", f"approval status after decide was {decided.get('status')}")

        # Second decision on non-pending approval must be rejected (409).
        again = self.client.post(
            f"/api/mc/approvals/{aid}/decide",
            json={"decision": "reject", "note": "second decision"},
            headers=self.auth_headers(),
        )
        expect(again.status_code == 409, f"re-deciding an approved approval returned {again.status_code} instead of 409")

        audit = expect_status(
            self.client.get("/api/mc/audit?limit=100", headers=self.auth_headers()),
            (200,),
            "GET /api/mc/audit",
        )
        actions = [item.get("action") for item in items_of(audit)]
        expect("approval.approved" in actions, f"audit log missing approval.approved action: {actions[:10]}")

    # -- g: usage ------------------------------------------------------------
    def step_g_usage(self) -> None:
        before = expect_status(
            self.client.get("/api/mc/usage/summary", headers=self.auth_headers()),
            (200,),
            "GET usage summary before",
        )
        created = self.client.post(
            "/api/mc/usage/events",
            json={
                "agent_id": self.agent_id,
                "project_id": self.project_id,
                "model_provider": "verify-provider",
                "model_id": "verify-model-1",
                "tokens_in": 111,
                "tokens_out": 22,
            },
            headers=self.auth_headers(),
        )
        expect(created.status_code in (200, 201), f"POST /api/mc/usage/events returned {created.status_code}: {created.text[:200]}")
        after = expect_status(
            self.client.get("/api/mc/usage/summary", headers=self.auth_headers()),
            (200,),
            "GET usage summary after",
        )
        expect(
            after["tokens_in"] >= before["tokens_in"] + 111 and after["tokens_out"] >= before["tokens_out"] + 22,
            f"usage summary totals did not increase by event amounts: before={before}, after={after}",
        )

    # -- h: overview, notifications, search, export, settings ---------------
    def step_h_misc_and_settings(self) -> None:
        overview = expect_status(
            self.client.get("/api/mc/overview", headers=self.auth_headers()), (200,), "GET /api/mc/overview"
        )
        expect(isinstance(overview, dict), "overview payload should be an object")

        notes = expect_status(
            self.client.get("/api/mc/notifications", headers=self.auth_headers()),
            (200,),
            "GET /api/mc/notifications",
        )
        expect(isinstance(notes, (dict, list)), "notifications payload unexpected shape")

        results = expect_status(
            self.client.get("/api/mc/search?q=Verifier%20Alpha", headers=self.auth_headers()),
            (200,),
            "GET /api/mc/search",
        )
        expect(isinstance(results, (dict, list)), "search payload unexpected shape")

        export_resp = self.client.get("/api/mc/export", headers=self.auth_headers())
        expect(export_resp.status_code == 200, f"GET /api/mc/export returned {export_resp.status_code}")
        export_text = export_resp.text
        expect(self.token not in export_text, "session token leaked in /api/mc/export")
        expect(self.agent_token not in export_text, "agent token leaked in /api/mc/export")

        # Settings roundtrip.
        before = expect_status(
            self.client.get("/api/mc/settings", headers=self.auth_headers()), (200,), "GET /api/mc/settings"
        )
        patched = expect_status(
            self.client.patch(
                "/api/mc/settings",
                json={"instance_name": "Verifier Instance", "timezone": "UTC"},
                headers=self.auth_headers(),
            ),
            (200,),
            "PATCH /api/mc/settings",
        )
        expect(patched.get("instance_name") == "Verifier Instance", "settings patch did not return updated instance_name")
        reread = expect_status(
            self.client.get("/api/mc/settings", headers=self.auth_headers()), (200,), "GET settings after patch"
        )
        expect(reread.get("instance_name") == "Verifier Instance" and reread.get("timezone") == "UTC", "settings changes not persisted")
        settings_serialized = json.dumps(reread)
        for forbidden in (self.token, self.agent_token, HOSTING_SECRET_MARKER):
            expect(forbidden not in settings_serialized, "secret leaked in settings payload")
        # Restore original instance name to avoid surprising pre-configured instances.
        if isinstance(before.get("instance_name"), str):
            self.client.patch(
                "/api/mc/settings",
                json={"instance_name": before["instance_name"]},
                headers=self.auth_headers(),
            )

    # -- i: MCP --------------------------------------------------------------
    def step_i_mcp(self) -> None:
        unauth = self.client.post(
            "/api/mc/mcp", json={"jsonrpc": "2.0", "id": 0, "method": "tools/list"}
        )
        expect(unauth.status_code in (401, 403), f"unauthenticated MCP returned {unauth.status_code}")

        listed = expect_status(
            self.client.post(
                "/api/mc/mcp",
                json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
                headers=self.auth_headers(),
            ),
            (200,),
            "MCP tools/list",
        )
        tools = listed.get("result", {}).get("tools", [])
        expect(isinstance(tools, list) and len(tools) > 0, f"MCP tools/list returned no tools: {listed}")
        names = {t.get("name") for t in tools}
        expect("list_projects" in names, f"MCP tools/list missing list_projects: {names}")

        called = expect_status(
            self.client.post(
                "/api/mc/mcp",
                json={
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/call",
                    "params": {"name": "list_projects", "arguments": {}},
                },
                headers=self.auth_headers(),
            ),
            (200,),
            "MCP tools/call list_projects",
        )
        expect("error" not in called, f"MCP tools/call returned JSON-RPC error: {called}")
        expect("result" in called, f"MCP tools/call missing result: {called}")

    # -- j: rotate & revoke tokens ------------------------------------------
    def step_j_rotate_revoke(self) -> None:
        rotated = expect_status(
            self.client.post(
                f"/api/mc/agents/{self.agent_id}/tokens/{self.agent_token_id}/rotate",
                headers=self.auth_headers(),
            ),
            (200, 201),
            "POST rotate agent token",
        )
        new_token = rotated.get("token")
        expect(isinstance(new_token, str) and new_token and new_token != self.agent_token, "rotate did not issue a fresh token")
        rotated_token_id = rotated.get("id", self.agent_token_id)

        old_auth = self.client.get(
            "/api/mc/tasks?limit=5", headers=self.auth_headers(self.agent_token)
        )
        expect(old_auth.status_code in (401, 403), f"old token still accepted after rotation: {old_auth.status_code}")
        new_auth = self.client.get(
            "/api/mc/tasks?limit=5", headers=self.auth_headers(new_token)
        )
        expect(new_auth.status_code == 200, f"rotated token rejected: {new_auth.status_code}")

        revoke = self.client.delete(
            f"/api/mc/agents/{self.agent_id}/tokens/{rotated_token_id}",
            headers=self.auth_headers(),
        )
        expect(revoke.status_code in (200, 204), f"revoke token returned {revoke.status_code}")
        revoked_auth = self.client.get(
            "/api/mc/tasks?limit=5", headers=self.auth_headers(new_token)
        )
        expect(revoked_auth.status_code in (401, 403), f"revoked token still accepted: {revoked_auth.status_code}")

    # -- optional new features: directives + SSE ----------------------------
    def step_k_directives(self) -> None:
        created = expect_status(
            self.client.post(
                "/api/mc/directives",
                json={"agent_id": self.agent_id, "body": "Verify directive delivery"},
                headers=self.auth_headers(),
            ),
            (201,),
            "POST /api/mc/directives",
        )
        did = created.get("id")
        expect(created.get("status") == "pending", f"new directive status was {created.get('status')!r}, expected 'pending'")

        listed = expect_status(
            self.client.get(
                "/api/mc/directives", params={"agent_id": self.agent_id}, headers=self.auth_headers()
            ),
            (200,),
            "GET /api/mc/directives",
        )
        expect(did in [d.get("id") for d in items_of(listed)], "created directive id missing from list")

        acked = expect_status(
            self.client.post(f"/api/mc/directives/{did}/ack", headers=self.auth_headers()),
            (200,),
            "POST directive ack",
        )
        expect(acked.get("status") == "acknowledged", f"directive status after ack was {acked.get('status')!r}")

        completed = expect_status(
            self.client.post(
                f"/api/mc/directives/{did}/complete",
                json={"result": "ok"},
                headers=self.auth_headers(),
            ),
            (200,),
            "POST directive complete",
        )
        expect(completed.get("status") == "completed", f"directive status after complete was {completed.get('status')!r}")

    def step_l_sse_stream(self) -> None:
        base_url = self.base_url
        auth = self.auth_headers()
        stop_event = threading.Event()
        post_error: list[str] = []

        # Use a dedicated short-lived client for the stream so closing it never
        # interferes with requests on the main client.
        stream_client = httpx.Client(base_url=base_url, timeout=httpx.Timeout(10.0, read=6.0))
        posted = {"done": False}
        saw_connected = False

        try:
            with stream_client.stream("GET", "/api/mc/events/stream", headers=auth) as response:
                expect(response.status_code == 200, f"SSE stream returned HTTP {response.status_code}")
                content_type = response.headers.get("content-type", "")
                expect("text/event-stream" in content_type, f"SSE content-type was {content_type!r}")

                first_buffer = ""
                deadline = time.monotonic() + 3.0
                chunk_iter = response.iter_text()

                def pump_post() -> None:
                    try:
                        time.sleep(0.2)
                        resp = httpx.post(
                            f"{base_url}/api/mc/messages",
                            json={"body": "SSE message.created trigger", "agent_id": self.agent_id},
                            headers=auth,
                            timeout=5.0,
                        )
                        if resp.status_code not in (200, 201):
                            post_error.append(f"trigger POST returned {resp.status_code}")
                        posted["done"] = True
                    except Exception as exc:  # noqa: BLE001
                        post_error.append(str(exc))

                poster = threading.Thread(target=pump_post, daemon=True)
                poster.start()

                saw_message_event = False
                buffer = ""
                end_deadline = time.monotonic() + 8.0
                while time.monotonic() < end_deadline and not stop_event.is_set():
                    try:
                        chunk = next(chunk_iter)
                    except StopIteration:
                        break
                    except httpx.ReadTimeout:
                        break
                    now = time.monotonic()
                    if now <= deadline and not saw_connected:
                        first_buffer += chunk
                        if ": connected" in first_buffer or "event:" in first_buffer or "data:" in first_buffer:
                            saw_connected = True
                    buffer += chunk
                    if "message.created" in buffer:
                        saw_message_event = True
                        break
                poster.join(timeout=2.0)
                if post_error:
                    raise StepFailure(f"SSE trigger POST failed: {post_error[0]}")
                expect(saw_message_event, "SSE stream did not deliver a message.created event within timeout")
        finally:
            stop_event.set()
            stream_client.close()


def wait_for_health(client: httpx.Client, deadline_seconds: float = 15.0, proc: Optional[subprocess.Popen] = None) -> None:
    deadline = time.monotonic() + deadline_seconds
    last_error = ""
    while time.monotonic() < deadline:
        if proc is not None and proc.poll() is not None:
            raise RuntimeError(f"uvicorn exited early with code {proc.returncode}")
        try:
            resp = client.get("/api/health", timeout=1.0)
            if resp.status_code == 200:
                return
            last_error = f"HTTP {resp.status_code}"
        except Exception as exc:  # noqa: BLE001
            last_error = str(exc)
        time.sleep(0.1)
    raise RuntimeError(f"API did not become healthy within {deadline_seconds}s ({last_error})")


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base-url", default=None, help="Connect to an already running API instead of spawning uvicorn")
    parser.add_argument("--skip-new-features", action="store_true", help="Skip directives and SSE stream checks (pre-merge)")
    parser.add_argument("--python", default=DEFAULT_PYTHON if Path(DEFAULT_PYTHON).exists() else sys.executable, help="Python interpreter for uvicorn")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Port for spawned uvicorn (default {DEFAULT_PORT})")
    return parser.parse_args(argv)


def main(argv: Optional[list[str]] = None) -> int:
    args = parse_args(argv)
    proc: Optional[subprocess.Popen] = None
    tmp_dir: Optional[str] = None
    logs_path: Optional[Path] = None

    if args.base_url:
        base_url = args.base_url.rstrip("/")
        # If connecting to a pre-initialized server we can't assume setup is open;
        # Runner handles setup_required=False via login credentials above.
        try:
            with httpx.Client(base_url=base_url, timeout=2.0) as probe:
                health = probe.get("/api/health")
                if health.status_code != 200:
                    print(f"[FAIL] --base-url {base_url} health returned {health.status_code}", flush=True)
                    return 1
        except Exception as exc:  # noqa: BLE001
            print(f"[FAIL] --base-url {base_url} unreachable: {exc}", flush=True)
            return 1
    else:
        tmp_dir = tempfile.mkdtemp(prefix="fmc-verify-")
        data_dir = Path(tmp_dir)
        logs_path = data_dir / "uvicorn.log"
        env = {k: v for k, v in os.environ.items() if k not in ("DATABASE_URL", "FMC_DATABASE_URL")}
        env["FMC_DATA_DIR"] = str(data_dir)
        env["DATABASE_URL"] = f"sqlite:///{data_dir / 'mc.sqlite3'}"
        env["PYTHONPATH"] = str(API_DIR) + (os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else "")
        env["PYTHONUNBUFFERED"] = "1"
        base_url = f"http://127.0.0.1:{args.port}"
        log_file = open(logs_path, "wb")
        try:
            proc = subprocess.Popen(
                [args.python, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(args.port)],
                cwd=str(API_DIR),
                env=env,
                stdout=log_file,
                stderr=subprocess.STDOUT,
            )
            log_file.close()
            with httpx.Client(base_url=base_url, timeout=2.0) as health_client:
                try:
                    wait_for_health(health_client, 15.0, proc)
                except Exception as exc:
                    print(f"[FAIL] health wait: {exc}", flush=True)
                    if logs_path.exists():
                        print(logs_path.read_text(errors="replace")[-2000:], flush=True)
                    return 1
        except Exception:
            log_file.close()
            raise

    runner = Runner(base_url, args.skip_new_features)
    try:
        steps: list[tuple[str, Callable[[], None]]] = [
            ("a: health, setup, auth/me & auth required", runner.step_a_health_auth),
            ("b: project create/list/get/patch", runner.step_b_projects),
            ("c: agent register, issue token, auth & scope boundary", runner.step_c_agents_tokens),
            ("d: operator->agent direct chat", runner.step_d_direct_chat),
            ("e: task create, status transitions & task comment", runner.step_e_tasks),
            ("f: approval create/decide/note/409 & audit trail", runner.step_f_approvals_audit),
            ("g: usage event recorded in summary", runner.step_g_usage),
            ("h: overview, notifications, search, redacted export, settings roundtrip", runner.step_h_misc_and_settings),
            ("i: MCP JSON-RPC auth, tools/list & read-only tools/call", runner.step_i_mcp),
            ("j: token rotate invalidates old, revoke invalidates new", runner.step_j_rotate_revoke),
        ]
        if not args.skip_new_features:
            steps.append(("directives create/list/ack/complete", runner.step_k_directives))
            steps.append(("SSE /api/mc/events/stream connected + message.created", runner.step_l_sse_stream))

        for title, fn in steps:
            runner.run_step(title, fn)
    finally:
        runner.client.close()
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5.0)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5.0)
        if tmp_dir is not None:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    print(f"\nSummary: {len(runner.passes)} passed, {len(runner.failures)} failed (skip_new_features={args.skip_new_features})", flush=True)
    if runner.failures:
        for label, message in runner.failures:
            print(f"  FAILED: {label} — {message}", flush=True)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
