import { useEffect, useState } from 'react';
import './App.css';
import FileUpload from './components/FileUpload';
import ChatInterface from './components/ChatInterface';
import ErrorBoundary from './components/ErrorBoundary';
import ServerStatusBanner from './components/ServerStatusBanner';
import { deleteSession, uploadPdf } from './lib/api';
import { SAMPLE_ID } from './lib/sample';
import { clearSession, createSessionId, loadPdf, loadSession, removeOldPdfs, removePdf, saveSession, storePdf } from './lib/session';
import { withTransition } from './lib/motion';

/**
 * Root component. Shows the upload screen until a PDF is ready, then the chat for that PDF.
 *
 * @returns {JSX.Element} The rendered App layout.
 */
export default function App() {
  // The PDF being discussed: { sessionId, name, overview, questions }, or null before an upload
  const [pdf, setPdf] = useState(loadSession);
  // The PDF itself. Undefined while it is fetched after a reload, null if the browser no longer has it
  const [file, setFile] = useState();

  // After a reload, pick up where the tab left off
  useEffect(() => {
    const restored = loadSession();
    if (restored) loadPdf(restored).then(setFile);
    removeOldPdfs();
  }, []);

  const handleReady = ({ file: uploaded, ...details }) => {
    const { sessionId } = details;
    const ready = { ...details, name: uploaded.name };
    saveSession({ ...ready, messages: [] });
    if (sessionId !== SAMPLE_ID) storePdf(sessionId, uploaded);
    withTransition(() => {
      setPdf(ready);
      setFile(uploaded);
    });
  };

  const handleChangePdf = () => {
    if (pdf.sessionId !== SAMPLE_ID) deleteSession(pdf.sessionId);
    clearSession(pdf.sessionId);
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
