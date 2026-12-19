import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chunk, STRATEGIES, StrategyId, chunkDocument } from './engine/chunk';
import { MODELS, ModelId, SearchIndex } from './engine/embed';
import { Citation } from './engine/answer';
import { ParseError, loadDemoCorpus, parseFile } from './engine/parse';
import { StoredDoc, clearDocs, deleteDoc, loadDocs, saveDocs } from './engine/store';
import Reader from './components/Reader';
import AskPanel from './components/AskPanel';
import ResearchView from './components/ResearchView';
import NotesView from './components/NotesView';
import { IconChart, IconCheck, IconClose, IconDoc, IconPlus, IconSliders, IconTrash } from './components/Icons';

type Tab = 'workspace' | 'research' | 'notes';

interface LibraryDoc extends StoredDoc {
  enabled: boolean;
}

const MODEL_LABEL: Record<string, string> = Object.fromEntries(MODELS.map((model) => [model.id, model.name]));
MODEL_LABEL.hybrid = 'Hybrid (LSA + BM25)';

function normaliseTitle(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** The document's own title is already the reader heading; drop the duplicate. */
function stripLeadingTitle(text: string, title: string) {
  const breakAt = text.indexOf('\n');
  const firstLine = (breakAt === -1 ? text : text.slice(0, breakAt)).trim();
  if (!firstLine || firstLine.length > 110) return { text, removed: 0 };
  const a = normaliseTitle(firstLine);
  const b = normaliseTitle(title);
  if (a === b || (a.length > 8 && (b.startsWith(a) || a.startsWith(b)))) {
    const rest = text.slice(breakAt + 1).replace(/^\s+/, '');
    return { text: rest, removed: text.length - rest.length };
  }
  return { text, removed: 0 };
}

function titleFromFilename(name: string) {
  return name
    .replace(/\.(pdf|docx)$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, (character) => character.toUpperCase());
}

export default function App() {
  const [docs, setDocs] = useState<LibraryDoc[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('workspace');
  const [strategy, setStrategy] = useState<StrategyId>('recursive');
  const [size, setSize] = useState(700);
  const [overlap, setOverlap] = useState(120);
  const [model, setModel] = useState<ModelId | 'hybrid'>('lsa');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [citations, setCitations] = useState<Citation[]>([]);
  const [focusN, setFocusN] = useState<number | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [busy, setBusy] = useState<{ label: string; progress: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [buildMs, setBuildMs] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const [restored, setRestored] = useState(false);
  const [mobilePane, setMobilePane] = useState<'read' | 'ask'>('read');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSettingsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* ---- restore the library once ---- */
  useEffect(() => {
    let cancelled = false;
    loadDocs()
      .then((stored) => {
        if (cancelled || !stored.length) return;
        setDocs(stored.map((doc) => ({ ...doc, enabled: true })));
        setActiveId(stored[0].id);
      })
      .catch(() => undefined)
      .finally(() => !cancelled && setRestored(true));
    return () => {
      cancelled = true;
    };
  }, []);

  /* ---- rebuild the index whenever the corpus or the settings change ---- */
  const { chunks, index } = useMemo(() => {
    const started = performance.now();
    const enabled = docs.filter((doc) => doc.enabled);
    const all: Chunk[] = [];
    for (const doc of enabled) {
      all.push(
        ...chunkDocument(doc.id, doc.text, { strategy, targetChars: size, overlapChars: overlap }, doc.pageOffsets),
      );
    }
    const built = all.length ? new SearchIndex(all, model) : null;
    setBuildMs(Math.round(performance.now() - started));
    return { chunks: all, index: built };
  }, [docs, strategy, size, overlap, model]);

  const active = docs.find((doc) => doc.id === activeId) ?? docs[0] ?? null;
  const activeChunks = active ? chunks.filter((chunk) => chunk.docId === active.id) : [];

  /* ---- adding documents ---- */
  const addFiles = useCallback(async (files: File[]) => {
    setError(null);
    for (const file of files) {
      try {
        setBusy({ label: `Parsing ${file.name}`, progress: 0 });
        const parsed = await parseFile(file, (page, total) =>
          setBusy({ label: `Parsing ${file.name} · page ${page} of ${total}`, progress: page / total }),
        );
        const title = titleFromFilename(file.name);
        const { text: body, removed } = stripLeadingTitle(parsed.text, title);
        const doc: StoredDoc = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          title,
          kind: file.name.toLowerCase().endsWith('.docx') ? 'docx' : 'pdf',
          pages: parsed.pages,
          chars: body.length,
          text: body,
          pageOffsets: parsed.pageOffsets.map((offset) => ({
            page: offset.page,
            start: Math.max(0, offset.start - removed),
          })),
          addedAt: Date.now(),
        };
        await saveDocs([doc]);
        setDocs((current) => [...current, { ...doc, enabled: true }]);
        setActiveId(doc.id);
      } catch (caught) {
        if (caught instanceof ParseError) setError({ code: caught.code, message: caught.message });
        else setError({ code: 'failed', message: 'That file could not be read. Try another copy of it.' });
      } finally {
        setBusy(null);
      }
    }
  }, []);

  const loadDemo = useCallback(async () => {
    setError(null);
    try {
      setBusy({ label: 'Loading the demo corpus', progress: 0.1 });
      const corpus = await loadDemoCorpus();
      const now = Date.now();
      const stored: StoredDoc[] = corpus.map((entry, i) => {
        const { text: body, removed } = stripLeadingTitle(entry.text, entry.title);
        return {
          id: entry.id,
          title: entry.title,
          kind: entry.kind,
          pages: entry.pages ?? 1,
          chars: body.length,
          text: body,
          pageOffsets: entry.pageOffsets.map((offset) => ({
            page: offset.page,
            start: Math.max(0, offset.start - removed),
          })),
          addedAt: now + i,
          demo: true,
        };
      });
      await saveDocs(stored);
      setDocs(stored.map((doc) => ({ ...doc, enabled: true })));
      setActiveId(stored[0].id);
      setBusy(null);
    } catch (caught) {
      setBusy(null);
      setError({
        code: 'corpus',
        message: caught instanceof Error ? caught.message : 'The demo corpus could not be loaded.',
      });
    }
  }, []);

  const removeDoc = async (id: string) => {
    await deleteDoc(id);
    setDocs((current) => {
      const next = current.filter((doc) => doc.id !== id);
      if (activeId === id) setActiveId(next[0]?.id ?? null);
      return next;
    });
    setCitations([]);
  };

  const resetLibrary = async () => {
    await clearDocs();
    setDocs([]);
    setActiveId(null);
    setCitations([]);
  };

  const focusCitation = (citation: Citation) => {
    setFocusN(citation.n);
    if (active?.id !== citation.docId) setActiveId(citation.docId);
    window.setTimeout(() => {
      document.querySelector('mark[data-active="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const enabledCount = docs.filter((doc) => doc.enabled).length;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="#16211c" strokeWidth="1.4">
              <path d="M1.5 2.5h9M1.5 6h6M1.5 9.5h8" />
            </svg>
          </span>
          <span className="brand-name">
            Docu<em>Mind</em>
          </span>
        </div>

        {active && tab === 'workspace' ? (
          <div className="doc-head">
            <span className="title">{active.title}</span>
            <span className="meta">
              {active.kind.toUpperCase()} · {active.pages} {active.pages === 1 ? 'page' : 'pages'} ·{' '}
              {activeChunks.length} chunks
            </span>
          </div>
        ) : (
          <div className="doc-head">
            <span className="title">{tab === 'research' ? 'Research' : tab === 'notes' ? 'How it works' : 'Workspace'}</span>
            <span className="meta">{enabledCount} documents in the index</span>
          </div>
        )}

        <div className="topbar-right">
          <nav className="tabs" role="tablist" aria-label="Sections">
            {(['workspace', 'research', 'notes'] as Tab[]).map((id) => (
              <button
                key={id}
                role="tab"
                className="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
              >
                {id === 'workspace' ? 'Workspace' : id === 'research' ? 'Research' : 'Notes'}
              </button>
            ))}
          </nav>
          <button
            className="btn"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((open) => !open)}
            title="Chunking and retrieval settings"
          >
            <IconSliders />
            Settings
          </button>
        </div>

        {settingsOpen && (
          <div className="settings" role="dialog" aria-label="Settings">
            <h3>Chunking</h3>
            <div className="field">
              <label htmlFor="strategy">Strategy</label>
              <select id="strategy" value={strategy} onChange={(event) => setStrategy(event.target.value as StrategyId)}>
                {STRATEGIES.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
              <p className="blurb">{STRATEGIES.find((option) => option.id === strategy)?.blurb}</p>
            </div>
            <div className="field">
              <label htmlFor="size">Target size</label>
              <div className="range-row">
                <input
                  id="size"
                  type="range"
                  min={300}
                  max={1400}
                  step={50}
                  value={size}
                  onChange={(event) => setSize(Number(event.target.value))}
                />
                <output>{size} ch</output>
              </div>
            </div>
            <div className="field">
              <label htmlFor="overlap">Overlap</label>
              <div className="range-row">
                <input
                  id="overlap"
                  type="range"
                  min={0}
                  max={300}
                  step={20}
                  value={overlap}
                  onChange={(event) => setOverlap(Number(event.target.value))}
                />
                <output>{overlap} ch</output>
              </div>
            </div>

            <h3 style={{ marginTop: 16 }}>Retrieval</h3>
            <div className="field">
              <label htmlFor="model">Model</label>
              <select id="model" value={model} onChange={(event) => setModel(event.target.value as ModelId | 'hybrid')}>
                {MODELS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
                <option value="hybrid">Hybrid (LSA + BM25)</option>
              </select>
              <p className="blurb">
                {MODELS.find((option) => option.id === model)?.blurb ??
                  'Fuses the dense latent model with BM25 by reciprocal rank, so exact strings and paraphrases both surface.'}
              </p>
            </div>
            <button className="btn" onClick={() => setSettingsOpen(false)}>
              Done
            </button>
          </div>
        )}
      </header>

      <aside className="rail">
        <div className="rail-head">
          <span className="rail-title">Library</span>
          <span className="rail-count">
            {enabledCount}/{docs.length} in index
          </span>
        </div>

        <div
          className={`drop${dragging ? ' over' : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const files = Array.from(event.dataTransfer.files ?? []);
            if (files.length) void addFiles(files);
          }}
        >
          {busy ? (
            <>
              <p style={{ marginBottom: 0 }}>{busy.label}</p>
              <div className="progress">
                <span style={{ width: `${Math.max(6, busy.progress * 100)}%` }} />
              </div>
            </>
          ) : (
            <>
              <p>Drop a PDF or DOCX here, or pick a file.</p>
              <button className="btn" onClick={() => fileInput.current?.click()}>
                <IconPlus />
                Add document
              </button>
              <div className="hint">Parsed in the browser · nothing uploaded</div>
            </>
          )}
          <input
            ref={fileInput}
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              if (files.length) void addFiles(files);
              event.target.value = '';
            }}
          />
        </div>

        {error && (
          <div className="error-card" role="alert">
            <strong>{error.code.replace(/-/g, ' ')}</strong>
            {error.message}
            <div style={{ marginTop: 6 }}>
              <button className="btn btn-ghost" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div className="doc-list">
          {docs.map((doc) => (
            <div
              key={doc.id}
              className="doc-row"
              data-active={doc.id === active?.id}
              onClick={() => {
                setActiveId(doc.id);
                setTab('workspace');
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setActiveId(doc.id);
                  setTab('workspace');
                }
              }}
            >
              <span className="doc-kind" data-kind={doc.kind}>
                {doc.kind.toUpperCase()}
              </span>
              <span className="doc-body">
                <span className="doc-title">{doc.title}</span>
                <span className="doc-meta">
                  {doc.pages} {doc.pages === 1 ? 'pg' : 'pgs'} · {chunks.filter((c) => c.docId === doc.id).length} ch
                </span>
              </span>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <button
                  className="doc-toggle"
                  data-on={doc.enabled}
                  aria-label={doc.enabled ? `Exclude ${doc.title} from search` : `Include ${doc.title} in search`}
                  aria-pressed={doc.enabled}
                  onClick={(event) => {
                    event.stopPropagation();
                    setDocs((current) =>
                      current.map((candidate) =>
                        candidate.id === doc.id ? { ...candidate, enabled: !candidate.enabled } : candidate,
                      ),
                    );
                  }}
                >
                  {doc.enabled ? <IconCheck /> : null}
                </button>
                <button
                  className="doc-toggle"
                  aria-label={`Remove ${doc.title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    void removeDoc(doc.id);
                  }}
                >
                  <IconTrash />
                </button>
              </span>
            </div>
          ))}

          {!docs.length && restored && (
            <p style={{ padding: '10px 8px', fontSize: 11.5, color: 'var(--ink-faint)', lineHeight: 1.5 }}>
              The library is empty. Load the demo corpus to try the app with four real documents.
            </p>
          )}
        </div>

        <div className="rail-foot">
          <button onClick={() => void loadDemo()}>
            <IconDoc size={12} /> {docs.some((doc) => doc.demo) ? 'Reload demo corpus' : 'Load demo corpus'}
          </button>
          {docs.length > 0 && (
            <button onClick={() => void resetLibrary()}>
              <IconClose size={12} /> Clear library
            </button>
          )}
        </div>
      </aside>

      <main className="main" data-pane={mobilePane}>
        {tab === 'workspace' &&
          (active ? (
            <>
              <div className="reader-wrap">
                <div className="mobile-docs" role="tablist" aria-label="Documents">
                  {docs.map((doc) => (
                    <button
                      key={doc.id}
                      className="chip"
                      data-active={doc.id === active?.id}
                      onClick={() => setActiveId(doc.id)}
                    >
                      {doc.title}
                    </button>
                  ))}
                  <button className="chip chip-add" onClick={() => fileInput.current?.click()} aria-label="Add a document">
                    <IconPlus size={12} />
                  </button>
                </div>
                <Reader
                  doc={active}
                  chunks={activeChunks}
                  citations={citations}
                  focusN={focusN}
                  onFocusCitation={(n) => setFocusN(n)}
                  onSelectChunk={() => setFocusN(null)}
                />
              </div>
              <AskPanel
                index={index}
                docs={docs.map((doc) => ({ id: doc.id, title: doc.title }))}
                model={model}
                modelLabel={MODEL_LABEL[String(model)] ?? String(model)}
                onCitations={(next) => {
                  setCitations(next);
                  setFocusN(next[0]?.n ?? null);
                }}
                onFocus={focusCitation}
                focusN={focusN}
              />
            </>
          ) : (
            <>
              <div className="reader-wrap">
                <div className="first-run">
                  <div className="first-kicker">
                    <span className="mono">Document intelligence · runs in your browser</span>
                    <span className="rule" />
                  </div>
                  <h1>
                    Read the documents.
                    <br />
                    <span>Keep the receipts.</span>
                  </h1>
                  <p className="lede">
                    Drop in a PDF or a DOCX. DocuMind extracts the text, splits it into chunks, indexes every chunk and
                    answers your questions with the passage each sentence came from. No server, no API key, and no
                    document leaves this tab.
                  </p>
                  <div className="first-actions">
                    <button className="btn btn-primary" onClick={() => void loadDemo()}>
                      <IconDoc size={14} />
                      Load the demo corpus
                    </button>
                    <button className="btn" onClick={() => fileInput.current?.click()}>
                      <IconPlus />
                      Add your own file
                    </button>
                    <span className="mono" style={{ marginLeft: 4 }}>
                      or drop a file on the library
                    </span>
                  </div>

                  <div className="pipeline">
                    <div className="stage">
                      <span className="num">01</span>
                      <svg viewBox="0 0 44 44" aria-hidden="true">
                        <rect x="9" y="6" width="26" height="32" rx="1" stroke="currentColor" fill="none" />
                        <path d="M14 14h16M14 19h16M14 24h11M14 29h14" stroke="currentColor" />
                      </svg>
                      <h3>Parse</h3>
                      <p>pdf.js reads every page and rebuilds paragraphs; mammoth does the same for DOCX.</p>
                    </div>
                    <div className="stage">
                      <span className="num">02</span>
                      <svg viewBox="0 0 44 44" aria-hidden="true">
                        <rect x="7" y="8" width="30" height="6" rx="1" stroke="currentColor" fill="none" />
                        <rect x="7" y="17" width="22" height="6" rx="1" stroke="currentColor" fill="none" />
                        <rect x="7" y="26" width="27" height="6" rx="1" stroke="currentColor" fill="none" />
                        <path d="M4 6v30" stroke="currentColor" strokeDasharray="2 2" />
                      </svg>
                      <h3>Chunk</h3>
                      <p>Four strategies, each keeping character offsets so a citation can point at a line.</p>
                    </div>
                    <div className="stage">
                      <span className="num">03</span>
                      <svg viewBox="0 0 44 44" aria-hidden="true">
                        <path d="M8 12h26M8 20h18M8 28h11M8 36h6" stroke="currentColor" strokeWidth="3" />
                      </svg>
                      <h3>Retrieve</h3>
                      <p>TF-IDF, LSA, hashed n-grams or BM25, fused and reranked with MMR.</p>
                    </div>
                    <div className="stage">
                      <span className="num">04</span>
                      <svg viewBox="0 0 44 44" aria-hidden="true">
                        <path d="M10 12h24M10 18h20M10 24h22" stroke="currentColor" />
                        <circle cx="32" cy="32" r="6" stroke="currentColor" fill="none" />
                        <text x="32" y="35.5" fontSize="8" textAnchor="middle" fill="currentColor" stroke="none">
                          1
                        </text>
                      </svg>
                      <h3>Answer</h3>
                      <p>Sentences from your documents, each carrying the passage it came from.</p>
                    </div>
                  </div>

                  <p className="first-note">
                    The demo corpus is four documents written for this project, plus sixteen labelled questions used to
                    score every chunker against every model. Open the <strong>Research</strong> tab to run that
                    comparison yourself.
                  </p>
                </div>
              </div>
              <AskPanel
                index={index}
                docs={docs.map((doc) => ({ id: doc.id, title: doc.title }))}
                model={model}
                modelLabel={MODEL_LABEL[String(model)] ?? String(model)}
                onCitations={(next) => setCitations(next)}
                onFocus={focusCitation}
                focusN={focusN}
              />
            </>
          ))}

        {tab === 'research' && <ResearchView />}
        {tab === 'notes' && <NotesView />}
      </main>

      <nav className="mobile-nav" aria-label="Panes">
        <button data-active={mobilePane === 'read'} onClick={() => setMobilePane('read')}>
          Read
        </button>
        <button data-active={mobilePane === 'ask'} onClick={() => setMobilePane('ask')}>
          Ask
        </button>
      </nav>

      <footer className="status">
        <span>
          <span className="dot" />
          {index ? 'Index ready' : 'No index'}
        </span>
        <span>{chunks.length} chunks</span>
        <span>index built in {buildMs} ms</span>
        <span className="right">
          <span>Extractive answers · no language model</span>
          <span>
            <IconChart size={11} /> research tab
          </span>
        </span>
      </footer>
    </div>
  );
}
