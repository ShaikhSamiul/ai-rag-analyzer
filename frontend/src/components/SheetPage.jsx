import { useEffect, useState } from 'react';
import PdfPage from './PdfPage';
import { locateCitations, locateLines } from '../lib/passageMarks';
import { openPdf } from '../lib/pdf';

/**
 * A page of a PDF, for the sheet on the start screen. The sentences that an answer cites are marked on it. Without
 * an answer, the highlighter runs over its lines while the PDF is being read.
 *
 * @param {Object} props
 * @param {Blob} props.file - The PDF.
 * @param {number} props.number - The page to show.
 * @param {Array} [props.sources] - The passages the answer cites.
 */
export default function SheetPage({ file, number, sources }) {
  const [page, setPage] = useState(null);
  const [marks, setMarks] = useState([]);

  useEffect(() => {
    let isCurrent = true;
    openPdf(file)
      .then(async (pages) => {
        const opened = pages[number - 1];
        const found = sources ? await locateCitations(pages, sources, sources[0]) : await locateLines(opened.page);
        if (!isCurrent) return;
        setPage(opened);
        setMarks(found);
      })
      .catch((error) => { if (isCurrent) console.error('The page could not be shown:', error); });
    return () => { isCurrent = false; };
  }, [file, number, sources]);

  if (!page) return null;
  if (sources) return <PdfPage page={page} marks={marks} />;
  return (
    <PdfPage page={page}>
      {marks.map(({ left, top, width, height }, line) => (
        <span
          key={line}
          className="pdf-mark is-read"
          style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%`, '--line': line, '--lines': marks.length }}
        />
      ))}
    </PdfPage>
  );
}
