import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { checkFigures } from '../lib/checkFigures';
import { pageLabel, sentencesToMark, splitPassage } from '../lib/citations';
import { prefersReducedMotion } from '../lib/motion';

const NO_PASSAGES = [];

const PagesUnavailable = () => (
  <p className="passages-empty">The page view didn’t load. Reload to try again, or choose Passages to read the text.</p>
);

// The PDF viewer, once it is there. It is large, so it is loaded only when needed.
// Not with React's lazy(), which holds back what has loaded for up to 0.3 seconds
let PdfPages = null;

const loadPdfPages = () => import('./PdfPages').then((module) => { PdfPages = module.default; }, (error) => {
  console.error('PDF viewer failed to load:', error);
  PdfPages = PagesUnavailable;
});

const count = (number, noun) => `${number} ${noun}${number === 1 ? '' : 's'}`;

/** How the server looked for an answer, and whether the answer's figures are in what it cites. */
function SearchDetails({ answer: { text, sources, search }, question, known }) {
  const { query, whole_document: isWhole, passages, seconds } = search;
  const { count: figures, missing } = checkFigures(text, sources, known);
  const unused = passages.filter(({ id }) => !sources.some((source) => source.id === id));
  return (
    <details className="search-details">
      <summary>How this answer was found</summary>
      <dl>
        {query !== question && <><dt>Searched for</dt><dd>{query}</dd></>}
        <dt>Found</dt>
        <dd>
          {isWhole
            ? `The whole document, in ${count(passages.length, 'passage')}`
            : `The ${count(passages.length, 'passage')} closest in meaning, in ${count(seconds, 'second')}`}
        </dd>
        <dt>Cited</dt>
        <dd>
          {count(sources.length, 'passage')}
          {!isWhole && ` (similarity ${sources.map(({ id }) => passages.find((passage) => passage.id === id).score.toFixed(2)).join(', ')})`}
        </dd>
        {!isWhole && unused.length > 0 && (
          <>
            <dt>Not cited</dt>
            <dd>{unused.map((passage) => `${pageLabel(passage)} (${passage.score.toFixed(2)})`).join(', ')}</dd>
          </>
        )}
        {figures > 0 && (
          <>
            <dt>Figures</dt>
            <dd>
              {missing.length > 0
                ? `${missing.length} of ${figures} aren’t in the cited passages`
                : `${figures === 1 ? 'The only one is' : `All ${figures} are`} in the cited passages`}
            </dd>
          </>
        )}
      </dl>
    </details>
  );
}

/**
 * Column beside the conversation showing where an answer comes from: the PDF's own pages with
 * the cited sentences highlighted, or the text of every cited passage.
 * On small screens it becomes a sheet over the conversation.
 *
 * @param {Object} props
 * @param {Blob|null} [props.file] - The PDF. Undefined while it loads, null if the browser no longer has it.
 * @param {{id: string, sources: Array<{id: number, content: string, sentences: Object, page: number}>, search: Object}} [props.answer] -
 *   The answer, with the passages it cites and how they were found.
 * @param {string} [props.question] - The question it answers.
 * @param {string} [props.known] - What its figures may come from, besides the passages it cites.
 * @param {{passageId: number, labels: string[]}|null} props.selection - The citation or passage the reader opened.
 * @param {Function} props.onSelect - Called with a passage's id.
 * @param {Function} props.onAsk - Called with text that was selected on a page, and the question if there already is one.
 * @param {boolean} props.isSearching - Whether the PDF is being searched for the next answer.
 * @param {boolean} props.isOpen - Stays mounted while closed so it can slide both ways.
 * @param {Function} props.onClose - Hides the panel.
 */
export default function PassagesPanel({ file, answer, question, known, selection, onSelect, onAsk, isSearching, isOpen, onClose }) {
  const passages = answer?.sources ?? NO_PASSAGES;
  const [chosenView, setChosenView] = useState('pages');
  const [isZoomed, setIsZoomed] = useState(false);
  const [isViewerLoaded, setIsViewerLoaded] = useState(PdfPages !== null);
  const bodyRef = useRef(null);
  const tabsRef = useRef(null);

  const view = file === null ? 'passages' : chosenView;
  const selectedId = selection?.passageId ?? null;
  // Before the reader opens one, the pages show the first passage of the latest answer
  const shownPassage = passages.find(({ id }) => id === selectedId) ?? passages[0];

  useEffect(() => { loadPdfPages().then(() => setIsViewerLoaded(true)); }, []);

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
    const frame = body.querySelector('.pdf-frame');
    const from = frame?.getBoundingClientRect();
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
    if (!frame || prefersReducedMotion()) return;
    const to = frame.getBoundingClientRect();
    const start = `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width})`;
    frame.animate({ transformOrigin: ['0 0', '0 0'], transform: [start, 'none'] }, { duration: 450, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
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
        <div key={answer.id} ref={tabsRef} className="cited" role="group" aria-label="Passages cited in the answer">
          {passages.map((passage) => (
            <button
              key={passage.id}
              type="button"
              aria-pressed={passage.id === shownPassage.id}
              aria-label={`Passage ${passage.id} ${pageLabel(passage)}`}
              onClick={() => onSelect(passage.id)}
            >
              <span className="passage-number">{passage.id}</span>{' '}
              <span className="cited-page">{pageLabel(passage)}</span>
            </button>
          ))}
        </div>
      )}

      {/* On a phone the page is too small to read, so the words are here and the page shows where they are */}
      {view === 'pages' && shownPassage?.sentences && (
        <p key={shownPassage.id} className="cited-text">
          <mark>{sentencesToMark(shownPassage, selection).join(' … ').replace(/\s+/g, ' ')}</mark>
        </p>
      )}

      <div
        ref={bodyRef}
        className={`passages-body is-${view}`}
        role="region"
        aria-label={view === 'pages' ? 'PDF pages' : 'Passages'}
        tabIndex={0}
      >
        {view === 'pages' && !(file && isViewerLoaded) && <p className="passages-empty">Opening the PDF…</p>}
        {view === 'pages' && file && isViewerLoaded && (
          <PdfPages
            file={file}
            passages={passages}
            passage={shownPassage}
            selection={selection}
            onSelect={onSelect}
            onAsk={onAsk}
            isZoomed={isZoomed}
            isSearching={isSearching}
            scrollerRef={bodyRef}
          />
        )}

        {view === 'passages' && passages.length === 0 && (
          <p className="passages-empty">The passages behind each answer appear here.</p>
        )}

        {view === 'passages' && passages.length > 0 && (
          <div key={answer.id} className="passages-list">
            <p className="passages-question">{question}</p>
            {answer.search && <SearchDetails answer={answer} question={question} known={known} />}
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
