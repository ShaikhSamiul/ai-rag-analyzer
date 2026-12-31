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
