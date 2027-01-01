import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { linkCitations, pageLabel, plainCitations, sentencesToMark, splitPassage, tidyPartial } from './citations.js';
import { readEvents } from './api.js';
import { checkFigures, dropMissing, linkFigures } from './checkFigures.js';
import { chatToMarkdown } from './exportChat.js';
import { highlightPdf } from './highlightPdf.js';
import { markPassage } from './passageMarks.js';
import { EXAMPLE_PAGE, EXAMPLES } from './sample.js';
import { selectedText } from './textSelection.js';

const streamOf = (...parts) => new Blob(parts).stream();

test('links single, grouped, adjacent and labelled citations', () => {
  assert.equal(linkCitations('Rent [1].'), '[Rent 1](#cite-1).');
  assert.equal(linkCitations('[1, 2]'), '[1](#cite-1) [2](#cite-2)');
  assert.equal(linkCitations('[1][2] and [3]'), '[1](#cite-1) [2](#cite-2) [and 3](#cite-3)');
  assert.equal(linkCitations('[Source 3]'), '[3](#cite-3)');
  assert.equal(linkCitations('- [1]\n1. [2]'), '- [1](#cite-1)\n1. [2](#cite-2)'); // Still lists
});

test('links each passage once, with the sentences cited from it', () => {
  assert.equal(linkCitations('Rent [2c].'), '[Rent 2](#cite-2-c).');
  assert.equal(linkCitations('[2c, 2d, 5aa]'), '[2](#cite-2-c-d) [5](#cite-5-aa)');
  assert.equal(linkCitations('[2c] [2d][1a]'), '[2](#cite-2-c-d) [1](#cite-1-a)');
  assert.equal(linkCitations('[2c-2e]'), '[2](#cite-2-c-e)');
});

test('keeps only passage numbers in text that is read elsewhere', () => {
  assert.equal(plainCitations('Rent [2c, 2d][5a], due monthly [1]. `a[1b]`'), 'Rent [2, 5], due monthly [1]. `a[1b]`');
});

test('leaves code and existing links alone', () => {
  for (const text of ['`a[1]`', '```\na[1]\n```', '[1](https://example.com)', '[note]', '[2024]']) {
    assert.equal(linkCitations(text), text);
  }
});

test('hides half-arrived citations and closes open bold text', () => {
  assert.equal(tidyPartial('Rent is due [1'), 'Rent is due ');
  assert.equal(tidyPartial('Rent is due [1a, 2c, 3aa, 4b, 5d, 6'), 'Rent is due ');
  assert.equal(tidyPartial('Rent is **1,200 '), 'Rent is **1,200**');
  assert.equal(tidyPartial('Rent is **'), 'Rent is ');
  assert.equal(tidyPartial('Rent is **1,200** [1].'), 'Rent is **1,200** [1].');
});

test('reads events split across network chunks, including mid-character', async () => {
  const bytes = new TextEncoder().encode('data: {"delta":"caf\u00e9"}\n\ndata: [DONE]\n\n');
  const body = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const events = [];
  await readEvents(body, (event) => events.push(event));
  assert.deepEqual(events, [{ delta: 'café' }]);
});

test('rejects a stream that ends early', async () => {
  await assert.rejects(readEvents(streamOf('data: {"delta":"a"}\n\n'), () => {}), /cut off/);
});

const missingFigures = (text, content, question) => checkFigures(text, [{ content }], question).missing
  .map(({ start, end }) => text.slice(start, end));

test('finds figures however they are written', () => {
  const passage = 'The rent is 1,200 euros. Sixty-two people live here. 5. Deposit\nIt is 2.5 months, $800M or 0.35 a day, from 9:30.';
  const answer = 'Rent: **1.200 euros** [2c]. 62 people, 2,5 months, 1 200 euros, 800 million dollars, 0.35, 9:30 [3a, 14b].';
  assert.deepEqual(missingFigures(answer, passage), []);
  assert.equal(checkFigures(answer, [{ content: passage }]).count, 7);
  assert.deepEqual(missingFigures('Two weeks, or 2 weeks', 'after two weeks'), []);
  assert.deepEqual(missingFigures('You get 100 percent for 6 weeks', 'You get your full salary for six weeks'), []);
});

test('notices figures that were copied wrongly or worked out', () => {
  const passage = 'The rent is 1,200 euros a month. The notice period is three months.\n2. Pets\nTell us two weeks ahead, by 9:30.';
  assert.deepEqual(missingFigures('That is 14,400 euros a year [1a].', passage), ['14,400']);
  assert.deepEqual(missingFigures('The notice period is 2 months, and the rent 1,300 euros.', passage), ['2', '1,300']);
  assert.deepEqual(missingFigures('Tell them 2 weeks ahead, by 8:30', passage), ['8:30']);
  assert.deepEqual(missingFigures('After 7 years it is 3 months', passage, 'What about after 7 years?'), []);
});

