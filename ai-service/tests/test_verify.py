from datetime import date

from app.extraction.schema import Candidate
from app.extraction.transcript import parse_lines
from app.extraction.verify import Participant, verify

TEXT = "Om: I will complete the backend authentication API by Friday.\nSaniya: I'll integrate after that.\nNeha: Please, someone owns the release notes."
LINES = parse_lines(TEXT)
PEOPLE = [Participant("Om Akolkar", "m-om"), Participant("Saniya", None), Participant("Om Patel", "m-op")]


def run(cands, people=PEOPLE):
    return verify(cands, document_id="d1", text=TEXT, lines=LINES, participants=people, meeting_day=date(2026, 12, 14))


def C(**kw):
    base = dict(type="COMMITMENT", description="Complete the backend authentication API", confidence=0.9,
                evidence="I will complete the backend authentication API by Friday.")
    return Candidate(**(base | kw))


def test_evidence_that_is_not_in_the_transcript_is_dropped():
    items, dropped = run([C(evidence="Om promised to deploy to production tonight.")])
    assert items == [] and dropped == 1


def test_whitespace_and_curly_quotes_still_match():
    items, _ = run([C(evidence="Saniya:  I’ll integrate   after that", owner="Saniya", description="Integrate")])
    assert items[0].line_number == 2 and items[0].speaker == "Saniya"


def test_first_person_owner_comes_from_the_speaker_and_date_from_code():
    [it], _ = run([C(owner="I", deadline_expression="by Friday")])
    assert it.owner_text == "Om" and it.deadline_resolved == "2026-12-18" and "owner" in it.explicit_fields


def test_ambiguous_first_name_is_not_linked_to_a_member():
    [it], _ = run([C(owner="Om")])
    assert it.owner_text == "Om" and it.owner_member_id is None  # two people named Om


def test_unsupported_owner_is_cleared_not_guessed():
    [it], _ = run([C(owner="Aman", description="Own the release notes", evidence="Please, someone owns the release notes.")])
    assert it.owner_text is None and it.signals["owner_supported"] is False


def test_deadline_phrase_not_in_evidence_is_removed():
    [it], _ = run([C(evidence="I'll integrate after that.", owner="Saniya", deadline_expression="by Monday", description="Integrate")])
    assert it.deadline_expression is None and it.deadline_resolved is None


def test_duplicates_from_overlapping_chunks_are_merged_keeping_highest_confidence():
    items, _ = run([C(confidence=0.6, owner="I"), C(confidence=0.9, owner="I")])
    assert len(items) == 1 and items[0].confidence == 0.9


def test_titles_and_articles_are_not_names():
    [it], _ = run([C(owner="The CEO", description="Own the release notes", evidence="Please, someone owns the release notes.")])
    assert it.owner_text is None


def test_same_statement_in_two_documents_is_kept_once():
    from app.extraction.verify import merge_across_documents
    a, _ = run([C(owner="I", confidence=0.8)])
    b = [a[0].model_copy(update={"document_id": "d2", "confidence": 0.7})]
    kept, merged = merge_across_documents(a + b)
    assert len(kept) == 1 and merged == 1 and kept[0].document_id == "d1"
