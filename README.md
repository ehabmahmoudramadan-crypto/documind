# DocuMind

Document intelligence in the browser: upload PDFs and DOCX files, search them semantically, summarise them, and ask
questions that are answered with quoted sentences and a citation back to the page.

**Live demo:** https://ehabmahmoudramadan-crypto.github.io/documind/

Everything runs client side. There is no server, no database, no API key and no language model. Documents are parsed,
chunked, indexed and searched in the tab you opened them in, and the library persists in IndexedDB so a reload does not
lose it.

---

## What it does

- **Upload PDF and DOCX.** pdf.js extracts text page by page; mammoth reads DOCX paragraphs. Scanned PDFs are detected
  and reported instead of being indexed as empty documents.
- **Semantic search** over every chunk in the library, with four retrieval models to choose between.
- **Context-aware answers** assembled from the retrieved passages, with per-sentence citations. Click a citation number
  and the reader jumps to the exact character range in the document.
- **Document summarisation** with TextRank, plus a heading-based outline.
- **Multi-document conversations**: the index covers the whole library, so a question can be answered from several
  documents at once, and follow-up turns carry the previous question into the next query.
- **A research tab** that runs the chunking and retrieval comparison live, in front of you.

## What is real, and what is not

This matters more than the feature list, so it is in the README rather than buried in a footnote.

| Claim | Reality |
| --- | --- |
| Semantic search | Real. Four models implemented in this repository: sparse TF-IDF, LSA (truncated SVD via block power iteration), hashed word/bigram/character-3-gram features, and BM25. |
| Vector index | Real, but exact: every chunk is compared to the query. No HNSW or IVF. At a few hundred chunks an approximate index would only add error. |
| Answers | Extractive, not generative. Sentences are selected from your documents and deduplicated; nothing is paraphrased and nothing is invented. The UI says "extractive" on every turn. |
| Language model | None. No weights, no API calls, no key. |
| Embedding model | No pretrained encoder. The models above are implemented in `src/engine/embed.ts`. |
| Summaries | Extractive TextRank over the document's own sentences. |
| Citations | Real character offsets into the extracted text, with page numbers from the PDF page boundaries. |
| OCR | Not implemented. A scan is reported as having no text layer. |
| Server-side anything | Nothing. The FastAPI service in the original stack sketch does not exist in this build, and the app never claims one. |

The stack in the brief was Python, LangChain, FAISS, FastAPI and React. This build keeps the React front end and moves
the retrieval pipeline into the browser, because GitHub Pages serves static files. The retrieval ideas are the same ones
LangChain and FAISS implement; they are written here in TypeScript so they can run without a server, and so the
comparison in the research tab is reproducible offline.

---

## The research component

Three questions, measured rather than asserted:

1. **Which chunking strategy retrieves the answer?** Fixed windows, sentence groups, recursive splitting, and semantic
   breakpoints, run over the same corpus with the same questions.
2. **Which retrieval model?** TF-IDF, LSA, hashed n-grams, BM25, and a hybrid of LSA with BM25 by reciprocal rank fusion.
3. **What do precision and recall look like, and what does RAG evaluation add?** Precision@5, recall (Hit@5), Hit@1,
   MRR, nDCG@10, plus deterministic proxies for the RAGAS context metrics.

### The evaluation set

Four documents, 16 questions. Each question names **the exact sentence** that answers it, not the
document. A retrieved chunk counts as relevant when its character span overlaps that sentence's span, so every chunking
strategy is judged on identical terms no matter how it cut the text.

The gold sentences are located by text search at evaluation time. If a sentence is missing from the corpus, the question
is reported as unmatched instead of being scored as a miss.

### Results

Corpus: 4 documents, 17,101 characters.
Chunking: 700 characters, 120 characters of overlap, unless stated otherwise.
Produced by `npm run eval` on 2026-12-19.

| Strategy | Model | Chunks | Hit@5 | Hit@1 | MRR | nDCG@10 | ctx P | ans rel |
| --- | --- | --: | --: | --: | --: | --: | --: | --: |
| Fixed window | TF-IDF | 27 | 94% | 88% | 0.91 | 0.91 | 23% | 74% |
| Fixed window | LSA (64d) | 27 | 94% | 94% | 0.94 | 0.94 | 18% | 74% |
| Fixed window | Hashed n-grams | 27 | 81% | 44% | 0.58 | 0.64 | 15% | 61% |
| Fixed window | BM25 | 27 | 94% | 94% | 0.94 | 0.94 | 23% | 74% |
| Fixed window | Hybrid (LSA + BM25) | 27 | 94% | 94% | 0.94 | 0.94 | 16% | 64% |
| Sentence groups | TF-IDF | 29 | 94% | 88% | 0.91 | 0.90 | 26% | 72% |
| Sentence groups | LSA (64d) | 29 | 94% | 88% | 0.91 | 0.91 | 22% | 72% |
| Sentence groups | Hashed n-grams | 29 | 75% | 56% | 0.64 | 0.62 | 15% | 61% |
| Sentence groups | BM25 | 29 | 94% | 94% | 0.94 | 0.94 | 26% | 71% |
| Sentence groups | Hybrid (LSA + BM25) | 29 | 88% | 88% | 0.88 | 0.88 | 15% | 60% |
| Recursive split | TF-IDF | 21 | 100% | 88% | 0.94 | 0.95 | 23% | 72% |
| Recursive split | LSA (64d) | 21 | 100% | 88% | 0.94 | 0.95 | 17% | 71% |
| Recursive split | Hashed n-grams | 21 | 81% | 62% | 0.68 | 0.73 | 14% | 61% |
| Recursive split | BM25 | 21 | 100% | 94% | 0.97 | 0.98 | 23% | 71% |
| Recursive split | Hybrid (LSA + BM25) | 21 | 88% | 88% | 0.88 | 0.88 | 15% | 62% |
| Semantic breakpoints | TF-IDF | 23 | 94% | 88% | 0.91 | 0.91 | 21% | 73% |
| Semantic breakpoints | LSA (64d) | 23 | 94% | 88% | 0.91 | 0.91 | 16% | 68% |
| Semantic breakpoints | Hashed n-grams | 23 | 88% | 50% | 0.65 | 0.70 | 15% | 61% |
| Semantic breakpoints | BM25 | 23 | 94% | 94% | 0.94 | 0.94 | 21% | 68% |
| Semantic breakpoints | Hybrid (LSA + BM25) | 23 | 88% | 88% | 0.88 | 0.88 | 15% | 59% |

