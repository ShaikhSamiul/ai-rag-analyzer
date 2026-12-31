import { useState, useRef } from 'react';
import { flushSync } from 'react-dom';
import samplePage from '../assets/sample-page.webp';
import { deleteSession, uploadPdf } from '../lib/api';
import { openSample } from '../lib/sample';
import { createSessionId } from '../lib/session';

const MAX_FILE_SIZE_MB = 5;
const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;

const formatFileSize = (bytes) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

/**
 * Upload screen: a sheet of paper to drop a PDF onto.
 * Validates file type and size, then sends the document to the backend API straight away.
 *
 * @param {Object} props
 * @param {Function} props.onReady - Called with { sessionId, overview, questions, file } once the PDF can be questioned.
 * @returns {JSX.Element} The rendered FileUpload component.
 */
export default function FileUpload({ onReady }) {
  const [file, setFile] = useState(null);
  const [error, setError] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const inputRef = useRef(null);
  const chooseRef = useRef(null);
  const currentUploadRef = useRef(null); // Session id of the upload in progress; null once cancelled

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
    setFile(selected);
    upload(selected);
  };

  const upload = async (selected) => {
    const sessionId = createSessionId();
    currentUploadRef.current = sessionId;
    setIsUploading(true);
    setError(null);
    import('./PdfPages').catch(() => {}); // Have the page view ready when the chat opens
    try {
      const { overview, questions } = await uploadPdf(selected, sessionId);
      if (currentUploadRef.current === sessionId) onReady({ sessionId, overview, questions, file: selected });
      else deleteSession(sessionId); // Cancelled, but the server finishes reading a PDF once it has started
    } catch (err) {
      console.error('Upload error:', err);
      if (currentUploadRef.current !== sessionId) return;
      setError(err);
      setIsUploading(false);
    }
  };

  const trySample = async () => {
    setError(null);
    import('./PdfPages').catch(() => {});
    try {
      onReady(await openSample());
    } catch (err) {
      console.error('Sample error:', err);
      setError(new Error('The sample didn’t load. Check your connection and try again.'));
    }
  };

  const cancel = () => {
    currentUploadRef.current = null;
    flushSync(() => {
      setFile(null);
      setIsUploading(false);
    });
    chooseRef.current.focus();
  };

  return (
    <main
      className="upload"
      onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setIsDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setIsDragging(false); selectFile(e.dataTransfer.files[0]); }}
    >
      <div className="upload-intro">
        <h1>Ask questions about a PDF</h1>
        <p>
          Each answer shows <mark>the exact sentences behind it</mark>, so you can check it against the document.
        </p>
      </div>

      <div className={`sheet ${isDragging ? 'is-dragging' : ''}`} aria-busy={isUploading}>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf"
          hidden
          onChange={(e) => { selectFile(e.target.files[0]); e.target.value = ''; }}
        />

        {!file && (
          <>
            <p className="sheet-title">
              <span className="drop-hint">Drop a PDF here</span>
              <span className="touch-hint">Add your PDF</span>
            </p>
            <button ref={chooseRef} type="button" className="button" onClick={() => inputRef.current.click()}>
              Choose PDF
            </button>
            <p className="sheet-limits">Up to {MAX_FILE_SIZE_MB} MB and about 30 pages. Scanned pages can’t be read.</p>
            <p className="sheet-limits">
              Don’t upload anything private. Google may use the text to improve its products, and people may read it.
            </p>
          </>
        )}

        {file && (
          <>
            <p key={file.name} className="sheet-title pdf-name">{file.name}</p>
            {isUploading ? (
              <>
                <p className="sheet-note" role="status">Reading your PDF…</p>
                <div className="reading-lines" aria-hidden="true">
                  <span /><span /><span /><span /><span />
                </div>
                <button type="button" className="text-button" onClick={cancel}>Cancel</button>
              </>
            ) : (
              <>
                <p className="sheet-note">{formatFileSize(file.size)}</p>
                <div className="sheet-actions">
                  {!error?.isFinal && (
                    <button type="button" className="button" onClick={() => upload(file)}>Try again</button>
                  )}
                  <button
                    type="button"
                    className={error?.isFinal ? 'button' : 'text-button'}
                    onClick={() => inputRef.current.click()}
                  >
                    Choose another PDF
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {error && <p className="error" role="alert">{error.message}</p>}

        {!isUploading && (
          <button type="button" className="sample" onClick={trySample}>
            <img src={samplePage} alt="" width="248" height="351" />
            <span>
              <strong>Try a sample PDF</strong>
              A made-up company’s staff handbook
            </span>
          </button>
        )}
      </div>
    </main>
  );
}
