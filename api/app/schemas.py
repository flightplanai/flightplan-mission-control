"""Pydantic v2 request/response schemas matching docs/CONTRACTS.md."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

TaskStatus = Literal["queued", "in_progress", "review", "blocked", "done", "failed", "cancelled"]
TaskPriority = Literal["low", "normal", "high", "urgent"]
AgentStatus = Literal["online", "stale", "offline", "never_connected", "disabled"]
ApprovalDecision = Literal["approve", "reject"]
SenderType = Literal["user", "agent", "system"]

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+$")


def _clean_required(value: str, field_name: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} must not be empty")
    return cleaned


class AuthStatusOut(BaseModel):
    setup_required: bool
    local_enabled: bool = True


class UserOut(BaseModel):
    id: str
    email: str
    name: str
    role: str


class AuthResponse(BaseModel):
    token: str
    user: UserOut


class MeResponse(BaseModel):
    user: UserOut


class SetupRequest(BaseModel):
    email: str
    password: str = Field(min_length=8, max_length=1024)
    name: Optional[str] = Field(default=None, max_length=200)

    @field_validator("email")
    @classmethod
    def _validate_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not _EMAIL_RE.match(cleaned) or len(cleaned) > 320:
            raise ValueError("A valid email address is required")
        return cleaned

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class LoginRequest(BaseModel):
    email: str
    password: str = Field(min_length=1, max_length=1024)

    @field_validator("email")
    @classmethod
    def _normalise_email(cls, value: str) -> str:
        return value.strip().lower()


class UserCreate(SetupRequest):
    role: Literal["admin", "member"] = "member"


class UserList(BaseModel):
    items: List[UserOut]
    total: int


class ProjectOut(BaseModel):
    id: str
    name: str
    slug: Optional[str] = None
    description: str = ""
    status: str = "active"
    require_review: bool = False
    auto_dispatch: bool = False
    created_at: datetime
    updated_at: datetime
    agent_ids: List[str] = Field(default_factory=list)


class ProjectCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    status: str = Field(default="active", max_length=40)
    require_review: bool = False
    auto_dispatch: bool = False
    slug: Optional[str] = Field(default=None, max_length=200)
    agent_ids: List[str] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: str) -> str:
        return _clean_required(value, "name")

    @field_validator("status")
    @classmethod
    def _clean_status(cls, value: str) -> str:
        return _clean_required(value, "status")


class ProjectUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = None
    status: Optional[str] = Field(default=None, max_length=40)
    require_review: Optional[bool] = None
    auto_dispatch: Optional[bool] = None
    slug: Optional[str] = Field(default=None, max_length=200)
    agent_ids: Optional[List[str]] = None

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_required(value, "name")

    @field_validator("status")
    @classmethod
    def _clean_status(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_required(value, "status")


class ProjectList(BaseModel):
    items: List[ProjectOut]
    total: int


class AgentOut(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    id: str
    name: str
    role: Optional[str] = None
    description: Optional[str] = None
    project_ids: List[str] = Field(default_factory=list)
    status: str = "never_connected"
    model_provider: Optional[str] = None
    model_id: Optional[str] = None
    scopes: List[str] = Field(default_factory=list)
    last_seen_at: Optional[datetime] = None
    created_at: datetime
    token_last_four: Optional[str] = None


class AgentCreate(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    name: str = Field(min_length=1, max_length=200)
    role: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = None
    status: AgentStatus = "never_connected"
    model_provider: Optional[str] = Field(default=None, max_length=120)
    model_id: Optional[str] = Field(default=None, max_length=200)
    scopes: List[str] = Field(default_factory=list)
    project_ids: List[str] = Field(default_factory=list)

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: str) -> str:
        return _clean_required(value, "name")


class AgentUpdate(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    role: Optional[str] = Field(default=None, max_length=200)
    description: Optional[str] = None
    status: Optional[AgentStatus] = None
    model_provider: Optional[str] = Field(default=None, max_length=120)
    model_id: Optional[str] = Field(default=None, max_length=200)
    scopes: Optional[List[str]] = None
    project_ids: Optional[List[str]] = None

    @field_validator("name")
    @classmethod
    def _clean_name(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_required(value, "name")


class AgentList(BaseModel):
    items: List[AgentOut]
    total: int


class TokenOut(BaseModel):
    id: str
    agent_id: str
    label: str = ""
    scopes: List[str] = Field(default_factory=list)
    token_last_four: str
    created_at: datetime
    last_used_at: Optional[datetime] = None


class TokenCreated(TokenOut):
    token: str


class TokenList(BaseModel):
    items: List[TokenOut]
    total: int


class TokenCreateRequest(BaseModel):
    label: Optional[str] = Field(default=None, max_length=200)
    scopes: Optional[List[str]] = None


class TaskOut(BaseModel):
    id: str
    project_id: str
    title: str
    description: str = ""
    status: str
    priority: str = "normal"
    schedule_id: Optional[str] = None
    assignee_agent_id: Optional[str] = None
    result: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class TaskCreate(BaseModel):
    project_id: str = Field(min_length=1)
    title: str = Field(min_length=1, max_length=300)
    description: str = ""
    status: TaskStatus = "queued"
    priority: TaskPriority = "normal"
    schedule_id: Optional[str] = None
    assignee_agent_id: Optional[str] = None
    result: Optional[str] = None

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str) -> str:
        return _clean_required(value, "title")


class TaskUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=300)
    description: Optional[str] = None
    status: Optional[TaskStatus] = None
    priority: Optional[TaskPriority] = None
    assignee_agent_id: Optional[str] = None
    result: Optional[str] = None

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_required(value, "title")


class TaskList(BaseModel):
    items: List[TaskOut]
    total: int


class MessageOut(BaseModel):
    id: str
    project_id: Optional[str] = None
    task_id: Optional[str] = None
    agent_id: Optional[str] = None
    sender_type: SenderType
    sender_id: Optional[str] = None
    body: str
    created_at: datetime


class MessageCreate(BaseModel):
    body: str = Field(min_length=1, max_length=4000)
    project_id: Optional[str] = None
    task_id: Optional[str] = None
    agent_id: Optional[str] = None

    @field_validator("body")
    @classmethod
    def _clean_body(cls, value: str) -> str:
        return _clean_required(value, "body")


class MessageList(BaseModel):
    items: List[MessageOut]
    total: int


class DirectiveOut(BaseModel):
    id: str
    agent_id: str
    project_id: Optional[str] = None
    body: str
    status: Literal["pending", "acknowledged", "completed"]
    created_by: Optional[str] = None
    created_at: datetime
    acknowledged_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    result: Optional[str] = None


class DirectiveCreate(BaseModel):
    agent_id: str = Field(min_length=1, max_length=36)
    body: str = Field(min_length=1, max_length=8000)
    project_id: Optional[str] = None

    @field_validator("body")
    @classmethod
    def _clean_body(cls, value: str) -> str:
        cleaned = _clean_required(value, "body")
        if len(cleaned) > 8000:
            raise ValueError("body must be at most 8000 characters")
        return cleaned

    @field_validator("project_id")
    @classmethod
    def _clean_project_id(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class DirectiveComplete(BaseModel):
    result: str = Field(default="", max_length=20000)


class DirectiveList(BaseModel):
    items: List[DirectiveOut]
    total: int


class ApprovalOut(BaseModel):
    id: str
    project_id: Optional[str] = None
    task_id: Optional[str] = None
    title: str
    description: str = ""
    requested_by: str
    status: str
    decided_by: Optional[str] = None
    decided_at: Optional[datetime] = None
    decision_note: Optional[str] = None
    created_at: datetime


class ApprovalCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    description: str = ""
    project_id: Optional[str] = None
    task_id: Optional[str] = None
    requested_by: Optional[str] = Field(default=None, max_length=200)

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str) -> str:
        return _clean_required(value, "title")


class ApprovalDecide(BaseModel):
    decision: ApprovalDecision
    note: Optional[str] = None


class ApprovalList(BaseModel):
    items: List[ApprovalOut]
    total: int


class AuditOut(BaseModel):
    id: str
    action: str
    actor_type: str
    actor_id: Optional[str] = None
    target_type: Optional[str] = None
    target_id: Optional[str] = None
    summary: str = ""
    metadata: Optional[Dict[str, Any]] = None
    created_at: datetime


class AuditList(BaseModel):
    items: List[AuditOut]
    total: int


class UsageEventCreate(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    agent_id: Optional[str] = None
    project_id: Optional[str] = None
    model_provider: Optional[str] = Field(default=None, max_length=120)
    model_id: Optional[str] = Field(default=None, max_length=200)
    requests: int = Field(default=1, ge=0)
    tokens_in: int = Field(default=0, ge=0)
    tokens_out: int = Field(default=0, ge=0)
    cost_usd: float = Field(default=0.0, ge=0)


class UsageEventOut(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    id: str
    agent_id: Optional[str] = None
    project_id: Optional[str] = None
    model_provider: Optional[str] = None
    model_id: Optional[str] = None
    requests: int
    tokens_in: int
    tokens_out: int
    cost_usd: float
    created_at: datetime


class UsageByAgent(BaseModel):
    agent_id: Optional[str] = None
    agent_name: Optional[str] = None
    requests: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0


class UsageByModel(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    model_provider: Optional[str] = None
    model_id: Optional[str] = None
    requests: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0


class UsageSummary(BaseModel):
    period: str
    requests: int = 0
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0
    by_agent: List[UsageByAgent] = Field(default_factory=list)
    by_model: List[UsageByModel] = Field(default_factory=list)


class SettingsOut(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    instance_name: str
    default_model_provider: Optional[str] = None
    default_model_id: Optional[str] = None
    timezone: Optional[str] = None
    features: Dict[str, Any] = Field(default_factory=dict)


class SettingsPatch(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    instance_name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    default_model_provider: Optional[str] = Field(default=None, max_length=120)
    default_model_id: Optional[str] = Field(default=None, max_length=200)
    timezone: Optional[str] = Field(default=None, max_length=100)
    features: Optional[Dict[str, Any]] = None

    @field_validator("instance_name")
    @classmethod
    def _clean_instance_name(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _clean_required(value, "instance_name")


class OverviewOut(BaseModel):
    projects: int
    agents: int
    tasks_open: int
    approvals_pending: int
    unread_messages: int
    recent_audit: List[AuditOut] = Field(default_factory=list)


class TokenPairResponse(BaseModel):
    ok: bool = True
