import React, { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Grid, Html, Line, OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import type { Node } from '@xyflow/react';
import { useGraphStore } from '../../store/useGraphStore';
import type { HeatmapPalette } from '../../types/graph';
import { samplePaletteColor } from '../../utils/colorScales';

const NODE_ACCENTS: Record<string, string> = {
  system: '#00FF9D',
  context_chunk: '#FFB800',
  memory_state: '#38BDF8',
  prompt_query: '#00F0FF',
  llm_runner: '#A855F7',
  diff_fork: '#D946EF',
};

const NODE_Z_LAYER: Record<string, number> = {
  system: -0.9,
  context_chunk: 0.0,
  memory_state: 0.3,
  prompt_query: 0.7,
  llm_runner: 1.35,
  diff_fork: 1.9,
};

function mapCanvasTo3D(node: Node): [number, number, number] {
  const x = (node.position.x - 360) / 86;
  const y = -(node.position.y - 310) / 88;
  const z = NODE_Z_LAYER[node.type ?? 'context_chunk'] ?? 0;
  return [x, y, z];
}

interface SignalPulseProps {
  curve: THREE.CubicBezierCurve3;
  color: string;
  speed: number;
  reduceMotion: boolean;
}

const SignalPulse: React.FC<SignalPulseProps> = ({ curve, color, speed, reduceMotion }) => {
  const meshRef = useRef<THREE.Mesh>(null);
  const progressRef = useRef(Math.random());

  useFrame((_, delta) => {
    if (!meshRef.current || reduceMotion) return;
    progressRef.current = (progressRef.current + Math.min(delta, 0.05) * speed) % 1;
    const pos = curve.getPoint(progressRef.current);
    meshRef.current.position.copy(pos);
  });

  if (reduceMotion) return null;

  return (
    <mesh ref={meshRef}>
      <sphereGeometry args={[0.075, 12, 12]} />
      <meshBasicMaterial color={color} toneMapped={false} />
    </mesh>
  );
};

interface SpatialNode3DProps {
  node: Node;
  position: [number, number, number];
  isSelected: boolean;
  palette: HeatmapPalette;
  onSelect: () => void;
}

const SpatialNode3D: React.FC<SpatialNode3DProps> = ({
  node,
  position,
  isSelected,
  palette,
  onSelect,
}) => {
  const accent = NODE_ACCENTS[node.type ?? 'context_chunk'] ?? '#94A3B8';
  const title = String(node.data?.title || node.data?.model || node.id);
  const tokenCount = Number(node.data?.token_count ?? node.data?.total_context_tokens ?? 0);
  const attribution =
    node.data?.attribution_score !== undefined && node.data?.attribution_score !== null
      ? Number(node.data.attribution_score)
      : null;
  const hallucinationCount = Number(node.data?.hallucination_count ?? 0);
  const isMuted = Boolean(node.data?.muted);
  const preview = String(node.data?.content || node.data?.output || '').slice(0, 110);
  const edgeColor = attribution !== null ? samplePaletteColor(attribution, palette) : accent;

  return (
    <group position={position}>
      {/* Frosted glass 3D slab using Drei MeshTransmissionMaterial */}
      <RoundedBox
        args={[2.9, 1.55, 0.34]}
        radius={0.14}
        smoothness={4}
        onClick={(e) => {
          e.stopPropagation();
          onSelect();
        }}
      >
        <MeshTransmissionGlass
          color={isMuted ? '#334155' : edgeColor}
          isSelected={isSelected}
          isMuted={isMuted}
        />
      </RoundedBox>

      {/* Luminous rim halo when selected or high attribution */}
      <RoundedBox args={[2.96, 1.61, 0.28]} radius={0.15} smoothness={3}>
        <meshBasicMaterial
          color={isSelected ? '#00F0FF' : edgeColor}
          transparent
          opacity={isSelected ? 0.34 : isMuted ? 0.04 : 0.14}
          wireframe
        />
      </RoundedBox>

      {/* Crisp interactive 2D glassmorphic card floating inside 3D space */}
      <Html
        position={[0, 0, 0.22]}
        center
        distanceFactor={10.5}
        zIndexRange={[10, 0]}
        style={{ pointerEvents: 'auto' }}
      >
        <button
          type="button"
          onClick={onSelect}
          className={`w-[228px] text-left rounded-xl p-2.5 backdrop-blur-xl border transition-all select-none ${
            isMuted
              ? 'bg-slate-950/80 border-slate-700/50 opacity-50 grayscale'
              : isSelected
              ? 'bg-[#0F1523]/92 border-cyan-400/70 shadow-[0_0_24px_rgba(0,240,255,0.28)]'
              : 'bg-[#0D111C]/86 border-white/15 hover:border-white/30 shadow-[0_12px_28px_rgba(0,0,0,0.65)]'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5 mb-1">
            <span
              className="text-[9px] font-mono uppercase tracking-[0.14em] font-semibold truncate"
              style={{ color: accent }}
            >
              {(node.type ?? 'node').replace('_', ' ')}
            </span>
            <div className="flex items-center gap-1 shrink-0 font-mono text-[9px] tabular-nums">
              {attribution !== null && !isMuted && (
                <span
                  className="px-1 py-0.2 rounded border"
                  style={{
                    color: edgeColor,
                    borderColor: `${edgeColor}66`,
                    backgroundColor: `${edgeColor}22`,
                  }}
                >
                  {Math.round(attribution * 100)}%
                </span>
              )}
              {hallucinationCount > 0 && (
                <span className="px-1 py-0.2 rounded bg-rose-500/25 text-rose-200 border border-rose-400/40">
                  {hallucinationCount}!
                </span>
              )}
              <span className="text-slate-400">{tokenCount}t</span>
            </div>
          </div>
          <div className="text-[11px] font-mono font-semibold text-slate-100 truncate mb-1">
            {title}
          </div>
          {preview && (
            <p className="text-[10px] font-sans text-slate-300/85 line-clamp-2 leading-snug">
              {preview}
            </p>
          )}
        </button>
      </Html>
    </group>
  );
};

interface MeshTransmissionGlassProps {
  color: string;
  isSelected: boolean;
  isMuted: boolean;
}

const MeshTransmissionGlass: React.FC<MeshTransmissionGlassProps> = ({
  color,
  isSelected,
  isMuted,
}) => (
  <meshPhysicalMaterial
    color={isMuted ? '#1E293B' : '#101624'}
    emissive={color}
    emissiveIntensity={isSelected ? 0.28 : isMuted ? 0.02 : 0.12}
    roughness={0.2}
    metalness={0.18}
    transmission={0.72}
    thickness={0.85}
    ior={1.38}
    transparent
    opacity={isMuted ? 0.45 : 0.88}
    clearcoat={0.75}
    clearcoatRoughness={0.18}
  />
);

const SpatialSceneContent: React.FC = () => {
  const nodes = useGraphStore((s) => s.nodes);
  const edges = useGraphStore((s) => s.edges);
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const setSelectedNodeId = useGraphStore((s) => s.setSelectedNodeId);
  const heatmapPalette = useGraphStore((s) => s.heatmapPalette);
  const theme = useGraphStore((s) => s.theme);
  const isLight = theme === 'light';

  const reduceMotion = useMemo(
    () => typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false),
    []
  );

  const nodePositions = useMemo(() => {
    const map = new Map<string, [number, number, number]>();
    nodes.forEach((n) => map.set(n.id, mapCanvasTo3D(n)));
    return map;
  }, [nodes]);

  const edgeCurves = useMemo(() => {
    return edges
      .map((edge) => {
        const src = nodePositions.get(edge.source);
        const dst = nodePositions.get(edge.target);
        if (!src || !dst) return null;

        const start = new THREE.Vector3(src[0] + 1.45, src[1], src[2]);
        const end = new THREE.Vector3(dst[0] - 1.45, dst[1], dst[2]);
        const midX = (start.x + end.x) / 2;
        const archZ = Math.max(start.z, end.z) + 0.55;
        const cp1 = new THREE.Vector3(midX, start.y, archZ);
        const cp2 = new THREE.Vector3(midX, end.y, archZ);
        const curve = new THREE.CubicBezierCurve3(start, cp1, cp2, end);
        const score = Number(edge.data?.attribution_score ?? 0.35);
        const muted = Boolean(edge.data?.muted);
        const color = muted ? '#475569' : samplePaletteColor(score, heatmapPalette);
        return {
          id: edge.id,
          curve,
          points: curve.getPoints(32),
          color,
          muted,
          speed: 0.22 + Math.min(0.65, score * 0.55),
          lineWidth: muted ? 1.1 : 1.8 + score * 2.2,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);
  }, [edges, nodePositions, heatmapPalette]);

  return (
    <>
      <color attach="background" args={[isLight ? '#FFFFFF' : '#08090D']} />
      <fog attach="fog" args={[isLight ? '#FFFFFF' : '#08090D', 16, 36]} />

      <ambientLight intensity={isLight ? 1.2 : 0.7} />
      <directionalLight position={[8, 12, 10]} intensity={1.15} color={isLight ? '#FFFFFF' : '#E0F2FE'} />
      <pointLight position={[-6, 4, 6]} intensity={isLight ? 0.85 : 1.4} color={isLight ? '#FFFFFF' : '#00F0FF'} distance={22} />
      <pointLight position={[6, -3, 7]} intensity={isLight ? 0.75 : 1.2} color={isLight ? '#FFFFFF' : '#A855F7'} distance={22} />

      <Grid
        position={[0, -4.4, -0.5]}
        args={[40, 40]}
        cellSize={1}
        cellThickness={0.5}
        cellColor={isLight ? '#D4D4D4' : '#1E293B'}
        sectionSize={4}
        sectionThickness={0.9}
        sectionColor={isLight ? '#000000' : '#0E7490'}
        fadeDistance={24}
        fadeStrength={1.6}
        infiniteGrid
      />

      {edgeCurves.map((arc) => (
        <group key={arc.id}>
          <Line
            points={arc.points}
            color={arc.color}
            lineWidth={arc.lineWidth}
            transparent
            opacity={arc.muted ? 0.35 : 0.88}
          />
          {!arc.muted && (
            <SignalPulse
              curve={arc.curve}
              color={arc.color}
              speed={arc.speed}
              reduceMotion={reduceMotion}
            />
          )}
        </group>
      ))}

      {nodes.map((node) => {
        const pos = nodePositions.get(node.id) ?? [0, 0, 0];
        return (
          <SpatialNode3D
            key={node.id}
            node={node}
            position={pos}
            isSelected={selectedNodeId === node.id}
            palette={heatmapPalette}
            onSelect={() => setSelectedNodeId(node.id)}
          />
        );
      })}

      <OrbitControls
        enableDamping
        dampingFactor={0.08}
        minDistance={4.5}
        maxDistance={26}
        maxPolarAngle={Math.PI * 0.72}
      />
    </>
  );
};

export const SpatialScene3D: React.FC = () => {
  const heatmapPalette = useGraphStore((s) => s.heatmapPalette);
  const radixTree = useGraphStore((s) => s.radixTree);

  return (
    <div className="relative w-full h-full bg-[#08090D]">
      <Canvas
        camera={{ position: [0, 0.7, 11.8], fov: 46 }}
        dpr={[1, 2]}
        gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
      >
        <SpatialSceneContent />
      </Canvas>

      {/* Compact 3D viewport legend */}
      <div className="pointer-events-none absolute top-4 left-4 z-10 flex items-center gap-2 px-3 py-1.5 rounded-xl glass-panel text-[10px] font-mono text-slate-300">
        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
        <span className="uppercase tracking-[0.14em] text-cyan-200 font-semibold">3D Spatial View</span>
        <span className="text-slate-600">•</span>
        <span className="text-slate-400">Palette: {heatmapPalette}</span>
        {radixTree && (
          <>
            <span className="text-slate-600">•</span>
            <span className="text-emerald-300 tabular-nums">
              KV Hit {Math.round(radixTree.stats.hit_rate * 100)}%
            </span>
          </>
        )}
        <span className="text-slate-600 hidden sm:inline">•</span>
        <span className="text-slate-500 hidden sm:inline">Drag to orbit · Scroll to zoom</span>
      </div>
    </div>
  );
};

export default SpatialScene3D;
