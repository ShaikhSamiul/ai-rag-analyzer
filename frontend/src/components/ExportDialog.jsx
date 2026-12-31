import { useState } from 'react';
import { downloadChat, downloadHighlightedPdf } from '../lib/exportChat';

/**
 * Offers the chat as a copy of the PDF with highlights, or as text.
 *
 * @param {Object} props
 * @param {Object} props.ref - The dialog element, which the parent opens.
 * @param {Array} props.conversation - Questions and answers, including the overview.
 * @param {string} props.pdfName
 * @param {Blob|null} [props.file] - The PDF. Missing if the browser no longer has it.
 */
export default function ExportDialog({ ref, conversation, pdfName, file }) {
  const [status, setStatus] = useState(null); // 'working' | 'failed', for the PDF

  const exportPdf = async () => {
    setStatus('working');
    try {
      await downloadHighlightedPdf(file, conversation, pdfName);
      setStatus(null);
      ref.current?.close();
    } catch (error) {
      console.error('PDF could not be highlighted:', error);
      setStatus('failed');
    }
  };

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="export-title" onClose={() => setStatus(null)}>
      <h2 id="export-title">Export</h2>
      <ul className="export-choices">
        {file && (
          <li>
            <button type="button" disabled={status === 'working'} onClick={exportPdf}>
              <strong>{status === 'working' ? 'Marking the PDF…' : 'PDF with highlights'}</strong>
              A copy of the PDF with every cited sentence marked, and your questions and answers as comments
            </button>
            {status === 'failed' && <p className="error" role="alert">This PDF can’t be changed. Export the chat instead.</p>}
          </li>
        )}
        <li>
          <button type="button" onClick={() => { downloadChat(conversation, pdfName); ref.current.close(); }}>
            <strong>Chat as text</strong>
            Your questions, the answers and the sentences they cite, as a Markdown file
          </button>
        </li>
      </ul>
      <div className="dialog-actions">
        <button type="button" className="text-button" onClick={() => ref.current.close()}>Cancel</button>
      </div>
    </dialog>
  );
}
