import { useState, useEffect } from 'react';
import { wakeServer } from '../lib/api';

/**
 * Pings the Render backend on load. If it takes longer than 3 seconds to respond
 * (a free-tier cold start), shows a notice until it does, then briefly confirms it is ready.
 */
export default function ServerStatusBanner() {
  const [status, setStatus] = useState(null); // 'starting' | 'ready'

  useEffect(() => {
    const timer = setTimeout(() => setStatus('starting'), 3000);
    wakeServer()
      .then(() => setStatus((current) => (current ? 'ready' : null)))
      .catch((error) => {
        console.error('Backend wake-up failed:', error);
        setStatus(null);
      })
      .finally(() => clearTimeout(timer));
    return () => clearTimeout(timer);
  }, []);

  return (
    <div role="status">
      {status && (
        <div
          className={`server-notice is-${status}`}
          onAnimationEnd={() => { if (status === 'ready') setStatus(null); }}
        >
          <p>
            {status === 'ready'
              ? 'The server is ready.'
              : 'The server is starting up. This can take about a minute.'}
          </p>
        </div>
      )}
    </div>
  );
}
