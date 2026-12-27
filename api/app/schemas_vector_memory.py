"""Pydantic schemas for local hybrid retrieval (W36)."""

from __future__ import annotations

from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class VectorReindexRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: Literal["all", "memory", "knowledge"] = "all"


class VectorStatusOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    indexed_count: int
    backend: str
    dim: int
    mode_weights: Dict[str, float]


class VectorReindexOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    indexed: int
    updated: int
    unchanged: int
    removed: int
    backend: str
    dim: int


class VectorSearchResultItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_type: Literal["memory", "knowledge"]
    id: str
    title: str
    excerpt: str
    project_id: Optional[str]
    project_name: str
    score: float
    fts_score: float
    vector_score: float
    kind: str


class VectorSearchOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str = Field(max_length=300)
    mode: str
    vector_weight: float
    total: int
    results: List[VectorSearchResultItem]
