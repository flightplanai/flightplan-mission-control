"""``fmc-agent`` command line entry point."""
from __future__ import annotations

import argparse
import json
import logging
import sys
from typing import Any, Dict, Mapping, Optional

from . import __version__
from .config import ConfigError, load_agent_config, redact_token
from .handlers import build_handler
from .log import register_secret, setup_logging
from .runtime import AgentRuntime

HANDLER_CHOICES = ["echo", "noop", "http", "command"]


def execute_run(
    config_path: Optional[str] = None,
    handler: Optional[str] = None,
    once: bool = False,
    log_level: Optional[str] = None,
    api_url: Optional[str] = None,
    token: Optional[str] = None,
    name: Optional[str] = None,
    env: Optional[Mapping[str, str]] = None,
) -> int:
    """Load configuration and run the agent loop; returns a process exit code."""
    overrides: Dict[str, Any] = {}
    if handler:
        overrides["handler"] = handler
    if log_level:
        overrides["log_level"] = log_level
    if api_url:
        overrides["api_url"] = api_url
    if token:
        overrides["token"] = token
    if name:
        overrides["agent_name"] = name

    config = load_agent_config(path=config_path, env=env, overrides=overrides)
    setup_logging(config.log_level)
    register_secret(config.token)
    register_secret(config.model.api_key)
    runtime = AgentRuntime(config)
    try:
        return runtime.run(max_cycles=1 if once else None)
    except KeyboardInterrupt:
        return 0
    finally:
        runtime.close()


def execute_check(
    config_path: Optional[str] = None,
    ping: bool = False,
    env: Optional[Mapping[str, str]] = None,
) -> int:
    """Validate the config, optionally call ``GET /api/health``."""
    config = load_agent_config(path=config_path, env=env)
    handler = build_handler(config)
    closer = getattr(handler, "close", None)
    if callable(closer):
        closer()
    summary = config.redacted()
    payload: Dict[str, Any] = {"ok": True, "config": summary}
    exit_code = 0
    if ping:
        from .client import ApiError, MissionControlClient

        client = MissionControlClient(api_url=config.api_url, timeout=min(config.request_timeout, 5.0))
        try:
            health = client.health()
            payload["health"] = {"ok": True, "response": health}
        except ApiError as exc:
            payload["ok"] = False
            payload["health"] = {"ok": False, "error": str(exc)}
            exit_code = 1
        finally:
            client.close()
    print(json.dumps(payload, indent=2))
    return exit_code


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="fmc-agent",
        description="FlightPlan Mission Control local agent runtime",
    )
    parser.add_argument("--version", action="version", version="%(prog)s " + __version__)
    sub = parser.add_subparsers(dest="command", metavar="<command>")
    sub.required = True

    run_p = sub.add_parser("run", help="Run the heartbeat/poll agent loop")
    run_p.add_argument("--config", default=None, help="Path to agent config JSON (default: FMC_AGENT_CONFIG or ~/.config/fmc/agent.json)")
    run_p.add_argument("--handler", choices=HANDLER_CHOICES, default=None, help="Override handler type")
    run_p.add_argument("--once", action="store_true", help="Run a single cycle and exit")
    run_p.add_argument("--log-level", default=None, help="CRITICAL|ERROR|WARNING|INFO|DEBUG")
    run_p.add_argument("--api-url", default=None, help="Override Mission Control API URL")
    run_p.add_argument("--token", default=None, help="Override agent token (prefer FMC_AGENT_TOKEN)")
    run_p.add_argument("--name", default=None, help="Override agent name used in logs")

    check_p = sub.add_parser("check", help="Validate configuration and print a redacted summary")
    check_p.add_argument("--config", default=None, help="Path to agent config JSON")
    check_p.add_argument("--ping", action="store_true", help="Also call GET /api/health")
    return parser


def main(argv: Optional[list] = None, env: Optional[Mapping[str, str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "run":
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
        if args.command == "check":
            return execute_check(config_path=args.config, ping=args.ping, env=env)
        parser.print_help()
        return 2
    except ConfigError as exc:
        print("error: %s" % exc, file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        return 0
    except BrokenPipeError:
        return 0
    except Exception as exc:  # noqa: BLE001 - CLI boundary
        logging.getLogger("fmc_agent.cli").debug("unexpected failure", exc_info=True)
        print("error: unexpected failure: %s: %s" % (type(exc).__name__, exc), file=sys.stderr)
        return 1


def entrypoint() -> None:
    sys.exit(main())


if __name__ == "__main__":  # pragma: no cover
    entrypoint()
