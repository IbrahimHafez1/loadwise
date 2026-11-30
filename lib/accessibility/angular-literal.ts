import type { SourceFile, StringLiteralLike } from 'typescript';
import { templateDocument } from './template-elements.js';

// A TypeScript escape consumes one cooked UTF-16 unit except for line continuations (zero)
// and a braced Unicode code point outside the BMP (two). CRLF in a template cooks to LF.
const sourceEscape =
  /\\(?:\r\n|u\{[\da-fA-F]+\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|[0-3][0-7]{0,2}|[4-7][0-7]?|[\s\S])|\r\n?/g;

function cookedWidth(spelling: string): number {
  if (/^\\[\r\n\u2028\u2029]/.test(spelling)) return 0;
  if (spelling.startsWith('\\u{') && Number.parseInt(spelling.slice(3, -1), 16) > 0xffff) return 2;
  return 1;
}

function angularLiteralDocument(file: string, sourceFile: SourceFile, literal: StringLiteralLike) {
  const start = literal.getStart(sourceFile) + 1;
  const end = literal.getEnd() - 1;
  const raw = sourceFile.text.slice(start, end);
  if (raw === literal.text) return templateDocument(file, sourceFile.text, 'angular', start, end);

  const sourceOffsets: number[] = [];
  let rawOffset = 0;
  for (const escape of raw.matchAll(sourceEscape)) {
    while (rawOffset < escape.index) sourceOffsets.push(start + rawOffset++);
    for (let unit = 0; unit < cookedWidth(escape[0]); unit++) sourceOffsets.push(start + rawOffset);
    rawOffset += escape[0].length;
  }
  while (rawOffset < raw.length) sourceOffsets.push(start + rawOffset++);
  // Invalid/unfinished literals can appear in editor buffers. Suppress uncertain locations.
  if (sourceOffsets.length !== literal.text.length) return;
  sourceOffsets.push(end);
  const positionAt = (cookedOffset: number) => {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(sourceOffsets[cookedOffset]);
    return { line: line + 1, column: character + 1 };
  };
  return templateDocument(file, literal.text, 'angular', 0, literal.text.length, positionAt);
}

export { angularLiteralDocument };
