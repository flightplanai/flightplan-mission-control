"""Pydantic request/response schemas for Tier 3.14 voice conversations."""

from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class VoiceCapabilitiesOut(BaseModel):
    stt_backend: Literal["browser", "none"]
    tts_backend: Literal["browser-local", "none"]
    local_first: bool
    notes: str


class VoiceSessionCreate(BaseModel):
    agent_id: Optional[str] = None
    project_id: Optional[str] = None
    title: Optional[str] = Field(default=None, max_length=200)
    speak_replies: bool = False

    @field_validator("agent_id", "project_id")
    @classmethod
    def _blank_id_to_none(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class VoiceTurnCreate(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    source: Literal["speech", "text"] = "text"

    @field_validator("text")
    @classmethod
    def _clean_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("text must not be empty or whitespace-only")
        if len(cleaned) > 4000:
            raise ValueError("text must be at most 4000 characters")
        return cleaned


class VoiceSessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str
    agent_id: Optional[str]
    project_id: Optional[str]
    title: str
    status: str
    speak_replies: bool
    created_at: datetime
    ended_at: Optional[datetime]
    turn_count: int


class VoiceSessionList(BaseModel):
    items: List[VoiceSessionOut]
    total: int


class VoiceTurnOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    session_id: str
    role: str
    text: str
    source: str
    message_id: Optional[str]
    created_at: datetime


class VoiceSessionDetail(BaseModel):
    session: VoiceSessionOut
    turns: List[VoiceTurnOut]


class VoiceSyncOut(BaseModel):
    turns: List[VoiceTurnOut]
    added: int
