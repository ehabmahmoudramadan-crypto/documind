/**
 * Retrieval evaluation.
 *
 * Relevance is defined by character span: each benchmark question names the
 * sentence that answers it, so a retrieved chunk counts as relevant when its
 * span overlaps the gold sentence's span. That definition works unchanged for
 * every chunking strategy, which is what makes the comparison fair.
 *
 * The RAGAS-style figures are deterministic proxies, not LLM judgements:
 *   context precision  share of the retrieved passages that overlap the answer
 *   context recall     was a passage containing the answer retrieved at all
 *   faithfulness       share of answer sentences whose content is present in
 *                      their cited passage (1.0 by construction for extractive
 *                      answers, which is exactly why it is reported and
 *                      explained rather than advertised)
 *   answer relevance   cosine between the question and the answer, in the
 *                      active model's vector space
 */

import { Chunk, ChunkOptions, chunkDocument, chunkStats, StrategyId } from './chunk';
import { ModelId, SearchIndex } from './embed';
import { answerQuestion } from './answer';
import { contentTokens } from './text';
import { BenchmarkQuery } from '../data/benchmark';

export interface EvalDoc {
  id: string;
  title: string;
  text: string;
  pageOffsets?: Array<{ page: number; start: number }>;
}

export interface EvalConfig {
  strategy: StrategyId;
  model: ModelId | 'hybrid';
  size: number;
  overlap: number;
}

export interface QueryOutcome {
  id: string;
  question: string;
  rank: number | null;
  retrieved: number;
  contextPrecision: number;
  contextRecall: number;
  faithfulness: number;
  answerRelevance: number;
}

export interface ConfigOutcome {
  config: EvalConfig;
  chunks: number;
  meanChars: number;
  meanTokens: number;
  buildMs: number;
  recall5: number;
  hit1: number;
  precision5: number;
  mrr: number;
  ndcg10: number;
  contextPrecision: number;
  contextRecall: number;
  faithfulness: number;
  answerRelevance: number;
  missed: string[];
  unmatchedGold: string[];
  perQuery: QueryOutcome[];
}

function normalise(text: string): { norm: string; map: number[] } {
  let norm = '';
  const map: number[] = [];
  let previousSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (!previousSpace) {
        norm += ' ';
        map.push(i);
      }
      previousSpace = true;
      continue;
    }
    previousSpace = false;
    norm += ch.toLowerCase();
    map.push(i);
  }
  return { norm, map };
}

export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const { norm, map } = normalise(text);
  const target = quote.toLowerCase().replace(/\s+/g, ' ').trim();
  const at = norm.indexOf(target);
  if (at === -1) return null;
  const start = map[at];
  const end = map[at + target.length - 1] + 1;
  return { start, end };
}

function ndcg(ranks: number[], relevantCount: number, k: number): number {
  let dcg = 0;
  ranks.filter((rank) => rank <= k).forEach((rank) => {
    dcg += 1 / Math.log2(rank + 1);
  });
  let idcg = 0;
  for (let i = 1; i <= Math.min(k, relevantCount); i++) idcg += 1 / Math.log2(i + 1);
  return idcg === 0 ? 0 : dcg / idcg;
}