### Chunk size sweep

Recursive splitting, hybrid retrieval, overlap at 17% of size:

| Chunk size | Chunks | Hit@5 | Hit@1 | MRR |
| --: | --: | --: | --: | --: |
| 300 chars | 57 | 88% | 88% | 0.88 |
| 500 chars | 36 | 88% | 88% | 0.88 |
| 700 chars | 21 | 88% | 88% | 0.88 |
| 1000 chars | 16 | 94% | 94% | 0.94 |
| 1400 chars | 11 | 100% | 94% | 0.95 |

### Reading the numbers honestly

- **The sample is small.** 16 questions put roughly a ±12 point interval around any single proportion. A
  four point difference between two configurations is not a result; it is noise wearing a table.
- **Lexical models do well here, and that is a property of the corpus.** The questions reuse the documents' own
  vocabulary. The hashed n-gram model is the only one that does not benefit from exact term matching, and it is
  consistently the weakest.
- **Hybrid fusion did not beat BM25 on this set.** With one relevant passage per question and heavy vocabulary overlap,
  reciprocal rank fusion has nothing to gain from the dense side and dilutes the lexical ranking. On a corpus of
  paraphrases the ordering would likely reverse; that experiment needs a different corpus, not a different opinion.
- **Bigger chunks won on this corpus** because the answers are whole paragraphs of reasoning. A corpus of definitions
  would push the other way. This is exactly why the research document in the demo corpus argues for fixing the corpus
  and the questions before tuning anything.
- **Faithfulness is not in the table.** For extractive answers it is 1.0 by construction, which makes it useless as a
  discriminator here. It is reported in the evaluation output with that caveat, because it would matter for a
  generative system.

### Reproducing it

```bash
npm install
npm run eval          # the same pipeline in Node, writes research/results.json
```

The browser runs the identical code from `src/engine/eval.ts`, so the Research tab and the script agree by
construction.

---

## How it works

```
PDF / DOCX
   │  pdf.js page text items, mammoth paragraphs
   ▼
paragraph assembly            src/engine/pdfText.ts   lines from coordinates, headers dropped,
   │                                                   hyphens rejoined, gaps → paragraphs
   ▼
chunking                      src/engine/chunk.ts     fixed · sentence · recursive · semantic
   │                                                   every chunk keeps its character span
   ▼
index                         src/engine/embed.ts     TF-IDF · LSA · hashed n-grams · BM25
   │                                                   exact search, MMR reranking, RRF fusion
   ▼
answer                        src/engine/answer.ts    sentences scored on query coverage,
   │                                                   relative retrieval score and length
   ▼
reader + citations            src/components/Reader.tsx
```

Notes on the parts that are easy to get wrong:

- **Paragraph assembly.** A PDF has no paragraphs, only text runs at coordinates. Handing those lines straight to a
  sentence splitter makes every line its own paragraph, which wrecks retrieval. `pdfText.ts` groups items into lines,
  drops running headers and footers that repeat across pages, rejoins hyphenated words, and splits paragraphs on
  vertical gaps and font-size changes.
- **Offsets are the product.** Chunks carry character spans because citations are the feature. Without them a citation
  can only name a document.
- **Headings are not answers.** A chunk often opens with a section heading that shares vocabulary with the question and
  scores well without saying anything. Answers are segmented paragraph by paragraph so headings stay separate and get
  filtered out.

## Project layout

```
public/corpus/         four demo documents + manifest
research/results.json  the last evaluation run
scripts/               corpus generator, Node evaluation
src/engine/            text, chunking, embeddings, retrieval, answers, evaluation
src/components/        reader, ask panel, research view, notes
src/data/benchmark.ts  the labelled questions
```

## Run it locally

```bash
npm install
npm run dev        # http://localhost:5173/documind/
npm run build      # type-check and build to dist/
npm run eval       # reproduce the research table
python3 scripts/make-corpus.py   # rebuild the demo corpus (needs reportlab, python-docx, pypdf)
```

## Deployment

GitHub Pages, built by `.github/workflows/pages.yml` on every push to `main`. The Vite `base` is `/documind/` to match
the project site path.

## Limits, and what would come next

- No OCR, so scanned documents are refused rather than half-indexed.
- Exact search only; an ANN index is the first thing to add at scale.
- Extractive answers cannot synthesise across passages the way a generator can. That is a deliberate trade: every
  sentence here is checkable.
- The evaluation set is small and the corpus is synthetic. A production evaluation needs a few hundred real questions
  and a judged pool.

## License

MIT. The four demo documents in `public/corpus/` were written for this project.
