import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  getLogprobTokenStyle,
  getPaletteTokenHeatStyle,
  HALLUCINATION_PROB_THRESHOLD,
  isHallucinationRisk,
  pruneHallucinatedTokenList,
  samplePaletteColor,
} from '../src/utils/colorScales';
import { useGraphStore } from '../src/store/useGraphStore';
import { parseSseBuffer } from '../src/utils/streamClient';

const originalFetch = globalThis.fetch;

describe('Phase 6 D3 colorScales & hallucination pruning helpers', () => {
  it('maps Inferno, Turbo, and Classic palettes to valid hex colors', () => {
    const infLow = samplePaletteColor(0.05, 'inferno');
    const infHigh = samplePaletteColor(0.95, 'inferno');
    const turboMid = samplePaletteColor(0.5, 'turbo');

    assert.match(infLow, /^#[0-9a-f]{6}$/i);
    assert.match(infHigh, /^#[0-9a-f]{6}$/i);
    assert.match(turboMid, /^#[0-9a-f]{6}$/i);
    assert.notEqual(infLow, infHigh);
    assert.equal(samplePaletteColor(0.9, 'classic'), '#FF3366');
    assert.equal(samplePaletteColor(0.5, 'classic'), '#FFB800');
    assert.equal(samplePaletteColor(0.1, 'classic'), '#38BDF8');

    const style = getPaletteTokenHeatStyle(0.85, 'inferno');
    assert.ok(String(style.backgroundColor).startsWith('rgba('));
  });

  it('flags low-probability tokens as hallucination risks and prunes them cleanly', () => {
    assert.equal(isHallucinationRisk(HALLUCINATION_PROB_THRESHOLD - 0.05), true);
    assert.equal(isHallucinationRisk(HALLUCINATION_PROB_THRESHOLD + 0.1), false);

    const riskStyle = getLogprobTokenStyle(0.18, 'inferno');
    assert.match(String(riskStyle.textDecoration), /wavy/);
    assert.match(String(riskStyle.backgroundColor), /255, 51, 102/);

    const result = pruneHallucinatedTokenList([
      { token: 'Report ', prob: 0.94 },
      { token: 'maybe ', prob: 0.19, is_hallucination_risk: true },
      { token: 'within ', prob: 0.91 },
      { token: '6 hours.', prob: 0.89 },
    ]);
    assert.equal(result.removedCount, 1);
    assert.equal(result.prunedText, 'Report within 6 hours.');
    assert.equal(result.keptTokens.length, 3);
  });
});

describe('Phase 6 SSE logprobs, Zundo undo/redo & Radix KV-cache store actions', () => {
  beforeEach(() => {
    useGraphStore.temporal.getState().clear();
    useGraphStore.setState({
      viewMode: '2d',
      tilt3d: false,
      heatmapPalette: 'inferno',
      radixTree: null,
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('parses logprob, top_alternatives, and kv_cache_id from SSE frames', () => {
    const raw =
      'event: token\ndata: {"token":"maybe ","index":1,"elapsed_ms":12,"inference_mode":"ollama","kv_cache_id":"kv_abc123","logprob":-1.6,"prob":0.2,"top_alternatives":[{"token":"must ","logprob":-0.3,"prob":0.74}],"is_hallucination_risk":true}\n\n';
    const parsed = parseSseBuffer(raw);
    assert.equal(parsed.events.length, 1);
    const data = parsed.events[0].data as Record<string, unknown>;
    assert.equal(data.kv_cache_id, 'kv_abc123');
    assert.equal(data.is_hallucination_risk, true);
  });

  it('supports Zundo undo/redo for graph edits and hallucination pruning', () => {
    const beforeTitle = useGraphStore.getState().nodes[0].data.title;
    useGraphStore.getState().updateNodeData('node_sys_1', { title: 'Updated Persona' });
    assert.equal(useGraphStore.getState().nodes[0].data.title, 'Updated Persona');
    assert.ok(useGraphStore.temporal.getState().pastStates.length >= 1);

    useGraphStore.temporal.getState().undo();
    assert.equal(useGraphStore.getState().nodes[0].data.title, beforeTitle);

    useGraphStore.temporal.getState().redo();
    assert.equal(useGraphStore.getState().nodes[0].data.title, 'Updated Persona');

    // Prune hallucinated tokens from runner and undo
    useGraphStore.getState().updateNodeData('node_llm_1', {
      output: 'Report maybe 6h.',
      token_logprobs: [
        { token: 'Report ', index: 0, logprob: -0.05, prob: 0.95, top_alternatives: [], is_hallucination_risk: false },
        { token: 'maybe ', index: 1, logprob: -1.7, prob: 0.18, top_alternatives: [], is_hallucination_risk: true },
        { token: '6h.', index: 2, logprob: -0.1, prob: 0.9, top_alternatives: [], is_hallucination_risk: false },
      ],
      hallucination_count: 1,
    });
    const removed = useGraphStore.getState().pruneHallucinatedTokens('node_llm_1');
    assert.equal(removed, 1);
    assert.equal(
      useGraphStore.getState().nodes.find((n) => n.id === 'node_llm_1')?.data.output,
      'Report 6h.'
    );

    useGraphStore.temporal.getState().undo();
    assert.equal(
      useGraphStore.getState().nodes.find((n) => n.id === 'node_llm_1')?.data.output,
      'Report maybe 6h.'
    );
  });

  it('fetches, prunes, and clears Radix KV-cache state', async () => {
    const sampleTree = {
      stats: {
        total_nodes: 2,
        total_cached_tokens: 18,
        reused_tokens: 10,
        cache_hits: 1,
        cache_misses: 1,
        hit_rate: 0.5,
        pruned_branches: 0,
      },
      nodes: [
        {
          node_id: 'radix_root',
          kv_cache_id: 'kv_root',
          parent_id: null,
          children_ids: ['rn_1'],
          branch_id: 'main',
          label: 'Root Prefix',
          model: 'shared',
          token_count: 0,
          preview: '',
          hit_count: 0,
          depth: 0,
          is_pruned: false,
        },
        {
          node_id: 'rn_1',
          kv_cache_id: 'kv_1',
          parent_id: 'radix_root',
          children_ids: [],
          branch_id: 'main',
          label: 'node_llm_1 (main)',
          model: 'llama3.2:1b',
          token_count: 18,
          preview: 'Report within 6 hours',
          hit_count: 2,
          depth: 1,
          is_pruned: false,
        },
      ],
    };

    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/radix/tree') && method === 'GET') {
        return new Response(JSON.stringify(sampleTree), { status: 200 });
      }
      if (url.includes('/api/radix/nodes/rn_1') && method === 'DELETE') {
        return new Response(JSON.stringify({ pruned: true }), { status: 200 });
      }
      if (url.endsWith('/api/radix/clear') && method === 'POST') {
        return new Response(
          JSON.stringify({
            stats: { ...sampleTree.stats, total_nodes: 1, total_cached_tokens: 0 },
            nodes: [sampleTree.nodes[0]],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    await useGraphStore.getState().fetchRadixTree();
    assert.equal(useGraphStore.getState().radixTree?.stats.hit_rate, 0.5);

    const pruned = await useGraphStore.getState().pruneRadixNode('rn_1');
    assert.equal(pruned, true);

    await useGraphStore.getState().clearRadixCache();
    assert.equal(useGraphStore.getState().radixTree?.stats.total_nodes, 1);
  });
});
