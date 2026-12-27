"""Pydantic schemas for session interrupt / continue controls (W22)."""

from __future__ import annotations

from pydantic import BaseModel, Field, field_validator


class SessionInterruptRequest(BaseModel):
    note: str = Field(default="", max_length=1000)
    cancel_task: bool = True

    @field_validator("note")
    @classmethod
    def _strip_note(cls, value: str) -> str:
        return value.strip()


class SessionContinueRequest(BaseModel):
    body: str = Field(min_length=1, max_length=4000)

    @field_validator("body")
    @classmethod
    def _non_blank_body(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("body must not be blank")
        return stripped
