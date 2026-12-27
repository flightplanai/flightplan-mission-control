"""stdio JSON-RPC proxy that forwards MCP requests to ``POST /api/mc/mcp``.

``fmc mcp serve`` speaks newline-delimited JSON-RPC on stdin/stdout (MCP stdio
transport; ``Content-Length`` framing is also accepted and mirrored). Every
request that carries an ``id`` is forwarded verbatim to Mission Control with
the configured bearer token; responses are normalised back to JSON-RPC 2.0.
Notifications (no ``id``) never produce output.
"""
from __future__ import annotations

import json
import sys
from dataclasses import dataclass
from typing import Any, Dict, Iterator, Optional, Tuple, Union

from fmc_agent.client import ApiError

__all__ = ["MCPProxy", "ParseFailure", "iter_messages"]


@dataclass
class ParseFailure:
    """Marker yielded for input that could not be parsed as JSON-RPC."""

    detail: str


def _decode(raw: Union[bytes, str]) -> str:
    if isinstance(raw, bytes):
        return raw.decode("utf-8", errors="replace")
    return raw


def _read_exact(stream: Any, length: int) -> Union[bytes, str]:
    """Read exactly ``length`` UTF-8 bytes without over-reading the next frame.

    Binary streams read byte counts directly; text streams count encoded UTF-8
    bytes so multibyte characters do not cause ``stream.read(length)`` to consume
    characters belonging to a subsequent frame.
    """
    if length == 0:
        return b""
    first = stream.read(1)
    if first is None or first == b"" or first == "":
        return first
    if isinstance(first, bytes):
        chunks = bytearray(first)
        while len(chunks) < length:
            chunk = stream.read(length - len(chunks))
            if not chunk:
                break
            chunks.extend(chunk)
        return bytes(chunks)
    parts = [first]
    byte_count = len(first.encode("utf-8"))
    while byte_count < length:
        char = stream.read(1)
        if not char:
            break
        parts.append(char)
        byte_count += len(char.encode("utf-8"))
    return "".join(parts)


def iter_messages(stream: Any) -> Iterator[Tuple[Any, str]]:
    """Yield ``(payload, framing)`` pairs from a binary or text stream."""
    while True:
        line = stream.readline()
        if line is None or line == b"" or line == "":
            return
        text = _decode(line).strip()
        if not text:
            continue
        if text.lower().startswith("content-length:"):
            bad_header: Optional[str] = None
            try:
                length = int(text.split(":", 1)[1].strip())
            except (IndexError, ValueError):
                length = 0
                bad_header = "invalid Content-Length header"
            else:
                if length < 0:
                    bad_header = "negative Content-Length"
            truncated = False
            while True:
                header = stream.readline()
                if header is None or header == b"" or header == "":
                    truncated = True
                    break
                if _decode(header).strip() == "":
                    break
            if truncated:
                return
            if bad_header:
                # Framing is unusable; reply newline-delimited so clients can resync.
                yield ParseFailure(bad_header), "newline"
                continue
            body = _read_exact(stream, length)
            if body is None:
                return
            actual = len(body) if isinstance(body, bytes) else len(body.encode("utf-8"))
            body_text = _decode(body)
            if actual < length:
                yield ParseFailure("truncated message body"), "content-length"
                return
            try:
                yield json.loads(body_text), "content-length"
            except ValueError:
                yield ParseFailure("invalid JSON"), "content-length"
            continue
        try:
            yield json.loads(text), "newline"
        except ValueError:
            yield ParseFailure("invalid JSON"), "newline"


