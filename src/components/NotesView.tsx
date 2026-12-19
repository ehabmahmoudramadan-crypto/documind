export default function NotesView() {
  return (
    <div className="notes">
      <div className="notes-inner">
        <h1>What is actually running here</h1>

        <div className="callout">
          DocuMind is a static site. There is no server, no database, no API key and no language model. Documents are
          parsed, chunked, indexed and searched in this browser tab, and they stay in this browser.
        </div>

        <h2>Real, not simulated</h2>
        <ul>
          <li>PDF text extraction with pdf.js, page by page, with character offsets kept so citations can point at a page.</li>
          <li>DOCX extraction with mammoth, which returns the document's paragraphs.</li>
          <li>Four chunking strategies: fixed token windows, sentence groups, recursive splitting, and semantic breakpoints from TF-IDF cosine between neighbouring sentences.</li>
          <li>Four retrieval models written from scratch: sparse TF-IDF, LSA (a truncated SVD computed by block power iteration), hashed word/bigram/character-3-gram features, and BM25.</li>
          <li>Rank fusion for hybrid mode, MMR reranking, and exact search over every chunk in the library.</li>
          <li>Extractive answers with per-sentence citations, TextRank summarisation, and the evaluation harness behind the Research tab.</li>
        </ul>

        <h2>What is deliberately absent</h2>
        <ul>
          <li>
            <strong>No LLM.</strong> Answers are sentences selected from your documents, ranked by how much of the
            question they carry, and deduplicated. Nothing is paraphrased and nothing is invented. That is why the
            answer panel says "extractive" on every turn.
          </li>
          <li>
            <strong>No embeddings from a pretrained model.</strong> A sentence transformer would need model weights
            downloaded at runtime and a vector store to hold them. The four models here are implemented in the
            repository, which makes them inspectable and makes the comparison in the Research tab reproducible
            offline.
          </li>
          <li>
            <strong>No OCR.</strong> A scanned PDF has no text layer, and the parser says so instead of indexing an
            empty document.
          </li>
          <li>
            <strong>No approximate index.</strong> Search is exact over every chunk. HNSW or IVF would be the next
            step at a million chunks; at a few hundred it would only add approximation error.
          </li>
          <li>
            <strong>No upload to anywhere.</strong> There is no endpoint to upload to. IndexedDB keeps the extracted
            text so a reload does not lose the library, and the original file bytes are not stored.
          </li>
        </ul>

        <h2>How a citation is produced</h2>
        <ul>
          <li>The question is embedded with the active model and scored against every chunk.</li>
          <li>MMR picks passages that are relevant and not redundant, so the answer is not built from five paraphrases.</li>
          <li>Sentences inside those passages are scored on query coverage, relative retrieval score and length.</li>
          <li>The best few are kept, each pointing at the chunk it came from, and the reader marks the exact character range in the document.</li>
        </ul>

        <h2>Stack</h2>
        <ul>
          <li>React 18 and TypeScript, built with Vite, deployed to GitHub Pages.</li>
          <li>pdf.js and mammoth for parsing; everything else is repository code with no runtime dependencies.</li>
          <li>IndexedDB for the library; no cookies, no analytics, no third-party requests beyond the web fonts.</li>
        </ul>

        <h2>Running it yourself</h2>
        <ul>
          <li><code>npm install &amp;&amp; npm run dev</code> for the app.</li>
          <li><code>npm run eval</code> to reproduce the research table in Node against the same demo corpus.</li>
          <li><code>python3 scripts/make-corpus.py</code> to rebuild the four demo documents.</li>
        </ul>
      </div>
    </div>
  );
}
