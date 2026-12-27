"""Heartbeat + poll loop that turns a local process into a Mission Control agent."""
from __future__ import annotations

import logging
import os
import re
import subprocess
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Mapping, Optional, Tuple

from .client import ApiError, MissionControlClient
from .config import AgentConfig, ConfigError
from .handlers import BaseHandler, HandlerError, HandlerResult, build_handler
from .push import PushListener

MAX_TRACKED_IDS = 2000
MAX_RESULT_CHARS = 8000
CACHE_TTL_SECONDS = 60.0
GIT_REPORT_INTERVAL_SECONDS = 60.0
REFUSAL_REPORT_INTERVAL_SECONDS = 300.0


class AgentAuthError(RuntimeError):
    """Mission Control rejected the agent credentials (HTTP 401/403)."""


@dataclass
class CycleResult:
    """What happened during a single heartbeat/poll cycle."""

    heartbeat_ok: bool = False
    messages_handled: int = 0
    tasks_handled: int = 0
    approvals_requested: int = 0
    directives_handled: int = 0


def iso_now(offset_ms: int = 0) -> str:
    """Current UTC time as ISO-8601 with millisecond precision and ``Z`` suffix."""
    moment = datetime.now(timezone.utc) + timedelta(milliseconds=offset_ms)
    return _iso(moment)


