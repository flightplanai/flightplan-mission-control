"""``fmc`` CLI: init, login, agent enroll/run, mcp serve, integration test."""
from __future__ import annotations

import argparse
import getpass
import json
import os
import sys
import traceback
from typing import Any, Dict, Mapping, Optional

from fmc_agent.cli import HANDLER_CHOICES, execute_run
from fmc_agent.client import ApiError, MissionControlClient
from fmc_agent.config import ConfigError

from . import __version__
from .config import (
    CliConfig,
    load_cli_config,
    normalize_api_url,
    resolve_agent_config_path,
    resolve_api_url,
    resolve_cli_config_path,
    resolve_user_token,
    save_cli_config,
)
from .enroll import enroll_agent, pair_agent
from .mcp_proxy import MCPProxy
from . import tui as _tui_module
from .tui import run_tui

_DEFAULT_TUI_RUNNER = run_tui

INTEGRATION_TYPES = ("flightplan", "local_models", "s3", "hosting", "agentic_hosting")


class CliError(Exception):
    """User-facing CLI failure with a process exit code."""

    def __init__(self, message: str, exit_code: int = 1) -> None:
        super().__init__(message)
        self.exit_code = exit_code


def _err(message: str) -> None:
    print(message, file=sys.stderr)


def _make_client(api_url: str, token: Optional[str], timeout: float = 15.0) -> MissionControlClient:
    return MissionControlClient(api_url=api_url, token=token, timeout=timeout)


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------

def cmd_init(args: argparse.Namespace, env: Mapping[str, str]) -> int:
    path = resolve_cli_config_path(args.config, env)
    exists = path.exists()
    if exists and not args.force:
        raise CliError("config already exists at %s; use --force to overwrite" % path, 1)
    cfg = CliConfig(path=str(path))
    loaded = False
    if exists:
        try:
            cfg = load_cli_config(str(path), env)
            loaded = True
        except ConfigError:
            if not args.force:
                raise
    if args.api_url:
        cfg.api_url = normalize_api_url(args.api_url)
    elif not loaded:
        cfg.api_url = normalize_api_url(env.get("FMC_API_URL") or cfg.api_url)
    if args.token is not None:
        cfg.token = args.token or None
    saved = save_cli_config(cfg, str(path))
    print("Wrote %s (mode 0600)" % saved)
    print("API URL: %s" % cfg.api_url)
    if not cfg.token:
        print("Next: fmc login --email <you@example.com>")
    return 0


def cmd_login(args: argparse.Namespace, env: Mapping[str, str]) -> int:
    cfg = load_cli_config(args.config, env)
    path = resolve_cli_config_path(args.config, env)
    api_url = resolve_api_url(cfg, args.api_url, env)

    email = args.email or env.get("FMC_EMAIL")
    password = args.password or env.get("FMC_PASSWORD")
    interactive = sys.stdin is not None and getattr(sys.stdin, "isatty", lambda: False)()
    if not email:
        if not interactive:
            raise CliError("email is required (pass --email or set FMC_EMAIL)", 1)
        email = input("Email: ").strip()
    if not password:
        if not interactive:
            raise CliError("password is required (pass --password or set FMC_PASSWORD)", 1)
        password = getpass.getpass("Password: ")
    if not email or not password:
        raise CliError("email and password are required", 1)

    client = _make_client(api_url, None, timeout=15.0)
    try:
        data = client.login(email, password)
    except ApiError as exc:
        if exc.status in (401, 403):
            raise CliError("login failed: invalid email or password", 1)
        raise CliError("login failed: %s" % exc, 1)
    finally:
        client.close()

    token = data.get("token") if isinstance(data, dict) else None
    if not token:
        raise CliError("login failed: API response did not include a token", 1)
    user = data.get("user") if isinstance(data.get("user"), dict) else {}
    cfg.api_url = api_url
    cfg.token = str(token)
    cfg.email = str(user.get("email") or email)
    saved = save_cli_config(cfg, str(path))
    name = user.get("name") or email
    role = user.get("role")
    print("Logged in as %s <%s>%s" % (name, cfg.email, (" (%s)" % role) if role else ""))
    print("Saved session to %s (mode 0600)" % saved)
    return 0


