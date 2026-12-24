from __future__ import annotations

from enum import Enum
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


InferenceMode = Literal["ollama", "gemini", "groq", "fallback"]


class NodeType(str, Enum):
    SYSTEM = "system"
    CONTEXT_CHUNK = "context_chunk"
    MEMORY_STATE = "memory_state"
    PROMPT_QUERY = "prompt_query"
    LLM_RUNNER = "llm_runner"
    DIFF_FORK = "diff_fork"


class Position(BaseModel):
    x: float
    y: float


class TokenHighlight(BaseModel):
    token: str
    score: float = Field(ge=0.0, le=1.0)


class TokenAttentionItem(BaseModel):
    token: str
    score: float = Field(ge=0.0, le=1.0)
    start: int = Field(ge=0)
    end: int = Field(ge=0)


class SystemNodeData(BaseModel):
    title: str = "System Persona"
    content: str
    token_count: int = 0
    pinned: bool = True
    attribution_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    token_highlights: List[TokenHighlight] = Field(default_factory=list)
    token_attention: List[TokenAttentionItem] = Field(default_factory=list)


class ContextChunkData(BaseModel):
    title: str
    content: str
    token_count: int = 0
    muted: bool = False
    weight: float = Field(default=1.0, ge=0.0, le=1.0)
    attribution_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    token_highlights: List[TokenHighlight] = Field(default_factory=list)
    token_attention: List[TokenAttentionItem] = Field(default_factory=list)


class MemoryStateData(BaseModel):
    title: str = "Memory Checkpoint"
    content: str
    token_count: int = 0
    muted: bool = False
    attribution_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    token_highlights: List[TokenHighlight] = Field(default_factory=list)
    token_attention: List[TokenAttentionItem] = Field(default_factory=list)


class PromptQueryData(BaseModel):
    title: str = "User Instruction"
    content: str
    token_count: int = 0
    attribution_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    token_highlights: List[TokenHighlight] = Field(default_factory=list)
    token_attention: List[TokenAttentionItem] = Field(default_factory=list)


class LLMMetrics(BaseModel):
    ttft_ms: Optional[float] = None
    tokens_per_sec: Optional[float] = None
    total_time_ms: Optional[float] = None
    completion_tokens: Optional[int] = None
    inference_mode: Optional[InferenceMode] = None
    fallback_reason: Optional[str] = None


class LLMRunnerData(BaseModel):
    model: str = "llama3.2:1b"
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    top_p: float = Field(default=0.9, ge=0.0, le=1.0)
    total_context_tokens: int = 0
    max_context_limit: int = 8192
    output: Optional[str] = None
    metrics: LLMMetrics = Field(default_factory=LLMMetrics)
    is_streaming: bool = False
    inference_mode: Optional[InferenceMode] = None
    fallback_reason: Optional[str] = None


class DiffHunk(BaseModel):
    type: str  # "equal" | "insert" | "delete"
    text: str


class DiffForkData(BaseModel):
    title: str = "Branch Diff"
    branch_a_output: str = ""
    branch_b_output: str = ""
    branch_a_label: str = "Branch A"
    branch_b_label: str = "Branch B"
    branch_a_tokens: int = 0
    branch_b_tokens: int = 0
    token_delta: Optional[int] = None
    semantic_similarity: Optional[float] = None
    compare_mode: str = "output"  # "output" | "prompt"
    diff_mode: str = "word"  # "word" | "line"
    hunks: List[DiffHunk] = Field(default_factory=list)


class CanvasNode(BaseModel):
    id: str
    type: str
    position: Position
    data: Dict[str, Any]


class CanvasEdge(BaseModel):
    id: str
    source: str
    target: str
    sourceHandle: Optional[str] = None
    targetHandle: Optional[str] = None
    type: Optional[str] = None
    weight: Optional[float] = Field(default=1.0, ge=0.0, le=1.0)
    attribution_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    animated: Optional[bool] = None
    data: Optional[Dict[str, Any]] = None


class GraphSnapshot(BaseModel):
    workspace_id: str
    snapshot_id: str
    timestamp: Optional[str] = None
    parent_id: Optional[str] = None
    branch_name: str = "main"
    label: str = ""
    commit_message: str = ""
    total_tokens: int = 0
    nodes: List[CanvasNode]
    edges: List[CanvasEdge]
    metadata: Dict[str, Any] = Field(default_factory=dict)


