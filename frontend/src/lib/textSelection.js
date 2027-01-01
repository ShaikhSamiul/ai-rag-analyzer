// The rest of a word or a number that is cut off: the 00 of 1,2|00, but not the full stop after a word
const WORD = String.raw`[\p{L}\p{N}]`;
const STARTS_IN_WORD = new RegExp(`^${WORD}`, 'u');
const ENDS_IN_WORD = new RegExp(`${WORD}$`, 'u');
const REST_BEFORE = new RegExp(`(?:${WORD}|(?<=${WORD})[.,:’'-])*$`, 'u');
const REST_AFTER = new RegExp(`^(?:${WORD}|[.,:’'-](?=${WORD}))*`, 'u');

/** The text of a selection on one line. A word at either end that is only partly selected is completed. */
export function selectedText(selection) {
  const { startContainer, startOffset, endContainer, endOffset } = selection.getRangeAt(0);
  const [first = '', last = ''] = [startContainer.data, endContainer.data];
  const before = STARTS_IN_WORD.test(first.slice(startOffset)) ? first.slice(0, startOffset).match(REST_BEFORE)[0] : '';
  const after = ENDS_IN_WORD.test(last.slice(0, endOffset)) ? last.slice(endOffset).match(REST_AFTER)[0] : '';
  return `${before}${selection.toString()}${after}`.replace(/\s+/g, ' ').trim();
}

/**
 * Keeps a selection from jumping to the end of the page while the pointer is between two lines. A browser selects up
 * to the element under the pointer, and there that is the page itself. So an invisible element covers the page during a
 * selection, and is kept right behind the text that is selected so far.
 * A shorter version of what PDF.js's viewer does (text_layer_builder.js, Apache License 2.0).
 *
 * @param {Element} pages - Contains the pages' text, each with an element of the class pdf-text-end.
 * @returns {Function} Stops it.
 */
export function keepSelectionSteady(pages) {
  const controller = new AbortController();
  const { signal } = controller;
  const layers = () => pages.querySelectorAll('.pdf-text');
  let previous = null;

  const reset = (layer) => {
    layer.classList.remove('is-selecting');
    layer.append(layer.querySelector('.pdf-text-end'));
  };
  const resetAll = () => layers().forEach(reset);

  document.addEventListener('pointerup', resetAll, { signal });
  document.addEventListener('keyup', resetAll, { signal });
  document.addEventListener('selectionchange', () => {
    const selection = document.getSelection();
    if (selection.rangeCount === 0) {
      resetAll();
      return;
    }
    const range = selection.getRangeAt(0);
    for (const layer of layers()) {
      if (range.intersectsNode(layer)) layer.classList.add('is-selecting');
      else reset(layer);
    }

    // The end of the selection that is moving: its start if the reader selects backwards
    const isStart = previous && [Range.END_TO_END, Range.START_TO_END].some((how) => range.compareBoundaryPoints(how, previous) === 0);
    previous = range.cloneRange();
    let node = isStart ? range.startContainer : range.endContainer;
    if (node.nodeType === Node.TEXT_NODE) node = node.parentNode;
    if (!pages.contains(node)) return;
    if (!isStart && range.endOffset === 0) {
      // Nothing of this element is selected yet, so the text ends in one before it
      do {
        while (!node.previousSibling) node = node.parentNode;
        node = node.previousSibling;
      } while (node.childNodes.length === 0 && pages.contains(node));
    }
    const layer = node.parentElement?.closest('.pdf-text');
    if (layer) node.parentElement.insertBefore(layer.querySelector('.pdf-text-end'), isStart ? node : node.nextSibling);
  }, { signal });
  return () => controller.abort();
}
