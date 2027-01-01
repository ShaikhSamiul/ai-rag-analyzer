import { useEffect, useRef, useState } from 'react';
import PdfPage from './PdfPage';
import ReadingLines from './ReadingLines';
import SelectionMenu from './SelectionMenu';
import { pageInView } from '../lib/motion';
import { locateCitations } from '../lib/passageMarks';
import { openPdf } from '../lib/pdf';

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
 * @param {boolean} props.isSearching - Runs the highlighter over the page in view.
 * @param {Object} props.scrollerRef - The scrolling element around the pages.
 */
export default function PdfPages({ file, passages, passage, selection, onSelect, onAsk, isZoomed, isSearching, scrollerRef }) {
  const frameRef = useRef(null);
  const [pages, setPages] = useState(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [marks, setMarks] = useState(null);
  const [searchedPage, setSearchedPage] = useState(null); // The number of the page the highlighter runs over
  const isPlacedRef = useRef(false); // Whether it has scrolled to a passage before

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

  useEffect(() => {
    if (!pages || !passage) return;
    let isCurrent = true;
    locateCitations(pages, passages, passage, selection).then((located) => {
      if (!isCurrent) return;
      setMarks(located);
      const mark = located.find(({ isOpen }) => isOpen) ?? { page: passage.page ?? 1, left: 0, top: 0 };
      scrollToMark(scrollerRef.current, mark, !isPlacedRef.current);
      isPlacedRef.current = true;
    });
    return () => { isCurrent = false; };
  }, [pages, passages, passage, selection, scrollerRef]);

  // Not if the answer is there right after the question
  useEffect(() => {
    if (!isSearching) return;
    const timer = setTimeout(() => setSearchedPage(Number(pageInView()?.dataset.page)), 600);
    return () => {
      clearTimeout(timer);
      setSearchedPage(null);
    };
  }, [isSearching]);

  if (hasFailed) return <p className="passages-empty">These pages can’t be shown. Choose Passages to read the text.</p>;
  if (!pages) return <p className="passages-empty">Opening the PDF…</p>;

  return (
    <>
      {passage && marks && !marks.some(({ isOpen }) => isOpen) && (
        <p className="pdf-note">This passage couldn’t be marked on the page. Choose Passages to read it.</p>
      )}
      <div ref={frameRef} className={`pdf-frame ${isZoomed ? 'is-zoomed' : ''}`}>
        <ol className="pdf-pages">
          {pages.map((page) => (
            <li key={page.number} className="pdf-page" data-page={page.number}>
              <PdfPage
                page={page}
                marks={passage && marks ? marks.filter((mark) => mark.page === page.number) : []}
                onSelect={onSelect}
              >
                {page.number === searchedPage && <ReadingLines page={page} isFast />}
              </PdfPage>
              <p>Page {page.number}</p>
            </li>
          ))}
        </ol>
        <SelectionMenu pagesRef={frameRef} onAsk={onAsk} />
      </div>
    </>
  );
}

/**
 * Scrolls to a marked line. The page is shown from its top if the line is in view then, so it stays where it is from
 * one citation to the next. Long jumps start close by, so they don't race through every page.
 */
function scrollToMark(scroller, mark, isInstant) {
  const paper = scroller.querySelector(`[data-page="${mark.page}"] .pdf-paper`);
  if (!paper) return;
  const view = scroller.getBoundingClientRect();
  const box = paper.getBoundingClientRect();
  const pageTop = scroller.scrollTop + box.top - view.top - 8;
  const markTop = (box.height * mark.top) / 100;
  const top = markTop < view.height * 0.6 ? pageTop : pageTop + markTop - view.height * 0.2;
  const left = scroller.scrollLeft + box.left - view.left + (box.width * mark.left) / 100 - 24;
  const distance = top - scroller.scrollTop;
  if (!isInstant && Math.abs(distance) > view.height) {
    scroller.scrollTo({ top: top - Math.sign(distance) * view.height * 0.5, behavior: 'instant' });
  }
  scroller.scrollTo({ top, left, behavior: isInstant ? 'instant' : 'auto' });
}
