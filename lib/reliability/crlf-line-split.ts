// File text split on a literal '\n' keeps the '\r' of every CRLF line ending, which can change the result of an exact comparison
// (`=== '## [Unreleased]'`, `endsWith`, a `$`-anchored regex, `lines.indexOf(...)`) in a file checked out
// with CRLF endings. LF-only files behave as intended.
import { ts } from '../performance/engine/compiler.js';
import { walkNodes } from './walk.js';
import { isAccess, isAssignmentOperator, isEqualityOperator, isIgnoredSource } from './source-helpers.js';
import {
  effectiveProperty,
  isUnshadowedGlobal,
  resolveImportedBinding,
  staticMemberName,
  staticPropertyName,
  unwrapExpression,
} from '../shared/analysis/ast-semantics.js';
import { moduleName } from '../security/bindings.js';
import type { CheckerAdapter, Finding } from '../shared/types.js';
import type {
  ArrowFunction,
  CallExpression,
  ElementAccessExpression,
  Expression,
  FunctionDeclaration,
  FunctionExpression,
  Identifier,
  Node,
  SourceFile,
  VariableDeclaration,
} from 'typescript';

type FsModule = 'fs' | 'fs/promises';
type LocalFunction = ArrowFunction | FunctionDeclaration | FunctionExpression;

interface Scan {
  readonly sourceFile: SourceFile;
  readonly checker: CheckerAdapter;
}

const maxFollowDepth = 4;
const maxDerivedArrays = 8;
const lineCallbacks = new Set([
  'every',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flatMap',
  'forEach',
  'map',
  'some',
]);
const elementPreservingMethods = new Set(['filter', 'slice']);
const lineSearchMethods = new Set(['includes', 'indexOf', 'lastIndexOf']);
const whitespaceTrims = new Set(['trim', 'trimEnd', 'trimStart']);
const literalEndPattern = /^\^?[^\\^$.*+?()[\]{}|\r\n]+\$$/;
const textEncodings = new Set(['utf8', 'utf-8', 'utf16le', 'utf-16le', 'ucs2', 'ucs-2', 'latin1', 'binary', 'ascii']);

// The node whose parent shows how a value is used, past parentheses, `as`, `!` and `satisfies`.
function outermost(node: Node): Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current.parent) ||
    ts.isAsExpression(current.parent) ||
    ts.isNonNullExpression(current.parent) ||
    ts.isSatisfiesExpression(current.parent) ||
    ts.isTypeAssertionExpression(current.parent)
  )
    current = current.parent;
  return current;
}