test('compares dates as a whole', () => {
  const passage = 'It runs from 1 April 2028 to 31 March 2031. Send Form W-4 by 02/15/28, and use your days by 30 June.';
  assert.deepEqual(missingFigures('From April 1st, 2028 to 31 March 2031, and by February 15, 2028. 30 June 2028 [1a]', passage), []);
  assert.deepEqual(missingFigures('It ends on 31 March 2028, not on 1 April 2031 or in May 2028', passage), ['31 March 2028', '1 April 2031', 'May 2028']);
});

test('checks figures only, and underlines the missing ones', () => {
  assert.equal(checkFigures('1. Form W-4 on a P100 [1a]\n2. `x = 5`\n\n### 3. Next', []).count, 0);
  const text = 'It is 5 days, or 60 hours [1a].';
  assert.equal(linkFigures(text, checkFigures(text, []).missing), 'It is [5](#check) days, or [60](#check) hours [1a].');
  assert.equal(dropMissing('A lease [1a]\n\n- Rent: 900 euros\n- Pets: none', [{ content: '800 euros' }]), 'A lease [1a]\n\n- Pets: none');
});

test('completes a word that a selection cuts off', () => {
  const text = 'Rent: 1,200 euros a month,  in advance. Pay by 9:30.';
  const select = (part) => {
    const [start, end] = [text.indexOf(part), text.indexOf(part) + part.length];
    const ends = { startContainer: { data: text }, startOffset: start, endContainer: { data: text }, endOffset: end };
    return selectedText({ getRangeAt: () => ends, toString: () => part });
  };
  assert.equal(select('200 eur'), '1,200 euros');
  assert.equal(select('nt: 1'), 'Rent: 1,200');
  assert.equal(select('a month'), 'a month');
  assert.equal(select(' month,  in adv'), 'month, in advance');
  assert.equal(select('by 9:'), 'by 9:');
  assert.equal(select('30'), '9:30');
});

test('exports questions, answers and passages', () => {
  const markdown = chatToMarkdown([
    { role: 'user', text: 'Rent?' },
    { role: 'ai', text: '1,200 [2b][3].', sources: [
      { id: 2, content: 'All about rent. It is 1,200.', sentences: { b: 'It is 1,200.' }, page: 4, end_page: 5, pages: [5] },
      { id: 3, content: 'a\nb', page: null },
    ] },
    { role: 'user', text: 'Pets?', quote: 'No animals' },
    { role: 'ai', text: '', sources: [] },
  ], 'Lease.pdf');
  assert.match(markdown, /# Questions about Lease\.pdf/);
  assert.ok(markdown.includes('## Rent?\n\n1,200 [2, 3].\n\n> **[2] Page 5**\n> It is 1,200.\n\n> **[3]**\n> a\n> b'));
  assert.match(markdown, /## Pets\?\n\nAbout: “No animals”\n\n\*No answer\*/);
});

test('marks a passage line by line across pages, whatever the spacing', () => {
  const viewport = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
  const line = (str, x, y, width) => ({ str, width, height: 10, transform: [10, 0, 0, 10, x, y] });
  const pages = [
    { viewport, items: [line('Heading', 60, 700, 90), line('Rent is ', 60, 600, 100), line('due monthly', 162, 600, 138)] },
    { viewport, items: [line('and early.', 60, 700, 120), line('Pets are fine.', 60, 600, 120)] },
  ];
  const [first, second] = markPassage(pages, 'Rent  is due\nmonthly and early.');
  assert.equal(first.length, 1);
  assert.equal(first[0].left, 10);
  assert.equal(first[0].width, 40);
  assert.ok(first[0].top < 25 && first[0].top + first[0].height > 25);
  assert.equal(second.length, 1);
  assert.deepEqual(markPassage(pages, 'Something else entirely, not in the PDF'), [[], []]);
});

test('marks only the cited sentence, even if its words are on the page twice', () => {
  const viewport = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
  const line = (str, y) => ({ str, width: str.length * 5, height: 10, transform: [10, 0, 0, 10, 60, y] });
  const pages = [{ viewport, items: [
    line('Rent is due monthly.', 700), line('Pets are fine.', 600), line('Rent is due monthly. No refunds.', 500),
  ] }];
  const passage = 'Pets are fine.\nRent is due monthly. No refunds.';
  const [[mark, ...others]] = markPassage(pages, passage, ['Rent is due monthly.']);
  assert.equal(others.length, 0);
  assert.ok(mark.top > 35);
  assert.ok(Math.abs(mark.width - (100 * 160 * 20) / 32 / 600) < 0.01); // 20 of the line's 32 characters

  assert.equal(markPassage(pages, passage, ['Not on the page'])[0].length, 2); // Falls back to the whole passage
});

test('marks the opened citation, or else every cited sentence', () => {
  const passage = { id: 2, content: 'A one. B two. C three.', sentences: { a: 'A one.', c: 'C three.' } };
  assert.deepEqual(sentencesToMark(passage, null), ['A one.', 'C three.']);
  assert.deepEqual(sentencesToMark(passage, { passageId: 1, labels: ['c'] }), ['A one.', 'C three.']);
  assert.deepEqual(sentencesToMark(passage, { passageId: 2, labels: ['c', 'x'] }), ['C three.']);
  assert.deepEqual(sentencesToMark(passage, { passageId: 2, labels: ['x'] }), ['A one.', 'C three.']);
  assert.deepEqual(sentencesToMark({ id: 2, content: 'A one.' }, null), []);
  assert.deepEqual(splitPassage(passage.content, ['C three.', 'A one.', 'Missing']), [
    { text: 'A one.', isMarked: true }, { text: ' B two. ' }, { text: 'C three.', isMarked: true },
  ]);
});

test('names the pages of the cited sentences, or else of the passage', () => {
  assert.equal(pageLabel({ page: 4, end_page: 6, pages: [5] }), 'Page 5');
  assert.equal(pageLabel({ page: 4, end_page: 6, pages: [4, 5] }), 'Pages 4–5');
  assert.equal(pageLabel({ page: 4, end_page: 6, pages: [] }), 'Pages 4–6');
  assert.equal(pageLabel({ page: 4, end_page: 4 }), 'Page 4');
  assert.equal(pageLabel({ page: null, end_page: null, pages: [] }), '');
});

test('marks a passage that differs in a few characters', () => {
  const viewport = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
  const str = 'The tenant pays the landlord on the first working day of every month - without exception, by transfer.';
  const pages = [{ viewport, items: [{ str, width: 500, height: 10, transform: [10, 0, 0, 10, 50, 600] }] }];
  assert.equal(markPassage(pages, str.replace(' - ', ' ? '))[0].length, 1);
});

const read = (path) => readFile(new URL(path, import.meta.url));
const { overview, answers } = JSON.parse(await read('./sample.json'));

async function openPages(data) {
  const pdf = await getDocument({ data: new Uint8Array(data) }).promise;
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, async (_, i) => ({ page: await pdf.getPage(i + 1), number: i + 1 })));
  return { pdf, pages };
}

