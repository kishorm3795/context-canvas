import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { DAG_TEMPLATES, parseOpenAIMessagesToDag } from '../src/utils/dagTemplates';

describe('DAG starter templates & OpenAI message importer', () => {
  it('provides well-formed connected starter templates', () => {
    assert.ok(DAG_TEMPLATES.length >= 3);
    for (const tpl of DAG_TEMPLATES) {
      const nodeIds = new Set(tpl.nodes.map((n) => n.id));
      assert.ok(tpl.nodes.some((n) => n.type === 'llm_runner'));
      assert.ok(tpl.edges.length > 0);
      for (const edge of tpl.edges) {
        assert.ok(nodeIds.has(edge.source));
        assert.ok(nodeIds.has(edge.target));
      }
    }
  });

  it('imports OpenAI-style messages JSON into typed DAG nodes', () => {
    const payload = JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [
        { role: 'system', content: 'Be concise.' },
        { role: 'user', content: 'Context: SLA is 99.9%.' },
        { role: 'assistant', content: 'Noted.' },
        { role: 'tool', content: 'status=ok' },
        { role: 'user', content: [{ type: 'text', text: 'What is our SLA?' }] },
      ],
    });
    const res = parseOpenAIMessagesToDag(payload);
    assert.equal(res.error, undefined);
    const types = res.nodes.map((n) => n.type);
    assert.ok(types.includes('system'));
    assert.ok(types.includes('context_chunk'));
    assert.ok(types.includes('memory_state'));
    assert.ok(types.includes('prompt_query'));
    assert.ok(types.includes('llm_runner'));
    const runner = res.nodes.find((n) => n.type === 'llm_runner');
    assert.equal(runner?.data.model, 'llama-3.3-70b-versatile');
    assert.equal(res.edges.length, 5);
  });

  it('uses the last non-empty user message as the prompt regardless of role casing', () => {
    const result = parseOpenAIMessagesToDag(JSON.stringify([
      { role: 'user', content: 'Earlier context' },
      { role: 'User', content: [{ type: 'text', text: '  Latest question  ' }] },
      { role: 'assistant', content: 'Later answer' },
    ]));
    assert.equal(result.error, undefined);
    assert.deepEqual(
      result.nodes.filter((node) => node.type === 'prompt_query').map((node) => node.data.content),
      ['Latest question'],
    );
    assert.equal(result.nodes.find((node) => node.id === 'imp_user_0')?.type, 'context_chunk');
  });

  it('skips empty or non-text user messages when choosing the prompt', () => {
    for (const content of ['', ' \n\t', { text: 'Not a content array' }, [{ type: 'image_url' }]]) {
      const result = parseOpenAIMessagesToDag(JSON.stringify([
        { role: 'user', content: 'Keep this question' },
        { role: 'user', content },
      ]));
      assert.equal(result.error, undefined);
      assert.deepEqual(
        result.nodes.filter((node) => node.type === 'prompt_query').map((node) => node.data.content),
        ['Keep this question'],
      );
      assert.equal(result.edges.length, 1);
    }
  });

  it('rejects malformed or empty payloads cleanly', () => {
    assert.ok(parseOpenAIMessagesToDag('{bad json').error);
    assert.ok(parseOpenAIMessagesToDag('{"foo": 1}').error);
    assert.ok(parseOpenAIMessagesToDag('[]').error);
  });
});
