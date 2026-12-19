/**
 * Text primitives: tokenising, sentence segmentation, stop words, stemming.
 *
 * Everything here is deterministic and dependency-free so that the browser app
 * and the Node evaluation script produce identical tokens for identical text.
 */

export interface Span {
  start: number;
  end: number;
}

export interface Token extends Span {
  text: string;
}

export interface Sentence extends Span {
  text: string;
}

/** English function words. Kept short on purpose: aggressive stop lists hurt recall. */
const STOPWORDS = new Set(
  `a about above after again against all am an and any are aren't as at be because been before being below
  between both but by can cannot could couldn't did didn't do does doesn't doing don't down during each few for
  from further had hadn't has hasn't have haven't having he her here hers herself him himself his how i if in
  into is isn't it its itself just me more most mustn't my myself no nor not of off on once only or other ought
  our ours ourselves out over own same shan't she should shouldn't so some such than that the their theirs them
  themselves then there these they this those through to too under until up very was wasn't we were weren't what
  when where which while who whom why with won't would wouldn't you your yours yourself yourselves also may might
  must shall us upon whether within without whose`
    .split(/\s+/)
    .filter(Boolean),
);

export function isStopword(word: string): boolean {
  return STOPWORDS.has(word);
}

const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu;

export function normalizeWord(raw: string): string {
  return raw.toLowerCase().replace(/[’]/g, "'").replace(/^['-]+|['-]+$/g, '');
}

/** Tokens with their character offsets, so chunks can point back into the page text. */
export function tokenizeWithOffsets(text: string): Token[] {
  const out: Token[] = [];
  for (const match of text.matchAll(WORD_RE)) {
    const raw = match[0];
    const text = normalizeWord(raw);
    if (!text) continue;
    out.push({ text, start: match.index ?? 0, end: (match.index ?? 0) + raw.length });
  }
  return out;
}

export function tokenize(text: string): string[] {
  return tokenizeWithOffsets(text).map((t) => t.text);
}

/** Content tokens: stop words removed, stems applied. Used for scoring. */
export function contentTokens(text: string): string[] {
  const out: string[] = [];
  for (const token of tokenize(text)) {
    if (token.length < 2 || STOPWORDS.has(token)) continue;
    out.push(stem(token));
  }
  return out;
}

const ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc', 'e.g', 'i.e', 'fig', 'al', 'inc', 'ltd',
  'no', 'vol', 'pp', 'p', 'ca', 'approx', 'cf', 'eq', 'ref', 'sec', 'ch', 'ed', 'eds', 'u.s', 'u.k',
]);

/**
 * Sentence segmentation that keeps offsets. Splits after ., ! or ? when the
 * next non-space character starts a new sentence, and refuses to split inside
 * a known abbreviation, an initial, or a decimal number.
 */
