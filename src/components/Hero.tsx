import { IconDoc, IconPlus } from './Icons';

interface HeroProps {
  dense: boolean;
  documents: number;
  pages: number;
  chunks: number;
  buildMs: number;
  hasIndex: boolean;
  hasDemo: boolean;
  onLoadDemo: () => void;
  onAddFile: () => void;
}

function Figure({ label, value, unit }: { label: string; value: string | number; unit?: string }) {
  return (
    <div className="figure">
      <span className="figure-label">{label}</span>
      <span className="figure-value">
        {value}
        {unit ? <em>{unit}</em> : null}
      </span>
    </div>
  );
}

export default function Hero({
  dense,
  documents,
  pages,
  chunks,
  buildMs,
  hasIndex,
  hasDemo,
  onLoadDemo,
  onAddFile,
}: HeroProps) {
  if (dense) {
    return (
      <section className="hero is-dense" aria-label="DocuMind">
        <div className="hero-dense-line">
          <span className="hero-mark">DocuMind</span>
          <span className="hero-dense-rule" />
          <span className="hero-dense-claim">Read the documents. Keep the receipts.</span>
        </div>
        <div className="hero-figures is-dense">
          <Figure label="Documents" value={documents} />
          <Figure label="Pages" value={pages} />
          <Figure label="Chunks" value={chunks} />
          <Figure label="Index" value={hasIndex ? buildMs : '—'} unit={hasIndex ? 'ms' : undefined} />
        </div>
      </section>
    );
  }

  return (
    <section className="hero" aria-label="DocuMind">
      <div className="hero-grid" aria-hidden="true" />
      <div className="hero-glow" aria-hidden="true" />
      <div className="hero-inner">
        <div className="hero-kicker">
          <span className="hero-dot" />
          <span>Document intelligence</span>
          <span className="hero-kicker-rule" />
          <span>Parsed in this tab · no server</span>
        </div>

        <h1 className="hero-title">
          <span className="hero-line">Read the documents.</span>
          <span className="hero-line is-accent">Keep the receipts.</span>
        </h1>

        <p className="hero-lede">
          Drop in a PDF or a DOCX. DocuMind pulls the text out, splits it into chunks, indexes every one of them and
          answers your questions with the exact passage each sentence came from. Nothing leaves this tab.
        </p>

        <div className="hero-actions">
          <button className="hero-btn is-primary" onClick={onLoadDemo}>
            <IconDoc size={14} />
            {hasDemo ? 'Reload the demo corpus' : 'Load the demo corpus'}
          </button>
          <button className="hero-btn" onClick={onAddFile}>
            <IconPlus size={13} />
            Add your own file
          </button>
          <span className="hero-hint">four documents, sixteen labelled questions</span>
        </div>

        <div className="hero-figures">
          <Figure label="Documents indexed" value={documents} />
          <Figure label="Pages parsed" value={pages} />
          <Figure label="Chunks searchable" value={chunks} />
          <Figure label="Index build" value={hasIndex ? buildMs : '—'} unit={hasIndex ? 'ms' : undefined} />
        </div>

        <ol className="hero-stages">
          <li>
            <span className="stage-num">01</span>
            <h3>Parse</h3>
            <p>pdf.js reads every page and rebuilds paragraphs. mammoth does the same for DOCX.</p>
          </li>
          <li>
            <span className="stage-num">02</span>
            <h3>Chunk</h3>
            <p>Four strategies, each keeping character offsets so a citation can point at a line.</p>
          </li>
          <li>
            <span className="stage-num">03</span>
            <h3>Retrieve</h3>
            <p>TF-IDF, LSA, hashed n-grams or BM25, fused by rank and reranked with MMR.</p>
          </li>
          <li>
            <span className="stage-num">04</span>
            <h3>Answer</h3>
            <p>Sentences from your own documents, each one carrying its source passage.</p>
          </li>
        </ol>
      </div>
    </section>
  );
}
