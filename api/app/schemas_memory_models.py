"""Pydantic request/response schemas for memory, provider profiles, and model policies."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator

MemoryKind = Literal["fact", "preference", "decision", "context"]
ProviderName = Literal["openai", "anthropic", "kimi", "openrouter", "local_models", "custom"]

PROVIDER_NAMES = ("openai", "anthropic", "kimi", "openrouter", "local_models", "custom")

DEFAULT_PROVIDER_BASE_URLS: Dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com",
    "kimi": "https://api.moonshot.ai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "local_models": "http://127.0.0.1:11434/v1",
    "custom": "http://127.0.0.1:8000/v1",
}

ROLE_NAME_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,40}$")


def validate_http_url(value: str) -> str:
    """Validate an http/https URL with no userinfo or control/whitespace characters."""
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 500:
        raise ValueError("base_url must be between 1 and 500 characters")
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        raise ValueError("base_url must not contain whitespace or control characters")
    try:
        parsed = urlsplit(cleaned)
    except ValueError as exc:
        raise ValueError("base_url is not a valid URL") from exc
    if parsed.scheme.lower() not in ("http", "https"):
        raise ValueError("base_url must use http:// or https://")
    if parsed.username is not None or parsed.password is not None or "@" in parsed.netloc:
        raise ValueError("base_url must not contain userinfo (user:pass@)")
    if not parsed.hostname:
        raise ValueError("base_url must include a hostname")
    return cleaned


def clean_content(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("content must be a string")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("content must not be empty or whitespace-only")
    if len(cleaned) > 2000:
        raise ValueError("content must be at most 2000 characters")
    return cleaned


def clean_tags(value: Optional[List[str]]) -> List[str]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise ValueError("tags must be a list of strings")
    if len(value) > 10:
        raise ValueError("at most 10 tags are allowed")
    out: List[str] = []
    for item in value:
        if not isinstance(item, str):
            raise ValueError("each tag must be a string")
        tag = item.strip()
        if not tag:
            continue
        if len(tag) > 40:
            raise ValueError("each tag must be at most 40 characters")
        if tag not in out:
            out.append(tag)
    if len(out) > 10:
        raise ValueError("at most 10 unique tags are allowed")
    return out


def clean_optional_text(value: Optional[str], max_length: int) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > max_length:
        raise ValueError(f"must be at most {max_length} characters")
    return cleaned


def clean_label(value: str) -> str:
    cleaned = (value or "").strip()
    if not cleaned:
        raise ValueError("label must not be empty")
    if len(cleaned) > 120:
        raise ValueError("label must be at most 120 characters")
    return cleaned


class MemoryCreate(BaseModel):
    kind: MemoryKind
    content: str = Field(min_length=1, max_length=2000)
    project_id: Optional[str] = Field(default=None, max_length=36)
    tags: List[str] = Field(default_factory=list, max_length=10)
    pinned: bool = False
    source: Optional[str] = Field(default=None, max_length=200)

    _v_content = field_validator("content")(clean_content)
    _v_tags = field_validator("tags")(clean_tags)


class MemoryPatch(BaseModel):
    content: Optional[str] = Field(default=None, max_length=2000)
    kind: Optional[MemoryKind] = None
    tags: Optional[List[str]] = Field(default=None, max_length=10)
    pinned: Optional[bool] = None
    archived: Optional[bool] = None
    project_id: Optional[str] = Field(default=None, max_length=36)

    @field_validator("content")
    @classmethod
    def _validate_content(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else clean_content(value)

    @field_validator("tags")
    @classmethod
    def _validate_tags(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        return None if value is None else clean_tags(value)


class MemoryOut(BaseModel):
    id: str
    kind: str
    project_id: Optional[str]
    content: str
    tags: List[str]
    pinned: bool
    archived: bool
    source: str
    created_by: str
    created_at: datetime
    updated_at: datetime


class MemoryListOut(BaseModel):
    items: List[MemoryOut]
    total: int


class MemoryContextOut(BaseModel):
    context_text: str
    items: List[MemoryOut]
    count: int


class ProfileCreate(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    provider: ProviderName
    secret: str = Field(default="", max_length=2000)
    base_url: Optional[str] = Field(default=None, max_length=500)
    model_id: Optional[str] = Field(default=None, max_length=200)

    _v_label = field_validator("label")(clean_label)

    @field_validator("secret")
    @classmethod
    def _clean_secret(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if len(cleaned) > 2000:
            raise ValueError("secret must be at most 2000 characters")
        if "\n" in cleaned or "\r" in cleaned:
            raise ValueError("secret must be a single line")
        return cleaned

    @field_validator("base_url")
    @classmethod
    def _validate_base_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value.strip() == "":
            return None
        return validate_http_url(value)

    @field_validator("model_id")
    @classmethod
    def _validate_model_id(cls, value: Optional[str]) -> Optional[str]:
        return clean_optional_text(value, 200)


class ProfilePatch(BaseModel):
    label: Optional[str] = Field(default=None, max_length=120)
    provider: Optional[ProviderName] = None
    base_url: Optional[str] = Field(default=None, max_length=500)
    model_id: Optional[str] = Field(default=None, max_length=200)
    secret: Optional[str] = Field(default=None, max_length=2000)
    clear_secret: Optional[bool] = False

    @field_validator("label")
    @classmethod
    def _validate_label(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else clean_label(value)

    @field_validator("base_url")
    @classmethod
    def _validate_base_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        if value.strip() == "":
            return ""
        return validate_http_url(value)

    @field_validator("model_id")
    @classmethod
    def _validate_model_id(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) > 200:
            raise ValueError("model_id must be at most 200 characters")
        return cleaned

    @field_validator("secret")
    @classmethod
    def _validate_secret(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if "\n" in cleaned or "\r" in cleaned:
            raise ValueError("secret must be a single line")
        return cleaned


class ProfileOut(BaseModel):
    """Public profile representation. Never includes ``secret_value``."""

    id: str
    label: str
    provider: str
    base_url: str
    model_id: str
    has_secret: bool
    secret_last_four: str
    created_at: datetime
    updated_at: datetime


class ProfileListOut(BaseModel):
    items: List[ProfileOut]
    total: int


class RoleOverride(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: Optional[str] = Field(default=None, max_length=64)
    model: Optional[str] = Field(default=None, max_length=200)
    base_url: Optional[str] = Field(default=None, max_length=500)
    credential_profile_id: Optional[str] = Field(default=None, max_length=36)

    @field_validator("provider", "model")
    @classmethod
    def _clean_override_text(cls, value: Optional[str]) -> Optional[str]:
        return clean_optional_text(value, 200)

    @field_validator("base_url")
    @classmethod
    def _validate_base_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value.strip() == "":
            return None
        return validate_http_url(value)

    @field_validator("credential_profile_id")
    @classmethod
    def _clean_profile_id(cls, value: Optional[str]) -> Optional[str]:
        return clean_optional_text(value, 36)


class ModelPolicyPut(BaseModel):
    default_provider: Optional[str] = Field(default=None, max_length=64)
    default_model: Optional[str] = Field(default=None, max_length=200)
    credential_profile_id: Optional[str] = Field(default=None, max_length=36)
    role_overrides: Optional[Dict[str, RoleOverride]] = None

    @field_validator("default_provider")
    @classmethod
    def _clean_default_provider(cls, value: Optional[str]) -> Optional[str]:
        return clean_optional_text(value, 64)

    @field_validator("default_model")
    @classmethod
    def _clean_default_model(cls, value: Optional[str]) -> Optional[str]:
        return clean_optional_text(value, 200)

    @field_validator("credential_profile_id")
    @classmethod
    def _clean_policy_profile_id(cls, value: Optional[str]) -> Optional[str]:
        return clean_optional_text(value, 36)

    @field_validator("role_overrides")
    @classmethod
    def _validate_role_overrides(
        cls, value: Optional[Dict[str, RoleOverride]]
    ) -> Optional[Dict[str, RoleOverride]]:
        if value is None:
            return None
        if not isinstance(value, dict):
            raise ValueError("role_overrides must be an object")
        if len(value) > 20:
            raise ValueError("at most 20 role overrides are allowed")
        for key in value:
            if not isinstance(key, str) or not ROLE_NAME_PATTERN.match(key):
                raise ValueError(
                    "each role name must match ^[A-Za-z0-9_-]{1,40}$ (alphanumeric, hyphen, underscore)"
                )
        return value


class ModelPolicyOut(BaseModel):
    project_id: str
    default_provider: Optional[str]
    default_model: Optional[str]
    credential_profile_id: Optional[str]
    role_overrides: Dict[str, Dict[str, Any]]
    updated_at: Optional[datetime] = None
    updated_by: Optional[str] = None


class EffectiveModelOut(BaseModel):
    provider: Optional[str]
    model: Optional[str]
    base_url: Optional[str]
    credential_profile_id: Optional[str]
    role: str
    source: Literal["role_override", "project_default", "agent_model", "instance_default", "none"]