class CompileRequest(BaseModel):
    workspace_id: str = "ws_01"
    nodes: List[CanvasNode]
    edges: List[CanvasEdge]
    max_context_limit: int = 8192
    target_id: Optional[str] = None


class NodeCompilationDetail(BaseModel):
    id: str
    type: str
    title: str
    token_count: int
    muted: bool
    status: str  # "included", "muted", "target_runner", "diff_target"


class BranchCompilation(BaseModel):
    target_id: str
    target_title: str
    assembled_prompt: str
    total_context_tokens: int
    budget_usage_percent: float
    nodes_included: List[NodeCompilationDetail]
    nodes_muted: List[NodeCompilationDetail]


class CompileResponse(BaseModel):
    assembled_prompt: str
    total_context_tokens: int
    max_context_limit: int
    budget_usage_percent: float
    nodes_included: List[NodeCompilationDetail]
    nodes_muted: List[NodeCompilationDetail]
    execution_target_id: Optional[str] = None
    branch_compilations: Dict[str, BranchCompilation] = Field(default_factory=dict)


class DiffRequest(BaseModel):
    branch_a_text: str = ""
    branch_b_text: str = ""
    branch_a_label: str = "Branch A"
    branch_b_label: str = "Branch B"
    mode: str = "word"  # "word" | "line"


class DiffResponse(BaseModel):
    semantic_similarity: float = Field(ge=0.0, le=1.0)
    sequence_similarity: float = Field(ge=0.0, le=1.0)
    cosine_similarity: float = Field(ge=0.0, le=1.0)
    bigram_similarity: float = Field(ge=0.0, le=1.0)
    branch_a_tokens: int
    branch_b_tokens: int
    token_delta: int
    added_terms: List[str] = Field(default_factory=list)
    removed_terms: List[str] = Field(default_factory=list)
    hunks: List[DiffHunk] = Field(default_factory=list)


class SnapshotCreateRequest(BaseModel):
    workspace_id: str = "ws_01"
    snapshot_id: Optional[str] = None
    parent_id: Optional[str] = None
    branch_name: str = "main"
    label: str = ""
    commit_message: str = ""
    nodes: List[CanvasNode]
    edges: List[CanvasEdge]
    metadata: Dict[str, Any] = Field(default_factory=dict)


class SnapshotForkRequest(BaseModel):
    branch_name: str
    label: Optional[str] = None
    commit_message: Optional[str] = None


class SnapshotSummary(BaseModel):
    workspace_id: str
    snapshot_id: str
    parent_id: Optional[str] = None
    branch_name: str
    label: str
    commit_message: str
    timestamp: str
    total_tokens: int
    node_count: int
    edge_count: int


class SnapshotListResponse(BaseModel):
    workspace_id: str
    snapshots: List[SnapshotSummary]
    branches: List[str]


class NodeDiffItem(BaseModel):
    node_id: str
    title: str
    type: str
    status: str  # "added" | "removed" | "modified" | "muted_changed"
    details: str
    token_delta: int = 0


class SnapshotDiffRequest(BaseModel):
    base_snapshot_id: str
    target_snapshot_id: Optional[str] = None
    target_nodes: Optional[List[CanvasNode]] = None
    target_edges: Optional[List[CanvasEdge]] = None
    max_context_limit: int = 8192


class SnapshotDiffResponse(BaseModel):
    base_snapshot_id: str
    target_snapshot_id: str
    base_tokens: int
    target_tokens: int
    token_delta: int
    added_nodes: List[NodeDiffItem] = Field(default_factory=list)
    removed_nodes: List[NodeDiffItem] = Field(default_factory=list)
    modified_nodes: List[NodeDiffItem] = Field(default_factory=list)
    edges_added: int = 0
    edges_removed: int = 0
    prompt_diff: DiffResponse


class BranchSummary(BaseModel):
    branch_name: str
    head_snapshot_id: str
    root_snapshot_id: str
    snapshot_count: int = Field(ge=0)
    latest_timestamp: str
    head_tokens: int = 0
    is_active: bool = False


class TimelineEntry(BaseModel):
    index: int = Field(ge=0)
    snapshot_id: str
    parent_id: Optional[str] = None
    branch_name: str
    label: str = ""
    commit_message: str = ""
    timestamp: str
    total_tokens: int = 0
    token_delta_from_parent: int = 0
    node_count: int = 0
    edge_count: int = 0
    depth: int = Field(default=0, ge=0)
    lane: int = Field(default=0, ge=0)
    is_branch_head: bool = False
    is_fork_point: bool = False
    children_ids: List[str] = Field(default_factory=list)


