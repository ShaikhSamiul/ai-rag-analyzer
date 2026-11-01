import { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';

const STARTER_DECK = [
    {
        id: 'summary',
        title: 'Executive Summary',
        tag: 'Overview',
        prompt: 'Provide an executive summary of this document highlighting the main purpose, key findings, and final conclusions.',
        desc: 'High-level synthesis of primary topics and takeaways.',
        icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
            </svg>
        )
    },
    {
        id: 'metrics',
        title: 'Key Data & Metrics',
        tag: 'Numbers',
        prompt: 'Extract all important numerical data, statistics, percentages, dates, and metrics mentioned in the text.',
        desc: 'Isolate financial data, dates, and tabular facts.',
        icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="20" x2="18" y2="10"></line>
                <line x1="12" y1="20" x2="12" y2="4"></line>
                <line x1="6" y1="20" x2="6" y2="14"></line>
            </svg>
        )
    },
    {
        id: 'analysis',
        title: 'Assumptions & Risks',
        tag: 'Analysis',
        prompt: 'Identify any potential risks, caveats, limitations, or unstated assumptions in this document.',
        desc: 'Uncover hidden risks, conditions, and critical dependencies.',
        icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="12 2 2 22 22 22"></polygon>
                <line x1="12" y1="9" x2="12" y2="13"></line>
                <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
        )
    },
    {
        id: 'actions',
        title: 'Action Items & Next Steps',
        tag: 'Directives',
        prompt: 'What actionable recommendations, milestones, decisions, or next steps are outlined in this document?',
        desc: 'Turn documentation into actionable milestones.',
        icon: (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 11 12 14 22 4"></polyline>
                <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>
            </svg>
        )
    }
];

const QUICK_CHIPS = [
    { label: "Summarize", prompt: "Summarize the key findings in 3 bullet points." },
    { label: "Main Risks", prompt: "What are the most significant risks or warnings mentioned?" },
    { label: "Key Entities", prompt: "Who are the key organizations, people, or entities involved?" },
];

/**
 * Custom wrapper for markdown code blocks with one-click copy functionality.
 */
function CodeBlockWrapper({ children, ...props }) {
    const [copied, setCopied] = useState(false);

    const handleCopy = () => {
        const extractText = (elem) => {
            if (!elem) return '';
            if (typeof elem === 'string') return elem;
            if (Array.isArray(elem)) return elem.map(extractText).join('');
            if (elem.props?.children) return extractText(elem.props.children);
            return '';
        };

        const codeContent = extractText(children).trim();
        if (codeContent) {
            navigator.clipboard.writeText(codeContent);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }
    };

    return (
        <div className="code-block-wrapper">
            <button
                type="button"
                className="code-copy-btn"
                onClick={handleCopy}
                title="Copy code to clipboard"
                aria-label="Copy code to clipboard"
            >
                {copied ? (
                    <>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12"></polyline>
                        </svg>
                        <span className="copied-label">Copied</span>
                    </>
                ) : (
                    <>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                        </svg>
                        <span>Copy</span>
                    </>
                )}
            </button>
            <pre {...props}>{children}</pre>
        </div>
    );
}

/**
 * Transforms bracketed citation numbers (e.g. [1], [2]) in text into markdown anchor links,
 * while leaving code fences and inline backtick code intact.
 */