// `await using` carries the const flag too.
function isConstDeclaration(declaration: VariableDeclaration): boolean {
  return (
    ts.isVariableDeclarationList(declaration.parent) &&
    (declaration.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const
  );
}

function constInitializer(identifier: Identifier, checker: CheckerAdapter): Expression | undefined {
  const parent = identifier.parent;
  const symbol =
    ts.isShorthandPropertyAssignment(parent) && parent.name === identifier
      ? checker.getShorthandAssignmentValueSymbol(parent)
      : checker.getSymbolAtLocation(identifier);
  const declaration = symbol?.declarations?.[0];
  return declaration && ts.isVariableDeclaration(declaration) && isConstDeclaration(declaration)
    ? declaration.initializer
    : undefined;
}

// A string literal, or a `const` bound to one.
function staticString(expression: Expression | undefined, checker: CheckerAdapter, depth = 0): string | undefined {
  const value = unwrapExpression(expression);
  if (!value) return;
  if (ts.isStringLiteralLike(value)) return value.text;
  if (ts.isIdentifier(value) && depth < maxFollowDepth)
    return staticString(constInitializer(value, checker), checker, depth + 1);
}

// A literal a CRLF line can never equal: one without a '\r' of its own. The empty string is left out because the
// element after a final line break is '' in a CRLF file too, so `line === ''` and `lines.indexOf('')` still match.
function lineLiteral(expression: Expression | undefined, scan: Scan): string | undefined {
  const text = staticString(expression, scan.checker);
  return text === undefined || text === '' || text.includes('\r') ? undefined : text;
}

// Match a nonempty literal suffix with an end anchor, optionally anchored at the start as well.
function endAnchoredRegex(expression: Expression | undefined, scan: Scan, depth = 0): boolean {
  const value = unwrapExpression(expression);
  if (!value) return false;
  if (ts.isIdentifier(value) && depth < maxFollowDepth)
    return endAnchoredRegex(constInitializer(value, scan.checker), scan, depth + 1);
  if (!ts.isRegularExpressionLiteral(value)) return false;
  const separator = value.text.lastIndexOf('/');
  const source = value.text.slice(1, separator);
  const flags = value.text.slice(separator + 1);
  return !/[ms]/.test(flags) && literalEndPattern.test(source);
}

function asFsModule(name: string): FsModule | undefined {
  return name === 'fs' || name === 'fs/promises' ? name : undefined;
}

// `fs`, `fs/promises` and `fs.promises` as an import, a require or a `const` alias of one.
function fsModuleOf(expression: Expression, checker: CheckerAdapter): FsModule | undefined {
  const value = unwrapExpression(expression);
  if (ts.isIdentifier(value)) {
    const binding = resolveImportedBinding(value, checker);
    if (!binding) return;
    if (binding.module === 'fs' && binding.exported === 'promises') return 'fs/promises';
    return binding.exported === '*' || binding.exported === 'default' ? asFsModule(binding.module) : undefined;
  }
  if (ts.isCallExpression(value)) {
    const [specifier] = value.arguments;
    if (value.arguments.length !== 1 || !ts.isStringLiteralLike(specifier)) return;
    return isUnshadowedGlobal(value.expression, 'require', checker)
      ? asFsModule(moduleName(specifier.text))
      : undefined;
  }
  if (isAccess(value) && staticMemberName(value) === 'promises' && fsModuleOf(value.expression, checker) === 'fs')
    return 'fs/promises';
}

function readKind(call: CallExpression, checker: CheckerAdapter): 'sync' | 'promise' | undefined {
  const callee = unwrapExpression(call.expression);
  let module: FsModule | undefined;
  let name: string | undefined;
  if (ts.isIdentifier(callee)) {
    const binding = resolveImportedBinding(callee, checker);
    module = binding && asFsModule(binding.module);
    name = binding?.exported;
  } else if (isAccess(callee)) {
    module = fsModuleOf(callee.expression, checker);
    name = staticMemberName(callee);
  }
  if (module === 'fs' && name === 'readFileSync') return 'sync';
  if (module === 'fs/promises' && name === 'readFile') return 'promise';
}

function isTextEncoding(encoding: string | undefined): boolean {
  return encoding !== undefined && textEncodings.has(encoding.toLowerCase());
}

function isDefaultEncoding(encoding: Expression | undefined, checker: CheckerAdapter): boolean {
  const value = unwrapExpression(encoding);
  return !value || value.kind === ts.SyntaxKind.NullKeyword || isUnshadowedGlobal(value, 'undefined', checker);
}

function readEncoding(call: CallExpression, checker: CheckerAdapter): 'text' | 'buffer' | undefined {
  const options = unwrapExpression(call.arguments.at(1));
  let encoding = options;
  if (options && ts.isObjectLiteralExpression(options)) {
    const property = effectiveProperty(options, 'encoding');
    if (property === 'unknown') return;
    if (!property && options.properties.some((member) => staticPropertyName(member.name) === '__proto__')) return;
    if (property && !ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property)) return;
    encoding = property && (ts.isPropertyAssignment(property) ? property.initializer : property.name);
  }
  const name = staticString(encoding, checker);
  if (isTextEncoding(name)) return 'text';
  if (name === '' || isDefaultEncoding(encoding, checker)) return 'buffer';
}

// The call of `method` on `receiver`: `receiver.method(...)` or `receiver['method'](...)`.
function methodCall(receiver: Node, method?: (name: string) => boolean): CallExpression | undefined {
  const outer = outermost(receiver);
  const access = outer.parent;
  if (!isAccess(access) || access.expression !== outer) return;
  const name = staticMemberName(access);
  if (name === undefined || (method && !method(name))) return;
  const call = access.parent;
  return ts.isCallExpression(call) && call.expression === access ? call : undefined;
}

