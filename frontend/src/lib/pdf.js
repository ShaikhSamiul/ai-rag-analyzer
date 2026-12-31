import { getDocument, GlobalWorkerOptions, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { sentencesToMark } from './citations';
import { markPassage } from './passageMarks';

GlobalWorkerOptions.workerSrc = workerUrl;

// Copied from pdfjs-dist by vite.config.js. Fetched only for PDFs that need them
const ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

let opened = null; // { file, task, pages }
const texts = new WeakMap(); // The text of the pages that were searched before

async function loadPages(task) {
  const pdf = await task.promise;
  return Promise.all(Array.from({ length: pdf.numPages }, async (_, index) => {
    const page = await pdf.getPage(index + 1);
    const { width, height } = page.getViewport({ scale: 1 });
    return { page, number: index + 1, width, height };
  }));
}

/** Opens a PDF and resolves to its pages. The last one stays open, so showing it again is instant. */
export function openPdf(file) {
  if (opened?.file !== file) {
    opened?.task.then((task) => task.destroy());
    const task = file.arrayBuffer().then((data) => getDocument({
      data,
      cMapUrl: `${ASSETS}cmaps/`,
      standardFontDataUrl: `${ASSETS}standard_fonts/`,
      wasmUrl: `${ASSETS}wasm/`,
      iccUrl: `${ASSETS}iccs/`,
    }));
    opened = { file, task, pages: task.then(loadPages) };
  }
  return opened.pages;
}

function readText(page) {
  if (!texts.has(page)) {
    texts.set(page, page.getTextContent().then((text) => ({ ...text, viewport: page.getViewport({ scale: 1 }) })));
  }
  return texts.get(page);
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

/**
 * Draws a page, with its text on top so it can be selected.
 *
 * @returns {{promise: Promise<Element[]>, cancel: Function}} Resolves to the elements to show.
 */
export function drawPage(page, width) {
  const scale = width / page.getViewport({ scale: 1 }).width;
  const viewport = page.getViewport({ scale });
  const density = Math.min(window.devicePixelRatio || 1, 2);

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width * density);
  canvas.height = Math.floor(viewport.height * density);
  const drawing = page.render({ canvas, viewport, transform: [density, 0, 0, density, 0, 0] });

  const text = document.createElement('div');
  text.className = 'pdf-text';
  text.style.setProperty('--total-scale-factor', scale);
  const textLayer = new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });

  return {
    promise: Promise.all([drawing.promise, textLayer.render()]).then(() => [canvas, text]),
    cancel: () => {
      drawing.cancel();
      textLayer.cancel();
    },
  };
}
