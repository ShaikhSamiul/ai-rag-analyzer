import { pageLabel, plainCitations } from './citations.js';

/** Formats a conversation and the sentences its answers cite as markdown. */
export function chatToMarkdown(messages, pdfName, date = new Date()) {
  const lines = [`# Questions about ${pdfName}`, `Exported ${date.toLocaleString()}`];
  for (const message of messages) {
    if (message.role === 'user') {
      lines.push(`## ${message.text}`);
      if (message.quote) lines.push(`About: “${message.quote}”`);
      continue;
    }
    lines.push(plainCitations(message.text) || '*No answer*');
    for (const source of message.sources) {
      const quote = Object.values(source.sentences ?? {}).join('\n') || source.content;
      lines.push(`> **${`[${source.id}] ${pageLabel(source)}`.trim()}**\n> ${quote.replace(/\n/g, '\n> ')}`);
    }
  }
  return lines.join('\n\n') + '\n';
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // Some browsers are still reading it after the click
}

const baseName = (pdfName) => pdfName.replace(/\.pdf$/i, '');

/** Saves the conversation as a markdown file. */
export function downloadChat(messages, pdfName) {
  const blob = new Blob([chatToMarkdown(messages, pdfName)], { type: 'text/markdown;charset=utf-8' });
  download(blob, `${baseName(pdfName)} - chat.md`);
}

/** Saves a copy of the PDF with the cited sentences highlighted. */
export async function downloadHighlightedPdf(file, messages, pdfName) {
  // Loaded only now, because the PDF library is large
  const [{ openCopy }, { highlightPdf }] = await Promise.all([import('./pdf.js'), import('./highlightPdf.js')]);
  const { pdf, pages } = await openCopy(file);
  try {
    const highlighted = await highlightPdf(pdf, pages, messages);
    download(new Blob([highlighted], { type: 'application/pdf' }), `${baseName(pdfName)} - highlighted.pdf`);
  } finally {
    pdf.loadingTask.destroy();
  }
}
