import test from 'node:test';
import assert from 'node:assert/strict';
import { linkCitations, tidyPartial } from './citations.js';
import { readEvents } from './api.js';
import { chatToMarkdown } from './exportChat.js';
import { markPassage } from './passageMarks.js';

const streamOf = (...parts) => new Blob(parts).stream();

test('links single, grouped, adjacent and labelled citations', () => {
  assert.equal(linkCitations('Rent [1].'), 'Rent [1](#cite-1).');
  assert.equal(linkCitations('[1, 2]'), '[1](#cite-1) [2](#cite-2)');
  assert.equal(linkCitations('[1][2]'), '[1](#cite-1)[2](#cite-2)');
  assert.equal(linkCitations('[Source 3]'), '[3](#cite-3)');
});

test('leaves code and existing links alone', () => {
  for (const text of ['`a[1]`', '```\na[1]\n```', '[1](https://example.com)', '[note]']) {
    assert.equal(linkCitations(text), text);
  }
});

test('hides half-arrived citations and closes open bold text', () => {
  assert.equal(tidyPartial('Rent is due [1'), 'Rent is due ');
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

test('exports questions, answers and passages', () => {
  const markdown = chatToMarkdown([
    { role: 'user', text: 'Rent?' },
    { role: 'ai', text: '1,200 [2].', sources: [{ id: 2, content: 'a\nb', page: 4 }] },
    { role: 'user', text: 'Pets?' },
    { role: 'ai', text: '', sources: [] },
  ], 'Lease.pdf');
  assert.match(markdown, /# Questions about Lease\.pdf/);
  assert.match(markdown, /## Rent\?\n\n1,200 \[2\]\.\n\n> \*\*\[2\]\*\* \(page 4\) a\n> b/);
  assert.match(markdown, /## Pets\?\n\n\*No answer\*/);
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

test('marks a passage that differs in a few characters', () => {
  const viewport = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
  const str = 'The tenant pays the landlord on the first working day of every month - without exception, by transfer.';
  const pages = [{ viewport, items: [{ str, width: 500, height: 10, transform: [10, 0, 0, 10, 50, 600] }] }];
  assert.equal(markPassage(pages, str.replace(' - ', ' ? '))[0].length, 1);
});
