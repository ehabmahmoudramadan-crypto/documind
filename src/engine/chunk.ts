/**
 * Chunking strategies.
 *
 * Every strategy returns chunks that carry character offsets back into the
 * source text. The reader uses those offsets to draw the chunk ribbon and to
 * pin citations to the exact passage, so offsets are not optional metadata.
 */

import { sentences, tokenizeWithOffsets, contentTokens } from './text';

export type StrategyId = 'fixed' | 'sentence' | 'recursive' | 'semantic';

export interface Chunk {
  id: string;
  docId: string;
  index: number;
  text: string;
  start: number;
  end: number;
  page?: number;
  tokens: number;
  strategy: StrategyId;
}

export interface ChunkOptions {
  strategy: StrategyId;
  /** Target chunk size in characters. */
  targetChars: number;
  /** Overlap between neighbouring chunks, in characters. */
  overlapChars: number;
}

export const STRATEGIES: Array<{ id: StrategyId; name: string; blurb: string }> = [
  {
    id: 'fixed',
    name: 'Fixed window',
    blurb: 'Equal token windows with overlap. Cheapest, blind to structure, can cut a sentence in half.',
  },
  {
    id: 'sentence',
    name: 'Sentence groups',
    blurb: 'Groups whole sentences up to the size target. Never splits mid-sentence; a long sentence stays long.',
  },
  {
    id: 'recursive',
    name: 'Recursive split',
    blurb: 'Splits on paragraphs first, then sentences, then words, merging back up to the size target.',
  },
  {
    id: 'semantic',
    name: 'Semantic breakpoints',
    blurb: 'Measures TF-IDF cosine between neighbouring sentences and breaks where the topic shifts.',
  },
];

const AVG_CHARS_PER_TOKEN = 5.2;

function makeChunk(
  docId: string,
  strategy: StrategyId,
  text: string,
  start: number,
  end: number,
  index: number,
): Chunk {
  return {
    id: `${docId}:${strategy}:${index}`,
    docId,
    index,
    text,
    start,
    end,
    tokens: tokenizeWithOffsets(text).length,
    strategy,
  };
}

function trimTo(text: string, start: number, end: number): { start: number; end: number } {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return { start: s, end: e };
}

function fixedWindow(docId: string, text: string, opts: ChunkOptions): Chunk[] {
  const tokens = tokenizeWithOffsets(text);
  if (!tokens.length) return [];
  const size = Math.max(24, Math.round(opts.targetChars / AVG_CHARS_PER_TOKEN));
  const overlap = Math.max(0, Math.min(size - 1, Math.round(opts.overlapChars / AVG_CHARS_PER_TOKEN)));
  const stride = Math.max(1, size - overlap);
  const chunks: Chunk[] = [];
  let index = 0;
  for (let i = 0; i < tokens.length; i += stride) {
    const last = Math.min(tokens.length - 1, i + size - 1);
    const span = trimTo(text, tokens[i].start, tokens[last].end);
    if (span.end > span.start) {
      chunks.push(makeChunk(docId, 'fixed', text.slice(span.start, span.end), span.start, span.end, index++));
    }
    if (last === tokens.length - 1) break;
  }
  return chunks;
}

function sentenceGroups(docId: string, text: string, opts: ChunkOptions): Chunk[] {
  const sents = sentences(text);
  if (!sents.length) return [];
  const chunks: Chunk[] = [];
  let buffer: typeof sents = [];
  let index = 0;

  const push = (items: typeof sents) => {
    const start = items[0].start;
    const end = items[items.length - 1].end;
    chunks.push(makeChunk(docId, 'sentence', text.slice(start, end), start, end, index++));
  };

  const flush = (final: boolean) => {
    if (!buffer.length) return;
    push(buffer);
    if (final) {
      buffer = [];
      return;
    }
    const avg = (buffer[buffer.length - 1].end - buffer[0].start) / buffer.length;
    const carry = Math.min(buffer.length - 1, Math.max(0, Math.round(opts.overlapChars / Math.max(1, avg))));
    buffer = carry > 0 ? buffer.slice(-carry) : [];
  };

  for (const sentence of sents) {
    buffer.push(sentence);
    const length = buffer[buffer.length - 1].end - buffer[0].start;
    if (length >= opts.targetChars) flush(false);
  }
  flush(true);
  return chunks;
}

const SEPARATORS = ['\n\n', '\n', '. ', '; ', ', ', ' '];

function splitWithOffsets(text: string, separator: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  while (cursor <= text.length) {
    const at = text.indexOf(separator, cursor);
    if (at === -1) {
      if (cursor < text.length) spans.push({ start: cursor, end: text.length });
      break;
    }
    spans.push({ start: cursor, end: at + separator.length });
    cursor = at + separator.length;
  }
  return spans;
}

interface RecursiveCtx {
  docId: string;
  fullText: string;
  opts: ChunkOptions;
  counter: { value: number };
  chunks: Chunk[];
}

