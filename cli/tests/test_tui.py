"""Tests for the ``fmc tui`` terminal dashboard."""
from __future__ import annotations

import httpx

from fmc_cli import tui
from fmc_cli.main import build_parser, cmd_tui, main
from fmc_cli.tui import fetch_snapshot, render_tui_frame, run_tui


def _sample_snapshot() -> dict:
    return {
        "api_url": "http://localhost:4100",
        "agents": [
            {"name": "zeta-offline", "status": "offline", "role": "worker"},
            {"name": "alpha-online", "status": "online", "role": "coder"},
            {"name": "beta-online", "status": "online", "role": "reviewer"},
        ],
        "tasks": [
            {"title": "Implement dashboard", "status": "in_progress"},
            {"title": "Finished migration", "status": "done"},
            {"title": "Queue item", "status": "queued"},
        ],
        "approvals": [{"id": "a1", "title": "Deploy"}],
    }


# -- render_tui_frame ---------------------------------------------------------


def test_render_plain_has_zero_ansi_and_expected_sections():
    frame = render_tui_frame(_sample_snapshot(), width=100, color=False, now_iso="2026-12-24T12:00:00Z")
    assert "\x1b" not in frame
    assert "FlightPlan Mission Control — fleet overview" in frame
    assert "API: http://localhost:4100" in frame
    assert "Agents: 2 online / 3 total | Open tasks: 2 | Approvals pending: 1" in frame
    assert "queued 1 · in_progress 1 · review 0 · blocked 0 · done 1 · failed 0" in frame
    assert "2026-12-24T12:00:00Z" in frame
    # Online agents come first and sorted by name; done task omitted.
    lines = frame.splitlines()
    alpha_idx = next(i for i, line in enumerate(lines) if "alpha-online" in line)
    beta_idx = next(i for i, line in enumerate(lines) if "beta-online" in line)
    zeta_idx = next(i for i, line in enumerate(lines) if "zeta-offline" in line)
    assert alpha_idx < beta_idx < zeta_idx
    assert "Finished migration" not in frame
    assert "[in_progress] Implement dashboard" in frame


def test_render_color_has_balanced_ansi_and_lines_within_width():
    for width in (10, 40, 100, 160, 500):
        frame = render_tui_frame(_sample_snapshot(), width=width, color=True, now_iso="now")
        assert "\x1b[36m" in frame
        assert "\x1b[0m" in frame
        assert frame.count("\x1b[36m") == frame.count("\x1b[0m")
        effective_w = max(40, min(width, 160))
        for line in frame.splitlines():
            assert len(line) <= effective_w
            assert "\x1b" not in line or line.endswith("\x1b[0m")


def test_render_width_clamping_plain():
    for requested, expected_max in [(0, 100), (1, 40), (39, 40), (40, 40), (80, 80), (999, 160)]:
        frame = render_tui_frame(_sample_snapshot(), width=requested, color=False)
        assert max(len(line) for line in frame.splitlines()) <= expected_max


def test_render_handles_empty_and_partial_snapshots():
    for snap in ({}, {"agents": None, "tasks": None, "approvals": "bad"}, {"tasks": [{"title": "X" * 500, "status": "queued"}]}):
        frame = render_tui_frame(snap, width=40)
        assert "\x1b" not in frame
        assert frame.splitlines()[0].startswith("FlightPlan Mission Control")
        assert all(len(line) <= 40 for line in frame.splitlines())


def test_render_caps_agents_and_tasks():
    snap = {
        "agents": [{"name": f"a{i:02d}", "status": "offline", "role": "r"} for i in range(30)],
        "tasks": [{"title": f"t{i}", "status": "queued"} for i in range(25)],
    }
    frame = render_tui_frame(snap, width=120)
    assert "a11" in frame
    assert "a12" not in frame
    assert "[queued] t9" in frame
    assert "[queued] t10" not in frame


# -- fetch_snapshot and run_tui -----------------------------------------------


def test_fetch_snapshot_handles_list_and_dict_shapes():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/mc/agents":
            return httpx.Response(200, json=[{"id": "1", "name": "a", "status": "online"}])
        if request.url.path == "/api/mc/tasks":
            assert request.url.params.get("limit") == "200"
            return httpx.Response(200, json={"items": [{"id": "t1", "status": "queued", "title": "T"}], "total": 1})
        if request.url.path == "/api/mc/approvals":
            assert request.url.params.get("status") == "pending"
            return httpx.Response(200, json={"items": [], "total": 0})
        return httpx.Response(404, json={"detail": "not found"})

    transport = httpx.MockTransport(handler)
    with httpx.Client(transport=transport, base_url="http://test") as client:
        snap = fetch_snapshot(client)
    assert len(snap["agents"]) == 1
    assert len(snap["tasks"]) == 1
    assert snap["approvals"] == []
    assert snap["warning"] == ""