class SnapshotTimelineResponse(BaseModel):
    workspace_id: str
    active_branch: str = "main"
    branches: List[BranchSummary] = Field(default_factory=list)
    timeline: List[TimelineEntry] = Field(default_factory=list)


class BranchCheckoutRequest(BaseModel):
    workspace_id: str = "ws_01"
    branch_name: str


class BranchRenameRequest(BaseModel):
    workspace_id: str = "ws_01"
    old_name: str
    new_name: str


class BranchDeleteResponse(BaseModel):
    deleted: bool
    workspace_id: str
    branch_name: str
    deleted_count: int = 0
    active_branch: str = "main"


class InferenceStreamRequest(BaseModel):
    workspace_id: str = "ws_01"
    target_id: Optional[str] = None
    nodes: List[CanvasNode] = Field(default_factory=list)
    edges: List[CanvasEdge] = Field(default_factory=list)
    max_context_limit: int = 8192
    prompt: Optional[str] = None
    model: Optional[str] = None
    temperature: Optional[float] = Field(default=None, ge=0.0, le=2.0)
    top_p: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    logprobs: bool = True
    top_logprobs: int = Field(default=3, ge=0, le=10)
    branch_id: str = "main"
    parent_kv_cache_id: Optional[str] = None


class AttributionRequest(BaseModel):
    workspace_id: str = "ws_01"
    target_id: Optional[str] = None
    nodes: List[CanvasNode]
    edges: List[CanvasEdge]
    max_context_limit: int = 8192
    baseline_output: Optional[str] = None
    model: Optional[str] = None
    temperature: Optional[float] = Field(default=None, ge=0.0, le=2.0)
    top_p: Optional[float] = Field(default=None, ge=0.0, le=1.0)


class NodeAttributionDetail(BaseModel):
    node_id: str
    node_type: str
    title: str
    muted: bool
    attribution_score: float = Field(ge=0.0, le=1.0)
    raw_delta: float = Field(ge=0.0, le=1.0)
    ablation_similarity: float = Field(ge=0.0, le=1.0)
    token_count: int = 0
    token_attention: List[TokenAttentionItem] = Field(default_factory=list)
    token_highlights: List[TokenHighlight] = Field(default_factory=list)


class AttributionResponse(BaseModel):
    target_id: str
    model: str
    inference_mode: InferenceMode
    fallback_reason: Optional[str] = None
    baseline_output: str
    node_attributions: Dict[str, NodeAttributionDetail] = Field(default_factory=dict)
    edge_attributions: Dict[str, float] = Field(default_factory=dict)
    metrics: LLMMetrics = Field(default_factory=LLMMetrics)


# --- Phase 5: Automated Eval & Regression Suite Models ---

AssertionType = Literal[
    "contains",
    "not_contains",
    "regex",
    "max_tokens",
    "min_tokens",
    "similarity_to_reference",
    "json_valid",
]
EvalTargetKind = Literal["live_canvas", "snapshot", "branch_head"]
RegressionStatus = Literal["regressed", "improved", "unchanged", "new", "removed"]


class EvalAssertion(BaseModel):
    id: str
    type: AssertionType
    label: str = ""
    value: Optional[str] = None
    threshold: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    weight: float = Field(default=1.0, gt=0.0)
    case_sensitive: bool = False


class EvalTestCase(BaseModel):
    id: str
    name: str
    prompt_override: Optional[str] = None
    prompt_node_id: Optional[str] = None
    reference_output: Optional[str] = None
    assertions: List[EvalAssertion] = Field(default_factory=list)


class EvalTarget(BaseModel):
    id: str
    kind: EvalTargetKind
    label: str
    snapshot_id: Optional[str] = None
    branch_name: Optional[str] = None


class EvalSuite(BaseModel):
    suite_id: str
    workspace_id: str = "ws_01"
    name: str
    description: str = ""
    cases: List[EvalTestCase] = Field(default_factory=list)
    created_at: str
    updated_at: str


class EvalSuiteCreateRequest(BaseModel):
    workspace_id: str = "ws_01"
    suite_id: Optional[str] = None
    name: str
    description: str = ""
    cases: List[EvalTestCase] = Field(default_factory=list)


