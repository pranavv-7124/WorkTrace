"""Rule-based extractor.

Used when no language model is available (and in automated tests). It only proposes
items whose wording clearly matches a pattern, and gives them modest confidence.
Everything it finds still goes to a person for review.
"""
from __future__ import annotations

import re

from .dates import DEADLINE_PATTERN
from .schema import Candidate
from .transcript import Line

SENTENCE = re.compile(r"[^.!?]+[.!?]?")
FIRST_PERSON = re.compile(r"^(?:(?:ok(?:ay)?|so|yes|yeah|right|sure|and|also)[,]?\s+)*(?:i\s*(?:'ll|will|am going to|'m going to|can|shall)|i\s+commit to)\s+(?P<rest>.+)$", re.I)
THIRD_PERSON = re.compile(r"^(?P<who>[A-Z][a-z]+(?: [A-Z][a-z]+)?)\s+(?:will|is going to|'ll)\s+(?P<rest>.+)$")
PASSIVE_DONE = re.compile(r"^(?P<what>(?:the\s+)?[\w\s\-]{3,60}?)\s+will be\s+(?:done|finished|completed|ready|delivered)\b", re.I)
CONDITION = re.compile(r"\b(?P<kw>if|once|as soon as|after|when)\s+(?P<cond>[^,;]+?)(?:,|$|\s+(?=i\s*(?:'ll|will)))", re.I)
DECISION = re.compile(r"\b(?:we(?:'ve| have)? decided to|we decided to|the decision is to|we(?:'ll| will) go with|we agreed to|it(?:'s| is) decided that we(?:'ll| will)?)\s+(?P<rest>.+)$", re.I)
BLOCKER = re.compile(r"\b(?:(?:we|i)\s+(?:can(?:'|no)t|cannot|are unable to|am unable to)\s+(?:continue|proceed|start|move forward|finish)(?P<what>[^.]*?)\s+until\s+(?P<until>.+)|blocked\s+(?:on|by)\s+(?P<by>.+)|waiting\s+(?:on|for)\s+(?P<for>.+))$", re.I)
POTENTIAL = re.compile(r"\b(?:we should(?: try to)?|should try to|let'?s try to|maybe we (?:can|could)|we might be able to|hopefully we(?:'ll| will| can)?|try to)\s+(?P<rest>.+)$", re.I)
FIRST_DEP = re.compile(r"^(?P<what>(?:the\s+)?[\w\s\-]{3,60}?)\s+(?:has|have|needs?) to\s+(?:land|happen|be done|be finished|be completed|go in)\s+first\b", re.I)
NEEDS_BEFORE = re.compile(r"\b(?:needs?|requires?)\s+(?P<what>(?:the\s+)?[\w\s\-]{3,60}?)\s+before\b", re.I)
AVAILABLE = re.compile(r"(?:once|after|when|as soon as)\s+(?P<what>(?:the\s+)?[\w\s\-]{2,60}?)\s+(?:is|are)\s+(?:available|ready|done|merged|finished|in)\b", re.I)
NOT_PEOPLE = {"We", "It", "This", "That", "The", "There", "They", "Everyone", "Someone", "Nobody", "Next", "Let", "Okay", "So"}


def _clean(phrase: str, deadline: str | None) -> str:
    s = phrase
    if deadline:
        s = re.sub(r"\s*" + re.escape(deadline) + r"\s*", " ", s, flags=re.I)
    s = re.sub(r"\s+(?:too|as well|also)\b", "", s, flags=re.I)
    # Removing "next week" from "book the slots for next week" must not leave a dangling "for".
    s = re.sub(r"\s+(?:for|by|on|before|until|till|in|at|due|no later than)\s*$", "", s.strip(" ,.;:!?"), flags=re.I)
    s = re.sub(r"\s+", " ", s).strip(" ,.;:!?\"'")
    return (s[:1].upper() + s[1:])[:300] if s else s