function methodName(call: CallExpression): string | undefined {
  return staticMemberName(call.expression);
}

// The string a file read evaluates to: the read itself with an encoding, its `await` for fs/promises, or a
// `.toString()` of the buffer.
function readText(call: CallExpression, checker: CheckerAdapter): Expression | undefined {
  const kind = readKind(call, checker);
  if (!kind) return;
  let value: Expression = call;
  if (kind === 'promise') {
    const awaited = outermost(call).parent;
    if (!ts.isAwaitExpression(awaited)) return;
    value = awaited;
  }
  const encoding = readEncoding(call, checker);
  if (encoding === 'text') return value;
  if (encoding !== 'buffer') return;
  const conversion = methodCall(value, (name) => name === 'toString');
  if (!conversion) return;
  const [codec] = conversion.arguments;
  const codecValue = unwrapExpression(codec);
  if (
    !codecValue ||
    isUnshadowedGlobal(codecValue, 'undefined', checker) ||
    isTextEncoding(staticString(codec, checker))
  )
    return conversion;
}

function references(name: Identifier, declaration: Node, scope: Node, checker: CheckerAdapter): Identifier[] {
  const found: Identifier[] = [];
  walkNodes(scope, (node) => {
    if (
      ts.isIdentifier(node) &&
      node !== name &&
      node.text === name.text &&
      checker.getSymbolAtLocation(node)?.declarations?.includes(declaration)
    )
      found.push(node);
  });
  return found;
}

function isWritten(reference: Node): boolean {
  const outer = outermost(reference);
  const parent = outer.parent;
  return ts.isBinaryExpression(parent) && parent.left === outer && isAssignmentOperator(parent.operatorToken.kind);
}

function isFunctionValue(node: Node | undefined): node is ArrowFunction | FunctionExpression {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
}

// An inline callback, or a function declared in this file that a name refers to.
function localFunction(expression: Expression | undefined, scan: Scan): LocalFunction | undefined {
  const value = unwrapExpression(expression);
  if (!value) return;
  if (isFunctionValue(value)) return value;
  if (!ts.isIdentifier(value)) return;
  const declarations = scan.checker.getSymbolAtLocation(value)?.declarations ?? [];
  for (const declaration of declarations) {
    if (declaration.getSourceFile().fileName !== scan.sourceFile.fileName) return;
    if (ts.isFunctionDeclaration(declaration) && declaration.body) return declaration;
    if (ts.isVariableDeclaration(declaration) && isConstDeclaration(declaration)) {
      const initializer = unwrapExpression(declaration.initializer);
      return isFunctionValue(initializer) ? initializer : undefined;
    }
  }
}

// The references of a simple, never reassigned parameter.
function parameterReferences(fn: LocalFunction, index: number, scan: Scan): Identifier[] {
  const parameter = fn.parameters.at(index);
  if (!parameter || parameter.dotDotDotToken || !ts.isIdentifier(parameter.name)) return [];
  const found = references(parameter.name, parameter, fn, scan.checker);
  return found.some(isWritten) ? [] : found;
}

function returningFunction(outer: Node): LocalFunction | undefined {
  const parent = outer.parent;
  if (ts.isArrowFunction(parent) && parent.body === outer) return parent;
  if (!ts.isReturnStatement(parent)) return;
  const fn = ts.findAncestor(parent, ts.isFunctionLike);
  return fn && (ts.isFunctionDeclaration(fn) || isFunctionValue(fn)) ? fn : undefined;
}

// The calls of a function declared in this file under a name.
function callsOf(fn: LocalFunction, scan: Scan): CallExpression[] {
  let name: Identifier | undefined;
  let declaration: Node = fn;
  if (ts.isFunctionDeclaration(fn)) name = fn.name;
  else {
    const holder = outermost(fn).parent;
    if (ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name) && isConstDeclaration(holder)) {
      name = holder.name;
      declaration = holder;
    }
  }
  if (!name) return [];
  const calls: CallExpression[] = [];
  for (const reference of references(name, declaration, scan.sourceFile, scan.checker)) {
    const outer = outermost(reference);
    if (ts.isCallExpression(outer.parent) && outer.parent.expression === outer) calls.push(outer.parent);
  }
  return calls;
}

