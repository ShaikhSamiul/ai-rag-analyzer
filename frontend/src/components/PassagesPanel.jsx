import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { pageLabel, sentencesToMark, splitPassage } from '../lib/citations';

const PagesUnavailable = () => (
  <p className="passages-empty">The page view didn’t load. Reload to try again, or choose Passages to read the text.</p>
);

// The PDF viewer is large, so it is loaded only when needed
const PdfPages = lazy(() => import('./PdfPages').catch((error) => {
  console.error('PDF viewer failed to load:', error);
  return { default: PagesUnavailable };
}));

/**
 * Column beside the conversation showing where an answer comes from: the PDF's own pages with
 * the cited sentences highlighted, or the text of every cited passage.
 * On small screens it becomes a sheet over the conversation.
 *
 * @param {Object} props
 * @param {Blob|null} [props.file] - The PDF. Undefined while it loads, null if the browser no longer has it.
 * @param {string} [props.question] - The question the passages belong to.
 * @param {Array<{id: number, content: string, sentences: Object, page: number}>} props.passages - Passages cited by the answer.
 * @param {string} [props.answerId] - The answer the passages belong to.
 * @param {{passageId: number, labels: string[]}|null} props.selection - The citation or passage the reader opened.
 * @param {Function} props.onSelect - Called with a passage's id.
 * @param {boolean} props.isOpen - Stays mounted while closed so it can slide both ways.
 * @param {Function} props.onClose - Hides the panel.
 */
export default function PassagesPanel({ file, question, passages, answerId, selection, onSelect, isOpen, onClose }) {
  const [chosenView, setChosenView] = useState('pages');
  const [isZoomed, setIsZoomed] = useState(() => window.matchMedia('(max-width: 599px)').matches);
  const bodyRef = useRef(null);
  const tabsRef = useRef(null);

  const view = file === null ? 'passages' : chosenView;
  const selectedId = selection?.passageId ?? null;
  // Before the reader opens one, the pages show the first passage of the latest answer
  const shownPassage = passages.find(({ id }) => id === selectedId) ?? passages[0];

  // Bring an opened passage into view and move focus here, unless it already is
  useEffect(() => {
    if (!selection || !isOpen) return;
    const passage = document.getElementById(`passage-${selection.passageId}`);
    (passage?.querySelector('mark') ?? passage)?.scrollIntoView({ block: 'center' });
    tabsRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (!document.activeElement.closest('.passages')) (passage ?? bodyRef.current).focus({ preventScroll: true });
  }, [selection, isOpen, view]);

  // Keeps the marked text where it is, or the middle of the view if the mark isn't visible.
  // Starts from the left edge of the marked text
  const toggleZoom = () => {
    const body = bodyRef.current;
    const mark = body.querySelector('.pdf-mark.is-open');
    const view = body.getBoundingClientRect();
    const markTop = mark ? mark.getBoundingClientRect().top - view.top : -1;
    const middle = (body.scrollTop + body.clientHeight / 2) / body.scrollHeight;
    flushSync(() => setIsZoomed(!isZoomed));
    const zoomed = mark?.getBoundingClientRect();
    body.scrollTo({
      top: markTop >= 0 && markTop < body.clientHeight
        ? body.scrollTop + zoomed.top - view.top - markTop
        : middle * body.scrollHeight - body.clientHeight / 2,
      left: mark ? body.scrollLeft + zoomed.left - view.left - 24 : 0,
      behavior: 'instant',
    });
  };

  return (
    <aside className="passages" aria-label="From the PDF" inert={!isOpen}>
      <header className="passages-header">
        <div className="passages-views">
          {file !== null && (
            <button type="button" className="text-button" aria-pressed={view === 'pages'} onClick={() => setChosenView('pages')}>Pages</button>
          )}
          <button type="button" className="text-button" aria-pressed={view === 'passages'} onClick={() => setChosenView('passages')}>Passages</button>
        </div>
        <div className="passages-views">
          {view === 'pages' && (
            <button type="button" className="text-button" onClick={toggleZoom}>
              <span key={isZoomed} className="swap">{isZoomed ? 'Fit page' : 'Zoom in'}</span>
            </button>
          )}
          <button type="button" className="text-button" onClick={onClose}>Hide</button>
        </div>
      </header>

      {view === 'pages' && passages.length > 0 && (
        <div key={answerId} ref={tabsRef} className="cited" role="group" aria-label="Passages cited in the answer">
          {passages.map((passage) => (
            <button
              key={passage.id}
              type="button"
              aria-pressed={passage.id === shownPassage.id}
              aria-label={`Passage ${passage.id} ${pageLabel(passage)}`}
              onClick={() => onSelect(passage.id)}
            >
              <span className="passage-number">{passage.id}</span>
              <span className="cited-page">{pageLabel(passage)}</span>
            </button>
          ))}
        </div>
      )}

      <div
        ref={bodyRef}
        className={`passages-body is-${view}`}
        role="region"
        aria-label={view === 'pages' ? 'PDF pages' : 'Passages'}
        tabIndex={0}
      >
        {view === 'pages' && (
          <Suspense fallback={<p className="passages-empty">Opening the PDF…</p>}>
            {file && (
              <PdfPages
                file={file}
                passages={passages}
                passage={shownPassage}
                selection={selection}
                onSelect={onSelect}
                isZoomed={isZoomed}
                scrollerRef={bodyRef}
              />
            )}
          </Suspense>
        )}

        {view === 'passages' && passages.length === 0 && (
          <p className="passages-empty">The passages behind each answer appear here.</p>
        )}

        {view === 'passages' && passages.length > 0 && (
          <div key={answerId} className="passages-list">
            <p className="passages-question">{question}</p>
            <ol>
              {passages.map((passage) => {
                const { id, content } = passage;
                const isSelected = id === selectedId;
                const sentences = sentencesToMark(passage, selection);
                // An opened passage without exact sentences is marked as a whole
                const parts = splitPassage(content, sentences.length === 0 && isSelected ? [content] : sentences);
                return (
                  <li
                    key={id}
                    id={`passage-${id}`}
                    tabIndex={-1}
                    className={isSelected ? 'is-selected' : ''}
                    aria-label={`Passage ${id}`}
                  >
                    <span className="passage-number" aria-hidden="true">{id}</span>
                    <div>
                      <p className="passage-text">
                        {parts.map(({ text, isMarked }) => (isMarked ? <mark key={`${text} ${isSelected}`}>{text}</mark> : text))}
                      </p>
                      {passage.page && file && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => { setChosenView('pages'); onSelect(id); }}
                        >
                          Show on {pageLabel(passage).toLowerCase()}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </div>
    </aside>
  );
}