function formatTextWithCitations(rawText) {
    if (!rawText) return '';
    const parts = rawText.split(/(```[\s\S]*?```|`[^`]*`)/g);
    return parts.map((part, idx) => {
        if (idx % 2 === 1) return part;
        return part.replace(/(?<=\s|^|[.,;)])\[([1-9]\d*)\]/g, '[$1](#cite-$1)');
    }).join('');
}

/**
 * Component for handling the conversational AI research canvas.
 *
 * @param {Object} props
 * @param {boolean} props.isFileProcessed - Determines if chat is active.
 * @param {string} props.sessionId - Active session ID matching the Pinecone namespace.
 * @param {string} [props.activeDocName] - Active document name being analyzed.
 * @param {boolean} [props.isSidebarCollapsed] - Focus mode state of the layout.
 * @param {Function} [props.onToggleSidebar] - Callback to toggle the document inspector rail.
 * @param {Function} [props.onChatActivityChange] - Callback notifying when active conversation messages exist.
 * @returns {JSX.Element} The rendered ChatInterface component.
 */
export default function ChatInterface({ 
    isFileProcessed, 
    sessionId, 
    activeDocName, 
    isSidebarCollapsed, 
    onToggleSidebar,
    onChatActivityChange 
}) {
    const [messages, setMessages] = useState([]);
    const [input, setInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isStreaming, setIsStreaming] = useState(false);
    const [copiedIndex, setCopiedIndex] = useState(null);
    const [showScrollBottom, setShowScrollBottom] = useState(false);
    const [highlightedChunkKey, setHighlightedChunkKey] = useState(null);
    const [openAccordions, setOpenAccordions] = useState({});

    // References
    const messagesEndRef = useRef(null);
    const chatWindowRef = useRef(null);
    const textareaRef = useRef(null);
    const streamIntervalRef = useRef(null);
    const abortControllerRef = useRef(null);
    const currentStreamingMessageRef = useRef(null);
    const isUserScrolledUpRef = useRef(false);

    // Track scroll position to conditionally show "Scroll to Latest" button
    const handleScroll = () => {
        const el = chatWindowRef.current;
        if (!el) return;
        const isScrolledUp = el.scrollHeight - el.scrollTop - el.clientHeight > 120;
        setShowScrollBottom(isScrolledUp);
        isUserScrolledUpRef.current = isScrolledUp;
    };

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        setShowScrollBottom(false);
        isUserScrolledUpRef.current = false;
    };

    // Auto-scroll on new messages or streaming updates unless user manually scrolled up
    useEffect(() => {
        if (!isUserScrolledUpRef.current) {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }
    }, [messages, isLoading, isStreaming]);

    // Synchronize active chat state with parent for document-switch confirmation
    useEffect(() => {
        if (onChatActivityChange) {
            onChatActivityChange(messages.length > 0);
        }
    }, [messages, onChatActivityChange]);

    // Global keyboard shortcut: "/" or "Ctrl+K" / "Cmd+K" to focus chat textarea
    useEffect(() => {
        const handleGlobalKeyDown = (e) => {
            if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                const activeTag = document.activeElement?.tagName?.toLowerCase();
                if (activeTag !== 'input' && activeTag !== 'textarea' && !document.activeElement?.isContentEditable) {
                    e.preventDefault();
                    textareaRef.current?.focus();
                }
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                textareaRef.current?.focus();
            }
        };

        window.addEventListener('keydown', handleGlobalKeyDown);
        return () => window.removeEventListener('keydown', handleGlobalKeyDown);
    }, []);

    // Clean up active streaming interval and pending request on unmount
    useEffect(() => {
        return () => {
            if (streamIntervalRef.current) clearInterval(streamIntervalRef.current);
            if (abortControllerRef.current) abortControllerRef.current.abort();
        };
    }, []);

    // Reset conversation if document is removed or new session begins
    useEffect(() => {
        if (!isFileProcessed) {
            if (streamIntervalRef.current) clearInterval(streamIntervalRef.current);
            if (abortControllerRef.current) abortControllerRef.current.abort();
            setMessages([]);
            setInput('');
            setIsLoading(false);
            setIsStreaming(false);
            setShowScrollBottom(false);
            isUserScrolledUpRef.current = false;
            setOpenAccordions({});
            setHighlightedChunkKey(null);
            currentStreamingMessageRef.current = null;
            if (textareaRef.current) {
                textareaRef.current.style.height = 'auto';
                textareaRef.current.style.overflowY = 'hidden';
            }
        }
    }, [isFileProcessed, sessionId]);

    // Auto-adjust textarea height on input change and manage overflow without scrollbar
    const handleInputChange = (e) => {
        setInput(e.target.value);
        adjustTextareaHeight();
    };

    const adjustTextareaHeight = () => {
        const textarea = textareaRef.current;
        if (textarea) {
            textarea.style.height = 'auto';
            const newHeight = Math.min(textarea.scrollHeight, 120);
            textarea.style.height = `${newHeight}px`;
            textarea.style.overflowY = textarea.scrollHeight > 120 ? 'auto' : 'hidden';
        }
    };

    /**
     * Halts response streaming immediately and captures current text permanently.
     */
    const handleStopStreaming = () => {
        // 1. Immediately abort in-flight fetch if still waiting for backend response
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }

        // 2. Clear streaming typewriter interval if currently running
        if (streamIntervalRef.current) {
            clearInterval(streamIntervalRef.current);
            streamIntervalRef.current = null;
        }

        // 3. Finalize current AI message with whatever was streamed so far
        setMessages((prev) => {
            if (prev.length === 0) return prev;
            const next = [...prev];
            const lastIndex = next.length - 1;
            const last = next[lastIndex];

            if (last && last.role === 'ai') {
                const textSoFar = currentStreamingMessageRef.current?.streamedText || last.text || '';
                const sources = currentStreamingMessageRef.current?.sources || last.sources || [];
                const followUps = currentStreamingMessageRef.current?.followUps || [];

                next[lastIndex] = {
                    ...last,
                    text: textSoFar || "*(Generation stopped)*",
                    streaming: false,
                    sources,
                    followUps,
                };
            }
            return next;
        });

        currentStreamingMessageRef.current = null;
        setIsLoading(false);
        setIsStreaming(false);
    };

    /**
     * Executes query and initiates typewriter streaming simulation of the response.
     */
    const sendQuestion = async (queryText) => {
        const text = (queryText || input).trim();
        if (!text || isLoading || isStreaming || !isFileProcessed) return;

        // Clean up any lingering stream interval or prior network request
        if (streamIntervalRef.current) {
            clearInterval(streamIntervalRef.current);
            streamIntervalRef.current = null;
        }
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }

        const controller = new AbortController();
        abortControllerRef.current = controller;

        // Optimistically update UI with user message
        const userMessage = { id: `user-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`, role: 'user', text };
        setMessages((prev) => [...prev, userMessage]);
        setInput('');
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            textareaRef.current.style.overflowY = 'hidden';
        }
        setIsLoading(true);
        setIsStreaming(false);
        isUserScrolledUpRef.current = false;

        try {
            const response = await fetch(`${import.meta.env.VITE_API_BASE_URL}/chat`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ question: userMessage.text, session_id: sessionId }),
                signal: controller.signal
            });

            if (!response.ok) throw new Error("Failed to retrieve an answer from the AI service.");

            const data = await response.json();
            if (controller.signal.aborted) return;

            const fullAnswer = data.answer || "I could not find an answer in the document.";
            const sources = Array.isArray(data.sources) ? data.sources : [];
            const followUps = Array.isArray(data.follow_ups) ? data.follow_ups : [];

            // Switch from loading spinner to typewriter stream
            setIsLoading(false);
            setIsStreaming(true);

            // Tokenize text preserving whitespace and newlines for natural pacing
            const chunks = fullAnswer.split(/(\s+)/);
            let streamedText = '';
            let chunkIdx = 0;

            // Cache streaming payload for handleStopStreaming
            currentStreamingMessageRef.current = {
                fullAnswer,
                sources,
                followUps,
                streamedText: ''
            };

            // Append empty placeholder AI message with stable unique key
            const aiMessageId = `ai-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
            setMessages((prev) => [...prev, {
                id: aiMessageId,
                role: 'ai',
                text: '',
                streaming: true,
                sources: sources,
                followUps: [],
                feedback: null
            }]);

            streamIntervalRef.current = setInterval(() => {
                if (chunkIdx < chunks.length) {
                    streamedText += chunks[chunkIdx];
                    chunkIdx++;
                    if (currentStreamingMessageRef.current) {
                        currentStreamingMessageRef.current.streamedText = streamedText;
                    }
                    setMessages((prev) => {
                        if (prev.length === 0) return prev;
                        const next = [...prev];
                        const lastIndex = next.length - 1;
                        next[lastIndex] = {
                            ...next[lastIndex],
                            role: 'ai',
                            text: streamedText,
                            streaming: true,
                            sources: sources,
                            followUps: [],
                            feedback: null,
                        };
                        return next;
                    });
                } else {
                    // Streaming complete: attach full text, context sources, and follow-up prompts
                    clearInterval(streamIntervalRef.current);
                    streamIntervalRef.current = null;
                    currentStreamingMessageRef.current = null;
                    abortControllerRef.current = null;
                    setIsStreaming(false);
                    setMessages((prev) => {
                        if (prev.length === 0) return prev;
                        const next = [...prev];
                        const lastIndex = next.length - 1;
                        next[lastIndex] = {
                            ...next[lastIndex],
                            role: 'ai',
                            text: fullAnswer,
                            sources: sources,
                            followUps: followUps,
                            feedback: null,
                            streaming: false,
                        };
                        return next;
                    });
                }
            }, 18); // 18ms per token gives crisp, smooth high-speed streaming

        } catch (error) {
            if (error.name === 'AbortError' || controller.signal.aborted) {
                // User intentionally halted the request; cleanly restore states without banner
                setIsLoading(false);
                setIsStreaming(false);
                return;
            }
            console.error("Chat API error:", error);
            setIsLoading(false);
            setIsStreaming(false);
            const errorMessage = { role: 'ai', text: "Sorry, I encountered an error while processing your request. Please try again." };
            setMessages((prev) => [...prev, errorMessage]);
        } finally {
            if (abortControllerRef.current === controller) {
                abortControllerRef.current = null;
            }
        }
    };

    /**
     * Re-runs the previous user prompt to generate a new AI answer.
     */
    const handleRegenerate = (aiIndex) => {
        if (isLoading || isStreaming) return;
        const prevUserMsg = messages[aiIndex - 1];
        if (prevUserMsg && prevUserMsg.role === 'user') {
            sendQuestion(prevUserMsg.text);
        }
    };

    /**
     * Toggles the open/closed state of the grounding context drawer.
     */
    const toggleAccordion = (msgIndex) => {
        setOpenAccordions((prev) => ({
            ...prev,
            [msgIndex]: !prev[msgIndex]
        }));
    };

    /**
     * Focuses and highlights a specific grounding chunk in the evidence accordion.
     */
    const handleCitationClick = (msgIndex, sourceId) => {
        const chunkKey = `${msgIndex}-${sourceId}`;
        setOpenAccordions((prev) => ({ ...prev, [msgIndex]: true }));
        
        // Reset first to reliably re-trigger the CSS highlight flash animation if clicked again
        setHighlightedChunkKey(null);
        requestAnimationFrame(() => {
            setHighlightedChunkKey(chunkKey);
        });

        setTimeout(() => {
            const el = document.getElementById(`chunk-${chunkKey}`);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        }, 180);

        setTimeout(() => {
            setHighlightedChunkKey((current) => current === chunkKey ? null : current);
        }, 2800);
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendQuestion();
        }
    };

    const handleCopy = (text, index) => {
        navigator.clipboard.writeText(text);
        setCopiedIndex(index);
        setTimeout(() => setCopiedIndex(null), 2000);
    };

    // Message feedback toggling (thumbs up / thumbs down)
    const handleFeedback = (index, type) => {
        setMessages((prev) => {
            const next = [...prev];
            const current = next[index]?.feedback;
            next[index] = {
                ...next[index],
                feedback: current === type ? null : type
            };
            return next;
        });
    };

    const handleClearChat = () => {
        if (streamIntervalRef.current) {
            clearInterval(streamIntervalRef.current);
            streamIntervalRef.current = null;
        }
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        currentStreamingMessageRef.current = null;
        setMessages([]);
        setInput('');
        setIsLoading(false);
        setIsStreaming(false);
        setShowScrollBottom(false);
        isUserScrolledUpRef.current = false;
        setOpenAccordions({});
        setHighlightedChunkKey(null);
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            textareaRef.current.style.overflowY = 'hidden';
        }
    };

    /**
     * Exports the active conversation and grounding sources as a structured Markdown file.
     */
    const handleExportChat = () => {
        if (messages.length === 0) return;
        const title = activeDocName ? activeDocName.replace(/\.pdf$/i, '') : 'Document';
        const timestamp = new Date().toLocaleString();
        
        let md = `# RAG Document Analysis: ${title}\n\n`;
        md += `- **Export Date:** ${timestamp}\n`;
        md += `- **Total Exchanges:** ${Math.ceil(messages.length / 2)}\n\n`;
        md += `---\n\n`;
        
        messages.forEach((msg) => {
            if (msg.role === 'user') {
                md += `### User Query\n\n${msg.text}\n\n`;
            } else {
                const words = msg.text.trim().split(/\s+/).filter(Boolean).length;
                md += `### Gemini AI Synthesis\n\n`;
                md += `*Metrics: ${words} words · ${msg.sources?.length || 0} Grounding Sources*\n\n`;
                md += `${msg.text}\n\n`;
                if (msg.sources && msg.sources.length > 0) {
                    md += `#### Grounding Context Sources\n\n`;
                    msg.sources.forEach((s, sIdx) => {
                        const sId = s.id || (sIdx + 1);
                        md += `> **[Source Chunk #${sId}]** (${s.content.length} chars)\n> ${s.content.replace(/\n/g, '\n> ')}\n>\n`;
                    });
                    md += `\n`;
                }
                if (msg.followUps && msg.followUps.length > 0) {
                    md += `#### Suggested Follow-ups\n\n`;
                    msg.followUps.forEach((q) => {
                        md += `- ${q}\n`;
                    });
                    md += `\n`;
                }
                md += `---\n\n`;
            }
        });

        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        const safeDocName = title.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
        link.download = `${safeDocName}_analysis.md`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    return (
        <div className="chat-section">
            <div className="panel-header">
                <div className="panel-title-group">
                    {isSidebarCollapsed && (
                        <button
                            type="button"
                            className="uncollapse-sidebar-btn"
                            onClick={onToggleSidebar}
                            title="Show Document Inspector (Ctrl+B)"
                            aria-label="Expand sidebar"
                        >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                                <line x1="9" y1="3" x2="9" y2="21"></line>
                            </svg>
                            <span>Inspector</span>
                        </button>
                    )}
                    <div className="panel-title">
                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                        </svg>
                        <span>Conversation & Research</span>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    {messages.length > 0 && !isLoading && !isStreaming && (
                        <>
                            <button
                                type="button"
                                className="chat-action-btn"
                                onClick={handleExportChat}
                                title="Export conversation as Markdown"
                            >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                                    <polyline points="7 10 12 15 17 10"></polyline>
                                    <line x1="12" y1="15" x2="12" y2="3"></line>
                                </svg>
                                <span>Export</span>
                            </button>
                            <button
                                type="button"
                                className="chat-action-btn danger-hover"
                                onClick={handleClearChat}
                                title="Clear conversation history"
                            >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="3 6 5 6 21 6"></polyline>
                                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                                </svg>
                                <span>Clear</span>
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Active Document Context Pill */}
            {isFileProcessed && activeDocName && (
                <div className="active-doc-banner">
                    <span className="active-doc-dot"></span>
                    <span className="active-doc-label">Active Document:</span>
                    <span className="active-doc-name" title={activeDocName}>{activeDocName}</span>
                </div>
            )}
            
            {/* Chat Window Container */}
            <div className="chat-window-container">
                <div className="chat-window" ref={chatWindowRef} onScroll={handleScroll}>
                    {messages.length === 0 ? (
                        <div className="chat-empty-state">
                            {!isFileProcessed ? (
                                <div className="empty-unmounted-box">
                                    <div className="chat-empty-icon">
                                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                            <circle cx="12" cy="12" r="10"></circle>
                                            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
                                            <line x1="12" y1="17" x2="12.01" y2="17"></line>
                                        </svg>
                                    </div>
                                    <p>Upload and process a PDF on the left to start exploring its contents with grounded vector citations.</p>
                                </div>
                            ) : (
                                /* Rich Categorized Starter Deck (Perplexity / NotebookLM style) */
                                <div className="starter-deck-container">
                                    <div className="starter-deck-header">
                                        <h3>Document Ready for Inquiry</h3>
                                        <p>Select an analytical perspective below or type your own question in the command dock.</p>
                                    </div>
                                    <div className="starter-deck-grid">
                                        {STARTER_DECK.map((card) => (
                                            <button
                                                key={card.id}
                                                type="button"
                                                className="starter-card"
                                                onClick={() => sendQuestion(card.prompt)}
                                                disabled={isLoading || isStreaming}
                                            >
                                                <div className="starter-card-top">
                                                    <span className="starter-card-icon">{card.icon}</span>
                                                    <span className="starter-card-tag">{card.tag}</span>
                                                </div>
                                                <h4 className="starter-card-title">{card.title}</h4>
                                                <p className="starter-card-desc">{card.desc}</p>
                                                <span className="starter-card-action">
                                                    <span>Explore</span>
                                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                        <line x1="5" y1="12" x2="19" y2="12"></line>
                                                        <polyline points="12 5 19 12 12 19"></polyline>
                                                    </svg>
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : (
                        messages.map((msg, index) => (
                            <div key={msg.id || index} className={`message-row ${msg.role}`}>
                                {msg.role === 'ai' && (
                                    <div className="avatar-badge" title="Gemini AI">
                                        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                                            <path d="M12 1C12 7.075 16.925 12 23 12C16.925 12 12 16.925 12 23C12 16.925 7.075 12 1 12C7.075 12 12 7.075 12 1Z" />
                                        </svg>
                                    </div>
                                )}

                                <div id={msg.role === 'ai' ? `ai-bubble-${index}` : undefined} className={`message-bubble ${msg.role}`}>
                                    {msg.role === 'ai' ? (
                                        <>
                                            <div className="markdown-body">
                                                <ReactMarkdown
                                                    components={{
                                                        a: ({ href, children, ...props }) => {
                                                            if (href && href.startsWith('#cite-')) {
                                                                const citeNum = parseInt(href.replace('#cite-', ''), 10);
                                                                return (
                                                                    <button
                                                                        type="button"
                                                                        className="inline-citation-badge"
                                                                        onClick={(e) => {
                                                                            e.preventDefault();
                                                                            handleCitationClick(index, citeNum);
                                                                        }}
                                                                        title={`Jump to Source Excerpt [${citeNum}]`}
                                                                    >
                                                                        [{citeNum}]
                                                                    </button>
                                                                );
                                                            }
                                                            return <a href={href} target="_blank" rel="noopener noreferrer" {...props}>{children}</a>;
                                                        },
                                                        pre: CodeBlockWrapper,
                                                    }}
                                                >
                                                    {formatTextWithCitations(msg.text || " ")}
                                                </ReactMarkdown>
                                                {msg.streaming && <span className="streaming-cursor">▋</span>}
                                            </div>

                                            {/* Interactive Grounding Citation Pills Bar */}
                                            {!msg.streaming && msg.sources && msg.sources.length > 0 && (
                                                <div className="citation-pills-bar">
                                                    <span className="citation-pills-label">
                                                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                                            <polyline points="14 2 14 8 20 8"></polyline>
                                                        </svg>
                                                        <span>Sources:</span>
                                                    </span>
                                                    <div className="citation-pills-list">
                                                        {msg.sources.map((src, sIdx) => {
                                                            const chunkId = src?.id ?? (sIdx + 1);
                                                            const chunkKey = `${index}-${chunkId}`;
                                                            const isHighlighted = highlightedChunkKey === chunkKey;
                                                            return (
                                                                <button
                                                                    key={chunkKey}
                                                                    type="button"
                                                                    className={`citation-pill-btn ${isHighlighted ? 'highlighted' : ''}`}
                                                                    onClick={() => handleCitationClick(index, chunkId)}
                                                                    title="Click to view and highlight source excerpt"
                                                                >
                                                                    <span className="pill-idx">[{sIdx + 1}]</span>
                                                                    <span className="pill-chunk-num">Chunk #{chunkId}</span>
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            )}

                                            {/* Grounding Source Context Accordion (Clickable Drawer) */}
                                            {!msg.streaming && msg.sources && msg.sources.length > 0 && (
                                                <div className="source-accordion">
                                                    <button
                                                        type="button"
                                                        className="source-summary"
                                                        onClick={() => toggleAccordion(index)}
                                                        aria-expanded={!!openAccordions[index]}
                                                    >
                                                        <span className="source-summary-left">
                                                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                                                                <polyline points="14 2 14 8 20 8"></polyline>
                                                                <line x1="16" y1="13" x2="8" y2="13"></line>
                                                                <line x1="16" y1="17" x2="8" y2="17"></line>
                                                                <polyline points="10 9 9 9 8 9"></polyline>
                                                            </svg>
                                                            <span>{msg.sources.length} Grounding Excerpt{msg.sources.length > 1 ? 's' : ''}</span>
                                                        </span>
                                                        <svg className={`chevron-icon ${openAccordions[index] ? 'open' : ''}`} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                            <polyline points="6 9 12 15 18 9"></polyline>
                                                        </svg>
                                                    </button>
                                                    <div className={`source-drawer-wrapper ${openAccordions[index] ? 'open' : ''}`}>
                                                        <div className="source-drawer-inner">
                                                            <div className="source-content-list">
                                                                {msg.sources.map((src, sIdx) => {
                                                                    const chunkId = src?.id ?? (sIdx + 1);
                                                                    const chunkKey = `${index}-${chunkId}`;
                                                                    const isHighlighted = highlightedChunkKey === chunkKey;
                                                                    const contentText = src?.content || (typeof src === 'string' ? src : '');
                                                                    return (
                                                                        <div 
                                                                            key={chunkKey} 
                                                                            id={`chunk-${chunkKey}`} 
                                                                            className={`source-chunk-card ${isHighlighted ? 'highlighted' : ''}`}
                                                                        >
                                                                            <div className="source-chunk-top-row">
                                                                                <div className="source-chunk-tag">
                                                                                    <span>Source Excerpt [{sIdx + 1}] · Chunk #{chunkId}</span>
                                                                                </div>
                                                                                <button
                                                                                    type="button"
                                                                                    className="return-to-answer-btn"
                                                                                    onClick={() => {
                                                                                        const bubble = document.getElementById(`ai-bubble-${index}`);
                                                                                        if (bubble) bubble.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                                                                    }}
                                                                                    title="Return to the AI response text"
                                                                                    aria-label="Return to answer"
                                                                                >
                                                                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                                                        <polyline points="18 15 12 9 6 15"></polyline>
                                                                                    </svg>
                                                                                    <span>Back to Answer</span>
                                                                                </button>
                                                                            </div>
                                                                            <p className="source-chunk-text">"{contentText}"</p>
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}

                                            {/* Dynamic Follow-up Suggestions */}
                                            {!msg.streaming && msg.followUps && msg.followUps.length > 0 && (
                                                <div className="follow-ups-container">
                                                    <div className="follow-ups-title">
                                                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                                            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path>
                                                        </svg>
                                                        <span>Suggested Follow-ups</span>
                                                    </div>
                                                    <div className="follow-ups-chips">
                                                        {msg.followUps.map((promptText, pIdx) => (
                                                            <button
                                                                key={pIdx}
                                                                type="button"
                                                                className="follow-up-chip"
                                                                onClick={() => sendQuestion(promptText)}
                                                                disabled={isLoading || isStreaming}
                                                            >
                                                                <span>{promptText}</span>
                                                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                                    <line x1="5" y1="12" x2="19" y2="12"></line>
                                                                    <polyline points="12 5 19 12 12 19"></polyline>
                                                                </svg>
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </>
                                    ) : (
                                        msg.text
                                    )}

                                    {/* Actions Bar for AI Messages: Feedback, Retry & Copy */}
                                    {msg.role === 'ai' && !msg.streaming && (
                                        <div className="bubble-actions">
                                            <div className="feedback-buttons">
                                                <button
                                                    type="button"
                                                    className={`feedback-btn ${msg.feedback === 'up' ? 'active-up' : ''}`}
                                                    onClick={() => handleFeedback(index, 'up')}
                                                    title="Helpful response"
                                                    aria-label="Thumbs up"
                                                >
                                                    <svg width="12" height="12" viewBox="0 0 24 24" fill={msg.feedback === 'up' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"></path>
                                                    </svg>
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`feedback-btn ${msg.feedback === 'down' ? 'active-down' : ''}`}
                                                    onClick={() => handleFeedback(index, 'down')}
                                                    title="Unhelpful response"
                                                    aria-label="Thumbs down"
                                                >
                                                    <svg width="12" height="12" viewBox="0 0 24 24" fill={msg.feedback === 'down' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3"></path>
                                                    </svg>
                                                </button>
                                            </div>

                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                <button
                                                    type="button"
                                                    className="copy-btn"
                                                    onClick={() => handleRegenerate(index)}
                                                    title="Regenerate this response"
                                                    aria-label="Retry"
                                                    disabled={isLoading || isStreaming}
                                                >
                                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                                        <polyline points="23 4 23 10 17 10"></polyline>
                                                        <polyline points="1 20 1 14 7 14"></polyline>
                                                        <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
                                                    </svg>
                                                    <span>Retry</span>
                                                </button>

                                                <button
                                                    type="button"
                                                    className="copy-btn"
                                                    onClick={() => handleCopy(msg.text, index)}
                                                    title="Copy response"
                                                    aria-label="Copy response"
                                                >
                                                    {copiedIndex === index ? (
                                                        <>
                                                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                                <polyline points="20 6 9 17 4 12"></polyline>
                                                            </svg>
                                                            <span className="copied-label">Copied</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                                                                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                                                            </svg>
                                                            <span>Copy</span>
                                                        </>
                                                    )}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))
                    )}
                    
                    {isLoading && (
                        <div className="typing-box">
                            <div className="avatar-badge" title="Gemini AI">
                                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                                    <path d="M12 1C12 7.075 16.925 12 23 12C16.925 12 12 16.925 12 23C12 16.925 7.075 12 1 12C7.075 12 12 7.075 12 1Z" />
                                </svg>
                            </div>
                            <div className="typing-bubble">
                                <span className="typing-dot"></span>
                                <span className="typing-dot"></span>
                                <span className="typing-dot"></span>
                            </div>
                        </div>
                    )}
                    
                    {/* Auto-scroll anchor */}
                    <div ref={messagesEndRef} />
                </div>

                {/* Floating "Jump to latest" button */}
                {showScrollBottom && (
                    <button
                        type="button"
                        className="jump-bottom-btn"
                        onClick={scrollToBottom}
                        aria-label="Jump to latest message"
                    >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="6 9 12 15 18 9"></polyline>
                        </svg>
                        <span>Jump to latest</span>
                    </button>
                )}
            </div>

            {/* Quick Suggestion Chips Bar when conversation is active */}
            {isFileProcessed && messages.length > 0 && !isLoading && !isStreaming && (
                <div className="suggestion-chips-bar">
                    {QUICK_CHIPS.map((item, idx) => (
                        <button
                            key={idx}
                            type="button"
                            className="suggestion-chip"
                            onClick={() => sendQuestion(item.prompt)}
                            title={item.prompt}
                        >
                            <span>{item.label}</span>
                        </button>
                    ))}
                </div>
            )}
            
            {/* Unified Command Input Dock with Stop Generating Control */}
            <form onSubmit={(e) => { e.preventDefault(); sendQuestion(); }} className="chat-input-area">
                <div className="chat-input-wrapper">
                    <textarea 
                        ref={textareaRef}
                        rows={1}
                        className="chat-textarea"
                        placeholder={isFileProcessed ? "Ask a question about the document..." : "Mount a document on the left first..."} 
                        value={input}
                        onChange={handleInputChange}
                        onKeyDown={handleKeyDown}
                        disabled={isLoading || isStreaming || !isFileProcessed}
                    />
                </div>

                {isLoading || isStreaming ? (
                    <button 
                        type="button" 
                        className="chat-stop-btn"
                        onClick={handleStopStreaming}
                        aria-label="Stop generating response"
                        title="Stop generating response"
                    >
                        <span className="stop-square">■</span>
                        <span>Stop</span>
                    </button>
                ) : (
                    <button 
                        type="submit" 
                        className="chat-send-btn"
                        disabled={!input.trim() || !isFileProcessed}
                        aria-label="Send query"
                    >
                        <span>Send</span>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="22" y1="2" x2="11" y2="13"></line>
                            <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
                        </svg>
                    </button>
                )}
            </form>
        </div>
    );
}
