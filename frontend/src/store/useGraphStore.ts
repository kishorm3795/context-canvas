import { create } from 'zustand';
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
  CompileResult,
  DiffResponse,
  GraphSnapshot,
  InferenceMode,
  LLMMetrics,
  NodeTypeString,
  SnapshotDiffResponse,
  SnapshotSummary,
} from '../types/graph';
import {
  computeLocalDiff,
  estimateTokenCount,
  resolveDiffInputs,
} from '../utils/contextMath';
import { streamInference } from '../utils/streamClient';

const streamControllers = new Map<string, AbortController>();

function abortAllStreams(): void {
  for (const controller of streamControllers.values()) {
    controller.abort();
  }
  streamControllers.clear();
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
  branches: string[];
  isLedgerOpen: boolean;
  isLedgerLoading: boolean;
  ledgerError: string | null;
  snapshotDiff: SnapshotDiffResponse | null;

  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  setSelectedNodeId: (id: string | null) => void;
  toggleMute: (nodeId: string) => void;
  updateNodeData: (nodeId: string, dataPatch: Record<string, unknown>) => void;
  compileGraph: () => Promise<void>;
  resetGraph: () => void;

  // Phase 2: Node Creation, Fork & Diff Actions
  addNode: (type: NodeTypeString, position?: { x: number; y: number }) => string;
  deleteNode: (nodeId: string) => void;
  forkNode: (nodeId: string) => Promise<void>;
  syncAndDiffNode: (nodeId: string, forceSyncUpstream?: boolean) => Promise<void>;
  swapDiffBranches: (nodeId: string) => Promise<void>;
  spawnDiffNodeFromSnapshot: (diff: SnapshotDiffResponse, baseText: string, targetText: string) => void;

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
}