def _iso(moment: datetime) -> str:
    moment = moment.astimezone(timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + "%03dZ" % (moment.microsecond // 1000)


def rewind_iso(timestamp: str, ms: int = 1) -> str:
    """Move an ISO-8601 timestamp back by ``ms`` milliseconds (dedupe-safe cursor)."""
    if not isinstance(timestamp, str) or not timestamp:
        return timestamp
    raw = timestamp[:-1] + "+00:00" if timestamp.endswith("Z") else timestamp
    try:
        moment = datetime.fromisoformat(raw)
    except ValueError:
        return timestamp
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return _iso(moment - timedelta(milliseconds=ms))


def extract_items(data: Any) -> List[Dict[str, Any]]:
    """Accept both bare arrays and ``{items,total}`` list envelopes."""
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    if isinstance(data, dict):
        for key in ("items", "tasks", "messages", "agents", "approvals", "directives"):
            value = data.get(key)
            if isinstance(value, list):
                return [item for item in value if isinstance(item, dict)]
    return []


class AgentRuntime:
    """Executes the agent loop: heartbeat, answer chat, run assigned tasks."""

    def __init__(
        self,
        config: AgentConfig,
        client: Optional[MissionControlClient] = None,
        handler: Optional[BaseHandler] = None,
        transport: Any = None,
        sleep: Optional[Callable[[float], None]] = None,
        stop_event: Optional[threading.Event] = None,
        push_transport: Any = None,
    ) -> None:
        self.config = config
        self.log = logging.getLogger("fmc_agent.runtime")
        self.client = client or MissionControlClient(
            api_url=config.api_url,
            token=config.token,
            timeout=config.request_timeout,
            get_retries=config.retries,
            retry_backoff=config.retry_backoff,
        )
        self.handler = handler if handler is not None else build_handler(config, transport=transport)
        self._sleep = sleep
        self._stop = stop_event if stop_event is not None else threading.Event()
        self.agent_id: Optional[str] = config.agent_id
        self._identity_checked = False
        self._seen_message_ids: "OrderedDict[str, None]" = OrderedDict()
        self._handled_task_ids: "OrderedDict[str, None]" = OrderedDict()
        self._cursor_initialized = False
        self._after: Optional[str] = None
        self._heartbeat_warned = False
        self._wake_event = threading.Event()
        self._push_transport = push_transport
        self._push_listener: Optional[PushListener] = None
        self._attempted_directive_ids: "OrderedDict[str, None]" = OrderedDict()
        self._run_events_supported = True
        self._memory_cache: Dict[str, Tuple[float, str]] = {}
        self._policy_cache: Dict[Tuple[str, str], Tuple[float, Dict[str, Any]]] = {}
        self._refusal_last_posted: Dict[str, float] = {}
        self._known_project_ids: "OrderedDict[str, None]" = OrderedDict()
        self._last_git_report: Dict[str, float] = {}

    # -- lifecycle -------------------------------------------------------
    def stop(self) -> None:
        """Request a graceful shutdown (interrupts the poll wait)."""
        self._stop.set()
        self._wake_event.set()
        listener = self._push_listener
        if listener is not None:
            listener.request_stop()

    def _start_push(self) -> None:
        if self._push_listener is not None or self._stop.is_set():
            return
        if not self.config.push_enabled or not self.agent_id or not self.config.token:
            return
        try:
            listener = PushListener(
                self.config.api_url,
                self.agent_id,
                self.config.token,
                wake_event=self._wake_event,
                stop_event=self._stop,
                reconnect_max_seconds=getattr(
                    self.config, "push_reconnect_max_seconds", 30.0
                ),
                transport=self._push_transport,
            )
            self._push_listener = listener
            listener.start()
        except Exception as exc:  # noqa: BLE001 - push must never kill polling
            self.log.debug("could not start push listener: %s", type(exc).__name__)
            self._push_listener = None

    def _stop_push(self) -> None:
        listener = self._push_listener
        self._push_listener = None
        if listener is not None:
            try:
                listener.stop(join_timeout=1.5)
            except Exception:  # noqa: BLE001
                pass

    def close(self) -> None:
        self._stop_push()
        try:
            self.client.close()
        finally:
            closer = getattr(self.handler, "close", None)
            if callable(closer):
                closer()

    def _wait(self, delay: float) -> None:
        if delay <= 0:
            return
        if self._sleep is not None:
            self._sleep(delay)
        else:
            # Wake immediately on push events or stop(); still time out after
            # poll_interval so polling continues even when SSE is silent/down.
            self._wake_event.wait(timeout=delay)
            self._wake_event.clear()

    @staticmethod
    def _remember(store: "OrderedDict[str, None]", key: str) -> None:
        store[key] = None
        while len(store) > MAX_TRACKED_IDS:
            store.popitem(last=False)

    # -- tier telemetry / context helpers (all best-effort) ----------------
    def _remember_project(self, project_id: Any) -> None:
        if project_id:
            pid = str(project_id)
            self._remember(self._known_project_ids, pid)
            while len(self._known_project_ids) > 100:
                self._known_project_ids.popitem(last=False)

    @staticmethod
    def _is_scope_denied(exc: ApiError) -> bool:
        return exc.status == 403 and (not exc.is_auth or "scope" in str(exc.detail or "").lower())

    def _post_refusal_safe(self, action: str, exc: ApiError) -> None:
        if exc.status == 401 or (exc.status == 403 and exc.is_auth and "scope" not in str(exc.detail or "").lower()):
            return
        now = time.monotonic()
        last = self._refusal_last_posted.get(action)
        if last is not None and now - last < REFUSAL_REPORT_INTERVAL_SECONDS:
            return
        # Rate-limit locally even when the endpoint is absent or failing.
        self._refusal_last_posted[action] = now
        poster = getattr(self.client, "post_refusal", None)
        if not callable(poster):
            return
        detail = self._scrub_secrets(str(exc.detail or "Scope denied"))[:1000]
        try:
            poster({"action": action[:120], "reason": "scope_denied", "detail": detail})
        except Exception as post_exc:  # noqa: BLE001 - refusals must never break polling
            self.log.debug("could not record refusal for %s: %s", action, type(post_exc).__name__)

    def _memory_context_for(self, project_id: Any) -> str:
        if not getattr(self.config, "memory_context_enabled", True):
            return ""
        pid = str(project_id) if project_id else None
        cache_key = pid if pid is not None else "__global__"
        now = time.monotonic()
        cached = self._memory_cache.get(cache_key)
        if cached is not None and now - cached[0] < CACHE_TTL_SECONDS:
            return cached[1]
        getter = getattr(self.client, "get_memory_context", None)
        if not callable(getter):
            return ""
        text = ""
        try:
            data = getter(pid)
            if isinstance(data, dict) and isinstance(data.get("context_text"), str):
                text = data["context_text"][:8000]
        except ApiError as exc:
            self.log.debug("memory context unavailable for project %s (HTTP %s)", cache_key, exc.status)
        except Exception as exc:  # noqa: BLE001 - context lookup must never break work
            self.log.debug("memory context lookup failed for project %s: %s", cache_key, type(exc).__name__)
        self._memory_cache[cache_key] = (now, text)
        return text

    def _with_memory_context(self, item: Mapping[str, Any]) -> Dict[str, Any]:
        payload = dict(item)
        context_text = self._memory_context_for(item.get("project_id"))
        if context_text.strip():
            payload["memory_context"] = context_text
        return payload

    def _policy_metadata(self, project_id: Any) -> Dict[str, Any]:
        if not project_id:
            return {}
        pid = str(project_id)
        role = str(getattr(self.config, "role", None) or "worker")
        key = (pid, role)
        now = time.monotonic()
        cached = self._policy_cache.get(key)
        policy: Dict[str, Any] = {}
        if cached is not None and now - cached[0] < CACHE_TTL_SECONDS:
            policy = cached[1]
        else:
            getter = getattr(self.client, "get_effective_model_policy", None)
            if callable(getter):
                try:
                    fetched = getter(pid, role=role, agent_id=self.agent_id)
                    if isinstance(fetched, dict):
                        policy = fetched
                except ApiError as exc:
                    self.log.debug("model policy unavailable for project %s (HTTP %s)", pid, exc.status)
                except Exception as exc:  # noqa: BLE001 - policy lookup must be non-fatal
                    self.log.debug("model policy lookup failed for project %s: %s", pid, type(exc).__name__)
            self._policy_cache[key] = (now, policy)
        metadata: Dict[str, Any] = {}
        for source_key, target_key in (("source", "policy_source"), ("provider", "provider"), ("model", "model")):
            value = policy.get(source_key)
            if isinstance(value, str) and value.strip():
                metadata[target_key] = value[:200]
        return metadata

    @staticmethod
    def _usage_int(usage: Mapping[str, Any], *keys: str) -> int:
        for key in keys:
            value = usage.get(key)
            if value is not None:
                try:
                    return max(0, int(value))
                except (TypeError, ValueError):
                    return 0
        return 0

    def _post_run_event_safe(
        self,
        task_id: str,
        event_type: str,
        body: str = "",
        metadata: Optional[Dict[str, Any]] = None,
        usage: Optional[Dict[str, Any]] = None,
    ) -> bool:
        if not getattr(self.config, "run_events_enabled", True) or not self._run_events_supported:
            return False
        poster = getattr(self.client, "post_run_event", None)
        if not callable(poster):
            self._run_events_supported = False
            return False
        payload: Dict[str, Any] = {
            "event_type": event_type,
            "body": self._scrub_secrets(str(body or ""), limit=4000),
            "metadata": dict(metadata or {}),
        }
        if isinstance(usage, dict) and usage:
            payload["tokens_in"] = self._usage_int(usage, "tokens_in", "prompt_tokens", "input_tokens")
            payload["tokens_out"] = self._usage_int(usage, "tokens_out", "completion_tokens", "output_tokens")
            if usage.get("cost_usd") is not None:
                try:
                    payload["cost_usd"] = max(0.0, float(usage["cost_usd"]))
                except (TypeError, ValueError):
                    pass
        try:
            poster(task_id, payload)
            return True
        except ApiError as exc:
            detail_text = str(getattr(exc, "detail", "") or "").strip().lower()
            task_not_found = detail_text in ("task not found", "project not found")
            if exc.status == 405 or (exc.is_not_found and not task_not_found):
                self._run_events_supported = False
                self.log.debug("run-events route unavailable; disabling run events for this session")
            else:
                self.log.debug("could not post %s run event for task %s (HTTP %s)", event_type, task_id, exc.status)
            return False
        except Exception as exc:  # noqa: BLE001 - telemetry must never break the task loop
            self.log.debug("unexpected run-event failure for task %s: %s", task_id, type(exc).__name__)
            return False

    @staticmethod
    def _run_git(repo_path: str, args: List[str]) -> Optional[str]:
        try:
            completed = subprocess.run(
                ["git", "-C", repo_path] + args,
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
                shell=False,
            )
        except (OSError, subprocess.SubprocessError):
            return None
        if completed.returncode != 0:
            return None
        return (completed.stdout or "").strip()

    def _maybe_report_git(self) -> None:
        if not getattr(self.config, "report_git", False):
            return
        poster = getattr(self.client, "report_git", None)
        if not callable(poster):
            return
        repo_path = getattr(self.config, "git_repo_path", None) or os.getcwd()
        now = time.monotonic()
        due_projects = [
            pid for pid in list(self._known_project_ids)
            if not (self._last_git_report.get(pid) is not None and now - self._last_git_report[pid] < GIT_REPORT_INTERVAL_SECONDS)
        ]
        if not due_projects:
            return
        branch = self._run_git(repo_path, ["rev-parse", "--abbrev-ref", "HEAD"])
        if branch is None:
            # Missing git binary or not a repository: skip quietly.
            for pid in due_projects:
                self._last_git_report[pid] = now
            return
        commit_sha = self._run_git(repo_path, ["rev-parse", "HEAD"])
        if commit_sha is not None and not (
            7 <= len(commit_sha) <= 64 and all(c in "0123456789abcdefABCDEF" for c in commit_sha)
        ):
            commit_sha = None
        porcelain = self._run_git(repo_path, ["status", "--porcelain", "-uno"])
        untracked = porcelain if porcelain else None
        if not untracked:
            untracked = self._run_git(repo_path, ["ls-files", "--others", "--exclude-standard", "-z"])
        payload: Dict[str, Any] = {
            "branch": branch[:200],
            "dirty": (bool(porcelain) or bool(untracked)) if (porcelain is not None or untracked is not None) else None,
        }
        if commit_sha:
            payload["commit_sha"] = commit_sha
        for pid in due_projects:
            self._last_git_report[pid] = now
            try:
                poster(pid, payload)
            except ApiError as exc:
                if exc.is_not_found:
                    self.log.debug("no git binding configured for project %s", pid)
                else:
                    self.log.debug("git report for project %s failed (HTTP %s)", pid, exc.status)
            except Exception as exc:  # noqa: BLE001 - git reporting must never break loop
                self.log.debug("git report for project %s failed: %s", pid, type(exc).__name__)

    # -- identity --------------------------------------------------------
    def _ensure_identity(self) -> None:
        if not self.config.token:
            raise ConfigError(
                "agent token is missing: run `fmc agent enroll` or set FMC_AGENT_TOKEN"
            )
        if self.agent_id:
            return
        if self._identity_checked:
            raise ConfigError("agent_id is not configured: set FMC_AGENT_ID or run `fmc agent enroll`")
        self._identity_checked = True
        try:
            data = self.client.request_json("GET", "/api/mc/agents/me")
        except ApiError as exc:
            if exc.is_auth:
                raise AgentAuthError(self._auth_message(exc.status))
            raise ConfigError(
                "agent_id is not configured: add it to the agent config, set FMC_AGENT_ID, "
                "or run `fmc agent enroll`"
            )
        agent = data.get("agent") if isinstance(data, dict) and isinstance(data.get("agent"), dict) else data
        found = agent.get("id") if isinstance(agent, dict) else None
        if not found:
            raise ConfigError("could not determine agent id from /api/mc/agents/me; set FMC_AGENT_ID")
        self.agent_id = str(found)

    @staticmethod
    def _auth_message(status: Optional[int]) -> str:
        return (
            "Mission Control rejected the agent token (HTTP %s). "
            "Re-run `fmc agent enroll` or update FMC_AGENT_TOKEN." % status
        )

    # -- heartbeat -------------------------------------------------------
    def heartbeat(self) -> bool:
        """Touch the agent record. Missing heartbeat route is non-fatal."""
        self._ensure_identity()
        assert self.agent_id is not None
        try:
            self.client.heartbeat(self.agent_id, {"status": "online"})
            self._heartbeat_warned = False
            return True
        except ApiError as exc:
            if exc.is_auth:
                raise
            if exc.is_not_found:
                if not self._heartbeat_warned:
                    self.log.warning(
                        "heartbeat endpoint unavailable (HTTP %s); continuing in polling mode", exc.status
                    )
                    self._heartbeat_warned = True
                try:
                    self.client.get_agent(self.agent_id)
                except ApiError as lookup_exc:
                    if lookup_exc.is_auth:
                        raise
                    self.log.debug("agent lookup during heartbeat fallback failed: %s", lookup_exc)
                return False
            raise

    # -- chat messages ---------------------------------------------------
    def _init_cursor(self) -> None:
        if self._cursor_initialized:
            return
        self._cursor_initialized = True
        if self.config.process_backlog:
            self._after = None
        else:
            # Only answer messages created after startup.
            self._after = iso_now()

    def _should_answer(self, message: Mapping[str, Any]) -> bool:
        body = message.get("body")
        if not isinstance(body, str) or not body.strip():
            return False
        sender_type = str(message.get("sender_type") or "user").lower()
        if sender_type in ("agent", "system"):
            return False
        sender_id = message.get("sender_id")
        if sender_id is not None and self.agent_id is not None and str(sender_id) == str(self.agent_id):
            return False
        return True

    def poll_messages(self) -> int:
        """Answer new chat messages. Returns the number of replies posted."""
        self._ensure_identity()
        self._init_cursor()
        params: Dict[str, Any] = {
            "agent_id": self.agent_id,
            "limit": int(self.config.message_page_limit),
        }
        if self._after:
            params["after"] = self._after
        try:
            raw_messages = self.client.list_messages(params)
        except ApiError as exc:
            if self._is_scope_denied(exc):
                self._post_refusal_safe("poll_messages", exc)
                return 0
            raise
        items = extract_items(raw_messages)
        for message in items:
            self._remember_project(message.get("project_id"))
        handled = 0
        newest: Optional[str] = None
        for message in items:
            created_at = message.get("created_at")
            if isinstance(created_at, str) and (newest is None or created_at > newest):
                newest = created_at
            message_id = message.get("id")
            if message_id is not None:
                key = str(message_id)
                if key in self._seen_message_ids:
                    continue
                self._remember(self._seen_message_ids, key)
            if not self._should_answer(message):
                continue
            if self._handle_message(message):
                handled += 1
        if newest and (self._after is None or newest > self._after):
            # Rewind slightly so messages sharing the newest timestamp are not missed.
            self._after = rewind_iso(newest, 1)
        return handled

    def _handle_message(self, message: Mapping[str, Any]) -> bool:
        message_id = message.get("id")
        try:
            result = self.handler.handle_message(self._with_memory_context(message), self.config)
        except HandlerError as exc:
            self.log.warning("handler failed for message %s: %s", message_id, exc)
            return False
        except Exception as exc:  # noqa: BLE001 - handler isolation
            self.log.error("unexpected handler error for message %s: %s", message_id, type(exc).__name__)
            return False

        text = (result.text or "").strip()
        approval = result.approval
        if not text and not approval:
            self.log.warning("handler returned an empty reply for message %s", message_id)
            return False

        if approval:
            try:
                self._request_approval(
                    approval.get("title"),
                    approval.get("description"),
                    project_id=message.get("project_id"),
                    task_id=message.get("task_id"),
                )
            except ApiError as exc:
                if exc.is_auth:
                    raise
                self.log.warning("could not create approval for message %s: %s", message_id, exc)

        if text:
            payload: Dict[str, Any] = {"body": text}
            if message.get("project_id"):
                payload["project_id"] = message["project_id"]
            if message.get("task_id"):
                payload["task_id"] = message["task_id"]
            if "project_id" not in payload and "task_id" not in payload:
                payload["agent_id"] = self.agent_id
            elif not message.get("task_id") and str(message.get("agent_id") or "") == str(self.agent_id):
                # Project-scoped direct message: keep reply addressed to this
                # agent thread instead of turning it into a project broadcast.
                payload["agent_id"] = self.agent_id
            try:
                self.client.post_message(payload)
            except ApiError as exc:
                if exc.is_auth:
                    raise
                self.log.warning("failed to post reply to message %s: %s", message_id, exc)
                return False
        self._post_usage(result.usage, message)
        self.log.info("answered message %s", message_id)
        return True

    # -- tasks -----------------------------------------------------------
    def _claim_unassigned_next(self) -> Optional[Dict[str, Any]]:
        try:
            claimed = self.client.claim_next_task(None)
        except ApiError as exc:
            if self._is_scope_denied(exc):
                self._post_refusal_safe("claim_next_task", exc)
            return None
        except Exception:
            return None
        return claimed if isinstance(claimed, dict) and claimed.get("id") else None

    def poll_tasks(self) -> Tuple[int, int]:
        """Run queued tasks assigned to this agent.

        Returns ``(tasks_handled, approvals_requested)``.
        """
        self._ensure_identity()
        params = {
            "assignee_agent_id": self.agent_id,
            "status": "queued",
            "limit": int(self.config.task_page_limit),
        }
        try:
            raw_tasks = self.client.list_tasks(params)
        except ApiError as exc:
            if self._is_scope_denied(exc):
                self._post_refusal_safe("poll_tasks", exc)
                return 0, 0
            raise
        items = extract_items(raw_tasks)
        for task in items:
            self._remember_project(task.get("project_id"))
        candidates: List[Dict[str, Any]] = []
        for task in items:
            task_id = task.get("id")
            if not task_id or str(task_id) in self._handled_task_ids:
                continue
            if self.agent_id is not None and str(task.get("assignee_agent_id")) != str(self.agent_id):
                continue
            if str(task.get("status") or "").lower() != "queued":
                continue
            candidates.append(task)
        prio_rank = {"urgent": 0, "high": 1, "normal": 2, "low": 3}
        candidates.sort(key=lambda item: (prio_rank.get(str(item.get("priority") or "normal"), 2), str(item.get("created_at") or "")))
        handled = 0
        approvals = 0
        for task in candidates[: int(self.config.max_tasks_per_cycle)]:
            outcome = self._handle_task(task)
            if outcome in ("done", "failed"):
                handled += 1
            elif outcome == "approval":
                handled += 1
                approvals += 1
        if getattr(self.config, "auto_claim_unassigned", False):
            while handled < int(self.config.max_tasks_per_cycle):
                claimed = self._claim_unassigned_next()
                if not claimed:
                    break
                outcome = self._handle_task(claimed)
                if outcome in ("done", "failed"):
                    handled += 1
                elif outcome == "approval":
                    handled += 1
                    approvals += 1
                else:
                    break

        return handled, approvals

    def _handle_task(self, task: Dict[str, Any]) -> Optional[str]:
        task_id = str(task["id"])
        title = str(task.get("title") or "task").strip() or "task"

        try:
            self.client.update_task(task_id, {"status": "in_progress"})
        except ApiError as exc:
            if exc.is_auth:
                raise
            self.log.warning("could not claim task %s: %s", task_id, exc)
            return None
        self._remember(self._handled_task_ids, task_id)

        if self.config.require_approval_for_tasks:
            description = "Agent %s requests approval before running task %s.\n\n%s" % (
                self.config.name,
                task_id,
                str(task.get("description") or "").strip(),
            )
            try:
                approval = self._request_approval(
                    "Approve task: %s" % title,
                    description,
                    project_id=task.get("project_id"),
                    task_id=task_id,
                )
            except ApiError as exc:
                if exc.is_auth:
                    raise
                self._finish_task(task_id, "failed", "Could not request approval: %s" % exc.detail)
                return "failed"
            suffix = ""
            if isinstance(approval, dict) and approval.get("id"):
                suffix = " (approval %s)" % approval.get("id")
            self._finish_task(task_id, "blocked", "Approval requested: %s%s" % (title, suffix))
            return "approval"

        policy_meta = self._policy_metadata(task.get("project_id"))
        self._post_run_event_safe(task_id, "started", body="Started: %s" % title, metadata=policy_meta)

        setter = getattr(self.handler, "set_progress_callback", None)
        if callable(setter):
            try:
                setter(lambda line: self._post_run_event_safe(task_id, "output", str(line)))
            except Exception:
                pass
        try:
            result = self.handler.handle_task(self._with_memory_context(task), self.config)
            if callable(setter):
                try:
                    setter(None)
                except Exception:
                    pass
        except HandlerError as exc:
            self.log.warning("handler failed for task %s: %s", task_id, exc)
            self._post_run_event_safe(
                task_id,
                "error",
                body="Agent error: %s" % exc,
                metadata=policy_meta,
            )
            self._finish_task(task_id, "failed", "Agent error: %s" % exc)
            return "failed"
        except Exception as exc:  # noqa: BLE001 - handler isolation
            self.log.error("unexpected handler error for task %s: %s", task_id, type(exc).__name__)
            self._post_run_event_safe(
                task_id,
                "error",
                body="Agent error: %s" % type(exc).__name__,
                metadata=policy_meta,
            )
            self._finish_task(task_id, "failed", "Agent error: %s" % type(exc).__name__)
            return "failed"

        summary_text = (result.text or "").strip()
        self._post_run_event_safe(
            task_id,
            "progress",
            body=summary_text[:1000] or "Handler finished",
            metadata=policy_meta,
            usage=result.usage,
        )

        if result.approval:
            try:
                approval = self._request_approval(
                    result.approval.get("title"),
                    result.approval.get("description"),
                    project_id=task.get("project_id"),
                    task_id=task_id,
                )
            except ApiError as exc:
                if exc.is_auth:
                    raise
                self._finish_task(task_id, "failed", "Could not request approval: %s" % exc.detail)
                return "failed"
            approval_title = result.approval.get("title") or "Approval requested"
            if isinstance(approval, dict) and approval.get("title"):
                approval_title = approval["title"]
            suffix = ""
            if isinstance(approval, dict) and approval.get("id"):
                suffix = " (approval %s)" % approval.get("id")
            self._finish_task(task_id, "blocked", "Approval requested: %s%s" % (approval_title, suffix))
            self._post_usage(result.usage, task)
            return "approval"

        text = (result.text or "").strip() or "Done."
        finished = self._finish_task(task_id, "done", text)
        self._post_usage(result.usage, task)
        if finished:
            self._post_run_event_safe(
                task_id,
                "completed",
                body=text[:1000],
                metadata=policy_meta,
                usage=result.usage,
            )
        return "done"

    def _finish_task(self, task_id: str, status: str, result_text: str) -> bool:
        result_text = (result_text or "").strip()[:MAX_RESULT_CHARS]
        try:
            self.client.update_task(task_id, {"status": status, "result": result_text})
        except ApiError as exc:
            if exc.is_auth:
                raise
            self.log.warning("could not update task %s: %s", task_id, exc)
            return False
        label = {"done": "Result", "failed": "Error", "blocked": "Status"}.get(status, "Update")
        try:
            self.client.post_task_message(task_id, "%s: %s" % (label, result_text))
        except ApiError as exc:
            if exc.is_auth:
                raise
            self.log.warning("could not post comment on task %s: %s", task_id, exc)
        self.log.info("task %s finished with status %s", task_id, status)
        return True

    # -- approvals / usage ----------------------------------------------
    def _request_approval(
        self,
        title: Optional[str],
        description: Optional[str],
        project_id: Any = None,
        task_id: Any = None,
    ) -> Any:
        clean_title = " ".join(str(title or "Approval requested").split())[:200] or "Approval requested"
        clean_description = str(description or clean_title).strip()[:4000] or clean_title
        payload: Dict[str, Any] = {
            "title": clean_title,
            "description": clean_description,
            "requested_by": self.agent_id,
        }
        if project_id:
            payload["project_id"] = project_id
        if task_id:
            payload["task_id"] = task_id
        return self.client.create_approval(payload)

    def _post_usage(self, usage: Optional[Dict[str, Any]], source: Mapping[str, Any]) -> None:
        if not isinstance(usage, dict) or not usage:
            return
        try:
            tokens_in = int(usage.get("tokens_in", usage.get("prompt_tokens", 0)) or 0)
            tokens_out = int(usage.get("tokens_out", usage.get("completion_tokens", 0)) or 0)
        except (TypeError, ValueError):
            return
        payload: Dict[str, Any] = {
            "agent_id": self.agent_id,
            "model_provider": self.config.model.provider or "openai_compatible",
            "model_id": self.config.model.model or None,
            "tokens_in": tokens_in,
            "tokens_out": tokens_out,
        }
        if usage.get("total_tokens") is not None:
            try:
                payload["total_tokens"] = int(usage["total_tokens"])
            except (TypeError, ValueError):
                pass
        if usage.get("cost_usd") is not None:
            try:
                cost_val = float(usage["cost_usd"])
                if cost_val == cost_val and cost_val >= 0:
                    payload["cost_usd"] = cost_val
            except (TypeError, ValueError):
                pass
        if source.get("project_id"):
            payload["project_id"] = source["project_id"]
        if source.get("task_id"):
            payload["task_id"] = source["task_id"]
        try:
            self.client.post_usage_event(payload)
        except ApiError as exc:
            if exc.status == 403 and not source.get("project_id"):
                # Expected on direct-chat turns: server requires a project for usage.
                self.log.debug("direct-chat usage not recorded (project required): %s", exc)
            else:
                self.log.warning("usage event not recorded: %s", exc)

    # -- directives ------------------------------------------------------
    def poll_directives(self) -> int:
        """Acknowledge and execute pending directives addressed to this agent.

        Also resumes ``acknowledged`` directives that were acknowledged before a
        restart but never completed. Already-attempted ids are deduplicated in
        memory so a directive never executes twice across cycles.
        """
        self._ensure_identity()
        assert self.agent_id is not None
        collected: Dict[str, Dict[str, Any]] = {}
        for state in ("pending", "acknowledged"):
            try:
                data = self.client.list_directives(
                    {"agent_id": self.agent_id, "status": state, "limit": 100}
                )
            except ApiError as exc:
                if exc.is_not_found:
                    # Older Mission Control servers without directives support.
                    return 0
                if self._is_scope_denied(exc):
                    self._post_refusal_safe("poll_directives", exc)
                    continue
                if exc.is_auth:
                    raise
                self.log.warning("directive poll (%s) failed: %s", state, exc.detail)
                continue
            for item in extract_items(data):
                did = item.get("id")
                if not did:
                    continue
                owner = item.get("agent_id")
                if owner is not None and str(owner) != str(self.agent_id):
                    continue
                if str(item.get("status") or state) != state:
                    continue
                collected[str(did)] = item

        if not collected:
            return 0

        ordered = sorted(collected.values(), key=lambda d: str(d.get("created_at") or ""))
        handled = 0
        for directive in ordered:
            did = str(directive["id"])
            if did in self._attempted_directive_ids:
                continue
            if self._run_directive(directive):
                handled += 1
        return handled

    def _run_directive(self, directive: Dict[str, Any]) -> bool:
        did = str(directive["id"])
        body = str(directive.get("body") or "").strip()
        status_value = str(directive.get("status") or "pending")

        if status_value == "pending":
            try:
                self.client.ack_directive(did)
            except ApiError as exc:
                if exc.is_auth:
                    raise
                self.log.warning("could not acknowledge directive %s: %s", did, exc.detail)
                # Handler never ran; safe to retry acknowledgement next cycle.
                return False

        # Mark attempted BEFORE running the handler so handler failures or
        # completion-post failures never cause an infinite execution loop.
        self._remember(self._attempted_directive_ids, did)
        prompt_message: Dict[str, Any] = {
            "id": did,
            "directive_id": did,
            "body": "[DIRECTIVE] %s" % body,
            "agent_id": self.agent_id,
            "sender_type": "user",
        }
        if directive.get("project_id"):
            prompt_message["project_id"] = directive["project_id"]
            self._remember_project(directive.get("project_id"))

        result_text: Optional[str] = None
        try:
            result = self.handler.handle_message(self._with_memory_context(prompt_message), self.config)
            text = (result.text or "").strip()
            result_text = text or "Directive completed."
            self._post_usage(result.usage, directive)
        except HandlerError as exc:
            self.log.warning("directive handler failed for %s: %s", did, exc)
            result_text = "error: %s" % self._scrub_secrets(str(exc))
        except Exception as exc:  # noqa: BLE001 - deterministic error result
            self.log.error("unexpected directive handler error for %s (%s)", did, type(exc).__name__)
            result_text = "error: directive handler failed (%s)" % type(exc).__name__

        result_text = (result_text or "error: empty result")[:MAX_RESULT_CHARS]
        try:
            self.client.complete_directive(did, result_text)
        except ApiError as exc:
            if exc.is_auth:
                raise
            self.log.warning("could not complete directive %s: %s", did, exc.detail)
            return False
        self.log.info("directive %s processed", did)
        return True

    def _scrub_secrets(self, text: str, limit: int = 1000) -> str:
        token = self.config.token
        if token and token in text:
            text = text.replace(token, "***")
        api_key = getattr(getattr(self.config, "model", None), "api_key", None)
        if api_key and api_key in text:
            text = text.replace(api_key, "***")
        for pattern in (
            r"fpair_[A-Za-z0-9_\-]{8,}",
            r"fmc_[A-Za-z0-9_\-]{8,}",
            r"ghp_[A-Za-z0-9]{12,}",
            r"sk-[A-Za-z0-9_\-]{8,}",
            r"Bearer\s+[A-Za-z0-9._\-]{6,}",
        ):
            text = re.sub(pattern, "[redacted]", text, flags=re.IGNORECASE)
        return text[:limit]

    # -- loop ------------------------------------------------------------
    def run_once(self) -> CycleResult:
        """Run a single heartbeat + chat + task + directive cycle."""
        self._ensure_identity()
        result = CycleResult()
        result.heartbeat_ok = self.heartbeat()
        result.messages_handled = self.poll_messages()
        tasks, approvals = self.poll_tasks()
        result.tasks_handled = tasks
        result.approvals_requested = approvals
        result.directives_handled = self.poll_directives()
        self._maybe_report_git()
        return result

    def run(self, max_cycles: Optional[int] = None) -> int:
        """Run until stopped. Returns 0 on clean shutdown, 2 on auth rejection."""
        cycles = 0
        errors = 0
        self.log.info(
            "agent runtime starting: name=%s id=%s api=%s handler=%s",
            self.config.name,
            self.agent_id or "(discovering)",
            self.config.api_url,
            self.config.handler.type,
        )
        try:
            while not self._stop.is_set():
                if max_cycles is not None and cycles >= max_cycles:
                    break
                cycles += 1
                try:
                    result = self.run_once()
                    self._start_push()
                    errors = 0
                    delay = self.config.poll_interval
                    self.log.debug(
                        "cycle %d: heartbeat=%s messages=%d tasks=%d approvals=%d",
                        cycles,
                        result.heartbeat_ok,
                        result.messages_handled,
                        result.tasks_handled,
                        result.approvals_requested,
                    )
                except ConfigError:
                    raise
                except ApiError as exc:
                    if exc.is_auth:
                        self.log.error("%s", self._auth_message(exc.status))
                        return 2
                    errors += 1
                    delay = min(
                        self.config.max_backoff,
                        max(0.05, self.config.retry_backoff * (2 ** (errors - 1))),
                    )
                    self.log.warning(
                        "cycle %d failed (error %d): %s; backing off %.2fs", cycles, errors, exc, delay
                    )
                except Exception as exc:  # noqa: BLE001 - keep the loop alive
                    errors += 1
                    delay = min(
                        self.config.max_backoff,
                        max(0.05, self.config.retry_backoff * (2 ** (errors - 1))),
                    )
                    self.log.error(
                        "cycle %d failed unexpectedly (%s): %s; backing off %.2fs",
                        cycles,
                        type(exc).__name__,
                        exc,
                        delay,
                    )
                if self._stop.is_set():
                    break
                if max_cycles is not None and cycles >= max_cycles:
                    break
                self._wait(delay)
        finally:
            self._stop_push()
            self.log.info("agent runtime stopped after %d cycle(s)", cycles)
        return 0
