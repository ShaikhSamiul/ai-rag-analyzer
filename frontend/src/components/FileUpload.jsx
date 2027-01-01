import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import samplePage from '../assets/sample-page.webp';
import { deleteSession, uploadPdf } from '../lib/api';
import { prefersReducedMotion, withTransition } from '../lib/motion';
import { EXAMPLE_PAGE, EXAMPLES, loadSample, openSample } from '../lib/sample';
import { createSessionId } from '../lib/session';

const MAX_FILE_SIZE_MB = 5;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

const TOUR_STEP = 2600; // How long each answer is shown before the next one

let isFirstScreen = true; // The sheet slides in and shows the answers when the page opens, but not after a chat

const formatFileSize = (bytes) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

// Draws PDFs, which takes a lot of code, so it comes after the rest of the screen
const SheetPage = lazy(() => import('./SheetPage').catch((error) => {
  console.error('PDF viewer failed to load:', error);
  return { default: () => null };
}));

/**
 * Start screen: a sample PDF to ask about, and the choice of an own one. The sheet shows the page that
 * answers a question about the sample, or the first page of the own PDF while the server reads it.
 * Validates file type and size, then sends the document to the backend API straight away.
 *
 * @param {Object} props
 * @param {Function} props.onReady - Called with { sessionId, overview, questions, file, messages } once the PDF can be
 *   questioned, and with the question that was clicked if it is the sample.
 * @returns {JSX.Element} The rendered FileUpload component.
 */
