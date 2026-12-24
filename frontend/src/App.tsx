import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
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

gsap.registerPlugin(useGSAP);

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
const SpatialScene3D = lazy(() =>
  import('./components/canvas/SpatialScene3D').then((m) => ({ default: m.SpatialScene3D }))
);

export const App: React.FC = () => {
  const rootRef = useRef<HTMLDivElement>(null);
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
  const fetchRadixTree = useGraphStore((s) => s.fetchRadixTree);
  const isTimeTraveling = useGraphStore((s) => s.isTimeTraveling);
  const isLedgerOpen = useGraphStore((s) => s.isLedgerOpen);
  const isEvalOpen = useGraphStore((s) => s.isEvalOpen);
  const viewMode = useGraphStore((s) => s.viewMode);
  const tilt3d = useGraphStore((s) => s.tilt3d);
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
    void fetchRadixTree();
  }, [fetchSnapshots, fetchTimeline, fetchEvalSuites, fetchEvalRuns, fetchRadixTree]);

  // Global Zundo Undo/Redo shortcuts (ignores inputs/textareas/selects)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        useGraphStore.temporal.getState().undo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        useGraphStore.temporal.getState().redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        // Keep rest state immediately legible (no blank flash on slow frames)
        const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
        tl.from('.gsap-header', {
          y: -10,
          opacity: 0.85,
          duration: 0.35,
          clearProps: 'transform,opacity',
        })
          .from(
            '.gsap-toolbar',
            {
              x: -12,
              opacity: 0.85,
              duration: 0.35,
              clearProps: 'transform,opacity',
            },
            0.05
          )
          .from(
            '.gsap-inspector',
            {
              y: 12,
              opacity: 0.85,
              duration: 0.35,
              clearProps: 'transform,opacity',
            },
            0.08
          );
      });
      return () => mm.revert();
    },
    { scope: rootRef }
  );

  return (
    <div
      ref={rootRef}
      className="w-screen h-screen flex flex-col loom-canvas-backdrop overflow-hidden select-none relative"
    >
      {/* Subtle architectural noise & vignette layers (creative-ui-aesthetics / craft.md) */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 loom-grain-overlay" />
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 loom-vignette" />

      <HeaderBar />

      <main className="flex-1 relative w-full h-full z-10 overflow-hidden">
        {viewMode === '3d' ? (
          <ErrorBoundary scope="3D Spatial View">
            <Suspense
              fallback={
                <div className="w-full h-full flex items-center justify-center bg-[#08090D] text-xs font-mono text-cyan-300">
                  Initializing WebGL 3D Spatial Canvas...
                </div>
              }
            >
              <SpatialScene3D />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <ErrorBoundary scope="Canvas">
            <div
              className="w-full h-full transition-transform duration-500 ease-out"
              style={
                tilt3d
                  ? {
                      transform: 'perspective(1400px) rotateX(14deg) scale(0.94)',
                      transformOrigin: '50% 45%',
                    }
                  : undefined
              }
            >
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
                  color="rgba(148, 163, 184, 0.14)"
                  gap={26}
                  size={1.25}
                  variant={BackgroundVariant.Dots}
                />
                <Controls position="top-left" showInteractive={false} />
                <MiniMap
                  position="bottom-right"
                  nodeColor={(node) => {
                    if (node.type === 'system') return '#00FF9D';
                    if (node.type === 'context_chunk') return '#FFB800';
                    if (node.type === 'memory_state') return '#38BDF8';
                    if (node.type === 'prompt_query') return '#00F0FF';
                    if (node.type === 'llm_runner') return '#A855F7';
                    if (node.type === 'diff_fork') return '#D946EF';
                    return '#64748B';
                  }}
                  maskColor="rgba(6, 8, 13, 0.80)"
                  className="!m-4 overflow-hidden"
                />
              </ReactFlow>
            </div>
          </ErrorBoundary>
        )}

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
