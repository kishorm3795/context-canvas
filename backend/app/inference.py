from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import re
import time
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

import httpx

from app.graph_compiler import estimate_token_count
from app.radix_cache import RadixKVCache, RadixMatchResult
from app.schemas import InferenceBackendInfo, InferenceMode, LLMMetrics

HALLUCINATION_PROB_THRESHOLD = 0.35
_HEDGE_TERMS = frozenset(
    {
        "allegedly",
        "approximately",
        "assume",
        "assumed",
        "estimates",
        "hypothetical",
        "likely",
        "maybe",
        "perhaps",
        "possibly",
        "probably",
        "rumored",
        "speculative",
        "typically",
        "unclear",
        "unconfirmed",
        "usually",
    }
)


def get_llama_cpp_status() -> InferenceBackendInfo:
    return InferenceBackendInfo(
        id="llama_cpp",
        name="llama-cpp-python (Local GGUF)",
        available=False,
        details="llama-cpp-python is not yet wired into the inference pipeline.",
    )


def _clamp_prob(value: float) -> float:
    return min(0.9999, max(0.001, value))


def _synthesize_token_logprob(
    token: str,
    grounded_words: frozenset[str],
    index: int,
    top_k: int = 3,
) -> Dict[str, Any]:
    """
    Produce calibrated deterministic logprobs/alternatives when Ollama does not
    return native `logprobs` (e.g., fallback mode or older Ollama versions).
    """
    words = _WORD_RE.findall(token.lower())
    clean_word = words[0] if words else ""
    digest = hashlib.sha256(f"{index}:{token}".encode("utf-8")).digest()
    jitter = (digest[0] / 255.0) * 0.14 - 0.07

    if not clean_word or clean_word in _STOPWORDS:
        prob = _clamp_prob(0.88 + jitter * 0.5)
    elif clean_word in _HEDGE_TERMS:
        prob = _clamp_prob(0.24 + jitter * 0.6)
    elif clean_word in grounded_words or any(
        _normalize_stem(clean_word) == _normalize_stem(gw) for gw in grounded_words
    ):
        prob = _clamp_prob(0.91 + jitter * 0.4)
    elif any(ch.isdigit() for ch in clean_word):
        # Ungrounded numeric claims carry higher hallucination risk
        prob = _clamp_prob(0.28 + jitter * 0.5)
    else:
        prob = _clamp_prob(0.62 + jitter)

    logprob = round(math.log(prob), 4)
    alternatives: List[Dict[str, Any]] = []
    if top_k > 0:
        alt_tokens = ["within", "mandatory", "guideline", "summary", "typically", "note"]
        remaining = max(0.001, 1.0 - prob)
        for rank in range(min(top_k, 3)):
            share = remaining * (0.55 if rank == 0 else (0.3 if rank == 1 else 0.15))
            alt_prob = _clamp_prob(share)
            candidate = alt_tokens[(digest[rank + 1] + rank) % len(alt_tokens)]
            alternatives.append(
                {
                    "token": candidate,
                    "logprob": round(math.log(alt_prob), 4),
                    "prob": round(alt_prob, 4),
                }
            )

    return {
        "logprob": logprob,
        "prob": round(prob, 4),
        "top_alternatives": alternatives,
        "is_hallucination_risk": prob < HALLUCINATION_PROB_THRESHOLD,
        "logprobs_source": "synthetic",
    }


