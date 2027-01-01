import { useEffect, useState } from 'react';
import { locateLines } from '../lib/passageMarks';

/**
 * The highlighter running over every line of a page, while the PDF is read or searched.
 *
 * @param {Object} props
 * @param {{page: Object}} props.page - From openPdf.
 * @param {boolean} [props.isFast] - For a search, which takes only a few seconds.
 */
export default function ReadingLines({ page: { page }, isFast = false }) {
  const [lines, setLines] = useState([]);

  useEffect(() => {
    let isCurrent = true;
    locateLines(page)
      .then((found) => { if (isCurrent) setLines(found); })
      .catch((error) => console.error('The lines of a page could not be found:', error));
    return () => { isCurrent = false; };
  }, [page]);

  return lines.map(({ left, top, width, height }, line) => (
    <span
      key={line}
      className={`pdf-mark is-read ${isFast ? 'is-fast' : ''}`}
      style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%`, '--line': line, '--lines': lines.length }}
    />
  ));
}
