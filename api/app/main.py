"""FastAPI application entry point for FlightPlan Mission Control core API."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import __version__
from .config import get_settings
from .database import get_engine, init_db, register_extension_models
from .models import utcnow
from .routers.auth import router as auth_router
from .routers.core import router as core_router
from .routers.directives import router as directives_router
from .routers.events import router as events_router
from .routers.mcp import router as mcp_router
from .security_middleware import api_security_middleware

logger = logging.getLogger("fmc.api")


def _format_validation_error(exc: RequestValidationError) -> str:
    errors = exc.errors()
    if not errors:
        return "Invalid request"
    parts = []
    for error in errors[:5]:
        loc = ".".join(str(part) for part in error.get("loc", []) if part not in ("body", "query", "path"))
        msg = error.get("msg", "invalid value")
        parts.append(f"{loc}: {msg}" if loc else msg)
    return "; ".join(parts)


EXTENSION_ROUTER_MODULES = (
    "run_events",
    "approval_lifecycle",
    "pairing",
    "artifacts",
    "alerts",
    "leases",
    "pipelines",
    "memory_models",
    "governance",
    "voice",
    "dispatch",
    "reviews",
    "schedules",
    "knowledge",
    "security_guard",
    "system",
    "issues_sync",
    "session_controls",
    "connectors",
    "budgets",
    "blueprints",
    "git_workflows",
    "workflow_dag",
    "vector_memory",
    "ops_reports",
    "assistant",
)


def create_app() -> FastAPI:
    register_extension_models()
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        init_db()
        if importlib.util.find_spec(f"{__package__}.services_ops_reports") is not None:
            try:
                from . import services_ops_reports as _ops_reports
                _ensure = getattr(_ops_reports, "ensure_listener_registered", None)
                if callable(_ensure):
                    _ensure()
            except Exception:
                pass
        scheduler_handle = None
        sched_stop = None
        if importlib.util.find_spec(f"{__package__}.services_schedules") is not None:
            from . import services_schedules as _sched_svc
            starter = getattr(_sched_svc, "start_background_loop", None)
            stopper = getattr(_sched_svc, "stop_background_loop", None)
            if callable(starter):
                try:
                    scheduler_handle = starter(app)
                    sched_stop = stopper if callable(stopper) else None
                except Exception:
                    logger.warning("schedule background loop failed to start", exc_info=True)
        try:
            yield
        finally:
            if sched_stop is not None:
                try:
                    sched_stop(scheduler_handle)
                except Exception:
                    logger.debug("scheduler stop raised", exc_info=True)

    app = FastAPI(
        title="FlightPlan Mission Control API",
        description="Local-first Mission Control core API",
        version=__version__,
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Security headers are applied to JSON/API responses; the interactive
    # FastAPI documentation outside /api retains its normal assets.
    app.middleware("http")(api_security_middleware)

    @app.exception_handler(StarletteHTTPException)
    async def http_exception_handler(request: Request, exc: StarletteHTTPException):
        detail = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": detail},
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(request: Request, exc: RequestValidationError):
        return JSONResponse(
            status_code=422,
            content={"detail": _format_validation_error(exc)},
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception):
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error"},
        )

    app.include_router(auth_router)
    # Extension routers are included before core_router so static paths such as
    # /api/mc/approvals/history are never shadowed by /{approval_id} routes.
    import importlib
    import importlib.util

    for _mod_name in EXTENSION_ROUTER_MODULES:
        if importlib.util.find_spec(f"{__package__}.routers.{_mod_name}") is None:
            continue
        _mod = importlib.import_module(f"{__package__}.routers.{_mod_name}")
        app.include_router(_mod.router)
    app.include_router(core_router)
    app.include_router(directives_router)
    app.include_router(events_router)
    app.include_router(mcp_router)

    # Optional integrations module (owned separately). It must expose
    # ``api.app.integrations.router.router``; absence is fine in standalone
    # core builds and in isolated core tests.
    try:
        from .integrations.router import router as integrations_router
    except ImportError:
        integrations_router = None
    if integrations_router is not None:
        app.include_router(integrations_router)

    @app.get("/api/health", tags=["health"])
    def health() -> dict[str, Any]:
        # Liveness/readiness must reflect database reachability so Compose and
        # image healthchecks do not route traffic to an API with a broken DB.
        try:
            with get_engine().connect() as connection:
                connection.execute(text("SELECT 1"))
        except Exception as exc:
            # Never return DB URLs/driver strings (may embed credentials).
            logger.warning("Health check database probe failed (%s)", type(exc).__name__)
            return JSONResponse(
                status_code=503,
                content={"status": "unhealthy", "version": __version__, "time": utcnow().isoformat()},
            )
        return {"status": "ok", "version": __version__, "time": utcnow().isoformat()}

    return app


app = create_app()
