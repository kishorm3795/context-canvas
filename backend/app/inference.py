from __future__ import annotations

import asyncio
import json
import os
import re
import time
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

import httpx

from app.graph_compiler import estimate_token_count
from app.schemas import InferenceMode, LLMMetrics

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
OLLAMA_CONNECT_TIMEOUT_SECONDS = float(os.getenv("OLLAMA_CONNECT_TIMEOUT_SECONDS", "1.5"))
OLLAMA_READ_TIMEOUT_SECONDS = float(os.getenv("OLLAMA_READ_TIMEOUT_SECONDS", "30.0"))
LOOM_MOCK_TOKEN_DELAY_MS = int(os.getenv("LOOM_MOCK_TOKEN_DELAY_MS", "15"))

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

_WORD_RE = re.compile(r"[a-z0-9]+")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+|\n+")
_CHUNK_TOKEN_RE = re.compile(r"\S+\s*")

_SYSTEM_HEADER_RE = re.compile(r"^\[SYSTEM DIRECTIVE:\s*(.+?)\]\s*$")
_CONTEXT_HEADER_RE = re.compile(r"^\[CONTEXT CHUNK:\s*(.+?)\]\s*$")
_MEMORY_HEADER_RE = re.compile(r"^\[MEMORY STATE:\s*(.+?)\]\s*$")


def get_ollama_base_url() -> str:
    return os.getenv("OLLAMA_BASE_URL", OLLAMA_BASE_URL)


def get_ollama_connect_timeout() -> float:
    return float(os.getenv("OLLAMA_CONNECT_TIMEOUT_SECONDS", str(OLLAMA_CONNECT_TIMEOUT_SECONDS)))


def get_ollama_read_timeout() -> float:
    return float(os.getenv("OLLAMA_READ_TIMEOUT_SECONDS", str(OLLAMA_READ_TIMEOUT_SECONDS)))


def get_mock_token_delay_ms() -> int:
    return max(0, int(os.getenv("LOOM_MOCK_TOKEN_DELAY_MS", str(LOOM_MOCK_TOKEN_DELAY_MS))))


