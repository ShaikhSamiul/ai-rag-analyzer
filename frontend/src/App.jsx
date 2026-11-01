import { useState, useEffect } from 'react';
import './App.css';
import FileUploader from './components/FileUpload';
import ChatInterface from './components/ChatInterface';
import ErrorBoundary from './components/ErrorBoundary';

/**
 * Root application component for the AI Document Analyzer.
 * Manages the global state for document processing and orchestrates
 * the interaction between the file upload and chat interfaces.
 *
 * @returns {JSX.Element} The rendered App layout.
 */
export default function App() {
  // Tracks the lifecycle of the uploaded document to synchronize child components
  const [isFileProcessed, setIsFileProcessed] = useState(false);
  const [sessionId, setSessionId] = useState("");
  const [activeDocName, setActiveDocName] = useState("");
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [hasActiveChat, setHasActiveChat] = useState(false);

  // Global keyboard shortcut: Ctrl+B or Cmd+B to toggle sidebar focus mode
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsSidebarCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleProcessSuccess = (newSessionId, docName) => {
    setSessionId(newSessionId);
    if (docName) setActiveDocName(docName);
    setIsFileProcessed(true);
  };

  const handleReset = () => {
    setIsFileProcessed(false);
    setSessionId("");
    setActiveDocName("");
    setHasActiveChat(false);
  };

  return (
    <div className="app-container">
      {/* Top Application Bar — NotebookLM & Perplexity Research Shell */}
      <header className="app-topbar">
        <div className="topbar-left">
          <button
            type="button"
            className={`sidebar-toggle-btn ${isSidebarCollapsed ? 'collapsed' : ''}`}
            onClick={() => setIsSidebarCollapsed((prev) => !prev)}
            title={isSidebarCollapsed ? "Show Document Inspector (Ctrl+B)" : "Hide Document Inspector (Ctrl+B)"}
            aria-label={isSidebarCollapsed ? "Show Document Inspector" : "Hide Document Inspector"}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
              <line x1="9" y1="3" x2="9" y2="21"></line>
            </svg>
          </button>

          <div className="app-brand">
            <span className="brand-badge">RAG</span>
            <span className="brand-name">Document Workspace</span>
          </div>
          <span className="topbar-divider">/</span>
          <div className="doc-status-chip">
            <span className={`status-dot ${isFileProcessed ? 'ready' : 'idle'}`}></span>
            <span className="doc-status-text">
              {isFileProcessed ? (activeDocName || "Document Mounted") : "No Document Mounted"}
            </span>
          </div>
        </div>

        <div className="topbar-right">
          <span className="system-pill">Gemini 2.5 · Pinecone 3072D</span>
          {isFileProcessed && (
            <button 
              type="button" 
              className="topbar-reset-btn" 
              onClick={handleReset}
              title="Reset workspace session"
            >
              Reset Session
            </button>
          )}
        </div>
      </header>
      
      <main className={`main-content ${isSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
        <div className={`upload-rail-wrapper ${isSidebarCollapsed ? 'collapsed' : ''}`}>
          <ErrorBoundary>
            <FileUploader 
              isFileProcessed={isFileProcessed} 
              hasActiveChat={hasActiveChat}
              onProcessSuccess={handleProcessSuccess} 
              onReset={handleReset}
            />
          </ErrorBoundary>
        </div>

        <ErrorBoundary>
          <ChatInterface 
            isFileProcessed={isFileProcessed} 
            sessionId={sessionId}
            activeDocName={activeDocName}
            isSidebarCollapsed={isSidebarCollapsed}
            onToggleSidebar={() => setIsSidebarCollapsed((prev) => !prev)}
            onChatActivityChange={setHasActiveChat}
          />
        </ErrorBoundary>
      </main>
    </div>
  );
}
