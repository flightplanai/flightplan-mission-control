"""Pydantic schemas for the prompt-injection security guard endpoints (W17)."""

from __future__ import annotations

from typing import List, Optional

from pydantic import BaseModel, Field


class SecurityScanRequest(BaseModel):
    text: str = Field(min_length=1, max_length=20000)
    context: Optional[str] = Field(default=None, max_length=100)


class SecurityFindingOut(BaseModel):
    rule_id: str
    severity: str
    title: str
    excerpt: str


class SecurityScanResponse(BaseModel):
    risk_score: int
    level: str
    findings: List[SecurityFindingOut]
    recommendation: str


class SecurityPostureOut(BaseModel):
    refusals_total: int
    refusals_24h: int
    skills_rejected: int
    rejected_skills: int
    approvals_pending: int
    provider_profiles_count: int
    mcp_tools_count: int
    nonce_csp: bool
    microphone_restricted_to_voice: bool
    byok_secrets_write_only: bool
    single_use_pairing_codes: bool
