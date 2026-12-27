"""Pydantic request and response schemas for cross-framework connectors."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

FrameworkName = Literal["custom", "crewai", "langgraph", "autogen", "openclaw"]


class ConnectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=6, max_length=200)
    name: Optional[str] = Field(default=None, max_length=200)
    framework: FrameworkName = "custom"
    metadata: Dict[str, Any] = Field(default_factory=dict)

    @field_validator("code")
    @classmethod
    def _clean_code(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 6:
            raise ValueError("code must be at least 6 characters")
        return cleaned

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("metadata")
    @classmethod
    def _validate_metadata(cls, value: Dict[str, Any]) -> Dict[str, Any]:
        if len(value) > 16:
            raise ValueError("metadata may contain at most 16 keys")
        for key, item in value.items():
            if not isinstance(key, str) or not key or len(key) > 64:
                raise ValueError("metadata keys must be non-empty strings up to 64 characters")
            if not isinstance(item, str) or len(item) > 120:
                raise ValueError("metadata values must be scalar strings of at most 120 characters")
        return dict(value)


class ConnectResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str
    agent_id: str
    name: str
    scopes: List[str]
    project_ids: List[str]
    framework: str
    urls: Dict[str, str]
