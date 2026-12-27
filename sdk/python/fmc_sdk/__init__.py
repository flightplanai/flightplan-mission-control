"""FlightPlan Mission Control cross-framework Python SDK."""

from .adapters import (
    AutoGenBridge,
    OpenClawBridge,
    crewai_task_hook,
    langgraph_node,
    register_with_crew,
    run_worker_loop,
)
from .client import FMCAdapter, FMCApiError, FMCClient

__version__ = "0.1.0"

__all__ = [
    "FMCClient",
    "FMCAdapter",
    "FMCApiError",
    "run_worker_loop",
    "crewai_task_hook",
    "register_with_crew",
    "langgraph_node",
    "AutoGenBridge",
    "OpenClawBridge",
    "__version__",
]
