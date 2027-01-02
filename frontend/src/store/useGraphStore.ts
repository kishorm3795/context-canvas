import { create } from 'zustand';
import { temporal } from 'zundo';
import {
  type Connection,
  type Edge,
  type Node,
  type OnConnect,
  type OnEdgesChange,
  type OnNodesChange,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
} from '@xyflow/react';
import type {
  AttributionResponse,
  BranchDeleteResponse,
  BranchSummary,
  CompileResult,
  DiffResponse,
  EvalAssertion,
  EvalRun,
  EvalRunCompareResponse,
  EvalRunListResponse,
  EvalRunSummary,
  EvalRegressionGateResponse,
  EvalSuite,
  EvalSuiteCreateRequest,
  EvalSuiteListResponse,
  EvalSuiteStatsResponse,
  EvalSuiteUpdateRequest,
  EvalSuiteValidationResponse,
  EvalTarget,
  EvalTestCase,
  GraphSnapshot,
  HeatmapPalette,
  InferenceMode,
  LLMMetrics,
  NodeTypeString,
  RadixTreeResponse,
  SnapshotDiffResponse,
  SnapshotSummary,
  SnapshotTimelineResponse,
  StreamTokenEvent,
  TimelineEntry,
  TokenLogprobItem,
} from '../types/graph';
import { pruneHallucinatedTokenList } from '../utils/colorScales';
import {
  computeLocalDiff,
  estimateTokenCount,
  resolveDiffInputs,
} from '../utils/contextMath';
import { streamInference } from '../utils/streamClient';
import {
  buildLocalTimelineFallback,
  clampScrubIndex,
} from '../utils/timelineMath';

const streamControllers = new Map<string, AbortController>();
const MAX_SNAPSHOT_CACHE_SIZE = 40;
const snapshotPayloadCache = new Map<string, GraphSnapshot>();
let latestScrubSeq = 0;
let indexBeforeScrub: number | null = null;
let latestCompileSeq = 0;
let latestAttributionSeq = 0;
const latestDiffSeqByNode = new Map<string, number>();
let attributionController: AbortController | null = null;
let activeStreamPauseCount = 0;

// Reads that update the same view supersede one another. Independent views
// and mutations each keep the shared loading indicator alive until they finish.
function requestGroup<Key extends string>() {
  const active = new Map<Key | symbol, symbol>();
  // Both cancel and finish return whether another request is still loading.
  function cancel(...keys: (Key | symbol)[]) {
    for (const key of keys) active.delete(key);
    return active.size > 0;
  }
  function begin(key: Key | symbol = Symbol()) {
    const token = Symbol();
    active.set(key, token);
    const current = () => active.get(key) === token;
    return { current, finish: () => (current() ? cancel(key) : active.size > 0) };
  }
  return { begin, cancel };
}

const ledgerRequests = requestGroup<'canvas' | 'snapshots' | 'diff'>();
const evalRequests = requestGroup<'suites' | 'run' | 'comparison'>();
let latestTimelineSeq = 0;
let latestEvalRunsSeq = 0;
let latestEvalStatsSeq = 0;
let latestRadixSeq = 0;

// The slider moves immediately for keyboard stepping and playback, but the
// preview identity must always refer to the nodes actually on the canvas.
function cancelScrub() {
  latestScrubSeq += 1;
  const timeTravelIndex = indexBeforeScrub;
  indexBeforeScrub = null;
  return timeTravelIndex === null ? {} : { timeTravelIndex };
}

function cacheSnapshotPayload(snap: GraphSnapshot): void {
  if (snapshotPayloadCache.has(snap.snapshot_id)) {
    snapshotPayloadCache.delete(snap.snapshot_id);
  }
  snapshotPayloadCache.set(snap.snapshot_id, snap);
  while (snapshotPayloadCache.size > MAX_SNAPSHOT_CACHE_SIZE) {
    const oldestKey = snapshotPayloadCache.keys().next().value;
    if (oldestKey === undefined) break;
    snapshotPayloadCache.delete(oldestKey);
  }
}

// Keep preview and derived data out of undo history without pausing across a request.
function setWithoutHistory(
  update: Partial<GraphState> | ((state: GraphState) => Partial<GraphState>)
): void {
  const { isTracking, pause, resume } = useGraphStore.temporal.getState();
  if (isTracking) pause();
  try {
    useGraphStore.setState(update);
  } finally {
    if (isTracking) resume();
  }
}

function pauseTemporalForStream(): void {
  activeStreamPauseCount += 1;
  if (activeStreamPauseCount === 1) {
    useGraphStore.temporal.getState().pause();
  }
}

function resumeTemporalForStream(): void {
  if (activeStreamPauseCount > 0) {
    activeStreamPauseCount -= 1;
  }
  if (activeStreamPauseCount === 0) {
    useGraphStore.temporal.getState().resume();
  }
}

function abortAllStreams(): void {
  for (const controller of streamControllers.values()) {
    controller.abort();
  }
  streamControllers.clear();
  if (attributionController) {
    attributionController.abort();
    attributionController = null;
  }
  latestAttributionSeq += 1;
  latestCompileSeq += 1;
  if (useGraphStore.getState().isCompiling) {
    useGraphStore.setState({ isCompiling: false });
  }
  latestDiffSeqByNode.clear();
  if (activeStreamPauseCount > 0) {
    activeStreamPauseCount = 0;
    useGraphStore.temporal.getState().resume();
  }
}

export interface LiveWorkingBuffer {
  nodes: Node[];
  edges: Edge[];
  totalTokens: number;
  activeBranch: string;
  activeSnapshotId: string | null;
  isDirty: boolean;
  compileResult: CompileResult | null;
  lastAttributionResult: AttributionResponse | null;
  activeInferenceMode: InferenceMode | null;
  lastFallbackReason: string | null;
}

function hydrateSnapshotPayload(snap: GraphSnapshot): {
  nodes: Node[];
  edges: Edge[];
  inferenceMode: InferenceMode | null;
  fallbackReason: string | null;
} {
  let inferenceMode: InferenceMode | null = null;
  let fallbackReason: string | null = null;

  const nodes: Node[] = snap.nodes.map((n) => {
    if (n.type === 'llm_runner') {
      const mode = n.data?.inference_mode;
      if (mode === 'ollama' || mode === 'gemini' || mode === 'groq' || mode === 'fallback') {
        inferenceMode = mode;
        fallbackReason =
          typeof n.data?.fallback_reason === 'string' ? n.data.fallback_reason : null;
      }
      return {
        id: n.id,
        type: n.type,
        position: n.position,
        data: { ...n.data, is_streaming: false },
      };
    }
    return {
      id: n.id,
      type: n.type,
      position: n.position,
      data: n.data,
    };
  });

  const edges: Edge[] = snap.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? undefined,
    targetHandle: e.targetHandle ?? undefined,
    type: e.type || 'glowing',
    data: e.data ?? {
      weight: e.weight ?? 1.0,
      attribution_score: e.attribution_score ?? undefined,
    },
  }));

  return { nodes, edges, inferenceMode, fallbackReason };
}

export interface GraphState {
  nodes: Node[];
  edges: Edge[];
  selectedNodeId: string | null;
  isCompiling: boolean;
  compileResult: CompileResult | null;
  totalTokens: number;
  maxContextLimit: number;

  // Phase 2: SQLite Ledger & Branching State
  workspaceId: string;
  activeBranch: string;
  activeSnapshotId: string | null;
  isDirty: boolean;
  snapshots: SnapshotSummary[];
  totalSnapshotsCount: number;
  branches: string[];
  isLedgerOpen: boolean;
  isLedgerLoading: boolean;
  ledgerError: string | null;
  snapshotDiff: SnapshotDiffResponse | null;

  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  undoGraph: () => void;
  redoGraph: () => void;
  setSelectedNodeId: (id: string | null) => void;
  toggleMute: (nodeId: string) => void;
  updateNodeData: (nodeId: string, dataPatch: Record<string, unknown>) => void;
  compileGraph: () => Promise<void>;
  resetGraph: () => void;
  loadTemplateGraph: (nodes: Node[], edges: Edge[]) => void;

  // Phase 2: Node Creation, Fork & Diff Actions
  addNode: (type: NodeTypeString, position?: { x: number; y: number }) => string;
  deleteNode: (nodeId: string) => void;
  forkNode: (nodeId: string) => Promise<void>;
  syncAndDiffNode: (nodeId: string, forceSyncUpstream?: boolean) => Promise<void>;
  swapDiffBranches: (nodeId: string) => Promise<void>;
  spawnDiffNodeFromSnapshot: (diff: SnapshotDiffResponse, baseText: string, targetText: string) => void;
  spawnDiffNodeFromEval: (caseName: string, cellA: { label: string; output: string }, cellB: { label: string; output: string }) => Promise<void>;

  // Phase 2: SQLite Snapshot Ledger Actions
  setLedgerOpen: (open: boolean) => void;
  fetchSnapshots: (branchFilter?: string | null) => Promise<void>;
  saveSnapshot: (commitMessage?: string, label?: string) => Promise<GraphSnapshot | null>;
  loadSnapshot: (snapshotId: string) => Promise<void>;
  forkSnapshotBranch: (snapshotId: string, branchName: string, commitMessage?: string) => Promise<void>;
  deleteSnapshot: (snapshotId: string) => Promise<void>;
  diffSnapshotAgainstLive: (baseSnapshotId: string) => Promise<void>;
  clearSnapshotDiff: () => void;

  // Phase 3: Live Streaming & Leave-One-Out Attribution State & Actions
  streamingNodeIds: Record<string, boolean>;
  attributingNodeId: string | null;
  lastAttributionResult: AttributionResponse | null;
  activeInferenceMode: InferenceMode | null;
  lastFallbackReason: string | null;
  runLLMStream: (nodeId: string) => Promise<void>;
  stopLLMStream: (nodeId: string) => void;
  runAttribution: (nodeId: string) => Promise<void>;

  // Phase 4: Time-Travel Scrubber & Branch Lineage State & Actions
  isTimelineOpen: boolean;
  timelineEntries: TimelineEntry[];
  branchSummaries: BranchSummary[];
  timelineBranchFilter: string | null;
  isTimelineLoading: boolean;
  isTimeTraveling: boolean;
  timeTravelIndex: number;
  timeTravelSnapshotId: string | null;
  isPlayingTimeline: boolean;
  playbackSpeed: 1 | 2;
  liveWorkingBuffer: LiveWorkingBuffer | null;
  setTimelineOpen: (open: boolean) => void;
  fetchTimeline: (branchFilter?: string | null) => Promise<void>;
  setTimelineBranchFilter: (branch: string | null) => Promise<void>;
  scrubToIndex: (index: number) => Promise<void>;
  scrubToSnapshot: (snapshotId: string) => Promise<void>;
  stepTimeline: (delta: number) => Promise<void>;
  setPlayingTimeline: (playing: boolean) => void;
  setPlaybackSpeed: (speed: 1 | 2) => void;
  returnToLive: () => void;
  applyTimeTravelSnapshot: () => void;
  diffTimeTravelAgainstLive: () => Promise<void>;
  checkoutBranch: (branchName: string) => Promise<void>;
  renameBranch: (oldName: string, newName: string) => Promise<boolean>;
  deleteBranch: (branchName: string) => Promise<boolean>;

