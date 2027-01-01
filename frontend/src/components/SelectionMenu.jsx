import { useEffect, useRef, useState } from 'react';
import { keepSelectionSteady, selectedText } from '../lib/textSelection';

const LONGEST = 1500; // Characters of a selection that can be asked about
const WIDTH = '15rem';
const EDGE = 8;

/**
 * Offers to ask about the text that is selected on the pages, right below it.
 *
 * @param {Object} props
 * @param {Object} props.pagesRef - The element around the pages. The menu scrolls with it.
 * @param {Function} props.onAsk - Called with the text, and the question if there already is one.
 */
export default function SelectionMenu({ pagesRef, onAsk }) {
  const [selected, setSelected] = useState(null); // { text, top, left }
  const menuRef = useRef(null);

  useEffect(() => {
    const pages = pagesRef.current;
    const stopSteady = keepSelectionSteady(pages);
    const controller = new AbortController();
    const { signal } = controller;
    let isPointerDown = false;
    let timer;

    const read = () => {
      const selection = document.getSelection();
      const isOnPages = !selection.isCollapsed && pages.contains(selection.anchorNode) && pages.contains(selection.focusNode);
      const text = isOnPages ? selectedText(selection) : '';
      if (text.length < 2) {
        setSelected(null);
        return;
      }
      const lines = [...selection.getRangeAt(0).getClientRects()].filter(({ width }) => width > 1);
      const frame = pages.getBoundingClientRect();
      const view = pages.parentElement.getBoundingClientRect(); // Narrower than the pages when they are zoomed
      const bottom = Math.max(...lines.map((line) => line.bottom));
      const { right } = lines.findLast((line) => line.bottom > bottom - 2);
      const [first, end, last] = [view.left + EDGE, right, view.right - EDGE].map((edge) => `${edge - frame.left}px`);
      setSelected({ text, top: bottom - frame.top + EDGE, left: `clamp(${first}, ${end} - ${WIDTH}, ${last} - ${WIDTH})` });
    };
    // Once it is finished: after the button is released, or when the handles on a phone have stopped moving
    const readSoon = () => {
      clearTimeout(timer);
      if (!isPointerDown) timer = setTimeout(read, 150);
    };

    document.addEventListener('pointerdown', (e) => {
      if (menuRef.current?.contains(e.target)) return;
      isPointerDown = true;
      setSelected(null);
    }, { signal });
    for (const type of ['pointerup', 'pointercancel']) {
      document.addEventListener(type, () => { isPointerDown = false; readSoon(); }, { signal });
    }
    document.addEventListener('selectionchange', readSoon, { signal });
    return () => {
      clearTimeout(timer);
      controller.abort();
      stopSteady();
    };
  }, [pagesRef]);

  if (!selected) return null;
  const ask = (question) => {
    document.getSelection().removeAllRanges();
    setSelected(null);
    onAsk(selected.text, question);
  };
  return (
    <div ref={menuRef} className="selection-menu" style={{ top: selected.top, left: selected.left, width: WIDTH }}>
      {selected.text.length > LONGEST ? (
        <p>Select a shorter part to ask about it.</p>
      ) : (
        <>
          <button type="button" onClick={() => ask('Explain this')}>Explain</button>
          <button type="button" onClick={() => ask()}>Ask about this</button>
        </>
      )}
    </div>
  );
}
