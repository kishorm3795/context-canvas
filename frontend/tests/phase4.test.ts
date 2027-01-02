import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLocalTimelineFallback,
  clampScrubIndex,
  computeTimelineLayout,
  formatShortTimestamp,
  formatTokenDelta,
  getBranchColor,
} from '../src/utils/timelineMath';
import { useGraphStore } from '../src/store/useGraphStore';
import type { SnapshotSummary, SnapshotTimelineResponse } from '../src/types/graph';

const originalFetch = globalThis.fetch;

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSampleTimeline(): SnapshotTimelineResponse {
  return {
    workspace_id: 'ws_01',
    active_branch: 'main',
    branches: [
      {
        branch_name: 'main',
        head_snapshot_id: 'snap_005',
        root_snapshot_id: 'snap_004',
        snapshot_count: 2,
        latest_timestamp: '2026-12-22T10:05:00Z',
        head_tokens: 112,
        is_active: true,
      },
      {
        branch_name: 'exp/concise',
        head_snapshot_id: 'snap_006',
        root_snapshot_id: 'snap_006',
        snapshot_count: 1,
        latest_timestamp: '2026-12-22T10:06:00Z',
        head_tokens: 50,
        is_active: false,
      },
    ],
    timeline: [
      {
        index: 0,
        snapshot_id: 'snap_004',
        parent_id: null,
        branch_name: 'main',
        label: 'Baseline',
        commit_message: 'Initial DAG',
        timestamp: '2026-12-22T10:00:00Z',
        total_tokens: 98,
        token_delta_from_parent: 0,
        node_count: 4,
        edge_count: 3,
        depth: 0,
        lane: 0,
        is_branch_head: false,
        is_fork_point: true,
        children_ids: ['snap_005', 'snap_006'],
      },
      {
        index: 1,
        snapshot_id: 'snap_005',
        parent_id: 'snap_004',
        branch_name: 'main',
        label: 'Add Memory',
        commit_message: 'Added audit scope',
        timestamp: '2026-12-22T10:05:00Z',
        total_tokens: 112,
        token_delta_from_parent: 14,
        node_count: 5,
        edge_count: 4,
        depth: 1,
        lane: 0,
        is_branch_head: true,
        is_fork_point: false,
        children_ids: [],
      },
      {
        index: 2,
        snapshot_id: 'snap_006',
        parent_id: 'snap_004',
        branch_name: 'exp/concise',
        label: 'Muted RBI',
        commit_message: 'Forked concise branch',
        timestamp: '2026-12-22T10:06:00Z',
        total_tokens: 50,
        token_delta_from_parent: -48,
        node_count: 4,
        edge_count: 3,
        depth: 1,
        lane: 1,
        is_branch_head: true,
        is_fork_point: false,
        children_ids: [],
      },
    ],
  };
}

function makeSnapshotPayload(snapshotId: string, branchName: string, promptContent: string) {
  return {
    workspace_id: 'ws_01',
    snapshot_id: snapshotId,
    branch_name: branchName,
    label: snapshotId,
    commit_message: `Snapshot ${snapshotId}`,
    timestamp: '2026-12-22T10:00:00Z',
    total_tokens: 98,
    nodes: [
      {
        id: 'node_sys_1',
        type: 'system',
        position: { x: 60, y: 80 },
        data: { title: 'System', content: 'Audit assistant', token_count: 20, pinned: true },
      },
      {
        id: 'node_prompt_1',
        type: 'prompt_query',
        position: { x: 60, y: 300 },
        data: {
          title: 'Query',
          content: promptContent,
          token_count: 25,
          token_attention: [{ token: 'Query', score: 0.82, start: 0, end: 5 }],
        },
      },
      {
        id: 'node_llm_1',
        type: 'llm_runner',
        position: { x: 500, y: 200 },
        data: {
          title: 'Runner',
          model: 'llama3.2:1b',
          temperature: 0.2,
          total_context_tokens: 45,
          max_context_limit: 8192,
          output: `Output from ${snapshotId}`,
          is_streaming: true,
          inference_mode: 'ollama',
          metrics: {},
        },
      },
    ],
    edges: [
      { id: 'e_p_l', source: 'node_prompt_1', target: 'node_llm_1', type: 'glowing' },
    ],
  };
}

