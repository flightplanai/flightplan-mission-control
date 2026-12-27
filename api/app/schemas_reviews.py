"""Pydantic schemas for quality review workflow and completion receipts."""

from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field

from .schemas import TaskOut

ReviewDecision = Literal["approve", "reject"]


class ReviewRequest(BaseModel):
    decision: ReviewDecision
    feedback: str = Field(default="", max_length=20000)


class ReviewEventOut(BaseModel):
    id: str
    task_id: str
    project_id: str
    agent_id: Optional[str] = None
    action: str
    feedback: str = ""
    reviewer_type: str
    reviewer_id: str
    created_at: datetime


class CompletionReceiptOut(BaseModel):
    id: str
    task_id: str
    task_title: Optional[str] = None
    project_id: str
    agent_id: Optional[str] = None
    summary: str = ""
    result_excerpt: str = ""
    tokens_in: int = 0
    tokens_out: int = 0
    cost_usd: float = 0.0
    reviewer_type: str
    reviewer_id: str
    created_at: datetime


class ReviewQueueResponse(BaseModel):
    items: List[TaskOut]
    total: int


class CompletionReceiptList(BaseModel):
    items: List[CompletionReceiptOut]
    total: int


class ReviewDecisionResponse(BaseModel):
    task: TaskOut
    review: ReviewEventOut
    receipt: Optional[CompletionReceiptOut] = None