// Where the same value shows up next: the references of a `const` it initializes, the parameter of a function in
// this file it is passed to, and the calls of a function in this file that returns it.
function nextValues(value: Expression, scan: Scan, seen: Set<Node>): Expression[] {
  const outer = outermost(value);
  const parent = outer.parent;
  if (ts.isVariableDeclaration(parent)) {
    if (parent.initializer !== outer || !ts.isIdentifier(parent.name) || !isConstDeclaration(parent)) return [];
    if (seen.has(parent)) return [];
    seen.add(parent);
    return references(parent.name, parent, scan.sourceFile, scan.checker);
  }
  if (ts.isCallExpression(parent) && parent.expression !== outer) {
    const fn = localFunction(parent.expression, scan);
    const parameter = fn?.parameters[parent.arguments.findIndex((argument) => argument === outer)];
    if (!fn || !parameter || seen.has(parameter)) return [];
    seen.add(parameter);
    return parameterReferences(fn, fn.parameters.indexOf(parameter), scan);
  }
  const fn = returningFunction(outer);
  if (!fn || seen.has(fn)) return [];
  seen.add(fn);
  // With multiple call sites, a returned value may come from a different argument.
  const calls = callsOf(fn, scan);
  return calls.length === 1 ? calls : [];
}

function sameValues(root: Expression, scan: Scan): Expression[] {
  const found: Expression[] = [];
  const seen = new Set<Node>();
  const pending = [{ value: root, depth: 0 }];
  for (let item = pending.pop(); item; item = pending.pop()) {
    found.push(item.value);
    if (item.depth >= maxFollowDepth) continue;
    for (const value of nextValues(item.value, scan, seen)) pending.push({ value, depth: item.depth + 1 });
  }
  return found;
}

// `text.split('\n')`, also after `trim()`, `trimEnd()` or `trimStart()`.
function newlineSplit(text: Expression, scan: Scan): CallExpression | undefined {
  let call = methodCall(text);
  while (call) {
    const name = methodName(call);
    if (name === 'split') return staticString(call.arguments.at(0), scan.checker) === '\n' ? call : undefined;
    if (name === undefined || !whitespaceTrims.has(name)) return;
    call = methodCall(call);
  }
}

// The exact comparison a line takes part in, if any.
function exactComparison(line: Expression, scan: Scan): Node | undefined {
  const outer = outermost(line);
  const parent = outer.parent;
  const literal = (expression: Expression | undefined): boolean => lineLiteral(expression, scan) !== undefined;
  if (ts.isBinaryExpression(parent) && isEqualityOperator(parent.operatorToken.kind))
    return literal(parent.left === outer ? parent.right : parent.left) ? parent : undefined;
  if (ts.isSwitchStatement(parent) && parent.expression === outer)
    return parent.caseBlock.clauses.find((clause) => ts.isCaseClause(clause) && literal(clause.expression));
  const call = methodCall(outer);
  if (call) {
    const name = methodName(call);
    const [argument] = call.arguments;
    if (name === 'endsWith') return call.arguments.length === 1 && literal(argument) ? call : undefined;
    if (name === 'match') return endAnchoredRegex(argument, scan) ? call : undefined;
    return;
  }
  if (!ts.isCallExpression(parent) || parent.arguments[0] !== outer || !isAccess(parent.expression)) return;
  const name = staticMemberName(parent.expression);
  return (name === 'test' || name === 'exec') && endAnchoredRegex(parent.expression.expression, scan)
    ? parent
    : undefined;
}

function forOfLineReferences(outer: Node, scan: Scan): Identifier[] {
  const loop = outer.parent;
  if (!ts.isForOfStatement(loop) || loop.expression !== outer) return [];
  const list = loop.initializer;
  if (!ts.isVariableDeclarationList(list)) return [];
  const [declaration] = list.declarations;
  if (!declaration || !ts.isIdentifier(declaration.name)) return [];
  const found = references(declaration.name, declaration, loop, scan.checker);
  return found.some(isWritten) ? [] : found;
}

function isNumericIndex(access: ElementAccessExpression): boolean {
  const name = staticMemberName(access);
  return name === undefined || /^\d+$/.test(name);
}