function mean(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

export interface RunOptions {
  topK?: number;
  onProgress?: (done: number, total: number) => void;
}

export function evaluateConfig(
  docs: EvalDoc[],
  queries: BenchmarkQuery[],
  config: EvalConfig,
  options: RunOptions = {},
): ConfigOutcome {
  const topK = options.topK ?? 5;
  const chunkOptions: ChunkOptions = {
    strategy: config.strategy,
    targetChars: config.size,
    overlapChars: config.overlap,
  };

  const chunks: Chunk[] = [];
  for (const doc of docs) {
    chunks.push(...chunkDocument(doc.id, doc.text, chunkOptions, doc.pageOffsets));
  }
  const stats = chunkStats(chunks);
  const index = new SearchIndex(chunks, config.model === 'hybrid' ? 'tfidf' : config.model);
  const docMeta = docs.map((doc) => ({ id: doc.id, title: doc.title }));

  const perQuery: QueryOutcome[] = [];
  const missed: string[] = [];
  const unmatchedGold: string[] = [];
  const recallFlags: number[] = [];
  const hit1Flags: number[] = [];
  const precisions: number[] = [];
  const reciprocal: number[] = [];
  const ndcgs: number[] = [];
  const contextPrecisions: number[] = [];
  const contextRecalls: number[] = [];
  const faithfulness: number[] = [];
  const relevance: number[] = [];

  queries.forEach((query, i) => {
    options.onProgress?.(i, queries.length);
    const doc = docs.find((candidate) => candidate.id === query.docId);
    const gold = doc ? findQuote(doc.text, query.goldQuote) : null;
    if (!doc || !gold) {
      unmatchedGold.push(query.id);
      return;
    }

    const hits = index.search(query.question, 10, config.model);
    const overlapping = hits
      .map((hit, position) => ({
        rank: position + 1,
        relevant:
          hit.chunk.docId === query.docId && hit.chunk.start < gold.end && hit.chunk.end > gold.start,
      }))
      .filter((entry) => entry.relevant)
      .map((entry) => entry.rank);

    const first = overlapping.length ? overlapping[0] : null;
    const atK = overlapping.filter((rank) => rank <= topK);
    recallFlags.push(first !== null && first <= topK ? 1 : 0);
    hit1Flags.push(first === 1 ? 1 : 0);
    precisions.push(atK.length / topK);
    reciprocal.push(first ? 1 / first : 0);
    ndcgs.push(ndcg(overlapping, overlapping.length, 10));
    if (!first) missed.push(query.id);

    const answer = answerQuestion(query.question, index, docMeta, config.model, { topK: 6 });
    const relevantRetrieved = answer.retrieved.filter(
      (hit) => hit.chunk.docId === query.docId && hit.chunk.start < gold.end && hit.chunk.end > gold.start,
    ).length;
    const contextPrecision = answer.retrieved.length ? relevantRetrieved / answer.retrieved.length : 0;
    const contextRecall = relevantRetrieved > 0 ? 1 : 0;

    let grounded = 0;
    for (const sentence of answer.sentences) {
      const citation = answer.citations.find((entry) => entry.n === sentence.citation);
      if (!citation) continue;
      const quoteTerms = new Set(contentTokens(citation.quote));
      const sentenceTerms = contentTokens(sentence.text);
      const inside = sentenceTerms.filter((term) => quoteTerms.has(term)).length;
      if (sentenceTerms.length && inside / sentenceTerms.length >= 0.8) grounded++;
    }
    const answerFaithfulness = answer.sentences.length ? grounded / answer.sentences.length : 0;

    // Answer relevance is always measured in TF-IDF cosine space, so it stays
    // comparable across retrieval models (BM25 scores are length-normalised and
    // fused ranks are not similarities at all).
    const relevanceHits = index.score(answer.text || query.question, 'tfidf');
    const answerRelevance = relevanceHits.length ? Math.max(0, Math.min(1, relevanceHits[0].score)) : 0;

    contextPrecisions.push(contextPrecision);
    contextRecalls.push(contextRecall);
    faithfulness.push(answerFaithfulness);
    relevance.push(answerRelevance);

    perQuery.push({
      id: query.id,
      question: query.question,
      rank: first,
      retrieved: answer.retrieved.length,
      contextPrecision,
      contextRecall,
      faithfulness: answerFaithfulness,
      answerRelevance,
    });
  });
  options.onProgress?.(queries.length, queries.length);

  return {
    config,
    chunks: stats.count,
    meanChars: stats.meanChars,
    meanTokens: stats.meanTokens,
    buildMs: index.stats.buildMs,
    recall5: mean(recallFlags),
    hit1: mean(hit1Flags),
    precision5: mean(precisions),
    mrr: mean(reciprocal),
    ndcg10: mean(ndcgs),
    contextPrecision: mean(contextPrecisions),
    contextRecall: mean(contextRecalls),
    faithfulness: mean(faithfulness),
    answerRelevance: mean(relevance),
    missed,
    unmatchedGold,
    perQuery,
  };
}

export const STRATEGY_SET: StrategyId[] = ['fixed', 'sentence', 'recursive', 'semantic'];
export const MODEL_SET: Array<ModelId | 'hybrid'> = ['tfidf', 'lsa', 'hash', 'bm25', 'hybrid'];

export const DEFAULT_SIZE = 700;
export const DEFAULT_OVERLAP = 120;
