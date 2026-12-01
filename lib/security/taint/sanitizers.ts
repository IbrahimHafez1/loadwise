// Values that cannot carry injectable text (design section 2.4).
import { ts } from '../../performance/engine/compiler.js';
import { importedFrom } from '../bindings.js';
import { isBuiltinReference, isGuardedUse } from './guards.js';
import type { CallExpression, Expression, Identifier, Node } from 'typescript';
import type { CheckerAdapter, SinkKind, TypeAdapter } from '../../shared/types.js';

// Functions whose result is a number or boolean for every input.
const numericFunctions = new Set(['Number', 'parseInt', 'parseFloat', 'BigInt', 'Boolean']);
const regexMetacharacters = /[.*+?^${}()|[\]\\]/g;
const rfc4515RequiredEscapes = ['\\', '*', '(', ')'];

// A name that a project declaration shadows (`const parseInt = (v) => v`) is not the built-in and
// earns no credit.
function isNumericCall(call: CallExpression, checker: CheckerAdapter) {
  const callee = ts.skipOuterExpressions(call.expression);
  const isBuiltin = (identifier: Identifier) => isBuiltinReference(identifier, checker);
  if (ts.isIdentifier(callee)) return numericFunctions.has(callee.text) && isBuiltin(callee);
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    isBuiltin(callee.expression) &&
    (callee.expression.text === 'Math' ||
      (callee.expression.text === 'Number' && ['parseInt', 'parseFloat'].includes(callee.name.text)))
  );
}

function isDate(type: TypeAdapter) {
  return type.getSymbol()?.name === 'Date';
}

function scalarOnly(type: TypeAdapter): boolean {
  const flags = ts.TypeFlags;
  if (type.isUnion()) return (type.types ?? []).every(scalarOnly);
  if (
    type.flags &
    (flags.NumberLike | flags.BigIntLike | flags.BooleanLike | flags.EnumLike | flags.Null | flags.Undefined)
  )
    return true;
  return !!(type.flags & flags.StringLiteral) || isDate(type);
}

// A resolved number, bigint, boolean, enum, Date or string-literal union. any, unknown and
// unresolved types never prune, so missing packages can only remove pruning, never add it.
function isPrunedType(node: Node, checker: CheckerAdapter) {
  const type = checker.getTypeAtLocation(node);
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) return false;
  if (
    type.isUnion() &&
    (type.types ?? []).every((member) => member.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined))
  )
    return false;
  return scalarOnly(type);
}

// The identifier passed a guard that pins its value before `use` (see guards.cjs), and is not
// reassigned.
function isGuarded(identifier: Identifier, use: Node, checker: CheckerAdapter, filename?: boolean) {
  return isGuardedUse(identifier, use, checker, filename);
}

// Sink kinds where a string can do no harm, only an object (`{ "$ne": null }`).
function stringIsSafe(sinkKind: SinkKind) {
  return sinkKind === 'nosql';
}

function couldBeString(node: Node, checker: CheckerAdapter) {
  const type = checker.getTypeAtLocation(node);
  const stringFlags = ts.TypeFlags.StringLike | ts.TypeFlags.Any | ts.TypeFlags.Unknown;
  return (type.isUnion() ? (type.types ?? []) : [type]).some((member) => member.flags & stringFlags);
}

// Recognize the full metacharacter escape without evaluating a regex from source under review.
function isRegexEscape(call: CallExpression, checker: CheckerAdapter) {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee) || (callee.name.text !== 'replace' && callee.name.text !== 'replaceAll'))
    return false;
  const [pattern, replacement] = call.arguments;
  return (
    pattern &&
    ts.isRegularExpressionLiteral(pattern) &&
    pattern.text === regexMetacharacters.toString() &&
    replacement &&
    ts.isStringLiteralLike(replacement) &&
    replacement.text === '\\$&' &&
    couldBeString(callee.expression, checker)
  );
}

// Recognize RFC 4515 LDAP filter escaping: global .replace() covering \, *, (, ), and NUL (\0/\x00/\u0000),
// or ldap-escape's `filter` helper (distinct from `dn` escaping).
function isRfc4515CharClass(patternText: string): boolean {
  const match = patternText.match(/^\/\[(.+)\]\/([a-z]*)$/);
  if (!match || !match[2].includes('g')) return false;
  const body = match[1];
  const hasNul = /\\(?:0|x00|u0000|u\{0+\})/.test(body);
  if (!hasNul) return false;
  const unescaped = body.replaceAll('\\\\', '\u0001');
  return rfc4515RequiredEscapes.every((ch) => (ch === '\\' ? body.includes('\\\\') : unescaped.includes(ch)));
}

function isLdapEscapeModuleMember(expression: Expression, member: 'filter' | 'dn', checker: CheckerAdapter): boolean {
  const node = ts.skipOuterExpressions(expression);
  if (ts.isIdentifier(node)) {
    const binding = importedFrom(node, checker);
    return binding?.module === 'ldap-escape' && binding.exported === member;
  }
  if (ts.isPropertyAccessExpression(node) && node.name.text === member && ts.isIdentifier(node.expression)) {
    const binding = importedFrom(node.expression, checker);
    return binding?.module === 'ldap-escape' && (binding.exported === '*' || binding.exported === 'default');
  }
  return false;
}

function isLdapFilterTag(tag: Expression, checker: CheckerAdapter): boolean {
  return isLdapEscapeModuleMember(tag, 'filter', checker);
}

function isLdapFilterEscape(call: CallExpression, checker: CheckerAdapter): boolean {
  const callee = ts.skipOuterExpressions(call.expression);
  if (isLdapEscapeModuleMember(callee, 'filter', checker)) return true;
  if (!ts.isPropertyAccessExpression(callee) || (callee.name.text !== 'replace' && callee.name.text !== 'replaceAll'))
    return false;
  const [pattern] = call.arguments;
  return Boolean(
    pattern &&
    ts.isRegularExpressionLiteral(pattern) &&
    isRfc4515CharClass(pattern.text) &&
    couldBeString(callee.expression, checker),
  );
}

export {
  isNumericCall,
  isPrunedType,
  isGuarded,
  stringIsSafe,
  couldBeString,
  isRegexEscape,
  isLdapFilterEscape,
  isLdapFilterTag,
};
