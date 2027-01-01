import { memo, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { AnswerContext } from './answerContext';
import Citation from './Citation';
import { checkFigures, linkFigures } from '../lib/checkFigures';
import { linkCitations, plainCitations, tidyPartial } from '../lib/citations';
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

/** A link in an answer. Citations and figures that weren't found are links too, made by linkCitations and linkFigures. */
function AnswerLink({ href, children }) {
  if (href === '#check') return <span className="missing-figure">{children}</span>;
  const [, passageId, labels] = href?.match(/^#cite-(\d+)((?:-[a-z]+)*)$/) ?? [];
  if (!passageId) return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  return (
    <Citation passageId={Number(passageId)} labels={labels.split('-').slice(1)}>
      {children.slice(0, -passageId.length)}
    </Citation>
  );
}

function Table({ children }) {
  return <div className="table-scroll" tabIndex={0} role="region" aria-label="Table"><table>{children}</table></div>;
}

/** Puts each word in an element of its own, so it fades in when it arrives. Not in links, whose text is read by AnswerLink. */
function splitWords(node) {
  if (!node.children || ['a', 'pre', 'code'].includes(node.tagName)) return;
  node.children = node.children.flatMap((child) => {
    splitWords(child);
    if (child.type !== 'text' || !child.value.trim()) return child;
    return child.value.split(/(?<=\s)/).map((word) => (
      { type: 'element', tagName: 'span', properties: { className: 'word' }, children: [{ type: 'text', value: word }] }
    ));
  });
}

const PLUGINS = [remarkGfm];
const ARRIVING_PLUGINS = [() => splitWords];
const COMPONENTS = { a: AnswerLink, pre: CodeBlock, table: Table };

/**
 * Renders an answer's markdown, with citations as buttons that open their sentences in the PDF.
 * Memoised so finished answers don't re-render (and lose focus) while another one streams.
 *
 * @param {Object} props
 * @param {string} props.messageId - ID of the answer, passed back when a citation is opened.
 * @param {string} props.text - Markdown text of the answer.
 * @param {boolean} [props.isArriving] - Whether more of it is to come.
 * @param {Array} props.sources - The passages it cites.
 * @param {Object} [props.opened] - The citation that is open in the PDF, if it belongs to this answer.
 * @param {Function} props.onCite - Called with (messageId, passageId, button, labels of the cited sentences).
 */
export const AnswerText = memo(function AnswerText({ messageId, text, isArriving, sources, opened, onCite }) {
  const context = useMemo(() => ({ messageId, sources, opened, onCite }), [messageId, sources, opened, onCite]);
  const markdown = useMemo(() => (
    <ReactMarkdown remarkPlugins={PLUGINS} rehypePlugins={isArriving ? ARRIVING_PLUGINS : undefined} components={COMPONENTS}>
      {linkCitations(text)}
    </ReactMarkdown>
  ), [text, isArriving]);
  return (
    <AnswerContext value={context}>
      <div className="answer-text">{markdown}</div>
    </AnswerContext>
  );
});

/**
 * One answer: its text, then its actions and suggested questions once it has finished.
 *
 * @param {Object} props
 * @param {Object} props.message - The answer message.
 * @param {string} props.known - What its figures may come from, besides the passages it cites.
 * @param {boolean} props.isLast - Whether this is the latest answer.
 * @param {Object} [props.opened] - The citation that is open in the PDF, if it belongs to this answer.
 * @param {Function} props.onCite - Called with (messageId, passageId, button, labels). Without labels it is the whole passage.
 * @param {Function} props.onRetry - Asks the question again.
 * @param {Function} [props.onReupload] - Uploads the PDF again and asks the question again. Missing without a PDF.
 * @param {Function} props.onEdit - Called with the button that was clicked, to edit the question.
 * @param {Function} props.onAsk - Called with (text, button) for a suggested question.
 */
export default function Answer({ message, known, isLast, opened, onCite, onRetry, onReupload, onEdit, onAsk }) {
  const shownText = useSmoothText(message.text);
  const isArriving = message.status === 'streaming' || shownText.length < message.text.length;
  const isComplete = message.status === 'done' && !isArriving;
  // Without a citation there is nothing to compare with, as when the PDF doesn't mention something
  const missing = useMemo(
    () => (isComplete && message.sources.length > 0 ? checkFigures(message.text, message.sources, known).missing : []),
    [isComplete, message.text, message.sources, known],
  );

  return (
    <article className="answer">
      {shownText && (
        <AnswerText
          messageId={message.id}
          text={isComplete ? linkFigures(shownText, missing) : tidyPartial(shownText)}
          isArriving={isArriving}
          sources={message.sources}
          opened={opened}
          onCite={onCite}
        />
      )}
      {isArriving && !shownText && (
        <p className="answer-status"><span className="searching">{message.isReuploading ? 'Reading the PDF again…' : 'Looking through the PDF…'}</span></p>
      )}

      {!isArriving && (
        <div className="answer-end">
          {missing.length > 0 && (
            <p className="answer-status">
              {missing.length === 1
                ? 'The underlined figure isn’t in the passages this answer cites. The AI may have worked it out itself, so check it.'
                : 'The underlined figures aren’t in the passages this answer cites. The AI may have worked them out itself, so check them.'}
            </p>
          )}
          {message.status === 'stopped' && <p className="answer-status">You stopped this answer.</p>}
          {message.status === 'error' && (
            <p className="error">
              {message.notice ?? `${message.text ? 'The rest of this answer didn’t arrive.' : 'This question didn’t get an answer.'} Try again.`}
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
            {message.text && <CopyButton getText={() => plainCitations(message.text)} label="Copy answer" />}
            {isLast && message.status !== 'missing' && (
              <button type="button" className="text-button" onClick={onRetry}>{message.isSaved ? 'Ask it live' : 'Try again'}</button>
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
                  <button type="button" onClick={(e) => onAsk(text, e.currentTarget)}><span>{text}</span></button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}
