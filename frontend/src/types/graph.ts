export type NodeTypeString =
  | 'system'
  | 'context_chunk'
  | 'memory_state'
  | 'prompt_query'
  | 'llm_runner'
  | 'diff_fork';

export type InferenceMode = 'ollama' | 'gemini' | 'groq' | 'fallback';

export interface TokenHighlight {
  token: string;
  score: number;
}

export interface TokenAttentionItem {
  token: string;
  score: number;
  start: number;
  end: number;
}

export interface SystemNodeData {
  title: string;
  content: string;
  token_count: number;
  pinned?: boolean;
  attribution_score?: number;
  token_highlights?: TokenHighlight[];
  token_attention?: TokenAttentionItem[];
}

export interface ContextChunkData {
  title: string;
  content: string;
  token_count: number;
  muted: boolean;
  weight: number;
  attribution_score?: number;
  token_highlights?: TokenHighlight[];
  token_attention?: TokenAttentionItem[];
}

export interface MemoryStateData {
  title: string;
  content: string;
  token_count: number;
  muted?: boolean;
  attribution_score?: number;
  token_highlights?: TokenHighlight[];
  token_attention?: TokenAttentionItem[];
}

export interface PromptQueryData {
  title: string;
  content: string;
  token_count: number;
  attribution_score?: number;
  token_highlights?: TokenHighlight[];
  token_attention?: TokenAttentionItem[];
}

export interface LLMMetrics {
  ttft_ms?: number;
  tokens_per_sec?: number;
  total_time_ms?: number;
  completion_tokens?: number;
  inference_mode?: InferenceMode;
  fallback_reason?: string | null;
}

export interface LLMRunnerData {
  title?: string;
  model: string;
  temperature: number;
  top_p?: number;
  total_context_tokens: number;
  max_context_limit: number;
  output?: string;
  metrics: LLMMetrics;
  is_streaming?: boolean;
  inference_mode?: InferenceMode;
  fallback_reason?: string | null;
}

export interface DiffHunk {
  type: 'equal' | 'insert' | 'delete' | string;
  text: string;
}

export interface DiffForkData {
  title: string;
  branch_a_output: string;
  branch_b_output: string;
  branch_a_label?: string;
  branch_b_label?: string;
  branch_a_tokens?: number;
  branch_b_tokens?: number;
  token_delta?: number | null;
  semantic_similarity?: number | null;
  compare_mode?: 'output' | 'prompt';
  diff_mode?: 'word' | 'line';
  hunks?: DiffHunk[];
  added_terms?: string[];
  removed_terms?: string[];
}

export interface DiffResponse {
  semantic_similarity: number;
  sequence_similarity: number;
  cosine_similarity: number;
  bigram_similarity: number;
  branch_a_tokens: number;
  branch_b_tokens: number;
  token_delta: number;
  added_terms: string[];
  removed_terms: string[];
  hunks: DiffHunk[];
}

export interface CanvasEdgeData {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  weight?: number;
  attribution_score?: number;
  muted?: boolean;
}

export interface NodeCompilationDetail {
  id: string;
  type: string;
  title: string;
  token_count: number;
  muted: boolean;
  status?: string;
}

export interface BranchCompilation {
  target_id: string;
  target_title: string;
  assembled_prompt: string;
  total_context_tokens: intOrNumber;
  budget_usage_percent: number;
  nodes_included: NodeCompilationDetail[];
  nodes_muted: NodeCompilationDetail[];
}

type intOrNumber = number;

export interface CompileResult {
  assembled_prompt: string;
  total_context_tokens: number;
  max_context_limit: number;
  budget_usage_percent: number;
  nodes_included: NodeCompilationDetail[];
  nodes_muted: NodeCompilationDetail[];
  execution_target_id?: string;
  branch_compilations?: Record<string, BranchCompilation>;
}

export interface SnapshotSummary {
  workspace_id: string;
  snapshot_id: string;
  parent_id?: string | null;
  branch_name: string;
  label: string;
  commit_message: string;
  timestamp: string;
  total_tokens: number;
  node_count: number;
  edge_count: number;
}

