"""Pluggable handlers: what the agent actually does with messages and tasks.

Built-in handlers:

* ``echo``    – default; echoes chat bodies and task titles back.
* ``noop``    – returns a fixed acknowledgement.
* ``http``    – calls an OpenAI-compatible ``/chat/completions`` endpoint
                (local model server, Ollama, or FlightPlan-compatible API).
* ``command`` – runs a configured argv list *without a shell*; the message or
                task is delivered as JSON on stdin. Never use ``shell=True``
                and never interpolate untrusted text into argv.
"""
from __future__ import annotations

import json
import math
import os
import re
import subprocess
import threading
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import httpx

from . import __version__
from .config import AgentConfig, ConfigError, ModelConfig


class HandlerError(Exception):
    """A handler could not produce a response (safe to show to the user)."""


@dataclass
class HandlerResult:
    """Outcome of handling one message or task."""

    text: str = ""
    approval: Optional[Dict[str, str]] = None
    usage: Optional[Dict[str, Any]] = None


def _short(text: Any, limit: int = 200) -> str:
    collapsed = " ".join(str(text or "").split())
    return collapsed[:limit]


def _clean_approval(raw: Any) -> Optional[Dict[str, str]]:
    if not isinstance(raw, dict):
        return None
    title = _short(raw.get("title") or "Approval requested", 200) or "Approval requested"
    description = _short(raw.get("description") or title, 2000) or title
    return {"title": title, "description": description}


