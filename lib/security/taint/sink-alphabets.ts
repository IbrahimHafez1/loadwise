// A guard such as `/^[a-zA-Z0-9_.%]+$/.test(value)` pins the value to one character class. The
// general closed-alphabet check (pg-identifier-guards) rejects a dot or a space because some sinks
// give them meaning; for the sinks below the class is safe when it excludes every character that
// sink treats as syntax.
import { ts } from '../../performance/engine/compiler.js';
import { constInitializer, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import type { Expression } from 'typescript';
import type { CheckerAdapter, SinkKind } from '../../shared/types.js';

// Shell metacharacters, quotes, globs, whitespace (argument splitting) and cmd.exe's `^`.
const shellSyntax = ' \t\r\n\v\f;&|`$()<>\\\'"*?[]{}~!#^';
// RFC 4515 filter syntax.
const ldapFilterSyntax = '*()\\\0';
const sinkSyntax: Partial<Record<SinkKind, string>> = { shell: shellSyntax, ldap: ldapFilterSyntax };

// `^[class]+$`, `^[class]*$` or `^[class]{n,m}$`, with no flag other than `i`.
const singleClassPattern = /^\/\^\[([^\]^][^\]]*)\](?:[+*]|\{\d+(?:,\d*)?\})\$\/i?$/;
const escapedLiteral = /[\\^$.*+?()[\]{}|/-]/;
const classEscapes: Record<string, string> = {
  d: '0123456789',
  w: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_',
  s: ' \t\r\n\v\f',
};

// The characters of one class item and the index after it, or undefined for an escape it cannot
// bound (`\S`, `\x41`, `\p{L}`).
function classItem(body: string, index: number): [string, number] | undefined {
  if (body[index] !== '\\') return [body[index], index + 1];
  const escaped = body[index + 1];
  if (escaped === undefined) return;
  if (classEscapes[escaped]) return [classEscapes[escaped], index + 2];
  return escapedLiteral.test(escaped) ? [escaped, index + 2] : undefined;
}

// Whether the class can match any of `forbidden`; undefined when the class cannot be read.
function classAllows(body: string, forbidden: string): boolean | undefined {
  for (let index = 0; index < body.length;) {
    const item = classItem(body, index);
    if (!item) return;
    const [start, next] = item;
    if (body[next] === '-' && next + 1 < body.length && start.length === 1) {
      const end = classItem(body, next + 1);
      if (!end || end[0].length !== 1) return;
      const [low, high] = [start.codePointAt(0) ?? 0, end[0].codePointAt(0) ?? 0];
      if ([...forbidden].some((char) => (char.codePointAt(0) ?? -1) >= low && (char.codePointAt(0) ?? -1) <= high))
        return true;
      index = end[1];
      continue;
    }
    if ([...start].some((char) => forbidden.includes(char))) return true;
    index = next;
  }
  return false;
}

/** An anchored pattern that leaves out every character `sinkKind` treats as syntax. */
function patternExcludesSinkSyntax(node: Expression, sinkKind: SinkKind | undefined, checker: CheckerAdapter) {
  const forbidden = sinkKind && sinkSyntax[sinkKind];
  let pattern = unwrapExpression(node);
  if (ts.isIdentifier(pattern)) pattern = constInitializer(pattern, checker) ?? pattern;
  if (!forbidden || !ts.isRegularExpressionLiteral(pattern)) return false;
  const body = singleClassPattern.exec(pattern.text)?.[1];
  return body !== undefined && classAllows(body, forbidden) === false;
}

/** `pattern.test(value)` with such a pattern. */
function excludesSinkSyntax(condition: Expression, sinkKind: SinkKind | undefined, checker: CheckerAdapter): boolean {
  const call = unwrapExpression(condition);
  if (!ts.isCallExpression(call) || call.arguments.length !== 1) return false;
  const callee = unwrapExpression(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'test') return false;
  return patternExcludesSinkSyntax(callee.expression, sinkKind, checker);
}

export { excludesSinkSyntax, patternExcludesSinkSyntax };
