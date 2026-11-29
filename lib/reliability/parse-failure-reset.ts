import { ts } from '../performance/engine/compiler.js';
import { walkNodes } from './walk.js';
import { isAccess, isIgnoredSource } from './source-helpers.js';
import {
  forEachExecutedNode,
  isUnshadowedGlobal,
  staticFalsy,
  staticMemberName,
  unwrapExpression,
} from '../shared/analysis/ast-semantics.js';
import type { CheckerAdapter, Finding } from '../shared/types.js';
import type {
  BindingName,
  CallExpression,
  ConciseBody,
  Expression,
  FunctionLikeDeclaration,
  Identifier,
  Node,
  SourceFile,
  TryStatement,
} from 'typescript';
import {
  callSites,
  maxCallerDepth,
  collectWrites,
  enclosingFunctions,
  executedOwner,
  isConstDeclaration,
  isCopy,
  isFunctionNode,
  isLive,
  isParser,
  isPublic,
  memberOf,
  namedFunction,
  outermost,
  parsedReadPath,
  pathKeys,
  readKind,
  referencesOf,
  within,
} from './parse-failure-files.js';
import type { Scan, Write } from './types/parse-failure.js';

// What a `catch` block or a `.catch()` handler does with the failure.
interface Fallback {
  readonly returns: boolean;
  readonly assigned: readonly Expression[];
  // It sets something to `null`, `undefined` or another falsy value, which later code tells apart from data.
  readonly clears: boolean;
  readonly flags: readonly Node[];
}

interface Site {
  readonly report: Node;
  readonly path: Expression;
  readonly owner: FunctionLikeDeclaration | undefined;
  // Writes here run only when the read succeeded.
  readonly region: Node;
  // Writes here run only when it failed.
  readonly fallback: Node;
  // The default goes on to the code after `region` in `owner`.
  readonly continues: boolean;
  // `owner` hands the default to its callers.
  readonly returnsDefault: boolean;
  // The default is kept outside `owner`, where any function of the module can write it.
  readonly moduleState: boolean;
  readonly names: readonly string[];
}
const transientWords = new Set(['cache', 'cached', 'caches', 'temp', 'temporary', 'tmp', 'tmpdir']);

function isProcessExit(call: CallExpression, checker: CheckerAdapter): boolean {
  const callee = unwrapExpression(call.expression);
  const name = staticMemberName(callee);
  return (
    isAccess(callee) &&
    (name === 'exit' || name === 'abort') &&
    isUnshadowedGlobal(unwrapExpression(callee.expression), 'process', checker)
  );
}

// The error only reaches a statement-level call such as `console.warn(error)` or `logger.error({ err: error }, ...)`:
// it is reported, not inspected.
function isReportOnly(reference: Identifier, checker: CheckerAdapter): boolean {
  let node: Node = reference;
  for (;;) {
    const parent = node.parent;
    if (
      (isAccess(parent) && parent.expression === node) ||
      ts.isTemplateSpan(parent) ||
      ts.isTemplateExpression(parent) ||
      ts.isArrayLiteralExpression(parent) ||
      ts.isObjectLiteralExpression(parent) ||
      ts.isShorthandPropertyAssignment(parent) ||
      (ts.isPropertyAssignment(parent) && parent.initializer === node) ||
      (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken) ||
      unwrapExpression(parent) !== parent ||
      ts.isParenthesizedExpression(parent)
    ) {
      node = parent;
      continue;
    }
    if (!ts.isCallExpression(parent) || parent.expression === node) return false;
    if (isUnshadowedGlobal(unwrapExpression(parent.expression), 'String', checker)) {
      node = parent;
      continue;
    }
    const statement = ts.isAwaitExpression(parent.parent) ? parent.parent.parent : parent.parent;
    return ts.isExpressionStatement(statement);
  }
}

