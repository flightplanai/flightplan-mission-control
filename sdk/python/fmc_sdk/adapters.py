"""Framework bridges and worker loop for FlightPlan Mission Control.

Every bridge uses duck typing and plain Python callables so no third-party
framework (CrewAI, LangGraph, AutoGen, OpenClaw) needs to be installed to import
or test this module.
"""

from __future__ import annotations

import threading
from typing import Any, Callable

from .client import FMCAdapter, FMCApiError, FMCClient

__all__ = [
    "FMCAdapter",
    "FMCClient",
    "FMCApiError",
    "run_worker_loop",
    "crewai_task_hook",
    "register_with_crew",
    "langgraph_node",
    "AutoGenBridge",
    "OpenClawBridge",
]


def run_worker_loop(
    adapter: FMCAdapter,
    handler: Callable[[dict], str],
    *,
    max_tasks: int | None = None,
    poll_seconds: float = 2.0,
    stop_event: threading.Event | None = None,
) -> int:
    """Heartbeat, claim tasks and run ``handler(task)`` until stopped.

    Successful handlers report ``status="done"``; exceptions report
    ``status="failed"`` with ``"Error: ..."`` text. Idle waits use
    ``stop_event.wait(poll_seconds)`` so stop signals interrupt immediately.
    Returns the number of tasks processed.
    """
    stop = stop_event or threading.Event()
    processed = 0
    while not stop.is_set():
        if max_tasks is not None and processed >= max_tasks:
            break
        adapter.heartbeat()
        if stop.is_set() or (max_tasks is not None and processed >= max_tasks):
            break
        task = adapter.claim_next_task()
        if not task:
            if max_tasks is not None and processed >= max_tasks:
                break
            stop.wait(max(0.0, float(poll_seconds)))
            continue
        task_id = str(task.get("id") or task.get("task_id") or "")
        try:
            output = handler(task)
        except Exception as exc:
            adapter.report_result(task_id, f"Error: {exc}", status="failed")
        else:
            adapter.report_result(task_id, str(output))
        processed += 1
        if max_tasks is not None and processed >= max_tasks:
            break
    return processed


def crewai_task_hook(adapter: FMCAdapter) -> Callable[[str, str | None], str]:
    """Return a ``(task_description, project_id=None) -> str`` tracking hook for CrewAI.

    Creates a FlightPlan task and returns a human-readable tracking string with
    the task id (CrewAI tool/hook outputs are strings).
    """

    def _hook(task_description: str, project_id: str | None = None) -> str:
        first_line = (task_description or "").strip().splitlines()
        title = (first_line[0][:120] if first_line else "") or "CrewAI task"
        task = adapter.create_task(
            title=title,
            description=task_description,
            project_id=project_id,
        )
        task_id = task.get("id", "unknown")
        task_status = task.get("status", "queued")
        return f"FlightPlan task {task_id} ({task_status}): {title}"

    return _hook


def register_with_crew(crew: Any, adapter: FMCAdapter) -> Any:
    """Attach FlightPlan connector attributes onto a CrewAI ``crew`` object.

    Returns ``crew`` for chaining. Works with any duck-typed crew object.
    """
    setattr(crew, "fmc_adapter", adapter)
    setattr(crew, "fmc_task_hook", crewai_task_hook(adapter))
    return crew


def langgraph_node(
    adapter: FMCAdapter,
    step_fn: Callable[[dict], dict] | None = None,
) -> Callable[[dict], dict]:
    """Build a LangGraph node with FlightPlan tracking.

    Usage::

        builder.add_node("fmc", langgraph_node(adapter, my_step))
        graph = builder.compile()

    The returned ``node(state: dict) -> dict`` runs ``step_fn(state)`` (or echoes
    ``state``), then sends a heartbeat (and a task comment when ``state`` has a
    ``task_id``). Tracking failures never fail the graph step.
    """

    def _node(state: dict) -> dict:
        task_id = state.get("task_id") if isinstance(state, dict) else None
        output = step_fn(state) if step_fn is not None else (dict(state) if isinstance(state, dict) else {})
        if output is None:
            output = {}
        try:
            adapter.heartbeat()
            if task_id:
                adapter.report_progress(str(task_id), f"LangGraph node finished (status keys: {', '.join(sorted(str(k) for k in output.keys())[:5]) or 'none'})")
        except Exception:
            # Observability must never break graph execution.
            pass
        return output

    return _node


class AutoGenBridge:
    """Bridge an AutoGen responder callable to Mission Control tasks."""

    def __init__(self, adapter: FMCAdapter, responder: Callable[[str], str] | None = None) -> None:
        self.adapter = adapter
        self.responder = responder

    def run(self, message: str) -> str:
        """Run the configured responder on ``message`` and return its text reply."""
        if self.responder is not None:
            return str(self.responder(message))
        label = getattr(self.adapter, "name", "") or self.adapter.agent_id
        return f"{label} received: {message}"

    def as_task_handler(self) -> Callable[[dict], str]:
        """Return a ``handler(task: dict) -> str`` suitable for ``run_worker_loop``."""

        def _handler(task: dict) -> str:
            title = str(task.get("title") or "")
            description = str(task.get("description") or "")
            prompt = f"{title}\n{description}".strip() if description else title
            return self.run(prompt)

        return _handler


class OpenClawBridge:
    """Bridge OpenClaw-style gateway envelopes to Mission Control."""

    def __init__(self, adapter: FMCAdapter) -> None:
        self.adapter = adapter

    def handle_envelope(self, envelope: dict) -> dict:
        """Handle ``{"text", "session_id", "metadata"}`` and return reply + agent_id.

        When the adapter's token may call ``POST /api/mc/tasks`` (human user
        token), a tracking task is created for the envelope text. For standard
        agent runtime tokens (which cannot create tasks via the human-only
        route), a heartbeat is sent and the envelope is acknowledged.
        """
        envelope = envelope if isinstance(envelope, dict) else {}
        text = str(envelope.get("text") or "")
        meta = envelope.get("metadata") if isinstance(envelope.get("metadata"), dict) else {}
        project_id = meta.get("project_id")
        session_id = envelope.get("session_id")
        reply: str
        try:
            task = self.adapter.create_task(
                title=text[:80] or "OpenClaw message",
                description=text,
                project_id=project_id,
            ) or {}
            reply = f"Tracked in FlightPlan task {task.get('id', 'unknown')}: {text}"
        except FMCApiError:
            self.adapter.heartbeat()
            reply = f"Acknowledged on {self.adapter.agent_id} (session {session_id or 'default'}): {text}"
        return {"reply": reply, "agent_id": self.adapter.agent_id}
