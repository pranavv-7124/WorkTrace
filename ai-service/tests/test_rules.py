from app.extraction.rules import extract
from app.extraction.transcript import parse_lines


def items(text):
    return [c for _, c in extract(parse_lines(text))]


def test_brief_example_three_commitments_with_dependency():
    got = items("Om will complete the backend authentication API by Friday. Saniya will integrate the frontend after the API is available. "
                "Aman will complete the database migration before Thursday.")
    assert [(c.type, c.owner, c.deadline_expression) for c in got] == [
        ("COMMITMENT", "Om", "by Friday"),
        ("CONDITIONAL_COMMITMENT", "Saniya", None),
        ("COMMITMENT", "Aman", "before Thursday"),
    ]
    assert got[0].description == "Complete the backend authentication API"
    assert got[1].depends_on == "The API"


def test_first_person_uses_speaker_and_conditional_with_leading_if():
    got = items("Priya: If the database migration is completed, I can start the integration tomorrow.")
    assert got[0].type == "CONDITIONAL_COMMITMENT" and got[0].owner == "Priya"
    assert got[0].condition.lower().startswith("if the database migration")
    assert got[0].deadline_expression == "tomorrow"


def test_commitment_without_owner_or_deadline_is_not_invented():
    got = items("Rahul: We should try to finish the integration this week.")
    assert got[0].type == "POTENTIAL_COMMITMENT"
    assert got[0].owner is None


def test_decision_and_blocker():
    got = items("Neha: We have decided to use PostgreSQL for the new application.\nOm: We cannot continue until the client shares the required credentials.")
    assert got[0].type == "DECISION" and got[0].description == "Use PostgreSQL for the new application"
    assert got[1].type == "BLOCKER" and "client shares the required credentials" in got[1].depends_on.lower()


def test_meeting_with_no_commitments_yields_nothing():
    assert items("Ana: Thanks everyone for joining.\nBo: The demo went well last week.\nAna: See you next time.") == []


def test_removing_the_deadline_leaves_no_dangling_preposition():
    got = items("Ananya: I'll book the spectrometer slots for next week.")
    assert got[0].description == "Book the spectrometer slots"
    assert got[0].deadline_expression == "next week"


def test_converted_meeting_tool_lines_keep_speaker_and_deadline():
    """Uploads from Teams/Zoom/Meet are stored as "[hh:mm:ss] Name: words"; the timestamp must not hide the speaker."""
    got = items("[00:00:03] Om Patil: Okay, let's go through the open items.\n"
                "[00:00:06] Saniya Khan: I will complete the backend authentication API by Friday.")
    assert [(c.type, c.owner, c.deadline_expression) for c in got] == [("COMMITMENT", "Saniya Khan", "by Friday")]
