import { useContext, useEffect, useId, useRef, useState } from 'react';
import { AnswerContext } from './answerContext';
import { pageLabel, sentencesToMark } from '../lib/citations';

const OPEN_DELAY = 250; // So nothing pops up while the pointer only passes by
const CLOSE_DELAY = 150; // Enough time to move the pointer onto the preview

/** The cited sentences on a card next to their citation, above it if there is more room. */
function Preview({ id, anchor, source, sentences, onClose }) {
  const cardRef = useRef(null);

  useEffect(() => {
    const card = cardRef.current;
    const { left, top, bottom } = anchor.getBoundingClientRect();
    card.showPopover?.();
    const isAbove = bottom + card.offsetHeight + 16 > window.innerHeight && top > window.innerHeight - bottom;
    card.style.left = `${Math.max(12, Math.min(left - 20, window.innerWidth - card.offsetWidth - 12))}px`;
    card.style.top = `${isAbove ? top - card.offsetHeight - 8 : bottom + 8}px`;
    window.addEventListener('scroll', onClose, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', onClose, { capture: true });
  }, [anchor, onClose]);

  return (
    <span ref={cardRef} id={id} role="tooltip" popover="manual" className="preview">
      <span className="preview-page">{pageLabel(source)}</span>
      {sentences.map((sentence) => <span key={sentence} className="preview-text">{sentence}</span>)}
    </span>
  );
}

/**
 * A citation's number, which opens its sentences in the PDF. While the pointer or the keyboard focus is on it,
 * a preview shows the sentences.
 *
 * @param {Object} props
 * @param {number} props.passageId
 * @param {string[]} props.labels - The cited sentences. Empty if the whole passage is cited.
 * @param {React.ReactNode} props.children - The word before it, kept on the same line.
 */
export default function Citation({ passageId, labels, children }) {
  const { messageId, sources, opened, onCite } = useContext(AnswerContext);
  const [anchor, setAnchor] = useState(null); // The button, while its preview is shown
  const timerRef = useRef(null);
  const previewId = useId();

  const source = sources.find(({ id }) => id === passageId);
  const sentences = source && labels.length > 0 ? sentencesToMark(source, { passageId, labels }) : [];
  const isOpen = opened?.passageId === passageId && (!opened.labels || opened.labels.join() === labels.join());

  const showLater = (button, delay) => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setAnchor(button), delay);
  };
  useEffect(() => () => clearTimeout(timerRef.current), []);

  return (
    <span className="cited-word" onPointerLeave={() => showLater(null, CLOSE_DELAY)}>
      {children}
      <button
        type="button"
        className="citation"
        aria-label={`Show passage ${passageId}`}
        aria-current={isOpen || undefined}
        aria-describedby={anchor ? previewId : undefined}
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') showLater(e.currentTarget, OPEN_DELAY); }}
        onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) showLater(e.currentTarget, 0); }}
        onBlur={() => showLater(null, 0)}
        onKeyDown={(e) => { if (e.key === 'Escape') showLater(null, 0); }}
        onClick={(e) => {
          showLater(null, 0);
          onCite(messageId, passageId, e.currentTarget, labels);
        }}
      >
        {passageId}
      </button>
      {anchor && sentences.length > 0 && (
        <span onPointerEnter={() => clearTimeout(timerRef.current)}>
          <Preview id={previewId} anchor={anchor} source={source} sentences={sentences} onClose={() => showLater(null, 0)} />
        </span>
      )}
    </span>
  );
}