class MCPProxy:
    """Forwards JSON-RPC messages to Mission Control over HTTP."""

    def __init__(self, client: Any, stdin: Any = None, stdout: Any = None) -> None:
        self.client = client
        self.stdin = stdin if stdin is not None else getattr(sys.stdin, "buffer", sys.stdin)
        self.stdout = stdout if stdout is not None else getattr(sys.stdout, "buffer", sys.stdout)

    # -- stdio loop ------------------------------------------------------
    def serve(self) -> int:
        """Process messages until EOF. Returns 0."""
        for payload, framing in iter_messages(self.stdin):
            if isinstance(payload, ParseFailure):
                self._write(self._error(None, -32700, "Parse error: %s" % payload.detail), framing)
                continue
            response = self.handle(payload)
            if response is not None:
                self._write(response, framing)
        return 0

    # -- JSON-RPC dispatch ----------------------------------------------
    def handle(self, payload: Any) -> Any:
        if isinstance(payload, list):
            if not payload:
                return self._error(None, -32600, "Invalid Request: empty batch")
            responses = []
            for item in payload:
                response = self.handle_one(item)
                if response is not None:
                    responses.append(response)
            return responses or None
        return self.handle_one(payload)

    def handle_one(self, message: Any) -> Optional[Dict[str, Any]]:
        if not isinstance(message, dict):
            return self._error(None, -32600, "Invalid Request")
        request_id = message.get("id")
        if not isinstance(request_id, (str, int)) or isinstance(request_id, bool):
            request_id = None
        method = message.get("method")
        if message.get("jsonrpc") != "2.0" or not isinstance(method, str) or not method:
            return self._error(request_id, -32600, "Invalid Request")
        if method.startswith("notifications/"):
            # Lifecycle notifications are client -> server only; nothing to answer.
            return None
        if "id" not in message:
            # Other notifications: forward best-effort and never reply.
            try:
                self.client.mcp(message)
            except ApiError:
                pass
            return None
        try:
            upstream = self.client.mcp(message)
        except ApiError as exc:
            return self._map_api_error(exc, request_id)
        except Exception as exc:  # noqa: BLE001 - keep the stdio loop alive
            return self._error(request_id, -32603, "Proxy failure: %s" % type(exc).__name__)
        return self._normalize(upstream, request_id)

    # -- helpers ---------------------------------------------------------
    @staticmethod
    def _error(request_id: Any, code: int, message: str) -> Dict[str, Any]:
        return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}

    def _map_api_error(self, exc: ApiError, request_id: Any) -> Dict[str, Any]:
        if exc.is_auth:
            return self._error(
                request_id, -32001, "Unauthorized: Mission Control rejected the bearer token"
            )
        if exc.status is None:
            text = str(exc.detail)
            if "timed out" in text.lower():
                return self._error(request_id, -32603, "Mission Control MCP request timed out")
            return self._error(request_id, -32603, "Mission Control API unreachable: %s" % text)
        if exc.status == 404:
            return self._error(
                request_id, -32601, "Method not found: MCP endpoint is not available on this server"
            )
        if exc.status in (400, 422):
            return self._error(request_id, -32602, "Invalid params: %s" % exc.detail)
        if exc.status == 429:
            return self._error(request_id, -32000, "Rate limited by Mission Control")
        if exc.status == 200:
            return self._error(
                request_id, -32603, "Mission Control MCP endpoint returned invalid JSON"
            )
        if exc.status >= 500:
            return self._error(request_id, -32603, "Mission Control MCP error: %s" % exc.detail)
        return self._error(
            request_id,
            -32603,
            "Mission Control rejected the request (HTTP %s): %s" % (exc.status, exc.detail),
        )

    def _normalize(self, upstream: Any, request_id: Any) -> Dict[str, Any]:
        if isinstance(upstream, dict) and ("result" in upstream or upstream.get("error") is not None):
            out: Dict[str, Any] = dict(upstream)
            out["jsonrpc"] = "2.0"
            out["id"] = request_id
            error = out.get("error")
            if error is not None:
                if isinstance(error, str):
                    error = {"code": -32000, "message": error}
                elif isinstance(error, dict):
                    error = dict(error)
                    error.setdefault("code", -32000)
                    if not isinstance(error.get("message"), str) or not error.get("message"):
                        error["message"] = "Upstream error"
                else:
                    error = {"code": -32000, "message": str(error)}
                out["error"] = error
                out.pop("result", None)
            else:
                out.pop("error", None)
            return out
        return {"jsonrpc": "2.0", "id": request_id, "result": upstream}

    def _write(self, response: Any, framing: str = "newline") -> None:
        text = json.dumps(response, separators=(",", ":"), ensure_ascii=False)
        if framing == "content-length":
            body = text.encode("utf-8")
            data = ("Content-Length: %d\r\n\r\n" % len(body)).encode("ascii") + body
        else:
            data = (text + "\n").encode("utf-8")
        stream = self.stdout
        try:
            stream.write(data)
        except TypeError:
            stream.write(data.decode("utf-8"))
        flush = getattr(stream, "flush", None)
        if callable(flush):
            flush()
