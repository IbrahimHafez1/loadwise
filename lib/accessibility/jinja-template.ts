const jinjaHtmlFile = /\.html?\.(?:jinja|jinja2|j2)$/i;
const blockStarts: ReadonlySet<string> = new Set([
  'if',
  'for',
  'block',
  'macro',
  'call',
  'filter',
  'with',
  'autoescape',
]);
const simpleTags: ReadonlySet<string> = new Set(['extends', 'include', 'import', 'from', 'do', 'break', 'continue']);

function tagEnd(text: string, start: number, closer: string): number {
  let quote = '';
  let braces = 0;
  for (let index = start; index < text.length; index++) {
    const character = text[index];
    if (quote) {
      if (character === '\\') index++;
      else if (character === quote) quote = '';
    } else if (braces === 0 && text.startsWith(closer, index)) return index + closer.length;
    else if (character === '"' || character === "'") quote = character;
    else if (character === '{') braces++;
    else if (character === '}' && braces) braces--;
  }
  return -1;
}

/** Preserves UTF-16 offsets and line breaks while removing template-only text from the HTML tokenizer's input. */
function maskJinja(text: string): string | undefined {
  const tag = /\{([{%#])/g;
  const rawEnd = /\{%[+-]?\s*endraw\s*[+-]?%\}/g;
  const pieces: string[] = [];
  const blocks: string[] = [];
  let cursor = 0;
  let blockStart = 0;
  function appendMasked(start: number, end: number, opening: string, closing: string): void {
    pieces.push(
      text.slice(cursor, start),
      opening,
      text.slice(start + 2, end - 2).replaceAll(/[^\r\n]/g, ' '),
      closing,
    );
    cursor = end;
  }
  for (let match = tag.exec(text); match; match = tag.exec(text)) {
    const start = match.index;
    const kind = match[1];
    const closing = kind === '{' ? '}}' : kind + '}';
    const commentEnd = kind === '#' ? text.indexOf(closing, tag.lastIndex) : -1;
    let end = kind === '#' ? (commentEnd < 0 ? -1 : commentEnd + closing.length) : tagEnd(text, tag.lastIndex, closing);
    if (end < 0) return;
    if (kind !== '%') {
      if (!blocks.length) appendMasked(start, end, match[0], closing);
      tag.lastIndex = end;
      continue;
    }
    const directive = text
      .slice(start + 2, end - 2)
      .replace(/^[+-]/, '')
      .trimStart();
    const name = /^[a-z][a-z0-9_]*/.exec(directive)?.[0];
    if (name === 'raw') {
      rawEnd.lastIndex = end;
      if (!rawEnd.exec(text)) return;
      end = rawEnd.lastIndex;
      if (!blocks.length) appendMasked(start, end, '{%', '%}');
    } else if (name && (blockStarts.has(name) || (name === 'set' && !directive.includes('=')))) {
      if (!blocks.length) blockStart = start;
      blocks.push(name);
    } else if (name?.startsWith('end')) {
      if (blocks.pop() !== name.slice(3)) return;
      if (!blocks.length) appendMasked(blockStart, end, '{%', '%}');
    } else if (name && (simpleTags.has(name) || name === 'set')) {
      if (!blocks.length) appendMasked(start, end, '{%', '%}');
    } else if ((name !== 'else' && name !== 'elif') || !blocks.length) {
      return;
    }
    tag.lastIndex = end;
  }
  if (blocks.length) return;
  return pieces.join('') + text.slice(cursor);
}

export { jinjaHtmlFile, maskJinja };
