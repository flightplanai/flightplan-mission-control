"""Pydantic schemas for the sandboxed Git workflow loop (W34)."""

from __future__ import annotations

import re
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

REPO_NAME_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$"
BASE_BRANCH_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$"
OWNER_REPO_PATTERN = r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$"
MC_BRANCH_PATTERN = r"^mc/[A-Za-z0-9._/-]+$"

REPO_NAME_RE = re.compile(REPO_NAME_PATTERN)
BASE_BRANCH_RE = re.compile(BASE_BRANCH_PATTERN)
OWNER_REPO_RE = re.compile(OWNER_REPO_PATTERN)
MC_BRANCH_RE = re.compile(MC_BRANCH_PATTERN)


def valid_repo_name(value: str) -> bool:
    return bool(value and REPO_NAME_RE.match(value) and ".." not in value)


def valid_owner_repo(value: Optional[str]) -> bool:
    if not value or not OWNER_REPO_RE.match(value):
        return False
    parts = value.split("/")
    return len(parts) == 2 and all(p not in ("", ".", "..") and ".." not in p for p in parts)


class GitPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_id: str = Field(min_length=1, max_length=36)
    repo_name: str = Field(min_length=1, max_length=81, pattern=REPO_NAME_PATTERN)
    base_branch: str = Field(default="main", min_length=1, max_length=121, pattern=BASE_BRANCH_PATTERN)
    owner_repo: Optional[str] = Field(default=None, max_length=200, pattern=OWNER_REPO_PATTERN)
    external_ref: Optional[str] = Field(default=None, max_length=200)

    @field_validator("repo_name")
    @classmethod
    def _check_repo_name(cls, value: str) -> str:
        if not valid_repo_name(value):
            raise ValueError("Invalid repository name")
        return value

    @field_validator("base_branch")
    @classmethod
    def _check_base_branch(cls, value: str) -> str:
        if ".." in value or value.endswith("/") or "//" in value or value.startswith("-"):
            raise ValueError("Invalid base branch name")
        return value

    @field_validator("owner_repo")
    @classmethod
    def _check_owner_repo(cls, value: Optional[str]) -> Optional[str]:
        if value is not None and not valid_owner_repo(value):
            raise ValueError("owner_repo must be in owner/repo format without '..'")
        return value

    @field_validator("external_ref")
    @classmethod
    def _clean_external_ref(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned[:200] or None


class GitExecuteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tool: Literal["claude", "codex", "hermes"] = "claude"
    # Minimum 1s (production default 600s) so timeouts stay responsive and testable.
    timeout_seconds: int = Field(default=600, ge=1, le=1800)
