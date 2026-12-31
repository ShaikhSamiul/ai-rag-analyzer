import { getDocument, GlobalWorkerOptions, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { markPassage } from './passageMarks';

GlobalWorkerOptions.workerSrc = workerUrl;

// Copied from pdfjs-dist by vite.config.js. Fetched only for PDFs that need them
const ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

let opened = null; // { file, task, pages }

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

/** Finds a passage, or only some of its sentences, in the PDF. Resolves to { pageNumber: boxes } for the pages it is on. */
export async function locatePassage(pages, { content, page = 1, end_page: endPage = pages.length }, sentences) {
  const candidates = pages.slice((page ?? 1) - 1, endPage ?? pages.length);
  const texts = await Promise.all(candidates.map(async (candidate) => ({
    ...await candidate.page.getTextContent(),
    viewport: candidate.page.getViewport({ scale: 1 }),
  })));
  const marks = markPassage(texts, content, sentences);
  return Object.fromEntries(candidates.map(({ number }, i) => [number, marks[i]]).filter(([, boxes]) => boxes.length));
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
