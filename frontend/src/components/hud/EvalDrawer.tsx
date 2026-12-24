import React, { useEffect, useMemo, useState } from 'react';
import {
  FlaskConical,
  X,
  Play,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Plus,
  Trash2,
  GitCompare,
  Copy,
  Check,
  Radio,
  AlertTriangle,
  History,
  ListChecks,
  Grid,
  Save,
  SplitSquareHorizontal,
  Download,
  CopyPlus,
  ShieldCheck,
  Search,
} from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import type {
  AssertionType,
  EvalAssertion,
  EvalCaseResult,
  EvalTarget,
  EvalTestCase,
} from '../../types/graph';
import {
  buildExportCsv,
  buildExportMarkdown,
  buildMatrixRows,
  filterMatrixRows,
  formatAssertionRule,
  formatPassRate,
  formatScoreDelta,
  getGateVerdictClasses,
  getRegressionBadgeClasses,
  getScoreBadgeClasses,
} from '../../utils/evalMath';
import { formatShortTimestamp } from '../../utils/timelineMath';

type EvalTab = 'matrix' | 'suites' | 'history';

const ASSERTION_TYPE_OPTIONS: Array<{ value: AssertionType; label: string }> = [
  { value: 'contains', label: 'Contains text' },
  { value: 'not_contains', label: 'Excludes text' },
  { value: 'regex', label: 'Regex match' },
  { value: 'max_tokens', label: 'Max tokens' },
  { value: 'min_tokens', label: 'Min tokens' },
  { value: 'similarity_to_reference', label: 'Reference similarity' },
  { value: 'json_valid', label: 'Valid JSON' },
];

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 7)}`;
}

export const EvalDrawer: React.FC = () => {
  const isEvalOpen = useGraphStore((s) => s.isEvalOpen);
  const setEvalOpen = useGraphStore((s) => s.setEvalOpen);
  const evalSuites = useGraphStore((s) => s.evalSuites);
  const selectedEvalSuiteId = useGraphStore((s) => s.selectedEvalSuiteId);
  const selectEvalSuite = useGraphStore((s) => s.selectEvalSuite);
  const evalRuns = useGraphStore((s) => s.evalRuns);
  const activeEvalRun = useGraphStore((s) => s.activeEvalRun);
  const evalComparison = useGraphStore((s) => s.evalComparison);
  const isEvalLoading = useGraphStore((s) => s.isEvalLoading);
  const isEvalRunning = useGraphStore((s) => s.isEvalRunning);
  const evalError = useGraphStore((s) => s.evalError);

  const branches = useGraphStore((s) => s.branches);
  const snapshots = useGraphStore((s) => s.snapshots);
  const activeBranch = useGraphStore((s) => s.activeBranch);

  const fetchEvalSuites = useGraphStore((s) => s.fetchEvalSuites);
  const fetchEvalRuns = useGraphStore((s) => s.fetchEvalRuns);
  const createEvalSuite = useGraphStore((s) => s.createEvalSuite);
  const updateEvalSuite = useGraphStore((s) => s.updateEvalSuite);
  const deleteEvalSuite = useGraphStore((s) => s.deleteEvalSuite);
  const runEvalSuite = useGraphStore((s) => s.runEvalSuite);
  const loadEvalRun = useGraphStore((s) => s.loadEvalRun);
  const deleteEvalRun = useGraphStore((s) => s.deleteEvalRun);
  const compareEvalRuns = useGraphStore((s) => s.compareEvalRuns);
  const clearEvalComparison = useGraphStore((s) => s.clearEvalComparison);
  const spawnDiffNodeFromEval = useGraphStore((s) => s.spawnDiffNodeFromEval);
  const evalValidation = useGraphStore((s) => s.evalValidation);
  const evalGateResult = useGraphStore((s) => s.evalGateResult);
  const duplicateEvalSuite = useGraphStore((s) => s.duplicateEvalSuite);
  const validateEvalSuiteDraft = useGraphStore((s) => s.validateEvalSuiteDraft);
  const exportEvalRun = useGraphStore((s) => s.exportEvalRun);
  const evaluateRegressionGate = useGraphStore((s) => s.evaluateRegressionGate);

  const [tab, setTab] = useState<EvalTab>('matrix');
  const [selectedTargetKeys, setSelectedTargetKeys] = useState<string[]>(['live_canvas']);
  const [baselineRunId, setBaselineRunId] = useState<string>('');
  const [candidateRunId, setCandidateRunId] = useState<string>('');
  const [inspectedCell, setInspectedCell] = useState<EvalCaseResult | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);
  const [matrixQuery, setMatrixQuery] = useState('');
  const [onlyFailedRows, setOnlyFailedRows] = useState(false);
  const [gateMaxRegressed, setGateMaxRegressed] = useState(0);
  const [gateMinPassRate, setGateMinPassRate] = useState(0.75);

  // Suite builder draft state
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftCases, setDraftCases] = useState<EvalTestCase[]>([]);
  const [isCreatingNewSuite, setIsCreatingNewSuite] = useState(false);

  const activeSuite = useMemo(
    () => evalSuites.find((s) => s.suite_id === selectedEvalSuiteId) ?? evalSuites[0] ?? null,
    [evalSuites, selectedEvalSuiteId]
  );

  // Build available eval target catalog (live canvas + branch heads + latest snapshots)
  const availableTargets = useMemo<EvalTarget[]>(() => {
    const items: EvalTarget[] = [
      {
        id: 'live_canvas',
        kind: 'live_canvas',
        label: `Live (${activeBranch})`,
        branch_name: activeBranch,
      },
    ];
    for (const branch of branches) {
      items.push({
        id: `branch:${branch}`,
        kind: 'branch_head',
        label: `Branch: ${branch}`,
        branch_name: branch,
      });
    }
    for (const snap of snapshots.slice(0, 6)) {
      items.push({
        id: `snap:${snap.snapshot_id}`,
        kind: 'snapshot',
        label: `${snap.snapshot_id}${snap.label ? ` · ${snap.label}` : ''}`,
        snapshot_id: snap.snapshot_id,
        branch_name: snap.branch_name,
      });
    }
    return items;
  }, [activeBranch, branches, snapshots]);

  // Sync draft editor when active suite changes
  useEffect(() => {
    if (!isCreatingNewSuite && activeSuite) {
      setDraftName(activeSuite.name);
      setDraftDesc(activeSuite.description);
      setDraftCases(JSON.parse(JSON.stringify(activeSuite.cases)) as EvalTestCase[]);
    }
  }, [activeSuite, isCreatingNewSuite]);

  // Default comparison dropdowns cleanly when runs load
  useEffect(() => {
    if (evalRuns.length >= 2) {
      if (!candidateRunId) setCandidateRunId(evalRuns[0].run_id);
      if (!baselineRunId) setBaselineRunId(evalRuns[1].run_id);
    } else if (evalRuns.length === 1 && !candidateRunId) {
      setCandidateRunId(evalRuns[0].run_id);
    }
  }, [evalRuns, baselineRunId, candidateRunId]);

  useEffect(() => {
    if (!isEvalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      setEvalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isEvalOpen, setEvalOpen]);

  if (!isEvalOpen) return null;

  const toggleTargetKey = (key: string) => {
    setSelectedTargetKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleRunMatrix = async () => {
    if (!activeSuite) return;
    const targets = availableTargets.filter((t) => selectedTargetKeys.includes(t.id));
    if (targets.length === 0) return;
    setInspectedCell(null);
    const run = await runEvalSuite({
      suiteId: activeSuite.suite_id,
      targets,
      baselineRunId: baselineRunId || null,
    });
    if (run) {
      setTab('matrix');
      setCandidateRunId(run.run_id);
    }
  };

  const handleStartNewSuite = () => {
    setIsCreatingNewSuite(true);
    setDraftName('Custom Eval Suite');
    setDraftDesc('');
    setDraftCases([
      {
        id: makeId('case'),
        name: 'Primary Check',
        prompt_override: '',
        reference_output: '',
        assertions: [
          { id: makeId('a'), type: 'contains', label: 'Expected phrase', value: '', weight: 1.0 },
        ],
      },
    ]);
    setTab('suites');
  };

  const handleSaveSuite = async () => {
    const cleanName = draftName.trim();
    if (!cleanName) return;
    const cleanedCases = draftCases.map((c) => ({
      ...c,
      name: c.name.trim() || 'Untitled Case',
      prompt_override: c.prompt_override?.trim() ? c.prompt_override.trim() : null,
      reference_output: c.reference_output?.trim() ? c.reference_output.trim() : null,
    }));

    if (isCreatingNewSuite || !activeSuite) {
      const created = await createEvalSuite({
        name: cleanName,
        description: draftDesc.trim(),
        cases: cleanedCases,
      });
      if (created) {
        setIsCreatingNewSuite(false);
      }
    } else {
      await updateEvalSuite(activeSuite.suite_id, {
        name: cleanName,
        description: draftDesc.trim(),
        cases: cleanedCases,
      });
    }
  };

  const handleAddCase = () => {
    setDraftCases((prev) => [
      ...prev,
      {
        id: makeId('case'),
        name: `Test Case ${prev.length + 1}`,
        prompt_override: '',
        reference_output: '',
        assertions: [
          { id: makeId('a'), type: 'contains', label: 'Contains keyword', value: '', weight: 1.0 },
        ],
      },
    ]);
  };

  const handleRemoveCase = (caseId: string) => {
    setDraftCases((prev) => prev.filter((c) => c.id !== caseId));
  };

  const handleUpdateCase = (caseId: string, patch: Partial<EvalTestCase>) => {
    setDraftCases((prev) => prev.map((c) => (c.id === caseId ? { ...c, ...patch } : c)));
  };

  const handleAddAssertion = (caseId: string) => {
    setDraftCases((prev) =>
      prev.map((c) =>
        c.id === caseId
          ? {
              ...c,
              assertions: [
                ...c.assertions,
                {
                  id: makeId('a'),
                  type: 'contains',
                  label: 'New Assertion',
                  value: '',
                  weight: 1.0,
                },
              ],
            }
          : c
      )
    );
  };

  const handleUpdateAssertion = (
    caseId: string,
    assertionId: string,
    patch: Partial<EvalAssertion>
  ) => {
    setDraftCases((prev) =>
      prev.map((c) =>
        c.id === caseId
          ? {
              ...c,
              assertions: c.assertions.map((a) =>
                a.id === assertionId ? { ...a, ...patch } : a
              ),
            }
          : c
      )
    );
  };

  const handleRemoveAssertion = (caseId: string, assertionId: string) => {
    setDraftCases((prev) =>
      prev.map((c) =>
        c.id === caseId
          ? { ...c, assertions: c.assertions.filter((a) => a.id !== assertionId) }
          : c
      )
    );
  };

  const handleCompareRuns = async () => {
    if (!baselineRunId || !candidateRunId || baselineRunId === candidateRunId) return;
    await compareEvalRuns(baselineRunId, candidateRunId);
  };

  const handleCopyMarkdown = () => {
    if (!activeEvalRun) return;
    const md = buildExportMarkdown(activeEvalRun, evalComparison);
    void navigator.clipboard.writeText(md);
    setCopiedReport(true);
    setTimeout(() => setCopiedReport(false), 1800);
  };

  const handleDownloadCsv = async () => {
    if (!activeEvalRun) return;
    const remoteCsv = await exportEvalRun(activeEvalRun.run_id, 'csv');
    const csvContent = remoteCsv ?? buildExportCsv(activeEvalRun);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeEvalRun.run_id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRunGate = async () => {
    if (!baselineRunId || !candidateRunId || baselineRunId === candidateRunId) return;
    await evaluateRegressionGate({
      baselineRunId,
      candidateRunId,
      maxRegressed: gateMaxRegressed,
      minPassRate: gateMinPassRate,
    });
  };

  const handleSpawnDiffForRow = (caseName: string, rowCells: EvalCaseResult[]) => {
    if (rowCells.length < 2) return;
    const [a, b] = rowCells;
    void spawnDiffNodeFromEval(
      caseName,
      { label: a.target_label, output: a.output },
      { label: b.target_label, output: b.output }
    );
  };

  const matrix = activeEvalRun ? buildMatrixRows(activeEvalRun) : { targets: [], rows: [] };
  const visibleMatrixRows = filterMatrixRows(matrix.rows, {
    query: matrixQuery,
    onlyFailed: onlyFailedRows,
  });

  return (
    <aside
      role="dialog"
      aria-label="Automated Eval & Regression Suite"
      className="loom-drawer-right absolute top-3 right-4 bottom-4 w-[480px] max-w-[calc(100vw-2rem)] z-30 glass-panel rounded-2xl border border-white/[0.09] shadow-obsidian flex flex-col overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="h-[2px] w-full bg-gradient-to-r from-transparent via-emerald-400/85 to-transparent shrink-0"
      />
      {/* Header */}
      <div className="glass-panel-header px-4 py-3 flex items-center justify-between border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 flex items-center justify-center shrink-0">
            <FlaskConical className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-[13px] font-display font-semibold tracking-wide text-slate-100 truncate">
              Eval & Regression Suite
            </h2>
            <p className="text-[10px] font-mono text-slate-400 truncate">
              {evalSuites.length} suites · {evalRuns.length} runs saved
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              void fetchEvalSuites();
              void fetchEvalRuns();
            }}
            aria-label="Refresh Evals"
            title="Refresh Evals"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isEvalLoading ? 'motion-safe:animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setEvalOpen(false)}
            aria-label="Close Eval Drawer"
            title="Close Eval Drawer"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-white/5 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Suite Selector + Run CTA */}
      <div className="px-3 py-2.5 border-b border-white/10 bg-slate-950/45 flex items-center gap-2">
        <select
          aria-label="Select eval suite"
          value={activeSuite?.suite_id ?? ''}
          onChange={(e) => {
            setIsCreatingNewSuite(false);
            selectEvalSuite(e.target.value || null);
          }}
          className="flex-1 min-w-0 bg-slate-950/90 border border-white/10 rounded-lg px-2 py-1.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-400/60"
        >
          {evalSuites.length === 0 && <option value="">No suites</option>}
          {evalSuites.map((s) => (
            <option key={s.suite_id} value={s.suite_id}>
              {s.name} ({s.cases.length} cases)
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={handleStartNewSuite}
          aria-label="Create New Eval Suite"
          title="Create New Eval Suite"
          className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-white/10 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => void handleRunMatrix()}
          disabled={isEvalRunning || !activeSuite || selectedTargetKeys.length === 0}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/40 text-xs font-mono font-semibold transition-colors disabled:opacity-45 shrink-0"
        >
          <Play className={`w-3.5 h-3.5 ${isEvalRunning ? 'motion-safe:animate-spin' : ''}`} />
          <span>{isEvalRunning ? 'Running...' : 'Run Suite'}</span>
        </button>
      </div>

      {/* Tabs */}
      <div className="px-3 pt-2 border-b border-white/10 bg-slate-950/35 flex items-center gap-1">
        {(
          [
            { id: 'matrix', label: 'Matrix', icon: Grid },
            { id: 'suites', label: 'Suites', icon: ListChecks },
            { id: 'history', label: 'History & Diff', icon: History },
          ] as Array<{ id: EvalTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-t-lg text-[11px] font-mono border-b-2 transition-colors ${
                active
                  ? 'border-emerald-400 text-emerald-200 bg-emerald-500/10 font-semibold'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-3 h-3" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Error Banner */}
      {evalError && (
        <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/35 text-[10px] font-mono text-rose-200">
          {evalError}
        </div>
      )}

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-slate-950/60">
        {tab === 'matrix' && (
          <>
            {/* Target Selection Chips */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-slate-400">
                <span>Eval Targets ({selectedTargetKeys.length} selected)</span>
                <span className="text-[9px] text-slate-500">Compare across branches</span>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {availableTargets.map((target) => {
                  const selected = selectedTargetKeys.includes(target.id);
                  return (
                    <button
                      key={target.id}
                      type="button"
                      onClick={() => toggleTargetKey(target.id)}
                      className={`px-2 py-1 rounded-md border text-[10px] font-mono transition-colors ${
                        selected
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/45'
                          : 'bg-slate-900/70 text-slate-400 border-white/10 hover:text-slate-200'
                      }`}
                    >
                      {target.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Run Summary KPI Strip */}
            {activeEvalRun ? (
              <>
                <div className="grid grid-cols-4 gap-1.5">
                  <div className="rounded-lg bg-slate-900/80 border border-white/10 p-2">
                    <div className="text-[9px] font-mono uppercase text-slate-500">Pass Rate</div>
                    <div className="text-sm font-mono font-bold tabular-nums text-emerald-300">
                      {formatPassRate(activeEvalRun.overall_pass_rate)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900/80 border border-white/10 p-2">
                    <div className="text-[9px] font-mono uppercase text-slate-500">Avg Score</div>
                    <div className="text-sm font-mono font-bold tabular-nums text-cyan-300">
                      {Math.round(activeEvalRun.overall_avg_score * 100)}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900/80 border border-white/10 p-2">
                    <div className="text-[9px] font-mono uppercase text-slate-500">Cells</div>
                    <div className="text-sm font-mono font-bold tabular-nums text-slate-200">
                      {activeEvalRun.passed_count}/{activeEvalRun.total_cells}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-900/80 border border-white/10 p-2">
                    <div className="text-[9px] font-mono uppercase text-slate-500">Mode</div>
                    <div
                      className={`text-[10px] font-mono font-semibold flex items-center gap-1 mt-0.5 ${
                        activeEvalRun.inference_mode === 'ollama'
                          ? 'text-emerald-300'
                          : 'text-amber-300'
                      }`}
                    >
                      {activeEvalRun.inference_mode === 'ollama' ? (
                        <Radio className="w-3 h-3" />
                      ) : (
                        <AlertTriangle className="w-3 h-3" />
                      )}
                      {activeEvalRun.inference_mode === 'ollama' ? 'Live' : 'Fallback'}
                    </div>
                  </div>
                </div>

                {/* Matrix Search & Filter */}
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      aria-label="Filter eval matrix cases"
                      value={matrixQuery}
                      onChange={(e) => setMatrixQuery(e.target.value)}
                      placeholder="Filter cases..."
                      className="w-full bg-slate-950/90 border border-white/10 rounded-md pl-6 pr-2 py-1 text-[10px] font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/50"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setOnlyFailedRows((prev) => !prev)}
                    className={`px-2 py-1 rounded-md border text-[10px] font-mono transition-colors ${
                      onlyFailedRows
                        ? 'bg-rose-500/20 text-rose-200 border-rose-400/45'
                        : 'bg-slate-900 text-slate-400 border-white/10 hover:text-slate-200'
                    }`}
                  >
                    Only Failed
                  </button>
                </div>

                {/* Case x Target Matrix Table */}
                <div className="overflow-x-auto rounded-xl border border-white/10 bg-slate-950/85">
                  <table className="w-full text-[10px] font-mono border-collapse">
                    <thead>
                      <tr className="border-b border-white/10 bg-slate-900/70">
                        <th className="text-left px-2.5 py-2 text-slate-400 font-semibold sticky left-0 bg-slate-900/95">
                          Test Case
                        </th>
                        {matrix.targets.map((t) => {
                          const summary = activeEvalRun.target_summaries.find(
                            (s) => s.target_id === t.id
                          );
                          return (
                            <th key={t.id} className="text-left px-2 py-2 text-slate-300 font-semibold min-w-[100px]">
                              <div className="truncate max-w-[115px]" title={t.label}>
                                {t.label}
                              </div>
                              {summary && (
                                <div className="text-[9px] text-slate-500 tabular-nums font-normal">
                                  {formatPassRate(summary.pass_rate)} · avg {Math.round(summary.avg_score * 100)}%
                                </div>
                              )}
                            </th>
                          );
                        })}
                        {matrix.targets.length >= 2 && (
                          <th className="px-2 py-2 text-slate-500 text-right">Diff</th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleMatrixRows.map((row) => {
                        const rowCells = matrix.targets
                          .map((t) => row.cells[t.id])
                          .filter(Boolean);
                        return (
                          <tr
                            key={row.case_id}
                            className="border-b border-white/5 last:border-b-0 hover:bg-white/[0.02]"
                          >
                            <td className="px-2.5 py-2 text-slate-200 font-medium sticky left-0 bg-slate-950/95">
                              {row.case_name}
                            </td>
                            {matrix.targets.map((t) => {
                              const cell = row.cells[t.id];
                              if (!cell) {
                                return (
                                  <td key={t.id} className="px-2 py-2 text-slate-600">
                                    —
                                  </td>
                                );
                              }
                              const isSelected =
                                inspectedCell?.case_id === cell.case_id &&
                                inspectedCell?.target_id === cell.target_id;
                              return (
                                <td key={t.id} className="px-2 py-1.5">
                                  <button
                                    onClick={() => setInspectedCell(cell)}
                                    className={`w-full text-left px-2 py-1 rounded-md border transition-all ${getScoreBadgeClasses(
                                      cell.score,
                                      cell.passed
                                    )} ${isSelected ? 'ring-1 ring-cyan-400' : ''}`}
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="inline-flex items-center gap-0.5 font-semibold tabular-nums">
                                        {cell.passed ? (
                                          <CheckCircle2 className="w-2.5 h-2.5" />
                                        ) : (
                                          <XCircle className="w-2.5 h-2.5" />
                                        )}
                                        {Math.round(cell.score * 100)}%
                                      </span>
                                      <span className="text-[9px] opacity-75 tabular-nums">
                                        {cell.total_context_tokens}t
                                      </span>
                                    </div>
                                  </button>
                                </td>
                              );
                            })}
                            {matrix.targets.length >= 2 && (
                              <td className="px-2 py-1.5 text-right">
                                <button
                                  onClick={() => handleSpawnDiffForRow(row.case_name, rowCells)}
                                  title="Spawn DiffForkNode comparing first two target outputs"
                                  className="p-1 rounded bg-purple-500/15 hover:bg-purple-500/30 text-purple-300 border border-purple-500/30"
                                >
                                  <SplitSquareHorizontal className="w-3 h-3" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Matrix Toolbar */}
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>
                    Run <span className="text-slate-200">{activeEvalRun.run_id}</span> ·{' '}
                    {formatShortTimestamp(activeEvalRun.created_at)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => void handleDownloadCsv()}
                      className="flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-300"
                    >
                      <Download className="w-3 h-3 text-emerald-400" />
                      CSV
                    </button>
                    <button
                      onClick={handleCopyMarkdown}
                      className="flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-white/10 text-slate-300"
                    >
                      {copiedReport ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3 text-cyan-400" />
                      )}
                      {copiedReport ? 'Copied' : 'Copy MD'}
                    </button>
                  </div>
                </div>

                {/* Inspected Cell Details */}
                {inspectedCell && (
                  <div className="rounded-xl border border-cyan-500/30 bg-slate-900/80 p-3 space-y-2.5 text-[10px] font-mono">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-100">
                          {inspectedCell.case_name}
                        </div>
                        <div className="text-slate-400">
                          {inspectedCell.target_label} · {inspectedCell.total_context_tokens} ctx /{' '}
                          {inspectedCell.completion_tokens} out tokens ·{' '}
                          {Math.round(inspectedCell.latency_ms)}ms
                          {inspectedCell.reference_similarity !== null &&
                            inspectedCell.reference_similarity !== undefined && (
                              <> · ref sim {inspectedCell.reference_similarity.toFixed(2)}</>
                            )}
                        </div>
                      </div>
                      <button
                        onClick={() => setInspectedCell(null)}
                        className="p-0.5 text-slate-500 hover:text-slate-200"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[9px] uppercase text-slate-500">Output</div>
                      <div className="rounded-lg bg-slate-950/90 border border-white/5 p-2 text-slate-200 whitespace-pre-wrap leading-relaxed max-h-28 overflow-y-auto">
                        {inspectedCell.output || '(empty output)'}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[9px] uppercase text-slate-500">
                        Assertions ({inspectedCell.assertion_results.length})
                      </div>
                      {inspectedCell.assertion_results.map((ar) => (
                        <div
                          key={ar.assertion_id}
                          className={`px-2 py-1.5 rounded-md border flex items-start justify-between gap-2 ${
                            ar.passed
                              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                              : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold flex items-center gap-1">
                              {ar.passed ? (
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                              ) : (
                                <XCircle className="w-3 h-3 shrink-0" />
                              )}
                              <span className="truncate">{ar.label}</span>
                            </div>
                            <div className="text-[9px] opacity-80">{ar.message}</div>
                          </div>
                          <span className="shrink-0 tabular-nums font-semibold">
                            {Math.round(ar.score * 100)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-white/10 bg-slate-900/40 p-6 text-center space-y-2">
                <FlaskConical className="w-6 h-6 text-emerald-400/70 mx-auto" />
                <div className="text-xs font-mono text-slate-300">No eval run loaded yet</div>
                <p className="text-[10px] font-mono text-slate-500">
                  Select one or more branches/snapshots above and click Run Suite to populate the
                  Case × Target scoring matrix.
                </p>
              </div>
            )}
          </>
        )}

        {tab === 'suites' && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase text-slate-400">
                <span>{isCreatingNewSuite ? 'New Eval Suite' : 'Edit Suite'}</span>
                <div className="flex items-center gap-1">
                  {activeSuite && !isCreatingNewSuite && (
                    <>
                      <button
                        onClick={() => void duplicateEvalSuite(activeSuite.suite_id)}
                        title="Duplicate suite"
                        className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-slate-300 border border-white/10"
                      >
                        <CopyPlus className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => void deleteEvalSuite(activeSuite.suite_id)}
                        className="flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => void validateEvalSuiteDraft(draftName, draftCases)}
                    title="Validate draft assertions"
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30"
                  >
                    <ShieldCheck className="w-3 h-3" />
                    Check
                  </button>
                  <button
                    onClick={() => void handleSaveSuite()}
                    className="flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/40 font-semibold"
                  >
                    <Save className="w-3 h-3" />
                    Save Suite
                  </button>
                </div>
              </div>

              {evalValidation && (
                <div
                  className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-mono space-y-0.5 ${
                    evalValidation.valid
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  }`}
                >
                  <div className="font-semibold">
                    {evalValidation.valid
                      ? `Valid draft (${evalValidation.issues.length} warning${evalValidation.issues.length === 1 ? '' : 's'})`
                      : `Validation failed (${evalValidation.issues.length} issue${evalValidation.issues.length === 1 ? '' : 's'})`}
                  </div>
                  {evalValidation.issues.map((issue, i) => (
                    <div key={`${issue.severity}-${i}`} className="text-[9px] opacity-90">
                      [{issue.severity.toUpperCase()}] {issue.message}
                    </div>
                  ))}
                </div>
              )}

              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="Suite name"
                className="w-full bg-slate-950/90 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-emerald-400/60"
              />
              <textarea
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                placeholder="Suite description..."
                rows={2}
                className="w-full bg-slate-950/90 border border-white/10 rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-slate-200 focus:outline-none focus:border-emerald-400/60 resize-none"
              />
            </div>

            <div className="flex items-center justify-between text-[10px] font-mono uppercase text-slate-400">
              <span>Test Cases ({draftCases.length})</span>
              <button
                onClick={handleAddCase}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30"
              >
                <Plus className="w-3 h-3" />
                Add Case
              </button>
            </div>

            <div className="space-y-2.5">
              {draftCases.map((tc) => (
                <div
                  key={tc.id}
                  className="rounded-xl border border-white/10 bg-slate-900/75 p-2.5 space-y-2"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={tc.name}
                      onChange={(e) => handleUpdateCase(tc.id, { name: e.target.value })}
                      className="flex-1 bg-slate-950 border border-white/10 rounded px-2 py-1 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-400/50"
                      placeholder="Case name"
                    />
                    <button
                      onClick={() => handleRemoveCase(tc.id)}
                      title="Remove Case"
                      className="p-1 rounded text-slate-500 hover:text-rose-300 hover:bg-rose-500/15"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <input
                    type="text"
                    value={tc.prompt_override ?? ''}
                    onChange={(e) => handleUpdateCase(tc.id, { prompt_override: e.target.value })}
                    placeholder="Optional prompt override (blank = use DAG query)"
                    className="w-full bg-slate-950 border border-white/10 rounded px-2 py-1 text-[10px] font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/50"
                  />

                  <input
                    type="text"
                    value={tc.reference_output ?? ''}
                    onChange={(e) => handleUpdateCase(tc.id, { reference_output: e.target.value })}
                    placeholder="Optional reference output (for similarity scoring)"
                    className="w-full bg-slate-950 border border-white/10 rounded px-2 py-1 text-[10px] font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/50"
                  />

                  <div className="space-y-1.5 pt-1 border-t border-white/5">
                    <div className="flex items-center justify-between text-[9px] font-mono uppercase text-slate-500">
                      <span>Assertions ({tc.assertions.length})</span>
                      <button
                        onClick={() => handleAddAssertion(tc.id)}
                        className="text-cyan-300 hover:text-cyan-200 flex items-center gap-0.5"
                      >
                        <Plus className="w-2.5 h-2.5" /> Add
                      </button>
                    </div>
                    {tc.assertions.map((a) => (
                      <div key={a.id} className="space-y-1 rounded-md bg-slate-950/80 border border-white/5 p-1.5">
                        <div className="flex items-center gap-1">
                          <select
                            value={a.type}
                            onChange={(e) =>
                              handleUpdateAssertion(tc.id, a.id, {
                                type: e.target.value as AssertionType,
                              })
                            }
                            className="bg-slate-900 border border-white/10 rounded px-1.5 py-0.5 text-[10px] font-mono text-slate-200"
                          >
                            {ASSERTION_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={a.label}
                            onChange={(e) =>
                              handleUpdateAssertion(tc.id, a.id, { label: e.target.value })
                            }
                            placeholder="Label"
                            className="flex-1 min-w-0 bg-slate-900 border border-white/10 rounded px-1.5 py-0.5 text-[10px] font-mono text-slate-200"
                          />
                          <button
                            onClick={() => handleRemoveAssertion(tc.id, a.id)}
                            className="p-0.5 text-slate-500 hover:text-rose-300"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          {a.type === 'similarity_to_reference' ? (
                            <input
                              type="number"
                              min={0}
                              max={1}
                              step={0.05}
                              value={a.threshold ?? 0.5}
                              onChange={(e) =>
                                handleUpdateAssertion(tc.id, a.id, {
                                  threshold: Number(e.target.value),
                                })
                              }
                              className="flex-1 bg-slate-900 border border-white/10 rounded px-1.5 py-0.5 text-[10px] font-mono text-slate-200"
                              title="Minimum semantic similarity threshold (0..1)"
                            />
                          ) : a.type !== 'json_valid' ? (
                            <input
                              type="text"
                              value={a.value ?? ''}
                              onChange={(e) =>
                                handleUpdateAssertion(tc.id, a.id, { value: e.target.value })
                              }
                              placeholder={
                                a.type === 'max_tokens' || a.type === 'min_tokens'
                                  ? 'Token count'
                                  : a.type === 'regex'
                                  ? 'Pattern e.g. rbi|4\\.2'
                                  : 'Substring'
                              }
                              className="flex-1 bg-slate-900 border border-white/10 rounded px-1.5 py-0.5 text-[10px] font-mono text-slate-200"
                            />
                          ) : (
                            <span className="flex-1 text-[9px] font-mono text-slate-500 px-1">
                              {formatAssertionRule(a)}
                            </span>
                          )}
                          <input
                            type="number"
                            min={0.1}
                            step={0.5}
                            value={a.weight}
                            onChange={(e) =>
                              handleUpdateAssertion(tc.id, a.id, {
                                weight: Math.max(0.1, Number(e.target.value) || 1),
                              })
                            }
                            className="w-14 bg-slate-900 border border-white/10 rounded px-1.5 py-0.5 text-[10px] font-mono text-slate-300 text-right tabular-nums"
                            title="Assertion weight"
                          />
                        </div>
                        {(a.type === 'contains' ||
                          a.type === 'not_contains' ||
                          a.type === 'regex') && (
                          <label className="inline-flex items-center gap-1 text-[9px] font-mono text-slate-400 px-0.5 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={Boolean(a.case_sensitive)}
                              onChange={(e) =>
                                handleUpdateAssertion(tc.id, a.id, {
                                  case_sensitive: e.target.checked,
                                })
                              }
                              className="accent-cyan-400"
                            />
                            Case-sensitive
                          </label>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'history' && (
          <div className="space-y-3">
            {/* Regression Compare Box */}
            <div className="rounded-xl border border-white/10 bg-slate-900/75 p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase text-slate-400">
                <span className="flex items-center gap-1">
                  <GitCompare className="w-3 h-3 text-purple-400" />
                  Regression Diff
                </span>
                {evalComparison && (
                  <button
                    onClick={clearEvalComparison}
                    className="text-[9px] text-slate-500 hover:text-slate-300"
                  >
                    Clear
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <select
                  aria-label="Baseline eval run"
                  value={baselineRunId}
                  onChange={(e) => setBaselineRunId(e.target.value)}
                  className="bg-slate-950 border border-white/10 rounded px-1.5 py-1 text-[10px] font-mono text-slate-200"
                >
                  <option value="">Baseline run...</option>
                  {evalRuns.map((r) => (
                    <option key={r.run_id} value={r.run_id}>
                      {r.run_id} ({formatPassRate(r.overall_pass_rate)})
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Candidate eval run"
                  value={candidateRunId}
                  onChange={(e) => setCandidateRunId(e.target.value)}
                  className="bg-slate-950 border border-white/10 rounded px-1.5 py-1 text-[10px] font-mono text-slate-200"
                >
                  <option value="">Candidate run...</option>
                  {evalRuns.map((r) => (
                    <option key={r.run_id} value={r.run_id}>
                      {r.run_id} ({formatPassRate(r.overall_pass_rate)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[9px] font-mono text-slate-400">
                <label className="flex items-center justify-between gap-1 bg-slate-950/70 border border-white/5 rounded px-1.5 py-1">
                  <span>Max regressed</span>
                  <input
                    type="number"
                    min={0}
                    value={gateMaxRegressed}
                    onChange={(e) => setGateMaxRegressed(Math.max(0, Number(e.target.value) || 0))}
                    className="w-10 bg-slate-900 border border-white/10 rounded px-1 py-0.5 text-slate-200 text-right tabular-nums"
                  />
                </label>
                <label className="flex items-center justify-between gap-1 bg-slate-950/70 border border-white/5 rounded px-1.5 py-1">
                  <span>Min pass</span>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={gateMinPassRate}
                    onChange={(e) =>
                      setGateMinPassRate(Math.max(0, Math.min(1, Number(e.target.value) || 0)))
                    }
                    className="w-12 bg-slate-900 border border-white/10 rounded px-1 py-0.5 text-slate-200 text-right tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => void handleCompareRuns()}
                  disabled={!baselineRunId || !candidateRunId || baselineRunId === candidateRunId}
                  className="py-1 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 border border-purple-400/40 text-[10px] font-mono font-semibold disabled:opacity-40"
                >
                  Compare Runs
                </button>
                <button
                  onClick={() => void handleRunGate()}
                  disabled={!baselineRunId || !candidateRunId || baselineRunId === candidateRunId}
                  className="py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 text-[10px] font-mono font-semibold disabled:opacity-40"
                >
                  Run CI Gate
                </button>
              </div>

              {evalGateResult && (
                <div
                  className={`rounded-lg border px-2 py-1.5 text-[10px] font-mono space-y-0.5 ${getGateVerdictClasses(
                    evalGateResult.passed
                  )}`}
                >
                  <div className="font-bold">
                    CI Gate: {evalGateResult.passed ? 'PASSED' : 'BLOCKED'}
                  </div>
                  {evalGateResult.reasons.map((reason, idx) => (
                    <div key={idx} className="text-[9px] opacity-90">
                      • {reason}
                    </div>
                  ))}
                </div>
              )}

              {evalComparison && (
                <div className="space-y-1.5 pt-2 border-t border-white/5 text-[10px] font-mono">
                  <div className="text-slate-200 font-semibold">{evalComparison.summary_text}</div>
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {evalComparison.items.map((item) => (
                      <div
                        key={`${item.case_id}-${item.target_id}-${item.status}`}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-slate-950/80 border border-white/5"
                      >
                        <div className="min-w-0">
                          <div className="text-slate-200 truncate">{item.case_name}</div>
                          <div className="text-[9px] text-slate-500 truncate">
                            {item.target_label}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[9px] tabular-nums text-slate-300">
                            {formatScoreDelta(item.score_delta)}
                          </span>
                          <span
                            className={`text-[9px] uppercase px-1.5 py-0.5 rounded border font-semibold ${getRegressionBadgeClasses(
                              item.status
                            )}`}
                          >
                            {item.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Persisted Run History */}
            <div className="space-y-1.5">
              <div className="text-[10px] font-mono uppercase text-slate-400">
                Saved Runs ({evalRuns.length})
              </div>
              {evalRuns.length === 0 ? (
                <div className="text-[10px] font-mono text-slate-500 text-center py-4">
                  No eval runs recorded yet.
                </div>
              ) : (
                evalRuns.map((run) => {
                  const isActive = activeEvalRun?.run_id === run.run_id;
                  return (
                    <div
                      key={run.run_id}
                      className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-[10px] font-mono ${
                        isActive
                          ? 'bg-emerald-500/10 border-emerald-400/35'
                          : 'bg-slate-900/75 border-white/5'
                      }`}
                    >
                      <button
                        onClick={() => {
                          void loadEvalRun(run.run_id);
                          setTab('matrix');
                        }}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-100 font-semibold">{run.run_id}</span>
                          <span className="text-slate-400 truncate">{run.suite_name}</span>
                        </div>
                        <div className="text-[9px] text-slate-500 tabular-nums">
                          {formatPassRate(run.overall_pass_rate)} pass · avg{' '}
                          {Math.round(run.overall_avg_score * 100)}% · {run.target_count} targets ·{' '}
                          {formatShortTimestamp(run.created_at)}
                        </div>
                      </button>
                      <button
                        onClick={() => void deleteEvalRun(run.run_id)}
                        title="Delete Eval Run"
                        className="p-1 rounded text-slate-500 hover:text-rose-300 hover:bg-rose-500/15"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
