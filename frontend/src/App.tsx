import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  MiniMap,
  BackgroundVariant,
  useReactFlow,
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
import { HomepageDemoOverlay, LiveInteractiveTourHud } from './components/hud/HomepageDemoOverlay';
import { QuickAskBar } from './components/hud/QuickAskBar';

const LedgerDrawer = lazy(() =>
  import('./components/hud/LedgerDrawer').then((m) => ({ default: m.LedgerDrawer }))
);
const EvalDrawer = lazy(() =>
  import('./components/hud/EvalDrawer').then((m) => ({ default: m.EvalDrawer }))
);
const SpatialScene3D = lazy(() =>
  import('./components/canvas/SpatialScene3D').then((m) => ({ default: m.SpatialScene3D }))
);

const FlowCanvas: React.FC<{
  nodeTypes: NodeTypes;
  edgeTypes: EdgeTypes;
}> = ({ nodeTypes, edgeTypes }) => {
  const nodes = useGraphStore((s) => s.nodes);
  const edges = useGraphStore((s) => s.edges);
  const onNodesChange = useGraphStore((s) => s.onNodesChange);
  const onEdgesChange = useGraphStore((s) => s.onEdgesChange);
  const onConnect = useGraphStore((s) => s.onConnect);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const theme = useGraphStore((s) => s.theme);
  const { fitView } = useReactFlow();

  const handleAutoArrange = useCallback(() => {
    const currentNodes = useGraphStore.getState().nodes;
    if (currentNodes.length === 0) return;

    const colInputs = currentNodes.filter(
      (n) =>
        n.type === 'system' ||
        n.type === 'context_chunk' ||
        n.type === 'memory_state' ||
        n.type === 'prompt_query'
    );
    const colRunners = currentNodes.filter((n) => n.type === 'llm_runner');
    const colDiffs = currentNodes.filter((n) => n.type === 'diff_fork');

    const orderPriority: Record<string, number> = {
      system: 0,
      context_chunk: 1,
      memory_state: 2,
      prompt_query: 3,
    };
    colInputs.sort((a, b) => (orderPriority[a.type ?? ''] ?? 9) - (orderPriority[b.type ?? ''] ?? 9));

    const positionMap = new Map<string, { x: number; y: number }>();

    let yCursor = 40;
    for (const node of colInputs) {
      positionMap.set(node.id, { x: 80, y: yCursor });
      const hasHighlights =
        node.type === 'context_chunk' &&
        Array.isArray(node.data?.token_highlights) &&
        node.data.token_highlights.length > 0;
      yCursor += node.type === 'context_chunk' ? (hasHighlights ? 340 : 285) : 220;
    }

    const runnerSpan = Math.max(1, colRunners.length);
    const runnerStartY = Math.max(80, (yCursor - runnerSpan * 390) / 2);
    colRunners.forEach((node, idx) => {
      positionMap.set(node.id, { x: 560, y: runnerStartY + idx * 410 });
    });

    const diffStartY = Math.max(100, runnerStartY + 40);
    colDiffs.forEach((node, idx) => {
      positionMap.set(node.id, { x: 1080, y: diffStartY + idx * 430 });
    });

    useGraphStore.setState((state) => ({
      nodes: state.nodes.map((n) => {
        const nextPos = positionMap.get(n.id);
        return nextPos ? { ...n, position: nextPos } : n;
      }),
      isDirty: true,
    }));

    window.requestAnimationFrame(() => {
      void fitView({ padding: 0.22, duration: 480 });
    });
  }, [fitView]);

  useEffect(() => {
    window.addEventListener('loom:auto-arrange', handleAutoArrange);
    return () => window.removeEventListener('loom:auto-arrange', handleAutoArrange);
  }, [handleAutoArrange]);

  return (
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
      fitViewOptions={{ padding: 0.22 }}
      minZoom={0.2}
      maxZoom={2.0}
      defaultEdgeOptions={{ type: 'glowing' }}
      proOptions={{ hideAttribution: true }}
    >
      <Background
        color={theme === 'light' ? 'rgba(0, 0, 0, 0.28)' : 'rgba(148, 163, 184, 0.13)'}
        gap={theme === 'light' ? 24 : 28}
        size={1.2}
        variant={BackgroundVariant.Dots}
      />
      <Controls position="bottom-left" showInteractive={false} className="!m-4" />
      <MiniMap
        position="bottom-right"
        nodeColor={(node) => {
          if (theme === 'light') return '#000000';
          if (node.type === 'system') return '#34D399';
          if (node.type === 'context_chunk') return '#FBBF24';
          if (node.type === 'memory_state') return '#38BDF8';
          if (node.type === 'prompt_query') return '#22D3EE';
          if (node.type === 'llm_runner') return '#A78BFA';
          if (node.type === 'diff_fork') return '#E879F9';
          return '#64748B';
        }}
        maskColor={theme === 'light' ? 'rgba(255, 255, 255, 0.78)' : 'rgba(6, 7, 11, 0.82)'}
        className="!m-4 overflow-hidden"
      />
    </ReactFlow>
  );
};

