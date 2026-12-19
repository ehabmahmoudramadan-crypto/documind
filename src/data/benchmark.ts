/**
 * The evaluation set.
 *
 * Sixteen questions a reader might actually ask, each with the exact sentence
 * in the demo corpus that answers it. The gold sentence is a character span,
 * not a chunk id, so every chunking strategy is judged on the same terms:
 * did a retrieved chunk overlap the sentence that contains the answer?
 */

export interface BenchmarkQuery {
  id: string;
  question: string;
  docId: string;
  goldQuote: string;
}

export const BENCHMARK: BenchmarkQuery[] = [
  {
    id: 'q01',
    question: 'What chunk size should I start with?',
    docId: 'retrieval-in-practice',
    goldQuote: 'A chunk of roughly 250 to 500 tokens is a common starting point',
  },
  {
    id: 'q02',
    question: 'Why does a large chunk hurt retrieval?',
    docId: 'retrieval-in-practice',
    goldQuote: 'Large chunks keep context but dilute the embedding, because one vector now represents several ideas.',
  },
  {
    id: 'q03',
    question: 'What does reciprocal rank fusion need before you can use it?',
    docId: 'retrieval-in-practice',
    goldQuote: 'Reciprocal rank fusion with a constant of 60 is a common default because it needs no score calibration between systems',
  },
  {
    id: 'q04',
    question: 'How does HNSW reduce search latency?',
    docId: 'retrieval-in-practice',
    goldQuote: 'HNSW trades recall for latency by walking a layered graph instead of scanning every vector.',
  },
  {
    id: 'q05',
    question: 'Why can a question about cache invalidation match the wrong passage?',
    docId: 'retrieval-in-practice',
    goldQuote: 'a passage stating that the cache is never invalidated shares almost every term with a question about cache invalidation',
  },
  {
    id: 'q06',
    question: 'What problem does maximal marginal relevance attack?',
    docId: 'retrieval-in-practice',
    goldQuote: 'Maximal marginal relevance is a cheaper alternative that attacks a different problem: redundancy.',
  },
  {
    id: 'q07',
    question: 'What is faithfulness in RAGAS?',
    docId: 'measuring-retrieval',
    goldQuote: 'RAGAS defines faithfulness as the share of claims in the answer that the retrieved context supports.',
  },
  {
    id: 'q08',
    question: 'How many queries do I need before a five point difference means anything?',
    docId: 'measuring-retrieval',
    goldQuote: 'With twenty queries, a difference of five points in recall is inside the noise.',
  },
  {
    id: 'q09',
    question: 'What makes mean reciprocal rank fragile?',
    docId: 'measuring-retrieval',
    goldQuote: 'MRR is the mean of the reciprocal rank of the first relevant result, so a single bad query can dominate the average',
  },
  {
    id: 'q10',
    question: 'Which metric handles partially relevant passages?',
    docId: 'measuring-retrieval',
    goldQuote: 'It is the only one of these metrics that handles graded relevance, where a passage can be partly useful rather than binary.',
  },
  {
    id: 'q11',
    question: 'How is a judged relevance set built?',
    docId: 'measuring-retrieval',
    goldQuote: 'The honest way to build that set is to pool the top results from several systems, annotate the pool',
  },
  {
    id: 'q12',
    question: 'How can I tell that a PDF is a scan?',
    docId: 'getting-text-out',
    goldQuote: 'Fewer than a few dozen characters per page means the page is an image, whatever the file claims.',
  },
  {
    id: 'q13',
    question: 'Why does a two column PDF extract as nonsense?',
    docId: 'getting-text-out',
    goldQuote: 'Two column layouts often interleave lines when extracted naively',
  },
  {
    id: 'q14',
    question: 'Why are DOCX headings better than font sizes for section boundaries?',
    docId: 'getting-text-out',
    goldQuote: 'DOCX headings carry a style name, which is a more reliable section boundary than a font size',
  },
  {
    id: 'q15',
    question: 'Why should extraction keep character offsets?',
    docId: 'getting-text-out',
    goldQuote: 'Storing the character range of every page, and the character range of every chunk, lets the reader highlight the exact sentence that supported an answer.',
  },
  {
    id: 'q16',
    question: 'How many documents should a chunking comparison use?',
    docId: 'chunking-field-notes',
    goldQuote: 'Choose five to ten documents that resemble production traffic, not the cleanest papers you can find.',
  },
];
