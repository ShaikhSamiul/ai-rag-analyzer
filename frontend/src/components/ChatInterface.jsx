import { Fragment, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Answer, { AnswerText } from './Answer';
import ExportDialog from './ExportDialog';
import PassagesPanel from './PassagesPanel';
import QuestionEditor from './QuestionEditor';
import { streamChat } from '../lib/api';
import { dropMissing } from '../lib/checkFigures';
import { questionSettled, useFollowScroll, withTransition } from '../lib/motion';
import { SAMPLE_ID, savedAnswer } from '../lib/sample';
import { saveSession } from '../lib/session';

const SUMMARY_QUESTION = 'Summarize this document';
// Offered when the backend couldn't suggest questions for this PDF
const GENERAL_QUESTIONS = [
  'List the key figures and dates',
  'What risks and limitations does it mention?',
  'What decisions or next steps does it set out?',
];

// Earlier messages sent with each question so follow-ups like "explain the second point" work
const HISTORY_LENGTH = 6;

/** The chat from before a reload. An answer that was still arriving can't be continued. */
const restore = (messages) => messages.map((message) =>
  (message.status === 'streaming' ? { ...message, status: 'error' } : message));

/** A question in full: with the text it is about, if some was selected in the PDF. */
const fullText = ({ text, quote }) => (quote ? `${text}\n\nThis is about the following part of the document: “${quote}”` : text);

const isWideScreen = () => window.matchMedia('(min-width: 900px)').matches;

/**
 * Conversation about one PDF, with the cited passages alongside.
 *
 * @param {Object} props
 * @param {string} props.sessionId - Active session ID matching the Pinecone namespace.
 * @param {string} props.pdfName - File name of the PDF being discussed.
 * @param {{text: string, sources: Array}|null} [props.overview] - What this PDF is, with its main facts.
 * @param {string[]} [props.questions] - Questions suggested for this PDF.
 * @param {Array} props.savedMessages - The chat so far, from before a reload or from the sample.
 * @param {Blob|null} [props.file] - The PDF. Undefined while it loads, null if the browser no longer has it.
 * @param {Function} props.onReupload - Uploads the PDF again. Resolves to the new session ID.
 * @param {Function} props.onChangePdf - Leaves this PDF and returns to the upload screen.
 * @returns {JSX.Element} The rendered ChatInterface component.
 */
export default function ChatInterface({ sessionId, pdfName, overview, questions = [], savedMessages, file, onReupload, onChangePdf }) {
  const [messages, setMessages] = useState(() => restore(savedMessages));
  const [input, setInput] = useState('');
  const [quote, setQuote] = useState(null); // Text selected in the PDF that the next question is about
  const [isPanelOpen, setIsPanelOpen] = useState(isWideScreen);
  // The passage opened from a citation, with the labels of its cited sentences; null shows the latest answer's passages
  const [selection, setSelection] = useState(null);
  const [pendingAction, setPendingAction] = useState(null); // 'clear' | 'change'
  const [isEditing, setIsEditing] = useState(false); // Whether the last question is being edited

  const { scrollRef, contentRef, isAway, follow } = useFollowScroll(messages.length > 0);
  const textareaRef = useRef(null);
  const dialogRef = useRef(null);
  const exportRef = useRef(null);
  const controllerRef = useRef(null);
  const citationRef = useRef(null);
  const editButtonRef = useRef(null);

  const isSample = sessionId === SAMPLE_ID;
  const lastMessage = messages.at(-1);
  const isAnswering = lastMessage?.status === 'streaming';

  // The overview has the form of an answer, so its passages can be shown and exported like those of the others
  const introduction = useMemo(() => (overview ? [
    { id: 'overview-title', role: 'user', text: 'At a glance' },
    { id: 'overview', role: 'ai', text: dropMissing(overview.text, overview.sources), sources: overview.sources },
  ] : []), [overview]);
  const conversation = [...introduction, ...messages];
  const shownAnswer = selection
    ? conversation.find((message) => message.id === selection.messageId)
    : conversation.findLast((message) => message.sources?.length > 0);
  const shownQuestion = conversation[conversation.indexOf(shownAnswer) - 1]?.text;

  // Besides the passages it cites, an answer may take its figures from the question, or from what was cited before
  const knownTo = (answer) => messages.slice(0, Math.max(0, messages.indexOf(answer)))
    .slice(-HISTORY_LENGTH - 1)
    .map((message) => message.sources?.map(({ content }) => content).join('\n') ?? fullText(message))
    .join('\n');

  // Stop any request in flight when leaving this PDF
  useEffect(() => () => controllerRef.current?.abort(), []);

  // Keep the chat for a reload: once when a question is asked, and once when its answer has finished
  useEffect(() => {
    const last = messages.at(-1);
    if (last?.status === 'streaming' && last.text) return;
    saveSession({ messages });
  }, [messages]);

  // "/" or Ctrl/Cmd+K focuses the question box, Ctrl/Cmd+B toggles the passages, Escape returns to the citation
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (document.querySelector('dialog[open]')) return;
      const isTyping = e.target.matches('input, textarea');
      const isCommand = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if ((key === '/' && !isTyping && !isCommand) || (key === 'k' && isCommand)) {
        e.preventDefault();
        textareaRef.current.focus();
      } else if (key === 'b' && isCommand) {
        e.preventDefault();
        setIsPanelOpen((open) => !open);
      } else if (key === 'escape' && e.target.closest('.passages')) {
        if (!isWideScreen()) setIsPanelOpen(false);
        citationRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleCite = useCallback((messageId, passageId, button, labels) => {
    citationRef.current = button;
    setSelection({ messageId, passageId, labels });
    setIsPanelOpen(true);
  }, []);

  const closePanel = () => {
    setIsPanelOpen(false);
    citationRef.current?.focus();
  };

  const resizeTextarea = () => {
    const el = textareaRef.current;
    const from = el.offsetHeight;
    el.style.height = 'auto';
    const to = Math.min(el.scrollHeight + 2, 160); // 2px of border
    el.style.height = `${from}px`;
    el.getBoundingClientRect(); // Applies the old height so the change can animate
    el.style.height = `${to}px`;
  };

  /**
   * Asks a question and streams in the answer.
   * @param {{text: string, quote?: string, id?: string, wholeDocument?: boolean}} question
   * @param {Object} [options]
   * @param {Array} [options.previous] - Messages that come before the question.
   * @param {Element} [options.button] - Suggested question that was clicked; it becomes the heading.
   * @param {boolean} [options.isReuploading] - Uploads the PDF again first.
   * @param {boolean} [options.isLive] - Asks the server even if there is a saved answer.
   */
  const ask = async (
    { text, quote: about, id = crypto.randomUUID(), wholeDocument = false },
    { previous = messages, button, isReuploading = false, isLive = false } = {},
  ) => {
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;

    const answerId = crypto.randomUUID();
    const showQuestion = () => {
      setMessages([
        ...previous,
        // A question that is moved here, or asked again in the same place, doesn't rise in like a new one
        { id, role: 'user', text, quote: about, wholeDocument, isMoved: Boolean(button) || previous !== messages },
        { id: answerId, role: 'ai', text: '', sources: [], followUps: [], status: 'streaming', isReuploading },
      ]);
      setIsEditing(false);
      setSelection(null);
    };
    if (button) await withTransition(showQuestion, button, '.question');
    else showQuestion();
    follow();
    // The clicked button is gone now. Not on phones, where focus would open the keyboard
    if (isWideScreen()) textareaRef.current?.focus();

    const updateAnswer = (change) => setMessages((prev) =>
      prev.map((message) => (message.id === answerId ? { ...message, ...change(message) } : message)));

    try {
      const saved = isSample && !isLive && !about && await savedAnswer(text, previous.map((message) => message.text));
      if (saved) {
        await questionSettled();
        controller.signal.throwIfAborted();
        updateAnswer(() => ({ ...saved, status: 'done', isSaved: true }));
        return;
      }
      const session = isReuploading ? await onReupload(controller.signal) : sessionId;
      updateAnswer(() => ({ isReuploading: false }));
      const history = previous
        .filter((message) => message.text)
        .slice(-HISTORY_LENGTH)
        .map((message) => ({ role: message.role, content: fullText(message) }));
      await streamChat(
        { question: fullText({ text, quote: about }), session_id: session, history, whole_document: wholeDocument },
        controller.signal,
        (event) => {
          if (event.delta) updateAnswer((message) => ({ text: message.text + event.delta }));
          if (event.sources) updateAnswer(() => ({ sources: event.sources, followUps: event.follow_ups, search: event.search }));
        }
      );
      updateAnswer((message) => ({ status: message.text.trim() ? 'done' : 'error' })); // The model may reply with nothing
    } catch (error) {
      if (!controller.signal.aborted) console.error('Chat API error:', error);
      const status = error.isMissing ? 'missing' : 'error';
      updateAnswer(() => ({ status: controller.signal.aborted ? 'stopped' : status, notice: error.notice }));
    } finally {
      controllerRef.current = null;
    }
  };

  const submitInput = () => {
    const text = input.trim();
    if (!text || isAnswering) return;
    setInput('');
    setQuote(null);
    textareaRef.current.style.height = '';
    ask({ text, quote });
  };

  // Text was selected in the PDF. With a question it is asked right away, unless another answer is still arriving
  const askAbout = (selected, question) => {
    if (!isWideScreen()) setIsPanelOpen(false);
    if (question && !isAnswering) {
      ask({ text: question, quote: selected });
      return;
    }
    setQuote(selected);
    if (question) setInput(question);
    textareaRef.current.focus();
  };

  // Re-asks the last question, replacing its answer
  const retry = (options) => ask(messages.at(-2), { previous: messages.slice(0, -2), isLive: true, ...options });

  const askEdited = (text) => {
    const { id, text: original, quote: about } = messages.at(-2);
    if (text === original) retry();
    else ask({ text, id, quote: about }, { previous: messages.slice(0, -2) });
  };

  const requestAction = (action) => {
    if (action === 'change' && messages.length === 0) {
      onChangePdf();
      return;
    }
    setPendingAction(action);
    dialogRef.current.showModal();
  };

  const confirmAction = () => {
    dialogRef.current.close();
    if (pendingAction === 'change') {
      onChangePdf();
      return;
    }
    controllerRef.current?.abort();
    withTransition(() => {
      setMessages([]);
      setSelection(null);
      setIsEditing(false);
    });
    textareaRef.current.focus();
  };

  return (
    <div className={`workspace ${isPanelOpen ? 'has-panel' : ''}`}>
      <header className="topbar">
        <h1 className="pdf-name" title={pdfName}>{pdfName}</h1>
        <div className="topbar-actions">
          {messages.length > 0 && (
            <div className={`chat-actions ${isAnswering ? 'is-hidden' : ''}`} inert={isAnswering}>
              <button type="button" className="text-button" onClick={() => exportRef.current.showModal()}>Export</button>
              <button type="button" className="text-button" onClick={() => requestAction('clear')}>Clear chat</button>
            </div>
          )}
          <button type="button" className="text-button" onClick={() => requestAction('change')}>Change PDF</button>
        </div>
      </header>

      <main className="conversation">
        <div className="conversation-scroll" ref={scrollRef}>
          <div className="column" ref={contentRef}>
            {overview && (
              <section className="overview" aria-label="At a glance">
                <AnswerText
                  messageId="overview"
                  text={introduction[1].text}
                  sources={overview.sources}
                  opened={selection?.messageId === 'overview' ? selection : null}
                  onCite={handleCite}
                />
              </section>
            )}

            {messages.length === 0 && (
              <section className="starters">
                <h2>What do you want to know?</h2>
                {isSample && (
                  <p>This company is made up. The answers to these questions are saved, so they open right away. Your own questions are answered live.</p>
                )}
                <ul>
                  {[SUMMARY_QUESTION, ...(questions.length > 0 ? questions : GENERAL_QUESTIONS)].map((text) => (
                    <li key={text}>
                      <button
                        type="button"
                        onClick={(e) => ask({ text, wholeDocument: !questions.includes(text) }, { button: e.currentTarget })}
                      >
                        <span>{text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {messages.map((message, index) => {
              if (message.role === 'user' && isEditing && index === messages.length - 2) {
                return (
                  <QuestionEditor
                    key={message.id}
                    text={message.text}
                    onAsk={askEdited}
                    onCancel={() => { setIsEditing(false); editButtonRef.current?.focus(); }}
                  />
                );
              }
              if (message.role === 'user') {
                return (
                  <Fragment key={message.id}>
                    {message.quote && <p className="quote">“{message.quote}”</p>}
                    <h2 className={`question ${message.isMoved ? '' : 'is-new'}`}>{message.text}</h2>
                  </Fragment>
                );
              }
              return (
                <Answer
                  key={message.id}
                  message={message}
                  known={knownTo(message)}
                  isLast={index === messages.length - 1}
                  opened={selection?.messageId === message.id ? selection : null}
                  onCite={handleCite}
                  onRetry={() => retry()}
                  onReupload={file && (() => retry({ isReuploading: true }))}
                  onEdit={(button) => { editButtonRef.current = button; setIsEditing(true); }}
                  onAsk={(text, button) => ask({ text }, { button })}
                />
              );
            })}
          </div>
        </div>

        <p className="visually-hidden" role="status">{lastMessage?.status === 'done' ? 'Answer ready' : ''}</p>

        <form className="column composer" onSubmit={(e) => { e.preventDefault(); submitInput(); }}>
          <button
            type="button"
            className={`button to-latest ${isAway ? '' : 'is-hidden'}`}
            inert={!isAway}
            onClick={follow}
          >
            Go to latest
          </button>
          {quote && (
            <div className="composer-quote">
              <p className="quote">“{quote}”</p>
              <button type="button" className="text-button" onClick={() => { setQuote(null); textareaRef.current.focus(); }}>Remove</button>
            </div>
          )}
          <textarea
            ref={textareaRef}
            rows={1}
            aria-label="Your question"
            placeholder={quote ? 'Ask about this part' : 'Ask about this PDF'}
            value={input}
            onChange={(e) => { setInput(e.target.value); resizeTextarea(); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submitInput();
              }
            }}
            autoFocus={isWideScreen()}
          />
          {isAnswering ? (
            <button type="button" className="button" onClick={() => controllerRef.current?.abort()}><span key="stop" className="swap">Stop</span></button>
          ) : (
            <button type="submit" className="button" disabled={!input.trim()}><span key="ask" className="swap">Ask</span></button>
          )}
        </form>
      </main>

      <div className="passages-slot">
        <PassagesPanel
          file={file}
          question={shownQuestion}
          answer={shownAnswer}
          known={knownTo(shownAnswer)}
          selection={selection}
          onSelect={(passageId) => setSelection({ messageId: shownAnswer.id, passageId })}
          onAsk={askAbout}
          isSearching={isAnswering && !lastMessage.text && !lastMessage.isReuploading}
          isOpen={isPanelOpen}
          onClose={closePanel}
        />
      </div>
      <button
        type="button"
        className={`button show-panel ${isPanelOpen ? 'is-hidden' : ''}`}
        inert={isPanelOpen}
        onClick={() => setIsPanelOpen(true)}
      >
        Show PDF
      </button>

      <ExportDialog ref={exportRef} conversation={conversation} pdfName={pdfName} file={file} />

      <dialog ref={dialogRef} className="dialog" aria-labelledby="confirm-title">
        <h2 id="confirm-title">{pendingAction === 'change' ? 'Change PDF?' : 'Clear this chat?'}</h2>
        <p>Your questions and answers will be deleted. Export the chat first if you want to keep them.</p>
        <div className="dialog-actions">
          <button type="button" className="text-button" onClick={() => dialogRef.current.close()}>Keep chat</button>
          <button type="button" className="button" onClick={confirmAction}>
            {pendingAction === 'change' ? 'Change PDF' : 'Clear chat'}
          </button>
        </div>
      </dialog>
    </div>
  );
}
