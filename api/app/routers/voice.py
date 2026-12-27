"""Voice conversation sessions & turns (W10). Mounted without prefix before core_router."""

from __future__ import annotations

from datetime import timedelta
from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import events, models, services
from ..audit import record_audit
from ..deps import Principal, get_current_user, get_db
from ..models_voice import VoiceSession, VoiceTurn
from ..schemas_voice import (
    VoiceCapabilitiesOut,
    VoiceSessionCreate,
    VoiceSessionDetail,
    VoiceSessionList,
    VoiceSessionOut,
    VoiceSyncOut,
    VoiceTurnCreate,
    VoiceTurnOut,
)
from ..models import utcnow

router = APIRouter(tags=["voice"])

CAPABILITIES_NOTES = (
    "Speech-to-text uses your browser's built-in recognizer where available; "
    "text mode works everywhere without a microphone. Browser recognition may "
    "send audio to the browser vendor's speech service — use text mode for "
    "offline/private input."
)


def _user_principal(user: models.User) -> Principal:
    return Principal(
        kind="user",
        id=user.id,
        display_name=user.name or user.email,
        role=user.role,
        user=user,
    )


def _get_owned_session(db: Session, session_id: str, user_id: str) -> VoiceSession:
    session = db.scalar(
        select(VoiceSession).where(
            VoiceSession.id == session_id, VoiceSession.user_id == user_id
        )
    )
    if session is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Voice session not found")
    return session


def _turn_counts(db: Session, session_ids: List[str]) -> Dict[str, int]:
    if not session_ids:
        return {}
    rows = db.execute(
        select(VoiceTurn.session_id, func.count(VoiceTurn.id))
        .where(VoiceTurn.session_id.in_(session_ids))
        .group_by(VoiceTurn.session_id)
    ).all()
    return {row[0]: int(row[1]) for row in rows}


def _session_out(session: VoiceSession, turn_count: int) -> VoiceSessionOut:
    return VoiceSessionOut(
        id=session.id,
        user_id=session.user_id,
        agent_id=session.agent_id,
        project_id=session.project_id,
        title=session.title,
        status=session.status,
        speak_replies=bool(session.speak_replies),
        created_at=session.created_at,
        ended_at=session.ended_at,
        turn_count=turn_count,
    )


def _all_turns(db: Session, session_id: str, limit: int = 500) -> List[VoiceTurn]:
    return list(
        db.scalars(
            select(VoiceTurn)
            .where(VoiceTurn.session_id == session_id)
            .order_by(VoiceTurn.created_at.asc(), VoiceTurn.id.asc())
            .limit(limit)
        ).all()
    )


@router.get("/api/mc/voice/capabilities", response_model=VoiceCapabilitiesOut)
def get_voice_capabilities(user: models.User = Depends(get_current_user)) -> VoiceCapabilitiesOut:
    return VoiceCapabilitiesOut(
        stt_backend="browser",
        tts_backend="browser-local",
        local_first=True,
        notes=CAPABILITIES_NOTES,
    )


