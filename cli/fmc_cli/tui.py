"""Terminal dashboard (``fmc tui``) for FlightPlan Mission Control."""
from __future__ import annotations

import sys
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx

CYAN = "\x1b[36m"
RESET = "\x1b[0m"
TITLE_TEXT = "FlightPlan Mission Control — fleet overview"
STATUS_ORDER = ("queued", "in_progress", "review", "blocked", "done", "failed")


def _safe_list(value: Any) -> List[Dict[str, Any]]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, dict)]


def _clamp_width(width: Any) -> int:
    try:
        w = int(width or 100)
    except (TypeError, ValueError):
        w = 100
    return max(40, min(w, 160))


def _fit(text: str, width: int) -> str:
    """Pad or truncate ``text`` so its length is exactly ``width``."""
    text = str(text or "")
    if len(text) > width:
        return text[:width]
    return text.ljust(width)


def _line(text: str, w: int, color: bool = False, ansi: str = CYAN) -> str:
    """Format a line guaranteed to have raw ``len(line) <= w``."""
    plain = str(text or "")
    if color:
        budget = max(0, w - len(ansi) - len(RESET))
        return ansi + plain[:budget] + RESET
    return plain[:w].ljust(w)


def render_tui_frame(
    snapshot: dict,
    width: int = 100,
    color: bool = False,
    now_iso: str = "",
) -> str:
    """Render a single pure-text dashboard frame.

    Pure function of its arguments: no I/O and no ANSI escape characters at all
    when ``color=False``. Width is clamped to ``40..160`` and every output line
    (including ANSI bytes when colored) is at most ``w`` characters long.
    """
    w = _clamp_width(width)
    snap = snapshot if isinstance(snapshot, dict) else {}

    agents = _safe_list(snap.get("agents"))
    tasks = _safe_list(snap.get("tasks"))
    approvals = _safe_list(snap.get("approvals"))

    online_agents = [a for a in agents if str(a.get("status") or "") == "online"]
    non_done_tasks = [t for t in tasks if str(t.get("status") or "") != "done"]

    online = snap.get("agents_online", len(online_agents))
    total = snap.get("agents_total", len(agents))
    open_tasks = snap.get("open_tasks", len(non_done_tasks))
    pending = snap.get("approvals_pending", len(approvals))

    status_counts = snap.get("status_counts")
    if not isinstance(status_counts, dict):
        status_counts = {}
        for t in tasks:
            st = str(t.get("status") or "unknown")
            status_counts[st] = int(status_counts.get(st, 0)) + 1

    def _count(key: str) -> int:
        try:
            return int(status_counts.get(key, 0) or 0)
        except (TypeError, ValueError):
            return 0

    api_url = snap.get("api_url") or ""
    warning = str(snap.get("warning") or "").strip()
    stamp = now_iso or str(snap.get("now_iso") or "")

    lines: List[str] = []
    lines.append(_line(TITLE_TEXT, w, color=color, ansi=CYAN))
    lines.append("=" * w)
    lines.append(_line(f"API: {api_url}", w))
    lines.append(
        _line(
            f"Agents: {online} online / {total} total | Open tasks: {open_tasks} | Approvals pending: {pending}",
            w,
        )
    )
    lines.append(
        _line(
            "queued {queued} · in_progress {in_progress} · review {review} · blocked {blocked} · done {done} · failed {failed}".format(
                queued=_count("queued"),
                in_progress=_count("in_progress"),
                review=_count("review"),
                blocked=_count("blocked"),
                done=_count("done"),
                failed=_count("failed"),
            ),
            w,
        )
    )
    if warning:
        lines.append(_line(f"Warning: {warning}", w))

    lines.append("-" * w)
    lines.append(_line("Agents (name / status / role)", w, color=color, ansi=CYAN))
    sorted_agents = sorted(
        agents,
        key=lambda a: (
            0 if str(a.get("status") or "") == "online" else 1,
            str(a.get("name") or "").lower(),
            str(a.get("name") or ""),
        ),
    )
    name_w = max(8, min(28, w - 20))
    if sorted_agents:
        for agent in sorted_agents[:12]:
            name = str(agent.get("name") or "-")
            status = str(agent.get("status") or "-")
            role = str(agent.get("role") or "-")
            row = f"{name:<{name_w}}  {status:<13}  {role}"
            lines.append(_line(row, w))
    else:
        lines.append(_line("  (no agents)", w))

    lines.append("-" * w)
    lines.append(_line("Tasks (non-done)", w, color=color, ansi=CYAN))
    if non_done_tasks:
        for task in non_done_tasks[:10]:
            status = str(task.get("status") or "unknown")
            title = str(task.get("title") or "(untitled)")
            lines.append(_line(f"[{status}] {title}", w))
    else:
        lines.append(_line("  (no open tasks)", w))

    if stamp:
        lines.append("-" * w)
        lines.append(_line(stamp, w))

    return "\n".join(lines)


def _extract_items(payload: Any) -> List[Dict[str, Any]]:
    if isinstance(payload, dict):
        return _safe_list(payload.get("items"))
    if isinstance(payload, list):
        return _safe_list(payload)
    return []


def fetch_snapshot(client: httpx.Client) -> dict:
    """Fetch agents, tasks and pending approvals; degrade gracefully offline."""
    warnings: List[str] = []

    def _fetch(path: str, label: str) -> List[Dict[str, Any]]:
        try:
            response = client.get(path)
            response.raise_for_status()
            return _extract_items(response.json())
        except (httpx.HTTPError, ValueError) as exc:
            warnings.append(f"{label}: {type(exc).__name__}")
            return []

    agents = _fetch("/api/mc/agents", "agents")
    tasks = _fetch("/api/mc/tasks?limit=200", "tasks")
    approvals = _fetch("/api/mc/approvals?status=pending", "approvals")

    base_url = str(getattr(client, "base_url", "") or "").rstrip("/")
    return {
        "api_url": base_url,
        "agents": agents,
        "tasks": tasks,
        "approvals": approvals,
        "warning": "; ".join(warnings),
    }


def run_tui(
    api_url: str,
    token: Optional[str],
    interval: float = 5.0,
    once: bool = False,
    color: bool = False,
    width: int = 100,
    client: Optional[httpx.Client] = None,
) -> int:
    """Render the dashboard once (``once=True``) or in a refresh loop."""
    own_client = client is None
    if own_client:
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        client = httpx.Client(base_url=api_url, headers=headers, timeout=10.0)

    assert client is not None
    try:
        if once:
            snapshot = fetch_snapshot(client)
            stamp = datetime.now(timezone.utc).isoformat()
            print(render_tui_frame(snapshot, width=width, color=color, now_iso=stamp))
            return 0

        try:
            while True:
                snapshot = fetch_snapshot(client)
                stamp = datetime.now(timezone.utc).isoformat()
                sys.stdout.write("\x1b[2J\x1b[H" + render_tui_frame(snapshot, width=width, color=color, now_iso=stamp) + "\n")
                sys.stdout.flush()
                try:
                    sleep_s = max(1.0, float(interval))
                except (TypeError, ValueError):
                    sleep_s = 5.0
                time.sleep(sleep_s)
        except KeyboardInterrupt:
            sys.stdout.write("\x1b[0m\n")
            sys.stdout.flush()
            return 0
    finally:
        if own_client:
            client.close()
