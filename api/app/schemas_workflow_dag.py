"""Pydantic schemas for the Workflow DAG builder endpoints (W35)."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class DagCondition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    from_step: str = Field(min_length=1, max_length=120)
    operator: Literal["contains", "equals", "not_contains"]
    # Length (>300) is checked by analyze_dag so /validate returns structured errors.
    value: str = ""


class DagNode(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str
    title: str = ""
    description: str = ""
    depends_on: list[str] = Field(default_factory=list)
    kind: Literal["task", "approval"] = "task"
    condition: Optional[DagCondition] = None


class DagEdge(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    from_: str = Field(alias="from")
    to: str


class DagValidateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nodes: list[DagNode] = Field(default_factory=list)
    edges: Optional[list[DagEdge]] = None


class DagLayoutPosition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: str = Field(min_length=1, max_length=80)
    x: float
    y: float


class DagSaveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    nodes: list[DagNode] = Field(default_factory=list)
    template_id: Optional[str] = None
    nodes_meta: Optional[list[DagLayoutPosition]] = None


class DagRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    template_id: str = Field(min_length=1, max_length=36)
    project_id: str = Field(min_length=1, max_length=36)
    assignee_agent_id: Optional[str] = Field(default=None, max_length=36)