export function sentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  let start = 0;
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const ch = text[i];
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') continue;

    let j = i;
    while (j + 1 < n && /[.!?…]/.test(text[j + 1])) j++;
    let k = j + 1;
    while (k < n && /["'”’)\]]/.test(text[k])) k++;
    if (k >= n) {
      i = j;
      continue;
    }
    if (!/\s/.test(text[k])) {
      i = j;
      continue;
    }
    let m = k;
    while (m < n && /\s/.test(text[m])) m++;
    const next = text[m];
    if (next === undefined) {
      i = j;
      continue;
    }
    if (!/[\p{Lu}\p{N}"'“‘(\[]/u.test(next)) {
      i = j;
      continue;
    }

    if (ch === '.') {
      let w = j;
      while (w > start && /[\p{L}\p{N}.]/u.test(text[w - 1])) w--;
      const word = text.slice(w, j).toLowerCase();
      if (ABBREVIATIONS.has(word) || /^[a-z]$/.test(word) || /^\d+$/.test(word)) {
        i = j;
        continue;
      }
    }

    const raw = text.slice(start, k).trim();
    if (raw) out.push({ text: raw, start, end: k });
    start = m;
    i = j;
  }
  const tail = text.slice(start).trim();
  if (tail) out.push({ text: tail, start, end: text.length });
  return out;
}

/** Paragraph spans, so sentences can be segmented one paragraph at a time. */
export function paragraphs(text: string): Sentence[] {
  const out: Sentence[] = [];
  let cursor = 0;
  for (const piece of text.split(/\n{2,}/)) {
    const at = text.indexOf(piece, cursor);
    const start = at < 0 ? cursor : at;
    const clean = piece.trim();
    if (clean) out.push({ text: clean, start, end: start + piece.length });
    cursor = start + piece.length;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Porter stemmer (compact). Index and query share it, so small        */
/* deviations from the published algorithm cost nothing.              */
/* ------------------------------------------------------------------ */

const STEP2: Array<[RegExp, string]> = [
  [/ational$/, 'ate'], [/tional$/, 'tion'], [/enci$/, 'ence'], [/anci$/, 'ance'], [/izer$/, 'ize'],
  [/bli$/, 'ble'], [/alli$/, 'al'], [/entli$/, 'ent'], [/eli$/, 'e'], [/ousli$/, 'ous'],
  [/ization$/, 'ize'], [/ation$/, 'ate'], [/ator$/, 'ate'], [/alism$/, 'al'], [/iveness$/, 'ive'],
  [/fulness$/, 'ful'], [/ousness$/, 'ous'], [/aliti$/, 'al'], [/iviti$/, 'ive'], [/biliti$/, 'ble'],
  [/logi$/, 'log'],
];

const STEP3: Array<[RegExp, string]> = [
  [/icate$/, 'ic'], [/ative$/, ''], [/alize$/, 'al'], [/iciti$/, 'ic'], [/ical$/, 'ic'],
  [/ful$/, ''], [/ness$/, ''],
];

const STEP4 = /(al|ance|ence|er|ic|able|ible|ant|ement|ment|ent|ou|ism|ate|iti|ous|ive|ize)$/;

function measure(stemText: string): number {
  const form = stemText.replace(/^[^aeiouy]+/, '').replace(/[^aeiouy]+$/, '');
  const groups = form.match(/[aeiouy]+[^aeiouy]+/g);
  return groups ? groups.length : 0;
}

function hasVowel(stemText: string): boolean {
  return /[aeiouy]/.test(stemText);
}

function endsCvc(w: string): boolean {
  return /[^aeiouy][aeiouy][^aeiouwxy]$/.test(w);
}

export function stem(input: string): string {
  let w = input;
  if (w.length < 3 || /^[\d\p{Script=Arabic}]+$/u.test(w)) return w;

  if (/sses$/.test(w)) w = w.slice(0, -2);
  else if (/ies$/.test(w)) w = w.slice(0, -2);
  else if (/ss$/.test(w)) w = w;
  else if (/s$/.test(w) && w.length > 3) w = w.slice(0, -1);

  let step1bExtra = false;
  if (/eed$/.test(w)) {
    if (measure(w.slice(0, -3)) > 0) w = w.slice(0, -1);
  } else if (/ed$/.test(w) && hasVowel(w.slice(0, -2))) {
    w = w.slice(0, -2);
    step1bExtra = true;
  } else if (/ing$/.test(w) && hasVowel(w.slice(0, -3))) {
    w = w.slice(0, -3);
    step1bExtra = true;
  }
  if (step1bExtra) {
    if (/(at|bl|iz)$/.test(w)) w += 'e';
    else if (/([^aeiouylsz])\1$/.test(w)) w = w.slice(0, -1);
    else if (endsCvc(w)) w += 'e';
  }

  if (/y$/.test(w) && hasVowel(w.slice(0, -1))) w = w.slice(0, -1) + 'i';

  for (const [re, rep] of STEP2) {
    if (re.test(w)) {
      if (measure(w.replace(re, '')) > 0) w = w.replace(re, rep);
      break;
    }
  }

  for (const [re, rep] of STEP3) {
    if (re.test(w)) {
      if (measure(w.replace(re, '')) > 0) w = w.replace(re, rep);
      break;
    }
  }

  if (STEP4.test(w)) {
    const candidate = w.replace(STEP4, '');
    if (measure(candidate) > 1) w = candidate;
  }

  if (/e$/.test(w)) {
    const base = w.slice(0, -1);
    const m = measure(base);
    if (m > 1 || (m === 1 && !endsCvc(base))) w = base;
  }
  if (/ll$/.test(w) && measure(w) > 1) w = w.slice(0, -1);

  return w;
}

export function wordCount(text: string): number {
  return tokenize(text).length;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function round(value: number, digits = 2): number {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}