@router.get("/api/mc/voice/sessions", response_model=VoiceSessionList)
def list_voice_sessions(
    status_filter: Literal["active", "ended", "all"] = Query(default="all", alias="status"),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VoiceSessionList:
    conditions = [VoiceSession.user_id == user.id]
    if status_filter != "all":
        conditions.append(VoiceSession.status == status_filter)
    total = db.scalar(select(func.count()).select_from(VoiceSession).where(*conditions)) or 0
    sessions = list(
        db.scalars(
            select(VoiceSession)
            .where(*conditions)
            .order_by(VoiceSession.created_at.desc(), VoiceSession.id.desc())
            .offset(offset)
            .limit(limit)
        ).all()
    )
    counts = _turn_counts(db, [s.id for s in sessions])
    return VoiceSessionList(
        items=[_session_out(s, counts.get(s.id, 0)) for s in sessions],
        total=total,
    )


@router.post(
    "/api/mc/voice/sessions", response_model=VoiceSessionOut, status_code=status.HTTP_201_CREATED
)
def create_voice_session(
    payload: VoiceSessionCreate,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VoiceSessionOut:
    principal = _user_principal(user)
    agent = None
    if payload.agent_id:
        agent = services.get_agent_for_principal(db, principal, payload.agent_id)
    if payload.project_id:
        services.get_project_for_principal(db, principal, payload.project_id)

    title = (payload.title or "").strip()
    if not title:
        title = f"Voice with {agent.name}" if agent is not None else "Voice notes"
    title = title[:200]

    session = VoiceSession(
        user_id=user.id,
        agent_id=agent.id if agent is not None else None,
        project_id=payload.project_id,
        title=title,
        status="active",
        speak_replies=payload.speak_replies,
    )
    db.add(session)
    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="voice.session.created",
        target_type="voice_session",
        target_id=session.id,
        summary="Voice session created",
        metadata={"agent_id": session.agent_id, "project_id": session.project_id},
    )
    db.commit()
    db.refresh(session)
    events.publish(
        "voice.session.created",
        {"id": session.id, "status": session.status, "agent_id": session.agent_id},
        agent_id=session.agent_id,
    )
    return _session_out(session, 0)


@router.get("/api/mc/voice/sessions/{session_id}", response_model=VoiceSessionDetail)
def get_voice_session(
    session_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VoiceSessionDetail:
    session = _get_owned_session(db, session_id, user.id)
    count = _turn_counts(db, [session.id]).get(session.id, 0)
    turns = _all_turns(db, session.id)
    return VoiceSessionDetail(
        session=_session_out(session, count),
        turns=[VoiceTurnOut.model_validate(t) for t in turns],
    )


@router.post(
    "/api/mc/voice/sessions/{session_id}/turns",
    response_model=VoiceTurnOut,
    status_code=status.HTTP_201_CREATED,
)
def create_voice_turn(
    session_id: str,
    payload: VoiceTurnCreate,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VoiceTurnOut:
    session = _get_owned_session(db, session_id, user.id)
    if session.status == "ended":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Voice session has ended"
        )

    cleaned = payload.text.strip()
    message: Optional[models.Message] = None
    if session.agent_id:
        message = services.create_message_record(
            db,
            _user_principal(user),
            body=cleaned,
            project_id=session.project_id,
            task_id=None,
            agent_id=session.agent_id,
        )

    turn = VoiceTurn(
        session_id=session.id,
        role="operator",
        text=cleaned,
        source=payload.source,
        message_id=message.id if message is not None else None,
    )
    db.add(turn)
    db.flush()
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="voice.turn.created",
        target_type="voice_turn",
        target_id=turn.id,
        summary="Voice turn recorded",
        metadata={"session_id": session.id, "source": turn.source, "routed": message is not None},
    )
    db.commit()
    db.refresh(turn)
    if message is not None:
        db.refresh(message)
        events.emit_message_created(message)
    events.publish(
        "voice.turn.created",
        {
            "id": turn.id,
            "session_id": session.id,
            "role": turn.role,
            "source": turn.source,
            "agent_id": session.agent_id,
        },
        agent_id=session.agent_id,
    )
    return VoiceTurnOut.model_validate(turn)


@router.post("/api/mc/voice/sessions/{session_id}/sync", response_model=VoiceSyncOut)
def sync_voice_session(
    session_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VoiceSyncOut:
    session = _get_owned_session(db, session_id, user.id)
    added = 0
    if session.agent_id:
        existing_message_ids = set(
            db.scalars(
                select(VoiceTurn.message_id).where(
                    VoiceTurn.session_id == session.id,
                    VoiceTurn.message_id.is_not(None),
                )
            ).all()
        )
        cutoff = session.created_at - timedelta(seconds=2)
        scope_condition = (
            or_(models.Message.project_id.is_(None), models.Message.project_id == session.project_id)
            if session.project_id
            else models.Message.project_id.is_(None)
        )
        candidates = db.scalars(
            select(models.Message)
            .where(
                models.Message.agent_id == session.agent_id,
                models.Message.sender_type == "agent",
                scope_condition,
                models.Message.created_at >= cutoff,
            )
            .order_by(models.Message.created_at.asc(), models.Message.id.asc())
            .limit(500)
        ).all()
        for msg in candidates:
            if msg.id in existing_message_ids:
                continue
            turn = VoiceTurn(
                session_id=session.id,
                role="agent",
                text=msg.body[:4000],
                source="system",
                message_id=msg.id,
                created_at=utcnow(),
            )
            db.add(turn)
            existing_message_ids.add(msg.id)
            added += 1
        if added:
            db.commit()

    turns = _all_turns(db, session.id)
    return VoiceSyncOut(
        turns=[VoiceTurnOut.model_validate(t) for t in turns],
        added=added,
    )


@router.post("/api/mc/voice/sessions/{session_id}/end", response_model=VoiceSessionOut)
def end_voice_session(
    session_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> VoiceSessionOut:
    session = _get_owned_session(db, session_id, user.id)
    if session.status != "ended":
        session.status = "ended"
        if session.ended_at is None:
            session.ended_at = utcnow()
        record_audit(
            db,
            actor_type="user",
            actor_id=user.id,
            action="voice.session.ended",
            target_type="voice_session",
            target_id=session.id,
            summary="Voice session ended",
        )
        db.commit()
        db.refresh(session)
        events.publish(
            "voice.session.ended",
            {"id": session.id, "status": session.status, "agent_id": session.agent_id},
            agent_id=session.agent_id,
        )
    count = _turn_counts(db, [session.id]).get(session.id, 0)
    return _session_out(session, count)


@router.delete("/api/mc/voice/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_voice_session(
    session_id: str,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    session = _get_owned_session(db, session_id, user.id)
    db.delete(session)
    record_audit(
        db,
        actor_type="user",
        actor_id=user.id,
        action="voice.session.deleted",
        target_type="voice_session",
        target_id=session.id,
        summary="Voice session deleted",
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
