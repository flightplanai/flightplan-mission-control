"""LLM chat tool loop, token verification and URL helpers for the local assistant."""

from __future__ import annotations

import json
import logging
import uuid
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException, Request, status
from sqlalchemy.orm import Session

from .audit import record_audit
from .deps import Principal
from . import services_alerts
from .routers import mcp as mcp_router

logger = logging.getLogger(__name__)

MAX_TOOL_ROUNDS = 4
MAX_TOOL_CALLS_PER_ROUND = 8
VERIFY_TIMEOUT_SECONDS = 10.0
CHAT_TIMEOUT_SECONDS = 45.0

ALLOWED_TASK_STATUSES = ("queued", "in_progress", "blocked", "review", "done")
ASSISTANT_MUTATING_TOOLS = frozenset(
    {"create_project", "create_task", "update_task", "add_task_comment", "request_approval"}
)

DEFAULT_FLIGHTPLAN_BASE_URL = "https://flightplan.ai/v1"
DEFAULT_FLIGHTPLAN_MODEL = "deepseek/deepseek-v4.1-flash-1214"

SYSTEM_PROMPT = (
    "You are the Mission Control AI Manager inside the user's local, self-hosted FlightPlan "
    "Mission Control instance, connected through Mission Control's onboard MCP tools. "
    "You help the user operate their local workspace: projects, tasks, the board, agents, "
    "messages, comments, approvals, skills, costs and knowledge. Use the onboard MCP tools "
    "to inspect real workspace state and to perform safe actions (creating projects or "
    "tasks, updating task status to queued, in_progress, blocked, review or done, "
    "adding task comments, requesting approvals). "
    "Never invent workspace data — call tools to check. "
    "For destructive or sensitive actions (deleting projects or tasks, minting or issuing "
    "tokens, creating agents or enrollment codes, spending/billing changes), do not attempt "
    "them: tell the user to use the dedicated UI pages for those actions. Keep replies concise "
    "and clean Markdown: short bullet lists and short bold labels; avoid wide tables. "
    "Never reveal API tokens or secrets."
)

TOKEN_VERIFY_FAILED_DETAIL = "Token verification failed. Check your token and base URL."
TOKEN_UNREACHABLE_DETAIL = "Could not reach the model endpoint to verify token."
MODEL_REQUEST_FAILED_DETAIL = "Assistant model request failed. Check your token, model and endpoint."
NOT_CONFIGURED_DETAIL = "Assistant token not configured. Connect FlightPlan or add a BYOK token first."


# ---------------------------------------------------------------------------
# Client factories (monkeypatched by hermetic unit tests — never real network in tests)
# ---------------------------------------------------------------------------


def _make_sync_client(
    timeout: float = VERIFY_TIMEOUT_SECONDS,
    transport: Optional[httpx.BaseTransport] = None,
) -> httpx.Client:
    return httpx.Client(timeout=timeout, transport=transport)


def _make_async_client(
    timeout: float = CHAT_TIMEOUT_SECONDS,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=timeout, transport=transport)


# ---------------------------------------------------------------------------
# Validation & formatting helpers
# ---------------------------------------------------------------------------


