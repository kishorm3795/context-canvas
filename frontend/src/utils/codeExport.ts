export type SnippetFormat = 'prompt' | 'curl' | 'python' | 'typescript';

function escapeSingleQuotedShell(value: string): string {
  return value.replace(/'/g, "'\\''");
}

function pythonLiteral(value: unknown, indent = ''): string {
  if (value === null) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number' && !Number.isFinite(value)) return 'None';
  if (typeof value !== 'object') return JSON.stringify(value);

  const next = indent + '    ';
  const array = Array.isArray(value);
  const [open, close] = array ? ['[', ']'] : ['{', '}'];
  const fields = array
    ? value.map(item => pythonLiteral(item, next))
    : Object.entries(value).map(([key, item]) => JSON.stringify(key) + ': ' + pythonLiteral(item, next));
  if (!fields.length) return open + close;
  return open + '\n' + next + fields.join(',\n' + next) + '\n' + indent + close;
}

function resolveEndpoint(model: string): { url: string; keyEnv?: string } {
  const lower = model.toLowerCase();
  if (lower.startsWith('gemini')) {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      keyEnv: 'GEMINI_API_KEY',
    };
  }
  if (lower.startsWith('llama-3.') || lower.startsWith('mixtral') || lower.startsWith('gemma2') || lower.startsWith('groq:')) {
    return {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      keyEnv: 'GROQ_API_KEY',
    };
  }
  return {
    url: 'http://127.0.0.1:11434/api/generate',
  };
}

/**
 * Generate a ready-to-run snippet for a compiled Loom prompt.
 */
export function buildCodeSnippet(
  format: SnippetFormat,
  prompt: string,
  model = 'llama3.2:1b',
  temperature = 0.2
): string {
  if (format === 'prompt') return prompt;

  const cleanModel = model.replace(/^groq:/i, '');
  const { url, keyEnv } = resolveEndpoint(model);
  const isGemini = keyEnv === 'GEMINI_API_KEY';

  const payload = isGemini
    ? {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature },
      }
    : keyEnv === 'GROQ_API_KEY'
    ? {
        model: cleanModel,
        messages: [{ role: 'user', content: prompt }],
        temperature,
      }
    : {
        model: cleanModel,
        prompt,
        stream: false,
        options: { temperature },
      };

  const jsonBody = JSON.stringify(payload, null, 2);

  if (format === 'curl') {
    const authHeader = isGemini
      ? `  -H "x-goog-api-key: $${keyEnv}" \\\n`
      : keyEnv === 'GROQ_API_KEY'
      ? `  -H "Authorization: Bearer $${keyEnv}" \\\n`
      : '';
    return `curl -X POST "${url}" \\\n  -H "Content-Type: application/json" \\\n${authHeader}  -d '${escapeSingleQuotedShell(jsonBody)}'`;
  }

  if (format === 'python') {
    const headerLine = isGemini
      ? `    headers={"x-goog-api-key": os.environ["${keyEnv}"]},\n`
      : keyEnv === 'GROQ_API_KEY'
      ? `    headers={"Authorization": f"Bearer {os.environ['${keyEnv}']}"},\n`
      : '';
    return [
      'import os',
      'import httpx',
      '',
      `payload = ${pythonLiteral(payload)}`,
      '',
      'response = httpx.post(',
      `    "${url}",`,
      `${headerLine}    json=payload,`,
      '    timeout=30.0,',
      ')',
      'print(response.json())',
    ].join('\n');
  }

  const tsHeaders = isGemini
    ? `    'x-goog-api-key': process.env.${keyEnv} ?? '',\n`
    : keyEnv === 'GROQ_API_KEY'
    ? `    Authorization: \`Bearer \${process.env.${keyEnv} ?? ''}\`,\n`
    : '';
  return [
    `const response = await fetch('${url}', {`,
    "  method: 'POST',",
    '  headers: {',
    "    'Content-Type': 'application/json',",
    `${tsHeaders}  },`,
    `  body: JSON.stringify(${jsonBody}),`,
    '});',
    'console.log(await response.json());',
  ].join('\n');
}
