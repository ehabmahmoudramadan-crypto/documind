/**
 * Turning pdf.js text items into paragraphs.
 *
 * A PDF has no paragraphs. It has text runs placed at coordinates, and the
 * extractor hands them over one line at a time. Passing those lines straight
 * through produces text where every line is its own paragraph, which destroys
 * sentence segmentation and therefore retrieval. This module rebuilds lines
 * from coordinates, drops running headers and footers, rejoins hyphenated
 * words, and splits paragraphs on the vertical gaps the typesetter left.
 *
 * Shared by the browser parser and the Node evaluation script so both see the
 * same text.
 */

export interface PdfTextItem {
  str: string;
  transform: number[];
  width?: number;
  height?: number;
}

export interface PdfLine {
  text: string;
  y: number;
  x: number;
  size: number;
}

const LINE_TOLERANCE = 2;

export function linesFromItems(items: PdfTextItem[]): PdfLine[] {
  const groups: Array<{ y: number; items: PdfTextItem[] }> = [];

  for (const item of items) {
    if (!item.str || !item.str.trim()) continue;
    const y = item.transform[5];
    const group = groups.find((candidate) => Math.abs(candidate.y - y) <= LINE_TOLERANCE);
    if (group) group.items.push(item);
    else groups.push({ y, items: [item] });
  }

  const lines: PdfLine[] = groups.map((group) => {
    const sorted = [...group.items].sort((a, b) => a.transform[4] - b.transform[4]);
    let text = '';
    let previousEnd: number | null = null;
    for (const item of sorted) {
      const x = item.transform[4];
      const width = item.width ?? 0;
      if (previousEnd !== null && x - previousEnd > 0.9 && !/\s$/.test(text)) text += ' ';
      text += item.str;
      previousEnd = x + width;
    }
    const size = Math.abs(sorted[0].transform[3]) || sorted[0].height || 10;
    return {
      text: text.replace(/\s+/g, ' ').trim(),
      y: group.y,
      x: sorted[0].transform[4],
      size,
    };
  });

  return lines.filter((line) => line.text.length > 0).sort((a, b) => b.y - a.y);
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').replace(/[^a-z0-9 ]/g, '').trim();
}

const PAGE_NUMBER = /^(page\s*)?\d{1,3}(\s*(of|\/)\s*\d{1,3})?$/i;

/** Running headers and footers repeat on most pages; real content does not. */
function repeatedEdgeLines(pages: PdfLine[][]): Set<string> {
  const counts = new Map<string, number>();
  if (pages.length < 3) return new Set();
  for (const lines of pages) {
    const edges = [...lines.slice(0, 2), ...lines.slice(-2)];
    const seen = new Set<string>();
    for (const line of edges) {
      const key = normalise(line.text);
      if (!key || key.length < 4 || seen.has(key)) continue;
      seen.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const threshold = Math.max(2, Math.ceil(pages.length * 0.6));
  return new Set([...counts.entries()].filter(([, count]) => count >= threshold).map(([key]) => key));
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function joinLines(lines: PdfLine[]): string {
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) gaps.push(lines[i - 1].y - lines[i].y);
  const leading = median(gaps.filter((gap) => gap > 0)) || 14;
  const paragraphGap = leading * 1.45;
  const bodySize = median(lines.map((line) => line.size));

  const paragraphs: string[] = [];
  let current = '';

  lines.forEach((line, index) => {
    if (index === 0) {
      current = line.text;
      return;
    }
    const gap = lines[index - 1].y - line.y;
    // A heading is set in a different size than the body, so it is its own
    // paragraph even when the typesetter left no extra space under it.
    const sizeChange =
      Math.abs(line.size - bodySize) > 0.8 || Math.abs(lines[index - 1].size - bodySize) > 0.8;
    const newParagraph = gap > paragraphGap || gap <= 0 || sizeChange;
    if (newParagraph) {
      paragraphs.push(current.trim());
      current = line.text;
      return;
    }
    const previous = current.trimEnd();
    if (/-$/.test(previous) && /^[a-z]/.test(line.text)) {
      current = `${previous.slice(0, -1)}${line.text}`;
    } else {
      current = `${previous} ${line.text}`;
    }
  });
  if (current.trim()) paragraphs.push(current.trim());

  return paragraphs.filter(Boolean).join('\n\n');
}

export interface AssembledDocument {
  text: string;
  pageOffsets: Array<{ page: number; start: number }>;
}

export function assembleDocument(pages: PdfLine[][]): AssembledDocument {
  const repeated = repeatedEdgeLines(pages);
  let text = '';
  const pageOffsets: Array<{ page: number; start: number }> = [];

  pages.forEach((lines, index) => {
    const isEdge = (position: number) => position < 2 || position >= lines.length - 2;
    const kept = lines.filter((line, position) => {
      const key = normalise(line.text);
      if (PAGE_NUMBER.test(line.text.trim())) return false;
      if (isEdge(position) && repeated.has(key)) return false;
      return true;
    });

    pageOffsets.push({ page: index + 1, start: text.length });
    const pageText = joinLines(kept);
    if (pageText) text += `${pageText}\n\n`;
  });

  return { text: text.trim(), pageOffsets };
}
