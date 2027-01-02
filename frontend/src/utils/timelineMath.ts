import type {
  BranchSummary,
  SnapshotSummary,
  SnapshotTimelineResponse,
  TimelineEntry,
} from '../types/graph';

const BRANCH_PALETTE = [
  '#00F0FF', // lane 0 / main - Cyan
  '#A855F7', // lane 1 - Violet
  '#00FF9D', // lane 2 - Emerald
  '#FFB800', // lane 3 - Amber
  '#FF3366', // lane 4 - Crimson
  '#38BDF8', // lane 5 - Sky
];

export function getBranchColor(branchName: string, lane = 0): string {
  if (branchName === 'main') return BRANCH_PALETTE[0];
  const paletteIndex = ((Math.abs(lane) - 1) % (BRANCH_PALETTE.length - 1)) + 1;
  return BRANCH_PALETTE[lane === 0 ? 1 : paletteIndex];
}

export function clampScrubIndex(index: number, length: number): number {
  if (length <= 0) return -1;
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(length - 1, Math.round(index)));
}

export function formatTokenDelta(delta: number): string {
  if (delta > 0) return `+${delta}t`;
  if (delta < 0) return `${delta}t`;
  return '0t';
}

export function formatShortTimestamp(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return `${parsed.toISOString().replace('T', ' ').slice(5, 16)} UTC`;
}

export interface TimelineNodeLayout {
  entry: TimelineEntry;
  x: number;
  y: number;
  color: string;
}

export interface TimelineEdgeLayout {
  id: string;
  parentId: string;
  childId: string;
  path: string;
  color: string;
  crossBranch: boolean;
}

export interface TimelineLayout {
  nodes: TimelineNodeLayout[];
  edges: TimelineEdgeLayout[];
  sparklinePath: string;
  sparklineAreaPath: string;
  width: number;
  height: number;
  laneCount: number;
}

export function computeTimelineLayout(
  entries: TimelineEntry[],
  options: { width?: number; laneHeight?: number; padX?: number; padY?: number } = {}
): TimelineLayout {
  const width = options.width ?? 600;
  const laneHeight = options.laneHeight ?? 18;
  const padX = options.padX ?? 16;
  const padY = options.padY ?? 12;

  if (entries.length === 0) {
    return {
      nodes: [],
      edges: [],
      sparklinePath: '',
      sparklineAreaPath: '',
      width,
      height: padY * 2 + laneHeight,
      laneCount: 1,
    };
  }

  // Remap lanes densely to 0..k-1 so filtered views never show empty gap rows
  const uniqueLanes = Array.from(new Set(entries.map((e) => e.lane))).sort((a, b) => a - b);
  const denseLaneMap = new Map<number, number>();
  uniqueLanes.forEach((rawLane, idx) => denseLaneMap.set(rawLane, idx));
  const laneCount = Math.max(1, uniqueLanes.length);
  const height = padY * 2 + (laneCount - 1) * laneHeight;

  const usableWidth = Math.max(1, width - padX * 2);
  const stepX = entries.length > 1 ? usableWidth / (entries.length - 1) : 0;

  const nodes: TimelineNodeLayout[] = entries.map((entry, idx) => {
    const denseLane = denseLaneMap.get(entry.lane) ?? 0;
    const x = entries.length === 1 ? width / 2 : padX + idx * stepX;
    const y = padY + denseLane * laneHeight;
    return {
      entry,
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      color: getBranchColor(entry.branch_name, entry.lane),
    };
  });

  const nodeById = new Map(nodes.map((n) => [n.entry.snapshot_id, n]));
  const edges: TimelineEdgeLayout[] = [];
  for (const child of nodes) {
    const pid = child.entry.parent_id;
    if (!pid) continue;
    const parent = nodeById.get(pid);
    if (!parent) continue;
    const crossBranch = parent.entry.branch_name !== child.entry.branch_name;
    const dx = Math.max(18, Math.abs(child.x - parent.x) * 0.5);
    const path = crossBranch
      ? `M ${parent.x} ${parent.y} C ${parent.x + dx} ${parent.y}, ${child.x - dx} ${child.y}, ${child.x} ${child.y}`
      : `M ${parent.x} ${parent.y} L ${child.x} ${child.y}`;
    edges.push({
      id: `${pid}->${child.entry.snapshot_id}`,
      parentId: pid,
      childId: child.entry.snapshot_id,
      path,
      color: child.color,
      crossBranch,
    });
  }

  // Mini token sparkline normalized into height band
  const maxTokens = Math.max(1, ...entries.map((e) => e.total_tokens));
  const minTokens = Math.min(...entries.map((e) => e.total_tokens));
  const range = Math.max(1, maxTokens - minTokens);
  const sparkTop = 4;
  const sparkBottom = Math.max(sparkTop + 8, height - 3);
  const sparkH = sparkBottom - sparkTop;

  const sparkPts = nodes.map((n) => {
    const norm = maxTokens === minTokens ? 0.5 : (n.entry.total_tokens - minTokens) / range;
    const sy = Math.round((sparkBottom - norm * sparkH) * 100) / 100;
    return { x: n.x, y: sy };
  });

  const sparklinePath =
    sparkPts.length > 0
      ? sparkPts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ')
      : '';
  const sparklineAreaPath =
    sparkPts.length > 1
      ? `${sparklinePath} L ${sparkPts[sparkPts.length - 1].x} ${height} L ${sparkPts[0].x} ${height} Z`
      : '';

  return {
    nodes,
    edges,
    sparklinePath,
    sparklineAreaPath,
    width,
    height,
    laneCount,
  };
}