  // Phase 5: Automated Eval & Regression Suite State & Actions
  isEvalOpen: boolean;
  evalSuites: EvalSuite[];
  selectedEvalSuiteId: string | null;
  evalRuns: EvalRunSummary[];
  evalRunsTotalCount: number;
  activeEvalRun: EvalRun | null;
  evalComparison: EvalRunCompareResponse | null;
  isEvalLoading: boolean;
  isEvalRunning: boolean;
  evalError: string | null;
  setEvalOpen: (open: boolean) => void;
  selectEvalSuite: (suiteId: string | null) => void;
  fetchEvalSuites: () => Promise<void>;
  createEvalSuite: (payload: EvalSuiteCreateRequest) => Promise<EvalSuite | null>;
  updateEvalSuite: (suiteId: string, payload: EvalSuiteUpdateRequest) => Promise<EvalSuite | null>;
  deleteEvalSuite: (suiteId: string) => Promise<boolean>;
  runEvalSuite: (params: {
    suiteId: string;
    targets: EvalTarget[];
    baselineRunId?: string | null;
    model?: string | null;
  }) => Promise<EvalRun | null>;
  fetchEvalRuns: (suiteId?: string | null, options?: { offset?: number; append?: boolean; limit?: number }) => Promise<void>;
  loadEvalRun: (runId: string) => Promise<void>;
  deleteEvalRun: (runId: string) => Promise<boolean>;
  compareEvalRuns: (baselineRunId: string, candidateRunId: string) => Promise<void>;
  clearEvalComparison: () => void;
  evalValidation: EvalSuiteValidationResponse | null;
  evalSuiteStats: EvalSuiteStatsResponse | null;
  evalGateResult: EvalRegressionGateResponse | null;
  duplicateEvalSuite: (suiteId: string, newName?: string) => Promise<EvalSuite | null>;
  validateEvalSuiteDraft: (name: string, cases: EvalTestCase[]) => Promise<EvalSuiteValidationResponse | null>;
  fetchEvalSuiteStats: (suiteId: string) => Promise<void>;
  exportEvalRun: (runId: string, format: 'csv' | 'markdown') => Promise<string | null>;
  evaluateRegressionGate: (params: {
    baselineRunId: string;
    candidateRunId: string;
    maxRegressed?: number;
    minPassRate?: number;
    minAvgScore?: number;
  }) => Promise<EvalRegressionGateResponse | null>;

  // Phase 6: Hybrid 2D/3D spatial view, D3 palettes, hallucination pruning & Radix KV cache
  theme: 'dark' | 'light';
  viewMode: '2d' | '3d';
  tilt3d: boolean;
  heatmapPalette: HeatmapPalette;
  radixTree: RadixTreeResponse | null;
  isRadixLoading: boolean;
  setTheme: (theme: 'dark' | 'light') => void;
  toggleTheme: () => void;
  setViewMode: (mode: '2d' | '3d') => void;
  setTilt3d: (enabled: boolean) => void;
  setHeatmapPalette: (palette: HeatmapPalette) => void;
  fetchRadixTree: () => Promise<void>;
  pruneRadixNode: (nodeId: string) => Promise<boolean>;
  clearRadixCache: () => Promise<void>;
  pruneHallucinatedTokens: (nodeId: string) => number;
}

const INITIAL_INPUT_NODES: Node[] = [
  {
    id: 'node_sys_1',
    type: 'system',
    position: { x: 60, y: 40 },
    data: {
      title: 'Compliance Persona',
      content:
        'You are an automated regulatory compliance audit assistant. Provide concise, legally binding summaries citing specific circulars.',
      pinned: true,
    },
  },
  {
    id: 'node_ctx_1',
    type: 'context_chunk',
    position: { x: 60, y: 245 },
    data: {
      title: 'RBI Circular §4.2',
      content:
        'Entities must report cyber security incidents to the CERT-In and RBI within 6 hours of detection.',
      muted: false,
      weight: 0.84,
      attribution_score: 0.84,
      token_highlights: [
        { token: 'within 6 hours', score: 0.92 },
        { token: 'report cyber security incidents', score: 0.78 },
      ],
    },
  },
  {
    id: 'node_prompt_1',
    type: 'prompt_query',
    position: { x: 60, y: 585 },
    data: {
      title: 'Incident Reporting Query',
      content:
        'What is the mandatory timeframe for reporting cybersecurity incidents under RBI guidelines?',
    },
  },
];

const INITIAL_NODES: Node[] = [
  ...INITIAL_INPUT_NODES.map((node) => ({
    ...node,
    data: {
      ...node.data,
      token_count: estimateTokenCount(String(node.data.content ?? '')),
    },
  })),
  {
    id: 'node_llm_1',
    type: 'llm_runner',
    position: { x: 560, y: 255 },
    data: {
      title: 'Runner A (Primary)',
      model: 'llama3.2:1b',
      temperature: 0.2,
      total_context_tokens: calculateTokens(INITIAL_INPUT_NODES),
      max_context_limit: 8192,
      output:
        'Under RBI Circular §4.2 guidelines, regulated entities must mandatorily report cybersecurity incidents within 6 hours of detection.',
      metrics: {
        ttft_ms: 115,
        tokens_per_sec: 68.4,
        total_time_ms: 285,
      },
    },
  },
];

const INITIAL_EDGES: Edge[] = [
  {
    id: 'e_sys_llm',
    source: 'node_sys_1',
    target: 'node_llm_1',
    type: 'glowing',
    data: { weight: 0.5, attribution_score: 0.35 },
  },
  {
    id: 'e_ctx_llm',
    source: 'node_ctx_1',
    target: 'node_llm_1',
    type: 'glowing',
    data: { weight: 0.84, attribution_score: 0.84 },
  },
  {
    id: 'e_prompt_llm',
    source: 'node_prompt_1',
    target: 'node_llm_1',
    type: 'glowing',
    data: { weight: 0.95, attribution_score: 0.9 },
  },
];

function calculateTokens(nodes: Node[]): number {
  return nodes.reduce((sum, n) => {
    if (n.type === 'llm_runner' || n.type === 'diff_fork' || n.data?.muted) return sum;
    const explicit = Number(n.data?.token_count);
    const tokens = explicit > 0 ? explicit : estimateTokenCount(String(n.data?.content || ''));
    return sum + tokens;
  }, 0);
}

function cloneForkData(data: Node['data']): Node['data'] {
  const cloned = structuredClone(data);
  delete cloned.attribution_score;
  cloned.token_attention = [];
  cloned.token_highlights = [];
  return cloned;
}

function cloneForkEdgeData(data: Edge['data']): Edge['data'] {
  const cloned = structuredClone(data ?? {});
  delete cloned.attribution_score;
  return cloned;
}

function makeNodeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

function buildDefaultNodeData(type: NodeTypeString): Record<string, unknown> {
  switch (type) {
    case 'system': {
      const content = 'Follow all cited policy directives strictly without speculation.';
      return { title: 'System Directive', content, token_count: estimateTokenCount(content), pinned: true };
    }
    case 'context_chunk': {
      const content = 'Supplemental compliance evidence or retrieved RAG document snippet.';
      return {
        title: 'Context Chunk',
        content,
        token_count: estimateTokenCount(content),
        muted: false,
        weight: 0.75,
      };
    }
    case 'memory_state': {
      const content = 'Prior session fact: Audit scope covers Tier-1 scheduled commercial banks.';
      return {
        title: 'Memory Checkpoint',
        content,
        token_count: estimateTokenCount(content),
        muted: false,
      };
    }
    case 'prompt_query': {
      const content = 'Summarize the mandatory compliance deadlines and escalation contacts.';
      return { title: 'User Query', content, token_count: estimateTokenCount(content) };
    }
    case 'llm_runner':
      return {
        title: 'LLM Branch Runner',
        model: 'llama3.2:1b',
        temperature: 0.2,
        total_context_tokens: 0,
        max_context_limit: 8192,
        output: '',
        metrics: {},
      };
    case 'diff_fork':
      return {
        title: 'Branch Diff',
        branch_a_label: 'Branch A',
        branch_b_label: 'Branch B',
        branch_a_output: '',
        branch_b_output: '',
        semantic_similarity: 1.0,
        compare_mode: 'output',
        diff_mode: 'word',
        hunks: [],
      };
  }
}

async function requestTextDiff(
  textA: string,
  textB: string,
  mode: 'word' | 'line'
): Promise<DiffResponse> {
  try {
    const res = await fetch('/api/diff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branch_a_text: textA,
        branch_b_text: textB,
        mode,
      }),
    });
    if (res.ok) {
      return (await res.json()) as DiffResponse;
    }
  } catch {
    // Fallback below
  }
  return computeLocalDiff(textA, textB, mode);
}

function serializeNodes(nodes: Node[]) {
  return nodes.map((n) => ({
    id: n.id,
    type: n.type || 'context_chunk',
    position: n.position,
    data: n.data,
  }));
}

function serializeEdges(edges: Edge[]) {
  return edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? null,
    targetHandle: e.targetHandle ?? null,
    type: e.type ?? 'glowing',
    weight: typeof e.data?.weight === 'number' ? e.data.weight : 1.0,
    attribution_score:
      typeof e.data?.attribution_score === 'number' ? e.data.attribution_score : null,
    data: (e.data as Record<string, unknown>) ?? null,
  }));
}

