// A citation, such as [2c] or [1a, 3b]: the number is a passage, and the letters are the sentences in it.
// The model sometimes leaves the letters out, or writes a range. At most three digits, so years aren't taken for one.
// Same as CITATION in backend/main.py
export const CITATION = String.raw`\[(?:source\s+)?\d{1,3}[a-z]*(?:\s*[,;–-]\s*(?:source\s+)?\d{1,3}[a-z]*)*\]`;
const CITATIONS_IN_A_ROW = new RegExp(String.raw`${CITATION}(?:\s?${CITATION})*(?!\()`, 'gi');

/** Rewrites the citations in an answer, leaving code and existing links untouched. */
function replaceCitations(text, format) {
  return text
    .split(/(```[\s\S]*?```|`[^`]*`)/g)
    .map((part, index) => (index % 2 === 1 ? part : part.replace(CITATIONS_IN_A_ROW, (match) => {
      const cited = new Map(); // The sentences cited from each passage
      for (const [, id, label] of match.toLowerCase().matchAll(/(\d+)([a-z]*)/g)) {
        cited.set(id, [...(cited.get(id) ?? []), ...(label ? [label] : [])]);
      }
      return format(cited);
    })))
    .join('');
}

/**
 * Turns citations into markdown links, one per passage: [2c, 2d] becomes [2](#cite-2-c-d).
 * The word before goes in the link too, so both can be kept on one line: Rent [1] becomes [Rent 1](#cite-1).
 * Only the end of a very long word does, because that may have to be split on a phone.
 */
export const linkCitations = (text) => replaceCitations(text, (cited) =>
  [...cited].map(([id, labels]) => `[${id}](#${['cite', id, ...labels].join('-')})`).join(' '))
  .replace(/([\p{L}\p{N}%’'-]{0,20}[\p{L}\p{N}%]) \[(?=\d+\]\(#cite-)/gu, '[$1 ');

/** Leaves only the passage numbers, for text that is read elsewhere: [2c, 5a] becomes [2, 5]. */
export const plainCitations = (text) => replaceCitations(text, (cited) => `[${[...cited.keys()].join(', ')}]`);

/**
 * Tidies the end of text that is still arriving, so half a citation or an
 * unclosed bold marker doesn't flash on screen.
 */
export function tidyPartial(text) {
  const tidied = text.replace(/\[[^\]\n]{0,40}$/, '').replace(/\*+$/, '');
  const isBoldOpen = tidied.split('**').length % 2 === 0;
  return isBoldOpen ? `${tidied.trimEnd()}**` : tidied;
}

/** The sentences to mark in a passage: those of the citation that was opened, or else all that the answer cites. */
export function sentencesToMark({ id, sentences = {} }, selection) {
  const labels = (selection?.passageId === id && selection.labels) || [];
  const opened = labels.map((label) => sentences[label]).filter(Boolean);
  return opened.length > 0 ? opened : Object.values(sentences);
}

/** Splits a passage's text into parts, with isMarked set on the given sentences. */
export function splitPassage(content, sentences) {
  const starts = sentences.map((sentence) => [content.indexOf(sentence), sentence]).sort(([a], [b]) => a - b);
  const parts = [];
  let end = 0;
  for (const [start, sentence] of starts) {
    if (start < end) continue; // Not found, or the same one twice
    parts.push({ text: content.slice(end, start) }, { text: sentence, isMarked: true });
    end = start + sentence.length;
  }
  return [...parts, { text: content.slice(end) }].filter(({ text }) => text);
}

/** Where the cited sentences of a passage are, such as "Page 4" or "Pages 4–5". Old sessions have no page numbers. */
export function pageLabel({ page, end_page: endPage, pages = [] }) {
  const [first, last] = pages.length > 0 ? [pages[0], pages.at(-1)] : [page, endPage];
  if (!first) return '';
  return last > first ? `Pages ${first}–${last}` : `Page ${first}`;
}
