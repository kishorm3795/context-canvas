import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildExportCsv,
  buildExportMarkdown,
  buildMatrixRows,
  filterMatrixRows,
  formatAssertionRule,
  formatPassRate,
  formatScoreDelta,
  getFlakyBadgeClasses,
  getGateVerdictClasses,
  getScoreColorTier,
} from '../src/utils/evalMath';
import { useGraphStore } from '../src/store/useGraphStore';
import type { EvalRun, EvalRunCompareResponse, EvalSuite } from '../src/types/graph';

const originalFetch = globalThis.fetch;

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSampleSuite(): EvalSuite {
  return {
    suite_id: 'suite_rbi_baseline',
    workspace_id: 'ws_01',
    name: 'RBI Compliance Regression',
    description: 'Baseline checks',
    created_at: '2026-12-23T12:00:00Z',
    updated_at: '2026-12-23T12:00:00Z',
    cases: [
      {
        id: 'case_timeframe',
        name: '6-Hour Reporting Window',
        prompt_override: 'What is the reporting window?',
        reference_output: 'Within 6 hours.',
        assertions: [
          { id: 'a1', type: 'contains', label: '6 hours', value: '6 hours', weight: 2 },
        ],
      },
      {
        id: 'case_json',
        name: 'JSON check',
        prompt_override: 'Return JSON',
        assertions: [
          { id: 'a2', type: 'json_valid', label: 'Valid JSON', weight: 1 },
        ],
      },
    ],
  };
}

function makeSampleRun(): EvalRun {
  return {
    run_id: 'run_001',
    workspace_id: 'ws_01',
    suite_id: 'suite_rbi_baseline',
    suite_name: 'RBI Compliance Regression',
    targets: [
      { id: 't_main', kind: 'branch_head', label: 'main', branch_name: 'main' },
      { id: 't_muted', kind: 'branch_head', label: 'exp/muted', branch_name: 'exp/muted' },
    ],
    target_summaries: [
      {
        target_id: 't_main',
        target_label: 'main',
        kind: 'branch_head',
        branch_name: 'main',
        passed_count: 2,
        failed_count: 0,
        total_cases: 2,
        pass_rate: 1.0,
        avg_score: 1.0,
        avg_context_tokens: 98,
        avg_latency_ms: 12,
        inference_mode: 'fallback',
      },
      {
        target_id: 't_muted',
        target_label: 'exp/muted',
        kind: 'branch_head',
        branch_name: 'exp/muted',
        passed_count: 1,
        failed_count: 1,
        total_cases: 2,
        pass_rate: 0.5,
        avg_score: 0.5,
        avg_context_tokens: 50,
        avg_latency_ms: 10,
        inference_mode: 'fallback',
      },
    ],
    results: [
      {
        case_id: 'case_timeframe',
        case_name: '6-Hour Reporting Window',
        target_id: 't_main',
        target_label: 'main',
        branch_name: 'main',
        assembled_prompt: 'prompt',
        output: 'Report within 6 hours.',
        inference_mode: 'fallback',
        total_context_tokens: 98,
        completion_tokens: 5,
        latency_ms: 12,
        passed: true,
        score: 1.0,
        assertion_results: [],
      },
      {
        case_id: 'case_timeframe',
        case_name: '6-Hour Reporting Window',
        target_id: 't_muted',
        target_label: 'exp/muted',
        branch_name: 'exp/muted',
        assembled_prompt: 'prompt',
        output: 'No context available.',
        inference_mode: 'fallback',
        total_context_tokens: 50,
        completion_tokens: 4,
        latency_ms: 10,
        passed: false,
        score: 0.0,
        assertion_results: [],
      },
      {
        case_id: 'case_json',
        case_name: 'JSON check',
        target_id: 't_main',
        target_label: 'main',
        branch_name: 'main',
        assembled_prompt: 'prompt',
        output: '{"ok": true}',
        inference_mode: 'fallback',
        total_context_tokens: 98,
        completion_tokens: 3,
        latency_ms: 11,
        passed: true,
        score: 1.0,
        assertion_results: [],
      },
      {
        case_id: 'case_json',
        case_name: 'JSON check',
        target_id: 't_muted',
        target_label: 'exp/muted',
        branch_name: 'exp/muted',
        assembled_prompt: 'prompt',
        output: '{"ok": true}',
        inference_mode: 'fallback',
        total_context_tokens: 50,
        completion_tokens: 3,
        latency_ms: 9,
        passed: true,
        score: 1.0,
        assertion_results: [],
      },
    ],
    overall_pass_rate: 0.75,
    overall_avg_score: 0.75,
    passed_count: 3,
    failed_count: 1,
    total_cells: 4,
    inference_mode: 'fallback',
    created_at: '2026-12-23T12:05:00Z',
  };
}

