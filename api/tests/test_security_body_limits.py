"""Request-size enforcement for bodies without a trustworthy declared length."""

from __future__ import annotations

import asyncio
import json

from fastapi import FastAPI, Request, WebSocket
from fastapi.testclient import TestClient
import pytest

from app.security_middleware import CONTENT_LENGTH_LIMITS, api_security_middleware


def _asgi_post(app, path: str, chunks: tuple[bytes, ...], headers: dict[str, str] | None = None):
    async def run():
        messages = [
            {"type": "http.request", "body": chunk, "more_body": index < len(chunks) - 1}
            for index, chunk in enumerate(chunks)
        ] or [{"type": "http.request", "body": b"", "more_body": False}]
        receive_index = 0
        sent = []

        async def receive():
            nonlocal receive_index
            if receive_index < len(messages):
                message = messages[receive_index]
                receive_index += 1
                return message
            return {"type": "http.disconnect"}

        async def send(message):
            sent.append(message)

        raw_headers = [(b"host", b"testserver")]
        raw_headers.extend(
            (name.lower().encode(), value.encode()) for name, value in (headers or {}).items()
        )
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "root_path": "",
            "query_string": b"",
            "headers": raw_headers,
            "client": ("testclient", 50000),
            "server": ("testserver", 80),
        }
        await app(scope, receive, send)
        start = next(message for message in sent if message["type"] == "http.response.start")
        return {
            "status": start["status"],
            "headers": {
                name.decode(): value.decode()
                for name, value in start.get("headers", [])
            },
            "body": b"".join(
                message.get("body", b"")
                for message in sent
                if message["type"] == "http.response.body"
            ),
        }

    return asyncio.run(run())


def _limited_app(path: str):
    app = FastAPI()
    app.middleware("http")(api_security_middleware)
    state = {
        "handler_calls": 0,
        "mutations": 0,
        "chunks": [],
        "content_lengths": [],
    }

    @app.post(path)
    async def limited_endpoint(request: Request):
        state["handler_calls"] += 1
        state["mutations"] += 1
        state["content_lengths"].append(request.headers.get("content-length"))
        async for chunk in request.stream():
            if chunk:
                state["chunks"].append(chunk)
        return {
            "body_size": sum(len(chunk) for chunk in state["chunks"]),
            "chunk_sizes": [len(chunk) for chunk in state["chunks"]],
        }

    return app, state


@pytest.mark.parametrize("path", sorted(CONTENT_LENGTH_LIMITS))
def test_chunked_body_over_path_limit_is_rejected_before_handler(path):
    max_bytes = CONTENT_LENGTH_LIMITS[path]
    app, state = _limited_app(path)

    response = _asgi_post(app, path, (b"x" * max_bytes, b"x"))

    assert response["status"] == 413
    assert json.loads(response["body"]) == {"detail": "Request body too large"}
    assert response["headers"]["x-content-type-options"] == "nosniff"
    assert state["handler_calls"] == 0
    assert state["mutations"] == 0


@pytest.mark.parametrize("path", sorted(CONTENT_LENGTH_LIMITS))
def test_chunked_body_at_exact_path_limit_reaches_handler(path):
    max_bytes = CONTENT_LENGTH_LIMITS[path]
    app, state = _limited_app(path)

    response = _asgi_post(app, path, (b"x" * (max_bytes - 1), b"x"))

    assert response["status"] == 200
    assert json.loads(response["body"]) == {
        "body_size": max_bytes,
        "chunk_sizes": [max_bytes - 1, 1],
    }
    assert state["handler_calls"] == 1
    assert state["mutations"] == 1
    assert state["content_lengths"] == [None]


def test_normal_chunked_body_preserves_downstream_chunks():
    app, state = _limited_app("/api/auth/login")

    response = _asgi_post(
        app,
        "/api/auth/login",
        (b'{"email":', b'"person@example.test",', b'"password":"secret"}'),
    )

    assert response["status"] == 200
    assert json.loads(response["body"]) == {"body_size": 51, "chunk_sizes": [9, 22, 20]}
    assert state["handler_calls"] == 1
    assert state["content_lengths"] == [None]


def test_under_declared_body_is_limited_by_actual_received_bytes():
    max_bytes = CONTENT_LENGTH_LIMITS["/api/mc/messages"]
    app, state = _limited_app("/api/mc/messages")

    response = _asgi_post(
        app,
        "/api/mc/messages",
        (b"x" * max_bytes, b"x"),
        headers={"content-length": "1"},
    )

    assert response["status"] == 413
    assert json.loads(response["body"]) == {"detail": "Request body too large"}
    assert state["handler_calls"] == 0
    assert state["mutations"] == 0


def test_declared_oversize_body_is_rejected_without_reading():
    app, state = _limited_app("/api/auth/login")
    body_read = False

    def body():
        nonlocal body_read
        body_read = True
        yield b"x"

    with TestClient(app) as client:
        response = client.post(
            "/api/auth/login",
            content=body(),
            headers={"content-length": str(CONTENT_LENGTH_LIMITS["/api/auth/login"] + 1)},
        )

    assert response.status_code == 413
    assert response.json() == {"detail": "Request body too large"}
    assert body_read is False
    assert state["handler_calls"] == 0
    assert state["mutations"] == 0


def test_non_http_websocket_scope_bypasses_http_body_checks():
    app = FastAPI()
    app.middleware("http")(api_security_middleware)

    @app.websocket("/ws")
    async def websocket_endpoint(websocket: WebSocket):
        await websocket.accept()
        await websocket.send_text(await websocket.receive_text())
        await websocket.close()

    with TestClient(app) as client:
        with client.websocket_connect("/ws") as websocket:
            websocket.send_text("still connected")
            assert websocket.receive_text() == "still connected"
