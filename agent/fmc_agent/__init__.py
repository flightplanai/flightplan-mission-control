"""FlightPlan Mission Control local agent runtime.

Public surface::

    from fmc_agent import load_agent_config, AgentRuntime, MissionControlClient

    config = load_agent_config()            # env + ~/.config/fmc/agent.json
    runtime = AgentRuntime(config)
    runtime.run()                            # heartbeat + poll loop
"""
__version__ = "0.1.0"

from .client import ApiConnectionError, ApiError, MissionControlClient
from .config import (
    DEFAULT_API_URL,
    AgentConfig,
    ConfigError,
    HandlerConfig,
    ModelConfig,
    default_agent_config_path,
    default_config_dir,
    load_agent_config,
    redact_token,
)
from .handlers import BaseHandler, CommandHandler, EchoHandler, HandlerError, HandlerResult, HttpModelHandler, NoopHandler, build_handler
from .runtime import AgentRuntime, AgentAuthError, CycleResult

__all__ = [
    "__version__",
    "AgentAuthError",
    "AgentConfig",
    "AgentRuntime",
    "ApiConnectionError",
    "ApiError",
    "BaseHandler",
    "CommandHandler",
    "ConfigError",
    "CycleResult",
    "DEFAULT_API_URL",
    "EchoHandler",
    "HandlerConfig",
    "HandlerError",
    "HandlerResult",
    "HttpModelHandler",
    "MissionControlClient",
    "ModelConfig",
    "NoopHandler",
    "build_handler",
    "default_agent_config_path",
    "default_config_dir",
    "load_agent_config",
    "redact_token",
]