export interface SnapshotListResponse {
  workspace_id: string;
  snapshots: SnapshotSummary[];
  branches: string[];
}

export interface GraphSnapshot {
  workspace_id: string;
  snapshot_id: string;
  timestamp?: string | null;
  parent_id?: string | null;
  branch_name?: string;
  label?: string;
  commit_message?: string;
  total_tokens?: number;
  nodes: Array<{
    id: string;
    type: string;
    position: { x: number; y: number };
    data: Record<string, unknown>;
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
    type?: string | null;
    weight?: number | null;
    attribution_score?: number | null;
    data?: Record<string, unknown> | null;
  }>;
}

export interface NodeDiffItem {
  node_id: string;
  title: string;
  type: string;
  status: 'added' | 'removed' | 'modified' | 'muted_changed' | string;
  details: string;
  token_delta: number;
}

export interface SnapshotDiffResponse {
  base_snapshot_id: string;
  target_snapshot_id: string;
  base_tokens: number;
  target_tokens: number;
  token_delta: number;
  added_nodes: NodeDiffItem[];
  removed_nodes: NodeDiffItem[];
  modified_nodes: NodeDiffItem[];
  edges_added: number;
  edges_removed: number;
  prompt_diff: DiffResponse;
}

export interface NodeAttributionDetail {
  node_id: string;
  node_type: string;
  title: string;
  muted: boolean;
  attribution_score: number;
  raw_delta: number;
  ablation_similarity: number;
  token_count: number;
  token_attention: TokenAttentionItem[];
  token_highlights: TokenHighlight[];
}

export interface AttributionResponse {
  target_id: string;
  model: string;
  inference_mode: InferenceMode;
  fallback_reason?: string | null;
  baseline_output: string;
  node_attributions: Record<string, NodeAttributionDetail>;
  edge_attributions: Record<string, number>;
  metrics: LLMMetrics;
}

export type HeatmapPalette = 'inferno' | 'turbo' | 'classic';

export interface TokenAlternative {
  token: string;
  logprob: number;
  prob: number;
}

export interface TokenLogprobItem {
  token: string;
  index: number;
  logprob: number;
  prob: number;
  top_alternatives: TokenAlternative[];
  is_hallucination_risk: boolean;
}

export interface RadixNodeSummary {
  node_id: string;
  kv_cache_id: string;
  parent_id?: string | null;
  children_ids: string[];
  branch_id: string;
  label: string;
  model: string;
  token_count: number;
  preview: string;
  hit_count: number;
  depth: number;
  is_pruned: boolean;
}

export interface RadixCacheStats {
  total_nodes: number;
  total_cached_tokens: number;
  reused_tokens: number;
  cache_hits: number;
  cache_misses: number;
  hit_rate: number;
  pruned_branches: number;
}

export interface RadixTreeResponse {
  stats: RadixCacheStats;
  nodes: RadixNodeSummary[];
}

export interface StreamStartEvent {
  target_id: string;
  model: string;
  inference_mode: InferenceMode;
  fallback_reason?: string | null;
  total_context_tokens: number;
  assembled_prompt: string;
  kv_cache_id?: string | null;
  cached_prefix_tokens?: number;
  cache_hit?: boolean;
}

export interface StreamTokenEvent {
  token: string;
  index: number;
  elapsed_ms: number;
  inference_mode: InferenceMode;
  kv_cache_id?: string | null;
  logprob?: number;
  prob?: number;
  top_alternatives?: TokenAlternative[];
  is_hallucination_risk?: boolean;
}

export interface StreamDoneEvent {
  target_id: string;
  model: string;
  inference_mode: InferenceMode;
  fallback_reason?: string | null;
  output: string;
  total_context_tokens: number;
  metrics: LLMMetrics;
  kv_cache_id?: string | null;
  cached_prefix_tokens?: number;
  cache_hit?: boolean;
  hallucination_count?: number;
  token_logprobs?: TokenLogprobItem[];
}