beforeEach(() => {
  useGraphStore.getState().resetGraph();
  globalThis.fetch = originalFetch;
});

afterEach(() => {
  useGraphStore.getState().resetGraph();
  globalThis.fetch = originalFetch;
});

describe('timelineMath pure layout & fallback utilities', () => {
  it('formats timestamps with an explicit UTC timezone', () => {
  assert.equal(
    formatShortTimestamp('2026-12-22T10:02:00Z'),
    '12-22 10:02 UTC'
  );
});
it('sorts snapshots by timestamp and reserves lane zero without main', () => {
  const snapshots: SnapshotSummary[] = [
    {
      workspace_id: 'ws_01',
      snapshot_id: 'snap_later',
      parent_id: null,
      branch_name: 'exp/b',
      label: 'Later',
      commit_message: 'Later snapshot',
      timestamp: '2026-12-22T10:02:00Z',
      total_tokens: 70,
      node_count: 4,
      edge_count: 3,
    },
    {
      workspace_id: 'ws_01',
      snapshot_id: 'snap_earlier',
      parent_id: null,
      branch_name: 'exp/a',
      label: 'Earlier',
      commit_message: 'Earlier snapshot',
      timestamp: '2026-12-22T10:00:00Z',
      total_tokens: 98,
      node_count: 4,
      edge_count: 3,
    },
  ];

  const built = buildLocalTimelineFallback(snapshots);

  assert.deepEqual(
    built.timeline.map((entry) => entry.snapshot_id),
    ['snap_earlier', 'snap_later']
  );
  assert.equal(built.timeline[0].lane, 1);
  assert.equal(built.timeline[1].lane, 2);
});
  it('assigns deterministic colors, clamps scrub indices, and formats token deltas', () => {
    assert.equal(getBranchColor('main', 0), '#00F0FF');
    assert.notEqual(getBranchColor('exp/a', 1), '#00F0FF');
    assert.equal(clampScrubIndex(-4, 5), 0);
    assert.equal(clampScrubIndex(99, 5), 4);
    assert.equal(clampScrubIndex(2.4, 5), 2);
    assert.equal(clampScrubIndex(0, 0), -1);
    assert.equal(clampScrubIndex(Number.NaN, 3), 0);

    assert.equal(formatTokenDelta(14), '+14t');
    assert.equal(formatTokenDelta(-48), '-48t');
    assert.equal(formatTokenDelta(0), '0t');
  });

  it('computeTimelineLayout emits straight and Bezier branch edges plus sparkline', () => {
    const tl = makeSampleTimeline();
    const layout = computeTimelineLayout(tl.timeline, { width: 500, laneHeight: 16 });
    assert.equal(layout.nodes.length, 3);
    assert.equal(layout.laneCount, 2);
    assert.equal(layout.edges.length, 2);

    const sameBranch = layout.edges.find((e) => e.childId === 'snap_005')!;
    const crossBranch = layout.edges.find((e) => e.childId === 'snap_006')!;
    assert.equal(sameBranch.crossBranch, false);
    assert.ok(sameBranch.path.includes(' L '));
    assert.equal(crossBranch.crossBranch, true);
    assert.ok(crossBranch.path.includes(' C '));
    assert.ok(layout.sparklinePath.startsWith('M '));
    assert.ok(layout.sparklineAreaPath.endsWith('Z'));

    // Filtered single-lane view compacts dense lane y-coordinates to 1 row
    const filteredLayout = computeTimelineLayout([tl.timeline[2]], { width: 500 });
    assert.equal(filteredLayout.laneCount, 1);
    assert.equal(filteredLayout.nodes.length, 1);
  });

  it('buildLocalTimelineFallback reverses newest-first summaries and computes lineage flags', () => {
    const newestFirst: SnapshotSummary[] = [
      {
        workspace_id: 'ws_01',
        snapshot_id: 'snap_fork',
        parent_id: 'snap_root',
        branch_name: 'exp/b',
        label: 'Fork',
        commit_message: 'Branch B',
        timestamp: '2026-12-22T10:02:00Z',
        total_tokens: 70,
        node_count: 4,
        edge_count: 3,
      },
      {
        workspace_id: 'ws_01',
        snapshot_id: 'snap_root',
        parent_id: null,
        branch_name: 'main',
        label: 'Root',
        commit_message: 'Baseline',
        timestamp: '2026-12-22T10:00:00Z',
        total_tokens: 98,
        node_count: 4,
        edge_count: 3,
      },
    ];
    const built = buildLocalTimelineFallback(newestFirst, 'main', 'ws_01');
    assert.deepEqual(
      built.timeline.map((t) => t.snapshot_id),
      ['snap_root', 'snap_fork']
    );
    assert.equal(built.timeline[0].is_fork_point, true);
    assert.equal(built.timeline[0].is_branch_head, true);
    assert.equal(built.timeline[0].lane, 0);
    assert.equal(built.timeline[1].lane, 1);
    assert.equal(built.timeline[1].depth, 1);
    assert.equal(built.timeline[1].token_delta_from_parent, -28);
  });
});

