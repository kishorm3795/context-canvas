import React, { useEffect, useState } from 'react';
import {
  History,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  GitBranch,
  GitCompare,
  RotateCcw,
  Check,
  X,
  ArrowLeft,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import {
  computeTimelineLayout,
  formatShortTimestamp,
  formatTokenDelta,
  getBranchColor,
} from '../../utils/timelineMath';

export const TimeTravelBar: React.FC = () => {
  const isTimelineOpen = useGraphStore((s) => s.isTimelineOpen);
  const setTimelineOpen = useGraphStore((s) => s.setTimelineOpen);
  const isLedgerOpen = useGraphStore((s) => s.isLedgerOpen);
  const isEvalOpen = useGraphStore((s) => s.isEvalOpen);
  const timelineEntries = useGraphStore((s) => s.timelineEntries);
  const branchSummaries = useGraphStore((s) => s.branchSummaries);
  const timelineBranchFilter = useGraphStore((s) => s.timelineBranchFilter);
  const isTimelineLoading = useGraphStore((s) => s.isTimelineLoading);
  const isTimeTraveling = useGraphStore((s) => s.isTimeTraveling);
  const timeTravelIndex = useGraphStore((s) => s.timeTravelIndex);
  const isPlayingTimeline = useGraphStore((s) => s.isPlayingTimeline);
  const playbackSpeed = useGraphStore((s) => s.playbackSpeed);

  const setTimelineBranchFilter = useGraphStore((s) => s.setTimelineBranchFilter);
  const scrubToIndex = useGraphStore((s) => s.scrubToIndex);
  const stepTimeline = useGraphStore((s) => s.stepTimeline);
  const setPlayingTimeline = useGraphStore((s) => s.setPlayingTimeline);
  const setPlaybackSpeed = useGraphStore((s) => s.setPlaybackSpeed);
  const returnToLive = useGraphStore((s) => s.returnToLive);
  const applyTimeTravelSnapshot = useGraphStore((s) => s.applyTimeTravelSnapshot);
  const forkSnapshotBranch = useGraphStore((s) => s.forkSnapshotBranch);
  const diffTimeTravelAgainstLive = useGraphStore((s) => s.diffTimeTravelAgainstLive);

  const [isForkOpen, setIsForkOpen] = useState(false);
  const [forkBranchName, setForkBranchName] = useState('');

  // Auto-playback interval when Play is toggled on
  useEffect(() => {
    if (!isTimelineOpen || !isPlayingTimeline) return;
    if (timelineEntries.length <= 1) {
      setPlayingTimeline(false);
      return;
    }
    const intervalMs = playbackSpeed === 2 ? 650 : 1300;
    const timer = window.setInterval(() => {
      const state = useGraphStore.getState();
      if (state.timeTravelIndex >= state.timelineEntries.length - 1) {
        state.setPlayingTimeline(false);
        return;
      }
      void state.scrubToIndex(state.timeTravelIndex + 1);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [
    isTimelineOpen,
    isPlayingTimeline,
    playbackSpeed,
    timelineEntries.length,
    setPlayingTimeline,
  ]);

  // Keyboard shortcuts when Timeline dock is open (ignored inside text fields)
  useEffect(() => {
    if (!isTimelineOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void stepTimeline(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        void stepTimeline(1);
      } else if (e.key === ' ') {
        e.preventDefault();
        setPlayingTimeline(!isPlayingTimeline);
      } else if (e.key === 'Escape' && isTimeTraveling) {
        e.preventDefault();
        returnToLive();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isTimelineOpen,
    isPlayingTimeline,
    isTimeTraveling,
    stepTimeline,
    setPlayingTimeline,
    returnToLive,
  ]);

  if (!isTimelineOpen) return null;

  const total = timelineEntries.length;
  const clampedIdx = total > 0 ? Math.max(0, Math.min(total - 1, timeTravelIndex)) : -1;
  const currentEntry = clampedIdx >= 0 ? timelineEntries[clampedIdx] : null;
  const layout = computeTimelineLayout(timelineEntries, {
    width: 620,
    laneHeight: 16,
    padX: 16,
    padY: 10,
  });
  const svgHeight = Math.max(36, layout.height);

  const handleForkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentEntry) return;
    const cleanName = forkBranchName.trim();
    if (!cleanName) return;
    await forkSnapshotBranch(
      currentEntry.snapshot_id,
      cleanName,
      `Branched from ${currentEntry.snapshot_id} via time-travel`
    );
    setIsForkOpen(false);
    setForkBranchName('');
  };

  return (
    <section
      aria-label="Time-Travel Scrubber"
      className={`loom-drawer-top absolute top-3 z-20 transition-all duration-200 ${
        isLedgerOpen || isEvalOpen
          ? isEvalOpen
            ? 'left-16 right-[508px] max-w-2xl mx-auto'
            : 'left-16 right-[418px] max-w-2xl mx-auto'
          : 'left-1/2 -translate-x-1/2 w-[min(700px,calc(100vw-7rem))]'
      }`}
    >
      <div
        className={`glass-panel rounded-2xl border shadow-obsidian overflow-hidden ${
          isTimeTraveling ? 'border-amber-400/50 shadow-amber-950/35' : 'border-white/[0.09]'
        }`}
      >
        {/* Top Control Bar */}
        <div className="glass-panel-header px-3 py-2 flex items-center justify-between gap-2 border-b border-white/10 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`p-1 rounded-md border ${
                isTimeTraveling
                  ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                  : 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30'
              }`}
            >
              <History className="w-3.5 h-3.5" />
            </div>
            <span className="text-[11px] font-mono font-bold tracking-wider uppercase text-slate-100">
              Time-Travel
            </span>
            {isTimeTraveling && (
              <span className="text-[9px] font-mono font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-400/35">
                Preview
              </span>
            )}
            <select
              aria-label="Filter timeline branch"
              value={timelineBranchFilter ?? '__all__'}
              onChange={(e) =>
                void setTimelineBranchFilter(e.target.value === '__all__' ? null : e.target.value)
              }
              className="bg-slate-950/80 border border-white/10 rounded-md px-1.5 py-0.5 text-[10px] font-mono text-slate-200 focus:outline-none focus:border-cyan-400/60"
            >
              <option value="__all__">All branches ({branchSummaries.length})</option>
              {branchSummaries.map((b) => (
                <option key={b.branch_name} value={b.branch_name}>
                  {b.branch_name} ({b.snapshot_count})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1">
            {/* Transport Controls */}
            <button
              onClick={() => void stepTimeline(-1)}
              disabled={total === 0 || clampedIdx <= 0}
              title="Step Back (←)"
              className="p-1 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-300 border border-white/5 disabled:opacity-35 transition-colors"
            >
              <SkipBack className="w-3 h-3" />
            </button>
            <button
              onClick={() => setPlayingTimeline(!isPlayingTimeline)}
              disabled={total <= 1}
              title={isPlayingTimeline ? 'Pause Playback (Space)' : 'Play History (Space)'}
              className={`p-1 rounded-md border transition-colors disabled:opacity-35 ${
                isPlayingTimeline
                  ? 'bg-amber-500/25 text-amber-200 border-amber-400/40'
                  : 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border-cyan-400/30'
              }`}
            >
              {isPlayingTimeline ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            </button>
            <button
              onClick={() => void stepTimeline(1)}
              disabled={total === 0 || clampedIdx >= total - 1}
              title="Step Forward (→)"
              className="p-1 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-300 border border-white/5 disabled:opacity-35 transition-colors"
            >
              <SkipForward className="w-3 h-3" />
            </button>
            <button
              onClick={() => setPlaybackSpeed(playbackSpeed === 1 ? 2 : 1)}
              title="Toggle playback speed"
              className="px-1.5 py-0.5 rounded-md bg-slate-900 hover:bg-slate-800 text-[10px] font-mono text-slate-300 border border-white/5"
            >
              {playbackSpeed}x
            </button>

            <span className="text-[10px] font-mono tabular-nums text-slate-400 px-1.5">
              {total > 0 ? `${clampedIdx + 1}/${total}` : '0/0'}
            </span>

            {isTimeTraveling && (
              <button
                onClick={returnToLive}
                title="Discard preview and return to live canvas (Esc)"
                className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 text-[10px] font-mono font-semibold transition-colors"
              >
                <ArrowLeft className="w-3 h-3" />
                Live
              </button>
            )}

            <button
              onClick={() => setTimelineOpen(false)}
              title="Close Time-Travel Bar"
              className="p-1 rounded-md text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* SVG Branch Lineage Graph + Scrubber Slider */}
        <div className="px-3 py-2 bg-slate-950/75 space-y-1.5">
          {total === 0 ? (
            <div className="text-center py-3 text-[11px] font-mono text-slate-500">
              {isTimelineLoading
                ? 'Loading snapshot lineage...'
                : 'No snapshots recorded yet. Save a snapshot to start scrubbing.'}
            </div>
          ) : (
            <>
              <div className="relative w-full overflow-hidden rounded-lg bg-slate-950/90 border border-white/5 px-1">
                <svg
                  viewBox={`0 0 ${layout.width} ${svgHeight}`}
                  className="w-full h-11 block"
                  role="img"
                  aria-label="Snapshot branch lineage timeline"
                >
                  {/* Subtle token-budget sparkline behind branch rails */}
                  {layout.sparklineAreaPath && (
                    <path
                      d={layout.sparklineAreaPath}
                      fill="rgba(0, 240, 255, 0.05)"
                    />
                  )}
                  {layout.sparklinePath && (
                    <path
                      d={layout.sparklinePath}
                      fill="none"
                      stroke="rgba(148, 163, 184, 0.25)"
                      strokeWidth={1}
                      strokeDasharray="2 2"
                    />
                  )}

                  {/* Parent-child lineage edges */}
                  {layout.edges.map((edge) => (
                    <path
                      key={edge.id}
                      d={edge.path}
                      fill="none"
                      stroke={edge.color}
                      strokeWidth={edge.crossBranch ? 1.8 : 2}
                      strokeOpacity={0.75}
                    />
                  ))}

                  {/* Snapshot nodes */}
                  {layout.nodes.map((node, i) => {
                    const isSelected = i === clampedIdx;
                    const activeRing = isTimeTraveling ? '#FFB800' : '#00F0FF';
                    return (
                      <g
                        key={node.entry.snapshot_id}
                        className="cursor-pointer"
                        onClick={() => void scrubToIndex(i)}
                      >
                        <title>
                          {`${node.entry.snapshot_id} [${node.entry.branch_name}] · ${node.entry.total_tokens}t (${formatTokenDelta(node.entry.token_delta_from_parent)}) — ${node.entry.commit_message || node.entry.label}`}
                        </title>
                        {isSelected && (
                          <circle
                            cx={node.x}
                            cy={node.y}
                            r={8}
                            fill="none"
                            stroke={activeRing}
                            strokeWidth={1.6}
                            strokeOpacity={0.85}
                            className={isTimeTraveling ? 'motion-safe:animate-pulse' : ''}
                          />
                        )}
                        {node.entry.is_fork_point && (
                          <circle
                            cx={node.x}
                            cy={node.y}
                            r={5.8}
                            fill="none"
                            stroke="#F8FAFC"
                            strokeWidth={0.9}
                            strokeOpacity={0.45}
                          />
                        )}
                        <circle
                          cx={node.x}
                          cy={node.y}
                          r={isSelected ? 4.4 : node.entry.is_branch_head ? 3.8 : 3.0}
                          fill={isSelected ? activeRing : node.color}
                          stroke="#08090D"
                          strokeWidth={1.2}
                        />
                      </g>
                    );
                  })}
                </svg>
              </div>

              <input
                type="range"
                aria-label="Scrub snapshot timeline"
                min={0}
                max={Math.max(0, total - 1)}
                step={1}
                value={clampedIdx}
                disabled={total <= 1}
                onChange={(e) => void scrubToIndex(Number(e.target.value))}
                className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-slate-800 accent-cyan-400 disabled:cursor-default disabled:opacity-40"
              />

              {/* Selected Snapshot Metadata & Branch Actions */}
              {currentEntry && (
                <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5 text-[10px] font-mono">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        backgroundColor: getBranchColor(
                          currentEntry.branch_name,
                          currentEntry.lane
                        ),
                      }}
                    />
                    <span className="text-slate-100 font-semibold shrink-0">
                      {currentEntry.snapshot_id}
                    </span>
                    <span className="px-1.5 py-0.2 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 shrink-0">
                      {currentEntry.branch_name}
                    </span>
                    <span className="text-slate-400 truncate max-w-[180px]">
                      {currentEntry.commit_message || currentEntry.label || 'Checkpoint'}
                    </span>
                    <span className="text-slate-500 tabular-nums shrink-0">
                      {currentEntry.total_tokens}t
                    </span>
                    <span
                      className={`tabular-nums shrink-0 ${
                        currentEntry.token_delta_from_parent > 0
                          ? 'text-amber-300'
                          : currentEntry.token_delta_from_parent < 0
                          ? 'text-emerald-300'
                          : 'text-slate-500'
                      }`}
                    >
                      ({formatTokenDelta(currentEntry.token_delta_from_parent)})
                    </span>
                    <span className="text-slate-600 hidden sm:inline shrink-0">
                      {formatShortTimestamp(currentEntry.timestamp)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => {
                        setIsForkOpen((prev) => !prev);
                        setForkBranchName(`exp/${currentEntry.snapshot_id}`);
                      }}
                      title="Fork a new branch from this snapshot"
                      className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 border border-purple-400/35 transition-colors"
                    >
                      <GitBranch className="w-3 h-3" />
                      Fork
                    </button>

                    {isTimeTraveling && (
                      <>
                        <button
                          onClick={() => void diffTimeTravelAgainstLive()}
                          title="Diff this snapshot against live working canvas"
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 hover:bg-cyan-500/20 text-cyan-300 border border-white/10 transition-colors"
                        >
                          <GitCompare className="w-3 h-3" />
                          Diff Live
                        </button>
                        <button
                          onClick={applyTimeTravelSnapshot}
                          title="Keep this snapshot on the canvas and exit preview"
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/35 transition-colors"
                        >
                          <Check className="w-3 h-3" />
                          Restore
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Inline Fork Form */}
              {isForkOpen && currentEntry && (
                <form
                  onSubmit={(e) => void handleForkSubmit(e)}
                  className="flex items-center gap-1.5 pt-1 border-t border-white/5"
                >
                  <GitBranch className="w-3 h-3 text-purple-400 shrink-0" />
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    from {currentEntry.snapshot_id}:
                  </span>
                  <input
                    type="text"
                    value={forkBranchName}
                    onChange={(e) => setForkBranchName(e.target.value)}
                    placeholder="exp/branch-name"
                    autoFocus
                    className="flex-1 bg-slate-900 border border-purple-500/40 rounded px-2 py-0.5 text-[10px] font-mono text-slate-100 focus:outline-none focus:border-purple-400"
                  />
                  <button
                    type="submit"
                    className="px-2 py-0.5 rounded bg-purple-600/40 hover:bg-purple-600/60 text-purple-100 text-[10px] font-mono font-semibold"
                  >
                    Create Branch
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsForkOpen(false);
                      setForkBranchName('');
                    }}
                    className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] font-mono"
                  >
                    Cancel
                  </button>
                </form>
              )}

              {isTimeTraveling && currentEntry && (
                <div className="flex items-center justify-between text-[10px] font-mono text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-md px-2 py-1">
                  <span className="flex items-center gap-1.5 truncate">
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    Previewing historical snapshot — live edits are safely stashed.
                  </span>
                  <span className="text-amber-200/80 hidden sm:inline shrink-0 ml-2">
                    ←/→ step · Space play · Esc exit
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
};
