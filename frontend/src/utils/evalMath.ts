import type {
  EvalAssertion,
  EvalCaseResult,
  EvalRun,
  EvalRunCompareResponse,
  EvalTarget,
  RegressionStatus,
} from '../types/graph';

export type ScoreTier = 'high' | 'medium' | 'low';

export interface EvalMatrixRow {
  case_id: string;
  case_name: string;
  cells: Record<string, EvalCaseResult>;
}

export function getScoreColorTier(score: number): ScoreTier {
  if (score >= 0.8) return 'high';
  if (score >= 0.5) return 'medium';
  return 'low';
}

export function getScoreBadgeClasses(score: number, passed?: boolean): string {
  const tier = getScoreColorTier(score);
  if (passed === false && tier === 'high') {
    return 'bg-amber-500/20 text-amber-300 border-amber-400/40';
  }
  if (tier === 'high') return 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35';
  if (tier === 'medium') return 'bg-amber-500/15 text-amber-300 border-amber-400/35';
  return 'bg-rose-500/15 text-rose-300 border-rose-400/35';
}

export function getRegressionBadgeClasses(status: RegressionStatus): string {
  switch (status) {
    case 'regressed':
      return 'bg-rose-500/20 text-rose-300 border-rose-400/40';
    case 'improved':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40';
    case 'new':
      return 'bg-cyan-500/20 text-cyan-300 border-cyan-400/40';
    case 'removed':
      return 'bg-slate-700/40 text-slate-400 border-white/10';
    default:
      return 'bg-slate-800/60 text-slate-300 border-white/10';
  }
}

export function formatPassRate(rate: number): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(rate) ? rate : 0));
  return `${Math.round(clamped * 100)}%`;
}

