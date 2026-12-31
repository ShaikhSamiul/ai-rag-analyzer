import { plainCitations } from './citations.js';
import { locateCitations } from './passageMarks.js';

const HIGHLIGHT = 9; // PDF.js's number for this kind of annotation
const YELLOW = [255, 228, 92];

/** Turns boxes in percent of a page into [left, bottom, right, top] in the PDF's own units. */
function toPdfRects(boxes, viewport) {
  return boxes.map(({ left, top, width, height }) => {
    const corner = (x, y) => viewport.convertToPdfPoint((x / 100) * viewport.width, (y / 100) * viewport.height);
    const [[x1, y1], [x2, y2]] = [corner(left, top), corner(left + width, top + height)];
    return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
  });
}

const around = (rects) => [
  Math.min(...rects.map(([left]) => left)), Math.min(...rects.map(([, bottom]) => bottom)),
  Math.max(...rects.map(([, , right]) => right)), Math.max(...rects.map(([, , , top]) => top)),
];

/**
 * Highlights the sentences that the answers cite. Any PDF reader shows the questions and answers as comments on
 * the highlights, which can be edited and removed like others.
 *
 * @param {PDFDocumentProxy} pdf - The PDF, opened only for this, because it is changed.
 * @param {Array} pages - Its pages, as openPdf returns them.
 * @param {Array} conversation - The messages: each question is followed by its answer.
 * @returns {Promise<Uint8Array>} The new PDF.
 */
export async function highlightPdf(pdf, pages, conversation) {
  // One highlight for each passage and page. A line that is highlighted already isn't again, because it would get darker
  const highlights = [];
  const highlighted = new Map(); // The highlight that each line belongs to
  for (const [i, { role, text, sources = [] }] of conversation.entries()) {
    if (role !== 'ai' || sources.length === 0) continue;
    const question = conversation[i - 1].text;
    let comment = `${question}\n\n${plainCitations(text).replace(/\*\*/g, '')}`;
    const marks = await locateCitations(pages, sources);
    for (const first of marks.filter(({ isFirst }) => isFirst)) {
      const keyOf = ({ page, left, top }) => `${page} ${left.toFixed(1)} ${top.toFixed(1)}`;
      const cited = marks.filter(({ page, passageId }) => page === first.page && passageId === first.passageId);
      const lines = cited.filter((line) => !highlighted.has(keyOf(line)));
      let highlight = highlighted.get(keyOf(first));
      if (lines.length > 0) {
        highlight = { page: pages[first.page - 1].page, lines, comments: [] };
        highlights.push(highlight);
        for (const line of lines) highlighted.set(keyOf(line), highlight);
      }
      highlight.comments.push(comment);
      comment = question; // The answer is only on its first highlight
    }
  }

  highlights.forEach(({ page, lines, comments }, i) => {
    const rects = toPdfRects(lines, page.getViewport({ scale: 1 }));
    const rect = around(rects);
    pdf.annotationStorage.setValue(`pdfjs_internal_editor_${i}`, {
      annotationType: HIGHLIGHT,
      color: YELLOW,
      opacity: 1,
      rotation: 0,
      pageIndex: page.pageNumber - 1,
      rect,
      quadPoints: rects.flatMap(([left, bottom, right, top]) => [left, top, right, top, left, bottom, right, bottom]),
      outlines: rects.map(([left, bottom, right, top]) => [left, bottom, right, bottom, right, top, left, top]),
      user: 'Document Analyzer',
      popup: { contents: comments.join('\n\n'), rect: [rect[2], rect[1], rect[2] + 200, rect[3]] },
    });
  });
  return pdf.saveDocument();
}
