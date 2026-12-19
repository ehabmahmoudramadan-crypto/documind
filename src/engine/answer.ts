/**
 * Answer synthesis.
 *
 * There is no language model in this build. An "answer" is assembled from
 * sentences that already exist in the retrieved passages: they are ranked by
 * how much of the query's information they carry, deduplicated, and every
 * sentence keeps a citation back to the chunk it came from. The UI labels this
 * as extractive so nobody mistakes it for generation.
 */

import { Chunk } from './chunk';
import { Hit, ModelId, SearchIndex } from './embed';
import { contentTokens, paragraphs, sentences } from './text';

export interface DocMeta {
  id: string;
  title: string;
  pages?: number;
}

export interface Citation {
  n: number;
  chunkId: string;
  docId: string;
  docTitle: string;
  page?: number;
  quote: string;
  start: number;
  end: number;
}

export interface AnswerSentence {
  text: string;
  citation: number;
  score: number;
}

export interface Answer {
  kind: 'extractive';
  text: string;
  sentences: AnswerSentence[];
  citations: Citation[];
  confidence: number;
  coverage: number;
  retrieved: Hit[];
  ms: number;
  note?: string;
}

export interface AnswerOptions {
  topK?: number;
  maxSentences?: number;
  /** Previous turns, used for pronoun-ish follow-ups. */
  history?: string[];
  docFilter?: Set<string>;
}

const FOLLOW_UP_WEIGHT = 0.32;

/** Blend the current question with earlier turns so "and the second one?" still finds something. */
export function expandQuery(query: string, history: string[] = []): string {
  if (!history.length) return query;
  const recent = history.slice(-2).join(' ');
  const carry = contentTokens(recent).slice(0, 12).join(' ');
  if (!carry) return query;
  return `${query} ${Array(Math.max(1, Math.round(FOLLOW_UP_WEIGHT * 3)))
    .fill(carry)
    .join(' ')}`;
}

/**
 * A heading is not an answer. Chunk text often opens with one, and a heading
 * shares vocabulary with the question, so it scores well without saying
 * anything. These are dropped before ranking.
 */
