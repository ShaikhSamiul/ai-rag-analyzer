/**
 * Turns citation markers such as [1], [1, 2] or [Source 1] into markdown links
 * (#cite-1), leaving code and existing links untouched.
 */
export function linkCitations(text) {
  return text
    .split(/(```[\s\S]*?```|`[^`]*`)/g)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      return part.replace(
        /\[((?:source\s+)?\d+(?:\s*,\s*(?:source\s+)?\d+)*)\](?!\()/gi,
        (_, ids) => ids.match(/\d+/g).map((id) => `[${id}](#cite-${id})`).join(' ')
      );
    })
    .join('');
}

/**
 * Tidies the end of text that is still arriving, so half a citation or an
 * unclosed bold marker doesn't flash on screen.
 */
export function tidyPartial(text) {
  const tidied = text.replace(/\[[^\]\n]{0,20}$/, '').replace(/\*+$/, '');
  const isBoldOpen = tidied.split('**').length % 2 === 0;
  return isBoldOpen ? `${tidied.trimEnd()}**` : tidied;
}
