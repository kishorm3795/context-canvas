from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from typing import Dict, List, Optional, Set, Tuple

import httpx

from app.diff_engine import compute_text_diff
from app.graph_compiler import DAGCompiler, estimate_token_count
from app.inference import generate_completion
from app.schemas import (
    AttributionResponse,
    CanvasEdge,
    CanvasNode,
    InferenceMode,
    LLMMetrics,
    NodeAttributionDetail,
    TokenAttentionItem,
    TokenHighlight,
)

INPUT_NODE_TYPES = frozenset({"system", "context_chunk", "memory_state", "prompt_query"})

_SPAN_TOKEN_RE = re.compile(r"\w+|[^\w\s]+|\s+")
_WORD_TOKEN_RE = re.compile(r"\w+")
_ALNUM_TERM_RE = re.compile(r"[a-z0-9]+")

_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "for",
        "from",
        "has",
        "have",
        "how",
        "in",
        "is",
        "it",
        "its",
        "must",
        "of",
        "on",
        "or",
        "shall",
        "should",
        "that",
        "the",
        "their",
        "there",
        "these",
        "this",
        "to",
        "under",
        "was",
        "were",
        "what",
        "when",
        "where",
        "which",
        "who",
        "will",
        "with",
        "you",
        "your",
    }
)


def _clamp01(value: float) -> float:
    return max(0.0, min(1.0, value))


def _node_title(node: CanvasNode) -> str:
    return str(node.data.get("title") or node.data.get("label") or node.type)


def _node_token_count(node: CanvasNode) -> int:
    raw = node.data.get("token_count")
    if isinstance(raw, (int, float)) and raw > 0:
        return int(raw)
    return estimate_token_count(str(node.data.get("content", "")))


def _non_stopword_terms(text: str) -> Set[str]:
    terms = _ALNUM_TERM_RE.findall(text.lower())
    non_stop = {t for t in terms if t not in _STOPWORDS and len(t) > 1}
    if non_stop:
        return non_stop
    return {t for t in terms if len(t) > 0}


def _word_counter(text: str) -> Counter[str]:
    return Counter(_WORD_TOKEN_RE.findall(text.lower()))


def _compute_token_attention(
    content: str,
    node_attribution_score: float,
    baseline_word_counts: Counter[str],
    ablated_word_counts: Counter[str],
    query_terms: Set[str],
) -> Tuple[List[TokenAttentionItem], List[TokenHighlight]]:
    if not content:
        return [], []

    items: List[TokenAttentionItem] = []
    for match in _SPAN_TOKEN_RE.finditer(content):
        tok = match.group(0)
        start = match.start()
        end = match.end()

        # Pure whitespace or pure punctuation receives 0.0
        if tok.isspace() or not _WORD_TOKEN_RE.search(tok):
            items.append(TokenAttentionItem(token=tok, score=0.0, start=start, end=end))
            continue

        w = tok.lower()
        base_cnt = baseline_word_counts.get(w, 0)
        abl_cnt = ablated_word_counts.get(w, 0)

        causal_score = 0.0
        if base_cnt > 0 and abl_cnt < base_cnt:
            causal_score = 0.45
        elif base_cnt > 0:
            causal_score = 0.20

        query_resonance = 0.25 if (w in query_terms or any(sub in query_terms for sub in _ALNUM_TERM_RE.findall(w))) else 0.0

        if w in _STOPWORDS:
            lexical_salience = 0.05
        else:
            lexical_salience = 0.20

        raw_salience = _clamp01(causal_score + query_resonance + lexical_salience)
        modulated_score = round(
            _clamp01(raw_salience * (0.35 + 0.65 * node_attribution_score)),
            4,
        )
        items.append(
            TokenAttentionItem(
                token=tok,
                score=modulated_score,
                start=start,
                end=end,
            )
        )

    # Select top 4 distinct non-whitespace tokens with score >= 0.25
    ranked_candidates = sorted(
        (
            item
            for item in items
            if not item.token.isspace() and _WORD_TOKEN_RE.search(item.token) and item.score >= 0.25
        ),
        key=lambda it: (-it.score, it.start),
    )
    highlights: List[TokenHighlight] = []
    seen_tokens: Set[str] = set()
    for item in ranked_candidates:
        key = item.token.lower()
        if key in seen_tokens:
            continue
        seen_tokens.add(key)
        highlights.append(TokenHighlight(token=item.token, score=item.score))
        if len(highlights) >= 4:
            break

    return items, highlights


