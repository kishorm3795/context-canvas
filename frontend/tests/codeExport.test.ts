import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildCodeSnippet } from '../src/utils/codeExport';

describe('codeExport snippet generator', () => {
  it('preserves JSON examples inside Python string literals at any nesting depth', () => {
    const prompt = '示例\n{"ok": true, "done": false, "value": null}';
    for (const model of ['llama3.2:1b', 'gemini-2.5-flash', 'groq:example']) {
      const python = buildCodeSnippet('python', prompt, model);
      assert.ok(python.includes(JSON.stringify(prompt)), model);
    }
    assert.match(buildCodeSnippet('python', prompt), /"stream": False/);
  });

  it('uses the same Groq model and authentication for mixed-case prefixes', () => {
    for (const format of ['curl', 'python', 'typescript'] as const) {
      const snippet = buildCodeSnippet(format, 'Hi', 'GROQ:MyModel');
      assert.equal(snippet, buildCodeSnippet(format, 'Hi', 'groq:MyModel'));
      assert.ok(snippet.includes('"model": "MyModel"'));
      assert.ok(snippet.includes('GROQ_API_KEY'));
    }
  });

  it('returns raw prompt unchanged for prompt format', () => {
    assert.equal(buildCodeSnippet('prompt', 'Hello world', 'llama3.2:1b'), 'Hello world');
  });

  it('generates valid cURL, Python, and TypeScript snippets for Groq, Gemini, and Ollama', () => {
    const curlGroq = buildCodeSnippet('curl', "It's a test", 'llama-3.3-70b-versatile', 0.3);
    assert.ok(curlGroq.includes('https://api.groq.com/openai/v1/chat/completions'));
    assert.ok(curlGroq.includes('GROQ_API_KEY'));
    assert.ok(curlGroq.includes("'\\''"));

    const pyGemini = buildCodeSnippet('python', 'Check SLA', 'gemini-2.5-flash', 0.1);
    assert.ok(pyGemini.includes('GEMINI_API_KEY'));
    assert.ok(pyGemini.includes('x-goog-api-key'));
    assert.ok(pyGemini.includes('generationConfig'));

    const tsOllama = buildCodeSnippet('typescript', 'Debug logs', 'llama3.2:1b', 0.2);
    assert.ok(tsOllama.includes('http://127.0.0.1:11434/api/generate'));
    assert.ok(tsOllama.includes('"stream": false'));
  });
});
