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


def _cosine_similarity(counter_a: Counter[str], counter_b: Counter[str]) -> float:
    if not counter_a or not counter_b:
        return 0.0
    shared = set(counter_a.keys()) & set(counter_b.keys())
    dot = sum(counter_a[k] * counter_b[k] for k in shared)
    norm_a = math.sqrt(sum(v * v for v in counter_a.values()))
    norm_b = math.sqrt(sum(v * v for v in counter_b.values()))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def _bigram_jaccard(words_a: List[str], words_b: List[str]) -> float:
    if len(words_a) < 2 or len(words_b) < 2:
        set_a, set_b = set(words_a), set(words_b)
    else:
        set_a = set(zip(words_a, words_a[1:]))
        set_b = set(zip(words_b, words_b[1:]))

    if not set_a and not set_b:
        return 1.0
    union = set_a | set_b
    if not union:
        return 0.0
    return len(set_a & set_b) / len(union)


def _distinct_excess_terms(primary: List[str], baseline: List[str], limit: int = 12) -> List[str]:
    c_primary = Counter(primary)
    c_baseline = Counter(baseline)
    seen: Set[str] = set()
    excess: List[str] = []
    for word in primary:
        if word in seen:
            continue
        if c_primary[word] > c_baseline.get(word, 0):
            seen.add(word)
            excess.append(word)
            if len(excess) >= limit:
                break
    return excess


def compute_text_diff(branch_a_text: str, branch_b_text: str, mode: str = "word") -> DiffResponse:
    """
    Compute structured inline diff hunks and deterministic semantic/structural
    similarity metrics between Branch A and Branch B text payloads.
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

    words_a = _WORD_NORM_RE.findall(branch_a_text.lower())
    words_b = _WORD_NORM_RE.findall(branch_b_text.lower())

    if not branch_a_text.strip() and not branch_b_text.strip():
        seq_sim = 1.0
        cos_sim = 1.0
        bg_sim = 1.0
        sem_sim = 1.0
    elif not branch_a_text.strip() or not branch_b_text.strip():
        seq_sim = 0.0
        cos_sim = 0.0
        bg_sim = 0.0
        sem_sim = 0.0
    elif branch_a_text == branch_b_text:
        seq_sim = 1.0
        cos_sim = 1.0
        bg_sim = 1.0
        sem_sim = 1.0
    else:
        seq_source_a = words_a if words_a else list(branch_a_text)
        seq_source_b = words_b if words_b else list(branch_b_text)
        seq_sim = SequenceMatcher(None, seq_source_a, seq_source_b, autojunk=False).ratio()
        cos_sim = _cosine_similarity(Counter(words_a), Counter(words_b))
        bg_sim = _bigram_jaccard(words_a, words_b)
        sem_sim = min(1.0, max(0.0, 0.45 * cos_sim + 0.35 * seq_sim + 0.20 * bg_sim))

    tok_a = estimate_token_count(branch_a_text)
    tok_b = estimate_token_count(branch_b_text)

    return DiffResponse(
        semantic_similarity=round(sem_sim, 4),
        sequence_similarity=round(seq_sim, 4),
        cosine_similarity=round(cos_sim, 4),
        bigram_similarity=round(bg_sim, 4),
        branch_a_tokens=tok_a,
        branch_b_tokens=tok_b,
        token_delta=tok_b - tok_a,
        added_terms=_distinct_excess_terms(words_b, words_a),
        removed_terms=_distinct_excess_terms(words_a, words_b),
        hunks=hunks,
    )


def _node_tokens(node: CanvasNode) -> int:
    if node.type in ("llm_runner", "diff_fork") or bool(node.data.get("muted", False)):
        return 0
    raw = node.data.get("token_count")
    if isinstance(raw, (int, float)) and raw > 0:
        return int(raw)
    return estimate_token_count(str(node.data.get("content", "")))


def _node_title(node: CanvasNode) -> str:
    return str(node.data.get("title") or node.data.get("model") or node.type)


def compute_snapshot_diff(
    base_snapshot_id: str,
    target_snapshot_id: str,
    base_nodes: List[CanvasNode],
    base_edges: List[CanvasEdge],
    target_nodes: List[CanvasNode],
    target_edges: List[CanvasEdge],
    max_context_limit: int = 8192,
) -> SnapshotDiffResponse:
    """
    Compare two canvas graph states structurally and by compiled prompt delta.
    """
    base_compiled = DAGCompiler(base_nodes, base_edges, max_context_limit=max_context_limit).compile()
    target_compiled = DAGCompiler(target_nodes, target_edges, max_context_limit=max_context_limit).compile()

    base_map: Dict[str, CanvasNode] = {n.id: n for n in base_nodes}
    target_map: Dict[str, CanvasNode] = {n.id: n for n in target_nodes}

    added_nodes: List[NodeDiffItem] = []
    removed_nodes: List[NodeDiffItem] = []
    modified_nodes: List[NodeDiffItem] = []

    for nid, node in target_map.items():
        if nid not in base_map:
            added_nodes.append(
                NodeDiffItem(
                    node_id=nid,
                    title=_node_title(node),
                    type=node.type,
                    status="added",
                    details=f"Added {node.type} node",
                    token_delta=_node_tokens(node),
                )
            )

    for nid, node in base_map.items():
        if nid not in target_map:
            removed_nodes.append(
                NodeDiffItem(
                    node_id=nid,
                    title=_node_title(node),
                    type=node.type,
                    status="removed",
                    details=f"Removed {node.type} node",
                    token_delta=-_node_tokens(node),
                )
            )

    for nid in sorted(set(base_map.keys()) & set(target_map.keys())):
        b_node = base_map[nid]
        t_node = target_map[nid]
        changes: List[str] = []

        b_muted = bool(b_node.data.get("muted", False))
        t_muted = bool(t_node.data.get("muted", False))
        if b_muted != t_muted:
            changes.append("muted" if t_muted else "unmuted")

        for key in ("title", "content", "weight", "model", "temperature", "output", "branch_a_output", "branch_b_output"):
            if b_node.data.get(key) != t_node.data.get(key):
                changes.append(f"{key} changed")

        if changes:
            status = "muted_changed" if changes == ["muted"] or changes == ["unmuted"] else "modified"
            modified_nodes.append(
                NodeDiffItem(
                    node_id=nid,
                    title=_node_title(t_node),
                    type=t_node.type,
                    status=status,
                    details=", ".join(changes),
                    token_delta=_node_tokens(t_node) - _node_tokens(b_node),
                )
            )

    base_edge_sig: Set[Tuple[str, str, str]] = {
        (e.source, e.target, e.targetHandle or "") for e in base_edges
    }
    target_edge_sig: Set[Tuple[str, str, str]] = {
        (e.source, e.target, e.targetHandle or "") for e in target_edges
    }

    prompt_diff = compute_text_diff(
        base_compiled.assembled_prompt,
        target_compiled.assembled_prompt,
        mode="word",
    )

    return SnapshotDiffResponse(
        base_snapshot_id=base_snapshot_id,
        target_snapshot_id=target_snapshot_id,
        base_tokens=base_compiled.total_context_tokens,
        target_tokens=target_compiled.total_context_tokens,
        token_delta=target_compiled.total_context_tokens - base_compiled.total_context_tokens,
        added_nodes=added_nodes,
        removed_nodes=removed_nodes,
        modified_nodes=modified_nodes,
        edges_added=len(target_edge_sig - base_edge_sig),
        edges_removed=len(base_edge_sig - target_edge_sig),
        prompt_diff=prompt_diff,
    )
