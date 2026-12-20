from __future__ import annotations

import math
import re
from collections import Counter
from difflib import SequenceMatcher
from typing import Dict, List, Set, Tuple

from app.graph_compiler import DAGCompiler, estimate_token_count
from app.schemas import (
    CanvasEdge,
    CanvasNode,
    DiffHunk,
    DiffResponse,
    NodeDiffItem,
    SnapshotDiffResponse,
)

_DIFF_TOKEN_RE = re.compile(r"\w+|[^\w\s]|\s+")
_LINE_TOKEN_RE = re.compile(r"[^\n]*\n|[^\n]+")
_WORD_NORM_RE = re.compile(r"[a-z0-9]+")


def _tokenize_for_diff(text: str, mode: str) -> List[str]:
    if not text:
        return []
    pattern = _LINE_TOKEN_RE if mode == "line" else _DIFF_TOKEN_RE
    return pattern.findall(text)


def compute_text_diff(branch_a_text: str, branch_b_text: str, mode: str = "word") -> DiffResponse:
    """
    Compute structured inline diff hunks between Branch A and Branch B text payloads.
    """
    tokens_a = _tokenize_for_diff(branch_a_text, mode)
    tokens_b = _tokenize_for_diff(branch_b_text, mode)

    matcher = SequenceMatcher(None, tokens_a, tokens_b, autojunk=False)
    hunks: List[DiffHunk] = []

    def append_hunk(hunk_type: str, text: str) -> None:
        if not text:
            return
        if hunks and hunks[-1].type == hunk_type:
            hunks[-1] = DiffHunk(type=hunk_type, text=hunks[-1].text + text)
        else:
            hunks.append(DiffHunk(type=hunk_type, text=text))

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            append_hunk("equal", "".join(tokens_a[i1:i2]))
        elif tag == "delete":
            append_hunk("delete", "".join(tokens_a[i1:i2]))
        elif tag == "insert":
            append_hunk("insert", "".join(tokens_b[j1:j2]))
        elif tag == "replace":
            append_hunk("delete", "".join(tokens_a[i1:i2]))
            append_hunk("insert", "".join(tokens_b[j1:j2]))

    tok_a = estimate_token_count(branch_a_text)
    tok_b = estimate_token_count(branch_b_text)
    seq_sim = round(matcher.ratio(), 4) if (tokens_a or tokens_b) else 1.0

    return DiffResponse(
        semantic_similarity=seq_sim,
        sequence_similarity=seq_sim,
        cosine_similarity=seq_sim,
        bigram_similarity=seq_sim,
        branch_a_tokens=tok_a,
        branch_b_tokens=tok_b,
        token_delta=tok_b - tok_a,
        added_terms=[],
        removed_terms=[],
        hunks=hunks,
    )
