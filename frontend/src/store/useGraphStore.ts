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
import type { CompileResult } from '../types/graph';
import { estimateTokenCount } from '../utils/contextMath';

export interface GraphState {
  nodes: Node[];
  edges: Edge[];
  selectedNodeId: string | null;
  isCompiling: boolean;
  compileResult: CompileResult | null;
  totalTokens: number;
  maxContextLimit: number;
  workspaceId: string;
  activeBranch: string;
  activeSnapshotId: string | null;
  isDirty: boolean;

  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  setSelectedNodeId: (id: string | null) => void;
  toggleMute: (nodeId: string) => void;
  updateNodeData: (nodeId: string, dataPatch: Record<string, unknown>) => void;
  compileGraph: () => Promise<void>;
  resetGraph: () => void;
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
  },

  setSelectedNodeId: (id) => set({ selectedNodeId: id }),

  toggleMute: (nodeId) => {
    set((state) => {
      const updatedNodes = state.nodes.map((node) => {
        if (node.id === nodeId) {
          return {
            ...node,
            data: {
              ...node.data,
              muted: !node.data.muted,
            },
          };
        }
        return node;
      });

      return {
        nodes: updatedNodes,
        totalTokens: calculateTokens(updatedNodes),
        isDirty: true,
      };
    });
  },

  updateNodeData: (nodeId, dataPatch) => {
    set((state) => {
      const updatedNodes = state.nodes.map((node) => {
        if (node.id !== nodeId) return node;

        const nextData: Record<string, unknown> = {
          ...node.data,
          ...dataPatch,
        };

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
    set({
      nodes: INITIAL_NODES,
      edges: INITIAL_EDGES,
      selectedNodeId: null,
      compileResult: null,
      totalTokens: calculateTokens(INITIAL_NODES),
      activeBranch: 'main',
      activeSnapshotId: 'snap_004',
      isDirty: false,
    });
  },
}));
