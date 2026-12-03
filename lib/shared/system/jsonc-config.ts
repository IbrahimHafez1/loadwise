import { createRequire } from 'node:module';
import type * as TypeScript from 'typescript';

const requireModule = createRequire(import.meta.url);
// An unfinished string still consumes its contents so escaped quotes are never rescanned.
const stringToken = /"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)/.source;
const commentsAndStrings = new RegExp(String.raw`${stringToken}|//[^\r\n]*|/\*[\s\S]*?(?:\*/|$)`, 'g');
const trailingCommasAndStrings = new RegExp(String.raw`${stringToken}|,\s*([}\]])`, 'g');

function jsoncError(filename: string, source: string, offset: number | undefined, detail = 'Invalid JSON syntax') {
  if (offset === undefined) return new Error('Invalid JSONC in ' + filename);
  const lines = source.slice(0, offset).split(/\r\n|\r|\n/);
  const column = (lines.at(-1)?.length ?? 0) + 1;
  return new Error('Invalid JSONC in ' + filename + ':' + lines.length + ':' + column + ': ' + detail);
}

function maskJsonComments(filename: string, source: string): string {
  // Spacing keeps V8 and duplicate-key offsets in the original text, including escaped quotes.
  return source.replaceAll(commentsAndStrings, (token, offset: number) => {
    if (token.startsWith('"')) return token;
    if (token.startsWith('/*') && (token.length < '/**/'.length || !token.endsWith('*/')))
      throw jsoncError(filename, source, offset, 'Unterminated block comment');
    return token.replaceAll(/[^\r\n]/g, ' ');
  });
}

function jsoncSyntaxError(filename: string, source: string, error: SyntaxError): Error {
  const position = / at position (\d+)(?: \(line \d+ column \d+\))?$/.exec(error.message);
  if (position) return jsoncError(filename, source, Number(position[1]));
  if (error.message === 'Unexpected end of JSON input') return jsoncError(filename, source, source.length);

  // Some V8 diagnostics include a snippet of policy data and no position. Use the already
  // installed compiler only for those failures, and never include the input text in the error.
  const compiler: Pick<typeof TypeScript, 'parseConfigFileTextToJson'> = requireModule('typescript');
  const offset = compiler.parseConfigFileTextToJson(filename, source).error?.start;
  if (offset !== undefined) return jsoncError(filename, source, offset);

  // TypeScript accepts trailing commas in its configuration format. JSON.parse still rejects them.
  for (const match of source.matchAll(trailingCommasAndStrings)) {
    if (match[1]) return jsoncError(filename, source, match.index + match[0].length - 1, 'Trailing comma');
  }
  return jsoncError(filename, source, undefined);
}

export { jsoncSyntaxError, maskJsonComments };
