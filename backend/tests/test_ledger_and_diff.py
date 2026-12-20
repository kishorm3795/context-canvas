from fastapi.testclient import TestClient

from app.diff_engine import compute_text_diff
from app.main import app


def test_compute_text_diff_edge_cases_and_hunks():
    empty_diff = compute_text_diff("", "")
    assert empty_diff.semantic_similarity == 1.0
    assert empty_diff.token_delta == 0

    one_empty = compute_text_diff("RBI mandates reporting within 6 hours.", "")
    assert one_empty.semantic_similarity == 0.0
    assert one_empty.token_delta < 0

    same = compute_text_diff("Report within 6 hours.", "Report within 6 hours.")
    assert same.semantic_similarity == 1.0
    assert [h.type for h in same.hunks] == ["equal"]

    changed = compute_text_diff(
        "Report cyber incidents within 6 hours to CERT-In.",
        "Report cyber incidents within 24 hours to CERT-In and RBI.",
    )
    assert 0.4 < changed.semantic_similarity < 0.99
    assert any(h.type == "delete" and "6" in h.text for h in changed.hunks)
    assert any(h.type == "insert" and "24" in h.text for h in changed.hunks)
    assert "6" in changed.removed_terms
    assert "24" in changed.added_terms

    line_diff = compute_text_diff("Line 1\nLine 2\n", "Line 1\nLine 3\n", mode="line")
    assert any(h.type == "delete" and "Line 2" in h.text for h in line_diff.hunks)
    assert any(h.type == "insert" and "Line 3" in h.text for h in line_diff.hunks)