class EvalSuiteUpdateRequest(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    cases: Optional[List[EvalTestCase]] = None


class EvalSuiteListResponse(BaseModel):
    workspace_id: str
    suites: List[EvalSuite] = Field(default_factory=list)


class EvalAssertionResult(BaseModel):
    assertion_id: str
    type: AssertionType
    label: str
    passed: bool
    score: float = Field(ge=0.0, le=1.0)
    actual: str
    expected: str
    message: str
    weight: float = Field(default=1.0, gt=0.0)


class EvalCaseResult(BaseModel):
    case_id: str
    case_name: str
    target_id: str
    target_label: str
    branch_name: Optional[str] = None
    snapshot_id: Optional[str] = None
    assembled_prompt: str = ""
    output: str = ""
    inference_mode: InferenceMode = "fallback"
    fallback_reason: Optional[str] = None
    total_context_tokens: int = 0
    completion_tokens: int = 0
    latency_ms: float = 0.0
    passed: bool = False
    score: float = Field(default=0.0, ge=0.0, le=1.0)
    reference_similarity: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    assertion_results: List[EvalAssertionResult] = Field(default_factory=list)


class EvalTargetSummary(BaseModel):
    target_id: str
    target_label: str
    kind: EvalTargetKind
    snapshot_id: Optional[str] = None
    branch_name: Optional[str] = None
    passed_count: int = 0
    failed_count: int = 0
    total_cases: int = 0
    pass_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    avg_score: float = Field(default=0.0, ge=0.0, le=1.0)
    avg_context_tokens: float = 0.0
    avg_latency_ms: float = 0.0
    inference_mode: InferenceMode = "fallback"


class EvalRunRequest(BaseModel):
    workspace_id: str = "ws_01"
    suite_id: str
    targets: List[EvalTarget] = Field(default_factory=list)
    live_nodes: Optional[List[CanvasNode]] = None
    live_edges: Optional[List[CanvasEdge]] = None
    target_runner_id: Optional[str] = None
    max_context_limit: int = 8192
    model: Optional[str] = None
    temperature: Optional[float] = Field(default=None, ge=0.0, le=2.0)
    top_p: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    baseline_run_id: Optional[str] = None


class EvalRunSummary(BaseModel):
    run_id: str
    workspace_id: str
    suite_id: str
    suite_name: str
    baseline_run_id: Optional[str] = None
    target_count: int = 0
    overall_pass_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    overall_avg_score: float = Field(default=0.0, ge=0.0, le=1.0)
    passed_count: int = 0
    failed_count: int = 0
    total_cells: int = 0
    inference_mode: InferenceMode = "fallback"
    created_at: str


class EvalRun(BaseModel):
    run_id: str
    workspace_id: str
    suite_id: str
    suite_name: str
    baseline_run_id: Optional[str] = None
    targets: List[EvalTarget] = Field(default_factory=list)
    target_summaries: List[EvalTargetSummary] = Field(default_factory=list)
    results: List[EvalCaseResult] = Field(default_factory=list)
    overall_pass_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    overall_avg_score: float = Field(default=0.0, ge=0.0, le=1.0)
    passed_count: int = 0
    failed_count: int = 0
    total_cells: int = 0
    inference_mode: InferenceMode = "fallback"
    created_at: str


class EvalRunListResponse(BaseModel):
    workspace_id: str
    runs: List[EvalRunSummary] = Field(default_factory=list)
    total_count: int = 0
    limit: int = 50
    offset: int = 0


class EvalRegressionItem(BaseModel):
    case_id: str
    case_name: str
    target_id: str
    target_label: str
    status: RegressionStatus
    baseline_score: Optional[float] = None
    current_score: Optional[float] = None
    score_delta: Optional[float] = None
    baseline_passed: Optional[bool] = None
    current_passed: Optional[bool] = None
    token_delta: Optional[int] = None


class EvalRunCompareRequest(BaseModel):
    baseline_run_id: str
    candidate_run_id: str


class EvalRunCompareResponse(BaseModel):
    baseline_run_id: str
    candidate_run_id: str
    baseline_suite_name: str
    candidate_suite_name: str
    score_delta: float = 0.0
    pass_rate_delta: float = 0.0
    regressed_count: int = 0
    improved_count: int = 0
    unchanged_count: int = 0
    new_count: int = 0
    removed_count: int = 0
    items: List[EvalRegressionItem] = Field(default_factory=list)
    summary_text: str = ""


class EvalSuiteDuplicateRequest(BaseModel):
    new_name: Optional[str] = None
    workspace_id: Optional[str] = None


class EvalValidationIssue(BaseModel):
    severity: Literal["error", "warning"]
    case_id: Optional[str] = None
    assertion_id: Optional[str] = None
    message: str


class EvalSuiteValidationResponse(BaseModel):
    valid: bool
    issues: List[EvalValidationIssue] = Field(default_factory=list)


class EvalAssertionStats(BaseModel):
    assertion_id: str
    label: str
    type: AssertionType
    total_checks: int = 0
    passed_checks: int = 0
    pass_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    avg_score: float = Field(default=0.0, ge=0.0, le=1.0)


class EvalCaseSummary(BaseModel):
    case_id: str
    case_name: str
    total_runs: int = 0
    passed_count: int = 0
    pass_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    avg_score: float = Field(default=0.0, ge=0.0, le=1.0)
    min_score: float = Field(default=0.0, ge=0.0, le=1.0)
    max_score: float = Field(default=0.0, ge=0.0, le=1.0)
    is_flaky: bool = False


class EvalSuiteStatsResponse(BaseModel):
    suite_id: str
    suite_name: str
    total_runs: int = 0
    overall_pass_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    overall_avg_score: float = Field(default=0.0, ge=0.0, le=1.0)
    case_summaries: List[EvalCaseSummary] = Field(default_factory=list)
    assertion_stats: List[EvalAssertionStats] = Field(default_factory=list)


class EvalRegressionGateRequest(BaseModel):
    baseline_run_id: str
    candidate_run_id: str
    max_regressed: int = Field(default=0, ge=0)
    min_pass_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    min_avg_score: float = Field(default=0.0, ge=0.0, le=1.0)


class EvalRegressionGateResponse(BaseModel):
    passed: bool
    baseline_run_id: str
    candidate_run_id: str
    reasons: List[str] = Field(default_factory=list)
    comparison: EvalRunCompareResponse


# ---------------------------------------------------------------------------
# Phase 6: Token Logprobs, Hallucination Pruning & Radix KV-Cache Schemas
# ---------------------------------------------------------------------------


class TokenAlternative(BaseModel):
    token: str
    logprob: float
    prob: float = Field(ge=0.0, le=1.0)


class TokenLogprobItem(BaseModel):
    token: str
    index: int = Field(ge=0)
    logprob: float
    prob: float = Field(ge=0.0, le=1.0)
    top_alternatives: List[TokenAlternative] = Field(default_factory=list)
    is_hallucination_risk: bool = False


class RadixNodeSummary(BaseModel):
    node_id: str
    kv_cache_id: str
    parent_id: Optional[str] = None
    children_ids: List[str] = Field(default_factory=list)
    branch_id: str = "main"
    label: str = ""
    model: str = "llama3.2:1b"
    token_count: int = 0
    preview: str = ""
    hit_count: int = 0
    depth: int = 0
    is_pruned: bool = False


class RadixCacheStats(BaseModel):
    total_nodes: int = 0
    total_cached_tokens: int = 0
    reused_tokens: int = 0
    cache_hits: int = 0
    cache_misses: int = 0
    hit_rate: float = Field(default=0.0, ge=0.0, le=1.0)
    pruned_branches: int = 0


class RadixTreeResponse(BaseModel):
    stats: RadixCacheStats
    nodes: List[RadixNodeSummary] = Field(default_factory=list)


class RadixInsertRequest(BaseModel):
    text: str
    branch_id: str = "main"
    model: str = "llama3.2:1b"
    label: Optional[str] = None
    parent_kv_cache_id: Optional[str] = None


class RadixForkRequest(BaseModel):
    parent_id: str
    label: str = "Forked Branch"
    branch_id: str = "fork"
    model: str = "llama3.2:1b"


class InferenceBackendInfo(BaseModel):
    id: str
    name: str
    available: bool
    supports_logprobs: bool = False
    supports_attention_weights: bool = False
    supports_kv_cache_fork: bool = False
    details: str = ""


class InferenceBackendsResponse(BaseModel):
    backends: List[InferenceBackendInfo] = Field(default_factory=list)