function recursiveSplit(
  ctx: RecursiveCtx,
  slice: string,
  baseOffset: number,
  depth: number,
): void {
  const spans = depth < SEPARATORS.length ? splitWithOffsets(slice, SEPARATORS[depth]) : [{ start: 0, end: slice.length }];
  let group: Array<{ start: number; end: number }> = [];

  const flush = () => {
    if (!group.length) return;
    const start = baseOffset + group[0].start;
    const end = baseOffset + group[group.length - 1].end;
    const span = trimTo(ctx.fullText, start, end);
    if (span.end > span.start) {
      ctx.chunks.push(
        makeChunk(
          ctx.docId,
          'recursive',
          ctx.fullText.slice(span.start, span.end),
          span.start,
          span.end,
          ctx.counter.value++,
        ),
      );
    }
    group = [];
  };

  for (const span of spans) {
    const length = span.end - span.start;
    if (length > ctx.opts.targetChars && depth < SEPARATORS.length - 1) {
      flush();
      recursiveSplit(ctx, slice.slice(span.start, span.end), baseOffset + span.start, depth + 1);
      continue;
    }
    group.push(span);
    const grouped = group[group.length - 1].end - group[0].start;
    if (grouped >= ctx.opts.targetChars) flush();
  }
  flush();
}

function recursiveChunks(docId: string, text: string, opts: ChunkOptions): Chunk[] {
  const ctx: RecursiveCtx = { docId, fullText: text, opts, counter: { value: 0 }, chunks: [] };
  recursiveSplit(ctx, text, 0, 0);
  return ctx.chunks;
}

/** TF-IDF cosine between consecutive sentences; break where the topic moves. */
function semanticBreakpoints(docId: string, text: string, opts: ChunkOptions): Chunk[] {
  const sents = sentences(text);
  if (sents.length < 3) return sentenceGroups(docId, text, opts);

  const tokenised = sents.map((s) => contentTokens(s.text));
  const df = new Map<string, number>();
  for (const tokens of tokenised) {
    for (const term of new Set(tokens)) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const idf = (term: string) => Math.log((sents.length + 1) / ((df.get(term) ?? 0) + 0.5));

  const vectors = tokenised.map((tokens) => {
    const tf = new Map<string, number>();
    for (const term of tokens) tf.set(term, (tf.get(term) ?? 0) + 1);
    const vec = new Map<string, number>();
    let norm = 0;
    for (const [term, count] of tf) {
      const weight = (1 + Math.log(count)) * idf(term);
      vec.set(term, weight);
      norm += weight * weight;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [term, weight] of vec) vec.set(term, weight / norm);
    return vec;
  });

  const sims: number[] = [];
  for (let i = 1; i < vectors.length; i++) {
    let dot = 0;
    const a = vectors[i - 1];
    const b = vectors[i];
    const small = a.size < b.size ? a : b;
    const large = a.size < b.size ? b : a;
    for (const [term, weight] of small) {
      const other = large.get(term);
      if (other) dot += weight * other;
    }
    sims.push(dot);
  }
  const sorted = [...sims].sort((x, y) => x - y);
  const threshold = sorted[Math.floor(sorted.length * 0.28)] ?? 0.1;

  const chunks: Chunk[] = [];
  let index = 0;
  let current: typeof sents = [];

  const flush = () => {
    if (!current.length) return;
    const start = current[0].start;
    const end = current[current.length - 1].end;
    chunks.push(makeChunk(docId, 'semantic', text.slice(start, end), start, end, index++));
    current = [];
  };

  for (let i = 0; i < sents.length; i++) {
    current.push(sents[i]);
    const size = current[current.length - 1].end - current[0].start;
    const boundary = i < sims.length && sims[i] < threshold && size >= opts.targetChars * 0.45;
    if (size >= opts.targetChars || boundary) flush();
  }
  flush();
  return chunks;
}

export function chunkDocument(
  docId: string,
  text: string,
  opts: ChunkOptions,
  pageOffsets?: Array<{ page: number; start: number }>,
): Chunk[] {
  let chunks: Chunk[];
  switch (opts.strategy) {
    case 'fixed':
      chunks = fixedWindow(docId, text, opts);
      break;
    case 'sentence':
      chunks = sentenceGroups(docId, text, opts);
      break;
    case 'recursive':
      chunks = recursiveChunks(docId, text, opts);
      break;
    case 'semantic':
      chunks = semanticBreakpoints(docId, text, opts);
      break;
  }
  if (pageOffsets?.length) {
    for (const chunk of chunks) {
      let page = pageOffsets[0].page;
      for (const offset of pageOffsets) if (chunk.start >= offset.start) page = offset.page;
      chunk.page = page;
    }
  }
  return chunks;
}

/** Average chunk length, used by the research table. */
export function chunkStats(chunks: Chunk[]): { count: number; meanChars: number; meanTokens: number } {
  if (!chunks.length) return { count: 0, meanChars: 0, meanTokens: 0 };
  const chars = chunks.reduce((sum, c) => sum + c.text.length, 0);
  const tokens = chunks.reduce((sum, c) => sum + c.tokens, 0);
  return {
    count: chunks.length,
    meanChars: Math.round(chars / chunks.length),
    meanTokens: Math.round(tokens / chunks.length),
  };
}