test('highlights the cited sentences in a copy of the PDF, with the questions as comments', async () => {
  const { pdf, pages } = await openPages(await read('../../public/sample.pdf'));
  const chat = ['What happens if I get ill on holiday?', 'How many holidays do I get, and do they expire?', 'What happens if I get ill on holiday?'];
  const messages = chat.flatMap((text) => [{ role: 'user', text }, { role: 'ai', ...answers[text] }]);
  const copy = await openPages(await highlightPdf(pdf, pages, [...messages, { role: 'user', text: 'Stopped?' }, { role: 'ai', text: '', sources: [] }]));

  const annotations = await Promise.all(copy.pages.map(({ page }) => page.getAnnotations()));
  const highlights = annotations.map((all) => all.filter(({ subtype }) => subtype === 'Highlight'));
  assert.deepEqual(highlights.map((all) => all.length), [0, 2, 0, 0, 0, 0]); // The third answer cites the same as the first
  const [first, second] = highlights[1].map(({ contentsObj }) => contentsObj.str);
  assert.match(first, /^What happens if I get ill on holiday\?\n\nIf you .+\n\nWhat happens if I get ill on holiday\?\n\n/s);
  assert.match(second, /^How many holidays do I get/);
  assert.doesNotMatch(first + second, /\*\*|\[\d+[a-z]/);
});

test('finds the sentences that the saved answers cite on the pages of the sample PDF', async () => {
  const opened = await openPages(await read('../../public/sample.pdf'));
  const pages = await Promise.all(opened.pages.map(async ({ page }) => ({ ...await page.getTextContent(), viewport: page.getViewport({ scale: 1 }) })));

  for (const [question, { text, sources }] of Object.entries({ 'At a glance': overview, ...answers })) {
    const cited = [...linkCitations(text).matchAll(/#cite-(\d+)-([a-z-]+)/g)]
      .flatMap(([, id, labels]) => labels.split('-').map((label) => `${id}${label}`));
    const saved = sources.flatMap(({ id, sentences }) => Object.keys(sentences).map((label) => `${id}${label}`));
    assert.ok(saved.length > 0, question);
    assert.deepEqual([...new Set(cited)].sort(), saved.sort(), question);

    // If a sentence isn't found, the whole passage is marked, and that reaches another page
    for (const { content, sentences, pages: citedPages } of sources) {
      const marks = Object.values(sentences).map((sentence) => markPassage(pages, content, [sentence]));
      const markedPages = pages.map((_, index) => index + 1).filter((number) => marks.some((mark) => mark[number - 1].length > 0));
      assert.deepEqual(markedPages, citedPages, question);
    }
  }
  for (const question of EXAMPLES) assert.deepEqual(answers[question].sources.map((source) => source.pages), [[EXAMPLE_PAGE]], question);
});