describe('useGraphStore Phase 4 time-travel scrubbing & branch lifecycle', () => {
  it('stashes dirty live edits on scrub, caches repeat scrubs, sanitizes streaming, and restores live buffer', async () => {
    const tl = makeSampleTimeline();
    const fetchCounts = new Map<string, number>();

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
      if (url.includes('/api/snapshots/timeline')) {
        return makeJsonResponse(tl);
      }
      if (url.endsWith('/api/snapshots/snap_004')) {
        return makeJsonResponse(makeSnapshotPayload('snap_004', 'main', 'Historical v0 prompt'));
      }
      if (url.endsWith('/api/snapshots/snap_005')) {
        return makeJsonResponse(makeSnapshotPayload('snap_005', 'main', 'Added memory prompt'));
      }
      if (url.endsWith('/api/snapshots/diff')) {
        return makeJsonResponse({
          base_snapshot_id: 'snap_004',
          target_snapshot_id: 'live_canvas',
          base_tokens: 98,
          target_tokens: 120,
          token_delta: 22,
          added_nodes: [],
          removed_nodes: [],
          modified_nodes: [],
          edges_added: 0,
          edges_removed: 0,
          prompt_diff: {
            semantic_similarity: 0.5,
            sequence_similarity: 0.5,
            cosine_similarity: 0.5,
            bigram_similarity: 0.5,
            branch_a_tokens: 98,
            branch_b_tokens: 120,
            token_delta: 22,
            added_terms: ['uncommitted'],
            removed_terms: [],
            hunks: [{ type: 'equal', text: 'diff' }],
          },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    // Make an uncommitted dirty edit before scrubbing
    const originalNodes = useGraphStore.getState().nodes;
    useGraphStore.getState().updateNodeData('node_prompt_1', {
      content: 'Uncommitted live edit that must survive time-travel',
    });
    assert.equal(useGraphStore.getState().isDirty, true);

    await useGraphStore.getState().fetchTimeline();
    assert.equal(useGraphStore.getState().timelineEntries.length, 3);

    // Scrub to snap_004
    await useGraphStore.getState().scrubToIndex(0);
    let state = useGraphStore.getState();
    assert.equal(state.isTimeTraveling, true);
    assert.equal(state.timeTravelSnapshotId, 'snap_004');
    assert.equal(state.activeInferenceMode, 'ollama');
    assert.equal(
      state.nodes.find((n) => n.id === 'node_prompt_1')?.data.content,
      'Historical v0 prompt'
    );
    assert.equal(
      state.nodes.find((n) => n.id === 'node_llm_1')?.data.is_streaming,
      false
    );

    // Step forward then back; snap_004 should be served from cache
    await useGraphStore.getState().stepTimeline(1);
    assert.equal(useGraphStore.getState().timeTravelSnapshotId, 'snap_005');
    await useGraphStore.getState().stepTimeline(-1);
    assert.equal(useGraphStore.getState().timeTravelSnapshotId, 'snap_004');
    assert.equal(fetchCounts.get('/api/snapshots/snap_004'), 1);

    // Diff scrubbed snapshot against stashed live buffer
    await useGraphStore.getState().diffTimeTravelAgainstLive();
    assert.equal(useGraphStore.getState().isLedgerOpen, true);
    assert.equal(useGraphStore.getState().snapshotDiff?.base_snapshot_id, 'snap_004');

    // Return to live restores exact dirty working canvas
    useGraphStore.getState().returnToLive();
    state = useGraphStore.getState();
    assert.equal(state.isTimeTraveling, false);
    assert.equal(state.liveWorkingBuffer, null);
    assert.equal(state.isDirty, true);
    assert.equal(
      state.nodes.find((n) => n.id === 'node_prompt_1')?.data.content,
      'Uncommitted live edit that must survive time-travel'
    );

    // Undo and redo should move between live edits, never the preview.
    state.undoGraph();
    assert.ok(useGraphStore.getState().nodes === originalNodes);
    state.redoGraph();
    assert.ok(useGraphStore.getState().nodes === state.nodes);
  });

  it('clears undo and redo when a preview becomes the active snapshot', async () => {
    globalThis.fetch = async (input) => String(input).endsWith('/api/compile')
      ? makeJsonResponse({ total_context_tokens: 42 })
      : makeJsonResponse(makeSnapshotPayload('snap_005', 'main', 'Applied prompt'));
    useGraphStore.setState({ timelineEntries: makeSampleTimeline().timeline });
    const store = useGraphStore.getState();
    store.updateNodeData('node_prompt_1', { content: 'First edit' });
    store.updateNodeData('node_prompt_1', { content: 'Second edit' });
    store.undoGraph();

    await store.scrubToIndex(1);
    assert.ok(useGraphStore.temporal.getState().pastStates.length > 0);
    assert.equal(useGraphStore.temporal.getState().futureStates.length, 1);
    store.applyTimeTravelSnapshot();

    assert.equal(useGraphStore.getState().activeSnapshotId, 'snap_005');
    assert.equal(useGraphStore.temporal.getState().pastStates.length, 0);
    assert.equal(useGraphStore.temporal.getState().futureStates.length, 0);
  });

  it('preserves an existing history pause across a preview', async () => {
    globalThis.fetch = async () => makeJsonResponse(makeSnapshotPayload('snap_004', 'main', 'Preview'));
    useGraphStore.setState({ timelineEntries: makeSampleTimeline().timeline });
    const store = useGraphStore.getState();
    useGraphStore.temporal.getState().pause();
    try {
      await store.scrubToIndex(0);
      assert.equal(useGraphStore.temporal.getState().isTracking, false);
      store.returnToLive();
      assert.equal(useGraphStore.temporal.getState().isTracking, false);
    } finally {
      useGraphStore.temporal.getState().resume();
    }
  });

  it('supports checkoutBranch, renameBranch, and deleteBranch while active & time-traveling', async () => {
    const tl = makeSampleTimeline();
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/branches/checkout')) {
        const body = JSON.parse(String(init?.body || '{}')) as { branch_name: string };
        return makeJsonResponse(
          makeSnapshotPayload(
            body.branch_name === 'main' ? 'snap_005' : 'snap_006',
            body.branch_name,
            `HEAD of ${body.branch_name}`
          )
        );
      }
      if (url.endsWith('/api/branches/rename')) {
        return makeJsonResponse({
          workspace_id: 'ws_01',
          old_name: 'exp/concise',
          new_name: 'exp/tight',
          updated_count: 1,
        });
      }
      if (url.includes('/api/branches?') && init?.method === 'DELETE') {
        return makeJsonResponse({
          deleted: true,
          workspace_id: 'ws_01',
          branch_name: 'exp/tight',
          deleted_count: 1,
          active_branch: 'main',
        });
      }
      if (url.includes('/api/snapshots/timeline')) {
        return makeJsonResponse(tl);
      }
      if (url.includes('/api/snapshots?')) {
        return makeJsonResponse({
          workspace_id: 'ws_01',
          snapshots: [],
          branches: ['main'],
        });
      }
      if (url.endsWith('/api/snapshots/snap_004')) {
        return makeJsonResponse(makeSnapshotPayload('snap_004', 'main', 'Root'));
      }
      if (url.endsWith('/api/compile')) {
        return makeJsonResponse({
          assembled_prompt: 'OK',
          total_context_tokens: 45,
          max_context_limit: 8192,
          budget_usage_percent: 0.5,
          nodes_included: [],
          nodes_muted: [],
          branch_compilations: {},
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    await useGraphStore.getState().checkoutBranch('exp/concise');
    assert.equal(useGraphStore.getState().activeBranch, 'exp/concise');
    assert.equal(useGraphStore.getState().activeSnapshotId, 'snap_006');

    const renamed = await useGraphStore.getState().renameBranch('exp/concise', 'exp/tight');
    assert.equal(renamed, true);
    assert.equal(useGraphStore.getState().activeBranch, 'exp/tight');

    // Enter time-travel while live buffer is on exp/tight, then delete exp/tight
    await useGraphStore.getState().scrubToIndex(0);
    assert.equal(useGraphStore.getState().isTimeTraveling, true);
    const deleted = await useGraphStore.getState().deleteBranch('exp/tight');
    assert.equal(deleted, true);

    const afterDelete = useGraphStore.getState();
    assert.equal(afterDelete.isTimeTraveling, false);
    assert.equal(afterDelete.liveWorkingBuffer, null);
    assert.equal(afterDelete.activeBranch, 'main');
    assert.equal(afterDelete.activeSnapshotId, 'snap_005');
  });
});

describe('overlapping store requests', () => {
  for (const action of ['loadSnapshot', 'checkoutBranch'] as const) {
    it(`${action} keeps the newest canvas when the first response arrives last`, async () => {
      const first = Promise.withResolvers<Response>();
      let compiles = 0;
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url === '/api/compile') {
          compiles++;
          return makeJsonResponse({ total_context_tokens: 45 });
        }
        if (url.includes('/timeline?')) return makeJsonResponse(makeSampleTimeline());
        if (url.includes('/snapshots?')) return makeJsonResponse({ snapshots: [], branches: [] });
        const id = init?.body ? JSON.parse(String(init.body)).branch_name : url.split('/').pop();
        return id === 'old'
          ? first.promise
          : makeJsonResponse(makeSnapshotPayload('snap_006', 'new', 'Latest'));
      };

      const load = useGraphStore.getState()[action];
      const slow = load('old');
      await load('new');
      assert.equal(useGraphStore.getState().isLedgerLoading, false);
      first.resolve(makeJsonResponse(makeSnapshotPayload('snap_004', 'old', 'Stale')));
      await slow;

      const state = useGraphStore.getState();
      assert.equal(state.activeSnapshotId, 'snap_006');
      assert.equal(state.activeBranch, 'new');
      assert.equal(state.nodes.find((n) => n.id === 'node_prompt_1')?.data.content, 'Latest');
      assert.equal(compiles, 1);
    });

    it(`a timeline scrub supersedes a pending ${action}`, async () => {
      const first = Promise.withResolvers<Response>();
      useGraphStore.setState({ timelineEntries: makeSampleTimeline().timeline });
      globalThis.fetch = async (input) => {
        const url = String(input);
        if (url.endsWith('/old') || url.endsWith('/checkout')) return first.promise;
        if (url.endsWith('/snap_006')) {
          return makeJsonResponse(makeSnapshotPayload('snap_006', 'new', 'Preview'));
        }
        throw new Error(`Unexpected follow-up: ${url}`);
      };
      const store = useGraphStore.getState();
      const old = store[action]('old');
      await store.scrubToIndex(2);
      const preview = useGraphStore.getState();
      first.resolve(makeJsonResponse(makeSnapshotPayload('snap_004', 'old', 'Stale')));
      await old;

      const state = useGraphStore.getState();
      assert.equal(state.activeSnapshotId, 'snap_006');
      assert.equal(state.timeTravelSnapshotId, 'snap_006');
      assert.equal(state.nodes, preview.nodes);
      assert.equal(preview.isLedgerLoading, false);
    });

    it(`${action} invalidates a scrub immediately, before its own response`, async () => {
      const scrub = Promise.withResolvers<Response>();
      const next = Promise.withResolvers<Response>();
      globalThis.fetch = async (input) => String(input).endsWith('/snap_006')
        ? scrub.promise
        : next.promise;
      useGraphStore.setState({ timelineEntries: makeSampleTimeline().timeline });
      const store = useGraphStore.getState();
      const old = store.scrubToIndex(2);
      const current = store[action]('new');
      scrub.resolve(makeJsonResponse(makeSnapshotPayload('snap_006', 'old', 'Stale')));
      await old;
      const pending = useGraphStore.getState();
      next.resolve(makeJsonResponse({}, 404));
      await current;
      assert.equal(pending.nodes, store.nodes);
      assert.equal(pending.isLedgerLoading, true);
      const failed = useGraphStore.getState();
      store.applyTimeTravelSnapshot();
      assert.equal(useGraphStore.getState().activeSnapshotId, store.activeSnapshotId);
      assert.equal(failed.ledgerError, 'HTTP 404');
      assert.equal(failed.isTimeTraveling, false);
      assert.equal(failed.timeTravelSnapshotId, null);
      assert.equal(failed.liveWorkingBuffer, null);
      assert.equal(failed.timeTravelIndex, store.timeTravelIndex);
    });

    it(`failed ${action} keeps an already hydrated preview when it cancels another scrub`, async () => {
      const delayed = Promise.withResolvers<Response>();
      useGraphStore.setState({ timelineEntries: makeSampleTimeline().timeline });
      globalThis.fetch = async (input) => {
        if (String(input).endsWith('/snap_005')) {
          return makeJsonResponse(makeSnapshotPayload('snap_005', 'main', 'Loaded'));
        }
        if (String(input).endsWith('/snap_006')) return delayed.promise;
        return makeJsonResponse({}, 404);
      };
      const store = useGraphStore.getState();
      await store.scrubToIndex(1);
      const preview = useGraphStore.getState();
      const pending = store.scrubToIndex(2);
      await store[action]('missing');
      delayed.resolve(makeJsonResponse(makeSnapshotPayload('snap_006', 'other', 'Late')));
      await pending;

      const state = useGraphStore.getState();
      assert.equal(state.timeTravelSnapshotId, 'snap_005');
      assert.equal(state.timeTravelIndex, 1);
      assert.equal(state.isTimeTraveling, true);
      assert.equal(state.liveWorkingBuffer, preview.liveWorkingBuffer);
      assert.equal(state.nodes, preview.nodes);
      store.applyTimeTravelSnapshot();
      assert.equal(useGraphStore.getState().activeSnapshotId, 'snap_005');
    });
  }

  it('ignores a stale checkout failure without clearing a pending snapshot load', async () => {
    const branch = Promise.withResolvers<Response>();
    const snapshot = Promise.withResolvers<Response>();
    globalThis.fetch = async (input) =>
      String(input).includes('/checkout') ? branch.promise : snapshot.promise;
    const store = useGraphStore.getState();
    const old = store.checkoutBranch('old');
    const current = store.loadSnapshot('new');
    branch.reject(new Error('stale'));
    await old;
    const pending = useGraphStore.getState();
    snapshot.resolve(makeJsonResponse({}, 404));
    await current;
    assert.equal(pending.isLedgerLoading, true);
    assert.equal(pending.ledgerError, null);
    assert.equal(useGraphStore.getState().ledgerError, 'HTTP 404');
    assert.equal(useGraphStore.getState().isLedgerLoading, false);
  });

  it('keeps the ledger busy until independent list and diff requests finish', async () => {
    const list = Promise.withResolvers<Response>();
    globalThis.fetch = async (input) =>
      String(input).endsWith('/diff') ? makeJsonResponse({ base_snapshot_id: 'a' }) : list.promise;
    const store = useGraphStore.getState();
    const pending = store.fetchSnapshots();
    await store.diffSnapshotAgainstLive('a');
    const loading = useGraphStore.getState().isLedgerLoading;
    list.resolve(makeJsonResponse({ snapshots: [], branches: ['main'] }));
    await pending;
    assert.equal(loading, true);
    assert.equal(useGraphStore.getState().isLedgerLoading, false);
    assert.equal(useGraphStore.getState().snapshotDiff?.base_snapshot_id, 'a');
  });
});

it('does not reapply a pending snapshot after a graph reset', async () => {
  const snapshot = Promise.withResolvers<Response>();
  globalThis.fetch = () => snapshot.promise;
  const store = useGraphStore.getState();
  const pending = store.loadSnapshot('discarded');
  store.resetGraph();
  const reset = useGraphStore.getState();
  snapshot.resolve(makeJsonResponse(makeSnapshotPayload('discarded', 'old', 'Stale')));
  await pending;
  assert.equal(reset.isLedgerLoading, false);
  assert.equal(useGraphStore.getState().activeSnapshotId, reset.activeSnapshotId);
  assert.equal(useGraphStore.getState().nodes, reset.nodes);
});