export const App: React.FC = () => {
  const rootRef = useRef<HTMLDivElement>(null);
  const fetchSnapshots = useGraphStore((s) => s.fetchSnapshots);
  const fetchTimeline = useGraphStore((s) => s.fetchTimeline);
  const fetchEvalSuites = useGraphStore((s) => s.fetchEvalSuites);
  const fetchEvalRuns = useGraphStore((s) => s.fetchEvalRuns);
  const fetchRadixTree = useGraphStore((s) => s.fetchRadixTree);
  const isTimeTraveling = useGraphStore((s) => s.isTimeTraveling);
  const isLedgerOpen = useGraphStore((s) => s.isLedgerOpen);
  const isEvalOpen = useGraphStore((s) => s.isEvalOpen);
  const theme = useGraphStore((s) => s.theme);
  const viewMode = useGraphStore((s) => s.viewMode);
  const tilt3d = useGraphStore((s) => s.tilt3d);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);
  const [hasOpenedLedger, setHasOpenedLedger] = useState(false);
  const [hasOpenedEval, setHasOpenedEval] = useState(false);
  const [isDemoOpen, setIsDemoOpen] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('loom-demo-dismissed') !== '1';
    } catch {
      return true;
    }
  });
  const [isLiveTourActive, setIsLiveTourActive] = useState(false);

  const handleCloseDemo = useCallback(() => {
    setIsDemoOpen(false);
    try {
      sessionStorage.setItem('loom-demo-dismissed', '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleStartLiveTour = useCallback(() => {
    handleCloseDemo();
    setIsLiveTourActive(true);
  }, [handleCloseDemo]);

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
              x: -14,
              opacity: 0,
              duration: 0.38,
              clearProps: 'transform,opacity',
            },
            0.06
          )
          .from(
            '.gsap-inspector',
            {
              y: 12,
              opacity: 0,
              duration: 0.38,
              clearProps: 'transform,opacity',
            },
            0.09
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
      {/* Subtle architectural film grain & vignette */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 loom-grain-overlay" />
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 loom-vignette" />

      <HeaderBar onOpenDemo={() => setIsDemoOpen(true)} />

      <main className="flex-1 relative w-full h-full z-10 overflow-hidden">
        {viewMode === '3d' ? (
          <ErrorBoundary scope="3D Spatial View">
            <Suspense
              fallback={
                <div className="w-full h-full flex items-center justify-center bg-[#06070B] text-xs font-mono text-cyan-300">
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
              <ReactFlowProvider>
                <FlowCanvas nodeTypes={nodeTypes} edgeTypes={edgeTypes} />
              </ReactFlowProvider>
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
        {!isDemoOpen && !isLiveTourActive && <QuickAskBar />}
      </main>

      <HomepageDemoOverlay
        isOpen={isDemoOpen}
        onClose={handleCloseDemo}
        onStartLiveTour={handleStartLiveTour}
      />
      <LiveInteractiveTourHud
        active={isLiveTourActive}
        onEnd={() => setIsLiveTourActive(false)}
      />
    </div>
  );
};

export default App;
