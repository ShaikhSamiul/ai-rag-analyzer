// Keeps the current PDF and chat through a reload. The chat is in sessionStorage, so it goes when the tab
// closes. The PDF is too big for that, so it is in the browser's cache, and removed after a day.
import { SAMPLE_ID, fetchSample } from './sample';

const SESSION_KEY = 'session';
const PDF_CACHE = 'pdfs';
const LIFETIME_MS = 24 * 60 * 60 * 1000; // Same as SESSION_LIFETIME_HOURS in backend/main.py

const pdfUrl = (sessionId) => `/pdfs/${sessionId}`;

/** The server reads the creation time from the id to delete old sessions. */
export const createSessionId = () => `session-${Date.now()}-${crypto.randomUUID()}`;

/** Returns { sessionId, name, overview, questions, messages }, or null if there is none. */
export function loadSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY));
  } catch {
    return null;
  }
}

/** Saves the given parts of the session and keeps the rest. */
export function saveSession(changes) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ ...loadSession(), ...changes }));
  } catch (error) {
    console.warn('The chat could not be saved for a reload:', error);
  }
}

export function clearSession(sessionId) {
  sessionStorage.removeItem(SESSION_KEY);
  removePdf(sessionId);
}

export async function storePdf(sessionId, file) {
  try {
    const cache = await caches.open(PDF_CACHE);
    await cache.put(pdfUrl(sessionId), new Response(file));
  } catch (error) {
    console.warn('The PDF could not be saved for a reload:', error);
  }
}

/** Resolves to the session's PDF, or null if it is gone. */
export async function loadPdf({ sessionId, name }) {
  try {
    if (sessionId === SAMPLE_ID) return await fetchSample();
    const cache = await caches.open(PDF_CACHE);
    const response = await cache.match(pdfUrl(sessionId));
    // With its name, because the server refuses files that don't end in .pdf
    return response ? new File([await response.blob()], name, { type: 'application/pdf' }) : null;
  } catch {
    return null;
  }
}

export async function removePdf(sessionId) {
  const cache = await caches.open(PDF_CACHE).catch(() => null);
  await cache?.delete(pdfUrl(sessionId));
}

/** Removes PDFs left behind by tabs that were closed more than a day ago. */
export async function removeOldPdfs() {
  const cache = await caches.open(PDF_CACHE).catch(() => null);
  for (const { url } of await cache?.keys() ?? []) {
    const created = Number(url.match(/session-(\d+)-/)?.[1]);
    if (!(Date.now() - created < LIFETIME_MS)) await cache.delete(url);
  }
}
