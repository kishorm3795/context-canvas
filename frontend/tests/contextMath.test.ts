import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Edge, Node } from '@xyflow/react';

import {
  computeLocalDiff,
  estimateTokenCount,
  resolveDiffInputs,
} from '../src/utils/contextMath';
import type { CompileResult } from '../src/types/graph';

describe('contextMath helpers', () => {
  it('estimates token counts deterministically', () => {
    assert.equal(estimateTokenCount(''), 0);
    assert.equal(estimateTokenCount('   \n\t  '), 0);
    assert.equal(estimateTokenCount('hello'), 2);
    assert.equal(estimateTokenCount('one two three four five'), 7);
    assert.ok(estimateTokenCount('a'.repeat(38)) >= 10);
  });

  it('computes distinct sequence, cosine, bigram, and composite similarity', () => {
    const empty = computeLocalDiff('', '   ');
    assert.equal(empty.semantic_similarity, 1);
    assert.equal(empty.bigram_similarity, 1);
    assert.equal(empty.token_delta, 0);

    const oneEmpty = computeLocalDiff('alpha beta', '');
    assert.equal(oneEmpty.semantic_similarity, 0);
    assert.equal(oneEmpty.cosine_similarity, 0);
    assert.equal(oneEmpty.removed_terms.includes('alpha'), true);
    assert.ok(oneEmpty.token_delta < 0);

    const reordered = computeLocalDiff('alpha beta gamma delta', 'delta gamma beta alpha');
    assert.equal(reordered.cosine_similarity, 1);
    assert.ok(reordered.bigram_similarity < 1, 'reordered bigrams should differ');
    assert.ok(reordered.sequence_similarity < 1, 'reordered sequence should differ');
    assert.notEqual(reordered.cosine_similarity, reordered.sequence_similarity);
    assert.ok(reordered.semantic_similarity > 0 && reordered.semantic_similarity < 1);

    const diff = computeLocalDiff('report within 6 hours', 'report within 24 hours daily');
    assert.deepEqual(diff.removed_terms, ['6']);
    assert.deepEqual(diff.added_terms, ['24', 'daily']);
    assert.ok(diff.hunks.some((h) => h.type === 'delete' && h.text === '6'));
    assert.ok(diff.hunks.some((h) => h.type === 'insert' && h.text.includes('24')));
  });

  it('supports line-mode diffs', () => {
    const res = computeLocalDiff('line 1\nline 2\n', 'line 1\nline 3\n', 'line');
    assert.equal(res.hunks[0].type, 'equal');
    assert.equal(res.hunks[0].text, 'line 1\n');
    assert.ok(res.hunks.some((h) => h.type === 'delete' && h.text === 'line 2\n'));
    assert.ok(res.hunks.some((h) => h.type === 'insert' && h.text === 'line 3\n'));
  });

  it('resolves DiffFork upstream branch handles for output and prompt modes', () => {
    const nodes: Node[] = [
      { id: 'llm_a', type: 'llm_runner', position: { x: 0, y: 0 }, data: { model: 'llama3.2:1b', output: 'Output A' } },
      { id: 'ctx_b', type: 'context_chunk', position: { x: 0, y: 0 }, data: { title: 'Chunk B', content: 'Content B' } },
      { id: 'diff_1', type: 'diff_fork', position: { x: 0, y: 0 }, data: {} },
    ];
    const edges: Edge[] = [
      { id: 'e1', source: 'llm_a', target: 'diff_1', targetHandle: 'branch_a' },
      { id: 'e2', source: 'ctx_b', target: 'diff_1', targetHandle: 'branch_b' },
    ];
    const compileResult: CompileResult = {
      assembled_prompt: 'full prompt',
      total_context_tokens: 10,
      max_context_limit: 8192,
      budget_usage_percent: 0.1,
      budget_status: 'healthy',
      nodes_included: [],
      nodes_muted: [],
      saved_tokens: 0,
      execution_order: [],
      branch_compilations: {
        llm_a: {
          target_id: 'llm_a',
          assembled_prompt: 'Prompt A',
          total_context_tokens: 4,
          nodes_included: [],
          nodes_muted: [],
          saved_tokens: 0,
          execution_order: [],
        },
      },
    };

    const outputMode = resolveDiffInputs('diff_1', nodes, edges, compileResult, 'output');
    assert.deepEqual(outputMode.branchA, { label: 'llama3.2:1b', text: 'Output A' });
    assert.deepEqual(outputMode.branchB, { label: 'Chunk B', text: 'Content B' });

    const promptMode = resolveDiffInputs('diff_1', nodes, edges, compileResult, 'prompt');
    assert.deepEqual(promptMode.branchA, { label: 'llama3.2:1b (Prompt)', text: 'Prompt A' });
    assert.deepEqual(promptMode.branchB, { label: 'Chunk B', text: 'Content B' });

    const missing = resolveDiffInputs('diff_missing', nodes, edges, compileResult, 'output');
    assert.deepEqual(missing, { branchA: null, branchB: null });
  });

  it('keeps a lone branch_b input on Branch B', () => {
    const nodes: Node[] = [
      { id: 'ctx_b', type: 'context_chunk', position: { x: 0, y: 0 }, data: { title: 'Chunk B', content: 'Content B' } },
    ];
    const edges: Edge[] = [
      { id: 'e1', source: 'ctx_b', target: 'diff_1', targetHandle: 'branch_b' },
    ];

    assert.deepEqual(resolveDiffInputs('diff_1', nodes, edges, null, 'output'), {
      branchA: null,
      branchB: { label: 'Chunk B', text: 'Content B' },
    });
  });

  it('uses linear-memory fallback for oversized diffs without crashing', () => {
    const bigA = `${'alpha '.repeat(350)}OLD_TOKEN ${'omega '.repeat(350)}`;
    const bigB = `${'alpha '.repeat(350)}NEW_TOKEN ${'omega '.repeat(350)}`;
    const res = computeLocalDiff(bigA, bigB, 'word');
    assert.ok(res.hunks.some((h) => h.type === 'delete' && h.text.includes('OLD_TOKEN')));
    assert.ok(res.hunks.some((h) => h.type === 'insert' && h.text.includes('NEW_TOKEN')));
    assert.ok(res.semantic_similarity > 0.9 && res.semantic_similarity < 1);
  });
});
