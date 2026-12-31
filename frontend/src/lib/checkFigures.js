// Checks that the figures and dates in an answer are in the passages it cites. This is a plain comparison without
// AI: a model sometimes copies a number wrongly or works one out itself, and a reader wouldn't notice.
import { CITATION } from './citations.js';

const MONTH = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE = new RegExp([
  String.raw`\b(?<d1>\d{1,2})(?:st|nd|rd|th)?\.?(?: of)? (?<m1>${MONTH})\b\.?(?:,? (?<y1>\d{4})\b)?`, // 31 March 2031
  String.raw`\b(?<m2>${MONTH})\b\.? (?<d2>\d{1,2})(?:st|nd|rd|th)?\b(?:,? (?<y2>\d{4})\b)?`, // March 31, 2031
  String.raw`\b(?<m3>${MONTH})\b\.?,? (?<y3>\d{4})\b`, // March 2031
  String.raw`\b(?<a>\d{4}|\d{1,2})(?<separator>[./-])(?<b>\d{1,2})\k<separator>(?<c>\d{4}|\d{2})\b`, // 2031-03-31 or 31/3/31
].join('|'), 'gi');

const NUMBER = /(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f’']\d{3})+(?!\d)|\d+(?:[.,:]\d+)*/g;
const MULTIPLIER = /^[ -]?(thousand|million|billion|bn|[km])\b/i;
const MULTIPLIERS = { thousand: 1e3, k: 1e3, million: 1e6, m: 1e6, billion: 1e9, bn: 1e9 };
const WORDS = new Map([
  ...['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen',
    'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'].map((word, i) => [word, i + 1]),
  ...['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].map((word, i) => [word, (i + 2) * 10]),
  ['hundred', 100], ['thousand', 1000], ['dozen', 12], ['once', 1], ['twice', 2], ['quarter', 25], ['half', 50], ['full', 100],
]);
const UNIT = /%|percent|€|euro|\$|dollar|£|pound|second|minute|hour|night|day|week|month|year/i;
const NEXT_FIGURE = new RegExp(String.raw`\d|[.;:]\s|\b(?:${[...WORDS.keys()].join('|')})\b`, 'i');
const UNIT_SIGNS = { '%': 'percent', '€': 'euro', $: 'dollar', '£': 'pound' };

// Not figures: citations, code, and the numbers of a list or a heading
const LIST_NUMBER = String.raw`^[ \t#*]*\d+[.)][ \t]`;
const IGNORED = new RegExp(String.raw`${CITATION}|\x60\x60\x60[\s\S]*?\x60\x60\x60|\x60[^\x60]*\x60|${LIST_NUMBER}`, 'gim');
const blank = (text) => ' '.repeat(text.length); // Keeps the positions of the rest

/** The same number whatever its separators are: 1,200 and 1.200 and 1 200 are all 1200. */
function normalize(number) {
  if (number.includes(':')) return number.replace(/^0/, '');
  const digits = /^0[.,]/.test(number) ? number : number.replace(/[ \u00a0\u202f’',.](?=\d{3}(?!\d))/g, '');
  const value = Number(digits.replace(',', '.'));
  return Number.isNaN(value) ? digits : value;
}

/** The unit of a number, which is right before it ($5) or up to a few words after it (5 working days). */
function readUnit(text, start, end) {
  const [following] = text.slice(end, end + 25).split(NEXT_FIGURE);
  const [unit] = text.slice(start - 1, start).match(/[€$£]/) ?? following.match(UNIT) ?? [];
  return unit && (UNIT_SIGNS[unit] ?? unit.toLowerCase());
}

/** The numbers in a text as { start, end, values, unit }, where 1.5 million has the values 1.5 and 1500000. */
const readNumbers = (text) => [...text.matchAll(NUMBER)].map(({ 0: number, index: start }) => {
  const end = start + number.length;
  const value = normalize(number);
  const [, multiplier] = text.slice(end).match(MULTIPLIER) ?? [];
  return { start, end, values: multiplier ? [value, value * MULTIPLIERS[multiplier.toLowerCase()]] : [value], unit: readUnit(text, start, end) };
});

/** The numbers written as words, also in pairs: sixty-two is 62, and two hundred is 200. */
const readWords = (text) => [...text.matchAll(/[a-z]+/gi)].flatMap(({ 0: word, index: start }) => {
  const value = WORDS.get(word.toLowerCase());
  if (!value) return [];
  const [next] = text.slice(start + word.length + 1).match(/^[a-z]+/i) ?? [];
  const nextValue = WORDS.get(next?.toLowerCase());
  const values = nextValue ? [value, value + nextValue, value * nextValue] : [value];
  return [{ values, unit: readUnit(text, start, start + word.length) }];
});

/** The days that a date may stand for: 3/4/2031 can be in March or in April. */
function readDate({ d1, m1, y1, d2, m2, y2, m3, y3, a, b, c }) {
  if (a > 31) return [{ day: Number(c), month: Number(b), year: Number(a) }];
  if (a) {
    const [first, second, year] = [Number(a), Number(b), Number(c) + (c.length === 2 ? 2000 : 0)];
    return [{ day: first, month: second, year }, { day: second, month: first, year }];
  }
  return [{
    day: Number(d1 ?? d2 ?? 0),
    month: MONTHS.indexOf((m1 ?? m2 ?? m3).slice(0, 3).toLowerCase()) + 1,
    year: Number(y1 ?? y2 ?? y3 ?? 0),
  }];
}

/**
 * Looks for each figure and date of an answer in the passages it cites and in the conversation before it.
 *
 * @param {string} text - Markdown text of the answer.
 * @param {Array<{content: string}>} sources - The cited passages.
 * @param {string} [known] - What else its figures may come from: the question, and what was cited before.
 * @returns {{count: number, missing: Array<{start: number, end: number}>}} How many were checked, and where in the
 *   text those are that aren't in the passages.
 */
export function checkFigures(text, sources, known = '') {
  const reference = [...sources.map(({ content }) => content), known].join('\n')
    .replace(new RegExp(LIST_NUMBER, 'gm'), '')
    .replace(/\s+/g, ' ');
  const units = new Map(); // The units that each number has in the passages
  for (const { values, unit } of [...readNumbers(reference), ...readWords(reference)]) {
    for (const value of values) units.set(value, [...(units.get(value) ?? []), unit]);
  }
  const dates = [...reference.matchAll(DATE)].flatMap(({ groups }) => readDate(groups));
  const isKnownDate = ({ day, month, year }) => dates.some((known) => known.month === month
    && (!day || known.day === day)
    && (!year || known.year === year || (!known.year && units.has(year)))); // The year may be somewhere else

  const checked = [];
  const rest = text.replace(IGNORED, blank).replace(DATE, (date, ...details) => {
    const start = details.at(-3);
    checked.push({ start, end: start + date.length, isFound: readDate(details.at(-1)).some(isKnownDate) });
    return blank(date);
  });
  for (const { start, end, values, unit } of readNumbers(rest)) {
    if (/\p{L}[-‑]?$/u.test(rest.slice(0, start))) continue; // Part of a name, such as W-4 or P100
    // Two months isn't two weeks. A number without a unit may be in a table whose heading has the unit
    const isKnown = (value) => units.get(value)?.some((known) => !unit || !known || known === unit);
    checked.push({ start, end, isFound: values.some(isKnown) });
  }
  return { count: checked.length, missing: checked.filter(({ isFound }) => !isFound).map(({ start, end }) => ({ start, end })) };
}

/** Leaves out the lines of a text with figures that aren't in the passages. */
export const dropMissing = (text, sources) =>
  text.split('\n').filter((line) => checkFigures(line, sources).missing.length === 0).join('\n');

/** Turns the missing figures of an answer into links to #check, which are shown underlined. */
export const linkFigures = (text, missing) => [...missing].sort((a, b) => b.start - a.start).reduce(
  (linked, { start, end }) => `${linked.slice(0, start)}[${linked.slice(start, end)}](#check)${linked.slice(end)}`, text);
