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

interface MaskState {
  readonly text: string;
  readonly pieces: string[];
  readonly blocks: string[];
  cursor: number;
  blockStart: number;
}

function appendMasked(state: MaskState, start: number, end: number, opening: string, closing: string): void {
  state.pieces.push(
    state.text.slice(state.cursor, start),
    opening,
    state.text.slice(start + 2, end - 2).replaceAll(/[^\r\n]/g, ' '),
    closing,
  );
  state.cursor = end;
}

function handleJinjaStatement(state: MaskState, start: number, end: number): number | undefined {
  const directive = state.text
    .slice(start + 2, end - 2)
    .replace(/^[+-]/, '')
    .trimStart();
  const name = /^[a-z][a-z0-9_]*/.exec(directive)?.[0];
  if (name === 'raw') {
    const rawEnd = /\{%[+-]?\s*endraw\s*[+-]?%\}/g;
    rawEnd.lastIndex = end;
    if (!rawEnd.exec(state.text)) return undefined;
    const rawEndIndex = rawEnd.lastIndex;
    if (!state.blocks.length) appendMasked(state, start, rawEndIndex, '{%', '%}');
    return rawEndIndex;
  }
  if (name && (blockStarts.has(name) || (name === 'set' && !directive.includes('=')))) {
    if (!state.blocks.length) state.blockStart = start;
    state.blocks.push(name);
    return end;
  }
  if (name?.startsWith('end')) {
    if (state.blocks.pop() !== name.slice(3)) return undefined;
    if (!state.blocks.length) appendMasked(state, state.blockStart, end, '{%', '%}');
    return end;
  }
  if (name && (simpleTags.has(name) || name === 'set')) {
    if (!state.blocks.length) appendMasked(state, start, end, '{%', '%}');
    return end;
  }
  return (name === 'else' || name === 'elif') && state.blocks.length ? end : undefined;
}

/** Preserves UTF-16 offsets and line breaks while removing template-only text from the HTML tokenizer's input. */
function maskJinja(text: string): string | undefined {
  const tag = /\{([{%#])/g;
  const state: MaskState = { text, pieces: [], blocks: [], cursor: 0, blockStart: 0 };
  for (let match = tag.exec(text); match; match = tag.exec(text)) {
    const start = match.index;
    const kind = match[1];
    const closing = kind === '{' ? '}}' : kind + '}';
    const end =
      kind === '#'
        ? ((i) => (i < 0 ? -1 : i + closing.length))(text.indexOf(closing, tag.lastIndex))
        : tagEnd(text, tag.lastIndex, closing);
    if (end < 0) return;
    if (kind !== '%') {
      if (!state.blocks.length) appendMasked(state, start, end, match[0], closing);
      tag.lastIndex = end;
      continue;
    }
    const next = handleJinjaStatement(state, start, end);
    if (next === undefined) return;
    tag.lastIndex = next;
  }
  if (state.blocks.length) return;
  return state.pieces.join('') + text.slice(state.cursor);
}

export { jinjaHtmlFile, maskJinja };