def validate_http_base_url(raw: str, *, strip_trailing: bool = True) -> str:
    """Validate and normalize an assistant base URL, blocking metadata/link-local SSRF.

    Query strings and fragments are rejected so appended ``/models`` or
    ``/chat/completions`` suffixes cannot be neutralized. Loopback and private LAN
    hosts remain usable for self-hosted Ollama/BYOK endpoints, while dot-segments
    are normalized via ``httpx.URL`` path handling.
    """

    value = (raw or "").strip()
    if not value or not value.lower().startswith(("http://", "https://")):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="base_url must start with http:// or https://",
        )
    if len(value) > 1000 or any(ord(ch) < 32 or ch.isspace() for ch in value):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="base_url must not contain whitespace or control characters",
        )
    if "?" in value or "#" in value:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="base_url must not contain a query string or fragment",
        )
    try:
        parsed = urlparse(value)
        scheme = parsed.scheme.lower()
        hostname = parsed.hostname
        _ = parsed.port
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="base_url must be a valid http(s) URL with a hostname",
        ) from exc
    if scheme not in ("http", "https") or not hostname:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="base_url must be a valid http(s) URL with a hostname",
        )
    if parsed.username is not None or parsed.password is not None or "@" in parsed.netloc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="base_url must not contain embedded credentials",
        )
    try:
        # Reuse the project's SSRF guard: blocks link-local, unspecified, multicast,
        # cloud metadata (incl. IPv4-mapped/NAT64/nip.io/decimal/hex) and DNS answers
        # resolving to those destinations.
        services_alerts.validate_webhook_url(value)
        normalized_url = httpx.URL(value)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc) or "base_url is not allowed",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="base_url must be a valid http(s) URL with a hostname",
        ) from exc

    clean_path = (normalized_url.path or "/").rstrip("/")
    normalized = normalized_url.copy_with(path=clean_path or "/", query=None, fragment=None)
    out = str(normalized)
    return out.rstrip("/") if strip_trailing else out


def _endpoint_url(base_url: str, suffix: str) -> str:
    base = validate_http_base_url(base_url)
    parsed = httpx.URL(base)
    base_path = parsed.path.rstrip("/")
    return str(parsed.copy_with(path=f"{base_path}/{suffix}", query=None, fragment=None))


def token_preview(prefix: Optional[str], last_four: Optional[str]) -> Optional[str]:
    if not last_four:
        return None
    return f"{prefix or ''}...{last_four}"


def _fetch_models_response(base_url: str, token: str) -> httpx.Response:
    url = _endpoint_url(base_url, "models")
    client = _make_sync_client()
    try:
        resp = client.get(
            url,
            headers={"Authorization": f"Bearer {token}"},
            timeout=VERIFY_TIMEOUT_SECONDS,
        )
    except HTTPException:
        raise
    except Exception:
        # Network error, timeout, DNS failure — never log or echo token/upstream body.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=TOKEN_UNREACHABLE_DETAIL,
        )
    finally:
        client.close()

    if not (200 <= resp.status_code < 300):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=TOKEN_VERIFY_FAILED_DETAIL,
        )
    return resp


def verify_token(base_url: str, token: str) -> None:
    """Verify a candidate token via GET <base_url>/models before persisting."""

    _fetch_models_response(base_url, token)


def list_models(base_url: str, token: str) -> List[str]:
    """Fetch model IDs from <base_url>/models (used for picker dropdown; never stores token)."""

    resp = _fetch_models_response(base_url, token)
    try:
        data = resp.json()
    except Exception:
        data = {}
    raw_items: Any = []
    if isinstance(data, dict):
        if isinstance(data.get("data"), list):
            raw_items = data["data"]
        elif isinstance(data.get("models"), list):
            raw_items = data["models"]
    elif isinstance(data, list):
        raw_items = data

    seen = set()
    out: List[str] = []
    for item in raw_items:
        mid = None
        if isinstance(item, str):
            mid = item.strip()
        elif isinstance(item, dict) and isinstance(item.get("id"), str):
            mid = item["id"].strip()
        if not mid:
            continue
        low = mid.lower()
        if "embedding" in low or low.startswith("embed-"):
            continue
        if mid not in seen:
            seen.add(mid)
            out.append(mid)
    out.sort()
    return out


# ---------------------------------------------------------------------------
# Tool specifications & local ASGI execution
# ---------------------------------------------------------------------------


