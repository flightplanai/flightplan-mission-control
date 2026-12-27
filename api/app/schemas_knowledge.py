"""Pydantic schemas for knowledge base create/update payloads."""

from __future__ import annotations

from typing import List, Optional

from pydantic import BaseModel, Field, field_validator


def _clean_tags(value: Optional[List[str]]) -> Optional[List[str]]:
    if value is None:
        return None
    cleaned: List[str] = []
    for raw in value:
        tag = str(raw).strip()
        if not tag:
            continue
        if len(tag) > 40:
            raise ValueError("each tag must be at most 40 characters")
        if tag not in cleaned:
            cleaned.append(tag)
    if len(cleaned) > 10:
        raise ValueError("at most 10 tags are allowed")
    return cleaned


class KnowledgeDocCreate(BaseModel):
    project_id: Optional[str] = Field(default=None, max_length=36)
    title: str = Field(min_length=1, max_length=200)
    body_markdown: str = Field(min_length=1, max_length=50000)
    tags: List[str] = Field(default_factory=list, max_length=10)

    @field_validator("title")
    @classmethod
    def _title_not_blank(cls, value: str) -> str:
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("title must not be blank")
        return trimmed

    @field_validator("tags")
    @classmethod
    def _validate_tags(cls, value: List[str]) -> List[str]:
        return _clean_tags(value) or []


class KnowledgeDocUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    body_markdown: Optional[str] = Field(default=None, min_length=1, max_length=50000)
    tags: Optional[List[str]] = Field(default=None, max_length=10)

    @field_validator("title")
    @classmethod
    def _title_not_blank(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("title must not be blank")
        return trimmed

    @field_validator("tags")
    @classmethod
    def _validate_tags(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        return _clean_tags(value)