// What the handler does when every error lands in it, or undefined when it rethrows, inspects the error (an ENOENT or
// SyntaxError check), exits, leaves the loop, keeps a copy of the file or gives back no default.
function fallbackOf(body: ConciseBody, variable: BindingName | undefined, scan: Scan): Fallback | undefined {
  if (variable && !ts.isIdentifier(variable)) return;
  if (variable) {
    const declaration = scan.checker.getSymbolAtLocation(variable)?.declarations?.[0];
    const used = declaration ? referencesOf(declaration, variable, scan, body) : [];
    if (!used.every((reference) => isReportOnly(reference, scan.checker))) return;
  }
  if (!ts.isBlock(body))
    return staticFalsy(unwrapExpression(body), scan.checker)
      ? undefined
      : { returns: true, assigned: [], clears: false, flags: [] };
  let swallows = true;
  let returns = false;
  let defaulted = false;
  let clears = false;
  const assigned: Expression[] = [];
  const flags: Node[] = [];
  forEachExecutedNode(body, (node) => {
    if (ts.isThrowStatement(node) || ts.isBreakStatement(node) || ts.isContinueStatement(node)) swallows = false;
    else if (ts.isCallExpression(node) && (isProcessExit(node, scan.checker) || isCopy(node, scan.checker)))
      swallows = false;
    else if (ts.isReturnStatement(node)) {
      returns = true;
      if (node.expression && !staticFalsy(node.expression, scan.checker)) defaulted = true;
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const value = unwrapExpression(node.right);
      const target = unwrapExpression(node.left);
      if (value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword) {
        const declaration = ts.isIdentifier(target)
          ? scan.checker.getSymbolAtLocation(target)?.declarations?.[0]
          : undefined;
        if (declaration) flags.push(declaration);
      } else if (staticFalsy(value, scan.checker)) clears = true;
      else assigned.push(target);
    }
  });
  if (!swallows || (returns && !defaulted)) return;
  return { returns, assigned, clears, flags };
}