export function buildLocalTimelineFallback(
  snapshots: SnapshotSummary[],
  activeBranch = 'main',
  workspaceId = 'ws_01',
  branchFilter: string | null = null
): SnapshotTimelineResponse {
  // Sort snapshots oldest-first, using reversed input order for ties or invalid dates.
  const ordered = snapshots
    .map((snapshot, index) => ({ snapshot, index }))
    .sort((a, b) => {
      const aTime = Date.parse(a.snapshot.timestamp);
      const bTime = Date.parse(b.snapshot.timestamp);

      if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
        return aTime - bTime;
      }

      return b.index - a.index;
    })
    .map(({ snapshot }) => snapshot);
  const byId = new Map(ordered.map((s) => [s.snapshot_id, s]));
  const childrenMap = new Map<string, string[]>();
  for (const snap of ordered) {
    childrenMap.set(snap.snapshot_id, []);
  }
  for (const snap of ordered) {
    if (snap.parent_id && childrenMap.has(snap.parent_id)) {
      childrenMap.get(snap.parent_id)!.push(snap.snapshot_id);
    }
  }

  const laneMap = new Map<string, number>();
  if (ordered.some((s) => s.branch_name === 'main')) {
    laneMap.set('main', 0);
  }
  let nextLane = 1;
  for (const snap of ordered) {
    if (!laneMap.has(snap.branch_name)) {
      laneMap.set(snap.branch_name, nextLane++);
    }
  }

  const branchGroups = new Map<string, SnapshotSummary[]>();
  for (const snap of ordered) {
    const arr = branchGroups.get(snap.branch_name) ?? [];
    arr.push(snap);
    branchGroups.set(snap.branch_name, arr);
  }

  const branches: BranchSummary[] = Array.from(branchGroups.entries())
    .map(([name, group]) => ({
      branch_name: name,
      head_snapshot_id: group[group.length - 1].snapshot_id,
      root_snapshot_id: group[0].snapshot_id,
      snapshot_count: group.length,
      latest_timestamp: group[group.length - 1].timestamp,
      head_tokens: group[group.length - 1].total_tokens,
      is_active: name === activeBranch,
    }))
    .sort((a, b) => {
      if (a.branch_name === 'main') return -1;
      if (b.branch_name === 'main') return 1;
      return (laneMap.get(a.branch_name) ?? 0) - (laneMap.get(b.branch_name) ?? 0);
    });

  const depthMemo = new Map<string, number>();
  const resolveDepth = (id: string, seen = new Set<string>()): number => {
    if (depthMemo.has(id)) return depthMemo.get(id)!;
    if (seen.has(id)) return 0;
    const snap = byId.get(id);
    if (!snap || !snap.parent_id || !byId.has(snap.parent_id)) {
      depthMemo.set(id, 0);
      return 0;
    }
    seen.add(id);
    const d = resolveDepth(snap.parent_id, seen) + 1;
    depthMemo.set(id, d);
    return d;
  };

  const selected = branchFilter
    ? ordered.filter((s) => s.branch_name === branchFilter)
    : ordered;

  const timeline: TimelineEntry[] = selected.map((snap, idx) => {
    const parent = snap.parent_id ? byId.get(snap.parent_id) : undefined;
    const children = childrenMap.get(snap.snapshot_id) ?? [];
    const group = branchGroups.get(snap.branch_name) ?? [];
    const isBranchHead = group[group.length - 1]?.snapshot_id === snap.snapshot_id;
    const isForkPoint =
      children.length >= 2 ||
      children.some((cid) => byId.get(cid)?.branch_name !== snap.branch_name);

    return {
      index: idx,
      snapshot_id: snap.snapshot_id,
      parent_id: snap.parent_id ?? null,
      branch_name: snap.branch_name,
      label: snap.label,
      commit_message: snap.commit_message,
      timestamp: snap.timestamp,
      total_tokens: snap.total_tokens,
      token_delta_from_parent: parent ? snap.total_tokens - parent.total_tokens : 0,
      node_count: snap.node_count,
      edge_count: snap.edge_count,
      depth: resolveDepth(snap.snapshot_id),
      lane: laneMap.get(snap.branch_name) ?? 0,
      is_branch_head: isBranchHead,
      is_fork_point: isForkPoint,
      children_ids: children,
    };
  });

  return {
    workspace_id: workspaceId,
    active_branch: activeBranch,
    branches,
    timeline,
  };
}
