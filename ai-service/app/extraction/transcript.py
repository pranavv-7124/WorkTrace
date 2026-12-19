"""Turn transcript text into speaker turns and model-sized chunks, keeping exact character offsets."""
from __future__ import annotations

import re
from dataclasses import dataclass, field

SPEAKER_LINE = re.compile(
    r"^(?P<prefix>\s*(?:\[?\(?\d{1,2}:\d{2}(?::\d{2})?\)?\]?\s*[-–]?\s*)?)"
    r"(?P<speaker>[A-Z][A-Za-z.'\- ]{0,38}[A-Za-z.])\s*(?:\([^)]{0,30}\))?\s*:\s+(?P<text>\S.*)$"
)
NOT_NAMES = {"note", "notes", "action", "action items", "agenda", "decision", "decisions", "summary", "date", "time", "attendees", "participants", "subject", "todo"}


@dataclass
class Line:
    number: int          # 1-based, matches the transcript viewer
    start: int           # char offset of the line in the document
    text: str            # full line
    speaker: str | None
    utterance: str       # text after "Speaker:" (or the whole line)
    utterance_start: int


@dataclass
class Chunk:
    index: int
    lines: list[Line] = field(default_factory=list)

    def render(self) -> str:
        """Numbered lines for the model, e.g. 'L12 | Om: I will …'."""
        return "\n".join(f"L{l.number} | {l.text}" for l in self.lines if l.text.strip())


def parse_lines(text: str) -> list[Line]:
    out, pos = [], 0
    for i, raw in enumerate(text.split("\n"), start=1):
        m = SPEAKER_LINE.match(raw)
        if m and m.group("speaker").strip().lower() not in NOT_NAMES and len(m.group("speaker").split()) <= 4:
            out.append(Line(i, pos, raw, m.group("speaker").strip(), m.group("text"), pos + m.start("text")))
        else:
            out.append(Line(i, pos, raw, None, raw.strip(), pos + (len(raw) - len(raw.lstrip()))))
        pos += len(raw) + 1
    return out


def chunk_lines(lines: list[Line], max_chars: int = 5000, overlap_lines: int = 1) -> list[Chunk]:
    """Pack whole lines into chunks; a speaker turn is never split. One line of overlap keeps context."""
    chunks: list[Chunk] = []
    cur: list[Line] = []
    size = 0
    for line in lines:
        if cur and size + len(line.text) > max_chars:
            chunks.append(Chunk(len(chunks), cur))
            cur = cur[-overlap_lines:] if overlap_lines else []
            size = sum(len(l.text) for l in cur)
        cur.append(line)
        size += len(line.text) + 1
    if any(l.text.strip() for l in cur):
        chunks.append(Chunk(len(chunks), cur))
    return chunks


_WS = re.compile(r"\s+")
_QUOTES = str.maketrans({"‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-"})


def _norm(s: str) -> str:
    return _WS.sub(" ", s.translate(_QUOTES)).strip().lower()


def locate(evidence: str, text: str) -> tuple[int, int] | None:
    """Find evidence in the document allowing only whitespace/quote differences. Returns char span or None."""
    ev = _norm(evidence).strip(" .\"'")
    if len(ev) < 5:
        return None
    # Build a normalized copy with an index map back to original offsets.
    norm_chars, index = [], []
    prev_space = False
    for i, ch in enumerate(text.translate(_QUOTES)):
        if ch.isspace():
            if prev_space:
                continue
            norm_chars.append(" "); index.append(i); prev_space = True
        else:
            norm_chars.append(ch.lower()); index.append(i); prev_space = False
    hay = "".join(norm_chars)
    at = hay.find(ev)
    if at < 0:
        return None
    return index[at], index[at + len(ev) - 1] + 1
