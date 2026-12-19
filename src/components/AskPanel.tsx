import { useEffect, useRef, useState } from 'react';
import { Answer, Citation, answerQuestion } from '../engine/answer';
import { ModelId, SearchIndex } from '../engine/embed';
import { IconArrow, IconSpark } from './Icons';

interface Turn {
  id: number;
  question: string;
  answer: Answer;
}

interface AskPanelProps {
  index: SearchIndex | null;
  docs: Array<{ id: string; title: string }>;
  model: ModelId | 'hybrid';
  modelLabel: string;
  onCitations: (citations: Citation[]) => void;
  onFocus: (citation: Citation) => void;
  focusN: number | null;
}

const SUGGESTIONS = [
  'What chunk size should I start with?',
  'Why does a large chunk hurt retrieval?',
  'How is a RAG answer scored for faithfulness?',
];

export default function AskPanel({ index, docs, model, modelLabel, onCitations, onFocus, focusN }: AskPanelProps) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        textarea.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!turns.length) onCitations([]);
  }, [turns.length, onCitations]);

  const ask = (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || !index || busy) return;
    setBusy(true);
    setInput('');
    const history = turns.map((turn) => turn.question);
    // Let the browser paint the busy state before the (synchronous) work.
    window.setTimeout(() => {
      const answer = answerQuestion(trimmed, index, docs, model, { history, topK: 6 });
      const turn: Turn = { id: Date.now(), question: trimmed, answer };
      setTurns((current) => [...current, turn]);
      onCitations(answer.citations);
      setBusy(false);
      window.setTimeout(() => {
        scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: 'smooth' });
      }, 40);
    }, 30);
  };

  const latest = turns[turns.length - 1];

  return (
    <aside className="ask" aria-label="Ask the library">
      <div className="ask-head">
        <span className="ask-title">Ask the library</span>
        <span className="mono">{modelLabel}</span>
      </div>

      <div className="ask-scroll" ref={scroll}>
        {!index && (
          <div className="empty-panel">
            <span className="mono">No index</span>
            <h3>Nothing to search yet</h3>
            <p>
              Add a PDF or DOCX in the library. Once a document is indexed, questions are answered from its sentences
              and every answer keeps a citation back to the page.
            </p>
            <ol>
              <li>Text is extracted and split into chunks.</li>
              <li>Chunks are embedded with the model you pick in Settings.</li>
              <li>Answers quote the passages that matched, with the page they came from.</li>
            </ol>
          </div>
        )}

        {index && !turns.length && (
          <div>
            <p style={{ fontSize: 12.5, color: 'var(--ink-soft)', margin: '0 0 10px', lineHeight: 1.6 }}>
              Answers are assembled from sentences in your documents, and every sentence keeps the passage it came
              from. Try one of these:
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {SUGGESTIONS.map((suggestion) => (
                <button key={suggestion} className="source" onClick={() => ask(suggestion)}>
                  <span className="n">
                    <IconSpark />
                  </span>
                  <span className="t" style={{ WebkitLineClamp: 3 }}>
                    {suggestion}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((turn, index) => (
          <section key={turn.id}>
            <div className="turn-q">
              <span className="n">{String(index + 1).padStart(2, '0')}</span>
              <p>{turn.question}</p>
            </div>

            {turn.answer.sentences.length ? (
              <div className="answer">
                <div className="answer-label">
                  <span className="mono">Extractive answer</span>
                  <span className="mono" style={{ color: 'var(--forest)' }}>
                    {Math.round(turn.answer.confidence * 100)}% confidence
                  </span>
                  <span className="mono">{turn.answer.ms} ms</span>
                </div>
                <p>
                  {turn.answer.sentences.map((sentence, i) => (
                    <span key={i}>
                      {sentence.text}{' '}
                      <button
                        className="cite"
                        data-active={sentence.citation === focusN}
                        onClick={() => {
                          const citation = turn.answer.citations.find((entry) => entry.n === sentence.citation);
                          if (citation) onFocus(citation);
                        }}
                        aria-label={`Go to source ${sentence.citation}`}
                      >
                        {sentence.citation}
                      </button>{' '}
                    </span>
                  ))}
                </p>

                <div className="sources">
                  {turn.answer.citations.map((citation) => (
                    <button
                      key={citation.n}
                      className="source"
                      data-active={citation.n === focusN}
                      onClick={() => onFocus(citation)}
                    >
                      <span className="n">{citation.n}</span>
                      <span>
                        <span className="t">{citation.quote.replace(/\s+/g, ' ').slice(0, 190)}</span>
                        <span className="d">
                          {citation.docTitle}
                          {citation.page ? ` · page ${citation.page}` : ''}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>

                {turn.answer.note && <div className="note">{turn.answer.note}</div>}

                {index === null ? null : (
                  <details className="diag">
                    <summary className="mono" style={{ cursor: 'pointer' }}>
                      Retrieval diagnostics · {turn.answer.retrieved.length} passages · coverage{' '}
                      {Math.round(turn.answer.coverage * 100)}%
                    </summary>
                    {turn.answer.retrieved.map((hit, i) => {
                      const max = turn.answer.retrieved[0]?.score || 1;
                      return (
                        <div className="diag-row" key={hit.chunk.id}>
                          <span>c{hit.chunk.index + 1}</span>
                          <span className="diag-bar">
                            <span style={{ width: `${Math.max(3, (hit.score / max) * 100)}%` }} />
                          </span>
                          <span>{hit.score.toFixed(2)}</span>
                        </div>
                      );
                    })}
                  </details>
                )}
              </div>
            ) : (
              <div className="empty-answer">
                <strong style={{ display: 'block', marginBottom: 4 }}>No passage answers this.</strong>
                {turn.answer.note ?? 'Nothing in the enabled documents matched the question.'} Try different words, or
                enable more documents in the library.
              </div>
            )}
          </section>
        ))}

        {busy && (
          <div className="answer" style={{ borderColor: 'var(--rule-strong)' }}>
            <div className="answer-label">
              <span className="spin" />
              <span className="mono">Retrieving and ranking</span>
            </div>
          </div>
        )}
      </div>

      <div className="composer">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            ask(input);
          }}
        >
          <div className="composer-box">
            <textarea
              ref={textarea}
              value={input}
              placeholder={index ? 'Ask a question about these documents…' : 'Add a document first'}
              disabled={!index}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  ask(input);
                }
              }}
              rows={2}
            />
          </div>
          <div className="composer-foot">
            <span className="mono">⌘K to focus · ↵ to ask</span>
            <button className="btn btn-primary" type="submit" disabled={!index || !input.trim() || busy}>
              Ask
              <IconArrow />
            </button>
          </div>
        </form>
      </div>
    </aside>
  );
}