def _run_code_pairing(args: argparse.Namespace, env: Mapping[str, str]) -> int:
    cfg = load_cli_config(getattr(args, "config", None), env)
    api_url = resolve_api_url(cfg, args.api_url, env)
    output = resolve_agent_config_path(cfg, args.output, env)
    try:
        result = pair_agent(
            args.code,
            api_url,
            name=args.name,
            output_path=str(output),
            timeout=15.0,
        )
    except ConfigError:
        raise
    except ApiError as exc:
        raise CliError("pairing failed: %s" % exc, 1)

    if getattr(args, "json", False):
        print(
            json.dumps(
                {
                    "agent_id": result.agent_id,
                    "agent_name": result.agent_name,
                    "token_last_four": result.token_last_four,
                    "agent_config_path": result.agent_config_path,
                    "api_url": api_url,
                },
                indent=2,
            )
        )
        return 0
    print("Paired agent '%s' (%s)." % (result.agent_name, result.agent_id))
    print(
        "Agent token ending in %s stored in %s (mode 0600)"
        % (result.token_last_four, result.agent_config_path)
    )
    print("Run: fmc agent run --config %s" % result.agent_config_path)
    return 0


def cmd_agent_pair(args: argparse.Namespace, env: Mapping[str, str]) -> int:
    return _run_code_pairing(args, env)


def cmd_agent_enroll(args: argparse.Namespace, env: Mapping[str, str]) -> int:
    if getattr(args, "code", None):
        return _run_code_pairing(args, env)
    cfg = load_cli_config(args.config, env)
    api_url = resolve_api_url(cfg, args.api_url, env)
    token = resolve_user_token(cfg, args.token, env)
    if not token:
        raise CliError("not logged in: run `fmc login` first or pass --token", 1)
    handler = args.handler or "echo"
    model: Dict[str, Any] = {}
    if args.model_base_url:
        model["base_url"] = args.model_base_url
    if args.model_api_key:
        model["api_key"] = args.model_api_key
    if args.model_id:
        model["model"] = args.model_id
    if args.model_provider:
        model["provider"] = args.model_provider
    if handler == "http" and not (args.model_base_url and args.model_id):
        raise CliError("--handler http requires --model-base-url and --model-id", 1)
    if args.handler == "command":
        raise CliError("the command handler is configured in the agent config file, not via enroll", 1)
    scopes = [item.strip() for item in args.scopes.split(",") if item.strip()] if args.scopes else None
    output = resolve_agent_config_path(cfg, args.output, env)

    client = _make_client(api_url, token, timeout=15.0)
    try:
        result = enroll_agent(
            client,
            name=args.name,
            role=args.role,
            description=args.description,
            project_ids=args.project_id,
            agent_id=args.agent_id,
            scopes=scopes,
            token_label=args.label,
            handler=handler,
            model=model,
            output_path=str(output),
        )
    except ApiError as exc:
        raise CliError("enrollment failed: %s" % exc, 1)
    finally:
        client.close()

    if args.json:
        print(
            json.dumps(
                {
                    "agent_id": result.agent_id,
                    "agent_name": result.agent_name,
                    "created_agent": result.created_agent,
                    "token_last_four": result.token_last_four,
                    "token_id": result.token_id,
                    "agent_config_path": result.agent_config_path,
                    "api_url": api_url,
                },
                indent=2,
            )
        )
        return 0
    if result.created_agent:
        print("Enrolled agent '%s' (%s)." % (result.agent_name, result.agent_id))
    else:
        print("Using existing agent '%s' (%s) and issued a new token." % (result.agent_name, result.agent_id))
    print("Agent token stored in %s (mode 0600)" % result.agent_config_path)
    print("Run: fmc agent run --config %s" % result.agent_config_path)
    return 0


def cmd_agent_run(args: argparse.Namespace, env: Mapping[str, str]) -> int:
    return execute_run(
        config_path=args.config,
        handler=args.handler,
        once=args.once,
        log_level=args.log_level,
        api_url=args.api_url,
        token=args.token,
        name=args.name,
        env=env,
    )


def cmd_mcp_serve(args: argparse.Namespace, env: Mapping[str, str]) -> int:
    cfg = load_cli_config(args.config, env)
    api_url = resolve_api_url(cfg, args.api_url, env)
    token = resolve_user_token(cfg, args.token, env) or (env.get("FMC_AGENT_TOKEN") or "").strip() or None
    if not token:
        raise CliError("not logged in: run `fmc login`, pass --token, or set FMC_TOKEN/FMC_AGENT_TOKEN", 1)
    client = _make_client(api_url, token, timeout=float(args.timeout))
    proxy = MCPProxy(client, stdin=getattr(sys.stdin, "buffer", sys.stdin), stdout=getattr(sys.stdout, "buffer", sys.stdout))
    try:
        return proxy.serve()
    except KeyboardInterrupt:
        return 0
    except BrokenPipeError:
        return 0
    finally:
        client.close()


