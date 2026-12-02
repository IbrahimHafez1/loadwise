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

function sqliteStatementEnd() {
  const head: string[] = [];
  let trigger = false;
  let startsBodyStatement = false;
  let closesTrigger = false;
  return (token: string): boolean => {
    if (token === ';') {
      startsBodyStatement = true;
      return !trigger || closesTrigger;
    }
    if (head.length < 3) {
      head.push(token.toUpperCase());
      trigger =
        head[0] === 'CREATE' &&
        (head[1] === 'TRIGGER' || ((head[1] === 'TEMP' || head[1] === 'TEMPORARY') && head[2] === 'TRIGGER'));
    }
    // The trigger's END follows a body semicolon. CASE … END occurs within a body statement.
    closesTrigger = startsBodyStatement && /^end$/i.test(token);
    startsBodyStatement = false;
    return false;
  };
}

export function localStatements(
  text: string,
  batchSeparators = false,
): { text: string; code: string; offset: number; batch: number }[] {
  const results: { text: string; code: string; offset: number; batch: number }[] = [];
  let start = -1;
  let cursor = 0;
  let batch = 0;
  let codeStart = -1;
  let codeParts: string[] = [];
  let pendingBlockHeader = false;
  let sqliteEnds = batchSeparators ? undefined : sqliteStatementEnd();
  const finish = (end: number) => {
    if (start !== -1)
      results.push({
        text: text.slice(start, end).trimEnd(),
        code: [...codeParts, text.slice(codeStart, end)].join('').trimEnd(),
        offset: start,
        batch,
      });
    start = -1;
    codeParts = [];
    pendingBlockHeader = false;
    if (sqliteEnds) sqliteEnds = sqliteStatementEnd();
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
    if (token === '/*' || token.startsWith('--')) {
      const end = token === '/*' ? commentEnd(text, cursor, batchSeparators) : next;
      if (batchSeparators && start !== -1) {
        codeParts.push(text.slice(codeStart, cursor), ' ');
        codeStart = end;
      }
      cursor = end;
    } else {
      if (pendingBlockHeader && /^(?:BEGIN|CREATE|DROP|ROLLBACK|USE)$/i.test(token)) finish(cursor);
      pendingBlockHeader = batchSeparators && start === -1 && /^BEGIN$/i.test(token);
      const separator =
        batchSeparators &&
        /^go$/i.test(token) &&
        /^[\t ]*$/.test(text.slice(text.lastIndexOf('\n', cursor - 1) + 1, cursor)) &&
        /^[\t ]*(?:[1-9]\d*[\t ]*)?(?:--[^\r\n]*)?(?:\r?\n|$)/.exec(text.slice(next));
      const terminates = sqliteEnds?.(token) ?? token === ';';
      if (terminates || separator) finish(cursor);
      else if (start === -1) start = codeStart = cursor;
      if (separator) batch++;
      cursor = next + (separator ? separator[0].length : 0);
    }
  }
  finish(text.length);
  return results;
}
