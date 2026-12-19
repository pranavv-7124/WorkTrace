"""Checks every candidate against the source before it is stored.

- Evidence must appear in the transcript (only whitespace/quote differences allowed), or the item is dropped.
- An owner is kept only if the text supports it: the speaker said "I…", the name appears in the
  evidence, or it matches a listed participant. Otherwise it is cleared, never guessed.
- A deadline phrase must appear in the evidence; the date is computed in code relative to the meeting.
- Near-duplicates (overlapping chunks, repeated statements) are merged, keeping the highest confidence.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date

from .dates import resolve
from .schema import Candidate, VerifiedItem
from .transcript import Line, locate

FIRST_PERSON_OWNERS = {"i", "me", "myself", "speaker"}
TEAM_WORDS = {"we", "us", "team", "everyone", "the team", "all"}
NOT_NAME_WORDS = {"the", "a", "an", "our", "my", "their", "his", "her", "team", "client", "ceo", "cto", "manager", "lead", "someone", "everyone", "mr", "mrs", "ms", "dr"}


def name_tokens(name: str) -> list[str]:
    """Words of a person's name: capitalized and not a title or article ("The CEO" has none)."""
    return [t for t in re.findall(r"[A-Za-z][A-Za-z'\-]*", name) if t[:1].isupper() and t.lower() not in NOT_NAME_WORDS]


@dataclass
class Participant:
    display_name: str
    member_id: str | None


def _first(name: str) -> str:
    return name.strip().split()[0].lower() if name.strip() else ""


def match_participant(name: str, participants: list[Participant]) -> Participant | None:
    n = name.strip().lower()
    for p in participants:
        if p.display_name.lower() == n:
            return p
    candidates = [p for p in participants if _first(p.display_name) == _first(name)]
    return candidates[0] if len(candidates) == 1 else None  # ambiguous first names are not resolved


def _line_for(offset: int, lines: list[Line]) -> Line | None:
    hit = None
    for l in lines:
        if l.start <= offset:
            hit = l
        else:
            break
    return hit


def verify(
    candidates: list[Candidate], *, document_id: str, text: str, lines: list[Line],
    participants: list[Participant], meeting_day: date,
) -> tuple[list[VerifiedItem], int]:
    kept: dict[int, VerifiedItem] = {}
    index: dict[tuple, int] = {}
    dropped = 0
    for c in candidates:
        span = locate(c.evidence, text)
        if not span:
            dropped += 1
            continue
        start, end = span
        line = _line_for(start, lines)
        speaker = line.speaker if line else None
        evidence = text[start:end]
        ev_low = evidence.lower()

        # Owner: supported by the text, or nothing.
        owner_text, member_id, owner_explicit = None, None, False
        raw = (c.owner or "").strip()
        if raw.lower() in FIRST_PERSON_OWNERS and speaker:
            raw = speaker
        tokens = name_tokens(raw) if raw and raw.lower() not in TEAM_WORDS else []
        if tokens:
            said_by_owner = speaker is not None and tokens[0].lower() in [t.lower() for t in name_tokens(speaker)][:1]
            named_in_evidence = any(re.search(rf"\b{re.escape(t)}\b", evidence) for t in tokens)  # case-sensitive: proper nouns
            p = match_participant(raw, participants)
            if said_by_owner or named_in_evidence or p:
                owner_text = p.display_name if p and p.display_name.lower() == raw.lower() else raw
                member_id = p.member_id if p else None
                owner_explicit = said_by_owner and re.search(r"\bi\b|\bi'(?:ll|m)\b", ev_low) is not None or named_in_evidence

        # Deadline: phrase must be in the evidence; the date comes from code.
        expr = (c.deadline_expression or "").strip() or None
        if expr and expr.lower() not in ev_low:
            expr = None
        r = resolve(expr, meeting_day)

        explicit = ["description", "evidence"]
        if owner_explicit:
            explicit.append("owner")
        if expr:
            explicit.append("deadline")

        item = VerifiedItem(
            document_id=document_id, type=c.type, description=c.description.strip()[:500],
            owner_text=owner_text, owner_member_id=member_id,
            deadline_expression=expr, deadline_resolved=r.date.isoformat() if r.date else None, deadline_confidence=r.confidence,
            condition=(c.condition or None), depends_on_text=(c.depends_on or None),
            evidence_text=evidence, speaker=speaker, line_number=line.number if line else None,
            char_start=start, char_end=end, confidence=round(max(0.0, min(1.0, c.confidence)), 2),
            signals={"evidence_matched": True, "owner_supported": owner_text is not None, "owner_linked_to_member": member_id is not None,
                     "deadline_resolved": r.date is not None},
            explicit_fields=explicit,
        )
        norm_desc = re.sub(r"[^a-z0-9 ]", "", item.description.lower())[:60]
        family = "COMMITMENT" if item.type.endswith("COMMITMENT") else item.type
        keys = [("d", family, norm_desc, (owner_text or "").lower()), ("s", family, start)]
        clash = next((k for k in keys if k in index), None)
        if clash is not None:
            old_id = index[clash]
            if kept[old_id].confidence >= item.confidence:
                continue
            for k, v in list(index.items()):
                if v == old_id:
                    del index[k]
            del kept[old_id]
        kept[id(item)] = item
        for k in keys:
            index[k] = id(item)
    unique = sorted(kept.values(), key=lambda i: i.char_start)
    return unique, dropped


def merge_across_documents(items: list[VerifiedItem]) -> tuple[list[VerifiedItem], int]:
    """The same statement often appears in two files of one meeting (e.g. a transcript and its PDF export).
    Keep one per (kind, description, owner): the highest confidence, then the earlier document."""
    best: dict[tuple, VerifiedItem] = {}
    for it in items:
        family = "COMMITMENT" if it.type.endswith("COMMITMENT") else it.type
        key = (family, re.sub(r"[^a-z0-9 ]", "", it.description.lower())[:60], (it.owner_text or "").lower())
        if key not in best or it.confidence > best[key].confidence:
            best[key] = it
    kept = [it for it in items if any(it is v for v in best.values())]
    return kept, len(items) - len(kept)
