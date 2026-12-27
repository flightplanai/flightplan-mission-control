"""Self-hosted FlightPlan Assistant settings, token onboarding and chat endpoints."""

from __future__ import annotations

import uuid
from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import assistant_service, models
from ..audit import record_audit
from ..deps import Principal, get_current_user, get_db
from ..models import utcnow
from ..models_assistant import AssistantConnection

router = APIRouter(prefix="/api/mc/assistant", tags=["assistant"])

TOKEN_REQUEST_INSTRUCTIONS = [
    "Sign in to FlightPlan in the tab that just opened (create an account first if needed).",
    "Click Create API key, name it Self-hosted Mission Control and set a monthly spend limit.",
    "Copy the sk-pr-... key shown once and paste it below — we verify and store it only on this server.",
]


class AssistantSettingsOut(BaseModel):
    configured: bool
    mode: Optional[str] = None
    provider: Optional[str] = None
    base_url: Optional[str] = None
    model: Optional[str] = None
    token_preview: Optional[str] = None
    updated_at: Optional[str] = None


class AssistantSettingsPut(BaseModel):
    mode: Literal["flightplan_token", "byok"]
    token: str = Field(min_length=8, max_length=2000)
    provider: Optional[str] = None
    base_url: Optional[str] = None
    model: Optional[str] = None


class AssistantDisconnectOut(BaseModel):
    ok: bool
    configured: bool


class TokenRequestIn(BaseModel):
    flightplan_base_url: Optional[str] = None


class TokenRequestOut(BaseModel):
    request_id: str
    token_url: str
    docs_url: str
    expires_in: int
    instructions: List[str]


class AssistantModelsIn(BaseModel):
    mode: Literal["flightplan_token", "byok"]
    token: Optional[str] = Field(default=None, max_length=2000)
    provider: Optional[str] = None
    base_url: Optional[str] = None


class AssistantModelsOut(BaseModel):
    models: List[str]
    default_model: str
    provider: str
    base_url: str


class AssistantHistoryItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class AssistantChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    history: Optional[List[AssistantHistoryItem]] = None
    conversation_id: Optional[str] = None


class AssistantActionOut(BaseModel):
    tool: str
    summary: str
    status: Literal["ok", "error"]


class AssistantChatOut(BaseModel):
    reply: str
    actions: List[AssistantActionOut]
    model: str


def _get_row(db: Session, user_id: str) -> Optional[AssistantConnection]:
    return db.scalar(select(AssistantConnection).where(AssistantConnection.user_id == user_id))


def _serialize_settings(row: Optional[AssistantConnection]) -> AssistantSettingsOut:
    if row is None:
        return AssistantSettingsOut(configured=False)
    return AssistantSettingsOut(
        configured=True,
        mode=row.mode,
        provider=row.provider,
        base_url=row.base_url,
        model=row.model,
        token_preview=assistant_service.token_preview(row.secret_prefix, row.secret_last_four),
        updated_at=row.updated_at.isoformat() if row.updated_at else None,
    )


def _resolve_provider_defaults(payload: AssistantSettingsPut) -> tuple[str, str, str]:
    if payload.mode == "flightplan_token":
        provider = (payload.provider or "flightplan").strip()
        if provider != "flightplan":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="provider must be 'flightplan' when mode is flightplan_token",
            )
        default_base, default_model = (
            assistant_service.DEFAULT_FLIGHTPLAN_BASE_URL,
            assistant_service.DEFAULT_FLIGHTPLAN_MODEL,
        )
    else:
        provider = (payload.provider or "deepseek").strip()
        defaults = {
            "deepseek": ("https://api.deepseek.com/v1", "deepseek-chat"),
            "openai": ("https://api.openai.com/v1", "gpt-4o-mini"),
            "custom": ("http://127.0.0.1:11434/v1", None),
        }
        if provider not in defaults:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="provider must be one of: deepseek, openai, custom",
            )
        default_base, default_model = defaults[provider]

    raw_base = (payload.base_url or "").strip() or default_base
    base_url = assistant_service.validate_http_base_url(raw_base)
    model = (payload.model or "").strip() or (default_model or "")
    if payload.mode == "byok" and provider == "custom" and not model:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="model is required for custom BYOK provider",
        )
    return provider, base_url, model


@router.get("/settings", response_model=AssistantSettingsOut)
def get_settings(
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AssistantSettingsOut:
    row = _get_row(db, user.id)
    return _serialize_settings(row)


@router.put("/settings", response_model=AssistantSettingsOut)
def put_settings(
    payload: AssistantSettingsPut,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AssistantSettingsOut:
    token = payload.token.strip()
    if len(token) < 8:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="token must be at least 8 characters",
        )
    provider, base_url, model = _resolve_provider_defaults(payload)

    # Verify BEFORE saving — a bad token must never overwrite a working one.
    assistant_service.verify_token(base_url, token)

    row = _get_row(db, user.id)
    now = utcnow()
    if row is None:
        row = AssistantConnection(
            user_id=user.id,
            mode=payload.mode,
            provider=provider,
            base_url=base_url,
            model=model,
            secret_value=token,
            secret_prefix=token[:7],
            secret_last_four=token[-4:],
            created_at=now,
            updated_at=now,
        )
        db.add(row)
    else:
        row.mode = payload.mode
        row.provider = provider
        row.base_url = base_url
        row.model = model
        row.secret_value = token
        row.secret_prefix = token[:7]
        row.secret_last_four = token[-4:]
        row.updated_at = now

    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="assistant.settings_updated",
        target_type="assistant_connection",
        target_id=user.id,
        summary="Assistant connection settings updated",
        metadata={"mode": payload.mode, "provider": provider},
    )
    db.commit()
    db.refresh(row)
    return _serialize_settings(row)