function looksLikeHeading(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (/^(\d+(\.\d+)*)\s+\S/.test(trimmed) && !/[.!?]$/.test(trimmed)) return true;
  if (/^[A-Z0-9\s&:,'-]{4,}$/.test(trimmed) && !/[.!?]$/.test(trimmed)) return true;
  const words = trimmed.split(/\s+/);
  if (words.length <= 7 && !/[.!?]$/.test(trimmed)) return true;
  return false;
}

interface Candidate {
  text: string;
  start: number;
  end: number;
  chunk: Chunk;
  chunkScore: number;
  position: number;
  score: number;
}

export function answerQuestion(
  query: string,
  index: SearchIndex,
  docs: DocMeta[],
  mode: ModelId | 'hybrid',
  options: AnswerOptions = {},
): Answer {
  const started = performance.now();
  const topK = options.topK ?? 6;
  const maxSentences = options.maxSentences ?? 4;
  const history = options.history ?? [];

  const effectiveQuery = expandQuery(query, history);
  let hits = index.search(effectiveQuery, topK * 2, mode);
  if (options.docFilter && options.docFilter.size) {
    hits = hits.filter((hit) => options.docFilter!.has(hit.chunk.docId));
  }
  const retrieved = hits.slice(0, topK);

  if (!retrieved.length) {
    return {
      kind: 'extractive',
      text: '',
      sentences: [],
      citations: [],
      confidence: 0,
      coverage: 0,
      retrieved: [],
      ms: Math.round(performance.now() - started),
      note: 'Nothing in the library matched this question.',
    };
  }

  const queryTerms = contentTokens(query);
  const termSet = new Set(queryTerms);
  const maxChunkScore = Math.max(...retrieved.map((hit) => hit.score), 1e-9);

  const candidates: Candidate[] = [];
  for (const hit of retrieved) {
    // Segment one paragraph at a time: a heading is its own paragraph, so it
    // stays a separate candidate instead of being glued to the sentence below.
    const chunkSentences: Array<{ text: string; start: number }> = [];
    for (const paragraph of paragraphs(hit.chunk.text)) {
      if (looksLikeHeading(paragraph.text)) continue;
      for (const sentence of sentences(paragraph.text)) {
        chunkSentences.push({ text: sentence.text, start: paragraph.start + sentence.start });
      }
    }
    chunkSentences.forEach((sentence, position) => {
      const terms = contentTokens(sentence.text);
      if (terms.length < 4) return;
      if (looksLikeHeading(sentence.text)) return;
      let matched = 0;
      for (const term of new Set(terms)) if (termSet.has(term)) matched++;
      const coverage = termSet.size ? matched / termSet.size : 0;
      const relative = hit.score / maxChunkScore;
      const lengthPenalty = Math.min(1, 26 / Math.max(6, terms.length));
      const positionBonus = position === 0 ? 0.06 : 0;
      const score = 0.62 * coverage + 0.26 * relative + 0.12 * lengthPenalty + positionBonus;
      candidates.push({
        text: sentence.text,
        start: hit.chunk.start + sentence.start,
        end: hit.chunk.start + sentence.start + sentence.text.length,
        chunk: hit.chunk,
        chunkScore: hit.score,
        position,
        score,
      });
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  const selected: Candidate[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (selected.length >= maxSentences) break;
    const fingerprint = contentTokens(candidate.text).slice(0, 12).join(' ');
    if (seen.has(fingerprint)) continue;
    const overlaps = selected.some((chosen) => {
      const a = contentTokens(chosen.text);
      const b = contentTokens(candidate.text);
      const setA = new Set(a);
      const shared = b.filter((term) => setA.has(term)).length;
      return shared / Math.max(1, Math.min(a.length, b.length)) > 0.55;
    });
    if (overlaps) continue;
    seen.add(fingerprint);
    selected.push(candidate);
  }

  const coveredTerms = new Set<string>();
  for (const candidate of selected) for (const term of contentTokens(candidate.text)) coveredTerms.add(term);
  const coverage = termSet.size
    ? [...termSet].filter((term) => coveredTerms.has(term)).length / termSet.size
    : 0;

  const docById = new Map(docs.map((doc) => [doc.id, doc]));
  const citations: Citation[] = [];
  const citationFor = (candidate: Candidate): number => {
    const existing = citations.findIndex((citation) => citation.chunkId === candidate.chunk.id);
    if (existing >= 0) return existing + 1;
    const doc = docById.get(candidate.chunk.docId);
    citations.push({
      n: citations.length + 1,
      chunkId: candidate.chunk.id,
      docId: candidate.chunk.docId,
      docTitle: doc?.title ?? 'Untitled',
      page: candidate.chunk.page,
      quote: candidate.chunk.text,
      start: candidate.chunk.start,
      end: candidate.chunk.end,
    });
    return citations.length;
  };

  const sentencesOut: AnswerSentence[] = selected.map((candidate) => ({
    text: candidate.text.trim(),
    citation: citationFor(candidate),
    score: candidate.score,
  }));

  const top = selected[0]?.score ?? 0;
  const confidence = Math.max(0, Math.min(1, 0.55 * coverage + 0.45 * Math.min(1, top / 0.72)));

  const text = sentencesOut
    .map((sentence) => `${sentence.text.replace(/\s+/g, ' ').trim()} [${sentence.citation}]`)
    .join(' ');

  const note =
    coverage < 0.3
      ? 'Low coverage: these passages only partly answer the question. Try different wording or add a document that covers it.'
      : undefined;

  return {
    kind: 'extractive',
    text,
    sentences: sentencesOut,
    citations,
    confidence,
    coverage,
    retrieved,
    ms: Math.round(performance.now() - started),
    note,
  };
}
