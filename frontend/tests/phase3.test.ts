import { afterEach, beforeEach, describe, it, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

import {
  getAttributionColorTier,
  getTokenHeatStyle,
  parseSseBuffer,
} from '../src/utils/streamClient';
import { useGraphStore } from '../src/store/useGraphStore';

const originalFetch = globalThis.fetch;

function mockFrames(t: TestContext) {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  const raf = globalThis.requestAnimationFrame;
  const cancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (handle) => frames.delete(handle);
  t.after(() => {
    globalThis.requestAnimationFrame = raf;
    globalThis.cancelAnimationFrame = cancel;
  });
  return frames;
}

function makeSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  useGraphStore.getState().resetGraph();
  globalThis.fetch = originalFetch;
});

afterEach(() => {
  useGraphStore.getState().resetGraph();
  globalThis.fetch = originalFetch;
});

describe('streamClient SSE parser and heatmap scales', () => {
  it('parseSseBuffer handles chunk boundaries, CRLF, multi-event buffers, and partial remainders', () => {
    const firstChunk =
      'event: start\r\ndata: {"target_id":"node_llm_1","inference_mode":"ollama"}\r\n\r\n' +
      'event: token\ndata: {"token":"Under ","index":0}\n\n' +
      'event: token\ndata: {"token":"RBI "';

    const first = parseSseBuffer(firstChunk);
    assert.equal(first.events.length, 2);
    assert.equal(first.events[0].event, 'start');
    assert.deepEqual(first.events[0].data, {
      target_id: 'node_llm_1',
      inference_mode: 'ollama',
    });
    assert.equal(first.events[1].event, 'token');
    assert.deepEqual(first.events[1].data, { token: 'Under ', index: 0 });
    assert.equal(first.remainder, 'event: token\ndata: {"token":"RBI "');

    const secondChunk =
      first.remainder +
      ',"index":1}\n\nevent: done\ndata: {"output":"Under RBI ","inference_mode":"ollama"}\n\n';
    const second = parseSseBuffer(secondChunk);
    assert.equal(second.events.length, 2);
    assert.equal(second.events[0].event, 'token');
    assert.deepEqual(second.events[0].data, { token: 'RBI ', index: 1 });
    assert.equal(second.events[1].event, 'done');
    assert.deepEqual(second.events[1].data, {
      output: 'Under RBI ',
      inference_mode: 'ollama',
    });
    assert.equal(second.remainder, '');
  });

  it('getAttributionColorTier maps low/medium/high thresholds to expected hex colors', () => {
    const high = JSON.stringify(getAttributionColorTier(0.85)).toUpperCase();
    const med = JSON.stringify(getAttributionColorTier(0.55)).toUpperCase();
    const low = JSON.stringify(getAttributionColorTier(0.2)).toUpperCase();
    const zero = JSON.stringify(getAttributionColorTier(0.0)).toUpperCase();

    assert.ok(high.includes('#FF3366'), `Expected crimson #FF3366, got ${high}`);
    assert.ok(med.includes('#FFB800'), `Expected amber #FFB800, got ${med}`);
    assert.ok(low.includes('#38BDF8'), `Expected cyan #38BDF8, got ${low}`);
    assert.ok(zero.includes('#38BDF8'), `Expected cyan #38BDF8 for 0, got ${zero}`);
  });

  it('getTokenHeatStyle returns inline backgroundColor, borderColor, and color across tiers', () => {
    const cold = getTokenHeatStyle(0.05);
    const cool = getTokenHeatStyle(0.25);
    const warm = getTokenHeatStyle(0.55);
    const hot = getTokenHeatStyle(0.92);

    assert.equal(typeof cold.backgroundColor, 'string');
    assert.equal(typeof cold.borderColor, 'string');
    assert.equal(typeof cold.color, 'string');
    assert.ok(
      cold.backgroundColor.toLowerCase().includes('transparent'),
      `Expected transparent bg for <0.15, got ${cold.backgroundColor}`
    );

    assert.ok(
      cool.backgroundColor.includes('56, 189, 248') || cool.borderColor.includes('56, 189, 248'),
      `Expected cyan tint for 0.15-0.40, got ${JSON.stringify(cool)}`
    );
    assert.ok(
      warm.backgroundColor.includes('255, 184, 0') || warm.borderColor.includes('255, 184, 0'),
      `Expected amber tint for 0.40-0.75, got ${JSON.stringify(warm)}`
    );
    assert.ok(
      hot.backgroundColor.includes('255, 51, 102') || hot.borderColor.includes('255, 51, 102'),
      `Expected crimson tint for >0.75, got ${JSON.stringify(hot)}`
    );
  });
});

