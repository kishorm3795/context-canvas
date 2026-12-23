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
  switch (assertion.type) {
    case 'contains':
      return `contains "${assertion.value ?? ''}"`;
    case 'not_contains':
      return `excludes "${assertion.value ?? ''}"`;
    case 'regex':
      return `matches /${assertion.value ?? ''}/i`;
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

