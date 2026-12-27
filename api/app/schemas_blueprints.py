"""Pydantic request schemas for agent blueprints and demo fleet seeding (W33)."""

from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator


class DeployBlueprintRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: Optional[str] = Field(default=None, max_length=36)
    new_project_name: Optional[str] = Field(default=None, max_length=200)
    name_override: Optional[str] = Field(default=None, max_length=200)
    with_starter_tasks: bool = True
    with_schedule: bool = False
    seed_instructions_memory: bool = True

    @model_validator(mode="after")
    def _validate_target_project(self) -> "DeployBlueprintRequest":
        pid = (self.project_id or "").strip()
        pname = (self.new_project_name or "").strip()
        self.project_id = pid or None
        self.new_project_name = pname or None
        self.name_override = (self.name_override or "").strip() or None
        if (self.project_id is None) == (self.new_project_name is None):
            raise ValueError("Provide exactly one of project_id or new_project_name")
        return self


class DemoSeedRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reset: bool = False