@router.delete("/settings", response_model=AssistantDisconnectOut)
def delete_settings(
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AssistantDisconnectOut:
    row = _get_row(db, user.id)
    if row is not None:
        db.delete(row)
        record_audit(
            db,
            actor_type="user",
            actor_id=user.id,
            action="assistant.settings_deleted",
            target_type="assistant_connection",
            target_id=user.id,
            summary="Assistant connection disconnected",
        )
        db.commit()
    return AssistantDisconnectOut(ok=True, configured=False)


@router.post("/token-request", response_model=TokenRequestOut)
def token_request(
    payload: Optional[TokenRequestIn] = Body(default=None),
    user: models.User = Depends(get_current_user),
) -> TokenRequestOut:
    # Never makes a network call — builds local onboarding URLs only.
    raw_base = (payload.flightplan_base_url if payload else None) or "https://flightplan.ai"
    base = assistant_service.validate_http_base_url(raw_base)
    return TokenRequestOut(
        request_id=str(uuid.uuid4()),
        token_url=f"{base}/keys",
        docs_url=f"{base}/docs/guides/api-keys-complete-guide",
        expires_in=900,
        instructions=list(TOKEN_REQUEST_INSTRUCTIONS),
    )


@router.post("/models", response_model=AssistantModelsOut)
def list_provider_models(
    payload: AssistantModelsIn,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AssistantModelsOut:
    """Verify token with provider /models and return chat model IDs for picker (never persists token)."""

    probe = AssistantSettingsPut(
        mode=payload.mode,
        token=(payload.token or "placeholder-token").strip() or "placeholder-token",
        provider=payload.provider,
        base_url=payload.base_url,
        model="probe-model",
    )
    provider, base_url, _ = _resolve_provider_defaults(probe)

    tok = (payload.token or "").strip()
    row = _get_row(db, user.id)
    if not tok:
        if row is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Enter your API token to load models.",
            )
        # Reuse a stored write-only secret ONLY for the exact stored mode/provider/base_url.
        explicit_provider = (payload.provider or "").strip()
        stored_provider = (row.provider or "").strip()
        if payload.mode != row.mode or (explicit_provider and explicit_provider != stored_provider):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Enter an explicit API token to check models for a different mode or provider.",
            )
        if (payload.base_url or "").strip():
            requested_base = assistant_service.validate_http_base_url(payload.base_url or "")
            if requested_base != (row.base_url or "").rstrip("/"):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Enter an explicit API token to check a different base URL.",
                )
        base_url = assistant_service.validate_http_base_url(row.base_url or "")
        provider = stored_provider
        tok = row.secret_value
    else:
        provider, base_url, _ = _resolve_provider_defaults(probe)

    if not tok:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter your API token to load models.",
        )

    model_ids = assistant_service.list_models(base_url, tok)
    default_model = (
        assistant_service.DEFAULT_FLIGHTPLAN_MODEL
        if payload.mode == "flightplan_token"
        else {
            "deepseek": "deepseek-chat",
            "openai": "gpt-4o-mini",
        }.get(provider, "")
    )
    ordered: List[str] = []
    if default_model and default_model in model_ids:
        ordered.append(default_model)
    for m in model_ids:
        if m not in ordered:
            ordered.append(m)

    return AssistantModelsOut(
        models=ordered[:500],
        default_model=default_model or (ordered[0] if ordered else ""),
        provider=provider,
        base_url=base_url,
    )


@router.post("/chat", response_model=AssistantChatOut)
async def chat(
    payload: AssistantChatIn,
    request: Request,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AssistantChatOut:
    if payload.conversation_id is not None and len(payload.conversation_id) > 200:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail="conversation_id too long")
    raw_history = payload.history or []
    if any(len(item.content) > 4000 for item in raw_history[-20:]):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="history item content must be at most 4000 characters",
        )
    row = _get_row(db, user.id)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=assistant_service.NOT_CONFIGURED_DETAIL,
        )
    history: List[Dict[str, str]] = [
        {"role": item.role, "content": item.content} for item in raw_history[-20:]
    ]
    principal = Principal(
        kind="user",
        id=user.id,
        display_name=user.name or user.email,
        role=user.role,
        user=user,
    )
    base_url = assistant_service.validate_http_base_url(row.base_url or "")
    turn_id = uuid.uuid4().hex
    try:
        result = await assistant_service.run_chat_loop(
            request,
            base_url=base_url,
            model=row.model,
            token=row.secret_value,
            message=payload.message,
            history=history,
            db=db,
            principal=principal,
            conversation_id=payload.conversation_id,
            turn_id=turn_id,
        )
    except HTTPException:
        db.rollback()
        record_audit(
            db,
            actor_type="user",
            actor_id=user.id,
            action="assistant.chat",
            target_type="assistant_chat",
            target_id=payload.conversation_id or turn_id,
            summary="Assistant chat turn failed",
            metadata={
                "via": "assistant_chat",
                "source": "assistant",
                "model": row.model,
                "conversation_id": payload.conversation_id,
                "turn_id": turn_id,
                "status": "error",
            },
        )
        db.commit()
        raise

    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="assistant.chat",
        target_type="assistant_chat",
        target_id=payload.conversation_id or turn_id,
        summary="Assistant chat turn completed",
        metadata={
            "via": "assistant_chat",
            "source": "assistant",
            "model": result.get("model"),
            "conversation_id": payload.conversation_id,
            "turn_id": turn_id,
            "status": "ok",
            "actions": [
                {"tool": str(a.get("tool", ""))[:80], "status": a.get("status")}
                for a in (result.get("actions") or [])[:20]
                if isinstance(a, dict)
            ],
        },
    )
    db.commit()
    return AssistantChatOut(**result)
