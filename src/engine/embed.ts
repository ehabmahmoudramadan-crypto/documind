/**
 * Embedding models, implemented here rather than called out to a service.
 *
 *   tfidf  sparse, L2-normalised TF-IDF vectors, cosine similarity
 *   lsa    truncated SVD over the TF-IDF matrix (dense, ~64 dims) - real LSA,
 *          computed with block power iteration on A^T A
 *   hash   hashed feature vectors: word unigrams, word bigrams and character
 *          3-grams projected into a fixed 384-dim space (fastText-style)
 *   bm25   lexical BM25 (k1 = 1.2, b = 0.75), the retrieval baseline
 *
 * No pretrained weights ship with this app, so there is no neural encoder
 * here. The README says so plainly, and the research view compares what is
 * actually running.
 */

import { Chunk } from './chunk';
import { contentTokens, tokenize } from './text';

export type ModelId = 'tfidf' | 'lsa' | 'hash' | 'bm25';

export const MODELS: Array<{ id: ModelId; name: string; kind: string; blurb: string }> = [
  {
    id: 'tfidf',
    name: 'TF-IDF (sparse)',
    kind: 'sparse lexical',
    blurb: 'Term weights with inverse document frequency. Exact term matching, no notion of synonymy.',
  },
  {
    id: 'lsa',
    name: 'LSA (SVD, 64d)',
    kind: 'dense latent',
    blurb: 'Truncated SVD over the term-document matrix. Captures co-occurrence, so related wording can match.',
  },
  {
    id: 'hash',
    name: 'Hashed n-grams (384d)',
    kind: 'dense feature',
    blurb: 'Word, bigram and character 3-gram features hashed into 384 dims. Tolerant of typos and morphology.',
  },
  {
    id: 'bm25',
    name: 'BM25',
    kind: 'lexical',
    blurb: 'Classic probabilistic ranking with length normalisation. Strong baseline on short queries.',
  },
];

const DENSE_DIMS: Record<Exclude<ModelId, 'tfidf' | 'bm25'>, number> = { lsa: 64, hash: 384 };

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fnv1a(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function l2normalise(vec: Float64Array): void {
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) for (let i = 0; i < vec.length; i++) vec[i] /= norm;
}

interface SparseVector {
  idx: Int32Array;
  val: Float64Array;
}

function sparseCosine(a: SparseVector, b: SparseVector): number {
  let i = 0;
  let j = 0;
  let dot = 0;
  while (i < a.idx.length && j < b.idx.length) {
    if (a.idx[i] === b.idx[j]) {
      dot += a.val[i] * b.val[j];
      i++;
      j++;
    } else if (a.idx[i] < b.idx[j]) i++;
    else j++;
  }
  return dot;
}

export interface Hit {
  chunk: Chunk;
  score: number;
  dense?: number;
  lexical?: number;
}

export interface IndexStats {
  model: ModelId;
  dims: number;
  vocabulary: number;
  chunks: number;
  buildMs: number;
}

/**
 * Exact (brute-force) similarity search over every chunk in the library.
 * A FAISS-style ANN structure would be the next step at a million chunks;
 * at a few hundred it would only add approximation error.
 */
export class SearchIndex {
  readonly chunks: Chunk[];
  readonly model: ModelId | 'hybrid';
  /** The dense model used when the caller asked for hybrid fusion. */
  readonly denseModel: ModelId;
  readonly stats: IndexStats;

  private idf = new Map<string, number>();
  private termIndex = new Map<string, number>();
  private tfidfDocs: SparseVector[] = [];
  private denseDocs: Float64Array[] = [];
  private denseDims = 0;
  private lsaBasis: Float64Array[] = [];
  private lsaWeights: number[] = [];
  private bm25: { postings: Map<string, Array<[number, number]>>; lengths: number[]; avgLength: number } = {
    postings: new Map(),
    lengths: [],
    avgLength: 1,
  };