const INITIAL_NODES: Node[] = [
  {
    id: 'node_sys_1',
    type: 'system',
    position: { x: 60, y: 80 },
    data: {
      title: 'Compliance Persona',
      content:
        'You are an automated regulatory compliance audit assistant. Provide concise, legally binding summaries citing specific circulars.',
      token_count: 28,
      pinned: true,
    },
  },
  {
    id: 'node_ctx_1',
    type: 'context_chunk',
    position: { x: 60, y: 280 },
    data: {
      title: 'RBI Circular §4.2',
      content:
        'Entities must report cyber security incidents to the CERT-In and RBI within 6 hours of detection.',
      token_count: 48,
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
    position: { x: 60, y: 520 },
    data: {
      title: 'Incident Reporting Query',
      content:
        'What is the mandatory timeframe for reporting cybersecurity incidents under RBI guidelines?',
      token_count: 22,
    },
  },
  {
    id: 'node_llm_1',
    type: 'llm_runner',
    position: { x: 560, y: 260 },
    data: {
      title: 'Runner A (Primary)',
      model: 'llama3.2:1b',
      temperature: 0.2,
      total_context_tokens: 98,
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

export const useGraphStore = create<GraphState>((set, get) => ({
  nodes: INITIAL_NODES,
  edges: INITIAL_EDGES,
  selectedNodeId: null,
  isCompiling: false,
  compileResult: null,
  totalTokens: calculateTokens(INITIAL_NODES),
  maxContextLimit: 8192,

  workspaceId: 'ws_01',
  activeBranch: 'main',
  activeSnapshotId: 'snap_004',
  isDirty: false,
  snapshots: [],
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

  onNodesChange: (changes) => {
    const structuralChange = changes.some(
      (c) => c.type === 'remove' || c.type === 'add' || (c.type === 'position' && c.dragging === false)
    );
    set((state) => {
      const nextNodes = applyNodeChanges(changes, state.nodes);
      return {
        nodes: nextNodes,
        totalTokens: calculateTokens(nextNodes),
        isDirty: structuralChange ? true : state.isDirty,
      };
    });
  },

  onEdgesChange: (changes) => {
    const structuralChange = changes.some((c) => c.type === 'remove' || c.type === 'add');
    set((state) => ({
      edges: applyEdgeChanges(changes, state.edges),
      isDirty: structuralChange ? true : state.isDirty,
    }));
  },

  onConnect: (connection: Connection) => {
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

      if (res.ok) {
        const result: CompileResult = await res.json();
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
          totalTokens: calculateTokens(nodes),
          isCompiling: false,
        });
      }
    } catch {
      set({
        totalTokens: calculateTokens(nodes),
        isCompiling: false,
      });
    }
  },

  resetGraph: () => {
    abortAllStreams();
    set({
      nodes: INITIAL_NODES,
      edges: INITIAL_EDGES,
      selectedNodeId: null,
      compileResult: null,
      totalTokens: calculateTokens(INITIAL_NODES),
      activeBranch: 'main',
      activeSnapshotId: 'snap_004',
      isDirty: false,
      snapshotDiff: null,
      streamingNodeIds: {},
      attributingNodeId: null,
      lastAttributionResult: null,
      activeInferenceMode: null,
      lastFallbackReason: null,
    });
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
          ...sourceNode.data,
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
        data: { ...(e.data ?? {}), branch: 'b' },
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
        ...sourceNode.data,
        title: `${baseTitle} (Fork)`,
      },
    };

    const outgoing = edges.filter((e) => e.source === sourceNode.id);
    const clonedOutEdges: Edge[] = outgoing.map((e) => ({
      ...e,
      id: makeNodeId('e_fork'),
      source: cloneId,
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

    const diff = await requestTextDiff(textA, textB, diffMode);

    set((state) => ({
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
    const newNode: Node = {
      id: diffId,
      type: 'diff_fork',
      position: { x: 960, y: 220 },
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

  setLedgerOpen: (open) => {
    set({ isLedgerOpen: open });
    if (open) {
      void get().fetchSnapshots();
    }
  },

  fetchSnapshots: async (branchFilter = null) => {
    const { workspaceId } = get();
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
      set({
        snapshots: data.snapshots,
        branches: data.branches,
        isLedgerLoading: false,
      });
    } catch (err) {
      set({
        isLedgerLoading: false,
        ledgerError: err instanceof Error ? err.message : 'Unable to reach SQLite ledger API',
      });
    }
  },

  saveSnapshot: async (commitMessage = '', label = '') => {
    const { workspaceId, activeSnapshotId, activeBranch, nodes, edges } = get();
    set({ isLedgerLoading: true, ledgerError: null });
    try {
      const res = await fetch('/api/snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace_id: workspaceId,
          parent_id: activeSnapshotId,
          branch_name: activeBranch,
          label: label || `${activeBranch} checkpoint`,
          commit_message: commitMessage || `Snapshot on ${activeBranch}`,
          nodes: serializeNodes(nodes),
          edges: serializeEdges(edges),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const saved = (await res.json()) as GraphSnapshot;
      set({
        activeSnapshotId: saved.snapshot_id,
        isDirty: false,
        isLedgerLoading: false,
      });
      await get().fetchSnapshots();
      return saved;
    } catch (err) {
      set({
        isLedgerLoading: false,
        ledgerError: err instanceof Error ? err.message : 'Failed to save snapshot',
      });
      return null;
    }
  },

  loadSnapshot: async (snapshotId) => {
    abortAllStreams();
    set({
      isLedgerLoading: true,
      ledgerError: null,
      streamingNodeIds: {},
      attributingNodeId: null,
      lastAttributionResult: null,
      activeInferenceMode: null,
      lastFallbackReason: null,
    });
    try {
      const res = await fetch(`/api/snapshots/${encodeURIComponent(snapshotId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const snap = (await res.json()) as GraphSnapshot;

      const hydratedNodes: Node[] = snap.nodes.map((n) => ({
        id: n.id,
        type: n.type,
        position: n.position,
        data:
          n.type === 'llm_runner'
            ? { ...n.data, is_streaming: false }
            : n.data,
      }));
      const hydratedEdges: Edge[] = snap.edges.map((e) => ({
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

      set({
        nodes: hydratedNodes,
        edges: hydratedEdges,
        selectedNodeId: null,
        compileResult: null,
        totalTokens: calculateTokens(hydratedNodes),
        activeBranch: snap.branch_name || 'main',
        activeSnapshotId: snap.snapshot_id,
        isDirty: false,
        isLedgerLoading: false,
      });
      await get().compileGraph();
    } catch (err) {
      set({
        isLedgerLoading: false,
        ledgerError: err instanceof Error ? err.message : 'Failed to load snapshot',
      });
    }
  },

  forkSnapshotBranch: async (snapshotId, branchName, commitMessage) => {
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
      set({
        activeBranch: forked.branch_name || branchName,
        activeSnapshotId: forked.snapshot_id,
        isDirty: false,
        isLedgerLoading: false,
      });
      await get().loadSnapshot(forked.snapshot_id);
      await get().fetchSnapshots();
    } catch (err) {
      set({
        isLedgerLoading: false,
        ledgerError: err instanceof Error ? err.message : 'Failed to fork snapshot branch',
      });
    }
  },

  deleteSnapshot: async (snapshotId) => {
    set({ isLedgerLoading: true, ledgerError: null });
    try {
      const res = await fetch(`/api/snapshots/${encodeURIComponent(snapshotId)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (get().activeSnapshotId === snapshotId) {
        set({ activeSnapshotId: null });
      }
      await get().fetchSnapshots();
    } catch (err) {
      set({
        isLedgerLoading: false,
        ledgerError: err instanceof Error ? err.message : 'Failed to delete snapshot',
      });
    }
  },

  diffSnapshotAgainstLive: async (baseSnapshotId) => {
    const { nodes, edges, maxContextLimit } = get();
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
      set({
        snapshotDiff: diff,
        isLedgerLoading: false,
      });
    } catch (err) {
      set({
        isLedgerLoading: false,
        ledgerError: err instanceof Error ? err.message : 'Failed to compute snapshot diff',
      });
    }
  },

  clearSnapshotDiff: () => set({ snapshotDiff: null }),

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

    const { nodes, edges, maxContextLimit, workspaceId } = get();
    const model = typeof targetNode.data?.model === 'string' ? targetNode.data.model : undefined;
    const temperature =
      typeof targetNode.data?.temperature === 'number' ? targetNode.data.temperature : undefined;
    const topP = typeof targetNode.data?.top_p === 'number' ? targetNode.data.top_p : undefined;

    let completedViaDone = false;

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
                      },
                    }
                  : n
              ),
            }));
          },
          onToken: (evt) => {
            if (streamControllers.get(nodeId) !== controller) return;
            set((state) => ({
              activeInferenceMode: evt.inference_mode,
              nodes: state.nodes.map((n) =>
                n.id === nodeId
                  ? {
                      ...n,
                      data: {
                        ...n.data,
                        output: `${String(n.data?.output ?? '')}${evt.token}`,
                        inference_mode: evt.inference_mode,
                      },
                    }
                  : n
              ),
            }));
          },
          onDone: (evt) => {
            if (streamControllers.get(nodeId) !== controller) return;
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
                          is_streaming: false,
                        },
                      }
                    : n
                ),
              };
            });
          },
        },
        controller.signal
      );

      if (streamControllers.get(nodeId) === controller) {
        if (!completedViaDone) {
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
      if (streamControllers.get(nodeId) === controller) {
        streamControllers.delete(nodeId);
      }
    }
  },

  runAttribution: async (nodeId) => {
    const targetNode = get().nodes.find((n) => n.id === nodeId);
    if (!targetNode || targetNode.type !== 'llm_runner') return;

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

      set((state) => {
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
      const reason = err instanceof Error ? err.message : 'Attribution request failed';
      set({
        lastFallbackReason: reason,
      });
    } finally {
      set((state) => ({
        attributingNodeId: state.attributingNodeId === nodeId ? null : state.attributingNodeId,
      }));
    }
  },
}));
