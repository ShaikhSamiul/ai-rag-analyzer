// A PDF that visitors can try without having one of their own. The server keeps its text for good, and
// backend/make_sample.py has saved its introduction and the answers to a few questions, which work even while
// the server is asleep.
export const SAMPLE_ID = 'session-sample';

export async function fetchSample() {
  const response = await fetch(`${import.meta.env.BASE_URL}sample.pdf`);
  if (!response.ok) throw new Error(`Sample request failed (${response.status})`);
  return new File([await response.blob()], 'Quillfern staff handbook.pdf', { type: 'application/pdf' });
}

/** Resolves to the sample in the same form as an uploaded PDF: { sessionId, overview, questions, file }. */
export async function openSample() {
  const [{ default: { overview, answers } }, file] = await Promise.all([import('./sample.json'), fetchSample()]);
  return { sessionId: SAMPLE_ID, overview, questions: Object.keys(answers).slice(1, 5), file };
}

/**
 * Resolves to the saved answer to a question, with two other saved ones to ask next, or to null.
 *
 * @param {string} question
 * @param {string[]} asked - Questions that were asked before.
 */
export async function savedAnswer(question, asked) {
  const { default: { answers } } = await import('./sample.json');
  if (!answers[question]) return null;
  const others = Object.keys(answers).filter((other) => other !== question && !asked.includes(other));
  return { ...answers[question], followUps: others.slice(-2) };
}