export default function FileUpload({ onReady }) {
  const [sample, setSample] = useState(null);
  const [example, setExample] = useState(EXAMPLES[0]); // The question whose answer is marked on the sheet
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef(null);
  const chooseRef = useRef(null);
  const currentUploadRef = useRef(null); // Session id of the upload in progress; null once cancelled
  // On a touch screen no question can be pointed at, so the picture of the page is enough
  const [canPoint] = useState(() => window.matchMedia('(hover: hover)').matches);
  const [isArriving] = useState(isFirstScreen);
  const [isTouring, setIsTouring] = useState(isFirstScreen && !prefersReducedMotion());
  const [isPageShown, setIsPageShown] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    loadSample()
      .then((loaded) => {
        if (isCurrent) setSample(loaded);
        if (canPoint) return import('./PdfPages'); // Have the page view ready when the chat opens
      })
      .catch((err) => console.error('Sample error:', err));
    return () => { isCurrent = false; };
  }, [canPoint]);

  useEffect(() => { isFirstScreen = false; }, []);

  // Marks the answer to each question once, so the page shows what it does before anyone points at it
  useEffect(() => {
    if (!isTouring || !isPageShown) return;
    let step = 0;
    const timer = setInterval(() => {
      step += 1;
      setExample(EXAMPLES[step % EXAMPLES.length]);
      if (step === EXAMPLES.length) setIsTouring(false);
    }, TOUR_STEP);
    return () => clearInterval(timer);
  }, [isTouring, isPageShown]);

  const pointAt = (question) => {
    setIsTouring(false);
    setExample(question);
  };

  const selectFile = (selected) => {
    if (!selected || isUploading) return;
    setFile(null);
    if (selected.type !== 'application/pdf') {
      setError(new Error('That file is not a PDF. Choose a PDF instead.'));
      return;
    }
    if (selected.size > MAX_FILE_SIZE_BYTES) {
      setError(new Error(`That PDF is ${formatFileSize(selected.size)}. The limit is ${MAX_FILE_SIZE_MB} MB.`));
      return;
    }
    upload(selected);
  };

  const upload = async (selected) => {
    const sessionId = createSessionId();
    currentUploadRef.current = sessionId;
    withTransition(() => {
      setFile(selected);
      setIsUploading(true);
      setError(null);
    });
    try {
      const { overview, questions } = await uploadPdf(selected, sessionId);
      if (currentUploadRef.current === sessionId) onReady({ sessionId, overview, questions, file: selected });
      else deleteSession(sessionId); // Cancelled, but the server finishes reading a PDF once it has started
    } catch (err) {
      console.error('Upload error:', err);
      if (currentUploadRef.current === sessionId) stopReading(err);
    }
  };

  /** Back to the start, with an error if there was one. */
  const stopReading = async (err = null) => {
    currentUploadRef.current = null;
    await withTransition(() => {
      setIsUploading(false);
      setError(err);
    });
    chooseRef.current?.focus();
  };

  const openExample = async (question, button) => {
    setError(null);
    try {
      onReady(await openSample(question), button);
    } catch (err) {
      console.error('Sample error:', err);
      setError(new Error('The sample didn’t load. Check your connection and try again.'));
    }
  };

  const canRetry = file && error && !error.isFinal;

  return (
    <main
      className="upload"
      onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setIsDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setIsDragging(false); selectFile(e.dataTransfer.files[0]); }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf"
        hidden
        onChange={(e) => { selectFile(e.target.files[0]); e.target.value = ''; }}
      />

      {isUploading ? (
        <div className="upload-intro">
          <h1 className="pdf-name">{file.name}</h1>
          <p role="status"><span className="searching">Reading your PDF…</span></p>
          <button type="button" className="text-button" onClick={() => stopReading()}>Cancel</button>
        </div>
      ) : (
        <div className="upload-intro">
          <h1>Ask questions about a PDF</h1>
          <p>
            Each answer shows <mark>the exact sentences behind it</mark>, so you can check it against the document.
          </p>

          <section className="examples">
            <h2>Try it with a made-up company’s staff handbook</h2>
            <ul>
              {EXAMPLES.map((question) => (
                <li key={question}>
                  <button
                    type="button"
                    className={question === example ? 'is-shown' : ''}
                    onPointerEnter={() => pointAt(question)}
                    onFocus={() => pointAt(question)}
                    onClick={(e) => openExample(question, e.currentTarget)}
                  >
                    <span>{question}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="own">
            <h2>Or use your own</h2>
            {error && <p className="error" role="alert">{error.message}</p>}
            <div className="own-actions">
              {canRetry && <button type="button" className="button" onClick={() => upload(file)}>Try again</button>}
              <button
                ref={chooseRef}
                type="button"
                className={canRetry ? 'text-button' : 'button'}
                onClick={() => inputRef.current.click()}
              >
                {canRetry ? 'Choose another PDF' : 'Choose PDF'}
              </button>
              {!canRetry && <span className="drop-hint">or drop it anywhere</span>}
            </div>
            <p className="limits">
              Up to {MAX_FILE_SIZE_MB} MB and about 30 pages. Scanned pages can’t be read. Don’t upload anything private:
              Google may use the text to improve its products, and people may read it.
            </p>
          </section>
        </div>
      )}

      {/* For the mouse, a click on the sample's page does the same as the question it answers */}
      <div className="sheet-space">
        <div
          className={`sheet ${isDragging ? 'is-dragging' : ''} ${isUploading ? '' : 'is-sample'} ${isArriving ? 'is-arriving' : ''}`}
          data-page={isUploading ? 1 : EXAMPLE_PAGE}
          aria-hidden="true"
          onClick={isUploading ? undefined : () => openExample(example)}
        >
          {!isUploading && <img src={samplePage} alt="" width="800" height="1132" />}
          <div inert>
            <Suspense>
              {isUploading && <SheetPage key="own" file={file} number={1} />}
              {!isUploading && sample && canPoint && (
                <SheetPage
                  key="sample"
                  file={sample.file}
                  number={EXAMPLE_PAGE}
                  sources={sample.answers[example].sources}
                  onShow={setIsPageShown}
                />
              )}
            </Suspense>
          </div>
        </div>
      </div>
    </main>
  );
}
