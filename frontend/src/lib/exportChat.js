/** Formats a conversation and its cited passages as markdown. */
export function chatToMarkdown(messages, pdfName, date = new Date()) {
  const lines = [`# Questions about ${pdfName}`, `Exported ${date.toLocaleString()}`];
  for (const message of messages) {
    if (message.role === 'user') {
      lines.push(`## ${message.text}`);
      continue;
    }
    lines.push(message.text || '*No answer*');
    for (const { id, content, page } of message.sources) {
      lines.push(`> **[${id}]**${page ? ` (page ${page})` : ''} ${content.replace(/\n/g, '\n> ')}`);
    }
  }
  return lines.join('\n\n') + '\n';
}

/** Saves the conversation as a markdown file. */
export function downloadChat(messages, pdfName) {
  const blob = new Blob([chatToMarkdown(messages, pdfName)], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${pdfName.replace(/\.pdf$/i, '')} - chat.md`;
  link.click();
  URL.revokeObjectURL(url);
}
