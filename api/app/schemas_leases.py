"""Pydantic request and response models for leases and queue endpoints."""

from __future__ import annotations

import re
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field, field_validator

RESOURCE_KEY_PATTERN = re.compile(r"^[A-Za-z0-9._:/-]{1,200}$")


class TaskClaimRequest(BaseModel):
    ttl_seconds: int = Field(default=300, ge=15, le=86400)
    agent_id: Optional[str] = None


class TaskReleaseRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=300)


class LeaseHeartbeatRequest(BaseModel):
    ttl_seconds: Optional[int] = Field(default=300, ge=15, le=86400)


class ResourceLeaseCreateRequest(BaseModel):
    resource_key: str = Field(min_length=1, max_length=200)
    label: str = Field(default="", max_length=200)
    agent_id: Optional[str] = None
    project_id: Optional[str] = None
    ttl_seconds: int = Field(default=600, ge=15, le=86400)

    @field_validator("resource_key")
    @classmethod
    def _validate_resource_key(cls, value: str) -> str:
        if not RESOURCE_KEY_PATTERN.fullmatch(value):
            raise ValueError(
                "resource_key must be 1-200 characters using only letters, digits, '.', '_', ':', '/', or '-'"
            )
        return value


class TaskLeaseOut(BaseModel):
    id: str
    task_id: str
    agent_id: str
    project_id: str
    leased_at: datetime
    heartbeat_at: datetime
    expires_at: datetime
    released_at: Optional[datetime] = None
    status: str
    effective_status: str
    remaining_seconds: int
    created_at: datetime
    task_title: Optional[str] = None
    task_status: Optional[str] = None
    agent_name: Optional[str] = None


class TaskLeaseListOut(BaseModel):
    items: List[TaskLeaseOut]
    total: int


class TaskReleaseOut(BaseModel):
    released: bool
    lease: Optional[TaskLeaseOut] = None
    task_id: str
    task_status: Optional[str] = None


class ResourceLeaseOut(BaseModel):
    id: str
    resource_key: str
    label: str = ""
    agent_id: str
    project_id: Optional[str] = None
    acquired_at: datetime
    expires_at: datetime
    released_at: Optional[datetime] = None
    status: str
    effective_status: str
    remaining_seconds: int
    created_at: datetime
    agent_name: Optional[str] = None


class ResourceLeaseListOut(BaseModel):
    items: List[ResourceLeaseOut]
    total: int


class ResourceLeaseReleaseOut(BaseModel):
    released: bool
    lease: ResourceLeaseOut


class QueueTaskOut(BaseModel):
    id: str
    project_id: str
    project_name: Optional[str] = None
    title: str
    description: str = ""
    status: str
    assignee_agent_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class AgentWorkloadOut(BaseModel):
    agent_id: str
    agent_name: str
    status: str
    queued_count: int = 0
    in_progress_count: int = 0
    blocked_count: int = 0
    leased_task_count: int = 0


class QueueAvailabilityOut(BaseModel):
    agents_total: int = 0
    online: int = 0
    stale: int = 0
    offline: int = 0
    disabled: int = 0
    never_connected: int = 0
    free_agents: int = 0
    ready_unassigned_count: int = 0
    active_leases_count: int = 0


class QueueOut(BaseModel):
    ready_unassigned: List[QueueTaskOut]
    total_ready_unassigned: int
    workloads: List[AgentWorkloadOut]
    availability: QueueAvailabilityOut
    generated_at: datetime


class WorkerTaskRefOut(BaseModel):
    id: str
    title: str
    status: str


class WorkerAvailabilityItemOut(BaseModel):
    agent_id: str
    agent_name: str
    role: Optional[str] = None
    status: str
    availability: str
    in_progress_tasks: List[WorkerTaskRefOut] = Field(default_factory=list)
    queued_tasks_count: int = 0
    active_leases_count: int = 0
    last_seen_at: Optional[datetime] = None
    last_heartbeat_age_seconds: Optional[int] = None


class WorkerAvailabilityListOut(BaseModel):
    items: List[WorkerAvailabilityItemOut]
    total: int