export interface SerializedCanvasNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: Record<string, unknown>;
}

export interface SerializedCanvasEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  type?: string | null;
  weight?: number | null;
  attribution_score?: number | null;
  data?: Record<string, unknown> | null;
}

export interface InferenceStreamRequest {
  workspace_id?: string;
  target_id?: string | null;
  nodes: SerializedCanvasNode[];
  edges: SerializedCanvasEdge[];
  max_context_limit?: number;
  prompt?: string | null;
  model?: string | null;
  temperature?: number | null;
  top_p?: number | null;
  logprobs?: boolean;
  top_logprobs?: number;
  branch_id?: string;
  parent_kv_cache_id?: string | null;
}

export interface AttributionRequest {
  workspace_id?: string;
  target_id?: string | null;
  nodes: SerializedCanvasNode[];
  edges: SerializedCanvasEdge[];
  max_context_limit?: number;
  baseline_output?: string | null;
  model?: string | null;
  temperature?: number | null;
  top_p?: number | null;
  logprobs?: boolean;
  top_logprobs?: number;
  branch_id?: string;
  parent_kv_cache_id?: string | null;
}

export interface BranchSummary {
  branch_name: string;
  head_snapshot_id: string;
  root_snapshot_id: string;
  snapshot_count: number;
  latest_timestamp: string;
  head_tokens: number;
  is_active: boolean;
}

export interface TimelineEntry {
  index: number;
  snapshot_id: string;
  parent_id?: string | null;
  branch_name: string;
  label: string;
  commit_message: string;
  timestamp: string;
  total_tokens: number;
  token_delta_from_parent: number;
  node_count: number;
  edge_count: number;
  depth: number;
  lane: number;
  is_branch_head: boolean;
  is_fork_point: boolean;
  children_ids: string[];
}

export interface SnapshotTimelineResponse {
  workspace_id: string;
  active_branch: string;
  branches: BranchSummary[];
  timeline: TimelineEntry[];
}

export interface BranchDeleteResponse {
  deleted: boolean;
  workspace_id: string;
  branch_name: string;
  deleted_count: number;
  active_branch: string;
}

// --- Phase 5: Automated Eval & Regression Suite Types ---

export type AssertionType =
  | 'contains'
  | 'not_contains'
  | 'regex'
  | 'max_tokens'
  | 'min_tokens'
  | 'similarity_to_reference'
  | 'json_valid';

export type EvalTargetKind = 'live_canvas' | 'snapshot' | 'branch_head';

export type RegressionStatus = 'regressed' | 'improved' | 'unchanged' | 'new' | 'removed';

export interface EvalAssertion {
  id: string;
  type: AssertionType;
  label: string;
  value?: string | null;
  threshold?: number | null;
  weight: number;
  case_sensitive?: boolean;
}

export interface EvalTestCase {
  id: string;
  name: string;
  prompt_override?: string | null;
  prompt_node_id?: string | null;
  reference_output?: string | null;
  assertions: EvalAssertion[];
}

export interface EvalTarget {
  id: string;
  kind: EvalTargetKind;
  label: string;
  snapshot_id?: string | null;
  branch_name?: string | null;
}

export interface EvalSuite {
  suite_id: string;
  workspace_id: string;
  name: string;
  description: string;
  cases: EvalTestCase[];
  created_at: string;
  updated_at: string;
}

export interface EvalSuiteCreateRequest {
  workspace_id?: string;
  suite_id?: string | null;
  name: string;
  description?: string;
  cases: EvalTestCase[];
}

export interface EvalSuiteUpdateRequest {
  name?: string;
  description?: string;
  cases?: EvalTestCase[];
}

export interface EvalSuiteListResponse {
  workspace_id: string;
  suites: EvalSuite[];
}

export interface EvalAssertionResult {
  assertion_id: string;
  type: AssertionType;
  label: string;
  passed: boolean;
  score: number;
  actual: string;
  expected: string;
  message: string;
  weight: number;
}

