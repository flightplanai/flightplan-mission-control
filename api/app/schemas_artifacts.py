"""Pydantic schemas for the Tier 1.5 artifacts API."""

from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field

PreviewKind = Literal["text", "markdown", "json", "none"]


class ArtifactJsonCreate(BaseModel):
    filename: str = Field(max_length=4096)
    content_base64: str
    content_type: Optional[str] = None
    project_id: str = Field(min_length=1, max_length=200)
    task_id: Optional[str] = Field(default=None, max_length=200)
    agent_id: Optional[str] = Field(default=None, max_length=200)


class ArtifactOut(BaseModel):
    id: str
    project_id: str
    task_id: Optional[str] = None
    agent_id: Optional[str] = None
    filename: str
    content_type: str
    size_bytes: int
    sha256: str
    uploaded_by_type: str
    uploaded_by_id: str
    created_at: datetime
    preview_kind: PreviewKind


class ArtifactListOut(BaseModel):
    items: List[ArtifactOut]
    total: int


class ArtifactPreviewOut(BaseModel):
    artifact_id: str
    preview_kind: PreviewKind
    text: Optional[str] = None
    truncated: bool = False
