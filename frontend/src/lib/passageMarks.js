import { sentencesToMark } from './citations.js';

const PIECE_LENGTH = 24;

// The server and the browser extract text with different libraries, which disagree about spacing and ligatures
const squash = (text) => text.normalize('NFKC').replace(/[\s\u00ad]+/g, '');

// Letters differ in width, so they are measured in a similar font. Outside a browser they are only counted
const canvas = globalThis.document?.createElement('canvas').getContext('2d');

function widthOf(text, font = 'sans-serif') {
  if (!canvas) return text.length;
  canvas.font = `100px ${font}`;
  return canvas.measureText(text).width;
}

/** How far across an item a number of its letters reaches, from 0 to 1. A start skips the space before the next word. */
function shareOf({ str, font }, letters, isStart) {
  let end = 0;
  for (let count = 0; count < letters && end < str.length; end++) count += squash(str[end]).length;
  if (isStart) while (str[end] === ' ') end++;
  return widthOf(str.slice(0, end), font) / widthOf(str, font);
}

/**
 * Finds where a passage is in the text, as [start, end] ranges. Tolerates small differences.
 * The same words may be there more than once, so it takes the ones nearest to where they are expected.
 */
function findRanges(text, passage, expected = 0) {
  const next = text.indexOf(passage, expected);
  const previous = text.lastIndexOf(passage, expected);
  const start = next < 0 || (previous >= 0 && expected - previous < next - expected) ? previous : next;
  if (start >= 0) return [[start, start + passage.length]];

  // Look for it piece by piece, and join pieces that have only a small gap between them
  const ranges = [];
  let from = Math.max(0, expected - PIECE_LENGTH * 3);
  for (let i = 0; i + PIECE_LENGTH <= passage.length; i += PIECE_LENGTH) {
    const at = text.indexOf(passage.slice(i, i + PIECE_LENGTH), from);
    if (at < 0) continue;
    from = at + PIECE_LENGTH;
    const last = ranges.at(-1);
    if (last && at - last[1] <= PIECE_LENGTH * 3) last[1] = from;
    else ranges.push([at, from]);
  }
  return ranges;
}

/** The box around part of a text item, in page units from the top left. from and to are shares of its width. */
function itemBox(item, from, to, viewport) {
  const [a, b, c, d, x, y] = item.transform;
  const across = Math.hypot(a, b) || 1;
  const up = Math.hypot(c, d) || 1;
  const corner = (share, rise) => {
    const px = x + (a / across) * item.width * share + (c / up) * item.height * rise;
    const py = y + (b / across) * item.width * share + (d / up) * item.height * rise;
    const [ta, tb, tc, td, te, tf] = viewport.transform;
    return [ta * px + tc * py + te, tb * px + td * py + tf];
  };
  const [x1, y1] = corner(from, -0.25);
  const [x2, y2] = corner(to, 0.9);
  return { left: Math.min(x1, x2), right: Math.max(x1, x2), top: Math.min(y1, y2), bottom: Math.max(y1, y2) };
}

/**
 * Finds a passage, or only some of its sentences, on the pages it runs over.
 *
 * @param {Array<{items: Array, styles: Object, viewport: Object}>} pages - PDF.js text and viewport (at scale 1) of each page.
 * @param {string} passage - Text of the passage.
 * @param {string[]} [sentences] - Sentences of the passage. The whole passage is used if none of them is found.
 * @returns {Array<Array<{left, top, width, height}>>} For each page, a box per line, in percent of the page.
 */
