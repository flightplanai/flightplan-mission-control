"""Pydantic schemas for alert rules, dry-run previews and delivery logs."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .services_alerts import (
    validate_condition_key,
    validate_operator,
    validate_threshold,
    validate_webhook_url,
)


def _clean_name(value: str) -> str:
    cleaned = (value or "").strip()
    if not cleaned or len(cleaned) > 200:
        raise ValueError("Name must be 1 to 200 non-whitespace characters")
    return cleaned


def _clean_optional_agent_id(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


class ConditionDescriptorOut(BaseModel):
    key: str
    label: str
    unit: str
    default_operator: str
    default_threshold: float
    needs_agent: bool
    fields_help: str


class ConditionListOut(BaseModel):
    items: List[ConditionDescriptorOut]
    total: int


class AlertRuleCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    condition: str = Field(min_length=1, max_length=48)
    operator: Optional[str] = None
    threshold: Optional[float] = None
    target_agent_id: Optional[str] = Field(default=None, max_length=36)
    enabled: bool = True
    webhook_url: str = Field(default="", max_length=1000)
    cooldown_minutes: int = Field(default=60, ge=0, le=10080)

    @field_validator("name")
    @classmethod
    def _v_name(cls, value: str) -> str:
        return _clean_name(value)

    @field_validator("condition")
    @classmethod
    def _v_condition(cls, value: str) -> str:
        return validate_condition_key(value)

    @field_validator("operator")
    @classmethod
    def _v_operator(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else validate_operator(value)

    @field_validator("threshold")
    @classmethod
    def _v_threshold(cls, value: Optional[float]) -> Optional[float]:
        return None if value is None else validate_threshold(value)

    @field_validator("target_agent_id")
    @classmethod
    def _v_target(cls, value: Optional[str]) -> Optional[str]:
        return _clean_optional_agent_id(value)

    @field_validator("webhook_url")
    @classmethod
    def _v_webhook(cls, value: str) -> str:
        return validate_webhook_url(value)


class AlertRulePatch(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    condition: Optional[str] = Field(default=None, max_length=48)
    operator: Optional[str] = None
    threshold: Optional[float] = None
    target_agent_id: Optional[str] = Field(default=None, max_length=36)
    enabled: Optional[bool] = None
    webhook_url: Optional[str] = Field(default=None, max_length=1000)
    cooldown_minutes: Optional[int] = Field(default=None, ge=0, le=10080)

    @field_validator("name")
    @classmethod
    def _v_name(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_name(value)

    @field_validator("condition")
    @classmethod
    def _v_condition(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else validate_condition_key(value)

    @field_validator("operator")
    @classmethod
    def _v_operator(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else validate_operator(value)

    @field_validator("threshold")
    @classmethod
    def _v_threshold(cls, value: Optional[float]) -> Optional[float]:
        return None if value is None else validate_threshold(value)

    @field_validator("target_agent_id")
    @classmethod
    def _v_target(cls, value: Optional[str]) -> Optional[str]:
        return _clean_optional_agent_id(value)

    @field_validator("webhook_url")
    @classmethod
    def _v_webhook(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else validate_webhook_url(value)


class AlertRuleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    condition: str
    operator: str
    threshold: float
    target_agent_id: Optional[str]
    enabled: bool
    webhook_url: str
    cooldown_minutes: int
    last_triggered_at: Optional[datetime]
    created_by: str
    created_at: datetime
    updated_at: datetime


class AlertRuleListOut(BaseModel):
    items: List[AlertRuleOut]
    total: int


class AlertMatchItem(BaseModel):
    id: str
    label: str
    detail: str = ""


class AlertDryRunRequest(BaseModel):
    condition: str = Field(min_length=1, max_length=48)
    operator: Optional[str] = None
    threshold: Optional[float] = None
    target_agent_id: Optional[str] = Field(default=None, max_length=36)

    @field_validator("condition")
    @classmethod
    def _v_condition(cls, value: str) -> str:
        return validate_condition_key(value)

    @field_validator("operator")
    @classmethod
    def _v_operator(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else validate_operator(value)

    @field_validator("threshold")
    @classmethod
    def _v_threshold(cls, value: Optional[float]) -> Optional[float]:
        return None if value is None else validate_threshold(value)

    @field_validator("target_agent_id")
    @classmethod
    def _v_target(cls, value: Optional[str]) -> Optional[str]:
        return _clean_optional_agent_id(value)


class AlertDryRunOut(BaseModel):
    matched: bool
    observed_value: float
    threshold: float
    operator: str
    matched_count: int
    items: List[AlertMatchItem]
    explanation: str
    would_deliver_webhook: bool = False
    generated_at: datetime


class AlertDeliveryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    rule_id: str
    status: str
    matched_count: int
    summary: str
    detail: List[Dict[str, Any]] = Field(default_factory=list)
    http_status: Optional[int]
    error: Optional[str]
    dry_run: bool
    created_at: datetime


class AlertDeliveryListOut(BaseModel):
    items: List[AlertDeliveryOut]
    total: int


class AlertEvaluateRequest(BaseModel):
    rule_ids: Optional[List[str]] = None


class AlertEvaluateResultItem(BaseModel):
    rule_id: str
    name: str
    fired: bool
    delivery_status: Optional[str] = None
    observed_value: float


class AlertEvaluateOut(BaseModel):
    evaluated: int
    fired: int
    delivered: int
    suppressed: int
    failed: int
    results: List[AlertEvaluateResultItem]


class AlertWebhookTestOut(BaseModel):
    ok: bool
    http_status: Optional[int] = None
    error: Optional[str] = None
