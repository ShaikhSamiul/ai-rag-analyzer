import { useEffect, useState } from 'react';
import PdfPage from './PdfPage';
import ReadingLines from './ReadingLines';
import { locateCitations } from '../lib/passageMarks';
import { openPdf } from '../lib/pdf';

/**
 * A page of a PDF, for the sheet on the start screen. The sentences that an answer cites are marked on it. Without
 * an answer, the highlighter runs over its lines while the PDF is being read.
 *
 * @param {Object} props
 * @param {Blob} props.file - The PDF.
 * @param {number} props.number - The page to show.
 * @param {Array} [props.sources] - The passages the answer cites.
 * @param {Function} [props.onShow] - Called with true when the page is there.
 */
export default function SheetPage({ file, number, sources, onShow }) {
  const [page, setPage] = useState(null);
  // The marks of the last answer are wiped away while those of the new one are drawn
  const [{ marks, oldMarks }, setMarked] = useState({ marks: [], oldMarks: [] });

  useEffect(() => {
    let isCurrent = true;
    openPdf(file)
      .then(async (pages) => {
        const found = sources ? await locateCitations(pages, sources, sources[0]) : [];
        if (!isCurrent) return;
        setPage(pages[number - 1]);
        setMarked((shown) => ({ marks: found, oldMarks: shown.marks }));
        onShow?.(true);
      })
      .catch((error) => { if (isCurrent) console.error('The page could not be shown:', error); });
    return () => { isCurrent = false; };
  }, [file, number, sources, onShow]);

  if (!page) return null;
  return (
    <PdfPage page={page} marks={marks}>
      {!sources && <ReadingLines page={page} />}
      {oldMarks.map(({ left, top, width, height }) => (
        <span
          key={`${left} ${top}`}
          className="pdf-mark is-wiped"
          style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
        />
      ))}
    </PdfPage>
  );
}