def _extract_ollama_token_logprob(
    chunk_obj: Dict[str, Any],
    token_text: str,
    grounded_words: frozenset[str],
    index: int,
    top_k: int = 3,
) -> Dict[str, Any]:
    """Parse Ollama's `logprobs` payload when available, else synthesize gracefully."""
    raw_logprobs = chunk_obj.get("logprobs")
    entry: Optional[Dict[str, Any]] = None
    if isinstance(raw_logprobs, list) and raw_logprobs and isinstance(raw_logprobs[0], dict):
        entry = raw_logprobs[0]
    elif isinstance(raw_logprobs, dict):
        entry = raw_logprobs

    if entry is not None and isinstance(entry.get("logprob"), (int, float)):
        raw_lp = float(entry["logprob"])
        prob = _clamp_prob(math.exp(raw_lp))
        alts: List[Dict[str, Any]] = []
        raw_top = entry.get("top_logprobs")
        if isinstance(raw_top, list) and top_k > 0:
            for item in raw_top[:top_k]:
                if isinstance(item, dict) and isinstance(item.get("logprob"), (int, float)):
                    alp = float(item["logprob"])
                    aprob = _clamp_prob(math.exp(alp))
                    alts.append(
                        {
                            "token": str(item.get("token", "")),
                            "logprob": round(alp, 4),
                            "prob": round(aprob, 4),
                        }
                    )
        return {
            "logprob": round(raw_lp, 4),
            "prob": round(prob, 4),
            "top_alternatives": alts,
            "is_hallucination_risk": prob < HALLUCINATION_PROB_THRESHOLD,
            "logprobs_source": "native",
        }

    return _synthesize_token_logprob(token_text, grounded_words, index=index, top_k=top_k)


def _parse_openai_choice_logprob(
    choice_obj: Dict[str, Any],
    top_k: int = 3,
) -> Optional[Dict[str, Any]]:
    """Extract OpenAI/Groq-format `choices[0].logprobs.content[0]` when present."""
    lp_container = choice_obj.get("logprobs")
    if not isinstance(lp_container, dict):
        return None
    content_items = lp_container.get("content")
    if not isinstance(content_items, list) or not content_items or not isinstance(content_items[0], dict):
        return None
    entry = content_items[0]
    if not isinstance(entry.get("logprob"), (int, float)):
        return None
    raw_lp = float(entry["logprob"])
    prob = _clamp_prob(math.exp(raw_lp))
    alts: List[Dict[str, Any]] = []
    raw_top = entry.get("top_logprobs")
    if isinstance(raw_top, list) and top_k > 0:
        for item in raw_top[:top_k]:
            if isinstance(item, dict) and isinstance(item.get("logprob"), (int, float)):
                alp = float(item["logprob"])
                alts.append(
                    {
                        "token": str(item.get("token", "")),
                        "logprob": round(alp, 4),
                        "prob": round(_clamp_prob(math.exp(alp)), 4),
                    }
                )
    return {
        "logprob": round(raw_lp, 4),
        "prob": round(prob, 4),
        "top_alternatives": alts,
        "is_hallucination_risk": prob < HALLUCINATION_PROB_THRESHOLD,
        "logprobs_source": "native",
    }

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


GROQ_CLOUD_MODELS = frozenset(
    {
        "llama-3.3-70b-versatile",
        "llama-3.1-8b-instant",
        "mixtral-8x7b-32768",
        "gemma2-9b-it",
    }
)
_GEMINI_MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


def _is_valid_gemini_model(model_name: str) -> bool:
    return bool(model_name and model_name.lower().startswith("gemini") and _GEMINI_MODEL_RE.fullmatch(model_name))


def get_gemini_api_key() -> str:
    return os.getenv("GEMINI_API_KEY", "").strip()


def get_groq_api_key() -> str:
    return os.getenv("GROQ_API_KEY", "").strip()