describe('useGraphStore Phase 3 streaming, attribution, cleanup & Phase 1/2 continuity', () => {
  it('runLLMStream handles live ollama mode, fallback mode, and downstream diff_fork sync', async () => {
    // Wire a downstream diff_fork to node_llm_1
    const diffId = useGraphStore.getState().addNode('diff_fork', { x: 960, y: 260 });
    useGraphStore.getState().onConnect({
      source: 'node_llm_1',
      target: diffId,
      sourceHandle: null,
      targetHandle: 'branch_a',
    });

    const diffCalls: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/inference/stream')) {
        return makeSseResponse([
          'event: start\ndata: {"target_id":"node_llm_1","model":"llama3.2:1b","inference_mode":"ollama","fallback_reason":null,"total_context_tokens":98,"assembled_prompt":"..."}\n\n',
          'event: token\ndata: {"token":"Report ","index":0,"elapsed_ms":10,"inference_mode":"ollama"}\n\n',
          'event: token\ndata: {"token":"within 6h.","index":1,"elapsed_ms":20,"inference_mode":"ollama"}\n\n',
          'event: done\ndata: {"target_id":"node_llm_1","model":"llama3.2:1b","inference_mode":"ollama","fallback_reason":null,"output":"Report within 6h.","total_context_tokens":98,"metrics":{"ttft_ms":10,"tokens_per_sec":80,"total_time_ms":25,"completion_tokens":2,"inference_mode":"ollama","fallback_reason":null}}\n\n',
        ]);
      }
      if (url.endsWith('/api/diff')) {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        diffCalls.push(body);
        return makeJsonResponse({
          semantic_similarity: 0.45,
          sequence_similarity: 0.45,
          cosine_similarity: 0.45,
          bigram_similarity: 0.45,
          branch_a_tokens: 3,
          branch_b_tokens: 0,
          token_delta: -3,
          added_terms: [],
          removed_terms: ['report'],
          hunks: [{ type: 'delete', text: 'Report within 6h.' }],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    await useGraphStore.getState().runLLMStream('node_llm_1');

    let state = useGraphStore.getState();
    let llmNode = state.nodes.find((n) => n.id === 'node_llm_1')!;
    assert.equal(llmNode.data.output, 'Report within 6h.');
    assert.equal(llmNode.data.inference_mode, 'ollama');
    assert.equal(llmNode.data.fallback_reason ?? null, null);
    assert.equal(llmNode.data.is_streaming, false);
    assert.equal(Boolean(state.streamingNodeIds['node_llm_1']), false);
    assert.equal(state.activeInferenceMode, 'ollama');
    assert.equal(state.lastFallbackReason ?? null, null);
    assert.equal(state.isDirty, true);

    const diffNode = state.nodes.find((n) => n.id === diffId)!;
    assert.equal(diffNode.data.branch_a_output, 'Report within 6h.');
    assert.ok(diffCalls.length >= 1);

    // Fallback mode stream
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/inference/stream')) {
        return makeSseResponse([
          'event: start\ndata: {"target_id":"node_llm_1","model":"llama3.2:1b","inference_mode":"fallback","fallback_reason":"Ollama unreachable","total_context_tokens":98,"assembled_prompt":"..."}\n\n',
          'event: token\ndata: {"token":"Fallback ","index":0,"elapsed_ms":1,"inference_mode":"fallback"}\n\n',
          'event: token\ndata: {"token":"answer.","index":1,"elapsed_ms":2,"inference_mode":"fallback"}\n\n',
          'event: done\ndata: {"target_id":"node_llm_1","model":"llama3.2:1b","inference_mode":"fallback","fallback_reason":"Ollama unreachable","output":"Fallback answer.","total_context_tokens":98,"metrics":{"ttft_ms":1,"tokens_per_sec":200,"total_time_ms":3,"completion_tokens":2,"inference_mode":"fallback","fallback_reason":"Ollama unreachable"}}\n\n',
        ]);
      }
      if (url.endsWith('/api/diff')) {
        return makeJsonResponse({
          semantic_similarity: 0.2,
          sequence_similarity: 0.2,
          cosine_similarity: 0.2,
          bigram_similarity: 0.2,
          branch_a_tokens: 2,
          branch_b_tokens: 0,
          token_delta: -2,
          added_terms: [],
          removed_terms: [],
          hunks: [],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    await useGraphStore.getState().runLLMStream('node_llm_1');
    state = useGraphStore.getState();
    llmNode = state.nodes.find((n) => n.id === 'node_llm_1')!;
    assert.equal(llmNode.data.output, 'Fallback answer.');
    assert.equal(llmNode.data.inference_mode, 'fallback');
    assert.equal(llmNode.data.fallback_reason, 'Ollama unreachable');
    assert.equal(state.activeInferenceMode, 'fallback');
    assert.equal(state.lastFallbackReason, 'Ollama unreachable');
  });

  it('ignores a late error from a stream replaced on the same node', async (t) => {
    // Exercise controller identity independently of the signal.aborted shortcut.
    t.mock.method(AbortController.prototype, 'abort', () => {});
    const id = 'node_llm_1';
    const rejectFetch: Array<(error: Error) => void> = [];
    globalThis.fetch = () => new Promise<Response>((_, reject) => rejectFetch.push(reject));

    const first = useGraphStore.getState().runLLMStream(id);
    const second = useGraphStore.getState().runLLMStream(id);
    try {
      const before = useGraphStore.getState();
      rejectFetch[0](new Error('late network failure'));
      await first;
      const after = useGraphStore.getState();
      assert.equal(after.streamingNodeIds[id], true);
      assert.equal(after.nodes.find((n) => n.id === id)?.data.is_streaming, true);
      assert.equal(after.activeInferenceMode, before.activeInferenceMode);
      assert.equal(after.lastFallbackReason, before.lastFallbackReason);
      assert.deepEqual(after.metrics, before.metrics);
    } finally {
      rejectFetch[1](new Error('current network failure'));
      await second;
    }
    assert.equal(useGraphStore.getState().lastFallbackReason, 'current network failure');
  });

  it('publishes one token batch per frame and drains the tail before done', async (t) => {
    const frames = mockFrames(t);
    const data = () => useGraphStore.getState().nodes.find((n) => n.id === 'node_llm_1')!.data;
    let updates = 0;
    let output = '';
    t.after(useGraphStore.subscribe(() => {
      if (data().output !== output) updates++;
      output = String(data().output);
    }));
    const encoder = new TextEncoder();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(c) { source = c; } });
    globalThis.fetch = async (url) => String(url).endsWith('/api/inference/stream')
      ? new Response(stream)
      : makeJsonResponse({});
    const run = useGraphStore.getState().runLLMStream('node_llm_1');
    const tokens = Array.from({ length: 2000 }, (_, index) => ({
      index, token: 'x', inference_mode: 'ollama', logprob: -1, prob: 0.37,
      is_hallucination_risk: index % 2 === 0,
    }));
    const send = (event: string, payload: unknown) =>
      source.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
    send('start', { inference_mode: 'ollama' });
    for (const token of tokens) send('token', token);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(updates, 0);
    assert.equal(frames.size, 1);
    const [render] = frames.values();
    frames.clear();
    render(0);
    assert.equal(updates, 1);
    assert.equal(data().output, 'x'.repeat(2000));
    assert.equal(data().hallucination_count, 1000);

    send('token', { ...tokens[0], index: 2000, kv_cache_id: 'tail' });
    send('token', { token: '!', inference_mode: 'ollama', is_hallucination_risk: true });
    send('done', { output: 'final', inference_mode: 'ollama' });
    source.close();
    await run;
    assert.equal(frames.size, 0);
    assert.equal(data().output, 'final');
    assert.equal(data().kv_cache_id, 'tail');
    assert.equal(data().hallucination_count, 1001);
    assert.equal((data().token_logprobs as unknown[]).length, 2001);
  });

  it('stopLLMStream drains pending text and cancels the scheduled frame', async (t) => {
    const frames = mockFrames(t);
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const encoder = new TextEncoder();
      const signal = init?.signal;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              'event: start\ndata: {"target_id":"node_llm_1","model":"llama3.2:1b","inference_mode":"ollama","fallback_reason":null,"total_context_tokens":98,"assembled_prompt":"..."}\n\n' +
                'event: token\ndata: {"token":"Partial ","index":0,"elapsed_ms":5,"inference_mode":"ollama"}\n\n'
            )
          );
          signal?.addEventListener('abort', () => {
            try {
              controller.error(new DOMException('Aborted', 'AbortError'));
            } catch {
              // ignore already closed
            }
          });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    const runPromise = useGraphStore.getState().runLLMStream('node_llm_1');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(frames.size, 1);
    assert.equal(Boolean(useGraphStore.getState().streamingNodeIds['node_llm_1']), true);

    useGraphStore.getState().stopLLMStream('node_llm_1');
    await runPromise;
    assert.equal(frames.size, 0);

    const state = useGraphStore.getState();
    const llmNode = state.nodes.find((n) => n.id === 'node_llm_1')!;
    assert.equal(Boolean(state.streamingNodeIds['node_llm_1']), false);
    assert.equal(llmNode.data.output, 'Partial ');
    assert.equal(llmNode.data.is_streaming, false);
  });

  it('records an edit while a diff is pending but skips the diff result', async () => {
    const store = useGraphStore.getState();
    const diffId = store.addNode('diff_fork');
    const response = Promise.withResolvers<Response>();
    globalThis.fetch = async () => response.promise;
    const before = useGraphStore.temporal.getState().pastStates.length;

    const pending = store.syncAndDiffNode(diffId);
    store.updateNodeData('node_prompt_1', { content: 'Edited during request' });
    assert.equal(useGraphStore.temporal.getState().pastStates.length, before + 1);
    response.resolve(makeJsonResponse({ token_delta: 3 }));
    await pending;

    const diff = useGraphStore.getState().nodes.find((n) => n.id === diffId);
    assert.equal(diff?.data.token_delta, 3);
    assert.equal(useGraphStore.temporal.getState().pastStates.length, before + 1);
    assert.equal(useGraphStore.temporal.getState().isTracking, true);
  });

  it('runAttribution omits baseline_output, updates upstream nodes/edges, and zeros muted nodes', async () => {
    const mutedId = useGraphStore.getState().addNode('context_chunk', { x: 60, y: 660 });
    useGraphStore.getState().updateNodeData(mutedId, {
      title: 'Muted Chunk',
      content: 'Stale ignored chunk',
      muted: true,
      attribution_score: 0.77,
      token_attention: [{ token: 'Stale', score: 0.9, start: 0, end: 5 }],
      token_highlights: [{ token: 'Stale', score: 0.9 }],
    });
    useGraphStore.getState().onConnect({
      source: mutedId,
      target: 'node_llm_1',
      sourceHandle: null,
      targetHandle: null,
    });

    const mutedEdgeId = useGraphStore
      .getState()
      .edges.find((e) => e.source === mutedId && e.target === 'node_llm_1')!.id;

    let capturedBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      assert.ok(url.endsWith('/api/attribution'));
      capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return makeJsonResponse({
        target_id: 'node_llm_1',
        model: 'llama3.2:1b',
        inference_mode: 'fallback',
        fallback_reason: 'Ollama unreachable',
        baseline_output: 'Entities must report within 6 hours.',
        node_attributions: {
          node_sys_1: {
            node_id: 'node_sys_1',
            node_type: 'system',
            title: 'Compliance Persona',
            muted: false,
            attribution_score: 0.35,
            raw_delta: 0.2,
            ablation_similarity: 0.8,
            token_count: 28,
            token_attention: [{ token: 'You', score: 0.35, start: 0, end: 3 }],
            token_highlights: [{ token: 'You', score: 0.35 }],
          },
          node_ctx_1: {
            node_id: 'node_ctx_1',
            node_type: 'context_chunk',
            title: 'RBI Circular §4.2',
            muted: false,
            attribution_score: 1.0,
            raw_delta: 0.85,
            ablation_similarity: 0.15,
            token_count: 48,
            token_attention: [
              { token: 'within', score: 0.88, start: 57, end: 63 },
              { token: '6', score: 0.96, start: 64, end: 65 },
            ],
            token_highlights: [{ token: '6', score: 0.96 }],
          },
          node_prompt_1: {
            node_id: 'node_prompt_1',
            node_type: 'prompt_query',
            title: 'Incident Reporting Query',
            muted: false,
            attribution_score: 0.65,
            raw_delta: 0.5,
            ablation_similarity: 0.5,
            token_count: 22,
            token_attention: [{ token: 'timeframe', score: 0.72, start: 22, end: 31 }],
            token_highlights: [{ token: 'timeframe', score: 0.72 }],
          },
          [mutedId]: {
            node_id: mutedId,
            node_type: 'context_chunk',
            title: 'Muted Chunk',
            muted: true,
            attribution_score: 0.0,
            raw_delta: 0.0,
            ablation_similarity: 1.0,
            token_count: 4,
            token_attention: [],
            token_highlights: [],
          },
        },
        edge_attributions: {
          e_sys_llm: 0.35,
          e_ctx_llm: 1.0,
          e_prompt_llm: 0.65,
          [mutedEdgeId]: 0.0,
        },
        metrics: {
          ttft_ms: 12,
          tokens_per_sec: 120,
          total_time_ms: 40,
          completion_tokens: 8,
          inference_mode: 'fallback',
          fallback_reason: 'Ollama unreachable',
        },
      });
    }) as typeof fetch;

    const before = useGraphStore.temporal.getState().pastStates.length;
    await useGraphStore.getState().runAttribution('node_llm_1');

    assert.equal(useGraphStore.temporal.getState().pastStates.length, before);
    assert.ok(capturedBody !== null);
    assert.equal('baseline_output' in capturedBody && capturedBody.baseline_output !== undefined, false);

    const state = useGraphStore.getState();
    assert.equal(state.attributingNodeId, null);
    assert.equal(state.activeInferenceMode, 'fallback');
    assert.equal(state.lastFallbackReason, 'Ollama unreachable');
    assert.ok(state.lastAttributionResult !== null);

    const ctxNode = state.nodes.find((n) => n.id === 'node_ctx_1')!;
    assert.equal(ctxNode.data.attribution_score, 1.0);
    assert.deepEqual(ctxNode.data.token_attention, [
      { token: 'within', score: 0.88, start: 57, end: 63 },
      { token: '6', score: 0.96, start: 64, end: 65 },
    ]);

    const mutedNode = state.nodes.find((n) => n.id === mutedId)!;
    assert.equal(mutedNode.data.attribution_score, 0);
    assert.deepEqual(mutedNode.data.token_attention, []);
    assert.deepEqual(mutedNode.data.token_highlights, []);

    const ctxEdge = state.edges.find((e) => e.id === 'e_ctx_llm')!;
    assert.equal(ctxEdge.data?.attribution_score, 1.0);
    assert.equal(ctxEdge.data?.muted, false);

    const mutedEdge = state.edges.find((e) => e.id === mutedEdgeId)!;
    assert.equal(mutedEdge.data?.attribution_score, 0);
    assert.equal(mutedEdge.data?.muted, true);

    // toggleMute clears stale attribution on mute and clears edge score on unmute
    useGraphStore.getState().toggleMute('node_ctx_1');
    const afterMute = useGraphStore.getState();
    const mutedCtx = afterMute.nodes.find((n) => n.id === 'node_ctx_1')!;
    const mutedCtxEdge = afterMute.edges.find((e) => e.id === 'e_ctx_llm')!;
    assert.equal(mutedCtx.data.muted, true);
    assert.equal(mutedCtx.data.attribution_score, 0);
    assert.deepEqual(mutedCtx.data.token_attention, []);
    assert.deepEqual(mutedCtx.data.token_highlights, []);
    assert.equal(mutedCtxEdge.data?.muted, true);
    assert.equal(mutedCtxEdge.data?.attribution_score, 0);

    useGraphStore.getState().toggleMute('node_ctx_1');
    const afterUnmute = useGraphStore.getState();
    assert.equal(afterUnmute.nodes.find((n) => n.id === 'node_ctx_1')!.data.muted, false);
    assert.equal(afterUnmute.edges.find((e) => e.id === 'e_ctx_llm')!.data?.muted, false);
    assert.equal(afterUnmute.edges.find((e) => e.id === 'e_ctx_llm')!.data?.attribution_score, undefined);

    // updateNodeData clears stale token_attention when content changes
    useGraphStore.getState().updateNodeData('node_prompt_1', {
      content: 'Completely revised compliance question.',
    });
    const editedPrompt = useGraphStore.getState().nodes.find((n) => n.id === 'node_prompt_1')!;
    assert.equal(editedPrompt.data.attribution_score, undefined);
    assert.deepEqual(editedPrompt.data.token_attention, []);
    assert.deepEqual(editedPrompt.data.token_highlights, []);
  });

  it('clears the compile indicator on reset without letting a stale response end the next compile', async () => {
    const pending: Array<(response: Response) => void> = [];
    globalThis.fetch = () => new Promise<Response>((resolve) => pending.push(resolve));

    const first = useGraphStore.getState().compileGraph();
    assert.equal(useGraphStore.getState().isCompiling, true);
    useGraphStore.getState().resetGraph();
    assert.equal(useGraphStore.getState().isCompiling, false);

    const second = useGraphStore.getState().compileGraph();
    pending[0](makeJsonResponse({ assembled_prompt: 'stale', total_context_tokens: 11 }));
    await first;
    assert.equal(useGraphStore.getState().isCompiling, true);
    assert.equal(useGraphStore.getState().compileResult, null);

    pending[1](makeJsonResponse({ assembled_prompt: 'current', total_context_tokens: 22 }));
    await second;
    assert.equal(useGraphStore.getState().isCompiling, false);
    assert.equal(useGraphStore.getState().compileResult?.assembled_prompt, 'current');
  });

  it('preserves Phase 1/2 compileGraph, forkNode, deleteNode, and resetGraph continuity', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/compile')) {
        return makeJsonResponse({
          assembled_prompt: 'COMPILED PROMPT',
          total_context_tokens: 98,
          max_context_limit: 8192,
          budget_usage_percent: 1.2,
          nodes_included: [],
          nodes_muted: [],
          execution_target_id: 'node_llm_1',
          branch_compilations: {},
        });
      }
      if (url.endsWith('/api/diff')) {
        return makeJsonResponse({
          semantic_similarity: 1.0,
          sequence_similarity: 1.0,
          cosine_similarity: 1.0,
          bigram_similarity: 1.0,
          branch_a_tokens: 10,
          branch_b_tokens: 10,
          token_delta: 0,
          added_terms: [],
          removed_terms: [],
          hunks: [{ type: 'equal', text: 'Same' }],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    await useGraphStore.getState().compileGraph();
    assert.equal(useGraphStore.getState().compileResult?.assembled_prompt, 'COMPILED PROMPT');

    // Simulate is_streaming flag before fork to verify sanitization
    useGraphStore.getState().updateNodeData('node_llm_1', { is_streaming: true });
    await useGraphStore.getState().forkNode('node_llm_1');

    const afterFork = useGraphStore.getState();
    const runners = afterFork.nodes.filter((n) => n.type === 'llm_runner');
    const diffs = afterFork.nodes.filter((n) => n.type === 'diff_fork');
    assert.equal(runners.length, 2);
    assert.equal(diffs.length, 1);
    const forkedRunner = runners.find((r) => r.id !== 'node_llm_1')!;
    assert.equal(forkedRunner.data.is_streaming, false);

    // deleteNode removes node and incident edges
    useGraphStore.getState().deleteNode(forkedRunner.id);
    assert.equal(
      useGraphStore.getState().nodes.some((n) => n.id === forkedRunner.id),
      false
    );
    assert.equal(
      useGraphStore.getState().edges.some(
        (e) => e.source === forkedRunner.id || e.target === forkedRunner.id
      ),
      false
    );

    // resetGraph restores clean initial state
    useGraphStore.getState().resetGraph();
    const reset = useGraphStore.getState();
    assert.equal(reset.nodes.length, 4);
    assert.equal(reset.activeInferenceMode, null);
    assert.equal(reset.lastFallbackReason, null);
    assert.equal(reset.lastAttributionResult, null);
    assert.equal(reset.attributingNodeId, null);
    assert.deepEqual(reset.streamingNodeIds, {});
  });
});