def test_fetch_snapshot_offline_warns_and_does_not_raise():
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    transport = httpx.MockTransport(handler)
    with httpx.Client(transport=transport, base_url="http://offline") as client:
        snap = fetch_snapshot(client)
        assert snap["agents"] == [] and snap["tasks"] == [] and snap["approvals"] == []
        assert snap["warning"]
        frame = render_tui_frame(snap)
        assert "Warning:" in frame


def test_run_tui_once_with_injected_client_closes_only_self_created():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"items": []})

    client = httpx.Client(transport=httpx.MockTransport(handler), base_url="http://test")
    rc = run_tui("http://test", "tok", once=True, width=80, client=client)
    assert rc == 0
    # Caller-supplied client stays open and usable.
    assert client.get("/api/mc/agents").status_code == 200
    client.close()


def test_run_tui_once_creates_and_closes_own_client(monkeypatch, capsys):
    created = {}

    class FakeClient(httpx.Client):
        def __init__(self, **kwargs):
            super().__init__(transport=httpx.MockTransport(lambda req: httpx.Response(200, json={"items": []})), **kwargs)
            created["client"] = self

    monkeypatch.setattr("fmc_cli.tui.httpx.Client", FakeClient)
    rc = run_tui("http://test", None, once=True, width=60)
    assert rc == 0
    assert created["client"].is_closed
    out = capsys.readouterr().out
    assert "FlightPlan Mission Control" in out


def test_run_tui_interactive_keyboard_interrupt_returns_zero(monkeypatch, capsys):
    client = httpx.Client(transport=httpx.MockTransport(lambda req: httpx.Response(200, json=[])), base_url="http://t")

    def fake_sleep(seconds):
        raise KeyboardInterrupt

    monkeypatch.setattr(tui.time, "sleep", fake_sleep)
    rc = run_tui("http://t", None, interval=2.0, once=False, color=True, client=client)
    assert rc == 0
    out = capsys.readouterr().out
    assert "\x1b[2J\x1b[H" in out
    assert "\x1b[0m" in out
    client.close()


# -- CLI wiring ---------------------------------------------------------------


def test_tui_parser_registration_and_defaults():
    args = build_parser().parse_args(["tui"])
    assert args.command == "tui"
    assert args.func is cmd_tui
    assert args.interval == 5.0
    assert args.once is False
    assert args.color is False
    custom = build_parser().parse_args(["tui", "--interval", "2.5", "--once", "--color", "--api-url", "http://x"])
    assert custom.interval == 2.5 and custom.once and custom.color and custom.api_url == "http://x"


def test_cmd_tui_resolves_token_fallback_and_args(monkeypatch):
    calls = {}

    def fake_run(api_url, token, interval=5.0, once=False, color=False):
        calls.update(api_url=api_url, token=token, interval=interval, once=once, color=color)
        return 0

    monkeypatch.setattr("fmc_cli.main.run_tui", fake_run)
    args = build_parser().parse_args(["tui", "--api-url", "http://example:4100", "--once", "--interval", "3"])
    rc = cmd_tui(args, {"FMC_AGENT_TOKEN": " agent-tok "})
    assert rc == 0
    assert calls == {
        "api_url": "http://example:4100",
        "token": "agent-tok",
        "interval": 3.0,
        "once": True,
        "color": False,
    }


def test_main_tui_once_via_httpx_client_monkeypatch(monkeypatch, capsys):
    """Full main([...]) path with httpx.Client monkeypatched on fmc_cli.tui."""
    seen = {}

    class FakeClient(httpx.Client):
        def __init__(self, **kwargs):
            seen["base_url"] = kwargs.get("base_url")
            seen["headers"] = kwargs.get("headers")
            transport = httpx.MockTransport(
                lambda req: httpx.Response(200, json={"items": [{"name": "bot", "status": "online"}]})
            )
            super().__init__(transport=transport, **kwargs)

    monkeypatch.setattr("fmc_cli.tui.httpx.Client", FakeClient)
    rc = main(["tui", "--api-url", "http://test", "--token", "tok", "--once"], env={})
    assert rc == 0
    assert seen["base_url"] == "http://test"
    assert seen["headers"] == {"Authorization": "Bearer tok"}
    out = capsys.readouterr().out
    assert "bot" in out
    assert "\x1b" not in out


def test_main_tui_once_offline_returns_zero(capsys):
    import socket

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]

    rc = main(["tui", "--api-url", f"http://127.0.0.1:{port}", "--token", "tok", "--once"], env={})
    assert rc == 0
    out = capsys.readouterr().out
    assert "FlightPlan Mission Control" in out
    assert "Warning:" in out