interface LineSources {
  lines: Expression[];
  searches: CallExpression[];
  derived: CallExpression[];
  // `lines[i] = lines[i].trimEnd()` may strip the '\r' in place.
  rewritten: boolean;
}

// How one occurrence of the lines array hands out its lines.
function collectLines(array: Expression, scan: Scan, sources: LineSources): void {
  const outer = outermost(array);
  const parent = outer.parent;
  sources.lines.push(...forOfLineReferences(outer, scan));
  if (ts.isElementAccessExpression(parent) && parent.expression === outer && isNumericIndex(parent)) {
    if (isWritten(parent)) sources.rewritten = true;
    else sources.lines.push(parent);
  }
  const call = methodCall(outer);
  const name = call && methodName(call);
  if (!call || name === undefined) return;
  if (name === 'at') sources.lines.push(call);
  else if (lineSearchMethods.has(name)) sources.searches.push(call);
  else if (lineCallbacks.has(name)) {
    const fn = localFunction(call.arguments.at(0), scan);
    if (fn) sources.lines.push(...parameterReferences(fn, 0, scan));
  }
  if (elementPreservingMethods.has(name)) sources.derived.push(call);
}

function firstExactMatch(split: CallExpression, scan: Scan): Node | undefined {
  const sources: LineSources = { lines: [], searches: [], derived: [split], rewritten: false };
  for (let index = 0; index < sources.derived.length && index < maxDerivedArrays; index++)
    for (const value of sameValues(sources.derived[index], scan)) collectLines(value, scan, sources);
  if (sources.rewritten) return;
  const search = sources.searches.find((call) => lineLiteral(call.arguments.at(0), scan) !== undefined);
  if (search) return search;
  for (const root of sources.lines) {
    for (const line of sameValues(root, scan)) {
      const comparison = exactComparison(line, scan);
      if (comparison) return comparison;
    }
  }
}

// Code that already mentions '\r' near the split or the comparison is taken to handle CRLF itself.
function mentionsCarriageReturn(node: Node, sourceFile: SourceFile): boolean {
  const container = ts.findAncestor(node.parent, ts.isFunctionLike) ?? sourceFile;
  return container.getText(sourceFile).includes('\\r');
}

function checkCrlfLineSplit(sourceFile: SourceFile, file: string, checker: CheckerAdapter): Finding[] {
  const text = sourceFile.text;
  if (!text.includes('readFile') || !text.includes('split') || isIgnoredSource(sourceFile, file)) return [];
  const scan: Scan = { sourceFile, checker };
  const splits = new Set<CallExpression>();
  walkNodes(sourceFile, (node) => {
    if (!ts.isCallExpression(node)) return;
    const read = readText(node, checker);
    if (!read) return;
    for (const value of sameValues(read, scan)) {
      const split = newlineSplit(value, scan);
      if (split) splits.add(split);
    }
  });
  const findings: Finding[] = [];
  for (const split of splits) {
    if (mentionsCarriageReturn(split, sourceFile)) continue;
    const comparison = firstExactMatch(split, scan);
    if (!comparison || mentionsCarriageReturn(comparison, sourceFile)) continue;
    const position = sourceFile.getLineAndCharacterOfPosition(split.getStart(sourceFile));
    const comparedLine = sourceFile.getLineAndCharacterOfPosition(comparison.getStart(sourceFile)).line + 1;
    findings.push({
      file,
      line: position.line + 1,
      column: position.character + 1,
      ruleId: 'crlf-unsafe-line-split',
      message: `This file text is split on '\\n' alone, so in a file with CRLF line endings terminated lines keep a trailing '\\r' which can change the result of the exact comparison on line ${comparedLine} in this file. Split on /\\r?\\n/ or normalize the line endings first.`,
      contextualReason:
        'Only files with CRLF line endings are affected, such as a Windows checkout with Git core.autocrlf; LF-only files compare as intended.',
    });
  }
  return findings.sort(
    (left, right) => (left.line ?? 0) - (right.line ?? 0) || (left.column ?? 0) - (right.column ?? 0),
  );
}

export { checkCrlfLineSplit };