  constructor(chunks: Chunk[], model: ModelId | 'hybrid') {
    const started = performance.now();
    this.chunks = chunks;
    this.model = model;
    // Hybrid fuses a dense latent model with BM25: one side captures meaning,
    // the other exact strings, and rank fusion avoids comparing their scores.
    this.denseModel = model === 'hybrid' ? 'lsa' : model;
    this.buildTfidf();
    if (this.denseModel === 'lsa') this.buildLsa();
    if (this.denseModel === 'hash') this.buildHashed();
    this.buildBm25();
    this.stats = {
      model: this.denseModel,
      dims: this.denseModel === 'tfidf' || this.denseModel === 'bm25' ? this.termIndex.size : this.denseDims,
      vocabulary: this.termIndex.size,
      chunks: chunks.length,
      buildMs: Math.round(performance.now() - started),
    };
  }

  /* ---------------- TF-IDF ---------------- */

  private buildTfidf() {
    const docs = this.chunks.map((chunk) => contentTokens(chunk.text));
    const df = new Map<string, number>();
    for (const tokens of docs) {
      for (const term of new Set(tokens)) df.set(term, (df.get(term) ?? 0) + 1);
    }
    const n = docs.length;
    let nextId = 0;
    for (const term of [...df.keys()].sort()) {
      this.termIndex.set(term, nextId++);
      this.idf.set(term, Math.log((n + 1) / ((df.get(term) ?? 0) + 0.5)) + 1);
    }
    this.tfidfDocs = docs.map((tokens) => this.sparseFromTokens(tokens));
  }

  private sparseFromTokens(tokens: string[]): SparseVector {
    const counts = new Map<number, number>();
    for (const token of tokens) {
      const id = this.termIndex.get(token);
      if (id === undefined) continue;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const idx = new Int32Array(counts.size);
    const val = new Float64Array(counts.size);
    let at = 0;
    for (const [id, count] of [...counts.entries()].sort((a, b) => a[0] - b[0])) {
      idx[at] = id;
      val[at] = (1 + Math.log(count)) * (this.idf.get(this.termById(id)) ?? 1);
      at++;
    }
    const norm = Math.sqrt(val.reduce((sum, v) => sum + v * v, 0)) || 1;
    for (let i = 0; i < val.length; i++) val[i] /= norm;
    return { idx, val };
  }

  private terms: string[] = [];
  private termById(id: number): string {
    if (!this.terms.length) this.terms = [...this.termIndex.keys()];
    return this.terms[id];
  }

  /* ---------------- LSA ---------------- */

  private buildLsa() {
    const n = this.chunks.length;
    const k = Math.max(2, Math.min(DENSE_DIMS.lsa, n - 1, this.termIndex.size - 1));
    this.denseDims = k;
    if (n === 0) return;

    // A^T A is implicit: we only ever multiply by the sparse TF-IDF matrix.
    const rand = mulberry32(20261219);
    let basis: Float64Array[] = Array.from({ length: k }, () => {
      const v = new Float64Array(n);
      for (let i = 0; i < n; i++) v[i] = rand() * 2 - 1;
      l2normalise(v);
      return v;
    });

    const multiplyAtA = (v: Float64Array): Float64Array => {
      // out = A^T (A v)
      const termSpace = new Map<number, number>();
      for (let d = 0; d < n; d++) {
        const weight = v[d];
        if (weight === 0) continue;
        const doc = this.tfidfDocs[d];
        for (let t = 0; t < doc.idx.length; t++) {
          termSpace.set(doc.idx[t], (termSpace.get(doc.idx[t]) ?? 0) + doc.val[t] * weight);
        }
      }
      const out = new Float64Array(n);
      for (let d = 0; d < n; d++) {
        const doc = this.tfidfDocs[d];
        let sum = 0;
        for (let t = 0; t < doc.idx.length; t++) {
          const value = termSpace.get(doc.idx[t]);
          if (value) sum += doc.val[t] * value;
        }
        out[d] = sum;
      }
      return out;
    };

    const iterations = 18;
    for (let iter = 0; iter < iterations; iter++) {
      basis = basis.map(multiplyAtA);
      // modified Gram-Schmidt, twice for numerical stability
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < k; i++) {
          for (let j = 0; j < i; j++) {
            let dot = 0;
            for (let d = 0; d < n; d++) dot += basis[i][d] * basis[j][d];
            for (let d = 0; d < n; d++) basis[i][d] -= dot * basis[j][d];
          }
          l2normalise(basis[i]);
        }
      }
    }

    this.lsaBasis = basis;
    this.lsaWeights = basis.map((v) => {
      const av = multiplyAtA(v);
      let lambda = 0;
      for (let d = 0; d < n; d++) lambda += v[d] * av[d];
      return Math.sqrt(Math.max(lambda, 1e-9));
    });

