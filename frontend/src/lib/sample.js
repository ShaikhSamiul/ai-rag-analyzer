// A PDF that visitors can try without having one of their own. The server keeps its text for good, and
// backend/make_sample.py has saved its introduction and the answers to a few questions, which work even while
// the server is asleep.
export const SAMPLE_ID = 'session-sample';

// The start screen shows this page, and these questions, whose saved answers are on it
export const EXAMPLE_PAGE = 4;
export const EXAMPLES = [
  'What can I spend on a hotel in Paris?',
  'Can I fly to a meeting?',
  'Can I take a taxi from the airport?',
];

export async function fetchSample() {
  const response = await fetch(`${import.meta.env.BASE_URL}sample.pdf`);
  if (!response.ok) throw new Error(`Sample request failed (${response.status})`);
  return new File([await response.blob()], 'Quillfern staff handbook.pdf', { type: 'application/pdf' });
}

let loading = null;

/** Resolves to { file, overview, answers }. The file stays the same, so the viewer has it open already. */
export function loadSample() {
  loading ??= Promise.all([import('./sample.json'), fetchSample()])
    .then(([{ default: { overview, answers } }, file]) => ({ file, overview, answers }))
    .catch((error) => { loading = null; throw error; });
  return loading;
}

/**
 * Resolves to the sample in the same form as an uploaded PDF, with a question that has been answered:
 * { sessionId, overview, questions, file, messages }.
 */
export async function openSample(question) {
  const { file, overview, answers } = await loadSample();
  const messages = [
    { id: crypto.randomUUID(), role: 'user', text: question, isMoved: true },
    { id: crypto.randomUUID(), role: 'ai', ...await savedAnswer(question, []), status: 'done', isSaved: true },
  ];
  return { sessionId: SAMPLE_ID, overview, questions: Object.keys(answers).slice(1, 5), file, messages };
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