def format_sse_event(event: str, data: Dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _normalize_stem(word: str) -> str:
    for suffix in ("ing", "ied", "ies", "ed", "es", "s"):
        if len(word) > len(suffix) + 3 and word.endswith(suffix):
            return word[: -len(suffix)]
    return word


def _extract_keywords(text: str) -> List[str]:
    seen = set()
    keywords: List[str] = []
    for w in _WORD_RE.findall(text.lower()):
        if w in _STOPWORDS or len(w) <= 1:
            continue
        if w not in seen:
            seen.add(w)
            keywords.append(w)
    return keywords


def _term_matches(query_term: str, target_words: List[str], target_text_lower: str) -> bool:
    if query_term in target_words:
        return True
    q_stem = _normalize_stem(query_term)
    for tw in target_words:
        if _normalize_stem(tw) == q_stem:
            return True
    if len(query_term) >= 6:
        for i in range(3, len(query_term) - 2):
            left, right = query_term[:i], query_term[i:]
            if left in target_text_lower and right in target_text_lower:
                return True
    return False


def _parse_compiled_prompt(
    assembled_prompt: str,
) -> Tuple[List[Tuple[str, str]], List[Tuple[str, str]], List[Tuple[str, str]], str]:
    """
    Parse DAGCompiler sections into:
    - system_directives: [(title, content), ...]
    - context_chunks: [(title, content), ...]
    - memory_states: [(title, content), ...]
    - user_query: str
    """
    system_directives: List[Tuple[str, str]] = []
    context_chunks: List[Tuple[str, str]] = []
    memory_states: List[Tuple[str, str]] = []
    query_lines: List[str] = []

    current_kind: Optional[str] = None
    current_title: str = ""
    current_lines: List[str] = []

    def flush_current() -> None:
        nonlocal current_kind, current_title, current_lines
        body = "\n".join(current_lines).strip()
        if current_kind == "system" and (current_title or body):
            system_directives.append((current_title, body))
        elif current_kind == "context" and (current_title or body):
            context_chunks.append((current_title, body))
        elif current_kind == "memory" and (current_title or body):
            memory_states.append((current_title, body))
        elif current_kind == "query" and body:
            query_lines.append(body)
        current_kind = None
        current_title = ""
        current_lines = []

    for raw_line in assembled_prompt.splitlines():
        stripped = raw_line.strip()
        if stripped in (
            "--- REFERENCE CONTEXT ---",
            "-------------------------",
            "--- MEMORY STATE ---",
            "--------------------",
        ):
            flush_current()
            continue

        sys_match = _SYSTEM_HEADER_RE.match(stripped)
        if sys_match:
            flush_current()
            current_kind = "system"
            current_title = sys_match.group(1).strip()
            continue

        ctx_match = _CONTEXT_HEADER_RE.match(stripped)
        if ctx_match:
            flush_current()
            current_kind = "context"
            current_title = ctx_match.group(1).strip()
            continue

        mem_match = _MEMORY_HEADER_RE.match(stripped)
        if mem_match:
            flush_current()
            current_kind = "memory"
            current_title = mem_match.group(1).strip()
            continue

        if stripped == "USER QUERY:":
            flush_current()
            current_kind = "query"
            current_title = "User Query"
            continue

        if current_kind is None:
            current_kind = "query"
        current_lines.append(raw_line)

    flush_current()
    user_query = "\n".join(query_lines).strip()
    return system_directives, context_chunks, memory_states, user_query


def generate_heuristic_response(
    assembled_prompt: str,
    model: str = "llama3.2:1b",
    temperature: float = 0.2,
) -> str:
    """
    Deterministic, context-grounded mock/heuristic response generator.
    Sensitive to muting/ablating individual system, context, memory, or prompt
    sections so leave-one-out ablation produces genuine divergence.
    """
    if not assembled_prompt or not assembled_prompt.strip():
        return (
            "No active upstream context or prompt instructions are available to "
            "generate a response."
        )

    system_directives, context_chunks, memory_states, user_query = _parse_compiled_prompt(
        assembled_prompt
    )
    query_keywords = _extract_keywords(user_query)

    # Candidate evidence sentences from context chunks and memory states
    candidates: List[Tuple[int, int, str, str, str]] = []
    # (score_rank, order_idx, kind, title, sentence)
    order_idx = 0
    matched_query_terms = set()

    for kind, items in (("context", context_chunks), ("memory", memory_states)):
        for title, body in items:
            sentences = [s.strip() for s in _SENTENCE_SPLIT_RE.split(body) if s.strip()]
            if not sentences and body.strip():
                sentences = [body.strip()]
            for sent in sentences:
                sent_words = _WORD_RE.findall(sent.lower())
                sent_lower = sent.lower()
                title_lower = title.lower()
                title_words = _WORD_RE.findall(title_lower)
                combined_words = sent_words + title_words
                combined_lower = f"{title_lower} {sent_lower}"

                overlap = 0
                for qk in query_keywords:
                    if _term_matches(qk, combined_words, combined_lower):
                        overlap += 1
                        matched_query_terms.add(qk)

                has_numbers = 1 if any(ch.isdigit() for ch in sent) else 0
                kind_bonus = 1 if kind == "context" else 0
                salience = overlap * 10 + has_numbers * 2 + kind_bonus
                candidates.append((-salience, order_idx, kind, title, sent))
                order_idx += 1

    candidates.sort(key=lambda item: (item[0], item[1]))

    parts: List[str] = []

    # Reflect active system directive framing so ablating system prompt causes a delta
    if system_directives:
        sys_titles = ", ".join(title for title, _ in system_directives if title)
        sys_body = " ".join(body for _, body in system_directives if body).lower()
        if "cite" in sys_body or "citation" in sys_body or "legal" in sys_body:
            parts.append(f"Compliance Summary ({sys_titles or 'System Directive'}):")
        else:
            parts.append(f"Directive ({sys_titles or 'System'}):")

    if not user_query:
        # Prompt query was ablated/missing: summarize active facts neutrally without answering a question
        if candidates:
            fact_lines = [f"[{title}] {sent}" for _, _, _, title, sent in candidates[:3]]
            parts.append(
                "No user query was provided. Active context summary: " + " ".join(fact_lines)
            )
        else:
            parts.append(
                "No user query or reference context was provided; unable to formulate an answer."
            )
        return " ".join(parts).strip()

    if not context_chunks and not memory_states:
        missing_terms = ", ".join(query_keywords[:5]) if query_keywords else "the user query"
        parts.append(
            f"Limited context available: no reference context chunks or memory facts are active "
            f"for {missing_terms}. Cannot verify specific rules or figures without supporting sources."
        )
        return " ".join(parts).strip()

    # Select top grounded context/memory sentences
    selected_context: List[Tuple[str, str]] = []
    selected_memory: List[Tuple[str, str]] = []
    matched_candidates = [c for c in candidates if c[0] < 0]
    chosen = matched_candidates[:3] if matched_candidates else candidates[:2]

    for _, _, kind, title, sent in chosen:
        if kind == "context":
            selected_context.append((title, sent))
        else:
            selected_memory.append((title, sent))

    # Ensure active memory facts are still represented if distinct from selected context
    if memory_states and not selected_memory:
        for title, body in memory_states[:1]:
            first_sent = next(
                (s.strip() for s in _SENTENCE_SPLIT_RE.split(body) if s.strip()),
                body.strip(),
            )
            if first_sent:
                selected_memory.append((title, first_sent))

    if selected_context:
        for idx, (title, sent) in enumerate(selected_context):
            if idx == 0:
                parts.append(f"Based on {title}, {sent[0].lower() + sent[1:] if len(sent) > 1 and sent[0].isupper() and not sent[:3].isupper() else sent}")
            else:
                parts.append(f"Additionally ({title}): {sent}")

    if selected_memory:
        mem_text = " ".join(f"[{title}] {sent}" for title, sent in selected_memory)
        parts.append(f"Active state notes: {mem_text}")

    unmatched_terms = [qk for qk in query_keywords if qk not in matched_query_terms]
    if not matched_candidates:
        missing = ", ".join(query_keywords[:5]) if query_keywords else "query terms"
        parts.append(
            f"Note: Active sources did not directly match key query terms ({missing}); "
            f"context may be incomplete."
        )
    elif len(unmatched_terms) > max(2, len(query_keywords) // 2):
        missing = ", ".join(unmatched_terms[:4])
        parts.append(f"Note: Partial context coverage (unmatched terms: {missing}).")

    if temperature >= 0.8 and len(parts) > 1:
        parts.append(f"[Mode note: exploratory sampling temperature={temperature:.1f} on {model}]")

    return " ".join(parts).strip()


def _tokenize_for_streaming(text: str) -> List[str]:
    if not text:
        return []
    tokens = _CHUNK_TOKEN_RE.findall(text)
    if not tokens:
        return [text]
    return tokens


def _compute_metrics(
    start_ts: float,
    first_token_ts: Optional[float],
    emitted_tokens: List[str],
    output: str,
    inference_mode: InferenceMode,
    fallback_reason: Optional[str],
) -> LLMMetrics:
    end_ts = time.perf_counter()
    total_ms = round(max((end_ts - start_ts) * 1000.0, 0.01), 2)
    if first_token_ts is not None:
        ttft_ms = round(max((first_token_ts - start_ts) * 1000.0, 0.01), 2)
    else:
        ttft_ms = 0.0
    completion_tokens = len(emitted_tokens) if emitted_tokens else estimate_token_count(output)
    tokens_per_sec = round(completion_tokens / max(total_ms / 1000.0, 0.001), 2)
    return LLMMetrics(
        ttft_ms=ttft_ms,
        tokens_per_sec=tokens_per_sec,
        total_time_ms=total_ms,
        completion_tokens=completion_tokens,
        inference_mode=inference_mode,
        fallback_reason=fallback_reason,
    )


async def generate_completion(
    prompt: str,
    ollama_client: httpx.AsyncClient,
    model: str = "llama3.2:1b",
    temperature: float = 0.2,
    top_p: float = 0.9,
    num_predict: Optional[int] = None,
) -> Tuple[str, InferenceMode, Optional[str], LLMMetrics]:
    """
    Non-streaming completion helper used by /api/attribution.
    Uses live Ollama when reachable and seamlessly falls back to heuristic output.
    """
    start_ts = time.perf_counter()
    if not prompt or not prompt.strip():
        reason = "Compiled prompt is empty"
        metrics = LLMMetrics(
            ttft_ms=0.0,
            tokens_per_sec=0.0,
            total_time_ms=0.0,
            completion_tokens=0,
            inference_mode="fallback",
            fallback_reason=reason,
        )
        return "", "fallback", reason, metrics

    options: Dict[str, Any] = {"temperature": temperature, "top_p": top_p}
    if num_predict is not None:
        options["num_predict"] = num_predict

    payload = {
        "model": model,
        "prompt": prompt,
        "stream": False,
        "options": options,
    }

    fallback_reason: Optional[str] = None
    try:
        response = await ollama_client.post("/api/generate", json=payload)
        if response.status_code != 200:
            detail = response.text.strip()[:180]
            fallback_reason = (
                f"Ollama HTTP {response.status_code}: {detail}"
                if detail
                else f"Ollama HTTP {response.status_code}"
            )
        else:
            raw_text = response.text
            try:
                data = response.json()
                if isinstance(data, dict) and data.get("error"):
                    fallback_reason = f"Ollama error: {data['error']}"
                elif isinstance(data, dict) and "response" in data:
                    text = str(data.get("response", ""))
                    if text.strip():
                        toks = _tokenize_for_streaming(text)
                        metrics = _compute_metrics(
                            start_ts=start_ts,
                            first_token_ts=time.perf_counter(),
                            emitted_tokens=toks,
                            output=text,
                            inference_mode="ollama",
                            fallback_reason=None,
                        )
                        return text, "ollama", None, metrics
                    fallback_reason = "Ollama returned an empty response"
                else:
                    fallback_reason = "Ollama returned unexpected JSON structure"
            except json.JSONDecodeError:
                # Handle mocks that return NDJSON lines even when stream=False
                ndjson_chunks: List[str] = []
                parsed_any = False
                for line in raw_text.splitlines():
                    stripped = line.strip()
                    if not stripped:
                        continue
                    try:
                        obj = json.loads(stripped)
                    except json.JSONDecodeError:
                        fallback_reason = "Ollama returned invalid JSON"
                        parsed_any = False
                        break
                    parsed_any = True
                    if isinstance(obj, dict) and obj.get("error"):
                        fallback_reason = f"Ollama error: {obj['error']}"
                        parsed_any = False
                        break
                    if isinstance(obj, dict) and "response" in obj:
                        ndjson_chunks.append(str(obj.get("response", "")))
                if parsed_any:
                    combined = "".join(ndjson_chunks)
                    if combined.strip():
                        toks = _tokenize_for_streaming(combined)
                        metrics = _compute_metrics(
                            start_ts=start_ts,
                            first_token_ts=time.perf_counter(),
                            emitted_tokens=toks,
                            output=combined,
                            inference_mode="ollama",
                            fallback_reason=None,
                        )
                        return combined, "ollama", None, metrics
                    fallback_reason = "Ollama returned an empty response"
                elif fallback_reason is None:
                    fallback_reason = "Ollama returned invalid JSON"
    except httpx.ConnectError:
        fallback_reason = f"Ollama unreachable at {get_ollama_base_url()}"
    except httpx.TimeoutException:
        fallback_reason = "Ollama request timeout"
    except httpx.HTTPError as exc:
        fallback_reason = f"Ollama transport error: {exc}"
    except Exception as exc:
        fallback_reason = f"Ollama error: {exc}"

    heuristic_text = generate_heuristic_response(
        assembled_prompt=prompt,
        model=model,
        temperature=temperature,
    )
    toks = _tokenize_for_streaming(heuristic_text)
    metrics = _compute_metrics(
        start_ts=start_ts,
        first_token_ts=time.perf_counter(),
        emitted_tokens=toks,
        output=heuristic_text,
        inference_mode="fallback",
        fallback_reason=fallback_reason,
    )
    return heuristic_text, "fallback", fallback_reason, metrics


def _build_midstream_recovery_text(emitted_so_far: str, full_heuristic: str) -> str:
    """Build clean continuation text after a partial Ollama stream fails mid-response."""
    if not full_heuristic.strip():
        return " [fallback stream completed]"

    emitted_lower = emitted_so_far.lower().strip()
    remaining_sentences: List[str] = []
    for sent in _SENTENCE_SPLIT_RE.split(full_heuristic):
        s = sent.strip()
        if not s:
            continue
        if s.lower() not in emitted_lower:
            remaining_sentences.append(s)

    continuation = " ".join(remaining_sentences).strip() if remaining_sentences else full_heuristic.strip()
    prefix = "" if (not emitted_so_far or emitted_so_far[-1].isspace()) else " "
    return f"{prefix}[Fallback continuation] {continuation}"


async def stream_inference_events(
    ollama_client: httpx.AsyncClient,
    assembled_prompt: str,
    target_id: str,
    model: str = "llama3.2:1b",
    temperature: float = 0.2,
    top_p: float = 0.9,
    total_context_tokens: int = 0,
    empty_prompt_fallback_reason: Optional[str] = None,
) -> AsyncIterator[str]:
    """
    Async SSE event generator yielding `start`, `token`, and `done` events.
    Enforces:
    - HTTP 200 streaming even when Ollama fails (automatic fallback)
    - Strict token-concatenation invariant: done.output == "".join(token_events)
    """
    start_ts = time.perf_counter()
    first_token_ts: Optional[float] = None
    emitted_tokens: List[str] = []
    token_index = 0
    delay_ms = get_mock_token_delay_ms()

    if not assembled_prompt or not assembled_prompt.strip():
        reason = empty_prompt_fallback_reason or "Compiled prompt is empty (no active upstream inputs)"
        fallback_text = generate_heuristic_response(
            assembled_prompt="",
            model=model,
            temperature=temperature,
        )
        yield format_sse_event(
            "start",
            {
                "target_id": target_id,
                "model": model,
                "inference_mode": "fallback",
                "fallback_reason": reason,
                "total_context_tokens": total_context_tokens,
                "assembled_prompt": assembled_prompt,
            },
        )
        for chunk in _tokenize_for_streaming(fallback_text):
            if first_token_ts is None:
                first_token_ts = time.perf_counter()
            elapsed_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
            emitted_tokens.append(chunk)
            yield format_sse_event(
                "token",
                {
                    "token": chunk,
                    "index": token_index,
                    "elapsed_ms": elapsed_ms,
                    "inference_mode": "fallback",
                },
            )
            token_index += 1
            if delay_ms > 0:
                await asyncio.sleep(delay_ms / 1000.0)

        full_output = "".join(emitted_tokens)
        metrics = _compute_metrics(
            start_ts=start_ts,
            first_token_ts=first_token_ts,
            emitted_tokens=emitted_tokens,
            output=full_output,
            inference_mode="fallback",
            fallback_reason=reason,
        )
        yield format_sse_event(
            "done",
            {
                "target_id": target_id,
                "model": model,
                "inference_mode": "fallback",
                "fallback_reason": reason,
                "output": full_output,
                "total_context_tokens": total_context_tokens,
                "metrics": metrics.model_dump(),
            },
        )
        return

    payload = {
        "model": model,
        "prompt": assembled_prompt,
        "stream": True,
        "options": {"temperature": temperature, "top_p": top_p},
    }

    start_emitted = False
    stream_completed_cleanly = False
    fallback_reason: Optional[str] = None

    try:
        async with ollama_client.stream("POST", "/api/generate", json=payload) as response:
            if response.status_code != 200:
                raw_err = (await response.aread()).decode("utf-8", errors="replace").strip()[:180]
                fallback_reason = (
                    f"Ollama HTTP {response.status_code}: {raw_err}"
                    if raw_err
                    else f"Ollama HTTP {response.status_code}"
                )
            else:
                async for line in response.aiter_lines():
                    stripped = line.strip()
                    if not stripped:
                        continue
                    try:
                        chunk_obj = json.loads(stripped)
                    except json.JSONDecodeError:
                        fallback_reason = (
                            "Ollama stream interrupted mid-response"
                            if emitted_tokens
                            else "Ollama returned invalid JSON"
                        )
                        break

                    if not isinstance(chunk_obj, dict):
                        fallback_reason = (
                            "Ollama stream interrupted mid-response"
                            if emitted_tokens
                            else "Ollama returned invalid JSON payload"
                        )
                        break

                    if chunk_obj.get("error"):
                        fallback_reason = (
                            "Ollama stream interrupted mid-response"
                            if emitted_tokens
                            else f"Ollama error: {chunk_obj['error']}"
                        )
                        break

                    token_text = str(chunk_obj.get("response", ""))
                    is_done = bool(chunk_obj.get("done", False))

                    if token_text:
                        if not start_emitted:
                            start_emitted = True
                            yield format_sse_event(
                                "start",
                                {
                                    "target_id": target_id,
                                    "model": model,
                                    "inference_mode": "ollama",
                                    "fallback_reason": None,
                                    "total_context_tokens": total_context_tokens,
                                    "assembled_prompt": assembled_prompt,
                                },
                            )
                        if first_token_ts is None:
                            first_token_ts = time.perf_counter()
                        elapsed_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
                        emitted_tokens.append(token_text)
                        yield format_sse_event(
                            "token",
                            {
                                "token": token_text,
                                "index": token_index,
                                "elapsed_ms": elapsed_ms,
                                "inference_mode": "ollama",
                            },
                        )
                        token_index += 1

                    if is_done:
                        if emitted_tokens:
                            stream_completed_cleanly = True
                        else:
                            fallback_reason = "Ollama returned an empty response"
                        break

                if not stream_completed_cleanly and fallback_reason is None:
                    if emitted_tokens:
                        fallback_reason = "Ollama stream interrupted mid-response"
                    else:
                        fallback_reason = "Ollama stream closed without tokens"

    except httpx.ConnectError:
        fallback_reason = (
            "Ollama stream interrupted mid-response"
            if emitted_tokens
            else f"Ollama unreachable at {get_ollama_base_url()}"
        )
    except httpx.TimeoutException:
        fallback_reason = (
            "Ollama stream interrupted mid-response"
            if emitted_tokens
            else "Ollama stream timeout"
        )
    except httpx.HTTPError as exc:
        fallback_reason = (
            "Ollama stream interrupted mid-response"
            if emitted_tokens
            else f"Ollama transport error: {exc}"
        )
    except Exception as exc:
        fallback_reason = (
            "Ollama stream interrupted mid-response"
            if emitted_tokens
            else f"Ollama error: {exc}"
        )

    if stream_completed_cleanly:
        full_output = "".join(emitted_tokens)
        metrics = _compute_metrics(
            start_ts=start_ts,
            first_token_ts=first_token_ts,
            emitted_tokens=emitted_tokens,
            output=full_output,
            inference_mode="ollama",
            fallback_reason=None,
        )
        yield format_sse_event(
            "done",
            {
                "target_id": target_id,
                "model": model,
                "inference_mode": "ollama",
                "fallback_reason": None,
                "output": full_output,
                "total_context_tokens": total_context_tokens,
                "metrics": metrics.model_dump(),
            },
        )
        return

    # Full fallback or mid-stream continuation
    reason = fallback_reason or "Ollama fallback activated"
    heuristic_full = generate_heuristic_response(
        assembled_prompt=assembled_prompt,
        model=model,
        temperature=temperature,
    )

    if not start_emitted:
        yield format_sse_event(
            "start",
            {
                "target_id": target_id,
                "model": model,
                "inference_mode": "fallback",
                "fallback_reason": reason,
                "total_context_tokens": total_context_tokens,
                "assembled_prompt": assembled_prompt,
            },
        )
        continuation_text = heuristic_full
    else:
        reason = "Ollama stream interrupted mid-response"
        continuation_text = _build_midstream_recovery_text(
            emitted_so_far="".join(emitted_tokens),
            full_heuristic=heuristic_full,
        )

    for chunk in _tokenize_for_streaming(continuation_text):
        if first_token_ts is None:
            first_token_ts = time.perf_counter()
        elapsed_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
        emitted_tokens.append(chunk)
        yield format_sse_event(
            "token",
            {
                "token": chunk,
                "index": token_index,
                "elapsed_ms": elapsed_ms,
                "inference_mode": "fallback",
            },
        )
        token_index += 1
        if delay_ms > 0:
            await asyncio.sleep(delay_ms / 1000.0)

    full_output = "".join(emitted_tokens)
    metrics = _compute_metrics(
        start_ts=start_ts,
        first_token_ts=first_token_ts,
        emitted_tokens=emitted_tokens,
        output=full_output,
        inference_mode="fallback",
        fallback_reason=reason,
    )
    yield format_sse_event(
        "done",
        {
            "target_id": target_id,
            "model": model,
            "inference_mode": "fallback",
            "fallback_reason": reason,
            "output": full_output,
            "total_context_tokens": total_context_tokens,
            "metrics": metrics.model_dump(),
        },
    )