describe('evalMath helpers', () => {
  it('formats score tiers, pass rates, deltas, and assertion rules', () => {
    assert.equal(getScoreColorTier(0.95), 'high');
    assert.equal(getScoreColorTier(0.6), 'medium');
    assert.equal(getScoreColorTier(0.2), 'low');

    assert.equal(formatPassRate(0.75), '75%');
    assert.equal(formatPassRate(1.2), '100%');
    assert.equal(formatPassRate(-0.1), '0%');

    assert.equal(formatScoreDelta(0.2), '+20%');
    assert.equal(formatScoreDelta(-0.15), '-15%');
    assert.equal(formatScoreDelta(0), '0%');
    assert.equal(formatScoreDelta(null), '—');

    assert.equal(
      formatAssertionRule({
        id: 'a',
        type: 'similarity_to_reference',
        label: 'sim',
        threshold: 0.4,
        weight: 1,
      }),
      'sim >= 0.40'
    );
    assert.equal(
      formatAssertionRule({ id: 'b', type: 'json_valid', label: 'json', weight: 1 }),
      'valid JSON'
    );
    assert.equal(
      formatAssertionRule({
        id: 'c',
        type: 'regex',
        label: 'exact',
        value: 'CERT-In',
        case_sensitive: true,
        weight: 1,
      }),
      'matches /CERT-In/'
    );
    assert.equal(
      formatAssertionRule({
        id: 'd',
        type: 'contains',
        label: 'exact-text',
        value: 'CERT-In',
        case_sensitive: true,
        weight: 1,
      }),
      'contains "CERT-In" (case-sensitive)'
    );
    assert.equal(
      formatAssertionRule({
        id: 'e',
        type: 'not_contains',
        label: 'no-exact',
        value: 'TODO',
        case_sensitive: true,
        weight: 1,
      }),
      'excludes "TODO" (case-sensitive)'
    );
  });

  it('builds matrix rows and exports markdown with regression comparison', () => {
    const run = makeSampleRun();
    const matrix = buildMatrixRows(run);
    assert.equal(matrix.targets.length, 2);
    assert.equal(matrix.rows.length, 2);
    assert.equal(matrix.rows[0].cells.t_main.passed, true);
    assert.equal(matrix.rows[0].cells.t_muted.passed, false);

    const cmp: EvalRunCompareResponse = {
      baseline_run_id: 'run_000',
      candidate_run_id: 'run_001',
      baseline_suite_name: 'RBI Compliance Regression',
      candidate_suite_name: 'RBI Compliance Regression',
      score_delta: -0.25,
      pass_rate_delta: -0.25,
      regressed_count: 1,
      improved_count: 0,
      unchanged_count: 1,
      new_count: 0,
      removed_count: 0,
      summary_text: 'Score -0.25 | Pass rate -25.00% | 1 regressed, 0 improved, 1 unchanged',
      items: [
        {
          case_id: 'case_timeframe',
          case_name: '6-Hour Reporting Window',
          target_id: 't_muted',
          target_label: 'exp/muted',
          status: 'regressed',
          baseline_score: 1.0,
          current_score: 0.0,
          score_delta: -1.0,
          baseline_passed: true,
          current_passed: false,
          token_delta: -48,
        },
      ],
    };

    const md = buildExportMarkdown(run, cmp);
    assert.match(md, /# Loom Eval Report — RBI Compliance Regression/);
    assert.match(md, /\| 6-Hour Reporting Window \| PASS 100% \(98t\) \| FAIL 0% \(50t\) \|/);
    assert.match(md, /\[REGRESSED\] \*\*6-Hour Reporting Window\*\*/);
  });
});

describe('useGraphStore Phase 5 eval state & actions', () => {
  beforeEach(() => {
    useGraphStore.setState({
      isLedgerOpen: false,
      isEvalOpen: false,
      evalSuites: [],
      selectedEvalSuiteId: null,
      evalRuns: [],
      activeEvalRun: null,
      evalComparison: null,
      isEvalLoading: false,
      isEvalRunning: false,
      evalError: null,
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('keeps EvalDrawer and LedgerDrawer mutually exclusive', async () => {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('/api/evals/suites')) {
        return makeJsonResponse({ workspace_id: 'ws_01', suites: [makeSampleSuite()] });
      }
      if (url.includes('/api/evals/runs')) {
        return makeJsonResponse({ workspace_id: 'ws_01', runs: [] });
      }
      if (url.includes('/api/snapshots/timeline')) {
        return makeJsonResponse({ workspace_id: 'ws_01', active_branch: 'main', branches: [], timeline: [] });
      }
      return makeJsonResponse({ workspace_id: 'ws_01', snapshots: [], branches: ['main'] });
    };

    useGraphStore.getState().setLedgerOpen(true);
    assert.equal(useGraphStore.getState().isLedgerOpen, true);
    assert.equal(useGraphStore.getState().isEvalOpen, false);

    useGraphStore.getState().setEvalOpen(true);
    assert.equal(useGraphStore.getState().isEvalOpen, true);
    assert.equal(useGraphStore.getState().isLedgerOpen, false);

    useGraphStore.getState().setLedgerOpen(true);
    assert.equal(useGraphStore.getState().isLedgerOpen, true);
    assert.equal(useGraphStore.getState().isEvalOpen, false);
  });

  it('supports suite CRUD, matrix runs, and run comparison', async () => {
    const sampleSuite = makeSampleSuite();
    const sampleRun = makeSampleRun();
    const sampleComparison: EvalRunCompareResponse = {
      baseline_run_id: 'run_000',
      candidate_run_id: 'run_001',
      baseline_suite_name: sampleSuite.name,
      candidate_suite_name: sampleSuite.name,
      score_delta: -0.25,
      pass_rate_delta: -0.25,
      regressed_count: 1,
      improved_count: 0,
      unchanged_count: 3,
      new_count: 0,
      removed_count: 0,
      items: [],
      summary_text: 'Score -0.25',
    };

    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.includes('/api/evals/suites') && method === 'GET') {
        return makeJsonResponse({ workspace_id: 'ws_01', suites: [sampleSuite] });
      }
      if (url.endsWith('/api/evals/suites') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        return makeJsonResponse({
          ...sampleSuite,
          suite_id: 'suite_custom',
          name: body.name,
          cases: body.cases,
        });
      }
      if (url.endsWith('/api/evals/run') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        assert.ok(Array.isArray(body.live_nodes), 'should send live_nodes for live_canvas target');
        return makeJsonResponse(sampleRun);
      }
      if (url.endsWith('/api/evals/compare') && method === 'POST') {
        return makeJsonResponse(sampleComparison);
      }
      if (url.endsWith('/api/evals/runs/run_001') && method === 'DELETE') {
        return makeJsonResponse({ deleted: true, run_id: 'run_001' });
      }
      return makeJsonResponse({ ok: true });
    };

    await useGraphStore.getState().fetchEvalSuites();
    assert.equal(useGraphStore.getState().selectedEvalSuiteId, 'suite_rbi_baseline');

    const created = await useGraphStore.getState().createEvalSuite({
      name: 'New Suite',
      cases: [],
    });
    assert.equal(created?.suite_id, 'suite_custom');
    assert.equal(useGraphStore.getState().selectedEvalSuiteId, 'suite_custom');

    const run = await useGraphStore.getState().runEvalSuite({
      suiteId: 'suite_rbi_baseline',
      targets: [{ id: 'live_canvas', kind: 'live_canvas', label: 'Live (main)' }],
      baselineRunId: 'run_000',
    });
    assert.equal(run?.run_id, 'run_001');
    assert.equal(useGraphStore.getState().activeEvalRun?.run_id, 'run_001');
    assert.equal(useGraphStore.getState().evalRuns.length, 1);
    assert.equal(useGraphStore.getState().evalComparison?.regressed_count, 1);

    const deleted = await useGraphStore.getState().deleteEvalRun('run_001');
    assert.equal(deleted, true);
    assert.equal(useGraphStore.getState().activeEvalRun, null);
    assert.equal(useGraphStore.getState().evalComparison, null);
    assert.equal(useGraphStore.getState().evalRuns.length, 0);
  });

  it('supports CSV export, matrix filtering, suite duplicate/validate/stats, and regression gate', async () => {
    const run = makeSampleRun();
    const matrix = buildMatrixRows(run);

    const csvText = buildExportCsv(run);
    assert.match(csvText, /^run_id,suite_name,case_id,.*,reference_similarity,inference_mode,output/);
    assert.match(csvText, /6-Hour Reporting Window/);

    // Verify formula-injection neutralization (including leading whitespace) and Markdown escaping
    const trickyRun: EvalRun = {
      ...run,
      results: [
        {
          ...run.results[0],
          case_name: 'Pipe | Case\nLine2',
          output: '  =HYPERLINK("http://example.com")',
          reference_similarity: 0.875,
        },
      ],
      targets: [{ ...run.targets[0], label: 'Branch | A' }],
    };
    assert.match(buildExportCsv(trickyRun), /"'  =HYPERLINK\(""http:\/\/example\.com""\)"/);
    assert.match(buildExportCsv(trickyRun), /,0\.8750,/);
    const trickyMd = buildExportMarkdown(trickyRun);
    assert.match(trickyMd, /\| Test Case \| Branch \\\| A \|/);
    assert.match(trickyMd, /\| Pipe \\\| Case Line2 \|/);

    const failedOnly = filterMatrixRows(matrix.rows, { onlyFailed: true });
    assert.equal(failedOnly.length, 1);
    assert.equal(failedOnly[0].case_id, 'case_timeframe');

    const searched = filterMatrixRows(matrix.rows, { query: 'json' });
    assert.equal(searched.length, 1);
    assert.equal(searched[0].case_id, 'case_json');

    assert.match(getFlakyBadgeClasses(true), /amber/);
    assert.match(getGateVerdictClasses(true), /emerald/);
    assert.match(getGateVerdictClasses(false), /rose/);

    const suite = makeSampleSuite();
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/duplicate') && method === 'POST') {
        return makeJsonResponse({ ...suite, suite_id: 'suite_clone', name: 'RBI Clone' });
      }
      if (url.includes('/validate') && method === 'POST') {
        return makeJsonResponse({ valid: true, issues: [] });
      }
      if (url.includes('/stats') && method === 'GET') {
        return makeJsonResponse({
          suite_id: suite.suite_id,
          suite_name: suite.name,
          total_runs: 2,
          overall_pass_rate: 0.75,
          overall_avg_score: 0.75,
          case_summaries: [],
          assertion_stats: [],
        });
      }
      if (url.includes('/export') && method === 'GET') {
        return new Response('run_id,case_id\nrun_001,case_timeframe\n', { status: 200 });
      }
      if (url.endsWith('/api/evals/compare/gate') && method === 'POST') {
        return makeJsonResponse({
          passed: false,
          baseline_run_id: 'run_000',
          candidate_run_id: 'run_001',
          reasons: ['Regressed cases (1) exceeded max_regressed (0).'],
          comparison: {
            baseline_run_id: 'run_000',
            candidate_run_id: 'run_001',
            baseline_suite_name: suite.name,
            candidate_suite_name: suite.name,
            score_delta: -0.25,
            pass_rate_delta: -0.25,
            regressed_count: 1,
            improved_count: 0,
            unchanged_count: 1,
            new_count: 0,
            removed_count: 0,
            items: [],
            summary_text: 'Score -0.25',
          },
        });
      }
      return makeJsonResponse({ ok: true });
    };

    const dup = await useGraphStore.getState().duplicateEvalSuite(suite.suite_id, 'RBI Clone');
    assert.equal(dup?.suite_id, 'suite_clone');
    const val = await useGraphStore.getState().validateEvalSuiteDraft('Clean', suite.cases);
    assert.equal(val?.valid, true);
    await useGraphStore.getState().fetchEvalSuiteStats(suite.suite_id);
    assert.equal(useGraphStore.getState().evalSuiteStats?.total_runs, 2);
    const csvOut = await useGraphStore.getState().exportEvalRun('run_001', 'csv');
    assert.match(csvOut ?? '', /^run_id,case_id/);
    const gate = await useGraphStore.getState().evaluateRegressionGate({
      baselineRunId: 'run_000',
      candidateRunId: 'run_001',
      maxRegressed: 0,
    });
    assert.equal(gate?.passed, false);
    assert.equal(useGraphStore.getState().evalGateResult?.reasons.length, 1);
  });
});
