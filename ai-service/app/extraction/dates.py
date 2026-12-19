"""Deterministic deadline resolution.

The language model never decides a date. It only copies the phrase people used
("by Friday"); this module turns that phrase into a calendar date relative to the
meeting, with a confidence that reflects how ambiguous the phrase is.
"""
from __future__ import annotations

import calendar
import re
from dataclasses import dataclass
from datetime import date, timedelta

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
MONTHS = {m.lower(): i for i, m in enumerate(calendar.month_name) if m} | {m.lower(): i for i, m in enumerate(calendar.month_abbr) if m}
_WD = r"(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)"
_MON = r"(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)"

# Phrases we look for in sentences (used by the rule-based extractor and to validate LLM output).
DEADLINE_PATTERN = re.compile(
    rf"\b(?:(?:by|before|until|till|on|due|no later than)\s+)?(?:"
    rf"(?:the\s+)?end\s+of\s+(?:the\s+)?(?:day|week|month|sprint)"
    rf"|(?:this|next)\s+{_WD}|{_WD}"
    rf"|today|tonight|tomorrow|this\s+week|next\s+week"
    rf"|in\s+\d{{1,2}}\s+(?:days?|weeks?)"
    rf"|\d{{4}}-\d{{2}}-\d{{2}}|\d{{1,2}}(?:st|nd|rd|th)?\s+{_MON}|{_MON}\s+\d{{1,2}}(?:st|nd|rd|th)?"
    rf")\b",
    re.IGNORECASE,
)


@dataclass
class Resolved:
    date: date | None
    confidence: float | None


def _weekday_index(token: str) -> int:
    t = token.lower()
    for i, name in enumerate(WEEKDAYS):
        if name.startswith(t[:3]):
            return i
    raise ValueError(token)


def _next_weekday(base: date, wd: int, *, allow_same_day: bool) -> date:
    delta = (wd - base.weekday()) % 7
    if delta == 0 and not allow_same_day:
        delta = 7
    return base + timedelta(days=delta)


def _explicit(day: int, month: int, base: date) -> date | None:
    try:
        d = date(base.year, month, day)
    except ValueError:
        return None
    return d if d >= base - timedelta(days=7) else date(base.year + 1, month, day)


def resolve(expression: str | None, meeting_day: date) -> Resolved:
    """Turn a deadline phrase into a date relative to the meeting day."""
    if not expression:
        return Resolved(None, None)
    e = re.sub(r"\s+", " ", expression.strip().lower())
    e = re.sub(r"^(by|before|until|till|on|due|no later than)\s+", "", e)

    if e in ("today", "tonight", "end of day", "end of the day"):
        return Resolved(meeting_day, 0.95)
    if e == "tomorrow":
        return Resolved(meeting_day + timedelta(days=1), 0.95)
    if m := re.fullmatch(r"in (\d{1,2}) (day|days|week|weeks)", e):
        n = int(m.group(1)) * (7 if m.group(2).startswith("week") else 1)
        return Resolved(meeting_day + timedelta(days=n), 0.85)
    if e in ("end of week", "end of the week", "this week"):
        friday = meeting_day + timedelta(days=(4 - meeting_day.weekday()) % 7)
        return Resolved(friday, 0.7 if e.startswith("end") else 0.6)
    if e == "next week":
        monday_next = meeting_day + timedelta(days=7 - meeting_day.weekday())
        return Resolved(monday_next + timedelta(days=4), 0.5)
    if e in ("end of month", "end of the month"):
        last = calendar.monthrange(meeting_day.year, meeting_day.month)[1]
        return Resolved(meeting_day.replace(day=last), 0.8)
    if e in ("end of sprint", "end of the sprint"):
        return Resolved(None, None)  # sprint length is unknown: leave for a person to set
    if m := re.fullmatch(rf"(this|next) {_WD}", e):
        wd = _weekday_index(m.group(2))
        if m.group(1) == "this":
            return Resolved(_next_weekday(meeting_day, wd, allow_same_day=True), 0.85)
        # "next Friday" is genuinely ambiguous; we pick the one in the following calendar week.
        monday_next = meeting_day + timedelta(days=7 - meeting_day.weekday())
        return Resolved(monday_next + timedelta(days=wd), 0.55)
    if re.fullmatch(_WD, e):
        return Resolved(_next_weekday(meeting_day, _weekday_index(e), allow_same_day=False), 0.85)
    if m := re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", e):
        try:
            return Resolved(date(int(m.group(1)), int(m.group(2)), int(m.group(3))), 0.98)
        except ValueError:
            return Resolved(None, None)
    if m := re.fullmatch(rf"(\d{{1,2}})(?:st|nd|rd|th)? {_MON}", e):
        d = _explicit(int(m.group(1)), MONTHS[m.group(2)[:3] if m.group(2)[:3] in MONTHS else m.group(2)], meeting_day)
        return Resolved(d, 0.95 if d else None)
    if m := re.fullmatch(rf"{_MON} (\d{{1,2}})(?:st|nd|rd|th)?", e):
        d = _explicit(int(m.group(2)), MONTHS[m.group(1)[:3] if m.group(1)[:3] in MONTHS else m.group(1)], meeting_day)
        return Resolved(d, 0.95 if d else None)
    return Resolved(None, None)


def find_deadline(text: str) -> str | None:
    m = DEADLINE_PATTERN.search(text)
    return m.group(0).strip() if m else None
