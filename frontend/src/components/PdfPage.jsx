import { useEffect, useRef, useState } from 'react';
import { drawPage } from '../lib/pdf';

/**
 * One page of a PDF with marks on it. It is drawn only while it is near the visible area, so long PDFs stay light.
 *
 * @param {Object} props
 * @param {{page: Object, number: number, width: number, height: number}} props.page - From openPdf.
 * @param {Array} [props.marks] - From locateCitations.
 * @param {Function} [props.onSelect] - Called with a passage's id when its number is clicked. Without it there are no numbers.
 * @param {React.ReactNode} [props.children] - Drawn on top.
 */
export default function PdfPage({ page: { page, number, width, height }, marks = [], onSelect, children }) {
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

  // Draws the page again at its new size once resizing settles. Until then the old drawing is stretched
  useEffect(() => {
    if (!isNear) return;
    const holder = drawingRef.current;
    let drawing = null;
    let timer = null;
    const draw = () => {
      drawing?.cancel();
      const current = drawPage(page, holder.clientWidth);
      drawing = current;
      current.promise
        .then((elements) => {
          if (current !== drawing) return;
          if (holder.hasChildNodes()) elements[0].style.animation = 'none'; // Sharper than before, so it doesn't fade in again
          holder.replaceChildren(...elements);
        })
        .catch((error) => { if (current === drawing) console.error(`Page ${number} could not be drawn:`, error); });
    };
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(draw, drawing ? 120 : 0);
    });
    observer.observe(holder);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      drawing?.cancel();
      drawing = null;
      holder.replaceChildren(); // Free the drawing once the page is far away
    };
  }, [page, number, isNear]);

  return (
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
      {onSelect && marks.filter(({ isFirst }) => isFirst).map(({ top, height: markHeight, passageId, isOpen }) => (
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
      {children}
    </div>
  );
}
