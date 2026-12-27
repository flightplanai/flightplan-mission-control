"""Pydantic schemas for task run events and the Live multi-session view."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field

RunEventType = Literal[
    "progress", "status", "output", "usage", "error", "started", "completed"
]

RUN_EVENT_TYPES: tuple[str, ...] = (
    "progress",
    "status",
    "output",
    "usage",
    "error",
    "started",
    "completed",
)


class RunEventCreate(BaseModel):
    event_type: RunEventType
    body: str = Field(default="", max_length=4000)
    metadata: Optional[Dict[str, Any]] = None
    tokens_in: int = Field(default=0, ge=0)
    tokens_out: int = Field(default=0, ge=0)
    cost_usd: float = Field(default=0.0, ge=0)
    # Honoured ONLY for user principals; agent principals are forced to self.
    agent_id: Optional[str] = Field(default=None, max_length=36)


class RunEventOut(BaseModel):
    id: str
    task_id: str
    agent_id: Optional[str] = None
    project_id: str
    event_type: str
    body: str = ""
    metadata: Dict[str, Any] = Field(default_factory=dict)
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0
    created_at: datetime


class RunEventList(BaseModel):
    items: List[RunEventOut]
    total: int


class LiveCurrentTask(BaseModel):
    id: str
    title: str
    status: str


class LiveLastMessage(BaseModel):
    id: str
    body: str
    sender_type: str
    agent_id: Optional[str] = None
    created_at: datetime


class LiveSessionItem(BaseModel):
    agent_id: str
    agent_name: str
    status: str
    current_task: Optional[LiveCurrentTask] = None
    active_task_count: int = 0
    last_event: Optional[RunEventOut] = None
    last_message: Optional[LiveLastMessage] = None
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0


class LiveResponse(BaseModel):
    items: List[LiveSessionItem]
    total: int
    generated_at: datetime
