const PIECE_LENGTH = 24;

// The server and the browser extract text with different libraries, which disagree about spacing and ligatures
const squash = (text) => text.normalize('NFKC').replace(/[\s\u00ad]+/g, '');

/** Finds where a passage is in the text, as [start, end] ranges. Tolerates small differences. */
function findRanges(text, passage) {
  const start = text.indexOf(passage);
  if (start >= 0) return [[start, start + passage.length]];

  // Look for it piece by piece, and join pieces that have only a small gap between them
  const ranges = [];
  let from = 0;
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
 * Finds a passage on the pages it runs over.
 *
 * @param {Array<{items: Array, viewport: Object}>} pages - PDF.js text items and viewport (at scale 1) of each page.
 * @param {string} passage - Text of the passage.
 * @returns {Array<Array<{left, top, width, height}>>} For each page, a box per line, in percent of the page.
 */
export function markPassage(pages, passage) {
  let text = '';
  const items = pages.flatMap(({ items }, page) => items.filter((item) => item.str?.trim()).map((item) => {
    const start = text.length;
    text += squash(item.str);
    return { item, page, start, end: text.length };
  }));

  const marks = pages.map(() => []);
  for (const [start, end] of findRanges(text, squash(passage))) {
    for (const { item, page, ...span } of items) {
      if (span.end <= start || span.start >= end) continue;
      const share = (index) => (Math.min(Math.max(index, span.start), span.end) - span.start) / (span.end - span.start);
      const box = itemBox(item, share(start), share(end), pages[page].viewport);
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