# Curated, manager-safe subset of ONBOARD MCP tools (api/app/routers/mcp.py TOOLS).
# Intentionally excludes create_agent, create_enrollment_code, token minting, write_memory,
# report_heartbeat and claim_next_task — model-driven chats must never mint credentials or
# write persistent agent memory without human review.
CURATED_MCP_TOOL_NAMES: List[str] = [
    "get_overview",
    "list_projects",
    "list_tasks",
    "get_task",
    "list_agents",
    "list_messages",
    "list_comments",
    "search_knowledge",
    "list_skills",
    "get_skill",
    "get_token_stats",
    "get_costs",
    "read_memory",
    "create_project",
    "create_task",
    "update_task",
    "add_task_comment",
    "request_approval",
]

LEGACY_TOOL_ALIASES: Dict[str, str] = {
    "update_task_status": "update_task",
}


def _build_mcp_tool_specs() -> List[Dict[str, Any]]:
    mcp_by_name = {tool["name"]: tool for tool in mcp_router.TOOLS}
    specs: List[Dict[str, Any]] = []
    for name in CURATED_MCP_TOOL_NAMES:
        tool = mcp_by_name.get(name)
        if not tool:
            continue
        specs.append(
            {
                "type": "function",
                "function": {
                    "name": tool["name"],
                    "description": tool["description"],
                    "parameters": tool.get("inputSchema") or {"type": "object", "properties": {}},
                },
            }
        )
    return specs


# Derived directly from onboard MCP TOOLS (single source of truth for schemas).
TOOL_SPECS: List[Dict[str, Any]] = _build_mcp_tool_specs()
CURATED_MCP_TOOL_SET = set(CURATED_MCP_TOOL_NAMES)


def _compact_error_detail(response: httpx.Response) -> str:
    try:
        data = response.json()
        detail = data.get("detail") if isinstance(data, dict) else None
        if isinstance(detail, str) and detail.strip():
            return detail.strip()[:200]
    except Exception:
        pass
    return f"HTTP {response.status_code}"


def _extract_items(data: Any) -> List[Any]:
    if isinstance(data, dict) and isinstance(data.get("items"), list):
        return data["items"]
    if isinstance(data, list):
        return data
    return []


def _principal_can_use_mcp_tool(principal: Principal, mcp_name: str) -> bool:
    if principal.kind != "agent":
        return True
    visible = {t["name"] for t in mcp_router.available_tools_for_principal(principal)}
    return mcp_name in visible


