// Which allowlist patterns close a value for a sink. The general closed-alphabet check
// (pg-identifier-guards) rejects a dot or a space because some sinks give them meaning, but accepts
// `*`, `(` and `)`. For the sinks below a pattern closes the value only when it can match none of the
// characters that sink treats as syntax, and a single character class such as `/^[a-zA-Z0-9_.%]+$/`
// qualifies even when the general check rejects it.
import { ts } from '../../performance/engine/compiler.js';
import { constInitializer, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import { isClosedAnchoredRegex, isValidation } from '../pg-identifier-guards.js';
import type { Expression } from 'typescript';
import type { CheckerAdapter, SinkKind } from '../../shared/types.js';

// Shell metacharacters, quotes, globs, whitespace (argument splitting) and cmd.exe's `^`.
const shellSyntax = ' \t\r\n\v\f;&|`$()<>\\\'"*?[]{}~!#^';
// RFC 4515 filter syntax.
const ldapFilterSyntax = '*()\\\0';
// Calls and template literals in evaluated code.
const codeSyntax = '()`';
const sinkSyntax: Partial<Record<SinkKind, string>> = { shell: shellSyntax, ldap: ldapFilterSyntax, code: codeSyntax };
// Sinks whose listed syntax is complete, so a single class that leaves it out closes the value even
// with a dot or a space. Evaluated code has more syntax than its list (property access, operators).
const singleClassSinks = new Set<SinkKind>(['shell', 'ldap']);

// `^[class]+$`, `^[class]*$` or `^[class]{n,m}$`, with no flag other than `i`.
const singleClassPattern = /^\/\^\[([^\]^][^\]]*)\](?:[+*]|\{\d+(?:,\d*)?\})\$\/i?$/;
const quantifierBraces = /^\{\d+(?:,\d*)?\}/;
const patternSyntax = '^$()|?*+';
const escapedLiteral = /[\\^$.*+?()[\]{}|/-]/;
const classEscapes: Record<string, string> = {
  d: '0123456789',
  w: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_',
  s: ' \t\r\n\v\f',
};

// The characters of one class item and the index after it, or undefined for an escape it cannot
// bound (`\S`, `\x41`, `\p{L}`, `\b`).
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

// The index of the `]` closing the class opened at `start`, skipping escapes.
function classEnd(source: string, start: number) {
  for (let index = start + 1; index < source.length; index++) {
    if (source[index] === '\\') index++;
    else if (source[index] === ']') return index;
  }
  return -1;
}

// Whether a pattern source can match any of `forbidden`; undefined when it cannot be read.
function sourceAllows(source: string, forbidden: string): boolean | undefined {
  for (let index = 0; index < source.length;) {
    const char = source[index];
    if (char === '[') {
      const end = classEnd(source, index);
      const body = source.slice(index + 1, end);
      if (end < 0 || body.startsWith('^')) return;
      const allows = classAllows(body, forbidden);
      if (allows !== false) return allows;
      index = end + 1;
    } else if (char === '\\') {
      const item = classItem(source, index);
      if (!item) return;
      if ([...item[0]].some((literal) => forbidden.includes(literal))) return true;
      index = item[1];
    } else if (char === '(' && source[index + 1] === '?') {
      // Only a non-capturing group is read; lookarounds and named groups are not.
      if (source[index + 2] !== ':') return;
      index += 3;
    } else if (char === '{' && quantifierBraces.test(source.slice(index))) {
      index = source.indexOf('}', index) + 1;
    } else if (patternSyntax.includes(char)) {
      index++;
    } else {
      if (forbidden.includes(char)) return true;
      index++;
    }
  }
  return false;
}

/**
 * Whether an allowlist pattern closes the value for `sinkKind`: a closed anchored pattern, and for a
 * sink with listed syntax, one that can match none of that syntax (for shell and LDAP sinks, also a
 * single class the closed check rejects).
 */
function closesForSink(node: Expression, sinkKind: SinkKind | undefined, checker: CheckerAdapter): boolean {
  const forbidden = sinkKind && sinkSyntax[sinkKind];
  if (!forbidden) return isClosedAnchoredRegex(node, checker);
  let pattern = unwrapExpression(node);
  if (ts.isIdentifier(pattern)) pattern = constInitializer(pattern, checker) ?? pattern;
  if (!ts.isRegularExpressionLiteral(pattern)) return false;
  const literal = pattern.text;
  const readable =
    isClosedAnchoredRegex(pattern, checker) || (singleClassSinks.has(sinkKind) && singleClassPattern.test(literal));
  return readable && sourceAllows(literal.slice(1, literal.lastIndexOf('/')), forbidden) === false;
}

// `pattern.test(name)` with a pattern that closes the value for `sinkKind`, or a literal-list check.
function sinkValidation(condition: Expression, name: string, sinkKind: SinkKind | undefined, checker: CheckerAdapter) {
  const call = unwrapExpression(condition);
  const callee = ts.isCallExpression(call) ? unwrapExpression(call.expression) : undefined;
  if (!callee || !ts.isPropertyAccessExpression(callee) || callee.name.text !== 'test')
    return isValidation(condition, name, checker);
  return (
    ts.isCallExpression(call) && call.arguments.length === 1 && closesForSink(callee.expression, sinkKind, checker)
  );
}

export { closesForSink, sinkValidation };
