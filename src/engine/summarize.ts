/**
 * Extractive summarisation with TextRank, plus a heading-based outline.
 * Again: sentences are selected from the document, never invented.
 */

import { contentTokens, sentences } from './text';

export interface SummaryItem {
  text: string;
  start: number;
  end: number;
  score: number;
}

export interface OutlineEntry {
  title: string;
  start: number;
  level: number;
}

const DAMPING = 0.85;

export function summarise(text: string, maxSentences = 7): SummaryItem[] {
  const sents = sentences(text).filter((s) => contentTokens(s.text).length >= 5);
  if (sents.length <= maxSentences) {
    return sents.map((s) => ({ text: s.text, start: s.start, end: s.end, score: 1 }));
  }

  const vectors = sents.map((s) => {
    const counts = new Map<string, number>();
    for (const term of contentTokens(s.text)) counts.set(term, (counts.get(term) ?? 0) + 1);
    let norm = 0;
    for (const value of counts.values()) norm += value * value;
    norm = Math.sqrt(norm) || 1;
    return { counts, norm };
  });

  const n = sents.length;
  const weights: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = vectors[i];
      const b = vectors[j];
      const small = a.counts.size < b.counts.size ? a : b;
      const large = a.counts.size < b.counts.size ? b : a;
      let dot = 0;
      for (const [term, count] of small.counts) dot += count * (large.counts.get(term) ?? 0);
      const similarity = dot / (a.norm * b.norm);
      if (similarity > 0) {
        weights[i][j] = similarity;
        weights[j][i] = similarity;
      }
    }
  }

  const rowSums = weights.map((row) => row.reduce((sum, value) => sum + value, 0) || 1);
  let scores = new Array(n).fill(1 / n);
  for (let iter = 0; iter < 30; iter++) {
    const next = new Array(n).fill((1 - DAMPING) / n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (weights[j][i] === 0) continue;
        next[i] += DAMPING * scores[j] * (weights[j][i] / rowSums[j]);
      }
    }
    scores = next;
  }

  return sents
    .map((sentence, i) => ({ text: sentence.text, start: sentence.start, end: sentence.end, score: scores[i] }))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .sort((a, b) => a.start - b.start);
}

const HEADING_PATTERNS = [
  /^(\d+(?:\.\d+)*)\s+([A-Z][^.!?]{2,80})$/,
  /^(Chapter|Section|Part|Appendix)\s+[\dIVXLC]+[.:]?\s+(.{2,80})$/i,
  /^([A-Z][A-Za-z0-9 ,'’&/()-]{3,70})$/,
];

export function outline(text: string): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    const lineStart = offset;
    offset += line.length + 1;
    if (!trimmed || trimmed.length < 3) continue;
    for (let level = 0; level < HEADING_PATTERNS.length; level++) {
      const match = trimmed.match(HEADING_PATTERNS[level]);
      if (!match) continue;
      if (/[.;:,]$/.test(trimmed)) break;
      const title =
        level === 0 ? `${match[1]} ${match[2]}` : trimmed.replace(/^(Chapter|Section|Part|Appendix)\s+/i, '');
      entries.push({ title: title.trim(), start: lineStart, level });
      break;
    }
  }
  return entries.slice(0, 40);
}
