import { useEffect, useRef, useState } from 'react';
import SelectionMenu from './SelectionMenu';
import { locateCitations } from '../lib/passageMarks';
import { drawPage, openPdf } from '../lib/pdf';

/** One page, drawn only while it is near the visible area so long PDFs stay light. */
function Page({ page, number, width, height, drawnWidth, marks, onSelect }) {
  const frameRef = useRef(null);
  const drawingRef = useRef(null);
  const [isNear, setIsNear] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setIsNear(entry.isIntersecting), {
      root: frameRef.current.closest('.passages-body'),
      rootMargin: '100% 0px',
    });
    observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isNear || !drawnWidth) return;
    const holder = drawingRef.current;
    const drawing = drawPage(page, drawnWidth);
    let isCurrent = true;
    drawing.promise
      .then((elements) => { if (isCurrent) holder.replaceChildren(...elements); })
      .catch((error) => { if (isCurrent) console.error(`Page ${number} could not be drawn:`, error); });
    return () => {
      isCurrent = false;
      drawing.cancel();
    };
  }, [page, number, isNear, drawnWidth]);

  // Free the drawing once the page is far away
  useEffect(() => {
    if (!isNear) drawingRef.current.replaceChildren();
  }, [isNear]);

  return (
    <li className="pdf-page" data-page={number}>
      <div ref={frameRef} className="pdf-paper" style={{ aspectRatio: `${width} / ${height}` }}>
        <div ref={drawingRef} />
        {marks.map(({ left, top, width: markWidth, height: markHeight, isOpen }, index) => (
          <span
            key={`${left} ${top} ${isOpen}`}
            className={`pdf-mark ${isOpen ? 'is-open' : ''}`}
            style={{
              left: `${left}%`,
              top: `${top}%`,
              width: `${markWidth}%`,
              height: `${markHeight}%`,
              animationDelay: `${150 + Math.min(index, 12) * 45}ms`,
            }}
          />
        ))}
        {marks.filter(({ isFirst }) => isFirst).map(({ top, height: markHeight, passageId, isOpen }) => (
          // For the mouse. The buttons above the pages do the same for everyone
          <button
            key={passageId}
            type="button"
            className={`passage-number pdf-number ${isOpen ? 'is-open' : ''}`}
            style={{ top: `${top + markHeight / 2}%` }}
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => onSelect(passageId)}
          >
            {passageId}
          </button>
        ))}
      </div>
      <p>Page {number}</p>
    </li>
  );
}

/**
 * The PDF itself, with the highlighter drawn over the sentences an answer cites, and scrolled to one passage.
 *
 * @param {Object} props
 * @param {Blob} props.file - The PDF.
 * @param {Array<{id: number, content: string, sentences: Object, page: number, end_page: number}>} props.passages - Passages the answer cites.
 * @param {Object} [props.passage] - The one of them to show.
 * @param {Object} [props.selection] - The citation that was opened. A new object each time, so opening it again scrolls back.
 * @param {Function} props.onSelect - Called with a passage's id.
 * @param {Function} props.onAsk - Called with text that was selected on a page, and the question if there already is one.
 * @param {boolean} props.isZoomed - Shows the pages wider than the column.
 * @param {Object} props.scrollerRef - The scrolling element around the pages.
 */
export default function PdfPages({ file, passages, passage, selection, onSelect, onAsk, isZoomed, scrollerRef }) {
  const listRef = useRef(null);
  const frameRef = useRef(null);
  const [pages, setPages] = useState(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [drawnWidth, setDrawnWidth] = useState(0);
  const [marks, setMarks] = useState(null);

  useEffect(() => {
    let isCurrent = true;
    openPdf(file)
      .then((opened) => { if (isCurrent) setPages(opened); })
      .catch((error) => {
        console.error('PDF could not be opened:', error);
        if (isCurrent) setHasFailed(true);
      });
    return () => { isCurrent = false; };
  }, [file]);

  // Redraw at the new size once resizing settles. Until then the old drawing is stretched
  useEffect(() => {
    if (!pages) return;
    let timer;
    const measure = () => setDrawnWidth(listRef.current?.querySelector('.pdf-paper').clientWidth ?? 0);
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, 120);
    });
    measure();
    observer.observe(listRef.current);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [pages]);

  useEffect(() => {
    if (!pages || !passage) return;
    let isCurrent = true;
    locateCitations(pages, passages, passage, selection).then((located) => {
      if (!isCurrent) return;
      setMarks(located);
      scrollToMark(scrollerRef.current, located.find(({ isOpen }) => isOpen) ?? { page: passage.page ?? 1, left: 0, top: 0 });
    });
    return () => { isCurrent = false; };
  }, [pages, passages, passage, selection, scrollerRef]);

  if (hasFailed) return <p className="passages-empty">These pages can’t be shown. Choose Passages to read the text.</p>;
  if (!pages) return <p className="passages-empty">Opening the PDF…</p>;

  return (
    <>
      {passage && marks && !marks.some(({ isOpen }) => isOpen) && (
        <p className="pdf-note">This passage couldn’t be marked on the page. Choose Passages to read it.</p>
      )}
      <div ref={frameRef} className={`pdf-frame ${isZoomed ? 'is-zoomed' : ''}`}>
        <ol ref={listRef} className="pdf-pages">
          {pages.map(({ page, number, width, height }) => (
            <Page
              key={number}
              page={page}
              number={number}
              width={width}
              height={height}
              drawnWidth={drawnWidth}
              marks={passage && marks ? marks.filter((mark) => mark.page === number) : []}
              onSelect={onSelect}
            />
          ))}
        </ol>
        <SelectionMenu pagesRef={frameRef} onAsk={onAsk} />
      </div>
    </>
  );
}

/** Scrolls to a marked line. Long jumps start close by, so they don't race through every page. */
function scrollToMark(scroller, mark) {
  const paper = scroller.querySelector(`[data-page="${mark.page}"] .pdf-paper`);
  if (!paper) return;
  const view = scroller.getBoundingClientRect();
  const box = paper.getBoundingClientRect();
  const top = scroller.scrollTop + box.top - view.top + (box.height * mark.top) / 100 - view.height * 0.2;
  const left = scroller.scrollLeft + box.left - view.left + (box.width * mark.left) / 100 - 24;
  const distance = top - scroller.scrollTop;
  if (Math.abs(distance) > view.height) {
    scroller.scrollTo({ top: top - Math.sign(distance) * view.height * 0.5, behavior: 'instant' });
  }
  scroller.scrollTo({ top, left });
}