export function formatScoreDelta(delta: number | null | undefined): string {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return '—';
  const pct = Math.round(delta * 100);
  if (pct === 0) return '0%';
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

export function formatAssertionRule(assertion: EvalAssertion): string {
  const caseSuffix = assertion.case_sensitive ? ' (case-sensitive)' : '';
  switch (assertion.type) {
    case 'contains':
      return `contains "${assertion.value ?? ''}"${caseSuffix}`;
    case 'not_contains':
      return `excludes "${assertion.value ?? ''}"${caseSuffix}`;
    case 'regex':
      return `matches /${assertion.value ?? ''}/${assertion.case_sensitive ? '' : 'i'}`;
    case 'max_tokens':
      return `<= ${assertion.value ?? '?'} tokens`;
    case 'min_tokens':
      return `>= ${assertion.value ?? '?'} tokens`;
    case 'similarity_to_reference':
      return `sim >= ${(assertion.threshold ?? 0.5).toFixed(2)}`;
    case 'json_valid':
      return 'valid JSON';
  }
}

export function buildMatrixRows(run: EvalRun): {
  targets: EvalTarget[];
  rows: EvalMatrixRow[];
} {
  const rowOrder: string[] = [];
  const rowMap = new Map<string, EvalMatrixRow>();

  for (const res of run.results) {
    let row = rowMap.get(res.case_id);
    if (!row) {
      row = {
        case_id: res.case_id,
        case_name: res.case_name,
        cells: {},
      };
      rowMap.set(res.case_id, row);
      rowOrder.push(res.case_id);
    }
    row.cells[res.target_id] = res;
  }

  return {
    targets: run.targets,
    rows: rowOrder.map((id) => rowMap.get(id)!),
  };
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

export function buildExportMarkdown(
  run: EvalRun,
  comparison?: EvalRunCompareResponse | null
): string {
  const lines: string[] = [
    `# Loom Eval Report — ${run.suite_name}`,
    '',
    `- **Run ID:** \`${run.run_id}\``,
    `- **Created:** ${run.created_at}`,
    `- **Inference Mode:** ${run.inference_mode}`,
    `- **Pass Rate:** ${formatPassRate(run.overall_pass_rate)} (${run.passed_count}/${run.total_cells})`,
    `- **Avg Score:** ${(run.overall_avg_score * 100).toFixed(1)}%`,
    '',
  ];

  const { targets, rows } = buildMatrixRows(run);
  if (targets.length > 0 && rows.length > 0) {
    lines.push('## Matrix');
    lines.push('');
    const header = `| Test Case | ${targets.map((t) => escapeMarkdownCell(t.label)).join(' | ')} |`;
    const divider = `| --- | ${targets.map(() => '---').join(' | ')} |`;
    lines.push(header, divider);

    for (const row of rows) {
      const cells = targets.map((t) => {
        const cell = row.cells[t.id];
        if (!cell) return '—';
        const status = cell.passed ? 'PASS' : 'FAIL';
        return `${status} ${Math.round(cell.score * 100)}% (${cell.total_context_tokens}t)`;
      });
      lines.push(`| ${escapeMarkdownCell(row.case_name)} | ${cells.join(' | ')} |`);
    }
    lines.push('');
  }

  if (comparison) {
    lines.push('## Regression Comparison');
    lines.push('');
    lines.push(`- **Baseline:** \`${comparison.baseline_run_id}\` (${comparison.baseline_suite_name})`);
    lines.push(`- **Candidate:** \`${comparison.candidate_run_id}\` (${comparison.candidate_suite_name})`);
    lines.push(`- **Summary:** ${comparison.summary_text}`);
    lines.push('');
    for (const item of comparison.items) {
      lines.push(
        `- [${item.status.toUpperCase()}] **${item.case_name}** (${item.target_label}): ${formatScoreDelta(item.score_delta)}`
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}

function csvSafeCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const firstNonSpace = raw.trimStart()[0];
  const needsPrefix =
    raw.length > 0 &&
    (['=', '+', '-', '@', '\t', '\r'].includes(raw[0]) ||
      (firstNonSpace !== undefined && ['=', '+', '-', '@'].includes(firstNonSpace)));
  const neutralized = needsPrefix ? `'${raw}` : raw;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function buildExportCsv(run: EvalRun): string {
  const header = [
    'run_id',
    'suite_name',
    'case_id',
    'case_name',
    'target_id',
    'target_label',
    'branch_name',
    'snapshot_id',
    'passed',
    'score',
    'total_context_tokens',
    'completion_tokens',
    'latency_ms',
    'reference_similarity',
    'inference_mode',
    'output',
  ].join(',');

  const body = run.results.map((cell) =>
    [
      csvSafeCell(run.run_id),
      csvSafeCell(run.suite_name),
      csvSafeCell(cell.case_id),
      csvSafeCell(cell.case_name),
      csvSafeCell(cell.target_id),
      csvSafeCell(cell.target_label),
      csvSafeCell(cell.branch_name ?? ''),
      csvSafeCell(cell.snapshot_id ?? ''),
      cell.passed ? 'true' : 'false',
      cell.score.toFixed(4),
      cell.total_context_tokens,
      cell.completion_tokens,
      cell.latency_ms.toFixed(2),
      cell.reference_similarity !== null && cell.reference_similarity !== undefined
        ? cell.reference_similarity.toFixed(4)
        : '',
      csvSafeCell(cell.inference_mode),
      csvSafeCell(cell.output),
    ].join(',')
  );

  return [header, ...body].join('\n');
}

export function getFlakyBadgeClasses(isFlaky: boolean): string {
  return isFlaky
    ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
    : 'bg-slate-800/70 text-slate-400 border-white/10';
}

export function getGateVerdictClasses(passed: boolean): string {
  return passed
    ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/40'
    : 'bg-rose-500/15 text-rose-200 border-rose-400/40';
}

export function filterMatrixRows(
  rows: EvalMatrixRow[],
  options: { query?: string; onlyFailed?: boolean }
): EvalMatrixRow[] {
  const needle = (options.query ?? '').trim().toLowerCase();
  const onlyFailed = Boolean(options.onlyFailed);
  return rows.filter((row) => {
    if (needle && !row.case_name.toLowerCase().includes(needle) && !row.case_id.toLowerCase().includes(needle)) {
      return false;
    }
    if (onlyFailed) {
      return Object.values(row.cells).some((cell) => !cell.passed);
    }
    return true;
  });
}
