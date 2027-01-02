import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { useGraphStore } from '../src/store/useGraphStore';
import { estimateTokenCount } from '../src/utils/contextMath';

const originalFetch = globalThis.fetch;
beforeEach(() => {
  useGraphStore.getState().resetGraph();
  useGraphStore.temporal.getState().clear();
});
afterEach(() => {
  useGraphStore.getState().resetGraph();
  globalThis.fetch = originalFetch;
});

describe('graph reset, history and fork consistency', () => {
  it('derives starter token counts and does not invent a saved snapshot', () => {
    const state = useGraphStore.getState();
    const inputs = state.nodes.filter((n) => n.type !== 'llm_runner' && n.type !== 'diff_fork');
    const expected = inputs.reduce((sum, n) => {
      const count = estimateTokenCount(String(n.data.content));
      assert.equal(n.data.token_count, count);
      return sum + count;
    }, 0);
    assert.equal(state.totalTokens, expected);
    assert.equal(state.nodes.find((n) => n.id === 'node_llm_1')?.data.total_context_tokens, expected);
    assert.equal(state.activeSnapshotId, null);
  });

  it('does not dirty clean state when history is empty; real undo and redo still work', () => {
    const store = useGraphStore.getState();
    store.undoGraph();
    assert.equal(useGraphStore.getState().isDirty, false);
    store.redoGraph();
    assert.equal(useGraphStore.getState().isDirty, false);
    const count = store.nodes.length;
    store.addNode('context_chunk');
    useGraphStore.setState({ isDirty: false });
    store.undoGraph();
    assert.equal(useGraphStore.getState().nodes.length, count);
    assert.equal(useGraphStore.getState().isDirty, true);
    useGraphStore.setState({ isDirty: false });
    store.redoGraph();
    assert.equal(useGraphStore.getState().nodes.length, count + 1);
    assert.equal(useGraphStore.getState().isDirty, true);
  });

  it('clears previous diagnostic and evaluation results on reset', () => {
    useGraphStore.setState({
      ledgerError: 'old error',
      timeTravelIndex: 4,
      evalValidation: { valid: false, issues: [] },
      evalSuiteStats: {
        suite_id: 'old', suite_name: 'old', total_runs: 1,
        overall_pass_rate: 0, overall_avg_score: 0,
        case_summaries: [], assertion_stats: [],
      },
    });
    useGraphStore.getState().resetGraph();
    const reset = useGraphStore.getState();
    assert.equal(reset.ledgerError, null);
    assert.equal(reset.timeTravelIndex, -1);
    assert.equal(reset.evalValidation, null);
    assert.equal(reset.evalSuiteStats, null);
  });

  it('copies nested runner data independently and strips stale fork attribution', async () => {
    globalThis.fetch = async () => new Response('offline fixture', { status: 503 });
    const store = useGraphStore.getState();
    store.updateNodeData('node_llm_1', {
      metrics: { ttft_ms: 42 },
      token_logprobs: [{ token: 'x', top_alternatives: [{ token: 'y', logprob: -1 }] }],
      attribution_score: 0.8,
      token_attention: [{ token: 'x', score: 0.9 }],
      is_streaming: true,
    });
    const source = useGraphStore.getState().nodes.find((n) => n.id === 'node_llm_1')!;
    await store.forkNode(source.id);
    const fork = useGraphStore.getState().nodes.find((n) => n.type === 'llm_runner' && n.id !== source.id)!;
    assert.deepEqual(fork.data.metrics, source.data.metrics);
    assert.notEqual(fork.data.metrics, source.data.metrics);
    assert.deepEqual(fork.data.token_logprobs, source.data.token_logprobs);
    assert.notEqual(fork.data.token_logprobs, source.data.token_logprobs);
    const originalTokens = source.data.token_logprobs as Array<{top_alternatives: unknown[]}>;
    const copiedTokens = fork.data.token_logprobs as typeof originalTokens;
    assert.notEqual(copiedTokens[0].top_alternatives, originalTokens[0].top_alternatives);
    assert.equal(fork.data.attribution_score, undefined);
    assert.deepEqual(fork.data.token_attention, []);
    assert.equal(fork.data.is_streaming, false);
    assert.equal(source.data.attribution_score, 0.8);
  });

  it('does not transfer attribution or share outgoing edge data on a context fork', async () => {
    const state = useGraphStore.getState();
    const source = state.nodes.find((n) => n.id === 'node_ctx_1')!;
    const originalEdge = state.edges.find((e) => e.source === source.id)!;
    await state.forkNode(source.id);
    const current = useGraphStore.getState();
    const fork = current.nodes.find((n) => n.id === current.selectedNodeId)!;
    const edge = current.edges.find((e) => e.source === fork.id)!;
    assert.equal(fork.data.content, source.data.content);
    assert.equal(fork.data.attribution_score, undefined);
    assert.deepEqual(fork.data.token_attention, []);
    assert.deepEqual(fork.data.token_highlights, []);
    assert.notEqual(edge.data, originalEdge.data);
    assert.equal(edge.data?.attribution_score, undefined);
    assert.equal(edge.data?.weight, originalEdge.data?.weight);
    assert.equal(source.data.attribution_score, 0.84);
    assert.equal(originalEdge.data?.attribution_score, 0.84);
  });
});
