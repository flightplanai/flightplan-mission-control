"""Pydantic request schemas for the opt-in external issue import connector.

Security invariants:
- ``extra="forbid"`` rejects user-supplied ``base_url``/``api_url``/``token`` fields (422).
- ``owner`` and ``repo`` match strict GitHub name patterns and cannot contain path
  traversal sequences, so the provider URL is always fixed under ``api.github.com``.
- Tokens are never part of any request or response schema.
"""

from __future__ import annotations

import re
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

OWNER_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
REPO_RE = re.compile(r"^[A-Za-z0-9_.-]{1,100}$")


class IssuesSharedRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    owner: str = Field(min_length=1, max_length=39)
    repo: str = Field(min_length=1, max_length=100)
    project_id: str = Field(min_length=1, max_length=64)
    state: Literal["open", "all"] = "open"
    labels: List[str] = Field(default_factory=list, max_length=10)
    limit: int = Field(default=25, ge=1, le=100)
    assignee_agent_id: Optional[str] = Field(default=None, max_length=64)

    @field_validator("owner")
    @classmethod
    def _validate_owner(cls, value: str) -> str:
        if (
            not isinstance(value, str)
            or not OWNER_RE.fullmatch(value)
            or ".." in value
            or "/" in value
            or "\\" in value
        ):
            raise ValueError("owner must be a valid GitHub username/org (letters, digits, hyphens)")
        return value

    @field_validator("repo")
    @classmethod
    def _validate_repo(cls, value: str) -> str:
        if (
            not isinstance(value, str)
            or not REPO_RE.fullmatch(value)
            or ".." in value
            or "/" in value
            or "\\" in value
        ):
            raise ValueError("repo must be a valid repository name without path separators or '..'")
        return value

    @field_validator("project_id")
    @classmethod
    def _validate_project_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("project_id must not be blank")
        return cleaned

    @field_validator("labels")
    @classmethod
    def _validate_labels(cls, value: List[str]) -> List[str]:
        if len(value) > 10:
            raise ValueError("at most 10 labels are allowed")
        for label in value:
            if (
                not isinstance(label, str)
                or len(label) > 50
                or any(ord(ch) < 32 or ord(ch) == 127 for ch in label)
            ):
                raise ValueError("each label must be at most 50 characters with no control characters")
        return value

    @field_validator("assignee_agent_id")
    @classmethod
    def _normalize_assignee(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class IssuesPreviewRequest(IssuesSharedRequest):
    model_config = ConfigDict(extra="forbid")


class IssuesImportRequest(IssuesSharedRequest):
    model_config = ConfigDict(extra="forbid")

    dry_run: bool = True
