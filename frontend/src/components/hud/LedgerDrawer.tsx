import React, { useEffect, useState } from 'react';
import {
  Database,
  X,
  Save,
  GitBranch,
  RotateCcw,
  GitCompare,
  Trash2,
  RefreshCw,
  ArrowRight,
  History,
  Pencil,
  Check,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import { getBranchColor } from '../../utils/timelineMath';

export const LedgerDrawer: React.FC = () => {
  const isLedgerOpen = useGraphStore((s) => s.isLedgerOpen);
  const setLedgerOpen = useGraphStore((s) => s.setLedgerOpen);
  const snapshots = useGraphStore((s) => s.snapshots);
  const branches = useGraphStore((s) => s.branches);
  const branchSummaries = useGraphStore((s) => s.branchSummaries);
  const activeBranch = useGraphStore((s) => s.activeBranch);
  const activeSnapshotId = useGraphStore((s) => s.activeSnapshotId);
  const isLedgerLoading = useGraphStore((s) => s.isLedgerLoading);
  const ledgerError = useGraphStore((s) => s.ledgerError);
  const snapshotDiff = useGraphStore((s) => s.snapshotDiff);

  const fetchSnapshots = useGraphStore((s) => s.fetchSnapshots);
  const fetchTimeline = useGraphStore((s) => s.fetchTimeline);
  const saveSnapshot = useGraphStore((s) => s.saveSnapshot);
  const loadSnapshot = useGraphStore((s) => s.loadSnapshot);
  const scrubToSnapshot = useGraphStore((s) => s.scrubToSnapshot);
  const forkSnapshotBranch = useGraphStore((s) => s.forkSnapshotBranch);
  const deleteSnapshot = useGraphStore((s) => s.deleteSnapshot);
  const checkoutBranch = useGraphStore((s) => s.checkoutBranch);
  const renameBranch = useGraphStore((s) => s.renameBranch);
  const deleteBranch = useGraphStore((s) => s.deleteBranch);
  const diffSnapshotAgainstLive = useGraphStore((s) => s.diffSnapshotAgainstLive);
  const clearSnapshotDiff = useGraphStore((s) => s.clearSnapshotDiff);
  const spawnDiffNodeFromSnapshot = useGraphStore((s) => s.spawnDiffNodeFromSnapshot);

  const [branchFilter, setBranchFilter] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [forkTargetId, setForkTargetId] = useState<string | null>(null);
  const [forkBranchName, setForkBranchName] = useState('');
  const [renamingBranch, setRenamingBranch] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  useEffect(() => {
    if (!isLedgerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      setLedgerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLedgerOpen, setLedgerOpen]);

  if (!isLedgerOpen) return null;

  const handleCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    const saved = await saveSnapshot(commitMessage.trim());
    if (saved) {
      setCommitMessage('');
    }
  };

  const handleForkSubmit = async (snapshotId: string) => {
    const cleanBranch = forkBranchName.trim();
    if (!cleanBranch) return;
    await forkSnapshotBranch(snapshotId, cleanBranch);
    setForkTargetId(null);
    setForkBranchName('');
  };

  const handleSelectBranchFilter = (branch: string | null) => {
    setBranchFilter(branch);
    void fetchSnapshots(branch);
  };

  const handleRenameSubmit = async (oldName: string) => {
    const ok = await renameBranch(oldName, renameValue);
    if (ok) {
      if (branchFilter === oldName) {
        setBranchFilter(renameValue.trim());
      }
      setRenamingBranch(null);
      setRenameValue('');
    }
  };

  const handleDeleteBranch = async (branchName: string) => {
    const ok = await deleteBranch(branchName);
    if (ok && branchFilter === branchName) {
      setBranchFilter(null);
    }
  };

  const handleSpawnDiffNode = () => {
    if (!snapshotDiff) return;
    const baseText = snapshotDiff.prompt_diff.hunks
      .filter((h) => h.type !== 'insert')
      .map((h) => h.text)
      .join('');
    const targetText = snapshotDiff.prompt_diff.hunks
      .filter((h) => h.type !== 'delete')
      .map((h) => h.text)
      .join('');
    spawnDiffNodeFromSnapshot(snapshotDiff, baseText, targetText);
  };

  return (
    <aside
      role="dialog"
      aria-label="SQLite Snapshot Ledger"
      className="loom-drawer-right absolute top-3 right-4 bottom-4 w-[392px] max-w-[calc(100vw-2rem)] z-30 glass-panel rounded-2xl border border-white/[0.09] shadow-obsidian flex flex-col overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="h-[2px] w-full bg-gradient-to-r from-transparent via-purple-400/85 to-transparent shrink-0"
      />
      {/* Header */}
      <div className="glass-panel-header px-4 py-3 flex items-center justify-between border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-purple-500/15 border border-purple-400/30 text-purple-300 flex items-center justify-center shrink-0">
            <Database className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-[13px] font-display font-semibold tracking-wide text-slate-100">
              Snapshot Ledger
            </h2>
            <p className="text-[10px] font-mono text-slate-400">
              Branch <span className="text-purple-300 font-semibold">{activeBranch}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              void fetchSnapshots(branchFilter);
              void fetchTimeline();
            }}
            aria-label="Refresh Ledger"
            title="Refresh Ledger"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLedgerLoading ? 'motion-safe:animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setLedgerOpen(false)}
            aria-label="Close Ledger"
            title="Close Ledger"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Commit Snapshot Form */}
      <form onSubmit={(e) => void handleCommit(e)} className="p-3 border-b border-white/10 space-y-2 bg-slate-950/40">
        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
          Commit Current DAG State
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder={`Checkpoint note on ${activeBranch}...`}
            className="flex-1 bg-slate-950/80 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
          />
          <button
            type="submit"
            disabled={isLedgerLoading}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-400/40 text-xs font-mono font-semibold transition-colors disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            Save
          </button>
        </div>
      </form>

      {/* Branch Management Section */}
      {branchSummaries.length > 0 && (
        <div className="px-3 py-2 border-b border-white/10 space-y-1.5 bg-slate-950/35">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between">
            <span>Branches ({branchSummaries.length})</span>
            <span className="text-[9px] text-slate-500">Click to checkout</span>
          </div>
          <div className="space-y-1 max-h-28 overflow-y-auto pr-0.5">
            {branchSummaries.map((b, idx) => {
              const color = getBranchColor(b.branch_name, b.branch_name === 'main' ? 0 : idx);
              const isRenamingThis = renamingBranch === b.branch_name;
              const isCurrent = b.branch_name === activeBranch;
              return (
                <div
                  key={b.branch_name}
                  className={`flex items-center gap-1.5 px-2 py-1 rounded-md border text-[10px] font-mono ${
                    isCurrent
                      ? 'bg-purple-500/15 border-purple-400/35 text-slate-100'
                      : 'bg-slate-900/70 border-white/5 text-slate-300'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  {isRenamingThis ? (
                    <>
                      <input
                        type="text"
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleRenameSubmit(b.branch_name);
                          if (e.key === 'Escape') {
                            setRenamingBranch(null);
                            setRenameValue('');
                          }
                        }}
                        autoFocus
                        className="flex-1 min-w-0 bg-slate-950 border border-purple-400/50 rounded px-1.5 py-0.5 text-[10px] font-mono text-slate-100 focus:outline-none"
                      />
                      <button
                        onClick={() => void handleRenameSubmit(b.branch_name)}
                        title="Confirm Rename"
                        className="p-0.5 rounded text-emerald-300 hover:bg-emerald-500/20"
                      >
                        <Check className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => {
                          setRenamingBranch(null);
                          setRenameValue('');
                        }}
                        title="Cancel Rename"
                        className="p-0.5 rounded text-slate-400 hover:bg-white/10"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => void checkoutBranch(b.branch_name)}
                        className="flex-1 min-w-0 text-left truncate hover:text-cyan-300 transition-colors"
                        title={`Checkout branch ${b.branch_name} (${b.head_snapshot_id})`}
                      >
                        {b.branch_name}
                      </button>
                      <span className="text-slate-500 tabular-nums shrink-0">
                        {b.snapshot_count} · {b.head_tokens}t
                      </span>
                      {isCurrent && (
                        <span className="text-[8px] px-1 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                          ACTIVE
                        </span>
                      )}
                      {b.branch_name !== 'main' && (
                        <>
                          <button
                            onClick={() => {
                              setRenamingBranch(b.branch_name);
                              setRenameValue(b.branch_name);
                            }}
                            title={`Rename branch ${b.branch_name}`}
                            className="p-0.5 rounded text-slate-400 hover:text-cyan-300 hover:bg-white/5"
                          >
                            <Pencil className="w-2.5 h-2.5" />
                          </button>
                          <button
                            onClick={() => void handleDeleteBranch(b.branch_name)}
                            title={`Delete branch ${b.branch_name}`}
                            className="p-0.5 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/15"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Branch Filter Tabs */}
      <div className="px-3 py-2 border-b border-white/10 flex items-center gap-1.5 overflow-x-auto bg-slate-950/20">
        <button
          onClick={() => handleSelectBranchFilter(null)}
          className={`px-2 py-0.5 rounded text-[10px] font-mono whitespace-nowrap transition-colors ${
            branchFilter === null
              ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/40'
              : 'bg-slate-900 text-slate-400 hover:text-slate-200'
          }`}
        >
          All ({snapshots.length})
        </button>
        {branches.map((branch) => (
          <button
            key={branch}
            onClick={() => handleSelectBranchFilter(branch)}
            className={`px-2 py-0.5 rounded text-[10px] font-mono whitespace-nowrap transition-colors ${
              branchFilter === branch
                ? 'bg-purple-500/25 text-purple-200 border border-purple-400/40'
                : 'bg-slate-900 text-slate-400 hover:text-slate-200'
            }`}
          >
            {branch}
          </button>
        ))}
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {ledgerError && (
          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] font-mono text-rose-300">
            Ledger unavailable: {ledgerError}
          </div>
        )}

        {/* Active Snapshot Diff Result */}
        {snapshotDiff && (
          <div className="p-3 rounded-xl bg-purple-950/25 border border-purple-500/30 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-purple-300">
                <GitCompare className="w-3.5 h-3.5" />
                <span>{snapshotDiff.base_snapshot_id}</span>
                <ArrowRight className="w-3 h-3 text-slate-500" />
                <span>{snapshotDiff.target_snapshot_id}</span>
              </div>
              <button
                onClick={clearSnapshotDiff}
                className="text-slate-400 hover:text-slate-200"
                title="Close Diff"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-[10px] font-mono bg-slate-950/70 p-2 rounded-lg border border-white/5">
              <div>
                <span className="text-slate-500">SIMILARITY</span>
                <div className="text-slate-200 font-semibold">
                  {Math.round(snapshotDiff.prompt_diff.semantic_similarity * 100)}%
                </div>
              </div>
              <div>
                <span className="text-slate-500">TOKEN DELTA</span>
                <div
                  className={`font-semibold ${
                    snapshotDiff.token_delta > 0
                      ? 'text-amber-300'
                      : snapshotDiff.token_delta < 0
                      ? 'text-emerald-300'
                      : 'text-slate-300'
                  }`}
                >
                  {snapshotDiff.token_delta > 0
                    ? `+${snapshotDiff.token_delta}t`
                    : `${snapshotDiff.token_delta}t`}
                </div>
              </div>
              <div>
                <span className="text-slate-500">NODES Δ</span>
                <div className="text-slate-200 font-semibold">
                  +{snapshotDiff.added_nodes.length} / -{snapshotDiff.removed_nodes.length} / ~
                  {snapshotDiff.modified_nodes.length}
                </div>
              </div>
            </div>

            {(snapshotDiff.added_nodes.length > 0 ||
              snapshotDiff.removed_nodes.length > 0 ||
              snapshotDiff.modified_nodes.length > 0) && (
              <div className="space-y-1 text-[10px] font-mono">
                {snapshotDiff.added_nodes.map((n) => (
                  <div key={`add-${n.node_id}`} className="text-emerald-300 truncate">
                    + {n.title} ({n.type})
                  </div>
                ))}
                {snapshotDiff.removed_nodes.map((n) => (
                  <div key={`rem-${n.node_id}`} className="text-rose-300 truncate">
                    - {n.title} ({n.type})
                  </div>
                ))}
                {snapshotDiff.modified_nodes.map((n) => (
                  <div key={`mod-${n.node_id}`} className="text-amber-300 truncate">
                    ~ {n.title}: {n.details}
                  </div>
                ))}
              </div>
            )}

            <button
              onClick={handleSpawnDiffNode}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-purple-600/30 hover:bg-purple-600/45 text-purple-200 border border-purple-400/40 text-[11px] font-mono font-semibold transition-colors"
            >
              <GitCompare className="w-3.5 h-3.5" />
              Spawn Diff Node on Canvas
            </button>
          </div>
        )}

        {/* Snapshot History Cards */}
        {snapshots.length === 0 && !isLedgerLoading ? (
          <div className="text-center py-8 text-xs font-mono text-slate-500">
            No snapshots committed yet. Save your current DAG above.
          </div>
        ) : (
          snapshots.map((snap) => {
            const isActive = snap.snapshot_id === activeSnapshotId;
            const isForkingThis = forkTargetId === snap.snapshot_id;

            return (
              <div
                key={snap.snapshot_id}
                className={`p-3 rounded-xl border transition-all space-y-2 ${
                  isActive
                    ? 'bg-cyan-950/20 border-cyan-400/40 shadow-md shadow-cyan-950/30'
                    : 'bg-slate-950/55 border-white/10 hover:border-white/20'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-mono font-bold text-slate-100">
                        {snap.snapshot_id}
                      </span>
                      <span
                        className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                          snap.branch_name === 'main'
                            ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                            : 'bg-purple-500/20 text-purple-300 border-purple-500/30'
                        }`}
                      >
                        {snap.branch_name}
                      </span>
                      {isActive && (
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                          HEAD
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-200 font-sans mt-1 truncate">
                      {snap.commit_message || snap.label || 'Snapshot checkpoint'}
                    </p>
                  </div>

                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    {snap.total_tokens}t
                  </span>
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                  <span>
                    {snap.node_count} nodes · {snap.edge_count} edges
                  </span>
                  {snap.parent_id && <span>from {snap.parent_id}</span>}
                </div>

                {/* Inline branch fork form */}
                {isForkingThis && (
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="text"
                      value={forkBranchName}
                      onChange={(e) => setForkBranchName(e.target.value)}
                      placeholder="exp/branch-name"
                      autoFocus
                      className="flex-1 bg-slate-900 border border-purple-500/40 rounded px-2 py-1 text-[11px] font-mono text-slate-200 focus:outline-none"
                    />
                    <button
                      onClick={() => void handleForkSubmit(snap.snapshot_id)}
                      className="px-2 py-1 rounded bg-purple-600/40 text-purple-200 text-[10px] font-mono font-semibold hover:bg-purple-600/60"
                    >
                      Create
                    </button>
                    <button
                      onClick={() => {
                        setForkTargetId(null);
                        setForkBranchName('');
                      }}
                      className="px-1.5 py-1 rounded bg-slate-800 text-slate-400 text-[10px] font-mono"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {/* Card Actions */}
                <div className="flex items-center gap-1.5 pt-1 border-t border-white/5">
                  <button
                    onClick={() => void loadSnapshot(snap.snapshot_id)}
                    className="flex-1 flex items-center justify-center gap-1 py-1 px-2 rounded bg-slate-900 hover:bg-slate-800 text-slate-300 border border-white/5 text-[10px] font-mono transition-colors"
                    title="Restore Snapshot onto Canvas"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Restore
                  </button>

                  <button
                    onClick={() => void scrubToSnapshot(snap.snapshot_id)}
                    className="flex items-center justify-center gap-1 py-1 px-1.5 rounded bg-slate-900 hover:bg-amber-500/20 text-amber-300 border border-white/5 text-[10px] font-mono transition-colors"
                    title="Preview Snapshot in Time-Travel Scrubber"
                  >
                    <History className="w-3 h-3" />
                  </button>

                  <button
                    onClick={() => {
                      setForkTargetId(snap.snapshot_id);
                      setForkBranchName(`exp/${snap.snapshot_id}`);
                    }}
                    className="flex items-center justify-center gap-1 py-1 px-2 rounded bg-slate-900 hover:bg-purple-500/20 text-purple-300 border border-white/5 text-[10px] font-mono transition-colors"
                    title="Fork New Branch from Snapshot"
                  >
                    <GitBranch className="w-3 h-3" />
                    Fork
                  </button>

                  <button
                    onClick={() => void diffSnapshotAgainstLive(snap.snapshot_id)}
                    className="flex items-center justify-center gap-1 py-1 px-2 rounded bg-slate-900 hover:bg-cyan-500/20 text-cyan-300 border border-white/5 text-[10px] font-mono transition-colors"
                    title="Diff Snapshot Against Live Canvas"
                  >
                    <GitCompare className="w-3 h-3" />
                    Diff
                  </button>

                  <button
                    onClick={() => void deleteSnapshot(snap.snapshot_id)}
                    className="p-1 rounded bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 border border-white/5 transition-colors"
                    title="Delete Snapshot"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