function inCondition(reference: Node): boolean {
  let node = reference;
  for (let parent = node.parent; parent && !isFunctionNode(parent); node = parent, parent = parent.parent) {
    if (
      (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) &&
      parent.expression === node
    )
      return true;
    if (ts.isConditionalExpression(parent) && parent.condition === node) return true;
    if (
      ts.isBinaryExpression(parent) &&
      parent.left === node &&
      (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        parent.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    )
      return true;
    if (ts.isStatement(parent)) return false;
  }
  return false;
}

// A flag the handler sets and that a condition elsewhere reads, such as `if (!corrupt) save()`.
function isGuarded(flags: readonly Node[], body: Node, scan: Scan): boolean {
  return flags.some(
    (flag) =>
      ts.isVariableDeclaration(flag) &&
      ts.isIdentifier(flag.name) &&
      referencesOf(flag, flag.name, scan).some((reference) => !within(reference, body) && inCondition(reference)),
  );
}

function rootDeclaration(target: Expression, checker: CheckerAdapter): Node | 'this' | undefined {
  let value = unwrapExpression(target);
  while (isAccess(value)) value = unwrapExpression(value.expression);
  if (value.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  return ts.isIdentifier(value) ? checker.getSymbolAtLocation(value)?.declarations?.[0] : undefined;
}

function hasDefaultInitializer(target: Expression, checker: CheckerAdapter): boolean {
  const value = unwrapExpression(target);
  if (!ts.isIdentifier(value)) return false;
  const declaration = checker.getSymbolAtLocation(value)?.declarations?.[0];
  return (
    declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer !== undefined &&
    !staticFalsy(declaration.initializer, checker)
  );
}

function returnsAfter(
  owner: FunctionLikeDeclaration | undefined,
  position: number,
  matches: (value: Expression) => boolean,
): boolean {
  if (!owner?.body) return false;
  let found = false;
  forEachExecutedNode(owner.body, (node) => {
    if (!found && ts.isReturnStatement(node) && node.pos >= position && node.expression && matches(node.expression))
      found = true;
  });
  return found;
}

function functionName(fn: FunctionLikeDeclaration | undefined): string {
  if (!fn) return '';
  const named = namedFunction(fn);
  if (named) return named.name.text;
  return memberOf(fn)?.name ?? '';
}

// Where a default that stays in `owner` goes after `position`: kept in a variable (or property) the rest of the
// function or module reads, or returned.
function flowSite(
  base: Pick<Site, 'report' | 'path' | 'owner' | 'region' | 'fallback'>,
  target: Expression,
  position: number,
  scan: Scan,
): Site {
  const root = rootDeclaration(target, scan.checker);
  const owner = base.owner;
  const moduleState = root === 'this' || owner === undefined || (root !== undefined && !within(root, owner));
  const returnsDefault =
    root !== undefined &&
    root !== 'this' &&
    returnsAfter(owner, position, (value) => {
      const returned = unwrapExpression(value);
      return ts.isIdentifier(returned) && scan.checker.getSymbolAtLocation(returned)?.declarations?.[0] === root;
    });
  return {
    ...base,
    continues: true,
    returnsDefault,
    moduleState,
    names: [...pathTexts(base.path, scan), target.getText(scan.sourceFile), functionName(owner)],
  };
}

function assignedTarget(tryBlock: Node, parse: Node): Expression | undefined {
  let target: Expression | undefined;
  forEachExecutedNode(tryBlock, (node) => {
    if (
      target === undefined &&
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      within(parse, node.right)
    )
      target = node.left;
  });
  return target;
}

function trySite(statement: TryStatement, scan: Scan): Site | undefined {
  const clause = statement.catchClause;
  if (!clause) return;
  let parse: CallExpression | undefined;
  let path: Expression | undefined;
  forEachExecutedNode(statement.tryBlock, (node) => {
    if (path !== undefined || !ts.isCallExpression(node)) return;
    path = parsedReadPath(node, scan.checker);
    if (path) parse = node;
  });
  if (!parse || !path) return;
  const fallback = fallbackOf(clause.block, clause.variableDeclaration?.name, scan);
  if (!fallback || isGuarded(fallback.flags, clause.block, scan)) return;
  const owner = executedOwner(statement);
  const base = { report: parse, path, owner, region: statement.tryBlock, fallback: clause.block };
  const names = [...pathTexts(path, scan), functionName(owner)];
  if (fallback.returns) return { ...base, continues: false, returnsDefault: true, moduleState: false, names };
  if (
    ts.findAncestor(parse, (node) => node === statement.tryBlock || ts.isReturnStatement(node)) !== statement.tryBlock
  ) {
    const defaultReturned = returnsAfter(owner, statement.end, (value) => !staticFalsy(value, scan.checker));
    return defaultReturned ? { ...base, continues: false, returnsDefault: true, moduleState: false, names } : undefined;
  }
  const tryTarget = assignedTarget(statement.tryBlock, parse);
  const target = tryTarget ?? fallback.assigned.at(0);
  if (!target) return;
  if (fallback.assigned.length === 0 && (fallback.clears || !hasDefaultInitializer(target, scan.checker))) return;
  return flowSite(base, target, statement.end, scan);
}

// `readFile(path, 'utf8').then(JSON.parse).catch(() => ({}))`.
function parsesPromiseValue(handler: Expression | undefined, checker: CheckerAdapter): boolean {
  const parser = unwrapExpression(handler);
  if (!parser) return false;
  if (isParser(parser, checker)) return true;
  if (!ts.isArrowFunction(parser) && !ts.isFunctionExpression(parser)) return false;
  const parameter = parser.parameters.at(0);
  if (!parameter || !ts.isIdentifier(parameter.name) || parameter.dotDotDotToken) return false;
  const body = parser.body;
  const statement = ts.isBlock(body) && body.statements.length === 1 ? body.statements[0] : undefined;
  const result = unwrapExpression(
    ts.isBlock(body) ? (statement && ts.isReturnStatement(statement) ? statement.expression : undefined) : body,
  );
  if (!result || !ts.isCallExpression(result) || !isParser(result.expression, checker)) return false;
  const text = unwrapExpression(result.arguments.at(0));
  return (
    text !== undefined &&
    ts.isIdentifier(text) &&
    checker.getSymbolAtLocation(text)?.declarations?.includes(parameter) === true
  );
}

function promiseReadPath(chain: Expression, checker: CheckerAdapter): Expression | undefined {
  const parsed = unwrapExpression(chain);
  if (!ts.isCallExpression(parsed)) return;
  if (readKind(parsed, checker) === 'json') return parsed.arguments.at(0);
  const then = unwrapExpression(parsed.expression);
  if (!isAccess(then) || staticMemberName(then) !== 'then' || !parsesPromiseValue(parsed.arguments.at(0), checker))
    return;
  const read = unwrapExpression(then.expression);
  if (ts.isCallExpression(read) && readKind(read, checker) === 'text') return read.arguments.at(0);
}

function chainSite(call: CallExpression, scan: Scan): Site | undefined {
  const callee = unwrapExpression(call.expression);
  if (!isAccess(callee) || staticMemberName(callee) !== 'catch') return;
  const handler = unwrapExpression(call.arguments.at(0));
  if (!handler || (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler))) return;
  const chain = callee.expression;
  const path = promiseReadPath(chain, scan.checker);
  if (!path) return;
  const fallback = fallbackOf(handler.body, handler.parameters.at(0)?.name, scan);
  if (!fallback?.returns || isGuarded(fallback.flags, handler.body, scan)) return;
  const owner = executedOwner(call);
  const base = { report: call, path, owner, region: chain, fallback: handler };
  let outer = outermost(call);
  if (ts.isAwaitExpression(outer.parent)) outer = outermost(outer.parent);
  const user = outer.parent;
  if (ts.isReturnStatement(user) || (ts.isArrowFunction(user) && user.body === outer))
    return {
      ...base,
      continues: false,
      returnsDefault: true,
      moduleState: false,
      names: [...pathTexts(path, scan), functionName(owner)],
    };
  let target: Expression | undefined;
  if (ts.isVariableDeclaration(user) && user.initializer === outer && ts.isIdentifier(user.name)) target = user.name;
  else if (ts.isBinaryExpression(user) && user.right === outer && user.operatorToken.kind === ts.SyntaxKind.EqualsToken)
    target = user.left;
  return target ? flowSite(base, target, call.end, scan) : undefined;
}

// The path as written, and what a `const` it names was set to.
function pathTexts(path: Expression, scan: Scan): string[] {
  const texts = [path.getText(scan.sourceFile)];
  const value = unwrapExpression(path);
  const declaration = ts.isIdentifier(value) ? scan.checker.getSymbolAtLocation(value)?.declarations?.[0] : undefined;
  if (
    declaration &&
    ts.isVariableDeclaration(declaration) &&
    isConstDeclaration(declaration) &&
    declaration.initializer
  )
    texts.push(declaration.initializer.getText(declaration.getSourceFile()));
  return texts;
}

function hasTransientName(texts: readonly string[]): boolean {
  return texts.some((text) =>
    (text.match(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])/g) ?? []).some((word) => transientWords.has(word.toLowerCase())),
  );
}

