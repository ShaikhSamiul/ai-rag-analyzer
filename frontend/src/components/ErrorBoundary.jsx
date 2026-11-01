import React from 'react';

/**
 * Catches JavaScript errors anywhere in their child component tree,
 * logs those errors, and displays a graceful fallback UI instead of crashing.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          padding: '2rem 1.5rem',
          margin: '1rem auto',
          maxWidth: '560px',
          backgroundColor: 'var(--bg-surface-elevated, #222228)',
          border: '1px solid var(--danger-border, rgba(239, 68, 68, 0.25))',
          borderRadius: 'var(--radius-md, 10px)',
          color: 'var(--text-primary, #f3f4f6)',
          textAlign: 'center'
        }}>
          <div style={{
            width: '36px',
            height: '36px',
            borderRadius: '50%',
            backgroundColor: 'var(--danger-bg, rgba(239, 68, 68, 0.12))',
            color: 'var(--danger-text, #f87171)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            margin: '0 auto 0.75rem auto'
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"></circle>
              <line x1="12" y1="8" x2="12" y2="12"></line>
              <line x1="12" y1="16" x2="12.01" y2="16"></line>
            </svg>
          </div>
          <h4 style={{ fontFamily: 'var(--font-heading)', fontSize: '0.98rem', marginBottom: '0.35rem', color: 'var(--text-primary)' }}>
            Component Display Paused
          </h4>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary, #a1a1aa)', marginBottom: '1rem', lineHeight: 1.5 }}>
            A temporary display error occurred in this section. You can recover immediately by refreshing this panel.
          </p>
          <button
            type="button"
            onClick={this.handleReset}
            style={{
              padding: '0.35rem 0.85rem',
              backgroundColor: 'var(--bg-input, #17171b)',
              border: '1px solid var(--border-subtle, #26262e)',
              borderRadius: 'var(--radius-sm, 6px)',
              color: 'var(--text-accent, #2dd4bf)',
              fontSize: '0.78rem',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            Reload Component
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

