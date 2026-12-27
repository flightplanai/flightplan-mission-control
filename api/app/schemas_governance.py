"""Pydantic schemas for the governance slice (skills, refusals, Git)."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

SEMVER_PATTERN = r"^\d+\.\d+\.\d+([+-][A-Za-z0-9.-]+)?$"
SKILL_NAME_PATTERN = r"^[a-z0-9][a-z0-9-]{1,63}$"
COMMIT_SHA_PATTERN = r"^[0-9a-fA-F]{7,64}$"


# ---------------------------------------------------------------------------
# Refusals
# ---------------------------------------------------------------------------


class RefusalCreate(BaseModel):
    action: str = Field(min_length=1, max_length=120)
    reason: str = Field(min_length=1, max_length=300)
    detail: str = Field(default="", max_length=1000)
    target_type: Optional[str] = Field(default=None, max_length=60)
    target_id: Optional[str] = Field(default=None, max_length=60)

    @field_validator("action", "reason")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("must not be empty")
        return value.strip()

    @field_validator("detail")
    @classmethod
    def _detail_type(cls, value: str) -> str:
        return value or ""

    @field_validator("target_type", "target_id")
    @classmethod
    def _clean_optional(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()[:60]
        return cleaned or None


class RefusalOut(BaseModel):
    id: str
    actor_type: str
    actor_id: str
    agent_id: Optional[str] = None
    action: str
    reason: str
    detail: str = ""
    target_type: Optional[str] = None
    target_id: Optional[str] = None
    created_at: datetime


class RefusalListOut(BaseModel):
    items: list[RefusalOut]
    total: int


# ---------------------------------------------------------------------------
# Git overview
# ---------------------------------------------------------------------------


class GitBindingUpsert(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repo_url: str = Field(min_length=1, max_length=1000)
    repo_name: Optional[str] = Field(default=None, max_length=200)
    default_branch: str = Field(default="main", min_length=1, max_length=200)

    @field_validator("default_branch")
    @classmethod
    def _branch_ok(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or re.search(r"[\x00-\x1f\x7f]", cleaned):
            raise ValueError("default_branch must be a non-empty branch name without control characters")
        return cleaned[:200]


class GitReportRequest(BaseModel):
    project_id: str = Field(min_length=1, max_length=36)
    branch: Optional[str] = Field(default=None, max_length=200)
    commit_sha: Optional[str] = Field(default=None, max_length=64)
    commit_subject: Optional[str] = Field(default=None, max_length=1000)
    dirty: Optional[bool] = None

    @field_validator("branch")
    @classmethod
    def _branch_no_control(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        if re.search(r"[\x00-\x1f\x7f]", value):
            raise ValueError("branch must not contain control characters")
        return value.strip() or None

    @field_validator("commit_sha")
    @classmethod
    def _sha_pattern(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value == "":
            return None
        if not re.fullmatch(COMMIT_SHA_PATTERN, value):
            raise ValueError("commit_sha must be 7 to 64 hexadecimal characters")
        return value


class GitBindingOut(BaseModel):
    project_id: str
    project_name: Optional[str] = None
    configured: bool = True
    repo_name: str = ""
    repo_url: str = ""
    default_branch: str = "main"
    last_branch: Optional[str] = None
    last_commit_sha: Optional[str] = None
    last_commit_subject: Optional[str] = None
    dirty: Optional[bool] = None
    last_reported_at: Optional[datetime] = None
    status: str = "configured"


class GitOverviewOut(BaseModel):
    items: list[GitBindingOut]
    total: int


# ---------------------------------------------------------------------------
# Governed skills
# ---------------------------------------------------------------------------


class SkillCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(pattern=SKILL_NAME_PATTERN, max_length=64)
    description: str = Field(default="", max_length=500)
    version: str = Field(default="1.0.0", max_length=40, pattern=SEMVER_PATTERN)
    body: str = Field(min_length=1, max_length=50000)

    @field_validator("body")
    @classmethod
    def _body_non_empty(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("body must not be blank")
        return value


class SkillVersionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: str = Field(max_length=40, pattern=SEMVER_PATTERN)
    body: str = Field(min_length=1, max_length=50000)

    @field_validator("body")
    @classmethod
    def _body_non_empty(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("body must not be blank")
        return value


class SkillFindingOut(BaseModel):
    id: str
    rule_id: str
    severity: str
    line: Optional[int] = None
    snippet: str = ""
    explanation: str = ""
    created_at: datetime


class SkillVersionSummaryOut(BaseModel):
    id: str
    version: str
    review_state: str
    published: bool
    review_summary: str = ""
    privileged_override: bool = False
    created_at: datetime


class SkillVersionOut(BaseModel):
    id: str
    package_id: str
    name: str
    description: str = ""
    version: str
    body: Optional[str] = None
    review_state: str
    published: bool
    privileged_override: bool
    override_note: str = ""
    review_summary: str = ""
    findings: list[SkillFindingOut] = Field(default_factory=list)
    created_at: datetime


class SkillAssignmentOut(BaseModel):
    assignment_id: str
    agent_id: str
    agent_name: Optional[str] = None
    version_id: str
    skill_name: str
    version: str
    body: Optional[str] = None
    review_state: str
    created_at: Optional[datetime] = None


class SkillPackageListItem(BaseModel):
    id: str
    name: str
    description: str
    published_version: Optional[SkillVersionSummaryOut] = None
    latest_version: Optional[SkillVersionSummaryOut] = None
    version_count: int = 0
    created_at: datetime


class SkillPackageListOut(BaseModel):
    items: list[SkillPackageListItem]
    total: int


class SkillPackageDetailOut(BaseModel):
    id: str
    name: str
    description: str
    version_count: int = 0
    latest_version: Optional[SkillVersionSummaryOut] = None
    published_version: Optional[SkillVersionSummaryOut] = None
    versions: list[SkillVersionSummaryOut]
    assignments: list[SkillAssignmentOut] = Field(default_factory=list)
    created_at: datetime


class SkillDecisionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["approve", "reject", "publish", "unpublish"]
    note: Optional[str] = Field(default=None, max_length=1000)


class SkillAssignRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agent_id: str = Field(min_length=1, max_length=36)


class SkillAssignmentListOut(BaseModel):
    items: list[SkillAssignmentOut]
    total: int
