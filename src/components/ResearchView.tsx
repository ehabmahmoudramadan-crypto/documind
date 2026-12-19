import { useState } from 'react';
import { BENCHMARK } from '../data/benchmark';
import {
  ConfigOutcome,
  EvalConfig,
  EvalDoc,
  MODEL_SET,
  STRATEGY_SET,
  evaluateConfig,
} from '../engine/eval';
import { loadDemoCorpus } from '../engine/parse';
import { MODELS } from '../engine/embed';
import { STRATEGIES } from '../engine/chunk';

interface SweepRow {
  size: number;
  chunks: number;
  recall5: number;
  hit1: number;
  mrr: number;
}

const MODEL_LABEL: Record<string, string> = Object.fromEntries(MODELS.map((model) => [model.id, model.name]));
MODEL_LABEL.hybrid = 'Hybrid (LSA + BM25)';
const STRATEGY_LABEL: Record<string, string> = Object.fromEntries(STRATEGIES.map((s) => [s.id, s.name]));

function pct(value: number) {
  return `${Math.round(value * 100)}%`;
}

function LineChart({ rows }: { rows: SweepRow[] }) {
  const width = 720;
  const height = 200;
  const pad = { left: 34, right: 12, top: 14, bottom: 26 };
  const x = (i: number) => pad.left + (i * (width - pad.left - pad.right)) / Math.max(1, rows.length - 1);
  const y = (value: number) => pad.top + (1 - value) * (height - pad.top - pad.bottom);
  const series = [
    { key: 'recall5' as const, color: '#1c5541', label: 'Hit@5' },
    { key: 'mrr' as const, color: '#b23a22', label: 'MRR' },
    { key: 'hit1' as const, color: '#8a6414', label: 'Hit@1' },
  ];

  return (
    <div className="chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Retrieval quality by chunk size">
        {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke="#d6ddcc" strokeWidth={1} />
            <text x={4} y={y(tick) + 3.5} fontSize={9} fill="#78867d" fontFamily="Roboto Mono, monospace">
              {Math.round(tick * 100)}
            </text>
          </g>
        ))}
        {rows.map((row, i) => (
          <text key={row.size} x={x(i)} y={height - 8} fontSize={9} textAnchor="middle" fill="#78867d" fontFamily="Roboto Mono, monospace">
            {row.size}
          </text>
        ))}
        {series.map((s) => (
          <g key={s.key}>
            <polyline
              points={rows.map((row, i) => `${x(i)},${y(row[s.key])}`).join(' ')}
              fill="none"
              stroke={s.color}
              strokeWidth={1.8}
            />
            {rows.map((row, i) => (
              <circle key={row.size} cx={x(i)} cy={y(row[s.key])} r={2.8} fill={s.color} />
            ))}
          </g>
        ))}
      </svg>
      <div className="chart-legend">
        {series.map((s) => (
          <span key={s.key}>
            <span className="swatch" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
        <span style={{ marginLeft: 'auto' }}>chunk size in characters →</span>
      </div>
    </div>
  );
}

export default function ResearchView() {
  const [state, setState] = useState<'idle' | 'loading' | 'running' | 'done' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<ConfigOutcome[]>([]);
  const [sweep, setSweep] = useState<SweepRow[]>([]);
  const [elapsed, setElapsed] = useState(0);

  const run = async () => {
    setState('loading');
    setError(null);
    try {
      const corpus = await loadDemoCorpus();
      const docs: EvalDoc[] = corpus.map((entry) => ({
        id: entry.id,
        title: entry.title,
        text: entry.text,
        pageOffsets: entry.pageOffsets,
      }));

      const configs: EvalConfig[] = [];
      for (const strategy of STRATEGY_SET) {
        for (const model of MODEL_SET) configs.push({ strategy, model, size: 700, overlap: 120 });
      }

      setState('running');
      setProgress({ done: 0, total: configs.length + 5 });
      const started = performance.now();
      const output: ConfigOutcome[] = [];

      for (let i = 0; i < configs.length; i++) {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
        output.push(evaluateConfig(docs, BENCHMARK, configs[i]));
        setProgress({ done: i + 1, total: configs.length + 5 });
      }

      const sweepRows: SweepRow[] = [];
      for (const size of [300, 500, 700, 1000, 1400]) {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
        const outcome = evaluateConfig(docs, BENCHMARK, {
          strategy: 'recursive',
          model: 'hybrid',
          size,
          overlap: Math.round(size * 0.17),
        });
        sweepRows.push({ size, chunks: outcome.chunks, recall5: outcome.recall5, hit1: outcome.hit1, mrr: outcome.mrr });
        setProgress({ done: configs.length + sweepRows.length, total: configs.length + 5 });
      }

      setElapsed(Math.round(performance.now() - started));
      setResults(output);
      setSweep(sweepRows);
      setState('done');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The benchmark failed.');
      setState('error');
    }
  };

  const best = (key: keyof ConfigOutcome) =>
    results.length ? Math.max(...results.map((result) => Number(result[key] ?? 0))) : 0;

  const columns: Array<{ key: keyof ConfigOutcome; label: string; hint: string }> = [
    { key: 'chunks', label: 'chunks', hint: 'index size for this configuration' },
    { key: 'recall5', label: 'Hit@5', hint: 'share of questions whose gold sentence was in the top 5' },
    { key: 'hit1', label: 'Hit@1', hint: 'share of questions where it was the first result' },
    { key: 'mrr', label: 'MRR', hint: 'mean reciprocal rank of the first relevant passage' },
    { key: 'ndcg10', label: 'nDCG@10', hint: 'rank-discounted gain over the top 10' },
    { key: 'contextPrecision', label: 'ctx P', hint: 'share of the passages given to the answer that overlapped the gold sentence' },
    { key: 'answerRelevance', label: 'ans rel', hint: 'TF-IDF cosine between question and answer' },
  ];

  return (
    <div className="research">
      <div className="research-inner">
        <h1>Chunking and retrieval, measured</h1>
        <p className="lede">
          {BENCHMARK.length} questions over four documents, each question tied to the exact sentence that answers it.
          Every chunking strategy is run against every retrieval model, so the corpus and the questions stay still
          while one thing changes at a time. The numbers below are computed here, in this tab, by the same code the
          app uses to answer you. <code>npm run eval</code> runs the identical pipeline in Node.
        </p>

        <div className="panel">
          <div className="panel-head">
            <h2>{state === 'done' ? `Results · ${results.length} configurations · ${elapsed} ms` : 'Run the benchmark'}</h2>
            <button className="btn btn-primary" onClick={run} disabled={state === 'loading' || state === 'running'}>
              {state === 'running' || state === 'loading'
                ? `Working ${progress.done}/${progress.total}`
                : state === 'done'
                  ? 'Run again'
                  : 'Run the benchmark'}
            </button>
          </div>

          {(state === 'running' || state === 'loading') && (
            <div style={{ padding: '0 16px 14px' }}>
              <div className="progress">
                <span style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
              </div>
              <p className="mono" style={{ marginTop: 8 }}>
                {state === 'loading' ? 'Parsing the demo corpus…' : 'Evaluating configurations…'}
              </p>
            </div>
          )}

          {state === 'error' && (
            <div className="method">
              <strong>The benchmark could not run.</strong> {error}
            </div>
          )}

          {state === 'idle' && (
            <div className="method">
              Four documents, {BENCHMARK.length} questions, twenty configurations. The run takes a few seconds on a
              laptop: most of the time goes into building the LSA factorisation and scoring every chunk.
            </div>
          )}

          {results.length > 0 && (
            <div className="table-wrap">
              <table className="grid">
                <thead>
                  <tr>
                    <th>Strategy</th>
                    <th>Model</th>
                    {columns.map((column) => (
                      <th key={String(column.key)} title={column.hint}>
                        {column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {results.map((result) => (
                    <tr key={`${result.config.strategy}-${result.config.model}`}>
                      <td>{STRATEGY_LABEL[result.config.strategy]}</td>
                      <td>{MODEL_LABEL[String(result.config.model)]}</td>
                      {columns.map((column) => {
                        const value = Number(result[column.key] ?? 0);
                        const isBest = column.key !== 'chunks' && value === best(column.key);
                        return (
                          <td key={String(column.key)} className={isBest ? 'best' : undefined}>
                            {column.key === 'chunks' ? value : pct(value)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {sweep.length > 0 && (
          <div className="panel">
            <div className="panel-head">
              <h2>Chunk size sweep · recursive split, hybrid retrieval</h2>
              <span className="mono">overlap = 17% of size</span>
            </div>
            <LineChart rows={sweep} />
            <div className="table-wrap">
              <table className="grid">
                <thead>
                  <tr>
                    <th>Size</th>
                    <th>Chunks</th>
                    <th>Hit@5</th>
                    <th>Hit@1</th>
                    <th>MRR</th>
                  </tr>
                </thead>
                <tbody>
                  {sweep.map((row) => (
                    <tr key={row.size}>
                      <td>{row.size} chars</td>
                      <td>{row.chunks}</td>
                      <td>{pct(row.recall5)}</td>
                      <td>{pct(row.hit1)}</td>
                      <td>{pct(row.mrr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="panel">
          <div className="panel-head">
            <h2>Method and honest limits</h2>
          </div>
          <div className="method">
            <h3>How relevance is judged</h3>
            <p>
              Each question in <code>src/data/benchmark.ts</code> names a sentence, not a document. A retrieved chunk
              counts as relevant when its character span overlaps that sentence's span, so the same judgement applies
              to a 300 character fixed window and a 1400 character semantic chunk. Gold sentences are located by exact
              text search; a question whose sentence is missing from the corpus is reported as unmatched rather than
              silently scored as a miss.
            </p>

            <h3>What the RAG figures are</h3>
            <ul>
              <li>
                <strong>ctx P</strong> and <strong>ctx R</strong> are the RAGAS context metrics computed
                deterministically: the share of retrieved passages that overlap the answer, and whether a passage
                containing the answer was retrieved at all.
              </li>
              <li>
                <strong>ans rel</strong> is the TF-IDF cosine between question and answer, always in TF-IDF space so
                it stays comparable across retrieval models.
              </li>
              <li>
                <strong>Faithfulness</strong> is measured as groundedness: the share of answer sentences whose content
                terms appear in their own cited passage. Because answers are extractive this comes out at 1.0, which
                is why it is not in the table. It would be informative for a generative system, and this build is not
                one.
              </li>
            </ul>

            <h3>What these numbers do not tell you</h3>
            <ul>
              <li>
                Sixteen questions is a small sample. The 95% interval on a proportion measured from sixteen
                observations is roughly ±12 points, so differences under that are not resolved. This is the same
                caution the demo corpus's evaluation document makes.
              </li>
              <li>
                The questions share vocabulary with the documents. That flatters lexical retrieval and is exactly why
                BM25 and TF-IDF hold up here while the hashed n-gram model does not.
              </li>
              <li>
                No neural encoder is involved anywhere. The comparison is between models that can be implemented in a
                few hundred lines of TypeScript, not between a sentence transformer and BM25.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
