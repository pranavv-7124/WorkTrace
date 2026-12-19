"""Shapes of extracted data. The model's output is validated against LlmExtraction."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

ItemType = Literal["COMMITMENT", "CONDITIONAL_COMMITMENT", "POTENTIAL_COMMITMENT", "DECISION", "BLOCKER", "DEPENDENCY"]


class LlmItem(BaseModel):
    type: ItemType
    description: str = Field(min_length=3, max_length=300)
    owner: str | None = Field(default=None, max_length=120)
    deadline_expression: str | None = Field(default=None, max_length=80)
    condition: str | None = Field(default=None, max_length=300)
    depends_on: str | None = Field(default=None, max_length=300)
    evidence: str = Field(min_length=5, max_length=1200)
    line: int | None = None
    confidence: float = Field(ge=0, le=1)

    @field_validator("owner", "deadline_expression", "condition", "depends_on", mode="before")
    @classmethod
    def blank_to_none(cls, v):
        if isinstance(v, str) and v.strip().lower() in ("", "null", "none", "n/a", "unknown", "unspecified"):
            return None
        return v


class LlmExtraction(BaseModel):
    items: list[LlmItem] = Field(default_factory=list, max_length=60)


class Candidate(BaseModel):
    """An item before verification (from the model or from rules)."""
    type: ItemType
    description: str
    owner: str | None = None
    deadline_expression: str | None = None
    condition: str | None = None
    depends_on: str | None = None
    evidence: str
    confidence: float


class VerifiedItem(BaseModel):
    document_id: str
    type: ItemType
    description: str
    owner_text: str | None
    owner_member_id: str | None
    deadline_expression: str | None
    deadline_resolved: str | None
    deadline_confidence: float | None
    condition: str | None
    depends_on_text: str | None
    evidence_text: str
    speaker: str | None
    line_number: int | None
    char_start: int
    char_end: int
    confidence: float
    signals: dict[str, bool]
    explicit_fields: list[str]


def llm_json_schema() -> dict:
    return LlmExtraction.model_json_schema()