def cmd_integration_test(args: argparse.Namespace, env: Mapping[str, str]) -> int:
    cfg = load_cli_config(args.config, env)
    api_url = resolve_api_url(cfg, args.api_url, env)
    token = resolve_user_token(cfg, args.token, env)
    if not token:
        raise CliError("not logged in: run `fmc login` or pass --token", 1)
    client = _make_client(api_url, token, timeout=30.0)
    try:
        data = client.test_integration(args.type, timeout=30.0)
    except ApiError as exc:
        raise CliError("integration test failed: %s" % exc, 1)
    finally:
        client.close()

    if not isinstance(data, dict):
        data = {"ok": False, "message": "unexpected response from API"}
    ok = bool(data.get("ok"))
    if args.json:
        print(json.dumps(data, indent=2, sort_keys=True))
    else:
        print("%s: %s" % ("OK" if ok else "FAILED", args.type))
        message = data.get("message")
        if message:
            print("message: %s" % message)
        details = data.get("details")
        if details:
            print("details: %s" % json.dumps(details, sort_keys=True))
    return 0 if ok else 1


def cmd_tui(args: argparse.Namespace, env: Mapping[str, str]) -> int:
    cfg = load_cli_config(getattr(args, "config", None), env)
    api_url = resolve_api_url(cfg, args.api_url, env)
    token = (
        resolve_user_token(cfg, args.token, env)
        or (env.get("FMC_AGENT_TOKEN") or "").strip()
        or None
    )
    runner = run_tui if run_tui is not _DEFAULT_TUI_RUNNER else _tui_module.run_tui
    return runner(
        api_url,
        token,
        interval=args.interval,
        once=args.once,
        color=args.color,
    )


# ---------------------------------------------------------------------------
# Parser
# ---------------------------------------------------------------------------