export interface EvalCaseResult {
  case_id: string;
  case_name: string;
  target_id: string;
  target_label: string;
  branch_name?: string | null;
  snapshot_id?: string | null;
  assembled_prompt: string;
  output: string;
  inference_mode: InferenceMode;
  fallback_reason?: string | null;
  total_context_tokens: number;
  completion_tokens: number;
  latency_ms: number;
  passed: boolean;
  score: number;
  reference_similarity?: number | null;
  assertion_results: EvalAssertionResult[];
}

export interface EvalTargetSummary {
  target_id: string;
  target_label: string;
  kind: EvalTargetKind;
  snapshot_id?: string | null;
  branch_name?: string | null;
  passed_count: number;
  failed_count: number;
  total_cases: number;
  pass_rate: number;
  avg_score: number;
  avg_context_tokens: number;
  avg_latency_ms: number;
  inference_mode: InferenceMode;
}

export interface EvalRunSummary {
  run_id: string;
  workspace_id: string;
  suite_id: string;
  suite_name: string;
  baseline_run_id?: string | null;
  target_count: number;
  overall_pass_rate: number;
  overall_avg_score: number;
  passed_count: number;
  failed_count: number;
  total_cells: number;
  inference_mode: InferenceMode;
  created_at: string;
}

export interface EvalRun {
  run_id: string;
  workspace_id: string;
  suite_id: string;
  suite_name: string;
  baseline_run_id?: string | null;
  targets: EvalTarget[];
  target_summaries: EvalTargetSummary[];
  results: EvalCaseResult[];
  overall_pass_rate: number;
  overall_avg_score: number;
  passed_count: number;
  failed_count: number;
  total_cells: number;
  inference_mode: InferenceMode;
  created_at: string;
}

export interface EvalRunListResponse {
  workspace_id: string;
  runs: EvalRunSummary[];
  total_count?: number;
  limit?: number;
  offset?: number;
}

export interface EvalRegressionItem {
  case_id: string;
  case_name: string;
  target_id: string;
  target_label: string;
  status: RegressionStatus;
  baseline_score?: number | null;
  current_score?: number | null;
  score_delta?: number | null;
  baseline_passed?: boolean | null;
  current_passed?: boolean | null;
  token_delta?: number | null;
}

export interface EvalRunCompareResponse {
  baseline_run_id: string;
  candidate_run_id: string;
  baseline_suite_name: string;
  candidate_suite_name: string;
  score_delta: number;
  pass_rate_delta: number;
  regressed_count: number;
  improved_count: number;
  unchanged_count: number;
  new_count: number;
  removed_count: number;
  items: EvalRegressionItem[];
  summary_text: string;
}

export interface EvalValidationIssue {
  severity: 'error' | 'warning';
  case_id?: string | null;
  assertion_id?: string | null;
  message: string;
}

export interface EvalSuiteValidationResponse {
  valid: boolean;
  issues: EvalValidationIssue[];
}

export interface EvalAssertionStats {
  assertion_id: string;
  label: string;
  type: AssertionType;
  total_checks: number;
  passed_checks: number;
  pass_rate: number;
  avg_score: number;
}

export interface EvalCaseSummary {
  case_id: string;
  case_name: string;
  total_runs: number;
  passed_count: number;
  pass_rate: number;
  avg_score: number;
  min_score: number;
  max_score: number;
  is_flaky: boolean;
}

export interface EvalSuiteStatsResponse {
  suite_id: string;
  suite_name: string;
  total_runs: number;
  overall_pass_rate: number;
  overall_avg_score: number;
  case_summaries: EvalCaseSummary[];
  assertion_stats: EvalAssertionStats[];
}

export interface EvalRegressionGateResponse {
  passed: boolean;
  baseline_run_id: string;
  candidate_run_id: string;
  reasons: string[];
  comparison: EvalRunCompareResponse;
}