export const useGraphStore = create<GraphState>()(
  temporal(
    (set, get) => ({
  nodes: INITIAL_NODES,
  edges: INITIAL_EDGES,
  selectedNodeId: null,
  isCompiling: false,
  compileResult: null,
  totalTokens: calculateTokens(INITIAL_NODES),
  maxContextLimit: 8192,

  workspaceId: 'ws_01',
  activeBranch: 'main',
  activeSnapshotId: null,
  isDirty: false,
  snapshots: [],
  totalSnapshotsCount: 0,
  branches: ['main'],
  isLedgerOpen: false,
  isLedgerLoading: false,
  ledgerError: null,
  snapshotDiff: null,

  streamingNodeIds: {},
  attributingNodeId: null,
  lastAttributionResult: null,
  activeInferenceMode: null,
  lastFallbackReason: null,

  isTimelineOpen: false,
  timelineEntries: [],
  branchSummaries: [],
  timelineBranchFilter: null,
  isTimelineLoading: false,
  isTimeTraveling: false,
  timeTravelIndex: -1,
  timeTravelSnapshotId: null,
  isPlayingTimeline: false,
  playbackSpeed: 1,
  liveWorkingBuffer: null,

  isEvalOpen: false,
  evalSuites: [],

  theme:
    typeof window !== 'undefined' && window.localStorage?.getItem('loom-theme') === 'light'
      ? 'light'
      : 'dark',
  viewMode: '2d',
  tilt3d: false,
  heatmapPalette: 'inferno',
  radixTree: null,
  isRadixLoading: false,
  selectedEvalSuiteId: null,
  evalRuns: [],
  evalRunsTotalCount: 0,
  activeEvalRun: null,
  evalComparison: null,
  isEvalLoading: false,
  isEvalRunning: false,
  evalError: null,
  evalValidation: null,
  evalSuiteStats: null,
  evalGateResult: null,

  onNodesChange: (changes) => {
    const structuralChange = changes.some(
      (c) => c.type === 'remove' || c.type === 'add' || (c.type === 'position' && c.dragging === false)
    );
    const ephemeralOnly = changes.every(
      (c) => c.type === 'select' || c.type === 'dimensions' || (c.type === 'position' && c.dragging === true)
    );
    const shouldPauseTemp = ephemeralOnly && activeStreamPauseCount === 0;
    if (shouldPauseTemp) useGraphStore.temporal.getState().pause();
    try {
      set((state) => {
        const nextNodes = applyNodeChanges(changes, state.nodes);
        return {
          nodes: nextNodes,
          totalTokens: calculateTokens(nextNodes),
          isDirty: structuralChange ? true : state.isDirty,
        };
      });
    } finally {
      if (shouldPauseTemp) useGraphStore.temporal.getState().resume();
    }
  },

  onEdgesChange: (changes) => {
    const structuralChange = changes.some((c) => c.type === 'remove' || c.type === 'add');
    const ephemeralOnly = changes.every((c) => c.type === 'select');
    const shouldPauseTemp = ephemeralOnly && activeStreamPauseCount === 0;
    if (shouldPauseTemp) useGraphStore.temporal.getState().pause();
    try {
      set((state) => ({
        edges: applyEdgeChanges(changes, state.edges),
        isDirty: structuralChange ? true : state.isDirty,
      }));
    } finally {
      if (shouldPauseTemp) useGraphStore.temporal.getState().resume();
    }
  },

  onConnect: (connection: Connection) => {
    if (!connection.source || !connection.target) return;
    if (connection.source === connection.target) return;
    const duplicate = get().edges.some(
      (e) =>
        e.source === connection.source &&
        e.target === connection.target &&
        (e.sourceHandle ?? null) === (connection.sourceHandle ?? null) &&
        (e.targetHandle ?? null) === (connection.targetHandle ?? null)
    );
    if (duplicate) return;

    set((state) => ({
      edges: addEdge(
        {
          ...connection,
          type: 'glowing',
          data: {
            weight: 1.0,
            branch: connection.targetHandle === 'branch_b' ? 'b' : undefined,
          },
        },
        state.edges
      ),
      isDirty: true,
    }));

    const targetNode = get().nodes.find((n) => n.id === connection.target);
    if (targetNode?.type === 'diff_fork') {
      void get().syncAndDiffNode(targetNode.id, true);
    }
  },

  undoGraph: () => {
    const history = useGraphStore.temporal.getState();
    if (history.pastStates.length === 0) return;
    history.undo();
    set((state) => ({
      totalTokens: calculateTokens(state.nodes),
      isDirty: true,
    }));
  },

  redoGraph: () => {
    const history = useGraphStore.temporal.getState();
    if (history.futureStates.length === 0) return;
    history.redo();
    set((state) => ({
      totalTokens: calculateTokens(state.nodes),
      isDirty: true,
    }));
  },

  setSelectedNodeId: (id) => set({ selectedNodeId: id }),

  toggleMute: (nodeId) => {
    set((state) => {
      const target = state.nodes.find((n) => n.id === nodeId);
      const nextMuted = !Boolean(target?.data?.muted);

      const updatedNodes = state.nodes.map((node) => {
        if (node.id !== nodeId) return node;
        return {
          ...node,
          data: {
            ...node.data,
            muted: nextMuted,
            attribution_score: nextMuted ? 0 : undefined,
            token_attention: [],
            token_highlights: [],
          },
        };
      });

      const updatedEdges = state.edges.map((edge) => {
        if (edge.source !== nodeId) return edge;
        return {
          ...edge,
          data: {
            ...(edge.data ?? {}),
            muted: nextMuted,
            attribution_score: nextMuted ? 0 : undefined,
          },
        };
      });

      return {
        nodes: updatedNodes,
        edges: updatedEdges,
        totalTokens: calculateTokens(updatedNodes),
        isDirty: true,
      };
    });
  },

  updateNodeData: (nodeId, dataPatch) => {
    set((state) => {
      const updatedNodes = state.nodes.map((node) => {
        if (node.id !== nodeId) return node;

        const prevContent = typeof node.data?.content === 'string' ? node.data.content : undefined;
        const contentChanged =
          typeof dataPatch.content === 'string' && dataPatch.content !== prevContent;

        const nextData: Record<string, unknown> = {
          ...node.data,
          ...dataPatch,
        };

        if (contentChanged) {
          if (!('attribution_score' in dataPatch)) {
            nextData.attribution_score = undefined;
          }
          if (!('token_attention' in dataPatch)) {
            nextData.token_attention = [];
          }
          if (!('token_highlights' in dataPatch)) {
            nextData.token_highlights = [];
          }
        }

        if (
          typeof dataPatch.content === 'string' &&
          dataPatch.token_count === undefined &&
          node.type !== 'llm_runner' &&
          node.type !== 'diff_fork'
        ) {
          nextData.token_count = estimateTokenCount(dataPatch.content);
        }

        return {
          ...node,
          data: nextData,
        };
      });

      return {
        nodes: updatedNodes,
        totalTokens: calculateTokens(updatedNodes),
        isDirty: true,
      };
    });
  },

  compileGraph: async () => {
    const { nodes, edges, maxContextLimit, workspaceId } = get();
    const seq = ++latestCompileSeq;
    set({ isCompiling: true });

    try {
      const payload = {
        workspace_id: workspaceId,
        max_context_limit: maxContextLimit,
        nodes: serializeNodes(nodes),
        edges: serializeEdges(edges),
      };

      const res = await fetch('/api/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (seq !== latestCompileSeq) return;

      if (res.ok) {
        const result: CompileResult = await res.json();
        if (seq !== latestCompileSeq) return;
        set({
          compileResult: result,
          totalTokens: result.total_context_tokens,
          isCompiling: false,
        });

        // Refresh any diff_fork nodes connected to compiled runners
        const diffNodes = get().nodes.filter((n) => n.type === 'diff_fork');
        for (const dn of diffNodes) {
          await get().syncAndDiffNode(dn.id, true);
        }
      } else {
        set({
          totalTokens: calculateTokens(get().nodes),
          isCompiling: false,
        });
      }
    } catch {
      if (seq !== latestCompileSeq) return;
      set({
        totalTokens: calculateTokens(get().nodes),
        isCompiling: false,
      });
    }
  },

  resetGraph: () => {
    abortAllStreams();
    snapshotPayloadCache.clear();
    cancelScrub();
    useGraphStore.temporal.getState().clear();
    set({
      nodes: INITIAL_NODES,
      edges: INITIAL_EDGES,
      isLedgerLoading: ledgerRequests.cancel('canvas', 'diff'),
      isEvalLoading: evalRequests.cancel('comparison'),
      selectedNodeId: null,
      compileResult: null,
      totalTokens: calculateTokens(INITIAL_NODES),
      activeBranch: 'main',
      activeSnapshotId: null,
      isDirty: false,
      ledgerError: null,
      snapshotDiff: null,
      streamingNodeIds: {},
      attributingNodeId: null,
      lastAttributionResult: null,
      activeInferenceMode: null,
      lastFallbackReason: null,
      isTimeTraveling: false,
      timeTravelIndex: -1,
      timeTravelSnapshotId: null,
      isPlayingTimeline: false,
      liveWorkingBuffer: null,
      evalComparison: null,
      evalGateResult: null,
      evalError: null,
      evalValidation: null,
      evalSuiteStats: null,
    });
  },

  loadTemplateGraph: (nodes, edges) => {
    abortAllStreams();
    useGraphStore.temporal.getState().clear();
    const clonedNodes = nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: { ...n.data },
    }));
    const clonedEdges = edges.map((e) => ({
      ...e,
      data: e.data ? { ...e.data } : undefined,
    }));
    set({
      ...cancelScrub(),
      nodes: clonedNodes,
      edges: clonedEdges,
      isLedgerLoading: ledgerRequests.cancel('canvas', 'diff'),
      selectedNodeId: null,
      compileResult: null,
      totalTokens: calculateTokens(clonedNodes),
      isDirty: true,
      streamingNodeIds: {},
      attributingNodeId: null,
      lastAttributionResult: null,
      isTimeTraveling: false,
      timeTravelSnapshotId: null,
      isPlayingTimeline: false,
      liveWorkingBuffer: null,
    });
    void get().compileGraph();
  },

  addNode: (type, position) => {
    const existingCount = get().nodes.length;
    const id = makeNodeId(`node_${type.split('_')[0]}`);
    const defaultPos = position ?? {
      x: 120 + (existingCount % 3) * 40,
      y: 120 + (existingCount % 5) * 90,
    };

    const newNode: Node = {
      id,
      type,
      position: defaultPos,
      data: buildDefaultNodeData(type),
    };

    set((state) => {
      const nextNodes = [...state.nodes, newNode];
      return {
        nodes: nextNodes,
        selectedNodeId: id,
        totalTokens: calculateTokens(nextNodes),
        isDirty: true,
      };
    });

    return id;
  },

  deleteNode: (nodeId) => {
    get().stopLLMStream(nodeId);
    set((state) => {
      const nextNodes = state.nodes.filter((n) => n.id !== nodeId);
      const nextEdges = state.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      return {
        nodes: nextNodes,
        edges: nextEdges,
        selectedNodeId: state.selectedNodeId === nodeId ? null : state.selectedNodeId,
        totalTokens: calculateTokens(nextNodes),
        isDirty: true,
      };
    });
  },

  forkNode: async (nodeId) => {
    const { nodes, edges } = get();
    const sourceNode = nodes.find((n) => n.id === nodeId);
    if (!sourceNode) return;

    if (sourceNode.type === 'llm_runner') {
      const forkId = makeNodeId('node_llm_fork');
      const diffId = makeNodeId('node_diff');
      const origTitle = String(sourceNode.data?.title || sourceNode.data?.model || 'Runner A');

      const forkedRunner: Node = {
        id: forkId,
        type: 'llm_runner',
        position: {
          x: sourceNode.position.x,
          y: sourceNode.position.y + 280,
        },
        data: {
          ...cloneForkData(sourceNode.data),
          title: `${origTitle} (Branch B)`,
          output: sourceNode.data?.output ? `${String(sourceNode.data.output)}` : '',
          is_streaming: false,
        },
      };

      const incomingEdges = edges.filter((e) => e.target === sourceNode.id);
      const clonedEdges: Edge[] = incomingEdges.map((e) => ({
        ...e,
        id: makeNodeId('e_fork'),
        target: forkId,
        data: { ...cloneForkEdgeData(e.data), branch: 'b' },
      }));

      const diffNode: Node = {
        id: diffId,
        type: 'diff_fork',
        position: {
          x: sourceNode.position.x + 440,
          y: sourceNode.position.y + 110,
        },
        data: {
          title: `A/B Diff: ${origTitle}`,
          branch_a_label: origTitle,
          branch_b_label: `${origTitle} (Branch B)`,
          branch_a_output: String(sourceNode.data?.output ?? ''),
          branch_b_output: String(forkedRunner.data?.output ?? ''),
          compare_mode: 'output',
          diff_mode: 'word',
        },
      };

      const diffEdges: Edge[] = [
        {
          id: makeNodeId('e_diff_a'),
          source: sourceNode.id,
          target: diffId,
          targetHandle: 'branch_a',
          type: 'glowing',
          data: { weight: 0.9, attribution_score: 0.65, branch: 'a' },
        },
        {
          id: makeNodeId('e_diff_b'),
          source: forkId,
          target: diffId,
          targetHandle: 'branch_b',
          type: 'glowing',
          data: { weight: 0.9, attribution_score: 0.85, branch: 'b' },
        },
      ];

      set((state) => ({
        nodes: [...state.nodes, forkedRunner, diffNode],
        edges: [...state.edges, ...clonedEdges, ...diffEdges],
        selectedNodeId: diffId,
        isDirty: true,
      }));

      await get().compileGraph();
      await get().syncAndDiffNode(diffId, true);
      return;
    }

    // Fork a context, memory, prompt, or system node as an experimental sibling
    const cloneId = makeNodeId(`node_${(sourceNode.type || 'ctx').split('_')[0]}_fork`);
    const baseTitle = String(sourceNode.data?.title || 'Node');
    const clonedNode: Node = {
      id: cloneId,
      type: sourceNode.type,
      position: {
        x: sourceNode.position.x + 30,
        y: sourceNode.position.y + 230,
      },
      data: {
        ...cloneForkData(sourceNode.data),
        title: `${baseTitle} (Fork)`,
      },
    };

    const outgoing = edges.filter((e) => e.source === sourceNode.id);
    const clonedOutEdges: Edge[] = outgoing.map((e) => ({
      ...e,
      id: makeNodeId('e_fork'),
      source: cloneId,
      data: cloneForkEdgeData(e.data),
    }));

    set((state) => {
      const nextNodes = [...state.nodes, clonedNode];
      return {
        nodes: nextNodes,
        edges: [...state.edges, ...clonedOutEdges],
        selectedNodeId: cloneId,
        totalTokens: calculateTokens(nextNodes),
        isDirty: true,
      };
    });
  },

  syncAndDiffNode: async (nodeId, forceSyncUpstream = false) => {
    const { nodes, edges, compileResult } = get();
    const diffNode = nodes.find((n) => n.id === nodeId);
    if (!diffNode || diffNode.type !== 'diff_fork') return;

    const compareMode = (diffNode.data?.compare_mode as 'output' | 'prompt') || 'output';
    const diffMode = (diffNode.data?.diff_mode as 'word' | 'line') || 'word';

    let textA = String(diffNode.data?.branch_a_output ?? '');
    let textB = String(diffNode.data?.branch_b_output ?? '');
    let labelA = String(diffNode.data?.branch_a_label || 'Branch A');
    let labelB = String(diffNode.data?.branch_b_label || 'Branch B');

    if (forceSyncUpstream) {
      const resolved = resolveDiffInputs(nodeId, nodes, edges, compileResult, compareMode);
      if (resolved.branchA) {
        textA = resolved.branchA.text;
        labelA = resolved.branchA.label;
      }
      if (resolved.branchB) {
        textB = resolved.branchB.text;
        labelB = resolved.branchB.label;
      }
    }

    const seq = (latestDiffSeqByNode.get(nodeId) ?? 0) + 1;
    latestDiffSeqByNode.set(nodeId, seq);

    const diff = await requestTextDiff(textA, textB, diffMode);
    if (latestDiffSeqByNode.get(nodeId) !== seq) return;

    setWithoutHistory((state) => ({
      nodes: state.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              data: {
                ...n.data,
                branch_a_label: labelA,
                branch_b_label: labelB,
                branch_a_output: textA,
                branch_b_output: textB,
                branch_a_tokens: diff.branch_a_tokens,
                branch_b_tokens: diff.branch_b_tokens,
                token_delta: diff.token_delta,
                semantic_similarity: diff.semantic_similarity,
                hunks: diff.hunks,
                added_terms: diff.added_terms,
                removed_terms: diff.removed_terms,
              },
            }
          : n
      ),
    }));
  },

  swapDiffBranches: async (nodeId) => {
    const node = get().nodes.find((n) => n.id === nodeId);
    if (!node) return;
    get().updateNodeData(nodeId, {
      branch_a_label: node.data?.branch_b_label ?? 'Branch B',
      branch_b_label: node.data?.branch_a_label ?? 'Branch A',
      branch_a_output: node.data?.branch_b_output ?? '',
      branch_b_output: node.data?.branch_a_output ?? '',
    });
    await get().syncAndDiffNode(nodeId, false);
  },

  spawnDiffNodeFromSnapshot: (diff, baseText, targetText) => {
    const diffId = makeNodeId('node_diff_snap');
    const existingDiffs = get().nodes.filter((n) => n.type === 'diff_fork').length;
    const offset = (existingDiffs % 6) * 36;
    const newNode: Node = {
      id: diffId,
      type: 'diff_fork',
      position: { x: 960 + offset, y: 220 + offset },
      data: {
        title: `Ledger Diff: ${diff.base_snapshot_id} → ${diff.target_snapshot_id}`,
        branch_a_label: diff.base_snapshot_id,
        branch_b_label: diff.target_snapshot_id,
        branch_a_output: baseText,
        branch_b_output: targetText,
        branch_a_tokens: diff.prompt_diff.branch_a_tokens,
        branch_b_tokens: diff.prompt_diff.branch_b_tokens,
        token_delta: diff.prompt_diff.token_delta,
        semantic_similarity: diff.prompt_diff.semantic_similarity,
        compare_mode: 'prompt',
        diff_mode: 'word',
        hunks: diff.prompt_diff.hunks,
        added_terms: diff.prompt_diff.added_terms,
        removed_terms: diff.prompt_diff.removed_terms,
      },
    };

    set((state) => ({
      nodes: [...state.nodes, newNode],
      selectedNodeId: diffId,
      isDirty: true,
    }));
  },

  spawnDiffNodeFromEval: async (caseName, cellA, cellB) => {
    const diffId = makeNodeId('node_diff_eval');
    const existingDiffs = get().nodes.filter((n) => n.type === 'diff_fork').length;
    const offset = (existingDiffs % 6) * 36;
    const newNode: Node = {
      id: diffId,
      type: 'diff_fork',
      position: { x: 960 + offset, y: 260 + offset },
      data: {
        title: `Eval Diff: ${caseName}`,
        branch_a_label: cellA.label,
        branch_b_label: cellB.label,
        branch_a_output: cellA.output,
        branch_b_output: cellB.output,
        compare_mode: 'output',
        diff_mode: 'word',
      },
    };

    set((state) => ({
      nodes: [...state.nodes, newNode],
      selectedNodeId: diffId,
      isDirty: true,
    }));
    await get().syncAndDiffNode(diffId, false);
  },

  setLedgerOpen: (open) => {
    set((state) => ({
      isLedgerOpen: open,
      isEvalOpen: open ? false : state.isEvalOpen,
    }));
    if (open) {
      void get().fetchSnapshots();
      void get().fetchTimeline(get().timelineBranchFilter);
    }
  },

  fetchSnapshots: async (branchFilter = null) => {
    const { workspaceId } = get();
    const request = ledgerRequests.begin('snapshots');
    set({ isLedgerLoading: true, ledgerError: null });
    try {
      const params = new URLSearchParams({ workspace_id: workspaceId });
      if (branchFilter) params.set('branch_name', branchFilter);
      const res = await fetch(`/api/snapshots?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        snapshots: SnapshotSummary[];
        branches: string[];
      };
      if (!request.current()) return;
      set((state) => ({
        snapshots: data.snapshots,
        totalSnapshotsCount: branchFilter ? state.totalSnapshotsCount : data.snapshots.length,
        branches: data.branches,
        isLedgerLoading: request.finish(),
      }));
    } catch (err) {
      if (!request.current()) return;
      set({
        isLedgerLoading: request.finish(),
        ledgerError: err instanceof Error ? err.message : 'Unable to reach SQLite ledger API',
      });
    }
  },

  saveSnapshot: async (commitMessage = '', label = '') => {
    const {
      workspaceId,
      activeSnapshotId,
      activeBranch,
      nodes,
      edges,
      isTimeTraveling,
      timeTravelSnapshotId,
      timelineBranchFilter,
    } = get();
    const request = ledgerRequests.begin();
    set({ isLedgerLoading: true, ledgerError: null });
    try {
      const res = await fetch('/api/snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          parent_id: isTimeTraveling ? timeTravelSnapshotId : activeSnapshotId,
          branch_name: activeBranch,
          label: label || `${activeBranch} checkpoint`,
          commit_message: commitMessage || `Snapshot on ${activeBranch}`,
          nodes: serializeNodes(nodes),
          edges: serializeEdges(edges),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const saved = (await res.json()) as GraphSnapshot;
      cacheSnapshotPayload(saved);
      set({
        activeSnapshotId: saved.snapshot_id,
        isDirty: false,
        isLedgerLoading: request.finish(),
        isTimeTraveling: false,
        timeTravelSnapshotId: null,
        isPlayingTimeline: false,
        liveWorkingBuffer: null,
      });
      await get().fetchSnapshots();
      await get().fetchTimeline(timelineBranchFilter);
      return saved;
    } catch (err) {
      set({
        isLedgerLoading: request.finish(),
        ledgerError: err instanceof Error ? err.message : 'Failed to save snapshot',
      });
      return null;
    }
  },

  loadSnapshot: async (snapshotId) => {
    const request = ledgerRequests.begin('canvas');
    set({
      ...cancelScrub(),
      isLedgerLoading: true,
      ledgerError: null,
    });
    try {
      const res = await fetch(`/api/snapshots/${encodeURIComponent(snapshotId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const snap = (await res.json()) as GraphSnapshot;
      if (!request.current()) return;
      abortAllStreams();
      cacheSnapshotPayload(snap);
      useGraphStore.temporal.getState().clear();
      const hydrated = hydrateSnapshotPayload(snap);
      const matchIdx = get().timelineEntries.findIndex(
        (e) => e.snapshot_id === snap.snapshot_id
      );

      set({
        nodes: hydrated.nodes,
        edges: hydrated.edges,
        selectedNodeId: null,
        compileResult: null,
        streamingNodeIds: {},
        attributingNodeId: null,
        lastAttributionResult: null,
        totalTokens: calculateTokens(hydrated.nodes),
        activeBranch: snap.branch_name || 'main',
        activeSnapshotId: snap.snapshot_id,
        timeTravelIndex: matchIdx,
        isTimeTraveling: false,
        timeTravelSnapshotId: null,
        isPlayingTimeline: false,
        liveWorkingBuffer: null,
        activeInferenceMode: hydrated.inferenceMode,
        lastFallbackReason: hydrated.fallbackReason,
        isDirty: false,
        isLedgerLoading: request.finish(),
      });
      await get().compileGraph();
    } catch (err) {
      if (!request.current()) return;
      set({
        isLedgerLoading: request.finish(),
        ledgerError: err instanceof Error ? err.message : 'Failed to load snapshot',
      });
    }
  },

  forkSnapshotBranch: async (snapshotId, branchName, commitMessage) => {
    const request = ledgerRequests.begin();
    set({ isLedgerLoading: true, ledgerError: null });
    try {
      const res = await fetch(`/api/snapshots/${encodeURIComponent(snapshotId)}/fork`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branch_name: branchName,
          commit_message: commitMessage,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const forked = (await res.json()) as GraphSnapshot;
      cacheSnapshotPayload(forked);
      set({
        activeBranch: forked.branch_name || branchName,
        activeSnapshotId: forked.snapshot_id,
        isDirty: false,
        isLedgerLoading: request.finish(),
        isTimeTraveling: false,
        timeTravelSnapshotId: null,
        isPlayingTimeline: false,
        liveWorkingBuffer: null,
      });
      await get().loadSnapshot(forked.snapshot_id);
      await get().fetchSnapshots();
      await get().fetchTimeline(null);
    } catch (err) {
      set({
        isLedgerLoading: request.finish(),
        ledgerError: err instanceof Error ? err.message : 'Failed to fork snapshot branch',
      });
    }
  },

  deleteSnapshot: async (snapshotId) => {
    const request = ledgerRequests.begin();
    set({ isLedgerLoading: true, ledgerError: null });
    try {
      const res = await fetch(`/api/snapshots/${encodeURIComponent(snapshotId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      snapshotPayloadCache.delete(snapshotId);
      if (get().activeSnapshotId === snapshotId) {
        set({ activeSnapshotId: null });
      }
      if (get().timeTravelSnapshotId === snapshotId) {
        get().returnToLive();
      }
      await get().fetchSnapshots();
      await get().fetchTimeline(get().timelineBranchFilter);
    } catch (err) {
      set({
        ledgerError: err instanceof Error ? err.message : 'Failed to delete snapshot',
      });
    } finally {
      set({ isLedgerLoading: request.finish() });
    }
  },

  diffSnapshotAgainstLive: async (baseSnapshotId) => {
    const { nodes, edges, maxContextLimit } = get();
    const request = ledgerRequests.begin('diff');
    set({ isLedgerLoading: true, ledgerError: null });
    try {
      const res = await fetch('/api/snapshots/diff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base_snapshot_id: baseSnapshotId,
          target_nodes: serializeNodes(nodes),
          target_edges: serializeEdges(edges),
          max_context_limit: maxContextLimit,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const diff = (await res.json()) as SnapshotDiffResponse;
      if (!request.current()) return;
      set({
        snapshotDiff: diff,
        isLedgerLoading: request.finish(),
      });
    } catch (err) {
      if (!request.current()) return;
      set({
        isLedgerLoading: request.finish(),
        ledgerError: err instanceof Error ? err.message : 'Failed to compute snapshot diff',
      });
    }
  },

  clearSnapshotDiff: () => set({
    snapshotDiff: null,
    isLedgerLoading: ledgerRequests.cancel('diff'),
  }),

  stopLLMStream: (nodeId) => {
    const existing = streamControllers.get(nodeId);
    if (existing) {
      existing.abort();
      streamControllers.delete(nodeId);
    }

    set((state) => {
      const nextStreaming = { ...state.streamingNodeIds };
      delete nextStreaming[nodeId];

      return {
        streamingNodeIds: nextStreaming,
        nodes: state.nodes.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                data: {
                  ...n.data,
                  is_streaming: false,
                },
              }
            : n
        ),
      };
    });
  },

  runLLMStream: async (nodeId) => {
    const targetNode = get().nodes.find((n) => n.id === nodeId);
    if (!targetNode || targetNode.type !== 'llm_runner') return;

    const priorController = streamControllers.get(nodeId);
    if (priorController) {
      priorController.abort();
      streamControllers.delete(nodeId);
    }

    const controller = new AbortController();
    streamControllers.set(nodeId, controller);

    set((state) => ({
      streamingNodeIds: { ...state.streamingNodeIds, [nodeId]: true },
      nodes: state.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              data: {
                ...n.data,
                is_streaming: true,
                output: '',
                fallback_reason: null,
              },
            }
          : n
      ),
    }));

    const { nodes, edges, maxContextLimit, workspaceId, activeBranch } = get();
    const model = typeof targetNode.data?.model === 'string' ? targetNode.data.model : undefined;
    const temperature =
      typeof targetNode.data?.temperature === 'number' ? targetNode.data.temperature : undefined;
    const topP = typeof targetNode.data?.top_p === 'number' ? targetNode.data.top_p : undefined;
    const parentKvId =
      typeof targetNode.data?.kv_cache_id === 'string' ? targetNode.data.kv_cache_id : null;

    let completedViaDone = false;
    let pending: StreamTokenEvent[] = [];
    let frame: number | undefined;

    // Drain synchronously on stop, done or early EOF, even in a background tab.
    const flushTokens = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      if (!pending.length || streamControllers.get(nodeId) !== controller) return;
      const batch = pending;
      pending = [];
      const mode = batch[batch.length - 1].inference_mode;
      const added: TokenLogprobItem[] = [];
      let risks = 0;
      let cacheId: string | undefined;
      let text = '';
      for (const evt of batch) {
        text += evt.token;
        cacheId = evt.kv_cache_id ?? cacheId;
        if (typeof evt.logprob !== 'number' || typeof evt.prob !== 'number') continue;
        if (evt.is_hallucination_risk) risks++;
        added.push({
          token: evt.token,
          index: evt.index,
          logprob: evt.logprob,
          prob: evt.prob,
          top_alternatives: evt.top_alternatives ?? [],
          is_hallucination_risk: Boolean(evt.is_hallucination_risk),
        });
      }
      set((state) => ({
        activeInferenceMode: mode,
        nodes: state.nodes.map((n) => {
          if (n.id !== nodeId) return n;
          const previous = (n.data.token_logprobs as TokenLogprobItem[] | undefined) ?? [];
          return {
            ...n,
            data: {
              ...n.data,
              output: String(n.data.output ?? '') + text,
              inference_mode: mode,
              kv_cache_id: cacheId ?? n.data.kv_cache_id ?? null,
              token_logprobs: added.length ? previous.concat(added) : previous,
              hallucination_count: Number(n.data.hallucination_count ?? 0) + risks,
            },
          };
        }),
      }));
    };
    controller.signal.addEventListener('abort', flushTokens, { once: true });
    pauseTemporalForStream();

    try {
      await streamInference(
        {
          workspace_id: workspaceId,
          target_id: nodeId,
          nodes: serializeNodes(nodes),
          edges: serializeEdges(edges),
          max_context_limit: maxContextLimit,
          model,
          temperature,
          top_p: topP,
          logprobs: true,
          top_logprobs: 3,
          branch_id: activeBranch,
          parent_kv_cache_id: parentKvId,
        },
        {
          onStart: (evt) => {
            if (streamControllers.get(nodeId) !== controller) return;
            set((state) => ({
              activeInferenceMode: evt.inference_mode,
              lastFallbackReason: evt.fallback_reason ?? null,
              nodes: state.nodes.map((n) =>
                n.id === nodeId
                  ? {
                      ...n,
                      data: {
                        ...n.data,
                        inference_mode: evt.inference_mode,
                        fallback_reason: evt.fallback_reason ?? null,
                        total_context_tokens: evt.total_context_tokens,
                        kv_cache_id: evt.kv_cache_id ?? null,
                        cached_prefix_tokens: evt.cached_prefix_tokens ?? 0,
                        cache_hit: Boolean(evt.cache_hit),
                        token_logprobs: [],
                        hallucination_count: 0,
                      },
                    }
                  : n
              ),
            }));
          },
          onToken: (evt) => {
            if (streamControllers.get(nodeId) !== controller || completedViaDone) return;
            pending.push(evt);
            if (frame === undefined) {
              if (typeof requestAnimationFrame === 'undefined') {
                flushTokens();
              } else {
                frame = requestAnimationFrame(flushTokens);
              }
            }
          },
          onDone: (evt) => {
            if (streamControllers.get(nodeId) !== controller) return;
            flushTokens();
            completedViaDone = true;
            set((state) => {
              const nextStreaming = { ...state.streamingNodeIds };
              delete nextStreaming[nodeId];

              return {
                streamingNodeIds: nextStreaming,
                activeInferenceMode: evt.inference_mode,
                lastFallbackReason: evt.fallback_reason ?? null,
                isDirty: true,
                nodes: state.nodes.map((n) =>
                  n.id === nodeId
                    ? {
                        ...n,
                        data: {
                          ...n.data,
                          output: evt.output,
                          metrics: evt.metrics,
                          inference_mode: evt.inference_mode,
                          fallback_reason: evt.fallback_reason ?? null,
                          total_context_tokens: evt.total_context_tokens,
                          kv_cache_id: evt.kv_cache_id ?? n.data?.kv_cache_id ?? null,
                          cached_prefix_tokens: evt.cached_prefix_tokens ?? n.data?.cached_prefix_tokens ?? 0,
                          cache_hit: evt.cache_hit ?? Boolean(n.data?.cache_hit),
                          token_logprobs: evt.token_logprobs ?? n.data?.token_logprobs ?? [],
                          hallucination_count: evt.hallucination_count ?? n.data?.hallucination_count ?? 0,
                          is_streaming: false,
                        },
                      }
                    : n
                ),
              };
            });
            void get().fetchRadixTree();
          },
        },
        controller.signal
      );

      if (streamControllers.get(nodeId) === controller) {
        if (!completedViaDone) {
          flushTokens();
          set((state) => {
            const nextStreaming = { ...state.streamingNodeIds };
            delete nextStreaming[nodeId];
            return {
              streamingNodeIds: nextStreaming,
              nodes: state.nodes.map((n) =>
                n.id === nodeId
                  ? { ...n, data: { ...n.data, is_streaming: false } }
                  : n
              ),
            };
          });
        }

        const currentState = get();
        const downstreamDiffNodes = currentState.nodes.filter(
          (n) =>
            n.type === 'diff_fork' &&
            currentState.edges.some((e) => e.source === nodeId && e.target === n.id)
        );
        for (const dn of downstreamDiffNodes) {
          await get().syncAndDiffNode(dn.id, true);
        }
      }
    } catch (err) {
      if (streamControllers.get(nodeId) !== controller) return;
      flushTokens();
      const isAbort =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');

      if (isAbort) {
        if (streamControllers.get(nodeId) === controller) {
          set((state) => {
            const nextStreaming = { ...state.streamingNodeIds };
            delete nextStreaming[nodeId];
            return {
              streamingNodeIds: nextStreaming,
              nodes: state.nodes.map((n) =>
                n.id === nodeId
                  ? { ...n, data: { ...n.data, is_streaming: false } }
                  : n
              ),
            };
          });
        }
      } else {
        const reason = err instanceof Error ? err.message : 'Inference stream failed';
        set((state) => {
          const nextStreaming = { ...state.streamingNodeIds };
          delete nextStreaming[nodeId];
          return {
            streamingNodeIds: nextStreaming,
            activeInferenceMode: 'fallback',
            lastFallbackReason: reason,
            nodes: state.nodes.map((n) => {
              if (n.id !== nodeId) return n;
              const prevMetrics = (n.data?.metrics as LLMMetrics | undefined) ?? {};
              return {
                ...n,
                data: {
                  ...n.data,
                  is_streaming: false,
                  inference_mode: 'fallback',
                  fallback_reason: reason,
                  metrics: {
                    ...prevMetrics,
                    inference_mode: 'fallback',
                    fallback_reason: reason,
                  },
                },
              };
            }),
          };
        });
      }
    } finally {
      controller.signal.removeEventListener('abort', flushTokens);
      if (frame !== undefined) cancelAnimationFrame(frame);
      resumeTemporalForStream();
      if (streamControllers.get(nodeId) === controller) {
        streamControllers.delete(nodeId);
      }
    }
  },

  runAttribution: async (nodeId) => {
    const targetNode = get().nodes.find((n) => n.id === nodeId);
    if (!targetNode || targetNode.type !== 'llm_runner') return;

    if (attributionController) {
      attributionController.abort();
    }
    const controller = new AbortController();
    attributionController = controller;
    const seq = ++latestAttributionSeq;

    set({ attributingNodeId: nodeId });

    try {
      const { workspaceId, nodes, edges, maxContextLimit } = get();
      const model = typeof targetNode.data?.model === 'string' ? targetNode.data.model : undefined;
      const temperature =
        typeof targetNode.data?.temperature === 'number' ? targetNode.data.temperature : undefined;
      const topP = typeof targetNode.data?.top_p === 'number' ? targetNode.data.top_p : undefined;

      const res = await fetch('/api/attribution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          workspace_id: workspaceId,
          target_id: nodeId,
          nodes: serializeNodes(nodes),
          edges: serializeEdges(edges),
          max_context_limit: maxContextLimit,
          model,
          temperature,
          top_p: topP,
        }),
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = (await res.json()) as AttributionResponse;
      if (seq !== latestAttributionSeq || controller.signal.aborted) return;

      setWithoutHistory((state) => {
        const nodeById = new Map(state.nodes.map((n) => [n.id, n]));

        const updatedNodes = state.nodes.map((n) => {
          const detail = data.node_attributions[n.id];
          if (detail) {
            const isMuted = Boolean(detail.muted || n.data?.muted);
            return {
              ...n,
              data: {
                ...n.data,
                attribution_score: isMuted ? 0 : detail.attribution_score,
                token_attention: isMuted ? [] : detail.token_attention,
                token_highlights: isMuted ? [] : detail.token_highlights,
              },
            };
          }

          if (n.id === nodeId) {
            const prevMetrics = (n.data?.metrics as LLMMetrics | undefined) ?? {};
            return {
              ...n,
              data: {
                ...n.data,
                inference_mode: data.inference_mode,
                fallback_reason: data.fallback_reason ?? null,
                metrics: {
                  ...prevMetrics,
                  ...data.metrics,
                  inference_mode: data.inference_mode,
                  fallback_reason: data.fallback_reason ?? null,
                },
              },
            };
          }

          return n;
        });

        const updatedEdges = state.edges.map((e) => {
          if (!Object.prototype.hasOwnProperty.call(data.edge_attributions, e.id)) {
            return e;
          }
          const srcNode = nodeById.get(e.source);
          const srcDetail = data.node_attributions[e.source];
          const sourceMuted = Boolean(srcDetail?.muted ?? srcNode?.data?.muted);
          const score = sourceMuted ? 0 : data.edge_attributions[e.id];
          return {
            ...e,
            data: {
              ...(e.data ?? {}),
              attribution_score: score,
              muted: sourceMuted,
            },
          };
        });

        return {
          nodes: updatedNodes,
          edges: updatedEdges,
          lastAttributionResult: data,
          activeInferenceMode: data.inference_mode,
          lastFallbackReason: data.fallback_reason ?? null,
        };
      });
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return;
      }
      if (seq !== latestAttributionSeq) return;
      const reason = err instanceof Error ? err.message : 'Attribution request failed';
      set({
        lastFallbackReason: reason,
      });
    } finally {
      if (attributionController === controller) {
        attributionController = null;
      }
      set((state) => ({
        attributingNodeId:
          seq === latestAttributionSeq && state.attributingNodeId === nodeId
            ? null
            : state.attributingNodeId,
      }));
    }
  },

  setTimelineOpen: (open) => {
    set({ isTimelineOpen: open });
    if (open) {
      void get().fetchTimeline(get().timelineBranchFilter);
    } else {
      set({ isPlayingTimeline: false });
    }
  },

  fetchTimeline: async (branchFilter) => {
    const seq = ++latestTimelineSeq;
    const { workspaceId, activeBranch, snapshots } = get();
    const resolvedFilter =
      branchFilter === undefined ? get().timelineBranchFilter : branchFilter;
    set({ isTimelineLoading: true, ledgerError: null });
    try {
      const params = new URLSearchParams({ workspace_id: workspaceId });
      if (resolvedFilter) params.set('branch_name', resolvedFilter);
      const res = await fetch(`/api/snapshots/timeline?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as SnapshotTimelineResponse;
      if (seq !== latestTimelineSeq) return;
      const currentTargetId = get().isTimeTraveling
        ? get().timeTravelSnapshotId
        : get().activeSnapshotId;
      const matchedIdx = currentTargetId
        ? data.timeline.findIndex((e) => e.snapshot_id === currentTargetId)
        : -1;
      const fallbackIdx = data.timeline.length > 0 ? data.timeline.length - 1 : -1;

      set({
        timelineEntries: data.timeline,
        branchSummaries: data.branches,
        timelineBranchFilter: resolvedFilter,
        timeTravelIndex: matchedIdx >= 0 ? matchedIdx : fallbackIdx,
        isTimelineLoading: false,
      });
    } catch (err) {
      if (seq !== latestTimelineSeq) return;
      // Graceful local fallback from already-loaded snapshots
      const fallback = buildLocalTimelineFallback(
        snapshots,
        activeBranch,
        workspaceId,
        resolvedFilter
      );
      const currentTargetId = get().isTimeTraveling
        ? get().timeTravelSnapshotId
        : get().activeSnapshotId;
      const matchedIdx = currentTargetId
        ? fallback.timeline.findIndex((e) => e.snapshot_id === currentTargetId)
        : -1;
      const fallbackIdx = fallback.timeline.length > 0 ? fallback.timeline.length - 1 : -1;

      set({
        timelineEntries: fallback.timeline,
        branchSummaries: fallback.branches,
        timelineBranchFilter: resolvedFilter,
        timeTravelIndex: matchedIdx >= 0 ? matchedIdx : fallbackIdx,
        isTimelineLoading: false,
        ledgerError: err instanceof Error ? err.message : 'Unable to reach timeline API',
      });
    }
  },

  setTimelineBranchFilter: async (branch) => {
    set({ isPlayingTimeline: false });
    await get().fetchTimeline(branch);
  },

  scrubToIndex: async (index) => {
    const { timelineEntries } = get();
    if (timelineEntries.length === 0) return;

    const clamped = clampScrubIndex(index, timelineEntries.length);
    const entry = timelineEntries[clamped];
    if (!entry) return;

    const seq = ++latestScrubSeq;
    indexBeforeScrub ??= get().timeTravelIndex;
    abortAllStreams();

    // Capture live working canvas once when entering time-travel preview
    const before = get();
    const buffer: LiveWorkingBuffer = before.isTimeTraveling && before.liveWorkingBuffer
      ? before.liveWorkingBuffer
      : {
          nodes: before.nodes,
          edges: before.edges,
          totalTokens: before.totalTokens,
          activeBranch: before.activeBranch,
          activeSnapshotId: before.activeSnapshotId,
          isDirty: before.isDirty,
          compileResult: before.compileResult,
          lastAttributionResult: before.lastAttributionResult,
          activeInferenceMode: before.activeInferenceMode,
          lastFallbackReason: before.lastFallbackReason,
        };

    set({
      streamingNodeIds: {},
      attributingNodeId: null,
      isLedgerLoading: ledgerRequests.cancel('canvas'),
      timeTravelIndex: clamped,
    });

    try {
      let snap = snapshotPayloadCache.get(entry.snapshot_id);
      if (!snap) {
        const res = await fetch(`/api/snapshots/${encodeURIComponent(entry.snapshot_id)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        snap = (await res.json()) as GraphSnapshot;
        if (seq !== latestScrubSeq) return;
        cacheSnapshotPayload(snap);
      }

      const hydrated = hydrateSnapshotPayload(snap);
      indexBeforeScrub = null;
      setWithoutHistory({
        liveWorkingBuffer: buffer,
        isTimeTraveling: true,
        timeTravelSnapshotId: snap.snapshot_id,
        nodes: hydrated.nodes,
        edges: hydrated.edges,
        selectedNodeId: null,
        compileResult: null,
        lastAttributionResult: null,
        totalTokens: calculateTokens(hydrated.nodes),
        activeBranch: snap.branch_name || entry.branch_name,
        activeSnapshotId: snap.snapshot_id,
        activeInferenceMode: hydrated.inferenceMode,
        lastFallbackReason: hydrated.fallbackReason,
        isDirty: false,
      });
    } catch (err) {
      if (seq !== latestScrubSeq) return;
      set({
        ...cancelScrub(),
        isPlayingTimeline: false,
        ledgerError: err instanceof Error ? err.message : 'Failed to load snapshot for scrub',
      });
    }
  },

  scrubToSnapshot: async (snapshotId) => {
    const seq = latestScrubSeq;
    set({ isTimelineOpen: true, isPlayingTimeline: false });
    if (get().timelineEntries.length === 0) {
      await get().fetchTimeline(get().timelineBranchFilter);
      if (seq !== latestScrubSeq) return;
    }
    let idx = get().timelineEntries.findIndex((e) => e.snapshot_id === snapshotId);
    if (idx < 0 && get().timelineBranchFilter !== null) {
      await get().fetchTimeline(null);
      if (seq !== latestScrubSeq) return;
      idx = get().timelineEntries.findIndex((e) => e.snapshot_id === snapshotId);
    }
    if (idx >= 0) {
      await get().scrubToIndex(idx);
    }
  },

  stepTimeline: async (delta) => {
    const { timelineEntries, timeTravelIndex, isTimeTraveling } = get();
    if (timelineEntries.length === 0) return;
    const base =
      timeTravelIndex >= 0 ? timeTravelIndex : timelineEntries.length - 1;
    const next = !isTimeTraveling && delta < 0
      ? Math.max(0, base + delta)
      : clampScrubIndex(base + delta, timelineEntries.length);
    await get().scrubToIndex(next);
  },

  setPlayingTimeline: (playing) => {
    const { timelineEntries, timeTravelIndex } = get();
    if (playing && timelineEntries.length <= 1) {
      set({ isPlayingTimeline: false });
      return;
    }
    if (playing && timeTravelIndex >= timelineEntries.length - 1) {
      // Restart playback cleanly from oldest snapshot
      void get().scrubToIndex(0);
    }
    set({ isPlayingTimeline: playing });
  },

  setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),

  returnToLive: () => {
    abortAllStreams();
    const previousIndex = cancelScrub();
    const { liveWorkingBuffer, timelineEntries } = get();
    if (!liveWorkingBuffer) {
      set({
        ...previousIndex,
        isTimeTraveling: false,
        timeTravelSnapshotId: null,
        isPlayingTimeline: false,
      });
      return;
    }
    const restoredIdx = liveWorkingBuffer.activeSnapshotId
      ? timelineEntries.findIndex(
          (e) => e.snapshot_id === liveWorkingBuffer.activeSnapshotId
        )
      : timelineEntries.length - 1;

    setWithoutHistory({
      nodes: liveWorkingBuffer.nodes,
      edges: liveWorkingBuffer.edges,
      totalTokens: liveWorkingBuffer.totalTokens,
      activeBranch: liveWorkingBuffer.activeBranch,
      activeSnapshotId: liveWorkingBuffer.activeSnapshotId,
      isDirty: liveWorkingBuffer.isDirty,
      compileResult: liveWorkingBuffer.compileResult,
      lastAttributionResult: liveWorkingBuffer.lastAttributionResult,
      activeInferenceMode: liveWorkingBuffer.activeInferenceMode,
      lastFallbackReason: liveWorkingBuffer.lastFallbackReason,
      isTimeTraveling: false,
      timeTravelSnapshotId: null,
      timeTravelIndex: restoredIdx >= 0 ? restoredIdx : timelineEntries.length - 1,
      isPlayingTimeline: false,
      liveWorkingBuffer: null,
      streamingNodeIds: {},
      attributingNodeId: null,
    });
  },

  applyTimeTravelSnapshot: () => {
    const { timeTravelSnapshotId } = get();
    if (!timeTravelSnapshotId) return;
    useGraphStore.temporal.getState().clear();
    set({
      ...cancelScrub(),
      isTimeTraveling: false,
      timeTravelSnapshotId: null,
      isPlayingTimeline: false,
      liveWorkingBuffer: null,
      isDirty: false,
      activeSnapshotId: timeTravelSnapshotId,
    });
    void get().compileGraph();
  },

  diffTimeTravelAgainstLive: async () => {
    const {
      timeTravelSnapshotId,
      liveWorkingBuffer,
      nodes,
      edges,
      maxContextLimit,
    } = get();
    if (!timeTravelSnapshotId) return;
    const targetNodes = liveWorkingBuffer ? liveWorkingBuffer.nodes : nodes;
    const targetEdges = liveWorkingBuffer ? liveWorkingBuffer.edges : edges;
    const request = ledgerRequests.begin('diff');
    set({ isLedgerLoading: true, ledgerError: null, isLedgerOpen: true, isEvalOpen: false });
    try {
      const res = await fetch('/api/snapshots/diff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base_snapshot_id: timeTravelSnapshotId,
          target_nodes: serializeNodes(targetNodes),
          target_edges: serializeEdges(targetEdges),
          max_context_limit: maxContextLimit,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const diff = (await res.json()) as SnapshotDiffResponse;
      if (!request.current()) return;
      set({
        snapshotDiff: diff,
        isLedgerLoading: request.finish(),
      });
    } catch (err) {
      if (!request.current()) return;
      set({
        isLedgerLoading: request.finish(),
        ledgerError: err instanceof Error ? err.message : 'Failed to diff scrubbed snapshot',
      });
    }
  },

  checkoutBranch: async (branchName) => {
    const { workspaceId } = get();
    const request = ledgerRequests.begin('canvas');
    set({
      ...cancelScrub(),
      isLedgerLoading: true,
      ledgerError: null,
    });
    try {
      const res = await fetch('/api/branches/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          branch_name: branchName,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const head = (await res.json()) as GraphSnapshot;
      if (!request.current()) return;
      abortAllStreams();
      cacheSnapshotPayload(head);
      useGraphStore.temporal.getState().clear();
      const hydrated = hydrateSnapshotPayload(head);
      set({
        nodes: hydrated.nodes,
        edges: hydrated.edges,
        selectedNodeId: null,
        compileResult: null,
        streamingNodeIds: {},
        attributingNodeId: null,
        lastAttributionResult: null,
        totalTokens: calculateTokens(hydrated.nodes),
        activeBranch: head.branch_name || branchName,
        activeSnapshotId: head.snapshot_id,
        activeInferenceMode: hydrated.inferenceMode,
        lastFallbackReason: hydrated.fallbackReason,
        isPlayingTimeline: false,
        isTimeTraveling: false,
        timeTravelSnapshotId: null,
        liveWorkingBuffer: null,
        isDirty: false,
      });
      await get().fetchSnapshots();
      if (!request.current()) return;
      await get().fetchTimeline(get().timelineBranchFilter);
      if (request.current()) await get().compileGraph();
    } catch (err) {
      if (!request.current()) return;
      set({
        ledgerError: err instanceof Error ? err.message : 'Failed to checkout branch',
      });
    } finally {
      if (request.current()) set({ isLedgerLoading: request.finish() });
    }
  },

  renameBranch: async (oldName, newName) => {
    const { workspaceId, activeBranch, timelineBranchFilter } = get();
    const cleanNew = newName.trim();
    if (!cleanNew) return false;
    const request = ledgerRequests.begin();
    set({ isLedgerLoading: true, ledgerError: null });
    try {
      const res = await fetch('/api/branches/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          old_name: oldName,
          new_name: cleanNew,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      snapshotPayloadCache.clear();
      set({
        activeBranch: activeBranch === oldName ? cleanNew : activeBranch,
        timelineBranchFilter:
          timelineBranchFilter === oldName ? cleanNew : timelineBranchFilter,
        isLedgerLoading: request.finish(),
      });
      await get().fetchSnapshots();
      await get().fetchTimeline(
        timelineBranchFilter === oldName ? cleanNew : timelineBranchFilter
      );
      return true;
    } catch (err) {
      set({
        isLedgerLoading: request.finish(),
        ledgerError: err instanceof Error ? err.message : 'Failed to rename branch',
      });
      return false;
    }
  },

  deleteBranch: async (branchName) => {
    const { workspaceId, activeBranch, timelineBranchFilter } = get();
    const request = ledgerRequests.begin();
    set({ isLedgerLoading: true, ledgerError: null });
    try {
      const params = new URLSearchParams({
        workspace_id: workspaceId,
        branch_name: branchName,
      });
      const res = await fetch(`/api/branches?${params.toString()}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as BranchDeleteResponse;
      snapshotPayloadCache.clear();

      const nextFilter = timelineBranchFilter === branchName ? null : timelineBranchFilter;
      const liveWasOnDeleted = get().liveWorkingBuffer?.activeBranch === branchName;
      const currentWasOnDeleted = activeBranch === branchName || liveWasOnDeleted;

      if (get().isTimeTraveling && !liveWasOnDeleted && get().activeBranch === branchName) {
        get().returnToLive();
      }

      set({
        activeBranch: currentWasOnDeleted ? data.active_branch : activeBranch,
        timelineBranchFilter: nextFilter,
        isLedgerLoading: request.finish(),
        ...(liveWasOnDeleted
          ? {
              isTimeTraveling: false,
              timeTravelSnapshotId: null,
              isPlayingTimeline: false,
              liveWorkingBuffer: null,
            }
          : {}),
      });
      await get().fetchSnapshots();
      await get().fetchTimeline(nextFilter);
      if (currentWasOnDeleted) {
        await get().checkoutBranch(data.active_branch);
      }
      return true;
    } catch (err) {
      set({
        isLedgerLoading: request.finish(),
        ledgerError: err instanceof Error ? err.message : 'Failed to delete branch',
      });
      return false;
    }
  },

  // --- Phase 5: Automated Eval & Regression Suite Actions ---

  setEvalOpen: (open) => {
    set((state) => ({
      isEvalOpen: open,
      isLedgerOpen: open ? false : state.isLedgerOpen,
    }));
    if (open) {
      void get().fetchEvalSuites();
      void get().fetchEvalRuns();
    }
  },

  selectEvalSuite: (suiteId) => set({ selectedEvalSuiteId: suiteId }),

  fetchEvalSuites: async () => {
    const { workspaceId } = get();
    const request = evalRequests.begin('suites');
    set({ isEvalLoading: true, evalError: null });
    try {
      const params = new URLSearchParams({ workspace_id: workspaceId });
      const res = await fetch(`/api/evals/suites?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as EvalSuiteListResponse;
      if (!request.current()) return;
      const { selectedEvalSuiteId } = get();
      const stillExists =
        selectedEvalSuiteId &&
        data.suites.some((s) => s.suite_id === selectedEvalSuiteId);
      set({
        evalSuites: data.suites,
        selectedEvalSuiteId: stillExists
          ? selectedEvalSuiteId
          : data.suites[0]?.suite_id ?? null,
        isEvalLoading: request.finish(),
      });
    } catch (err) {
      if (!request.current()) return;
      set({
        isEvalLoading: request.finish(),
        evalError: err instanceof Error ? err.message : 'Failed to load eval suites',
      });
    }
  },

  createEvalSuite: async (payload) => {
    const { workspaceId } = get();
    const request = evalRequests.begin();
    set({ isEvalLoading: true, evalError: null });
    try {
      const res = await fetch('/api/evals/suites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          workspace_id: payload.workspace_id || workspaceId,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const created = (await res.json()) as EvalSuite;
      set((state) => ({
        evalSuites: [created, ...state.evalSuites.filter((s) => s.suite_id !== created.suite_id)],
        selectedEvalSuiteId: created.suite_id,
        isEvalLoading: request.finish(),
      }));
      return created;
    } catch (err) {
      set({
        isEvalLoading: request.finish(),
        evalError: err instanceof Error ? err.message : 'Failed to create eval suite',
      });
      return null;
    }
  },

  updateEvalSuite: async (suiteId, payload) => {
    const request = evalRequests.begin();
    set({ isEvalLoading: true, evalError: null });
    try {
      const res = await fetch(`/api/evals/suites/${encodeURIComponent(suiteId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const updated = (await res.json()) as EvalSuite;
      set((state) => ({
        evalSuites: state.evalSuites.map((s) =>
          s.suite_id === updated.suite_id ? updated : s
        ),
        isEvalLoading: request.finish(),
      }));
      return updated;
    } catch (err) {
      set({
        isEvalLoading: request.finish(),
        evalError: err instanceof Error ? err.message : 'Failed to update eval suite',
      });
      return null;
    }
  },

  deleteEvalSuite: async (suiteId) => {
    const request = evalRequests.begin();
    set({ isEvalLoading: true, evalError: null });
    try {
      const res = await fetch(`/api/evals/suites/${encodeURIComponent(suiteId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      set((state) => {
        const remaining = state.evalSuites.filter((s) => s.suite_id !== suiteId);
        return {
          evalSuites: remaining,
          selectedEvalSuiteId:
            state.selectedEvalSuiteId === suiteId
              ? remaining[0]?.suite_id ?? null
              : state.selectedEvalSuiteId,
          isEvalLoading: request.finish(),
        };
      });
      return true;
    } catch (err) {
      set({
        isEvalLoading: request.finish(),
        evalError: err instanceof Error ? err.message : 'Failed to delete eval suite',
      });
      return false;
    }
  },

  runEvalSuite: async ({ suiteId, targets, baselineRunId, model }) => {
    const { workspaceId, nodes, edges, maxContextLimit, activeBranch } = get();
    if (!targets.length) {
      set({ evalError: 'Select at least one target to run evaluations.' });
      return null;
    }
    set({ isEvalRunning: true, evalError: null });
    try {
      const includesLive = targets.some((t) => t.kind === 'live_canvas');
      const normalizedTargets = targets.map((t) =>
        t.kind === 'live_canvas' && !t.branch_name
          ? { ...t, branch_name: activeBranch }
          : t
      );
      const res = await fetch('/api/evals/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          suite_id: suiteId,
          targets: normalizedTargets,
          live_nodes: includesLive ? serializeNodes(nodes) : null,
          live_edges: includesLive ? serializeEdges(edges) : null,
          max_context_limit: maxContextLimit,
          model: model ?? null,
          baseline_run_id: baselineRunId ?? null,
        }),
      });
      if (!res.ok) {
        const detail = await res.text();
        throw new Error(detail || `HTTP ${res.status}`);
      }
      const run = (await res.json()) as EvalRun;
      const summary: EvalRunSummary = {
        run_id: run.run_id,
        workspace_id: run.workspace_id,
        suite_id: run.suite_id,
        suite_name: run.suite_name,
        baseline_run_id: run.baseline_run_id,
        target_count: run.targets.length,
        overall_pass_rate: run.overall_pass_rate,
        overall_avg_score: run.overall_avg_score,
        passed_count: run.passed_count,
        failed_count: run.failed_count,
        total_cells: run.total_cells,
        inference_mode: run.inference_mode,
        created_at: run.created_at,
      };
      set((state) => ({
        activeEvalRun: run,
        evalRuns: [summary, ...state.evalRuns.filter((r) => r.run_id !== run.run_id)],
        evalRunsTotalCount: state.evalRunsTotalCount + (state.evalRuns.some((r) => r.run_id === run.run_id) ? 0 : 1),
        activeInferenceMode: run.inference_mode,
        isEvalRunning: false,
      }));
      if (baselineRunId) {
        await get().compareEvalRuns(baselineRunId, run.run_id);
      }
      return run;
    } catch (err) {
      set({
        isEvalRunning: false,
        evalError: err instanceof Error ? err.message : 'Eval run failed',
      });
      return null;
    }
  },

  fetchEvalRuns: async (suiteId, options) => {
    const seq = ++latestEvalRunsSeq;
    const { workspaceId } = get();
    const limit = options?.limit ?? 50;
    const offset = options?.offset ?? 0;
    const append = Boolean(options?.append);
    try {
      const params = new URLSearchParams({
        workspace_id: workspaceId,
        limit: String(limit),
        offset: String(offset),
      });
      if (suiteId) params.set('suite_id', suiteId);
      const res = await fetch(`/api/evals/runs?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as EvalRunListResponse;
      if (seq !== latestEvalRunsSeq) return;
      set((state) => {
        if (!append) {
          return {
            evalRuns: data.runs,
            evalRunsTotalCount: data.total_count ?? data.runs.length,
          };
        }
        const seen = new Set(state.evalRuns.map((r) => r.run_id));
        const merged = [...state.evalRuns, ...data.runs.filter((r) => !seen.has(r.run_id))];
        return {
          evalRuns: merged,
          evalRunsTotalCount: data.total_count ?? merged.length,
        };
      });
    } catch (err) {
      if (seq !== latestEvalRunsSeq) return;
      set({
        evalError: err instanceof Error ? err.message : 'Failed to load eval run history',
      });
    }
  },

  loadEvalRun: async (runId) => {
    const request = evalRequests.begin('run');
    set({ isEvalLoading: true, evalError: null });
    try {
      const res = await fetch(`/api/evals/runs/${encodeURIComponent(runId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const run = (await res.json()) as EvalRun;
      if (!request.current()) return;
      set({ activeEvalRun: run, isEvalLoading: request.finish() });
    } catch (err) {
      if (!request.current()) return;
      set({
        isEvalLoading: request.finish(),
        evalError: err instanceof Error ? err.message : 'Failed to load eval run',
      });
    }
  },

  deleteEvalRun: async (runId) => {
    const request = evalRequests.begin();
    set({ isEvalLoading: true, evalError: null });
    try {
      const res = await fetch(`/api/evals/runs/${encodeURIComponent(runId)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      set((state) => ({
        evalRuns: state.evalRuns.filter((r) => r.run_id !== runId),
        evalRunsTotalCount: Math.max(0, state.evalRunsTotalCount - 1),
        activeEvalRun:
          state.activeEvalRun?.run_id === runId ? null : state.activeEvalRun,
        evalComparison:
          state.evalComparison?.baseline_run_id === runId ||
          state.evalComparison?.candidate_run_id === runId
            ? null
            : state.evalComparison,
        isEvalLoading: request.finish(),
      }));
      return true;
    } catch (err) {
      set({
        isEvalLoading: request.finish(),
        evalError: err instanceof Error ? err.message : 'Failed to delete eval run',
      });
      return false;
    }
  },

  compareEvalRuns: async (baselineRunId, candidateRunId) => {
    const request = evalRequests.begin('comparison');
    set({ isEvalLoading: true, evalError: null });
    try {
      const res = await fetch('/api/evals/compare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseline_run_id: baselineRunId,
          candidate_run_id: candidateRunId,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const comparison = (await res.json()) as EvalRunCompareResponse;
      if (!request.current()) return;
      set({ evalComparison: comparison, evalGateResult: null, isEvalLoading: request.finish() });
    } catch (err) {
      if (!request.current()) return;
      set({
        isEvalLoading: request.finish(),
        evalError: err instanceof Error ? err.message : 'Failed to compare eval runs',
      });
    }
  },

  clearEvalComparison: () => set({
    evalComparison: null,
    evalGateResult: null,
    isEvalLoading: evalRequests.cancel('comparison'),
  }),

  duplicateEvalSuite: async (suiteId, newName) => {
    const request = evalRequests.begin();
    set({ isEvalLoading: true, evalError: null });
    try {
      const res = await fetch(`/api/evals/suites/${encodeURIComponent(suiteId)}/duplicate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ new_name: newName ?? null }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const cloned = (await res.json()) as EvalSuite;
      set((state) => ({
        evalSuites: [cloned, ...state.evalSuites],
        selectedEvalSuiteId: cloned.suite_id,
        isEvalLoading: request.finish(),
      }));
      return cloned;
    } catch (err) {
      set({
        isEvalLoading: request.finish(),
        evalError: err instanceof Error ? err.message : 'Failed to duplicate eval suite',
      });
      return null;
    }
  },

  validateEvalSuiteDraft: async (name, cases) => {
    set({ evalError: null });
    try {
      const sanitizedCases: EvalTestCase[] = cases.map((c) => ({
        ...c,
        assertions: c.assertions.map((a: EvalAssertion) => ({ ...a })),
      }));
      const res = await fetch('/api/evals/suites/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, cases: sanitizedCases }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const report = (await res.json()) as EvalSuiteValidationResponse;
      set({ evalValidation: report });
      return report;
    } catch (err) {
      set({
        evalError: err instanceof Error ? err.message : 'Failed to validate eval suite',
      });
      return null;
    }
  },

  fetchEvalSuiteStats: async (suiteId) => {
    const seq = ++latestEvalStatsSeq;
    try {
      const res = await fetch(`/api/evals/suites/${encodeURIComponent(suiteId)}/stats`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const stats = (await res.json()) as EvalSuiteStatsResponse;
      if (seq !== latestEvalStatsSeq) return;
      set({ evalSuiteStats: stats });
    } catch (err) {
      if (seq !== latestEvalStatsSeq) return;
      set({
        evalError: err instanceof Error ? err.message : 'Failed to fetch suite stats',
      });
    }
  },

  exportEvalRun: async (runId, format) => {
    try {
      const params = new URLSearchParams({ format });
      const res = await fetch(`/api/evals/runs/${encodeURIComponent(runId)}/export?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      set({
        evalError: err instanceof Error ? err.message : `Failed to export eval run (${format})`,
      });
      return null;
    }
  },

  evaluateRegressionGate: async ({
    baselineRunId,
    candidateRunId,
    maxRegressed = 0,
    minPassRate = 0,
    minAvgScore = 0,
  }) => {
    const request = evalRequests.begin('comparison');
    set({ isEvalLoading: true, evalError: null });
    try {
      const res = await fetch('/api/evals/compare/gate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseline_run_id: baselineRunId,
          candidate_run_id: candidateRunId,
          max_regressed: maxRegressed,
          min_pass_rate: minPassRate,
          min_avg_score: minAvgScore,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const gate = (await res.json()) as EvalRegressionGateResponse;
      if (!request.current()) return null;
      set({
        evalGateResult: gate,
        evalComparison: gate.comparison,
        isEvalLoading: request.finish(),
      });
      return gate;
    } catch (err) {
      if (!request.current()) return null;
      set({
        isEvalLoading: request.finish(),
        evalError: err instanceof Error ? err.message : 'Failed to evaluate regression gate',
      });
      return null;
    }
  },

  setTheme: (theme) => {
    if (typeof window !== 'undefined') {
      try {
        window.localStorage?.setItem('loom-theme', theme);
      } catch {
        // ignore storage errors
      }
      document.documentElement.dataset.theme = theme;
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
    set({ theme });
  },
  toggleTheme: () => {
    const next = get().theme === 'dark' ? 'light' : 'dark';
    get().setTheme(next);
  },
  setViewMode: (mode) => set({ viewMode: mode }),
  setTilt3d: (enabled) => set({ tilt3d: enabled }),
  setHeatmapPalette: (palette) => set({ heatmapPalette: palette }),

  fetchRadixTree: async () => {
    const seq = ++latestRadixSeq;
    set({ isRadixLoading: true });
    try {
      const res = await fetch('/api/radix/tree');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const tree = (await res.json()) as RadixTreeResponse;
      if (seq !== latestRadixSeq) return;
      set({ radixTree: tree, isRadixLoading: false });
    } catch {
      if (seq !== latestRadixSeq) return;
      set({ isRadixLoading: false });
    }
  },

  pruneRadixNode: async (nodeId) => {
    try {
      const res = await fetch(`/api/radix/nodes/${encodeURIComponent(nodeId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) return false;
      await get().fetchRadixTree();
      return true;
    } catch {
      return false;
    }
  },

  clearRadixCache: async () => {
    try {
      const res = await fetch('/api/radix/clear', { method: 'POST' });
      if (!res.ok) return;
      const tree = (await res.json()) as RadixTreeResponse;
      set({ radixTree: tree });
    } catch {
      // ignore offline clear failure
    }
  },

  pruneHallucinatedTokens: (nodeId) => {
    const target = get().nodes.find((n) => n.id === nodeId);
    if (!target) return 0;
    const rawTokens = (target.data?.token_logprobs as TokenLogprobItem[] | undefined) ?? [];
    if (rawTokens.length === 0) return 0;
    const { keptTokens, prunedText, removedCount } = pruneHallucinatedTokenList(rawTokens);
    if (removedCount === 0) return 0;
    set((state) => ({
      isDirty: true,
      nodes: state.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              data: {
                ...n.data,
                output: prunedText,
                token_logprobs: keptTokens,
                hallucination_count: 0,
                pruned_token_count: Number(n.data?.pruned_token_count ?? 0) + removedCount,
              },
            }
          : n
      ),
    }));
    return removedCount;
  },
    }),
    {
      partialize: (state) => ({
        nodes: state.nodes,
        edges: state.edges,
      }),
      equality: (past, current) =>
        past.nodes === current.nodes && past.edges === current.edges,
      limit: 50,
    }
  )
);