def _sentences(line: Line):
    for m in SENTENCE.finditer(line.utterance):
        s = m.group(0).strip()
        if len(s) >= 6:
            yield s


LEAD_CONDITION = re.compile(r"^(?P<kw>if|once|as soon as|after|when)\s+(?P<cond>[^,]+),\s*(?P<main>.+)$", re.I)
LABEL = re.compile(r"^[A-Za-z ]{2,20}:\s+")
PRONOUN_IT = re.compile(r"\b(it|that)\b", re.I)


def extract_line(line: Line) -> list[Candidate]:
    out: list[Candidate] = []
    last_subject: str | None = None  # resolves "I'll finish it" to the thing named in the previous sentence
    for sent in _sentences(line):
        deadline_m = DEADLINE_PATTERN.search(sent)
        deadline = deadline_m.group(0).strip() if deadline_m else None
        body = LABEL.sub("", sent.rstrip(".!?"))
        lead = LEAD_CONDITION.match(body)
        main = lead.group("main") if lead else body

        if m := BLOCKER.search(body):
            dep = (m.group("until") or m.group("by") or m.group("for") or "").strip()
            out.append(Candidate(type="BLOCKER", description=_clean(body, None), owner=None, depends_on=_clean(dep, None) or None, evidence=sent, confidence=0.7))
            continue
        if m := DECISION.search(body):
            out.append(Candidate(type="DECISION", description=_clean(m.group("rest"), None), owner=line.speaker, evidence=sent, confidence=0.75))
            continue
        if m := FIRST_DEP.search(body):
            what = _clean(m.group("what"), None)
            last_subject = what.lower()
            out.append(Candidate(type="DEPENDENCY", description=f"{what} must be completed first", depends_on=what, evidence=sent, confidence=0.55))
            continue

        first = FIRST_PERSON.match(main)
        third = THIRD_PERSON.match(main) if not first else None
        if third and third.group("who").split()[0] in NOT_PEOPLE:
            third = None
        cond = lead or CONDITION.search(body)
        avail = AVAILABLE.search(body)

        if first or third:
            owner = line.speaker if first else third.group("who")
            rest = (first or third).group("rest")
            if last_subject and PRONOUN_IT.search(rest):
                rest = PRONOUN_IT.sub(last_subject, rest, count=1)
            if cond:
                condition = f"{cond.group('kw')} {cond.group('cond').strip()}"
                rest_wo = rest if lead else re.sub(re.escape(cond.group(0).rstrip(", ")), "", rest, flags=re.I)
                out.append(Candidate(
                    type="CONDITIONAL_COMMITMENT", description=_clean(rest_wo, deadline), owner=owner, deadline_expression=deadline,
                    condition=condition, depends_on=_clean(avail.group("what"), None) if avail else None, evidence=sent, confidence=0.6,
                ))
            else:
                out.append(Candidate(
                    type="COMMITMENT", description=_clean(rest, deadline), owner=owner, deadline_expression=deadline,
                    evidence=sent, confidence=(0.8 if deadline else 0.7) if first else 0.65,
                ))
            continue
        if m := PASSIVE_DONE.search(body):
            out.append(Candidate(type="COMMITMENT", description=f"Complete {_clean(m.group('what'), None).lower()}", owner=line.speaker, deadline_expression=deadline, evidence=sent, confidence=0.55))
            continue
        if m := POTENTIAL.search(body):
            out.append(Candidate(type="POTENTIAL_COMMITMENT", description=_clean(m.group("rest"), deadline), owner=None, deadline_expression=deadline, evidence=sent, confidence=0.45))
            continue
        if m := NEEDS_BEFORE.search(body):
            what = _clean(m.group("what"), None)
            out.append(Candidate(type="DEPENDENCY", description=_clean(body, None), depends_on=what, evidence=sent, confidence=0.5))
    return out


def extract(lines: list[Line]) -> list[tuple[Line, Candidate]]:
    return [(line, c) for line in lines if line.utterance for c in extract_line(line)]
