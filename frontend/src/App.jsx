import { useEffect, useState } from 'react';
import './App.css';
import FileUpload from './components/FileUpload';
import ChatInterface from './components/ChatInterface';
import ErrorBoundary from './components/ErrorBoundary';
import ServerStatusBanner from './components/ServerStatusBanner';
import { deleteSession, uploadPdf } from './lib/api';
import { SAMPLE_ID } from './lib/sample';
import { clearSession, createSessionId, loadPdf, loadSession, removeOldPdfs, removePdf, saveSession, storePdf } from './lib/session';
import { findPage, pageInView, withTransition } from './lib/motion';

/**
 * Root component. Shows the upload screen until a PDF is ready, then the chat for that PDF.
 *
 * @returns {JSX.Element} The rendered App layout.
 */
export default function App() {
  // The PDF being discussed: { sessionId, name, overview, questions, messages }, or null before an upload.
  // The messages are those it was opened with
  const [pdf, setPdf] = useState(loadSession);
  // The PDF itself. Undefined while it is fetched after a reload, null if the browser no longer has it
  const [file, setFile] = useState();

  // After a reload, pick up where the tab left off
  useEffect(() => {
    const restored = loadSession();
    if (restored) loadPdf(restored).then(setFile);
    removeOldPdfs();
  }, []);

  // The question that was clicked, if there was one, becomes the heading, and the page moves into the viewer
  const handleReady = ({ file: uploaded, messages = [], ...details }, button) => {
    const { sessionId } = details;
    const ready = { ...details, messages, name: uploaded.name };
    saveSession(ready);
    if (sessionId !== SAMPLE_ID) storePdf(sessionId, uploaded);
    const { page } = document.querySelector('.sheet').dataset;
    withTransition(() => {
      setPdf(ready);
      setFile(uploaded);
    }, button, '.question', () => findPage(page));
  };

  const handleChangePdf = () => {
    if (pdf.sessionId !== SAMPLE_ID) deleteSession(pdf.sessionId);
    clearSession(pdf.sessionId);
    // The page in the viewer turns back into the sheet on the start screen, unless its top is scrolled out of view
    const page = pageInView()?.querySelector('.pdf-paper');
    if (page && page.getBoundingClientRect().top >= page.closest('.passages-body').getBoundingClientRect().top) {
      page.style.viewTransitionName = 'sheet';
    }
    withTransition(() => setPdf(null));
  };

  // Uploads the same PDF again after the server has deleted it. Resolves to the new session's id
  const handleReupload = async (signal) => {
    const sessionId = createSessionId();
    await uploadPdf(file, sessionId, signal);
    saveSession({ sessionId });
    storePdf(sessionId, file);
    removePdf(pdf.sessionId);
    setPdf({ ...pdf, sessionId });
    return sessionId;
  };

  return (
    <ErrorBoundary>
      <ServerStatusBanner isSampleOffered={!pdf} />
      {pdf ? (
        <ChatInterface
          sessionId={pdf.sessionId}
          pdfName={pdf.name}
          overview={pdf.overview}
          questions={pdf.questions}
          savedMessages={pdf.messages}
          file={file}
          onReupload={handleReupload}
          onChangePdf={handleChangePdf}
        />
      ) : (
        <FileUpload onReady={handleReady} />
      )}
    </ErrorBoundary>
  );
}