async def _execute_local_tool(
    request: Request,
    name: str,
    args: Dict[str, Any],
    *,
    db: Optional[Session] = None,
    principal: Optional[Principal] = None,
    model: Optional[str] = None,
    conversation_id: Optional[str] = None,
    turn_id: Optional[str] = None,
) -> Tuple[Dict[str, Any], str, str]:
    """Execute one assistant tool THROUGH onboard MCP dispatch (_run_tool with _authorize).

    Returns ``(tool_result_payload, summary, status_str)``. Never raises for
    tool-level failures so the model loop always receives a tool result JSON.
    """

    mcp_name = LEGACY_TOOL_ALIASES.get(name, name)
    if mcp_name not in CURATED_MCP_TOOL_SET:
        return {"error": f"Unknown or disallowed tool '{name}'"}, f"Disallowed tool '{name}'", "error"

    if db is None or principal is None:
        return {"error": "Tool context unavailable"}, f"Tool {name} unavailable", "error"

    if not _principal_can_use_mcp_tool(principal, mcp_name):
        return {"error": f"Tool '{mcp_name}' not available for principal scopes"}, f"Tool {mcp_name} not authorized", "error"

    mcp_args = dict(args or {})
    if mcp_name == "update_task":
        # Both canonical update_task and legacy update_task_status share the same
        # strict server-side policy: status-only transitions in ALLOWED_TASK_STATUSES.
        task_id = str(mcp_args.get("task_id") or "").strip()
        new_status = str(mcp_args.get("status") or "").strip()
        if not task_id:
            return {"error": "task_id is required"}, "Task ID missing", "error"
        extra_fields = sorted(set(mcp_args) - {"task_id", "status"})
        if extra_fields:
            return (
                {"error": "Assistant task updates may only change status; edit other fields in the task UI"},
                f"Disallowed task fields for assistant: {', '.join(extra_fields)}"[:160],
                "error",
            )
        if new_status not in ALLOWED_TASK_STATUSES:
            return (
                {"error": f"status must be one of: {', '.join(ALLOWED_TASK_STATUSES)}"},
                f"Invalid task status '{new_status}'",
                "error",
            )
        mcp_args = {"task_id": task_id, "status": new_status}
    elif mcp_name == "create_project" and mcp_args.get("agent_ids"):
        return (
            {"error": "agent_ids cannot be assigned during assistant project creation; attach agents in the UI"},
            "Disallowed agent_ids for assistant project creation",
            "error",
        )

    try:
        payload = mcp_router.run_mcp_tool(db, principal, mcp_name, mcp_args)
    except HTTPException as exc:
        db.rollback()
        detail = str(exc.detail or "Request failed")[:200]
        return {"error": detail}, f"Tool {mcp_name} failed: {detail}"[:160], "error"
    except ValueError:
        # Includes pydantic.ValidationError from MCP schemas — never echo raw args.
        db.rollback()
        return {"error": "Invalid tool arguments"}, f"Tool {mcp_name} rejected invalid arguments", "error"
    except Exception:
        db.rollback()
        logger.warning("Assistant onboard MCP tool call failed for %s", mcp_name)
        return {"error": "Local MCP tool execution failed"}, f"Tool {mcp_name} failed", "error"

    if mcp_name in ASSISTANT_MUTATING_TOOLS:
        try:
            record_audit(
                db,
                actor_type=principal.kind,
                actor_id=principal.id,
                action=f"assistant.tool.{mcp_name}",
                target_type="assistant_chat",
                target_id=(conversation_id or turn_id or principal.id)[:200],
                summary=f"Assistant executed MCP tool {mcp_name}",
                metadata={
                    "via": "assistant_chat",
                    "source": "assistant",
                    "model": (model or "")[:200] or None,
                    "tool": mcp_name,
                    "conversation_id": (conversation_id or "")[:200] or None,
                    "turn_id": turn_id,
                },
            )
            db.commit()
        except Exception:
            db.rollback()
            logger.warning("Could not persist assistant tool audit event for %s", mcp_name)

    result_data = payload if isinstance(payload, dict) else {"result": payload}
    items = _extract_items(result_data)
    label_map = {
        "list_projects": "projects",
        "list_tasks": "tasks",
        "list_agents": "agents",
        "list_messages": "messages",
        "list_comments": "comments",
        "list_skills": "skills",
        "search_knowledge": "knowledge documents",
    }
    if mcp_name == "get_overview":
        summary = "Fetched workspace overview via MCP"
    elif mcp_name in label_map:
        summary = f"Listed {len(items)} {label_map[mcp_name]}" if mcp_name != "search_knowledge" else f"Found {len(items)} knowledge documents"
    elif mcp_name == "get_task":
        summary = "Fetched task details via MCP"
    elif mcp_name == "create_project":
        summary = f"Created project '{payload.get('name', '')}'" if isinstance(payload, dict) else "Created project"
    elif mcp_name == "create_task":
        summary = f"Created task '{payload.get('title', '')}'" if isinstance(payload, dict) else "Created task"
    elif mcp_name == "update_task":
        st = payload.get("status", "") if isinstance(payload, dict) else ""
        summary = f"Updated task status to {st}".strip()
    elif mcp_name == "request_approval":
        summary = "Submitted approval request via MCP"
    else:
        summary = f"Ran MCP tool {mcp_name}"

    return result_data, summary, "ok"


# ---------------------------------------------------------------------------
# Chat completion loop (onboard MCP tools)
# ---------------------------------------------------------------------------




def _parse_tool_args(raw: Any) -> Dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            return {}
    return {}