    this.denseDocs = this.chunks.map((_, d) => {
      const vec = new Float64Array(k);
      for (let j = 0; j < k; j++) vec[j] = basis[j][d] * this.lsaWeights[j];
      l2normalise(vec);
      return vec;
    });
  }

  /* ---------------- Hashed features ---------------- */

  private buildHashed() {
    const dims = DENSE_DIMS.hash;
    this.denseDims = dims;
    this.denseDocs = this.chunks.map((chunk) => this.hashVector(chunk.text));
  }

  private hashVector(text: string): Float64Array {
    const dims = DENSE_DIMS.hash;
    const vec = new Float64Array(dims);
    const add = (feature: string, weight: number) => {
      const h = fnv1a(feature);
      const sign = (h >>> 31) & 1 ? -1 : 1;
      vec[h % dims] += sign * weight;
    };
    const words = tokenize(text).filter((w) => w.length > 1);
    for (const word of words) {
      add(`w:${word}`, 1);
      if (word.length > 3) {
        for (let i = 0; i <= word.length - 3; i++) add(`c:${word.slice(i, i + 3)}`, 0.35);
      }
    }
    for (let i = 1; i < words.length; i++) add(`b:${words[i - 1]}_${words[i]}`, 0.5);
    l2normalise(vec);
    return vec;
  }

  /* ---------------- BM25 ---------------- */

  private buildBm25() {
    const postings = new Map<string, Array<[number, number]>>();
    const lengths: number[] = [];
    let total = 0;
    this.chunks.forEach((chunk, docId) => {
      const tokens = contentTokens(chunk.text);
      lengths.push(tokens.length);
      total += tokens.length;
      const counts = new Map<string, number>();
      for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
      for (const [term, count] of counts) {
        const list = postings.get(term);
        if (list) list.push([docId, count]);
        else postings.set(term, [[docId, count]]);
      }
    });
    this.bm25 = { postings, lengths, avgLength: lengths.length ? total / lengths.length : 1 };
  }

  private bm25Scores(query: string): Map<number, number> {
    const k1 = 1.2;
    const b = 0.75;
    const scores = new Map<number, number>();
    const terms = contentTokens(query);
    const n = this.chunks.length;
    for (const term of terms) {
      const list = this.bm25.postings.get(term);
      if (!list) continue;
      const idf = Math.log(1 + (n - list.length + 0.5) / (list.length + 0.5));
      for (const [docId, tf] of list) {
        const lengthNorm = 1 - b + (b * this.bm25.lengths[docId]) / this.bm25.avgLength;
        const score = idf * ((tf * (k1 + 1)) / (tf + k1 * lengthNorm));
        scores.set(docId, (scores.get(docId) ?? 0) + score);
      }
    }
    return scores;
  }

  /* ---------------- Query ---------------- */

  private querySparse(query: string): SparseVector {
    return this.sparseFromTokens(contentTokens(query));
  }

  private queryDense(query: string): Float64Array {
    if (this.denseModel === 'hash') return this.hashVector(query);
    // LSA projection: q^T A v_j / sqrt(lambda_j)
    const sparse = this.querySparse(query);
    const termSpace = new Map<number, number>();
    for (let i = 0; i < sparse.idx.length; i++) termSpace.set(sparse.idx[i], sparse.val[i]);

    const n = this.chunks.length;
    const docSpace = new Float64Array(n);
    for (let d = 0; d < n; d++) {
      const doc = this.tfidfDocs[d];
      let sum = 0;
      for (let t = 0; t < doc.idx.length; t++) {
        const qv = termSpace.get(doc.idx[t]);
        if (qv) sum += qv * doc.val[t];
      }
      docSpace[d] = sum;
    }
    const vec = new Float64Array(this.denseDims);
    for (let j = 0; j < this.lsaBasis.length; j++) {
      let dot = 0;
      const basis = this.lsaBasis[j];
      for (let d = 0; d < n; d++) dot += basis[d] * docSpace[d];
      vec[j] = dot / this.lsaWeights[j];
    }
    l2normalise(vec);
    return vec;
  }

  /** Similarity of one chunk to a prepared query vector. */
  private denseScore(query: Float64Array, docId: number): number {
    const doc = this.denseDocs[docId];
    if (!doc) return 0;
    let dot = 0;
    for (let i = 0; i < doc.length; i++) dot += doc[i] * query[i];
    return dot;
  }

  /**
   * Score every chunk for a query.
   * mode: which model ranks, 'hybrid' fuses dense + BM25 with reciprocal rank fusion.
   */
  score(query: string, mode: ModelId | 'hybrid'): Hit[] {
    const hits: Hit[] = [];
    if (mode === 'hybrid') {
      const dense = this.score(query, this.denseModel === 'bm25' ? 'tfidf' : this.denseModel);
      const lexical = this.score(query, 'bm25');
      const k = 60;
      const fused = new Map<number, number>();
      dense.forEach((hit, rank) => {
        const id = this.chunks.indexOf(hit.chunk);
        fused.set(id, (fused.get(id) ?? 0) + 1 / (k + rank + 1));
      });
      lexical.forEach((hit, rank) => {
        const id = this.chunks.indexOf(hit.chunk);
        fused.set(id, (fused.get(id) ?? 0) + 1 / (k + rank + 1));
      });
      const denseById = new Map(dense.map((hit) => [hit.chunk.id, hit.score]));
      const lexicalById = new Map(lexical.map((hit) => [hit.chunk.id, hit.score]));
      const ordered = [...fused.entries()].sort((a, b) => b[1] - a[1]);
      for (const [id, score] of ordered) {
        const chunk = this.chunks[id];
        hits.push({
          chunk,
          score,
          dense: denseById.get(chunk.id) ?? 0,
          lexical: lexicalById.get(chunk.id) ?? 0,
        });
      }
      return hits;
    }

    if (mode === 'bm25') {
      const scores = this.bm25Scores(query);
      const max = Math.max(1e-9, ...scores.values());
      return [...scores.entries()]
        .map(([id, score]) => ({ chunk: this.chunks[id], score: score / max, lexical: score }))
        .sort((a, b) => b.score - a.score);
    }

    if (mode === 'tfidf') {
      const q = this.querySparse(query);
      return this.tfidfDocs
        .map((doc, id) => ({ chunk: this.chunks[id], score: sparseCosine(q, doc), dense: sparseCosine(q, doc) }))
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score);
    }

    const q = this.queryDense(query);
    return this.denseDocs
      .map((_, id) => ({ chunk: this.chunks[id], score: this.denseScore(q, id) }))
      .map((hit) => ({ ...hit, dense: hit.score }))
      .sort((a, b) => b.score - a.score);
  }

  /**
   * Maximal marginal relevance: trade a little relevance for coverage so the
   * answer is not built from five copies of the same paragraph.
   */
  search(query: string, topK: number, mode: ModelId | 'hybrid', lambda = 0.72): Hit[] {
    const all = this.score(query, mode);
    if (!all.length) return [];
    const pool = all.slice(0, Math.max(topK * 6, 30));
    const picked: Hit[] = [];
    const vectorOf = (chunk: Chunk) => {
      const id = this.chunks.indexOf(chunk);
      return this.denseModel === 'hash' || this.denseModel === 'lsa'
        ? this.denseDocs[id]
        : this.tfidfDocs[id];
    };
    const similarity = (a: Chunk, b: Chunk): number => {
      const va = vectorOf(a);
      const vb = vectorOf(b);
      if (!va || !vb) return 0;
      if ('idx' in (va as object) && 'idx' in (vb as object)) {
        return sparseCosine(va as SparseVector, vb as SparseVector);
      }
      const da = va as Float64Array;
      const db = vb as Float64Array;
      let dot = 0;
      for (let i = 0; i < da.length; i++) dot += da[i] * db[i];
      return dot;
    };

    const remaining = [...pool];
    while (picked.length < topK && remaining.length) {
      let bestAt = 0;
      let bestScore = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const candidate = remaining[i];
        let maxSim = 0;
        for (const chosen of picked) maxSim = Math.max(maxSim, similarity(candidate.chunk, chosen.chunk));
        const mmr = lambda * candidate.score - (1 - lambda) * maxSim;
        if (mmr > bestScore) {
          bestScore = mmr;
          bestAt = i;
        }
      }
      picked.push(remaining.splice(bestAt, 1)[0]);
    }
    return picked;
  }
}
