const API_BASE_URL = import.meta.env?.VITE_API_BASE_URL;

/** Reads a server-sent event stream, passing each JSON payload to onEvent. */
export async function readEvents(body, onEvent) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    const events = buffer.split('\n\n');
    buffer = events.pop();
    for (const event of events) {
      const data = event.replace(/^data: /, '');
      if (data === '[DONE]') return;
      onEvent(JSON.parse(data));
    }
  }
  throw new Error('The answer was cut off before it finished.');
}

/**
 * Uploads a PDF and resolves to the server's reply. Throws an Error whose message is safe to show to
 * the user, with isFinal set if trying the same PDF again won't help.
 */
export async function uploadPdf(file, sessionId, signal) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('session_id', sessionId);

  let response;
  try {
    response = await fetch(`${API_BASE_URL}/upload`, { method: 'POST', body: formData, signal });
  } catch {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  }
  if (response.ok) return response.json();

  const { detail } = await response.json().catch(() => ({}));
  const isFinal = response.status < 500 && typeof detail === 'string';
  const message = isFinal ? detail : "This PDF couldn't be read. Try again, or use another PDF.";
  throw Object.assign(new Error(message), { isFinal });
}

/**
 * Asks a question and reports the answer piece by piece through onEvent.
 * The error has isMissing set if the server no longer has the PDF.
 */
export async function streamChat(request, signal, onEvent) {
  const response = await fetch(`${API_BASE_URL}/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok) {
    throw Object.assign(new Error(`Chat request failed (${response.status})`), { isMissing: response.status === 404 });
  }
  await readEvents(response.body, (event) => {
    if (event.error) throw new Error(event.error);
    onEvent(event);
  });
}

/** Deletes a session's stored text. Best effort: it must also work while the page is closing. */
export function deleteSession(sessionId) {
  fetch(`${API_BASE_URL}/session/${sessionId}`, { method: 'DELETE', keepalive: true }).catch(() => {});
}

/** Resolves once the server responds. */
export function wakeServer() {
  return fetch(`${API_BASE_URL}/wakeup`);
}