function readBeforeWrite(read: CallExpression, write: CallExpression): boolean {
  if (executedOwner(read) !== executedOwner(write)) return false;
  if (write.arguments.some((argument) => within(read, argument))) return true;
  const statement = ts.findAncestor(read, (node) => ts.isStatement(node));
  if (!statement || (!ts.isVariableStatement(statement) && !ts.isExpressionStatement(statement))) return false;
  const block = statement.parent;
  return (
    (ts.isBlock(block) || ts.isSourceFile(block) || ts.isModuleBlock(block)) &&
    statement.end <= write.getStart() &&
    within(write, block)
  );
}

// Follow called write helpers up to a call site where the read ran first.
function feeds(write: CallExpression, reads: readonly CallExpression[], scan: Scan, depth = 0): boolean {
  if (reads.some((read) => readBeforeWrite(read, write))) return true;
  const owner = executedOwner(write);
  return (
    owner !== undefined &&
    depth < maxCallerDepth &&
    callSites(owner, scan).some((call) => feeds(call, reads, scan, depth + 1))
  );
}

function followsFailure(site: Site, write: Write, scan: Scan): boolean {
  const { call } = write;
  if (within(call, site.region) || !isLive(call, scan)) return false;
  if (within(call, site.fallback)) return true;
  if (executedOwner(call) === site.owner || (site.owner && within(call, site.owner)))
    return site.continues && call.pos >= site.fallback.end;
  if (site.moduleState) return true;
  if (!site.returnsDefault || !site.owner) return false;
  const owner = site.owner;
  const reads = callSites(owner, scan);
  if (reads.length > 0) return feeds(call, reads, scan);
  return isPublic(owner, scan) && enclosingFunctions(call).some((enclosing) => isPublic(enclosing, scan));
}

function checkParseFailureReset(sourceFile: SourceFile, file: string, checker: CheckerAdapter): Finding[] {
  const text = sourceFile.text;
  if (!text.includes('catch') || !/read(?:FileSync|File|Json|JSON)/.test(text) || isIgnoredSource(sourceFile, file))
    return [];
  const scan: Scan = {
    sourceFile,
    checker,
    ids: new Map(),
    references: new Map(),
    callSites: new Map(),
    wrappers: new Map(),
  };
  const sites: Site[] = [];
  walkNodes(sourceFile, (node) => {
    const site = ts.isTryStatement(node)
      ? trySite(node, scan)
      : ts.isCallExpression(node)
        ? chainSite(node, scan)
        : undefined;
    if (site && !hasTransientName(site.names)) sites.push(site);
  });
  if (sites.length === 0) return [];
  const writes = collectWrites(scan).filter((write) => !hasTransientName(pathTexts(write.path, scan)));
  const findings: Finding[] = [];
  for (const site of sites) {
    const readKeys = new Set(pathKeys(site.path, scan, true));
    const write = writes.find(
      (candidate) => [...candidate.keys].some((key) => readKeys.has(key)) && followsFailure(site, candidate, scan),
    );
    if (!write) continue;
    const position = sourceFile.getLineAndCharacterOfPosition(site.report.getStart(sourceFile));
    const writeLine = sourceFile.getLineAndCharacterOfPosition(write.call.getStart(sourceFile)).line + 1;
    findings.push({
      file,
      line: position.line + 1,
      column: position.character + 1,
      ruleId: 'parse-failure-resets-file',
      message: `A failure to read or parse this file falls back to a default value, and line ${writeLine} writes the same path afterwards, so a file that does not parse (a typo from a hand edit, a write cut short) is replaced by the default and its contents are lost. Fall back only when the error code is ENOENT, or skip the write when parsing failed.`,
      contextualReason:
        'Resetting is harmless when the file only holds state the program can rebuild; it loses data when the file holds user edits or records that cannot be recreated.',
    });
  }
  return findings.sort(
    (left, right) => (left.line ?? 0) - (right.line ?? 0) || (left.column ?? 0) - (right.column ?? 0),
  );
}

export { checkParseFailureReset };
