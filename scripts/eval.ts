/**
 * Reproducible evaluation run.
 *
 *   npm run eval
 *
 * Extracts the demo corpus with the same libraries the browser uses, then runs
 * every chunking strategy against every retrieval model over the benchmark in
 * src/data/benchmark.ts. Writes research/results.json and prints the table that
 * the Research view renders in the app.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import mammoth from 'mammoth';

import { BENCHMARK } from '../src/data/benchmark';
import { EvalDoc, EvalConfig, evaluateConfig, STRATEGY_SET, MODEL_SET } from '../src/engine/eval';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const corpus = join(root, 'public', 'corpus');

interface ManifestEntry {
  id: string;
  title: string;
  file: string;
  kind: 'pdf' | 'docx';
  pages: number | null;
  blurb: string;
}

async function extractPdf(path: string): Promise<{ text: string; pageOffsets: Array<{ page: number; start: number }> }> {
  const data = new Uint8Array(readFileSync(path));
  const doc = await pdfjs.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
    standardFontDataUrl: join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/',
  }).promise;
  let text = '';
  const pageOffsets: Array<{ page: number; start: number }> = [];
  for (let page = 1; page <= doc.numPages; page++) {
    const content = await doc.getPage(page);
    const items = await content.getTextContent();
    let pageText = '';
    let previousY: number | null = null;
    for (const item of items.items as Array<{ str?: string; transform?: number[]; hasEOL?: boolean }>) {
      if (typeof item.str !== 'string') continue;
      const y = item.transform ? Math.round(item.transform[5]) : null;
      if (pageText && previousY !== null && y !== null && Math.abs(y - previousY) > 2) pageText += '\n';
      else if (pageText && !pageText.endsWith('\n')) pageText += ' ';
      pageText += item.str;
      if (item.hasEOL) pageText += '\n';
      previousY = y;
    }
    pageOffsets.push({ page, start: text.length });
    text += pageText.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() + '\n\n';
  }
  return { text, pageOffsets };
}

async function main() {
  const manifest: ManifestEntry[] = JSON.parse(readFileSync(join(corpus, 'manifest.json'), 'utf8'));
  const docs: EvalDoc[] = [];

  for (const entry of manifest) {
    const path = join(corpus, entry.file);
    if (entry.kind === 'pdf') {
      const { text, pageOffsets } = await extractPdf(path);
      docs.push({ id: entry.id, title: entry.title, text, pageOffsets });
    } else {
      const { value } = await mammoth.extractRawText({ buffer: readFileSync(path) });
      docs.push({ id: entry.id, title: entry.title, text: value });
    }
    const doc = docs[docs.length - 1];
    console.log(`${entry.id.padEnd(26)} ${String(doc.text.length).padStart(7)} chars`);
  }

  const configs: EvalConfig[] = [];
  for (const strategy of STRATEGY_SET) {
    for (const model of MODEL_SET) {
      configs.push({ strategy, model, size: 700, overlap: 120 });
    }
  }

  const results = configs.map((config) => evaluateConfig(docs, BENCHMARK, config));

  const header = ['strategy', 'model', 'chunks', 'Hit@5', 'Hit@1', 'MRR', 'nDCG@10', 'ctxP', 'ctxR', 'ansRel'];
  console.log('\n' + header.map((h) => h.padEnd(12)).join(''));
  for (const result of results) {
    console.log(
      [
        result.config.strategy.padEnd(12),
        String(result.config.model).padEnd(12),
        String(result.chunks).padEnd(12),
        result.recall5.toFixed(3).padEnd(12),
        result.hit1.toFixed(3).padEnd(12),
        result.mrr.toFixed(3).padEnd(12),
        result.ndcg10.toFixed(3).padEnd(12),
        result.contextPrecision.toFixed(3).padEnd(12),
        result.contextRecall.toFixed(3).padEnd(12),
        result.answerRelevance.toFixed(3).padEnd(12),
      ].join(''),
    );
  }

  const unmatched = new Set(results.flatMap((result) => result.unmatchedGold));
  if (unmatched.size) console.log(`\nGold sentences not found in the corpus: ${[...unmatched].join(', ')}`);

  // Chunk-size sweep on the best performing strategy, to show the curve.
  const sweepSizes = [300, 500, 700, 1000, 1400];
  const sweep = sweepSizes.map((size) => {
    const result = evaluateConfig(docs, BENCHMARK, { strategy: 'recursive', model: 'hybrid', size, overlap: Math.round(size * 0.17) });
    return { size, chunks: result.chunks, recall5: result.recall5, hit1: result.hit1, mrr: result.mrr, precision5: result.precision5 };
  });
  console.log('\nchunk-size sweep (recursive + hybrid)');
  for (const row of sweep) {
    console.log(`  ${String(row.size).padStart(5)} chars  ${String(row.chunks).padStart(4)} chunks  R@5 ${row.recall5.toFixed(3)}  MRR ${row.mrr.toFixed(3)}`);
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    corpus: manifest.map((entry) => ({ id: entry.id, title: entry.title, pages: entry.pages, chars: docs.find((d) => d.id === entry.id)?.text.length ?? 0 })),
    queries: BENCHMARK.length,
    size: 700,
    overlap: 120,
    results: results.map((result) => ({
      strategy: result.config.strategy,
      model: result.config.model,
      chunks: result.chunks,
      meanChars: result.meanChars,
      meanTokens: result.meanTokens,
      buildMs: result.buildMs,
      recall5: result.recall5,
      hit1: result.hit1,
      precision5: result.precision5,
      mrr: result.mrr,
      ndcg10: result.ndcg10,
      contextPrecision: result.contextPrecision,
      contextRecall: result.contextRecall,
      faithfulness: result.faithfulness,
      answerRelevance: result.answerRelevance,
      missed: result.missed,
    })),
    sweep,
  };

  mkdirSync(join(root, 'research'), { recursive: true });
  writeFileSync(join(root, 'research', 'results.json'), JSON.stringify(payload, null, 2) + '\n');
  console.log('\nwrote research/results.json');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
