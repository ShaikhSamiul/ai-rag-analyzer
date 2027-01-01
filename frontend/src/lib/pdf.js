import { getDocument, GlobalWorkerOptions, TextLayer } from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { transitionEnded } from './motion';

GlobalWorkerOptions.workerSrc = workerUrl;

// Copied from pdfjs-dist by vite.config.js. Fetched only for PDFs that need them
const ASSETS = `${import.meta.env.BASE_URL}pdfjs/`;

let opened = null; // { file, task, pages }

const load = async (file) => getDocument({
  data: await file.arrayBuffer(),
  cMapUrl: `${ASSETS}cmaps/`,
  standardFontDataUrl: `${ASSETS}standard_fonts/`,
  wasmUrl: `${ASSETS}wasm/`,
  iccUrl: `${ASSETS}iccs/`,
});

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
    const task = load(file);
    opened = { file, task, pages: task.then(loadPages) };
  }
  return opened.pages;
}

/** Opens a PDF for making changes to it, without changing the one on screen. */
export async function openCopy(file) {
  const task = await load(file);
  return { pdf: await task.promise, pages: await loadPages(task) };
}

/**
 * Draws a page, with its text on top so it can be selected.
 *
 * @returns {{promise: Promise<Element[]>, cancel: Function}} Resolves to the elements to show. The text may follow later.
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
  let textLayer = null;
  let isCancelled = false;
  const addText = async () => {
    await transitionEnded(); // Safari crashes when PDF.js measures the text during a view transition
    if (isCancelled) return;
    textLayer = new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
    await textLayer.render();
    text.append(Object.assign(document.createElement('div'), { className: 'pdf-text-end' })); // For keepSelectionSteady
  };
  addText().catch((error) => { if (!isCancelled) console.error('The text of a page could not be added:', error); });

  return {
    promise: drawing.promise.then(() => [canvas, text]),
    cancel: () => {
      isCancelled = true;
      drawing.cancel();
      textLayer?.cancel();
    },
  };
}
