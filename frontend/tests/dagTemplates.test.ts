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

  it('rejects malformed or empty payloads cleanly', () => {
    assert.ok(parseOpenAIMessagesToDag('{bad json').error);
    assert.ok(parseOpenAIMessagesToDag('{"foo": 1}').error);
    assert.ok(parseOpenAIMessagesToDag('[]').error);
  });

  it('handles capitalized User roles, trailing empty user messages, and non-string content', () => {
    const capRes = parseOpenAIMessagesToDag(
      JSON.stringify([
        { role: 'System', content: 'Be helpful.' },
        { role: 'User', content: 'First question' },
        { role: 'Assistant', content: 'Answer' },
        { role: 'User', content: 'Follow-up' },
      ]),
    );
    assert.equal(capRes.error, undefined);
    assert.ok(capRes.nodes.some((n) => n.type === 'prompt_query' && n.data.content === 'Follow-up'));

    const trailingEmptyRes = parseOpenAIMessagesToDag(
      JSON.stringify([
        { role: 'user', content: 'Real question' },
        { role: 'user', content: '   ' },
      ]),
    );
    assert.equal(trailingEmptyRes.error, undefined);
    assert.ok(
      trailingEmptyRes.nodes.some(
        (n) => n.type === 'prompt_query' && n.data.content === 'Real question',
      ),
    );

    const nonStringRes = parseOpenAIMessagesToDag(
      JSON.stringify([
        { role: 'user', content: 'Prompt text' },
        { role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://example.com/a.png' } }] },
        { role: 'user', content: 12345 },
      ]),
    );
    assert.equal(nonStringRes.error, undefined);
    assert.ok(
      nonStringRes.nodes.some((n) => n.type === 'prompt_query' && n.data.content === 'Prompt text'),
    );
  });
});
