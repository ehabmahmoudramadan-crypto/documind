/**
 * Document parsing in the browser.
 *
 * PDFs go through pdf.js page by page, so page numbers and character offsets
 * survive and citations can point at a real page. DOCX goes through mammoth,
 * which returns the document's paragraphs as text.
 */

import * as pdfjs from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import mammoth from 'mammoth';

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

export type ParseErrorCode = 'no-text-layer' | 'encrypted' | 'unsupported' | 'empty';

export class ParseError extends Error {
  code: ParseErrorCode;
  constructor(code: ParseErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface ParsedDocument {
  text: string;
  pages: number;
  pageOffsets: Array<{ page: number; start: number }>;
}

/** Rebuild line breaks from pdf.js text items using their vertical position. */
export async function parsePdf(
  data: ArrayBuffer,
  onProgress?: (page: number, total: number) => void,
): Promise<ParsedDocument> {
  let doc;
  try {
    doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  } catch (error) {
    const name = (error as { name?: string }).name ?? '';
    if (/Password/i.test(name) || /password/i.test(String(error))) {
      throw new ParseError('encrypted', 'This PDF is password protected. Remove the password and upload it again.');
    }
    throw new ParseError('unsupported', 'pdf.js could not open this file. It may be corrupted or not a real PDF.');
  }

  let text = '';
  const pageOffsets: Array<{ page: number; start: number }> = [];

  for (let page = 1; page <= doc.numPages; page++) {
    onProgress?.(page, doc.numPages);
    const content = await doc.getPage(page);
    const items = await content.getTextContent();
    let pageText = '';
    let previousY: number | null = null;
    for (const item of items.items as Array<{ str?: string; transform?: number[]; hasEOL?: boolean }>) {
      if (typeof item.str !== 'string') continue;
      const y = item.transform ? Math.round(item.transform[5]) : null;
      if (pageText && previousY !== null && y !== null && Math.abs(y - previousY) > 2) pageText += '\n';
      else if (pageText && !pageText.endsWith('\n')) pageText += ' ';
      pageText += item.str;
      if (item.hasEOL) pageText += '\n';
      previousY = y;
    }
    pageOffsets.push({ page, start: text.length });
    text += pageText.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() + '\n\n';
  }

  const clean = text.trim();
  const perPage = doc.numPages ? clean.length / doc.numPages : 0;
  if (perPage < 40) {
    throw new ParseError(
      'no-text-layer',
      `Only ${clean.length} characters came out of ${doc.numPages} page(s). This PDF is almost certainly a scan, so it has no text layer. OCR is not part of this build.`,
    );
  }

  return { text: clean, pages: doc.numPages, pageOffsets };
}

export async function parseDocx(data: ArrayBuffer): Promise<ParsedDocument> {
  const result = await mammoth.extractRawText({ arrayBuffer: data });
  const text = result.value.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) {
    throw new ParseError('empty', 'This DOCX has no readable text. It may contain only images.');
  }
  return { text, pages: 1, pageOffsets: [{ page: 1, start: 0 }] };
}

export async function parseFile(
  file: File,
  onProgress?: (page: number, total: number) => void,
): Promise<ParsedDocument> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    return parsePdf(await file.arrayBuffer(), onProgress);
  }
  if (name.endsWith('.docx') || file.type.includes('wordprocessingml')) {
    return parseDocx(await file.arrayBuffer());
  }
  if (name.endsWith('.doc')) {
    throw new ParseError('unsupported', 'Legacy .doc files are not supported. Save the document as .docx or PDF first.');
  }
  throw new ParseError('unsupported', 'Only PDF and DOCX files are supported in this build.');
}

/* ------------------------------------------------------------------ */
/* Demo corpus                                                         */
/* ------------------------------------------------------------------ */

export interface CorpusManifestEntry {
  id: string;
  title: string;
  file: string;
  kind: 'pdf' | 'docx';
  pages: number | null;
  blurb: string;
}

const base = import.meta.env.BASE_URL;

export async function loadDemoCorpus(): Promise<Array<CorpusManifestEntry & ParsedDocument>> {
  const response = await fetch(`${base}corpus/manifest.json`);
  if (!response.ok) throw new Error('The demo corpus manifest could not be loaded.');
  const manifest = (await response.json()) as CorpusManifestEntry[];

  const loaded = [];
  for (const entry of manifest) {
    const file = await fetch(`${base}corpus/${entry.file}`);
    if (!file.ok) throw new Error(`Could not load ${entry.file}.`);
    const buffer = await file.arrayBuffer();
    const parsed = entry.kind === 'pdf' ? await parsePdf(buffer) : await parseDocx(buffer);
    loaded.push({ ...entry, ...parsed });
  }
  return loaded;
}