export function markPassage(pages, passage, sentences = []) {
  let text = '';
  const items = pages.flatMap(({ items, styles }, page) => items.filter((item) => item.str?.trim()).map((item) => {
    const start = text.length;
    text += squash(item.str);
    return { item: { ...item, font: styles?.[item.fontName]?.fontFamily }, page, start, end: text.length };
  }));

  const squashed = squash(passage);
  const whole = findRanges(text, squashed);
  const exact = sentences.map(squash)
    .flatMap((sentence) => findRanges(text, sentence, (whole[0]?.[0] ?? 0) + squashed.indexOf(sentence)))
    .sort(([a], [b]) => a - b);

  const marks = pages.map(() => []);
  for (const [start, end] of exact.length > 0 ? exact : whole) {
    for (const { item, page, ...span } of items) {
      if (span.end <= start || span.start >= end) continue;
      const from = shareOf(item, start - span.start, true);
      const to = shareOf(item, end - span.start, false);
      const box = itemBox(item, from, to, pages[page].viewport);
      const last = marks[page].at(-1);
      const height = box.bottom - box.top;
      const isSameLine = last && Math.abs(box.top - last.top) < height / 2
        && box.left >= last.left && box.left - last.right < height * 2;
      if (isSameLine) {
        last.right = Math.max(last.right, box.right);
        last.top = Math.min(last.top, box.top);
        last.bottom = Math.max(last.bottom, box.bottom);
      } else {
        marks[page].push(box);
      }
    }
  }
  return marks.map((boxes, page) => boxes.map(({ left, right, top, bottom }) => ({
    left: (left / pages[page].viewport.width) * 100,
    top: (top / pages[page].viewport.height) * 100,
    width: ((right - left) / pages[page].viewport.width) * 100,
    height: ((bottom - top) / pages[page].viewport.height) * 100,
  })));
}

const texts = new WeakMap(); // The text of the pages that were searched before

function readText(page) {
  if (!texts.has(page)) {
    texts.set(page, page.getTextContent().then((text) => ({ ...text, viewport: page.getViewport({ scale: 1 }) })));
  }
  return texts.get(page);
}

/** Finds every line of text on a page, in reading order. Resolves to a box per line, in percent of the page. */
export async function locateLines(page) {
  const text = await readText(page);
  return markPassage([text], text.items.map(({ str }) => str).join(''))[0];
}

/** Finds a passage, or only some of its sentences, in the PDF. Resolves to boxes with their page number. */
async function locatePassage(pages, { content, page, end_page: endPage }, sentences) {
  const candidates = pages.slice((page ?? 1) - 1, endPage ?? pages.length);
  const marks = markPassage(await Promise.all(candidates.map((candidate) => readText(candidate.page))), content, sentences);
  return candidates.flatMap(({ number }, i) => marks[i].map((box) => ({ ...box, page: number })));
}

/**
 * Finds all the sentences that an answer cites, in the order of the PDF.
 *
 * @param {Array} pages - From openPdf.
 * @param {Array} passages - The passages the answer cites.
 * @param {Object} [shown] - The passage that is open.
 * @param {Object} [selection] - The citation that was opened. Its sentences are open, or else all that are cited from the passage.
 * @returns {Promise<Array<{page, left, top, width, height, passageId, isOpen, isFirst}>>} A box per line, in percent of
 *   its page. isFirst is set on the first line of a passage on each page.
 */
export async function locateCitations(pages, passages, shown, selection) {
  const located = await Promise.all(passages.map(async (passage) => {
    const isShown = passage === shown;
    const opened = isShown ? sentencesToMark(passage, selection) : [];
    const others = Object.values(passage.sentences ?? {}).filter((sentence) => !opened.includes(sentence));
    const [openMarks, otherMarks] = await Promise.all([
      isShown ? locatePassage(pages, passage, opened) : [],
      others.length > 0 ? locatePassage(pages, passage, others) : [],
    ]);
    const marks = [...openMarks.map((mark) => ({ ...mark, isOpen: true })), ...otherMarks]
      .sort((a, b) => a.page - b.page || a.top - b.top);
    return marks.map((mark, i) => ({ ...mark, passageId: passage.id, isFirst: mark.page !== marks[i - 1]?.page }));
  }));
  return located.flat().sort((a, b) => a.page - b.page || a.top - b.top);
}
