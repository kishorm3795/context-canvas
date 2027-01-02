import type { Edge, Node } from '@xyflow/react';
import type { CompileResult, DiffHunk, DiffResponse } from '../types/graph';

/**
 * Deterministic token count estimator matching backend DAGCompiler.estimate_token_count.
 */
export function estimateTokenCount(text: string): number {
  if (!text || !text.trim()) return 0;
  const words = text.trim().split(/\s+/);
  const tokenEst = Math.ceil(words.length * 1.3);
  const charEst = Math.ceil(text.length / 3.8);
  return Math.max(1, Math.max(tokenEst, charEst));
}

function tokenizeDiff(text: string, mode: 'word' | 'line'): string[] {
  if (!text) return [];
  const pattern = mode === 'line' ? /[^\n]*\n|[^\n]+/g : /\w+|[^\w\s]|\s+/g;
  return text.match(pattern) ?? [];
}

/**
 * Client-side LCS diff & similarity fallback when backend /api/diff is unreachable.
 */
export function computeLocalDiff(
  textA: string,
  textB: string,
  mode: 'word' | 'line' = 'word'
): DiffResponse {
  const tokensA = tokenizeDiff(textA, mode);
  const tokensB = tokenizeDiff(textB, mode);

  const m = tokensA.length;
  const n = tokensB.length;
  if (m * n > 250_000) {
    // Guard browser memory on very large inputs using linear-memory prefix/suffix diff
    let prefix = 0;
    while (prefix < m && prefix < n && tokensA[prefix] === tokensB[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < m - prefix &&
      suffix < n - prefix &&
      tokensA[m - 1 - suffix] === tokensB[n - 1 - suffix]
    ) {
      suffix++;
    }
    const hunks: DiffHunk[] = [];
    const eqPre = tokensA.slice(0, prefix).join('');
    const delMid = tokensA.slice(prefix, m - suffix).join('');
    const insMid = tokensB.slice(prefix, n - suffix).join('');
    const eqSuf = tokensA.slice(m - suffix).join('');
    if (eqPre) hunks.push({ type: 'equal', text: eqPre });
    if (delMid) hunks.push({ type: 'delete', text: delMid });
    if (insMid) hunks.push({ type: 'insert', text: insMid });
    if (eqSuf) hunks.push({ type: 'equal', text: eqSuf });
    const matchedApprox = prefix + suffix;
    const seqApprox = m + n > 0 ? (2 * matchedApprox) / (m + n) : 1;
    const tokA = estimateTokenCount(textA);
    const tokB = estimateTokenCount(textB);
    return {
      semantic_similarity: Number(seqApprox.toFixed(4)),
      sequence_similarity: Number(seqApprox.toFixed(4)),
      cosine_similarity: Number(seqApprox.toFixed(4)),
      bigram_similarity: Number(seqApprox.toFixed(4)),
      branch_a_tokens: tokA,
      branch_b_tokens: tokB,
      token_delta: tokB - tokA,
      added_terms: [],
      removed_terms: [],
      hunks,
    };
  }
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        tokensA[i] === tokensB[j]
          ? 1 + dp[i + 1][j + 1]
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const hunks: DiffHunk[] = [];
  const pushHunk = (type: DiffHunk['type'], text: string) => {
    if (!text) return;
    if (hunks.length > 0 && hunks[hunks.length - 1].type === type) {
      hunks[hunks.length - 1] = { type, text: hunks[hunks.length - 1].text + text };
    } else {
      hunks.push({ type, text });
    }
  };

  let i = 0;
  let j = 0;
  let matched = 0;
  while (i < m && j < n) {
    if (tokensA[i] === tokensB[j]) {
      pushHunk('equal', tokensA[i]);
      matched++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      pushHunk('delete', tokensA[i]);
      i++;
    } else {
      pushHunk('insert', tokensB[j]);
      j++;
    }
  }
  while (i < m) {
    pushHunk('delete', tokensA[i++]);
  }
  while (j < n) {
    pushHunk('insert', tokensB[j++]);
  }

  const wordsA = textA.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const wordsB = textB.toLowerCase().match(/[a-z0-9]+/g) ?? [];

  let seq = 1;
  let cos = 1;
  let bg = 1;
  let sim = 1;
  if (!textA.trim() && !textB.trim()) {
    seq = 1;
    cos = 1;
    bg = 1;
    sim = 1;
  } else if (!textA.trim() || !textB.trim()) {
    seq = 0;
    cos = 0;
    bg = 0;
    sim = 0;
  } else if (textA !== textB) {
    seq = m + n > 0 ? (2 * matched) / (m + n) : 1;
    const freqA = new Map<string, number>();
    const freqB = new Map<string, number>();
    wordsA.forEach((w) => freqA.set(w, (freqA.get(w) ?? 0) + 1));
    wordsB.forEach((w) => freqB.set(w, (freqB.get(w) ?? 0) + 1));

    let dot = 0;
    let magA = 0;
    let magB = 0;
    freqA.forEach((va, k) => {
      magA += va * va;
      dot += va * (freqB.get(k) ?? 0);
    });
    freqB.forEach((vb) => {
      magB += vb * vb;
    });
    cos = magA > 0 && magB > 0 ? dot / (Math.sqrt(magA) * Math.sqrt(magB)) : 0;

    // Match backend diff_engine._bigram_jaccard (unigram fallback when < 2 words)
    const setA = new Set<string>(
      wordsA.length < 2 || wordsB.length < 2
        ? wordsA
        : wordsA.slice(0, -1).map((w, idx) => `${w}\0${wordsA[idx + 1]}`)
    );
    const setB = new Set<string>(
      wordsA.length < 2 || wordsB.length < 2
        ? wordsB
        : wordsB.slice(0, -1).map((w, idx) => `${w}\0${wordsB[idx + 1]}`)
    );
    if (setA.size === 0 && setB.size === 0) {
      bg = 1;
    } else {
      let overlap = 0;
      setA.forEach((item) => {
        if (setB.has(item)) overlap++;
      });
      const union = setA.size + setB.size - overlap;
      bg = union > 0 ? overlap / union : 0;
    }

    sim = Math.min(1, Math.max(0, 0.45 * cos + 0.35 * seq + 0.2 * bg));
  }

  const tokA = estimateTokenCount(textA);
  const tokB = estimateTokenCount(textB);

  const countA = new Map<string, number>();
  const countB = new Map<string, number>();
  wordsA.forEach((w) => countA.set(w, (countA.get(w) ?? 0) + 1));
  wordsB.forEach((w) => countB.set(w, (countB.get(w) ?? 0) + 1));

  const addedTerms = Array.from(new Set(wordsB)).filter(
    (w) => (countB.get(w) ?? 0) > (countA.get(w) ?? 0)
  ).slice(0, 10);
  const removedTerms = Array.from(new Set(wordsA)).filter(
    (w) => (countA.get(w) ?? 0) > (countB.get(w) ?? 0)
  ).slice(0, 10);

  return {
    semantic_similarity: Number(sim.toFixed(4)),
    sequence_similarity: Number(seq.toFixed(4)),
    cosine_similarity: Number(cos.toFixed(4)),
    bigram_similarity: Number(bg.toFixed(4)),
    branch_a_tokens: tokA,
    branch_b_tokens: tokB,
    token_delta: tokB - tokA,
    added_terms: addedTerms,
    removed_terms: removedTerms,
    hunks,
  };
}

export interface ResolvedBranchSource {
  label: string;
  text: string;
}

/**
 * Resolves upstream Branch A and Branch B inputs connected to a DiffFork node.
 */
export function resolveDiffInputs(
  diffNodeId: string,
  nodes: Node[],
  edges: Edge[],
  compileResult: CompileResult | null,
  compareMode: 'output' | 'prompt'
): { branchA: ResolvedBranchSource | null; branchB: ResolvedBranchSource | null } {
  const incoming = edges.filter((e) => e.target === diffNodeId);
  if (incoming.length === 0) return { branchA: null, branchB: null };

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const edgeA =
    incoming.find((e) => e.targetHandle === 'branch_a') ??
    (incoming[0].targetHandle !== 'branch_b' ? incoming[0] : undefined);
  const edgeB =
    incoming.find((e) => e.targetHandle === 'branch_b' && e.id !== edgeA?.id) ??
    incoming.find((e) => e.id !== edgeA?.id);

  const extractSource = (edge?: Edge): ResolvedBranchSource | null => {
    if (!edge) return null;
    const src = nodeMap.get(edge.source);
    if (!src) return null;
    const label = String(src.data?.title || src.data?.model || src.id);

    if (src.type === 'llm_runner') {
      if (compareMode === 'prompt') {
        const compiled = compileResult?.branch_compilations?.[src.id]?.assembled_prompt ?? '';
        return { label: `${label} (Prompt)`, text: compiled };
      }
      return { label, text: String(src.data?.output ?? '') };
    }

    return { label, text: String(src.data?.content ?? '') };
  };

  return {
    branchA: extractSource(edgeA),
    branchB: extractSource(edgeB),
  };
}