def _add_connection_args(parser: argparse.ArgumentParser, include_config: bool = True) -> None:
    parser.add_argument("--api-url", default=None, help="Mission Control API URL (default: FMC_API_URL or config)")
    parser.add_argument("--token", default=None, help="Bearer token (default: FMC_TOKEN or stored login)")
    if include_config:
        parser.add_argument("--config", default=None, help="Path to fmc CLI config (default: FMC_CONFIG or ~/.config/fmc/config.json)")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="fmc",
        description="FlightPlan Mission Control command line interface",
    )
    parser.add_argument("--version", action="version", version="%(prog)s " + __version__)
    sub = parser.add_subparsers(dest="command", metavar="<command>")
    sub.required = True

    # fmc init
    init_p = sub.add_parser("init", help="Write a local fmc config file (mode 0600)")
    _add_connection_args(init_p)
    init_p.add_argument("--force", action="store_true", help="Overwrite an existing config file")
    init_p.set_defaults(func=cmd_init)

    # fmc login
    login_p = sub.add_parser("login", help="Log in with email and password and store the session token")
    _add_connection_args(login_p)
    login_p.add_argument("--email", default=None, help="Account email")
    login_p.add_argument("--password", default=None, help="Account password (prefer prompting or FMC_PASSWORD)")
    login_p.set_defaults(func=cmd_login)

    # fmc agent ...
    agent_p = sub.add_parser("agent", help="Enroll and run a local agent")
    agent_sub = agent_p.add_subparsers(dest="agent_command", metavar="<action>")
    agent_sub.required = True

    enroll_p = agent_sub.add_parser("enroll", help="Create/register an agent and store its token (0600)")
    enroll_p.add_argument("--code", default=None, help="One-time enrollment code to pair without admin login")
    enroll_p.add_argument("--name", default=None, help="Agent name (required for a new agent)")
    enroll_p.add_argument("--role", default=None, help="Agent role")
    enroll_p.add_argument("--description", default=None, help="Agent description")
    enroll_p.add_argument("--project-id", action="append", default=None, help="Project id to attach (repeatable)")
    enroll_p.add_argument("--agent-id", default=None, help="Enroll a token for an existing agent")
    enroll_p.add_argument("--scopes", default=None, help="Comma-separated token scopes")
    enroll_p.add_argument("--label", default="fmc-cli", help="Token label (default: fmc-cli)")
    enroll_p.add_argument("--handler", choices=HANDLER_CHOICES, default="echo", help="Initial handler type (default: echo)")
    enroll_p.add_argument("--model-base-url", default=None, help="OpenAI-compatible base URL (for --handler http)")
    enroll_p.add_argument("--model-api-key", default=None, help="Model API key (stored in the agent config, 0600)")
    enroll_p.add_argument("--model-id", default=None, help="Model id (for --handler http)")
    enroll_p.add_argument("--model-provider", default=None, help="openai_compatible or flightplan")
    _add_connection_args(enroll_p)
    enroll_p.add_argument("--output", default=None, help="Agent config output path (default: ~/.config/fmc/agent.json)")
    enroll_p.add_argument("--json", action="store_true", help="Print machine-readable output")
    enroll_p.set_defaults(func=cmd_agent_enroll)

    pair_p = agent_sub.add_parser("pair", help="Pair with a one-time enrollment code (no admin login needed)")
    pair_p.add_argument("--code", required=True, help="One-time fpair_ enrollment code")
    pair_p.add_argument("--api-url", default=None, help="Mission Control API URL (default: FMC_API_URL or config)")
    pair_p.add_argument("--name", default=None, help="Optional agent name override when creating an agent")
    pair_p.add_argument("--config", default=None, help="Optional fmc CLI config path for default API URL")
    pair_p.add_argument("--output", default=None, help="Agent config output path (default: ~/.config/fmc/agent.json)")
    pair_p.add_argument("--json", action="store_true", help="Print non-secret machine-readable summary")
    pair_p.set_defaults(func=cmd_agent_pair)

    run_p = agent_sub.add_parser("run", help="Run the agent runtime (fmc_agent)")
    run_p.add_argument("--config", default=None, help="Path to the agent config JSON (default: FMC_AGENT_CONFIG or ~/.config/fmc/agent.json)")
    run_p.add_argument("--handler", choices=HANDLER_CHOICES, default=None, help="Override handler type")
    run_p.add_argument("--once", action="store_true", help="Run a single cycle and exit")
    run_p.add_argument("--log-level", default=None, help="CRITICAL|ERROR|WARNING|INFO|DEBUG")
    run_p.add_argument("--api-url", default=None, help="Override Mission Control API URL")
    run_p.add_argument("--token", default=None, help="Override the agent token (prefer FMC_AGENT_TOKEN)")
    run_p.add_argument("--name", default=None, help="Override agent name used in logs")
    run_p.set_defaults(func=cmd_agent_run)

    # fmc mcp serve
    mcp_p = sub.add_parser("mcp", help="MCP helpers")
    mcp_sub = mcp_p.add_subparsers(dest="mcp_command", metavar="<action>")
    mcp_sub.required = True
    serve_p = mcp_sub.add_parser("serve", help="Run a stdio JSON-RPC proxy to POST /api/mc/mcp")
    _add_connection_args(serve_p)
    serve_p.add_argument("--timeout", type=float, default=30.0, help="Upstream request timeout in seconds (default: 30)")
    serve_p.set_defaults(func=cmd_mcp_serve)

    # fmc integration test <type>
    integration_p = sub.add_parser("integration", help="Integration helpers")
    integration_sub = integration_p.add_subparsers(dest="integration_command", metavar="<action>")
    integration_sub.required = True
    test_p = integration_sub.add_parser("test", help="Call the API integration test endpoint")
    test_p.add_argument("type", choices=list(INTEGRATION_TYPES), help="Integration type to test")
    _add_connection_args(test_p)
    test_p.add_argument("--json", action="store_true", help="Print the raw JSON response")
    test_p.set_defaults(func=cmd_integration_test)

    # fmc tui
    tui_p = sub.add_parser("tui", help="Show the fleet terminal dashboard")
    _add_connection_args(tui_p)
    tui_p.add_argument("--interval", type=float, default=5.0, help="Refresh interval in seconds (default: 5)")
    tui_p.add_argument("--once", action="store_true", help="Print one dashboard frame and exit")
    tui_p.add_argument("--color", action="store_true", help="Enable ANSI colors")
    tui_p.set_defaults(func=cmd_tui)

    return parser


def main(argv: Optional[list] = None, env: Optional[Mapping[str, str]] = None) -> int:
    env = os.environ if env is None else env
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        result = args.func(args, env)
        return int(result) if isinstance(result, int) else 0
    except CliError as exc:
        _err("error: %s" % exc)
        return exc.exit_code
    except ConfigError as exc:
        _err("error: %s" % exc)
        return 2
    except ApiError as exc:
        _err("error: %s" % exc)
        return 1
    except KeyboardInterrupt:
        _err("interrupted")
        return 130
    except BrokenPipeError:
        return 0
    except Exception as exc:  # noqa: BLE001 - CLI boundary
        if env.get("FMC_DEBUG"):
            traceback.print_exc()
        _err("error: unexpected failure: %s: %s" % (type(exc).__name__, exc))
        return 1


def entrypoint() -> None:
    sys.exit(main())


if __name__ == "__main__":  # pragma: no cover
    entrypoint()
