from datetime import date

import pytest

from app.extraction.dates import find_deadline, resolve

MON = date(2026, 12, 14)  # a Monday


@pytest.mark.parametrize("expr,expected,conf", [
    ("by Friday", date(2026, 12, 18), 0.85),
    ("before Thursday", date(2026, 12, 17), 0.85),
    ("Monday", date(2026, 12, 21), 0.85),          # same weekday as the meeting means next week
    ("today", MON, 0.95),
    ("tomorrow", date(2026, 12, 15), 0.95),
    ("end of the week", date(2026, 12, 18), 0.7),
    ("end of month", date(2026, 12, 31), 0.8),
    ("in 2 weeks", date(2026, 12, 28), 0.85),
    ("next Friday", date(2026, 12, 25), 0.55),      # ambiguous: low confidence
    ("by 18 Dec", date(2026, 12, 18), 0.95),
    ("January 5", date(2027, 1, 5), 0.95),          # rolls into next year
    ("2027-02-01", date(2027, 2, 1), 0.98),
])
def test_resolves_relative_to_meeting(expr, expected, conf):
    r = resolve(expr, MON)
    assert r.date == expected and r.confidence == conf


def test_unresolvable_phrases_stay_empty():
    assert resolve("end of sprint", MON).date is None
    assert resolve("soon", MON).date is None
    assert resolve(None, MON).date is None


def test_finds_deadline_phrases():
    assert find_deadline("I will finish it before Thursday.") == "before Thursday"
    assert find_deadline("No timeline was agreed.") is None
