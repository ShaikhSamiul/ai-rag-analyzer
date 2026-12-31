import { memo, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { linkCitations, tidyPartial } from '../lib/citations';
import { useSmoothText } from '../lib/motion';

/** Button that copies text and confirms it for two seconds. */
function CopyButton({ getText, label }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(getText());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button type="button" className="text-button" onClick={handleCopy}>
      <span key={copied} className="swap">{copied ? 'Copied' : label}</span>
    </button>
  );
}

/** Collects the plain text of a hast node, used to copy code blocks. */
const nodeText = (node) => node.value ?? (node.children ?? []).map(nodeText).join('');

function CodeBlock({ node, children }) {
  return (
    <div className="code-block">
      <CopyButton getText={() => nodeText(node).trimEnd()} label="Copy code" />
      <pre>{children}</pre>
    </div>
  );
}

/**
 * Renders an answer's markdown, with citations as buttons that open their passage.
 * Memoised so finished answers don't re-render (and lose focus) while another one streams.
 *
 * @param {Object} props
 * @param {string} props.messageId - ID of the answer, passed back when a citation is opened.
 * @param {string} props.text - Markdown text of the answer.
 * @param {Function} props.onCite - Called with (messageId, passageId, button).
 */
const AnswerText = memo(function AnswerText({ messageId, text, onCite }) {
  const components = useMemo(() => ({
    a: ({ href, children }) => {
      const passageId = Number(href?.match(/^#cite-(\d+)$/)?.[1]);
      if (!passageId) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
      return (
        <button
          type="button"
          className="citation"
          aria-label={`Show passage ${passageId}`}
          onClick={(e) => onCite(messageId, passageId, e.currentTarget)}
        >
          {passageId}
        </button>
      );
    },
    pre: CodeBlock,
  }), [messageId, onCite]);

  return (
    <div className="answer-text">
      <ReactMarkdown components={components}>{linkCitations(text)}</ReactMarkdown>
    </div>
  );
});

/**
 * One answer: its text, then its actions and suggested questions once it has finished.
 *
 * @param {Object} props
 * @param {Object} props.message - The answer message.
 * @param {boolean} props.isLast - Whether this is the latest answer.
 * @param {Function} props.onCite - Called with (messageId, passageId, button).
 * @param {Function} props.onRetry - Asks the question again.
 * @param {Function} [props.onReupload] - Uploads the PDF again and asks the question again. Missing without a PDF.
 * @param {Function} props.onEdit - Called with the button that was clicked, to edit the question.
 * @param {Function} props.onAsk - Called with (text, button) for a suggested question.
 */
export default function Answer({ message, isLast, onCite, onRetry, onReupload, onEdit, onAsk }) {
  const shownText = useSmoothText(message.text);
  const isArriving = message.status === 'streaming' || shownText.length < message.text.length;
  const isComplete = message.status === 'done' && !isArriving;

  return (
    <article className="answer">
      {shownText && (
        <AnswerText
          messageId={message.id}
          text={isComplete ? shownText : tidyPartial(shownText)}
          onCite={onCite}
        />
      )}
      {isArriving && !shownText && (
        <p className="answer-status"><span className="searching">{message.isReuploading ? 'Reading the PDF again…' : 'Looking through the PDF…'}</span></p>
      )}

      {!isArriving && (
        <div className="answer-end">
          {message.status === 'stopped' && <p className="answer-status">You stopped this answer.</p>}
          {message.status === 'error' && (
            <p className="error">
              {message.text ? 'The rest of this answer didn’t arrive.' : 'This question didn’t get an answer.'} Try again.
            </p>
          )}
          {message.status === 'missing' && (
            <p className="error">
              The server only keeps a PDF for a day, and this one is gone.{' '}
              {onReupload ? 'Read it again to carry on with this chat.' : 'Choose Change PDF to add it again.'}
            </p>
          )}

          <div className="answer-actions">
            {message.sources.length > 0 && (
              <button
                type="button"
                className="text-button"
                onClick={(e) => onCite(message.id, message.sources[0].id, e.currentTarget)}
              >
                {message.sources.length === 1 ? 'Show passage' : `Show ${message.sources.length} passages`}
              </button>
            )}
            {message.text && <CopyButton getText={() => message.text} label="Copy answer" />}
            {isLast && message.status !== 'missing' && (
              <button type="button" className="text-button" onClick={onRetry}>Try again</button>
            )}
            {isLast && message.status === 'missing' && onReupload && (
              <button type="button" className="text-button" onClick={onReupload}>Read it again</button>
            )}
            {isLast && (
              <button type="button" className="text-button" onClick={(e) => onEdit(e.currentTarget)}>Edit question</button>
            )}
          </div>

          {isLast && message.followUps.length > 0 && (
            <ul className="follow-ups" aria-label="Suggested questions">
              {message.followUps.map((text) => (
                <li key={text}>
                  <button type="button" onClick={(e) => onAsk(text, e.currentTarget)}>{text}</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}