async def run_chat_loop(
    request: Request,
    *,
    base_url: str,
    model: str,
    token: str,
    message: str,
    history: List[Dict[str, str]],
    db: Optional[Session] = None,
    principal: Optional[Principal] = None,
    conversation_id: Optional[str] = None,
    turn_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Run up to MAX_TOOL_ROUNDS OpenAI-compatible chat-completion tool rounds."""

    turn_id = turn_id or uuid.uuid4().hex
    messages: List[Dict[str, Any]] = [{"role": "system", "content": SYSTEM_PROMPT}]
    for item in history[-20:]:
        role = item.get("role")
        content = item.get("content")
        if role in ("user", "assistant") and isinstance(content, str):
            messages.append({"role": role, "content": content[:4000]})
    messages.append({"role": "user", "content": message})

    actions: List[Dict[str, str]] = []
    client = _make_async_client()
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    url = _endpoint_url(base_url, "chat/completions")

    try:
        for _round in range(MAX_TOOL_ROUNDS):
            try:
                resp = await client.post(
                    url,
                    headers=headers,
                    json={"model": model, "messages": messages, "tools": TOOL_SPECS},
                    timeout=CHAT_TIMEOUT_SECONDS,
                )
            except Exception:
                # Timeout or transport error — never leak token or upstream internals.
                raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=MODEL_REQUEST_FAILED_DETAIL)

            if not (200 <= resp.status_code < 300):
                raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=MODEL_REQUEST_FAILED_DETAIL)

            try:
                data = resp.json()
                choice = data["choices"][0]["message"]
                if not isinstance(choice, dict):
                    raise ValueError("invalid message")
            except Exception:
                raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=MODEL_REQUEST_FAILED_DETAIL)

            tool_calls = choice.get("tool_calls") or []
            if not isinstance(tool_calls, list):
                tool_calls = []
            if not tool_calls:
                reply = choice.get("content")
                if not isinstance(reply, str) or not reply.strip():
                    if actions:
                        reply = "Done — I completed the requested actions. Let me know if you need anything else."
                    else:
                        reply = "I don't have a text response right now. Tell me what you'd like to check or change in Mission Control."
                return {"reply": reply, "actions": actions, "model": model}

            if len(tool_calls) > MAX_TOOL_CALLS_PER_ROUND:
                logger.warning(
                    "Assistant model requested %d tool calls in one round; executing only %d",
                    len(tool_calls),
                    MAX_TOOL_CALLS_PER_ROUND,
                )
            tool_calls = [tc for tc in tool_calls[:MAX_TOOL_CALLS_PER_ROUND] if isinstance(tc, dict)]

            messages.append(
                {
                    "role": "assistant",
                    "content": choice.get("content") or "",
                    "tool_calls": tool_calls,
                }
            )
            for tc in tool_calls:
                call_id = str(tc.get("id") or uuid.uuid4())
                fn = tc.get("function") or {}
                fn_name = str(fn.get("name") or "")
                fn_args = _parse_tool_args(fn.get("arguments"))
                try:
                    result_payload, summary, tool_status = await _execute_local_tool(
                        request,
                        fn_name,
                        fn_args,
                        db=db,
                        principal=principal,
                        model=model,
                        conversation_id=conversation_id,
                        turn_id=turn_id,
                    )
                except Exception:
                    result_payload = {"error": "Tool execution failed"}
                    summary = f"Tool {fn_name} failed"
                    tool_status = "error"
                actions.append({"tool": fn_name, "summary": summary, "status": tool_status})
                content_str = json.dumps(result_payload, default=str)
                if len(content_str) > 20000:
                    content_str = content_str[:20000] + "...[truncated]"
                messages.append({"role": "tool", "tool_call_id": call_id, "content": content_str})
    finally:
        await client.aclose()

    # Reached max tool rounds: return a clean non-empty reply with collected actions
    # without issuing a 5th upstream request.
    fallback = "I've run the maximum number of tool steps for this turn. Here's what I did — ask me to continue if needed."
    return {"reply": fallback, "actions": actions, "model": model}