def get_default_gemini_model() -> str:
    return os.getenv("GEMINI_DEFAULT_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"


def get_default_groq_model() -> str:
    return os.getenv("GROQ_DEFAULT_MODEL", "llama-3.3-70b-versatile").strip() or "llama-3.3-70b-versatile"


def get_cloud_backends_status() -> List[InferenceBackendInfo]:
    gemini_ready = bool(get_gemini_api_key())
    groq_ready = bool(get_groq_api_key())
    return [
        InferenceBackendInfo(
            id="gemini",
            name="Google Gemini API (Cloud)",
            available=gemini_ready,
            supports_logprobs=False,
            supports_attention_weights=False,
            supports_kv_cache_fork=False,
            details=(
                f"Ready with default model {get_default_gemini_model()}"
                if gemini_ready
                else "Set GEMINI_API_KEY to enable live hosted Gemini responses."
            ),
        ),
        InferenceBackendInfo(
            id="groq",
            name="Groq Cloud API (OpenAI-Compatible)",
            available=groq_ready,
            supports_logprobs=True,
            supports_attention_weights=False,
            supports_kv_cache_fork=False,
            details=(
                f"Ready with default model {get_default_groq_model()} (requests native logprobs; falls back to synthetic if unsupported)."
                if groq_ready
                else "Set GROQ_API_KEY to enable live hosted Groq responses."
            ),
        ),
    ]


def _resolve_cloud_provider(
    model: str,
    explicit_only: bool = False,
) -> Optional[Tuple[InferenceMode, str]]:
    """
    Resolve whether to route to Google Gemini or Groq Cloud API.
    - When `explicit_only=True`, only routes if the requested model explicitly targets Gemini or Groq.
    - When `explicit_only=False`, routes to any configured cloud provider as a live fallback when Ollama is offline.
    """
    normalized = (model or "").strip()
    lower = normalized.lower()
    gemini_key = get_gemini_api_key()
    groq_key = get_groq_api_key()

    if lower.startswith("gemini"):
        if gemini_key and _is_valid_gemini_model(normalized):
            return ("gemini", normalized)
        return None

    if lower.startswith("groq:") or lower in GROQ_CLOUD_MODELS:
        if groq_key:
            clean = normalized.split(":", 1)[1] if lower.startswith("groq:") else normalized
            return ("groq", clean)
        return None

    if explicit_only:
        return None

    if gemini_key:
        default_gemini = get_default_gemini_model()
        if _is_valid_gemini_model(default_gemini):
            return ("gemini", default_gemini)
    if groq_key:
        return ("groq", get_default_groq_model())
    return None


async def _generate_cloud_completion(
    provider: InferenceMode,
    cloud_model: str,
    prompt: str,
    temperature: float,
    top_p: float,
    num_predict: Optional[int] = None,
    cloud_client: Optional[httpx.AsyncClient] = None,
) -> Tuple[Optional[str], Optional[str]]:
    """Non-streaming completion via Gemini or Groq REST API. Returns (text, error_reason)."""
    timeout = httpx.Timeout(connect=5.0, read=get_ollama_read_timeout(), write=10.0, pool=5.0)
    owns_client = cloud_client is None
    client = cloud_client or httpx.AsyncClient(timeout=timeout)
    try:
        if True:
            if provider == "gemini":
                if not _is_valid_gemini_model(cloud_model):
                    return None, f"Invalid Gemini model identifier: '{cloud_model[:64]}'"
                api_key = get_gemini_api_key()
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{cloud_model}:generateContent"
                gen_config: Dict[str, Any] = {"temperature": temperature, "topP": top_p}
                if num_predict is not None:
                    gen_config["maxOutputTokens"] = num_predict
                payload = {
                    "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                    "generationConfig": gen_config,
                }
                resp = await client.post(url, headers={"x-goog-api-key": api_key}, json=payload)
                if resp.status_code != 200:
                    return None, f"Gemini HTTP {resp.status_code}: {resp.text.strip()[:160]}"
                data = resp.json()
                candidates = data.get("candidates") or []
                parts = (candidates[0].get("content", {}).get("parts") or []) if candidates else []
                text = "".join(str(p.get("text", "")) for p in parts if isinstance(p, dict)).strip()
                return (text, None) if text else (None, "Gemini returned an empty response")

            if provider == "groq":
                api_key = get_groq_api_key()
                url = "https://api.groq.com/openai/v1/chat/completions"
                payload_groq: Dict[str, Any] = {
                    "model": cloud_model,
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": temperature,
                    "top_p": top_p,
                    "stream": False,
                }
                if num_predict is not None:
                    payload_groq["max_tokens"] = num_predict
                resp = await client.post(
                    url,
                    headers={"Authorization": f"Bearer {api_key}"},
                    json=payload_groq,
                )
                if resp.status_code != 200:
                    return None, f"Groq HTTP {resp.status_code}: {resp.text.strip()[:160]}"
                data = resp.json()
                choices = data.get("choices") or []
                text = str(choices[0].get("message", {}).get("content", "")).strip() if choices else ""
                return (text, None) if text else (None, "Groq returned an empty response")
    except httpx.TimeoutException:
        return None, f"{provider.title()} API request timeout"
    except httpx.HTTPError as exc:
        return None, f"{provider.title()} API transport error: {exc}"
    except Exception as exc:
        return None, f"{provider.title()} API error: {exc}"
    finally:
        if owns_client:
            await client.aclose()
    return None, f"Unsupported cloud provider: {provider}"


async def _stream_cloud_tokens(
    provider: InferenceMode,
    cloud_model: str,
    prompt: str,
    temperature: float,
    top_p: float,
    cloud_client: Optional[httpx.AsyncClient] = None,
    logprobs: bool = False,
    top_logprobs: int = 3,
    logprob_sink: Optional[List[Optional[Dict[str, Any]]]] = None,
) -> AsyncIterator[Tuple[str, Optional[str]]]:
    """
    Yields `(token_text, error_reason)` tuples from Gemini or Groq SSE stream.
    If an error occurs, yields `("", error_reason)` and exits cleanly.
    """
    timeout = httpx.Timeout(connect=5.0, read=get_ollama_read_timeout(), write=10.0, pool=5.0)
    owns_client = cloud_client is None
    client = cloud_client or httpx.AsyncClient(timeout=timeout)
    try:
        if True:
            if provider == "gemini":
                if not _is_valid_gemini_model(cloud_model):
                    yield "", f"Invalid Gemini model identifier: '{cloud_model[:64]}'"
                    return
                api_key = get_gemini_api_key()
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{cloud_model}:streamGenerateContent?alt=sse"
                payload = {
                    "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                    "generationConfig": {"temperature": temperature, "topP": top_p},
                }
                async with client.stream(
                    "POST", url, headers={"x-goog-api-key": api_key}, json=payload
                ) as resp:
                    if resp.status_code != 200:
                        raw = (await resp.aread()).decode("utf-8", errors="replace").strip()[:160]
                        yield "", f"Gemini HTTP {resp.status_code}: {raw}"
                        return
                    async for line in resp.aiter_lines():
                        stripped = line.strip()
                        if not stripped.startswith("data:"):
                            continue
                        raw_json = stripped[5:].strip()
                        if not raw_json or raw_json == "[DONE]":
                            continue
                        try:
                            obj = json.loads(raw_json)
                        except json.JSONDecodeError:
                            continue
                        candidates = obj.get("candidates") or []
                        parts = (candidates[0].get("content", {}).get("parts") or []) if candidates else []
                        for part in parts:
                            if isinstance(part, dict) and part.get("text"):
                                yield str(part["text"]), None
                return

            if provider == "groq":
                api_key = get_groq_api_key()
                url = "https://api.groq.com/openai/v1/chat/completions"
                payload_groq: Dict[str, Any] = {
                    "model": cloud_model,
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": temperature,
                    "top_p": top_p,
                    "stream": True,
                }
                if logprobs:
                    payload_groq["logprobs"] = True
                    if top_logprobs > 0:
                        payload_groq["top_logprobs"] = min(top_logprobs, 5)
                attempt_payloads = [payload_groq]
                if logprobs:
                    fallback_payload = {
                        k: v for k, v in payload_groq.items() if k not in ("logprobs", "top_logprobs")
                    }
                    attempt_payloads.append(fallback_payload)

                for attempt_idx, attempt in enumerate(attempt_payloads):
                    async with client.stream(
                        "POST",
                        url,
                        headers={"Authorization": f"Bearer {api_key}"},
                        json=attempt,
                    ) as resp:
                        if resp.status_code == 400 and attempt_idx == 0 and len(attempt_payloads) > 1:
                            # Model may not support native logprobs; retry cleanly without them.
                            await resp.aread()
                            continue
                        if resp.status_code != 200:
                            raw = (await resp.aread()).decode("utf-8", errors="replace").strip()[:160]
                            yield "", f"Groq HTTP {resp.status_code}: {raw}"
                            return
                        async for line in resp.aiter_lines():
                            stripped = line.strip()
                            if not stripped.startswith("data:"):
                                continue
                            raw_json = stripped[5:].strip()
                            if not raw_json or raw_json == "[DONE]":
                                continue
                            try:
                                obj = json.loads(raw_json)
                            except json.JSONDecodeError:
                                continue
                            choices = obj.get("choices") or []
                            first_choice = choices[0] if choices and isinstance(choices[0], dict) else {}
                            delta = first_choice.get("delta", {}) if isinstance(first_choice.get("delta"), dict) else {}
                            content = delta.get("content")
                            if content:
                                if logprob_sink is not None:
                                    logprob_sink.append(
                                        _parse_openai_choice_logprob(first_choice, top_k=top_logprobs)
                                    )
                                yield str(content), None
                        return
                return
    except httpx.TimeoutException:
        yield "", f"{provider.title()} API stream timeout"
    except httpx.HTTPError as exc:
        yield "", f"{provider.title()} API transport error: {exc}"
    except Exception as exc:
        yield "", f"{provider.title()} API error: {exc}"
    finally:
        if owns_client:
            await client.aclose()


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
    cloud_client: Optional[httpx.AsyncClient] = None,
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

    # 1. If the user explicitly selected a Gemini or Groq model and its API key is set, call it directly.
    explicit_cloud = _resolve_cloud_provider(model, explicit_only=True)
    if explicit_cloud is not None:
        cloud_provider, cloud_model = explicit_cloud
        cloud_text, cloud_err = await _generate_cloud_completion(
            provider=cloud_provider,
            cloud_model=cloud_model,
            prompt=prompt,
            temperature=temperature,
            top_p=top_p,
            num_predict=num_predict,
            cloud_client=cloud_client,
        )
        if cloud_text:
            toks = _tokenize_for_streaming(cloud_text)
            metrics = _compute_metrics(
                start_ts=start_ts,
                first_token_ts=time.perf_counter(),
                emitted_tokens=toks,
                output=cloud_text,
                inference_mode=cloud_provider,
                fallback_reason=None,
            )
            return cloud_text, cloud_provider, None, metrics
        fallback_reason: Optional[str] = cloud_err
    else:
        fallback_reason = None

    options: Dict[str, Any] = {"temperature": temperature, "top_p": top_p}
    if num_predict is not None:
        options["num_predict"] = num_predict

    payload = {
        "model": model,
        "prompt": prompt,
        "stream": False,
        "options": options,
    }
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

    # 2. If Ollama was unreachable/failed and a hosted cloud key is configured, try Gemini/Groq before heuristic fallback.
    if explicit_cloud is None:
        fallback_cloud = _resolve_cloud_provider(model, explicit_only=False)
        if fallback_cloud is not None:
            cloud_provider, cloud_model = fallback_cloud
            cloud_text, cloud_err = await _generate_cloud_completion(
                provider=cloud_provider,
                cloud_model=cloud_model,
                prompt=prompt,
                temperature=temperature,
                top_p=top_p,
                num_predict=num_predict,
                cloud_client=cloud_client,
            )
            if cloud_text:
                toks = _tokenize_for_streaming(cloud_text)
                metrics = _compute_metrics(
                    start_ts=start_ts,
                    first_token_ts=time.perf_counter(),
                    emitted_tokens=toks,
                    output=cloud_text,
                    inference_mode=cloud_provider,
                    fallback_reason=None,
                )
                return cloud_text, cloud_provider, None, metrics
            if cloud_err:
                fallback_reason = cloud_err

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
    radix_cache: Optional[RadixKVCache] = None,
    logprobs: bool = True,
    top_logprobs: int = 3,
    branch_id: str = "main",
    parent_kv_cache_id: Optional[str] = None,
    cloud_client: Optional[httpx.AsyncClient] = None,
) -> AsyncIterator[str]:
    """
    Async SSE event generator yielding `start`, `token`, and `done` events.
    Enforces:
    - HTTP 200 streaming even when Ollama fails (automatic fallback)
    - Strict token-concatenation invariant: done.output == "".join(token_events)
    - Token-level logprobs, top alternatives, hallucination risk flags, and Radix KV-cache IDs
    """
    grounded_words = frozenset(_WORD_RE.findall((assembled_prompt or "").lower()))
    radix_match: Optional[RadixMatchResult] = None
    if radix_cache is not None and assembled_prompt and assembled_prompt.strip():
        radix_match = radix_cache.insert_or_match(
            text=assembled_prompt,
            branch_id=branch_id,
            model=model,
            label=f"{target_id} ({branch_id})",
            parent_kv_cache_id=parent_kv_cache_id,
        )
    kv_cache_id = radix_match.kv_cache_id if radix_match else None
    cached_prefix_tokens = radix_match.prefix_tokens_reused if radix_match else 0
    cache_hit = radix_match.cache_hit if radix_match else False

    start_ts = time.perf_counter()
    first_token_ts: Optional[float] = None
    emitted_tokens: List[str] = []
    emitted_logprobs: List[Dict[str, Any]] = []
    hallucination_count = 0
    token_index = 0
    delay_ms = get_mock_token_delay_ms()

    def _base_kv_meta() -> Dict[str, Any]:
        return {
            "kv_cache_id": kv_cache_id,
            "cached_prefix_tokens": cached_prefix_tokens,
            "cache_hit": cache_hit,
        }

    def _build_token_event(
        chunk: str,
        elapsed_ms: float,
        mode: InferenceMode,
        lp_info: Dict[str, Any],
    ) -> Dict[str, Any]:
        nonlocal hallucination_count
        if lp_info["is_hallucination_risk"]:
            hallucination_count += 1
        emitted_logprobs.append({"token": chunk, "index": token_index, **lp_info})
        return {
            "token": chunk,
            "index": token_index,
            "elapsed_ms": elapsed_ms,
            "inference_mode": mode,
            "kv_cache_id": kv_cache_id,
            **(lp_info if logprobs else {}),
        }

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
                **_base_kv_meta(),
            },
        )
        for chunk in _tokenize_for_streaming(fallback_text):
            if first_token_ts is None:
                first_token_ts = time.perf_counter()
            elapsed_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
            emitted_tokens.append(chunk)
            lp_info = _synthesize_token_logprob(chunk, grounded_words, token_index, top_k=top_logprobs)
            yield format_sse_event("token", _build_token_event(chunk, elapsed_ms, "fallback", lp_info))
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
                "hallucination_count": hallucination_count,
                "token_logprobs": emitted_logprobs if logprobs else [],
                **_base_kv_meta(),
            },
        )
        return

    cloud_logprob_sink: List[Optional[Dict[str, Any]]] = []

    async def _run_cloud_stream(
        provider: InferenceMode,
        cloud_model: str,
    ) -> AsyncIterator[Tuple[Optional[str], Optional[str]]]:
        cloud_logprob_sink.clear()
        kwargs: Dict[str, Any] = {
            "provider": provider,
            "cloud_model": cloud_model,
            "prompt": assembled_prompt,
            "temperature": temperature,
            "top_p": top_p,
            "cloud_client": cloud_client,
        }
        if provider == "groq" and logprobs:
            kwargs["logprobs"] = True
            kwargs["top_logprobs"] = top_logprobs
            kwargs["logprob_sink"] = cloud_logprob_sink
        async for tok, err in _stream_cloud_tokens(**kwargs):
            yield tok, err

    start_emitted = False
    stream_completed_cleanly = False
    fallback_reason: Optional[str] = None

    # 1. Explicit cloud model (e.g. gemini-2.5-flash, llama-3.3-70b-versatile) with configured API key
    explicit_cloud = _resolve_cloud_provider(model, explicit_only=True)
    if explicit_cloud is not None:
        cloud_provider, cloud_model = explicit_cloud
        cloud_err: Optional[str] = None
        async for tok, err in _run_cloud_stream(cloud_provider, cloud_model):
            if err:
                cloud_err = err
                break
            if tok:
                if not start_emitted:
                    start_emitted = True
                    yield format_sse_event(
                        "start",
                        {
                            "target_id": target_id,
                            "model": cloud_model,
                            "inference_mode": cloud_provider,
                            "fallback_reason": None,
                            "total_context_tokens": total_context_tokens,
                            "assembled_prompt": assembled_prompt,
                            **_base_kv_meta(),
                        },
                    )
                if first_token_ts is None:
                    first_token_ts = time.perf_counter()
                elapsed_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
                emitted_tokens.append(tok)
                native_lp = cloud_logprob_sink.pop(0) if cloud_logprob_sink else None
                lp_info = native_lp or _synthesize_token_logprob(
                    tok, grounded_words, token_index, top_k=top_logprobs
                )
                yield format_sse_event("token", _build_token_event(tok, elapsed_ms, cloud_provider, lp_info))
                token_index += 1
        if emitted_tokens and cloud_err is None:
            full_output = "".join(emitted_tokens)
            metrics = _compute_metrics(
                start_ts=start_ts,
                first_token_ts=first_token_ts,
                emitted_tokens=emitted_tokens,
                output=full_output,
                inference_mode=cloud_provider,
                fallback_reason=None,
            )
            yield format_sse_event(
                "done",
                {
                    "target_id": target_id,
                    "model": cloud_model,
                    "inference_mode": cloud_provider,
                    "fallback_reason": None,
                    "output": full_output,
                    "total_context_tokens": total_context_tokens,
                    "metrics": metrics.model_dump(),
                    "hallucination_count": hallucination_count,
                    "token_logprobs": emitted_logprobs if logprobs else [],
                    **_base_kv_meta(),
                },
            )
            return
        fallback_reason = cloud_err or f"{cloud_provider.title()} returned an empty response"
        if start_emitted:
            fallback_reason = f"{cloud_provider.title()} stream interrupted mid-response: {cloud_err or 'stream closed early'}"
            heuristic_full = generate_heuristic_response(
                assembled_prompt=assembled_prompt,
                model=model,
                temperature=temperature,
            )
            continuation_text = _build_midstream_recovery_text(
                emitted_so_far="".join(emitted_tokens),
                full_heuristic=heuristic_full,
            )
            for chunk in _tokenize_for_streaming(continuation_text):
                if first_token_ts is None:
                    first_token_ts = time.perf_counter()
                elapsed_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
                emitted_tokens.append(chunk)
                lp_info = _synthesize_token_logprob(chunk, grounded_words, token_index, top_k=top_logprobs)
                yield format_sse_event("token", _build_token_event(chunk, elapsed_ms, "fallback", lp_info))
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
                fallback_reason=fallback_reason,
            )
            yield format_sse_event(
                "done",
                {
                    "target_id": target_id,
                    "model": cloud_model,
                    "inference_mode": "fallback",
                    "fallback_reason": fallback_reason,
                    "output": full_output,
                    "total_context_tokens": total_context_tokens,
                    "metrics": metrics.model_dump(),
                    "hallucination_count": hallucination_count,
                    "token_logprobs": emitted_logprobs if logprobs else [],
                    **_base_kv_meta(),
                },
            )
            return

    payload: Dict[str, Any] = {
        "model": model,
        "prompt": assembled_prompt,
        "stream": True,
        "options": {"temperature": temperature, "top_p": top_p},
    }
    if logprobs:
        payload["logprobs"] = True
        payload["top_logprobs"] = top_logprobs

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
                                    **_base_kv_meta(),
                                },
                            )
                        if first_token_ts is None:
                            first_token_ts = time.perf_counter()
                        elapsed_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
                        emitted_tokens.append(token_text)
                        lp_info = _extract_ollama_token_logprob(
                            chunk_obj,
                            token_text,
                            grounded_words,
                            index=token_index,
                            top_k=top_logprobs,
                        )
                        yield format_sse_event("token", _build_token_event(token_text, elapsed_ms, "ollama", lp_info))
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
                "hallucination_count": hallucination_count,
                "token_logprobs": emitted_logprobs if logprobs else [],
                **_base_kv_meta(),
            },
        )
        return

    # 2. If Ollama was unreachable and no tokens were emitted yet, try any configured cloud LLM before heuristic fallback
    if not start_emitted and explicit_cloud is None:
        fallback_cloud = _resolve_cloud_provider(model, explicit_only=False)
        if fallback_cloud is not None:
            cloud_provider, cloud_model = fallback_cloud
            cloud_err = None
            async for tok, err in _run_cloud_stream(cloud_provider, cloud_model):
                if err:
                    cloud_err = err
                    break
                if tok:
                    if not start_emitted:
                        start_emitted = True
                        yield format_sse_event(
                            "start",
                            {
                                "target_id": target_id,
                                "model": cloud_model,
                                "inference_mode": cloud_provider,
                                "fallback_reason": None,
                                "total_context_tokens": total_context_tokens,
                                "assembled_prompt": assembled_prompt,
                                **_base_kv_meta(),
                            },
                        )
                    if first_token_ts is None:
                        first_token_ts = time.perf_counter()
                    elapsed_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
                    emitted_tokens.append(tok)
                    native_lp = cloud_logprob_sink.pop(0) if cloud_logprob_sink else None
                    lp_info = native_lp or _synthesize_token_logprob(
                        tok, grounded_words, token_index, top_k=top_logprobs
                    )
                    yield format_sse_event("token", _build_token_event(tok, elapsed_ms, cloud_provider, lp_info))
                    token_index += 1
            if emitted_tokens and cloud_err is None:
                full_output = "".join(emitted_tokens)
                metrics = _compute_metrics(
                    start_ts=start_ts,
                    first_token_ts=first_token_ts,
                    emitted_tokens=emitted_tokens,
                    output=full_output,
                    inference_mode=cloud_provider,
                    fallback_reason=None,
                )
                yield format_sse_event(
                    "done",
                    {
                        "target_id": target_id,
                        "model": cloud_model,
                        "inference_mode": cloud_provider,
                        "fallback_reason": None,
                        "output": full_output,
                        "total_context_tokens": total_context_tokens,
                        "metrics": metrics.model_dump(),
                        "hallucination_count": hallucination_count,
                        "token_logprobs": emitted_logprobs if logprobs else [],
                        **_base_kv_meta(),
                    },
                )
                return
            if cloud_err:
                fallback_reason = (
                    f"{cloud_provider.title()} stream interrupted mid-response: {cloud_err}"
                    if start_emitted
                    else cloud_err
                )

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
                **_base_kv_meta(),
            },
        )
        continuation_text = heuristic_full
    else:
        reason = fallback_reason or "Stream interrupted mid-response"
        continuation_text = _build_midstream_recovery_text(
            emitted_so_far="".join(emitted_tokens),
            full_heuristic=heuristic_full,
        )

    for chunk in _tokenize_for_streaming(continuation_text):
        if first_token_ts is None:
            first_token_ts = time.perf_counter()
        elapsed_ms = round((time.perf_counter() - start_ts) * 1000.0, 2)
        emitted_tokens.append(chunk)
        lp_info = _synthesize_token_logprob(chunk, grounded_words, token_index, top_k=top_logprobs)
        yield format_sse_event("token", _build_token_event(chunk, elapsed_ms, "fallback", lp_info))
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
            "hallucination_count": hallucination_count,
            "token_logprobs": emitted_logprobs if logprobs else [],
            **_base_kv_meta(),
        },
    )
