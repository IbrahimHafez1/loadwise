// Split plain SQLite/T-SQL statements without treating quoted semicolons as boundaries.
const parts =
  /--[^\r\n]*|\/\*|'(?:(?:'')|[^'])*(?:'|$)|"(?:(?:"")|[^"])*(?:"|$)|\[(?:(?:\]\])|[^\]])*(?:\]|$)|`(?:(?:``)|[^`])*(?:`|$)|;|[^\s"'[`;/-]+|[^\s]/gy;

function commentEnd(text: string, start: number, nested: boolean): number {
  let depth = 1;
  for (let index = start + 2; index < text.length; index++) {
    if (nested && text.startsWith('/*', index)) {
      depth++;
      index++;
    } else if (text.startsWith('*/', index)) {
      if (--depth === 0) return index + 2;
      index++;
    }
  }
  return text.length;
}

export function localStatements(
  text: string,
  batchSeparators = false,
): { text: string; offset: number; batch: number }[] {
  const results: { text: string; offset: number; batch: number }[] = [];
  let start = -1;
  let cursor = 0;
  let batch = 0;
  const finish = (end: number) => {
    if (start !== -1) results.push({ text: text.slice(start, end).trimEnd(), offset: start, batch });
    start = -1;
  };
  while (cursor < text.length) {
    if (/\s/.test(text[cursor])) {
      cursor++;
      continue;
    }
    parts.lastIndex = cursor;
    const token = parts.exec(text)?.[0];
    if (!token) break;
    const next = parts.lastIndex;
    if (token === '/*') cursor = commentEnd(text, cursor, batchSeparators);
    else if (token.startsWith('--')) cursor = next;
    else {
      const separator =
        batchSeparators &&
        /^go$/i.test(token) &&
        /^[\t ]*$/.test(text.slice(text.lastIndexOf('\n', cursor - 1) + 1, cursor)) &&
        /^[\t ]*(?:[1-9]\d*[\t ]*)?(?:--[^\r\n]*)?(?:\r?\n|$)/.exec(text.slice(next));
      if (token === ';' || separator) finish(cursor);
      else if (start === -1) start = cursor;
      if (separator) batch++;
      cursor = next + (separator ? separator[0].length : 0);
    }
  }
  finish(text.length);
  return results;
}
