export type NodeTypeString =
  | 'system'
  | 'context_chunk'
  | 'memory_state'
  | 'prompt_query'
  | 'llm_runner'
  | 'diff_fork';

export interface TokenHighlight {
  token: string;
  score: number;
}

export interface SystemNodeData {
  title: string;
  content: string;
  token_count: number;
  pinned?: boolean;
}

export interface ContextChunkData {
  title: string;
  content: string;
  token_count: number;
  muted: boolean;
  weight: number;
  attribution_score?: number;
  token_highlights?: TokenHighlight[];
}

export interface MemoryStateData {
  title: string;
  content: string;
  token_count: number;
  muted?: boolean;
}

export interface PromptQueryData {
  title: string;
  content: string;
  token_count: number;
}

export interface LLMMetrics {
  ttft_ms?: number;
  tokens_per_sec?: number;
  total_time_ms?: number;
}

export interface LLMRunnerData {
  title?: string;
  model: string;
  temperature: number;
  total_context_tokens: number;
  max_context_limit: number;
  output?: string;
  metrics: LLMMetrics;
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
