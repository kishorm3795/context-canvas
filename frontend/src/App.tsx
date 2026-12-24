import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  BackgroundVariant,
  type NodeTypes,
  type EdgeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { useGraphStore } from './store/useGraphStore';
import { SystemNode } from './components/canvas/SystemNode';
import { ContextNode } from './components/canvas/ContextNode';
import { MemoryNode } from './components/canvas/MemoryNode';
import { PromptNode } from './components/canvas/PromptNode';
import { LLMNode } from './components/canvas/LLMNode';
import { DiffForkNode } from './components/canvas/DiffForkNode';
import { GlowingEdge } from './components/canvas/GlowingEdge';
import { HeaderBar } from './components/hud/HeaderBar';
import { TimeTravelBar } from './components/hud/TimeTravelBar';
import { CanvasToolbar } from './components/hud/CanvasToolbar';
import { ErrorBoundary } from './components/hud/ErrorBoundary';
import { InspectorDrawer } from './components/hud/InspectorDrawer';

const LedgerDrawer = lazy(() =>
  import('./components/hud/LedgerDrawer').then((m) => ({ default: m.LedgerDrawer }))
);
const EvalDrawer = lazy(() =>
  import('./components/hud/EvalDrawer').then((m) => ({ default: m.EvalDrawer }))
);

export const App: React.FC = () => {
  const nodes = useGraphStore((s) => s.nodes);
  const edges = useGraphStore((s) => s.edges);
  const onNodesChange = useGraphStore((s) => s.onNodesChange);
  const onEdgesChange = useGraphStore((s) => s.onEdgesChange);
  const onConnect = useGraphStore((s) => s.onConnect);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const fetchSnapshots = useGraphStore((s) => s.fetchSnapshots);
  const fetchTimeline = useGraphStore((s) => s.fetchTimeline);
  const fetchEvalSuites = useGraphStore((s) => s.fetchEvalSuites);
  const fetchEvalRuns = useGraphStore((s) => s.fetchEvalRuns);
  const isTimeTraveling = useGraphStore((s) => s.isTimeTraveling);
  const isLedgerOpen = useGraphStore((s) => s.isLedgerOpen);
  const isEvalOpen = useGraphStore((s) => s.isEvalOpen);
  const [hasOpenedLedger, setHasOpenedLedger] = useState(false);
  const [hasOpenedEval, setHasOpenedEval] = useState(false);

  useEffect(() => {
    if (isLedgerOpen) setHasOpenedLedger(true);
  }, [isLedgerOpen]);

  useEffect(() => {
    if (isEvalOpen) setHasOpenedEval(true);
  }, [isEvalOpen]);

  useEffect(() => {
    void fetchSnapshots();
    void fetchTimeline();
    void fetchEvalSuites();
    void fetchEvalRuns();
  }, [fetchSnapshots, fetchTimeline, fetchEvalSuites, fetchEvalRuns]);

  const nodeTypes: NodeTypes = useMemo(
    () => ({
      system: SystemNode,
      context_chunk: ContextNode,
      memory_state: MemoryNode,
      prompt_query: PromptNode,
      llm_runner: LLMNode,
      diff_fork: DiffForkNode,
    }),
    []
  );

  const edgeTypes: EdgeTypes = useMemo(
    () => ({
      glowing: GlowingEdge,
    }),
    []
  );

  return (
    <div className="w-screen h-screen flex flex-col bg-canvas-void overflow-hidden select-none">
      <HeaderBar />

      <main className="flex-1 relative w-full h-full">
        <ErrorBoundary scope="Canvas">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodeClick={(_, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            minZoom={0.2}
            maxZoom={2.0}
            defaultEdgeOptions={{ type: 'glowing' }}
            proOptions={{ hideAttribution: true }}
          >
            <Background
              color="#222738"
              gap={24}
              size={1.2}
              variant={BackgroundVariant.Dots}
            />
            <Controls position="top-left" showInteractive={false} />
            <MiniMap
              position="bottom-right"
              nodeColor={(node) => {
                if (node.type === 'system') return '#10B981';
                if (node.type === 'context_chunk') return '#F59E0B';
                if (node.type === 'memory_state') return '#38BDF8';
                if (node.type === 'prompt_query') return '#00F0FF';
                if (node.type === 'llm_runner') return '#A855F7';
                if (node.type === 'diff_fork') return '#D946EF';
                return '#64748B';
              }}
              maskColor="rgba(8, 9, 13, 0.85)"
              className="!bg-slate-950/80 !border-white/10 !rounded-lg overflow-hidden !m-4"
            />
          </ReactFlow>
        </ErrorBoundary>

        {isTimeTraveling && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 ring-2 ring-inset ring-amber-400/40"
          />
        )}

        <TimeTravelBar />
        <CanvasToolbar />
        <ErrorBoundary scope="Drawer">
          <Suspense fallback={null}>
            {(hasOpenedLedger || isLedgerOpen) && <LedgerDrawer />}
            {(hasOpenedEval || isEvalOpen) && <EvalDrawer />}
          </Suspense>
        </ErrorBoundary>
        <InspectorDrawer />
      </main>
    </div>
  );
};

export default App;