class BaseHandler:
    """Interface implemented by every handler."""

    name = "base"

    def handle_message(self, message: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        raise NotImplementedError

    def handle_task(self, task: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        raise NotImplementedError

    def close(self) -> None:  # pragma: no cover - trivial
        return None


class NoopHandler(BaseHandler):
    """Acknowledge everything without doing work."""

    name = "noop"

    def __init__(self, reply: str = "Acknowledged.") -> None:
        self.reply = reply or "Acknowledged."

    def handle_message(self, message: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        return HandlerResult(text=self.reply)

    def handle_task(self, task: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        return HandlerResult(text="ok")


class EchoHandler(BaseHandler):
    """Echo the message body or task title back to Mission Control."""

    name = "echo"

    def handle_message(self, message: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        body = str(message.get("body") or "").strip()
        return HandlerResult(text="Echo: %s" % body)

    def handle_task(self, task: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        title = str(task.get("title") or "task").strip()
        description = str(task.get("description") or "").strip()
        text = "Echo: %s" % title
        if description:
            text += "\n\n%s" % description
        return HandlerResult(text=text)


def _prepend_memory_context(prompt: str, item: Dict[str, Any]) -> str:
    context = item.get("memory_context")
    if isinstance(context, str) and context.strip():
        return "[WORKSPACE MEMORY]\n%s\n[/WORKSPACE MEMORY]\n\n%s" % (context.strip(), prompt)
    return prompt


_DS_SAFETY_BLOCK_RE = re.compile(r"<ds_safety>.*?</ds_safety>", re.IGNORECASE | re.DOTALL)
_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)
_UNCLOSED_DS_SAFETY_RE = re.compile(r"<ds_safety>.*$", re.IGNORECASE | re.DOTALL)
_ORPHAN_TAGS_RE = re.compile(r"</?(?:ds_safety|think)\b[^>]*>", re.IGNORECASE)
_MULTI_NEWLINE_RE = re.compile(r"\n{3,}")


def _clean_model_text(text: str) -> str:
    """Strip provider-internal safety-classifier and chain-of-thought wrappers.

    Some OpenAI-compatible model routes emit inline ``<ds_safety>`` moderation
    reasoning or ``<think>`` blocks inside ``message.content``. Those must never be
    stored in tasks/messages or broadcast over SSE as the operator-facing answer.
    Ordinary markdown (including inline code mentioning other HTML tags) is kept.
    """
    cleaned = _DS_SAFETY_BLOCK_RE.sub(" ", text)
    cleaned = _UNCLOSED_DS_SAFETY_RE.sub(" ", cleaned)
    cleaned = _THINK_BLOCK_RE.sub(" ", cleaned)
    cleaned = _ORPHAN_TAGS_RE.sub("", cleaned)
    return _MULTI_NEWLINE_RE.sub("\n\n", cleaned).strip()


# -- Model cost metering helpers ----------------------------------------------

_COST_PRICING_TTL_SECONDS = 900.0
_COST_LOOKUP_MAX_TIMEOUT_SECONDS = 5.0
# Maps (base_url, model) -> (monotonic_timestamp, (prompt_usd, completion_usd)).
# Only positive (pricing-found) lookups are cached; values are immutable tuples.
_MODEL_PRICING_CACHE: Dict[Tuple[str, str], Tuple[float, Tuple[float, float]]] = {}
_MODEL_PRICING_CACHE_LOCK = threading.Lock()


def _finite_non_negative_float(value: Any) -> Optional[float]:
    """Return a finite float >= 0, or ``None`` for NaN/inf/negative/non-numeric."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str) and not value.strip():
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(result) or result < 0:
        return None
    return result


def _config_price_cost(
    model: ModelConfig, tokens_in: int, tokens_out: int
) -> Optional[float]:
    """Operator-configured per-million-token prices override all external sources."""
    input_price = _finite_non_negative_float(getattr(model, "input_price_per_m", 0.0)) or 0.0
    output_price = _finite_non_negative_float(getattr(model, "output_price_per_m", 0.0)) or 0.0
    if input_price <= 0 and output_price <= 0:
        return None
    cost = (tokens_in * input_price + tokens_out * output_price) / 1_000_000.0
    if not math.isfinite(cost) or cost < 0:
        return 0.0
    return cost


def _header_cost(headers: Any) -> Optional[float]:
    """Extract LiteLLM cost header; explicit-but-invalid header values yield 0.0."""
    if headers is None:
        return None
    for name in ("x-litellm-response-cost", "x-litellm-response-cost-original"):
        try:
            raw = headers.get(name)
        except Exception:
            raw = None
        if raw is not None and str(raw).strip() != "":
            parsed = _finite_non_negative_float(raw)
            return parsed if parsed is not None else 0.0
    return None


def _json_cost(data: Dict[str, Any]) -> Optional[float]:
    """Extract explicit cost from response JSON top-level or usage keys."""
    candidates = [data.get("cost"), data.get("cost_usd")]
    raw_usage = data.get("usage")
    if isinstance(raw_usage, dict):
        candidates.extend([raw_usage.get("cost"), raw_usage.get("cost_usd")])
    for candidate in candidates:
        if candidate is not None and (not isinstance(candidate, str) or candidate.strip()):
            parsed = _finite_non_negative_float(candidate)
            return parsed if parsed is not None else 0.0
    return None


def _models_catalog_url(base_url: str) -> str:
    base = str(base_url or "").strip().rstrip("/")
    suffix = "/chat/completions"
    if base.endswith(suffix):
        base = base[: -len(suffix)].rstrip("/")
    return base + "/models"


def _entry_token_pricing(entry: Any) -> Optional[Tuple[float, float]]:
    """Extract (input, output) USD-per-token prices from a /models entry."""
    if not isinstance(entry, dict):
        return None
    pricing = entry.get("pricing")
    if isinstance(pricing, dict):
        prompt_price = _finite_non_negative_float(pricing.get("prompt"))
        completion_price = _finite_non_negative_float(pricing.get("completion"))
        if prompt_price is not None and completion_price is not None:
            return (prompt_price, completion_price)
    input_price = _finite_non_negative_float(entry.get("input_cost_per_token"))
    output_price = _finite_non_negative_float(entry.get("output_cost_per_token"))
    if input_price is not None and output_price is not None:
        return (input_price, output_price)
    return None


def _lookup_model_token_pricing(
    client: httpx.Client,
    base_url: str,
    model_id: str,
    api_key: str = "",
    user_agent: str = "",
    model_timeout: float = 5.0,
) -> Tuple[Optional[Tuple[float, float]], bool]:
    """Look up per-token pricing via GET ``{base_url}/models``.

    Returns ``(pricing_or_None, report_cost_usd)``. Positive pricing results are
    cached for 900s keyed by ``(base_url, model)``. Non-200 statuses, timeouts and
    transport/parse errors are never raised and are not cached (so a transient
    outage recovers on the next completion). A 200 response whose body is not a
    model catalog (``{"data": [...]}``) returns ``report_cost_usd=False`` so plain
    completion-only endpoints keep legacy usage dicts without a fake $0 cost.
    """
    cache_key = (str(base_url or "").rstrip("/"), str(model_id or ""))
    now = time.monotonic()
    with _MODEL_PRICING_CACHE_LOCK:
        cached = _MODEL_PRICING_CACHE.get(cache_key)
        if cached is not None and (now - cached[0]) < _COST_PRICING_TTL_SECONDS:
            return cached[1], True

    url = _models_catalog_url(base_url)
    headers = {"Accept": "application/json"}
    if user_agent:
        headers["User-Agent"] = user_agent
    if api_key:
        headers["Authorization"] = "Bearer %s" % api_key
    try:
        timeout_value = float(model_timeout)
    except (TypeError, ValueError):
        timeout_value = _COST_LOOKUP_MAX_TIMEOUT_SECONDS
    timeout = min(max(timeout_value, 0.1), _COST_LOOKUP_MAX_TIMEOUT_SECONDS)
    try:
        response = client.get(url, headers=headers, timeout=timeout)
    except Exception:
        return None, True
    if response.status_code != 200:
        return None, True
    try:
        payload = response.json()
    except Exception:
        return None, True
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        return None, False

    found: Optional[Tuple[float, float]] = None
    for entry in payload["data"]:
        if isinstance(entry, dict) and entry.get("id") == model_id:
            found = _entry_token_pricing(entry)
            if found is not None:
                break
    if found is not None:
        with _MODEL_PRICING_CACHE_LOCK:
            _MODEL_PRICING_CACHE[cache_key] = (time.monotonic(), found)
    return found, True


class HttpModelHandler(BaseHandler):
    """Chat/task handler backed by an OpenAI-compatible HTTP model endpoint."""

    name = "http"

    def __init__(
        self,
        model: ModelConfig,
        transport: Optional[httpx.BaseTransport] = None,
        user_agent: Optional[str] = None,
    ) -> None:
        if not model.base_url or not model.model:
            raise ConfigError(
                "handler 'http' requires model.base_url and model.model "
                "(set them in the agent config or via FMC_MODEL_BASE_URL / FMC_MODEL_ID)"
            )
        self.model = model
        self._client = httpx.Client(
            timeout=httpx.Timeout(model.timeout),
            transport=transport,
            follow_redirects=False,
        )
        self._user_agent = user_agent or ("fmc-agent/%s" % __version__)

    @staticmethod
    def endpoint_url(base_url: str) -> str:
        base = base_url.rstrip("/")
        if base.endswith("/chat/completions"):
            return base
        return base + "/chat/completions"

    def close(self) -> None:
        self._client.close()

    def _complete(self, messages: List[Dict[str, str]]) -> HandlerResult:
        url = self.endpoint_url(self.model.base_url)
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": self._user_agent,
        }
        if self.model.api_key:
            headers["Authorization"] = "Bearer %s" % self.model.api_key
        body: Dict[str, Any] = {
            "model": self.model.model,
            "messages": messages,
            "stream": False,
        }
        if self.model.temperature is not None:
            body["temperature"] = self.model.temperature
        try:
            response = self._client.post(url, json=body, headers=headers)
        except httpx.TimeoutException:
            raise HandlerError("model request timed out after %gs" % self.model.timeout)
        except httpx.HTTPError as exc:
            raise HandlerError("model request failed: %s" % type(exc).__name__)
        if response.status_code >= 400:
            raise HandlerError(
                "model request failed with HTTP %d: %s"
                % (response.status_code, _short(response.text, 160))
            )
        try:
            data = response.json()
        except ValueError:
            raise HandlerError("model endpoint returned invalid JSON")
        if not isinstance(data, dict):
            raise HandlerError("model endpoint returned an unexpected response")
        choices = data.get("choices")
        if not isinstance(choices, list) or not choices:
            raise HandlerError("model response contained no choices")
        message = choices[0].get("message") if isinstance(choices[0], dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if isinstance(content, list):
            parts = []
            for part in content:
                if isinstance(part, dict) and part.get("type") in (None, "text"):
                    parts.append(str(part.get("text") or ""))
                elif isinstance(part, str):
                    parts.append(part)
            content = "".join(parts)
        if not isinstance(content, str):
            raise HandlerError("model response contained no text")
        content = _clean_model_text(content)
        if not content:
            raise HandlerError("model response contained no text")
        usage: Optional[Dict[str, Any]] = None
        tokens_in = 0
        tokens_out = 0
        raw_usage = data.get("usage")
        if isinstance(raw_usage, dict):
            tokens_in = _to_int(raw_usage.get("prompt_tokens", raw_usage.get("input_tokens", 0)))
            tokens_out = _to_int(
                raw_usage.get("completion_tokens", raw_usage.get("output_tokens", 0))
            )
            usage = {
                "tokens_in": tokens_in,
                "tokens_out": tokens_out,
            }
            total = raw_usage.get("total_tokens")
            if total is not None:
                usage["total_tokens"] = _to_int(total)
        cost_usd = self._resolve_cost_usd(response, data, tokens_in, tokens_out)
        if cost_usd is not None:
            if usage is None:
                usage = {"tokens_in": tokens_in, "tokens_out": tokens_out}
            usage["cost_usd"] = cost_usd
        return HandlerResult(text=content.strip(), usage=usage)

    def _resolve_cost_usd(
        self,
        response: httpx.Response,
        data: Dict[str, Any],
        tokens_in: int,
        tokens_out: int,
    ) -> Optional[float]:
        """Resolve non-negative cost in priority order; never raise into completion."""
        try:
            configured = _config_price_cost(self.model, tokens_in, tokens_out)
            if configured is not None:
                return configured
            header_value = _header_cost(response.headers)
            if header_value is not None:
                return header_value
            json_value = _json_cost(data)
            if json_value is not None:
                return json_value
            # FlightPlan's managed model proxy is not an OpenAI model pricing
            # catalog; rely on configured prices or proxy-reported cost fields.
            if (self.model.provider or "").strip().lower() == "flightplan":
                return None
            pricing, report_cost = _lookup_model_token_pricing(
                self._client,
                self.model.base_url,
                self.model.model,
                api_key=self.model.api_key or "",
                user_agent=self._user_agent,
                model_timeout=self.model.timeout,
            )
            if pricing is not None:
                cost = tokens_in * pricing[0] + tokens_out * pricing[1]
                if math.isfinite(cost) and cost >= 0:
                    return float(cost)
                return 0.0
            return 0.0 if report_cost else None
        except Exception:
            return 0.0

    def _messages_for_message(self, message: Dict[str, Any]) -> List[Dict[str, str]]:
        parts = []
        if message.get("project_id"):
            parts.append("project_id: %s" % message.get("project_id"))
        if message.get("task_id"):
            parts.append("task_id: %s" % message.get("task_id"))
        body = str(message.get("body") or "").strip()
        prompt = body
        if parts:
            prompt = "Context (%s)\n\n%s" % (", ".join(parts), body)
        prompt = _prepend_memory_context(prompt, message)
        return [
            {"role": "system", "content": self.model.system_prompt},
            {"role": "user", "content": prompt},
        ]

    def _messages_for_task(self, task: Dict[str, Any]) -> List[Dict[str, str]]:
        title = str(task.get("title") or "task").strip()
        description = str(task.get("description") or "").strip()
        prompt = "Task: %s\n\nDescription:\n%s" % (title, description or "(none)")
        prompt += "\n\nCarry out the task and reply with the result."
        if task.get("project_id"):
            prompt += "\nproject_id: %s" % task.get("project_id")
        prompt = _prepend_memory_context(prompt, task)
        return [
            {"role": "system", "content": self.model.system_prompt},
            {"role": "user", "content": prompt},
        ]

    def handle_message(self, message: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        return self._complete(self._messages_for_message(message))

    def handle_task(self, task: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        return self._complete(self._messages_for_task(task))


def _to_int(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


_SECRET_ENV_KEYS = ("FMC_AGENT_TOKEN", "FMC_TOKEN", "FMC_MODEL_API_KEY", "FMC_PASSWORD")


class CommandHandler(BaseHandler):
    """Run a configured argv command without a shell; JSON payload on stdin."""

    name = "command"

    def __init__(
        self,
        argv: Optional[List[str]],
        timeout: float = 30.0,
        cwd: Optional[str] = None,
        env: Optional[Dict[str, str]] = None,
    ) -> None:
        if not argv or not isinstance(argv, (list, tuple)):
            raise ConfigError("command handler requires a non-empty argv list")
        self.argv = [str(part) for part in argv]
        self.timeout = float(timeout)
        self.cwd = cwd
        base_env = dict(os.environ if env is None else env)
        for key in _SECRET_ENV_KEYS:
            base_env.pop(key, None)
        base_env["FMC_AGENT_HANDLER"] = "command"
        self.env = base_env

    def _run(self, payload: Dict[str, Any]) -> HandlerResult:
        try:
            completed = subprocess.run(
                self.argv,
                input=json.dumps(payload),
                text=True,
                capture_output=True,
                timeout=self.timeout,
                cwd=self.cwd,
                env=self.env,
                shell=False,
                check=False,
            )
        except subprocess.TimeoutExpired:
            raise HandlerError("command timed out after %gs" % self.timeout)
        except FileNotFoundError:
            raise HandlerError("command not found: %s" % self.argv[0])
        except PermissionError:
            raise HandlerError("command is not executable: %s" % self.argv[0])
        except OSError as exc:
            raise HandlerError("command could not be started: %s" % type(exc).__name__)
        if completed.returncode != 0:
            stderr = _short(completed.stderr, 160)
            raise HandlerError(
                "command exited with status %d%s"
                % (completed.returncode, (": %s" % stderr) if stderr else "")
            )
        return parse_command_output(completed.stdout, completed.stderr)

    def _payload(self, kind: str, agent: AgentConfig, item: Dict[str, Any]) -> Dict[str, Any]:
        return {
            "type": kind,
            kind: item,
            "agent": {"id": agent.agent_id, "name": agent.name},
        }

    def handle_message(self, message: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        return self._run(self._payload("message", config, message))

    def handle_task(self, task: Dict[str, Any], config: AgentConfig) -> HandlerResult:
        return self._run(self._payload("task", config, task))


def parse_command_output(stdout: str, stderr: str = "") -> HandlerResult:
    """Interpret a command handler's stdout.

    Plain text becomes the result text. A JSON object may carry ``text`` /
    ``reply`` / ``result``, an ``approval`` object (``title``, ``description``)
    and ``usage`` counters.
    """
    raw = (stdout or "").strip()
    if not raw:
        err = _short(stderr, 160)
        raise HandlerError("command produced no output%s" % ((" (stderr: %s)" % err) if err else ""))
    try:
        data = json.loads(raw)
    except ValueError:
        return HandlerResult(text=raw)
    if isinstance(data, str):
        return HandlerResult(text=data)
    if isinstance(data, dict):
        approval = _clean_approval(data.get("approval"))
        text_value = data.get("text")
        if text_value is None:
            text_value = data.get("reply")
        if text_value is None:
            text_value = data.get("result")
        if text_value is None:
            text_value = "" if approval else raw
        usage = data.get("usage") if isinstance(data.get("usage"), dict) else None
        return HandlerResult(text=str(text_value), approval=approval, usage=usage)
    return HandlerResult(text=raw)


def build_handler(config: AgentConfig, transport: Optional[httpx.BaseTransport] = None) -> BaseHandler:
    """Instantiate the handler selected by ``config.handler.type``."""
    handler_type = config.handler.type
    if handler_type == "echo":
        return EchoHandler()
    if handler_type == "noop":
        return NoopHandler(config.handler.noop_reply)
    if handler_type == "http":
        return HttpModelHandler(config.model, transport=transport)
    if handler_type == "cli":
        from .cli_handler import CliAgentHandler
        return CliAgentHandler()
    if handler_type == "command":
        return CommandHandler(
            config.handler.command, timeout=config.handler.timeout, cwd=config.handler.cwd
        )
    raise ConfigError("unknown handler type: %r" % handler_type)
