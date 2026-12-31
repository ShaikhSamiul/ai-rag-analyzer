import { useEffect, useRef, useState } from 'react';
import { sentencesToMark } from '../lib/citations';
import { drawPage, locatePassage, openPdf } from '../lib/pdf';

/** One page, drawn only while it is near the visible area so long PDFs stay light. */
function Page({ page, number, width, height, drawnWidth, marks }) {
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
        {marks.map(({ left, top, width: markWidth, height: markHeight }, index) => (
          <span
            key={index}
            className="pdf-mark"
            style={{
              left: `${left}%`,
              top: `${top}%`,
              width: `${markWidth}%`,
              height: `${markHeight}%`,
              animationDelay: `${150 + Math.min(index, 12) * 45}ms`,
            }}
          />
        ))}
      </div>
      <p>Page {number}</p>
    </li>
  );
}

/**
 * The PDF itself, scrolled to a passage with the highlighter drawn over it.
 *
 * @param {Object} props
 * @param {Blob} props.file - The PDF.
 * @param {{content: string, sentences: Object, page: number, end_page: number}} [props.passage] - The passage to show.
 * @param {Object} [props.selection] - The citation that was opened. A new object each time, so opening it again scrolls back.
 * @param {boolean} props.isZoomed - Shows the pages wider than the column.
 * @param {Object} props.scrollerRef - The scrolling element around the pages.
 */
export default function PdfPages({ file, passage, selection, isZoomed, scrollerRef }) {
  const listRef = useRef(null);
  const [pages, setPages] = useState(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [drawnWidth, setDrawnWidth] = useState(0);
  const [found, setFound] = useState(null); // { marks: { pageNumber: boxes }, count }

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
    locatePassage(pages, passage, sentencesToMark(passage, selection)).then((marks) => {
      if (!isCurrent) return;
      setFound((previous) => ({ marks, count: (previous?.count ?? 0) + 1 }));
      const pageNumber = Object.keys(marks)[0] ?? passage.page ?? 1;
      scrollToMark(scrollerRef.current, pageNumber, marks[pageNumber]);
    });
    return () => { isCurrent = false; };
  }, [pages, passage, selection, scrollerRef]);

  if (hasFailed) return <p className="passages-empty">These pages can’t be shown. Choose Passages to read the text.</p>;
  if (!pages) return <p className="passages-empty">Opening the PDF…</p>;

  const marks = passage ? found?.marks : null;
  return (
    <>
      {marks && Object.keys(marks).length === 0 && (
        <p className="pdf-note">This passage couldn’t be marked on the page. Choose Passages to read it.</p>
      )}
      <ol ref={listRef} className={`pdf-pages ${isZoomed ? 'is-zoomed' : ''}`}>
        {pages.map(({ page, number, width, height }) => (
          <Page
            key={number}
            page={page}
            number={number}
            width={width}
            height={height}
            drawnWidth={drawnWidth}
            marks={marks?.[number] ?? []}
          />
        ))}
      </ol>
    </>
  );
}

/** Scrolls to the first marked line. Long jumps start close by, so they don't race through every page. */
function scrollToMark(scroller, pageNumber, marks) {
  const paper = scroller.querySelector(`[data-page="${pageNumber}"] .pdf-paper`);
  if (!paper) return;
  const view = scroller.getBoundingClientRect();
  const box = paper.getBoundingClientRect();
  const mark = marks?.[0] ?? { left: 0, top: 0 };
  const top = scroller.scrollTop + box.top - view.top + (box.height * mark.top) / 100 - view.height * 0.2;
  const left = scroller.scrollLeft + box.left - view.left + (box.width * mark.left) / 100 - 24;
  const distance = top - scroller.scrollTop;
  if (Math.abs(distance) > view.height) {
    scroller.scrollTo({ top: top - Math.sign(distance) * view.height * 0.5, behavior: 'instant' });
  }
  scroller.scrollTo({ top, left });
}