@dataclass
class _AblationTrial:
    node: CanvasNode
    ablated_output: str
    ablation_similarity: float
    raw_delta: float
    raw_score: float


async def compute_leave_one_out_attribution(
    nodes: List[CanvasNode],
    edges: List[CanvasEdge],
    target_id: str,
    ollama_client: httpx.AsyncClient,
    max_context_limit: int = 8192,
    baseline_output_override: Optional[str] = None,
    model: str = "llama3.2:1b",
    temperature: float = 0.2,
    top_p: float = 0.9,
) -> AttributionResponse:
    """
    Compute leave-one-out ablation across all active (non-muted) upstream input
    ancestors feeding `target_id` (an llm_runner node), returning normalized node
    and edge attribution scores and span-exact token attention heatmaps.
    """
    compiler = DAGCompiler(
        nodes=nodes,
        edges=edges,
        max_context_limit=max_context_limit,
        target_id=target_id,
    )
    ancestors = compiler._get_ancestor_ids(target_id)
    sorted_ids = compiler.topological_sort()

    active_inputs: List[CanvasNode] = []
    muted_inputs: List[CanvasNode] = []
    muted_ids: Set[str] = set()

    for nid in sorted_ids:
        if nid not in ancestors:
            continue
        node = compiler.node_map[nid]
        if node.type not in INPUT_NODE_TYPES:
            continue
        if bool(node.data.get("muted", False)):
            muted_inputs.append(node)
            muted_ids.add(node.id)
        else:
            active_inputs.append(node)

    node_attributions: Dict[str, NodeAttributionDetail] = {}
    edge_attributions: Dict[str, float] = {}

    # Edge case: zero active upstream input nodes
    if not active_inputs:
        baseline_text = baseline_output_override or ""
        reason = "No active upstream inputs to ablate"
        for m in muted_inputs:
            node_attributions[m.id] = NodeAttributionDetail(
                node_id=m.id,
                node_type=m.type,
                title=_node_title(m),
                muted=True,
                attribution_score=0.0,
                raw_delta=0.0,
                ablation_similarity=1.0,
                token_count=_node_token_count(m),
                token_attention=[],
                token_highlights=[],
            )
        for edge in edges:
            if edge.source in ancestors and edge.target in ancestors:
                edge_attributions[edge.id] = 0.0

        return AttributionResponse(
            target_id=target_id,
            model=model,
            inference_mode="fallback",
            fallback_reason=reason,
            baseline_output=baseline_text,
            node_attributions=node_attributions,
            edge_attributions=edge_attributions,
            metrics=LLMMetrics(
                ttft_ms=0.0,
                tokens_per_sec=0.0,
                total_time_ms=0.0,
                completion_tokens=estimate_token_count(baseline_text),
                inference_mode="fallback",
                fallback_reason=reason,
            ),
        )

    baseline_compiled = compiler.compile()
    baseline_prompt = baseline_compiled.assembled_prompt

    completion_outcomes: List[Tuple[InferenceMode, Optional[str]]] = []
    baseline_metrics: Optional[LLMMetrics] = None

    if baseline_output_override and baseline_output_override.strip():
        baseline_output = baseline_output_override
    else:
        baseline_output, b_mode, b_reason, baseline_metrics = await generate_completion(
            prompt=baseline_prompt,
            ollama_client=ollama_client,
            model=model,
            temperature=temperature,
            top_p=top_p,
        )
        completion_outcomes.append((b_mode, b_reason))

    baseline_terms = _non_stopword_terms(baseline_output)
    baseline_word_counts = _word_counter(baseline_output)

    # Query terms from all active prompt_query nodes for token resonance scoring
    query_terms: Set[str] = set()
    for u in active_inputs:
        if u.type == "prompt_query":
            query_terms.update(_non_stopword_terms(str(u.data.get("content", ""))))

    trials: List[_AblationTrial] = []
    for u in active_inputs:
        ablated_nodes = [
            CanvasNode(
                id=n.id,
                type=n.type,
                position=n.position,
                data={**n.data, "muted": True},
            )
            if n.id == u.id
            else n
            for n in nodes
        ]
        ablated_compiled = DAGCompiler(
            nodes=ablated_nodes,
            edges=edges,
            max_context_limit=max_context_limit,
            target_id=target_id,
        ).compile()
        ablated_prompt = ablated_compiled.assembled_prompt

        if ablated_prompt.strip():
            ablated_output, a_mode, a_reason, _ = await generate_completion(
                prompt=ablated_prompt,
                ollama_client=ollama_client,
                model=model,
                temperature=temperature,
                top_p=top_p,
                num_predict=128,
            )
            completion_outcomes.append((a_mode, a_reason))
        else:
            ablated_output = ""

        diff = compute_text_diff(baseline_output, ablated_output, mode="word")
        ablation_similarity = _clamp01(diff.semantic_similarity)
        raw_delta = _clamp01(1.0 - ablation_similarity)

        u_content = str(u.data.get("content", ""))
        u_terms = _non_stopword_terms(u_content)
        if u_terms:
            raw_overlap = len(u_terms & baseline_terms) / len(u_terms)
        else:
            raw_overlap = 0.0

        raw_weight = u.data.get("weight", 1.0)
        try:
            weight = _clamp01(float(raw_weight))
        except (TypeError, ValueError):
            weight = 1.0
        grounding_overlap = _clamp01(raw_overlap * weight)

        raw_score = 0.75 * raw_delta + 0.25 * grounding_overlap
        trials.append(
            _AblationTrial(
                node=u,
                ablated_output=ablated_output,
                ablation_similarity=ablation_similarity,
                raw_delta=raw_delta,
                raw_score=raw_score,
            )
        )

    if completion_outcomes and all(m == "ollama" for m, _ in completion_outcomes):
        inference_mode: InferenceMode = "ollama"
        fallback_reason: Optional[str] = None
    else:
        inference_mode = "fallback"
        fallback_reason = next(
            (r for m, r in completion_outcomes if m != "ollama" and r),
            None,
        )

    max_raw = max((t.raw_score for t in trials), default=0.0)

    for trial in trials:
        u = trial.node
        norm_score = round(_clamp01(trial.raw_score / max_raw), 4) if max_raw > 0 else 0.0
        ablated_word_counts = _word_counter(trial.ablated_output)
        token_attention, token_highlights = _compute_token_attention(
            content=str(u.data.get("content", "")),
            node_attribution_score=norm_score,
            baseline_word_counts=baseline_word_counts,
            ablated_word_counts=ablated_word_counts,
            query_terms=query_terms,
        )
        node_attributions[u.id] = NodeAttributionDetail(
            node_id=u.id,
            node_type=u.type,
            title=_node_title(u),
            muted=False,
            attribution_score=norm_score,
            raw_delta=round(trial.raw_delta, 4),
            ablation_similarity=round(trial.ablation_similarity, 4),
            token_count=_node_token_count(u),
            token_attention=token_attention,
            token_highlights=token_highlights,
        )

    for m in muted_inputs:
        node_attributions[m.id] = NodeAttributionDetail(
            node_id=m.id,
            node_type=m.type,
            title=_node_title(m),
            muted=True,
            attribution_score=0.0,
            raw_delta=0.0,
            ablation_similarity=1.0,
            token_count=_node_token_count(m),
            token_attention=[],
            token_highlights=[],
        )

    for edge in edges:
        if edge.source in ancestors and edge.target in ancestors:
            if edge.source in muted_ids:
                edge_attributions[edge.id] = 0.0
            elif edge.source in node_attributions:
                edge_attributions[edge.id] = node_attributions[edge.source].attribution_score

    if baseline_metrics is None:
        metrics = LLMMetrics(
            completion_tokens=estimate_token_count(baseline_output),
            inference_mode=inference_mode,
            fallback_reason=fallback_reason,
        )
    else:
        metrics = LLMMetrics(
            ttft_ms=baseline_metrics.ttft_ms,
            tokens_per_sec=baseline_metrics.tokens_per_sec,
            total_time_ms=baseline_metrics.total_time_ms,
            completion_tokens=baseline_metrics.completion_tokens,
            inference_mode=inference_mode,
            fallback_reason=fallback_reason,
        )

    return AttributionResponse(
        target_id=target_id,
        model=model,
        inference_mode=inference_mode,
        fallback_reason=fallback_reason,
        baseline_output=baseline_output,
        node_attributions=node_attributions,
        edge_attributions=edge_attributions,
        metrics=metrics,
    )
