import { ReactNode, useMemo, useRef, useState } from 'react';
import { Chunk } from '../engine/chunk';
import { Citation } from '../engine/answer';
import { summarise } from '../engine/summarize';
import { IconSum, IconClose } from './Icons';

export interface ReaderDoc {
  id: string;
  title: string;
  kind: 'pdf' | 'docx';
  pages: number;
  chars: number;
  text: string;
}

interface ReaderProps {
  doc: ReaderDoc;
  chunks: Chunk[];
  citations: Citation[];
  focusN: number | null;
  onFocusCitation: (n: number) => void;
  onSelectChunk: (chunk: Chunk) => void;
}

interface Block {
  text: string;
  start: number;
  heading: boolean;
}

function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let cursor = 0;
  for (const chunk of text.split(/\n{2,}/)) {
    const start = text.indexOf(chunk, cursor);
    const clean = chunk.trim();
    if (clean) {
      const heading =
        clean.length < 96 &&
        !/[.!?:;]$/.test(clean) &&
        (/^\d+(\.\d+)*\s+\S/.test(clean) || /^[A-Z][A-Za-z ,'&/-]{3,64}$/.test(clean));
      blocks.push({ text: clean, start: start < 0 ? cursor : start, heading });
    }
    cursor = start < 0 ? cursor + chunk.length : start + chunk.length;
  }
  return blocks;
}

function marks(
  text: string,
  citations: Citation[],
  activeN: number | null,
  base: number,
): ReactNode[] {
  const ranges = citations
    .map((citation) => ({
      n: citation.n,
      start: Math.max(0, citation.start - base),
      end: Math.min(text.length, citation.end - base),
    }))
    .filter((range) => range.end > range.start && range.start < text.length)
    .sort((a, b) => a.start - b.start);

  const nodes: ReactNode[] = [];
  let cursor = 0;
  ranges.forEach((range, i) => {
    if (range.start > cursor) nodes.push(text.slice(cursor, range.start));
    const from = Math.max(cursor, range.start);
    if (range.end > from) {
      nodes.push(
        <mark key={`m${i}`} data-n={range.n} data-active={range.n === activeN}>
          {text.slice(from, range.end)}
        </mark>,
      );
      cursor = range.end;
    }
  });
  nodes.push(text.slice(cursor));
  return nodes;
}

export default function Reader({ doc, chunks, citations, focusN, onFocusCitation, onSelectChunk }: ReaderProps) {
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [activeChunkId, setActiveChunkId] = useState<string | null>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const summary = useMemo(
    () => (summaryOpen ? summarise(doc.text, 7) : []),
    [summaryOpen, doc.text],
  );

  const docCitations = citations.filter((citation) => citation.docId === doc.id);
  const blocks = useMemo(() => splitBlocks(doc.text), [doc.text]);
  const total = Math.max(1, doc.text.length);

  const scrollTo = (start: number) => {
    const node = textRef.current;
    if (!node) return;
    const ratio = start / total;
    const target = node.offsetTop + node.offsetHeight * ratio - 160;
    node.closest('.reader-wrap')?.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
  };

  return (
    <article className="reader">
      <header className="reader-head">
        <div className="reader-kicker">
          <span className="mono">{doc.kind === 'pdf' ? 'PDF document' : 'DOCX document'}</span>
          <span className="rule" />
          <span className="mono">
            {doc.pages} {doc.pages === 1 ? 'page' : 'pages'} · {doc.chars.toLocaleString()} chars
          </span>
        </div>
        <h1>{doc.title}</h1>
        <div className="reader-sub">
          <span>{chunks.length} chunks at the current settings</span>
          <button className="btn btn-ghost" onClick={() => setSummaryOpen((open) => !open)}>
            <IconSum />
            {summaryOpen ? 'Hide summary' : 'Summarise'}
          </button>
        </div>
      </header>

      {summaryOpen && (
        <section className="panel" aria-label="Extractive summary">
          <div className="panel-head">
            <h2>Extractive summary · TextRank</h2>
            <button className="btn btn-ghost" onClick={() => setSummaryOpen(false)} aria-label="Close summary">
              <IconClose />
            </button>
          </div>
          <ol style={{ margin: 0, padding: '12px 16px 14px 30px' }}>
            {summary.map((item) => (
              <li
                key={item.start}
                style={{ fontSize: 12.5, lineHeight: 1.6, marginBottom: 8, cursor: 'pointer' }}
                onClick={() => scrollTo(item.start)}
              >
                {item.text}
              </li>
            ))}
          </ol>
        </section>
      )}

      <div className="doc-text" ref={textRef}>
        <div className="gutter" aria-hidden="true">
          {chunks.map((chunk) => (
            <span
              key={chunk.id}
              className="tick"
              data-label={`c${chunk.index + 1}`}
              style={{ top: `${(chunk.start / total) * 100}%`, width: 8 + Math.min(20, chunk.text.length / 40) }}
              data-active={chunk.id === activeChunkId}
              onClick={() => {
                setActiveChunkId(chunk.id);
                onSelectChunk(chunk);
                scrollTo(chunk.start);
              }}
              title={`Chunk ${chunk.index + 1} · ${chunk.tokens} tokens`}
            />
          ))}
          {docCitations.map((citation) => (
            <span
              key={`pin-${citation.n}`}
              className="pin"
              data-active={citation.n === focusN}
              style={{ top: `${(citation.start / total) * 100}%` }}
              onClick={() => {
                onFocusCitation(citation.n);
                scrollTo(citation.start);
              }}
              title={citation.page ? `Citation ${citation.n} · page ${citation.page}` : `Citation ${citation.n}`}
            >
              {citation.n}
            </span>
          ))}
        </div>
        {blocks.map((block, index) =>
          block.heading ? (
            <h2 className="doc-h" key={index}>
              {block.text}
            </h2>
          ) : (
            <p className="doc-p" key={index}>
              {marks(block.text, docCitations, focusN, block.start)}
            </p>
          ),
        )}
      </div>
    </article>
  );
}
