"""Prompt-injection scanner and fleet security posture endpoints (W17).

Mounted with no prefix by ``main.py`` before ``core_router``; full paths only.
"""

from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import models
from ..deps import Principal, get_db, get_principal, require_scope
from ..models import utcnow
from ..models_governance import RefusalEvent, SkillVersion
from ..models_memory_models import ProviderProfile
from ..schemas_security import SecurityPostureOut, SecurityScanRequest, SecurityScanResponse
from ..services_injection import scan_text

router = APIRouter(tags=["security-guard"])


@router.post("/api/mc/security/scan", response_model=SecurityScanResponse)
def post_security_scan(
    payload: SecurityScanRequest,
    principal: Principal = Depends(get_principal),
) -> dict:
    require_scope(principal, "tasks:read")
    # Pure in-memory heuristic: scanned text is never stored, logged, or sent to an LLM.
    return scan_text(payload.text, payload.context)


@router.get("/api/mc/security/posture", response_model=SecurityPostureOut)
def get_security_posture(
    principal: Principal = Depends(get_principal),
    db: Session = Depends(get_db),
) -> dict:
    if principal.kind != "user" or principal.user is None or principal.user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin user required")

    from .mcp import TOOLS

    since = utcnow() - timedelta(hours=24)
    refusals_total = db.scalar(select(func.count()).select_from(RefusalEvent)) or 0
    refusals_24h = (
        db.scalar(select(func.count()).select_from(RefusalEvent).where(RefusalEvent.created_at >= since)) or 0
    )
    skills_rejected = (
        db.scalar(
            select(func.count()).select_from(SkillVersion).where(SkillVersion.review_state == "reject")
        )
        or 0
    )
    approvals_pending = (
        db.scalar(
            select(func.count()).select_from(models.Approval).where(models.Approval.status == "pending")
        )
        or 0
    )
    provider_profiles_count = db.scalar(select(func.count()).select_from(ProviderProfile)) or 0

    return {
        "refusals_total": int(refusals_total),
        "refusals_24h": int(refusals_24h),
        "skills_rejected": int(skills_rejected),
        "rejected_skills": int(skills_rejected),
        "approvals_pending": int(approvals_pending),
        "provider_profiles_count": int(provider_profiles_count),
        "mcp_tools_count": len(TOOLS),
        "nonce_csp": True,
        "microphone_restricted_to_voice": True,
        "byok_secrets_write_only": True,
        "single_use_pairing_codes": True,
    }
