import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { streamInference } from '../src/utils/streamClient';
import { useGraphStore } from '../src/store/useGraphStore';

const originalFetch = globalThis.fetch;
const request = { nodes: [], edges: [] };
const encoder = new TextEncoder();

afterEach(() => {
  useGraphStore.getState().resetGraph();
  globalThis.fetch = originalFetch;
});

function mockStream(chunks: string[], options: { close?: boolean; cancel?: () => void } = {}) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (options.close !== false) controller.close();
    },
    cancel: options.cancel,
  });
  globalThis.fetch = async () => new Response(body, {
    headers: { 'Content-Type': 'text/event-stream' },
  });
  return body;
}

const tokenFrame = 'event: token\ndata: {"token":"hello","index":0,"elapsed_ms":1,"inference_mode":"ollama"}\n\n';

describe('streamInference dispatch and reader lifetime', () => {
  it('surfaces an SSE error with its server message and cancels the unread body', async () => {
    let cancellations = 0;
    const body = mockStream([
      'event: error\ndata: {"message":"Provider unavailable","code":"offline"}\n\n',
      tokenFrame,
    ], { cancel: () => { cancellations++; } });
    await assert.rejects(streamInference(request, {}), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'Provider unavailable');
      assert.equal(error.name, 'InferenceStreamError');
      assert.deepEqual((error as Error & { payload: unknown }).payload, { message: 'Provider unavailable', code: 'offline' });
      return true;
    });
    assert.equal(cancellations, 1);
    assert.equal(body.locked, false);
  });

  it('surfaces text-only and trailing error frames on closed streams', async () => {
    for (const [payload, message] of [
      ['network timeout', 'network timeout'],
      ['{"detail":"Connection lost"}', 'Connection lost'],
      ['null', 'Inference stream failed'],
    ]) {
      const body = mockStream([`event: error\ndata: ${payload}`]);
      await assert.rejects(streamInference(request, {}), { message });
      assert.equal(body.locked, false);
    }
  });

  it('ignores invalid typed event payloads without corrupting subsequent valid tokens', async () => {
    const invalidFrames = ['not-json', 'null', '42', '[]', 'true', '"string"'];
    const body = mockStream([
      ...invalidFrames.flatMap((payload) => ['start', 'token', 'done'].map((event) => `event: ${event}\ndata: ${payload}\n\n`)),
      'event: token\ndata: {"index":8}\n\n',
      'event: start\ndata: {"target_id":"node","inference_mode":"ollama"}\n\n',
      tokenFrame,
      'event: done\ndata: {"output":"hello","inference_mode":"ollama"}\n\n',
    ]);
    const starts: unknown[] = [];
    const tokens: string[] = [];
    const completions: unknown[] = [];
    const result = await streamInference(request, {
      onStart: (event) => starts.push(event),
      onToken: (event) => tokens.push(event.token),
      onDone: (event) => completions.push(event),
    });
    assert.equal(starts.length, 1);
    assert.deepEqual(tokens, ['hello']);
    assert.deepEqual(completions, [result]);
    assert.equal(result?.output, 'hello');
    assert.equal(body.locked, false);
  });

  it('cancels on callback failure, releases the lock, and preserves the original error', async () => {
    const originalError = new Error('callback failed');
    let cancellations = 0;
    const body = mockStream([tokenFrame], { close: false, cancel: () => {
      cancellations++;
      throw new Error('cancel failed');
    } });
    await assert.rejects(streamInference(request, {
      onToken: () => { throw originalError; },
    }), (error) => error === originalError);
    assert.equal(cancellations, 1);
    assert.equal(body.locked, false);
  });

  it('cancels on abort between buffered events and invokes no later callbacks', async () => {
    const controller = new AbortController();
    let cancellations = 0;
    const body = mockStream([tokenFrame + tokenFrame, tokenFrame], { cancel: () => { cancellations++; } });
    let tokens = 0;
    await assert.rejects(streamInference(request, {
      onToken: () => {
        tokens++;
        controller.abort();
      },
    }, controller.signal), { name: 'AbortError' });
    assert.equal(tokens, 1);
    assert.equal(cancellations, 1);
    assert.equal(body.locked, false);
  });

  it('keeps partial graph output intact and exposes the provider error to the UI store', async () => {
    useGraphStore.getState().resetGraph();
    const body = mockStream([
      tokenFrame,
      'event: token\ndata: not-json\n\n',
      'event: error\ndata: {"message":"Provider unavailable"}\n\n',
    ]);
    await useGraphStore.getState().runLLMStream('node_llm_1');
    const state = useGraphStore.getState();
    const node = state.nodes.find((entry) => entry.id === 'node_llm_1');
    assert.equal(node?.data.output, 'hello');
    assert.equal(node?.data.is_streaming, false);
    assert.equal(Boolean(state.streamingNodeIds['node_llm_1']), false);
    assert.equal(state.activeInferenceMode, 'fallback');
    assert.equal(state.lastFallbackReason, 'Provider unavailable');
    assert.equal(body.locked, false);
  });

  it('does not cancel a normally exhausted response', async () => {
    let cancellations = 0;
    const body = mockStream([tokenFrame], { cancel: () => { cancellations++; } });
    const tokens: string[] = [];
    assert.equal(await streamInference(request, { onToken: (event) => tokens.push(event.token) }), null);
    assert.deepEqual(tokens, ['hello']);
    assert.equal(cancellations, 0);
    assert.equal(body.locked, false);
  });
});
