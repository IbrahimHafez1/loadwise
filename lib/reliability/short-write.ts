import { isDefaultLibrary, ts } from '../performance/engine/compiler.js';
import { constInitializer, staticMemberName, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { exportOf, maxDepth, outermost, referencesOf } from './parse-failure-paths.js';
import { findingAt, isAccess, isIgnoredSource } from './source-helpers.js';
import { walkNodes } from './walk.js';
import type { CheckerAdapter, Finding, TypeAdapter } from '../shared/types.js';
import type { Block, Expression, ExpressionStatement, Identifier, SourceFile } from 'typescript';
import type { Scan } from './types/parse-failure.js';

function byteBuffer(type: TypeAdapter, checker: CheckerAdapter, depth = 0): boolean {
  const symbol = type.getSymbol();
  if (!symbol?.declarations?.length || depth >= maxDepth) return false;
  if (
    symbol.name === 'Uint8Array' &&
    symbol.declarations.some((node) => isDefaultLibrary(checker, node.getSourceFile()))
  )
    return true;
  if (!symbol.declarations.some((node) => ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node))) return false;
  return checker.getBaseTypes(type).some((base) => byteBuffer(base, checker, depth + 1));
}

function writableNodeFile(
  expression: Expression | undefined,
  checker: CheckerAdapter,
  kind: 'descriptor' | 'handle',
): boolean {
  const receiver = unwrapExpression(expression);
  if (!receiver || !ts.isIdentifier(receiver)) return false;
  let origin = unwrapExpression(constInitializer(receiver, checker));
  if (kind === 'handle') {
    if (!origin || !ts.isAwaitExpression(origin)) return false;
    origin = unwrapExpression(origin.expression);
  }
  if (!origin || !ts.isCallExpression(origin)) return false;
  const opened = exportOf(origin.expression, checker);
  const flags = unwrapExpression(origin.arguments[1]);
  if (!flags || !ts.isStringLiteralLike(flags) || !/^(?:[aw]x?\+?|r\+)$/.test(flags.text)) return false;
  return kind === 'descriptor'
    ? opened?.module === 'fs' && opened.name === 'openSync'
    : opened?.module === 'fs/promises' && opened.name === 'open';
}

function neverReturns(expression: Expression | undefined, checker: CheckerAdapter): boolean {
  const value = unwrapExpression(expression);
  if (!value) return false;
  const call = ts.isAwaitExpression(value) ? unwrapExpression(value.expression) : value;
  return (
    ts.isCallExpression(call) &&
    !ts.isOptionalChain(call) &&
    (checker.getTypeAtLocation(value).flags & ts.TypeFlags.Never) !== 0
  );
}

function isStraightLine(block: Block, checker: CheckerAdapter, checked: WeakMap<Block, boolean>): boolean {
  const saved = checked.get(block);
  if (saved !== undefined) return saved;
  const result = block.statements.every((statement) => {
    if (ts.isExpressionStatement(statement)) return !neverReturns(statement.expression, checker);
    if (ts.isVariableStatement(statement))
      return statement.declarationList.declarations.every(({ initializer }) => !neverReturns(initializer, checker));
    return ts.isEmptyStatement(statement);
  });
  checked.set(block, result);
  return result;
}

function loopItem(
  statement: ExpressionStatement,
  checker: CheckerAdapter,
  checked: WeakMap<Block, boolean>,
): Identifier | undefined {
  const body = statement.parent;
  const loop = ts.isBlock(body) ? body.parent : body;
  const initializer = ts.isForOfStatement(loop) ? loop.initializer : undefined;
  if (!initializer || !ts.isVariableDeclarationList(initializer)) return;
  if ((initializer.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return;
  if (ts.isBlock(body) && !isStraightLine(body, checker, checked)) return;
  const [binding] = initializer.declarations;
  return binding && ts.isIdentifier(binding.name) ? binding.name : undefined;
}

function isDirectHandleUse(reference: Identifier): boolean {
  const receiver = outermost(reference);
  const member = receiver.parent;
  if (!isAccess(member) || member.expression !== receiver) return false;
  const accessed = outermost(member);
  const call = accessed.parent;
  const name = staticMemberName(member);
  return (name === 'write' || name === 'close') && ts.isCallExpression(call) && call.expression === accessed;
}

function hasLocalHandleDispatch(expression: Expression, scan: Scan): boolean {
  const receiver = unwrapExpression(expression);
  if (!ts.isIdentifier(receiver) || !writableNodeFile(receiver, scan.checker, 'handle')) return false;
  const declaration = scan.checker.getSymbolAtLocation(receiver)?.valueDeclaration;
  if (!declaration || !ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name)) return false;
  const statement = declaration.parent.parent;
  if (!ts.isVariableStatement(statement) || !ts.isBlock(statement.parent)) return false;
  return referencesOf(declaration, declaration.name, scan, statement.parent).every(isDirectHandleUse);
}

function discardedChunk(statement: ExpressionStatement, scan: Scan, checked: WeakMap<Block, boolean>): boolean {
  const { checker } = scan;
  const item = loopItem(statement, checker, checked);
  if (!item) return false;
  const value = unwrapExpression(statement.expression);
  const awaited = ts.isAwaitExpression(value);
  const call = awaited ? unwrapExpression(value.expression) : value;
  if (!ts.isCallExpression(call)) return false;
  const chunk = unwrapExpression(call.arguments[awaited ? 0 : 1]);
  if (!chunk || !ts.isIdentifier(chunk)) return false;
  const binding = checker.getSymbolAtLocation(item);
  if (
    !binding ||
    checker.getSymbolAtLocation(chunk) !== binding ||
    !byteBuffer(checker.getTypeAtLocation(chunk), checker)
  )
    return false;
  if (awaited) {
    const member = unwrapExpression(call.expression);
    return (
      call.arguments.length === 1 &&
      isAccess(member) &&
      staticMemberName(member) === 'write' &&
      hasLocalHandleDispatch(member.expression, scan)
    );
  }
  const target = exportOf(call.expression, checker);
  return (
    call.arguments.length === 2 &&
    target?.module === 'fs' &&
    target.name === 'writeSync' &&
    writableNodeFile(call.arguments[0], checker, 'descriptor')
  );
}

function checkDiscardedWriteCounts(sourceFile: SourceFile, file: string, checker: CheckerAdapter): Finding[] {
  if (
    (!sourceFile.text.includes('writeSync') && !sourceFile.text.includes('open')) ||
    isIgnoredSource(sourceFile, file)
  )
    return [];
  const scan: Scan = {
    sourceFile,
    checker,
    ids: new Map(),
    references: new Map(),
    callSites: new Map(),
    wrappers: new Map(),
  };
  const findings: Finding[] = [];
  const checked = new WeakMap<Block, boolean>();
  walkNodes(sourceFile, (node) => {
    if (ts.isExpressionStatement(node) && discardedChunk(node, scan, checked))
      findings.push(
        findingAt(
          sourceFile,
          file,
          node,
          'discarded-file-write-count',
          'This low-level write can transfer fewer bytes than requested. The loop discards the returned count and advances to the next chunk, which can lose data.',
        ),
      );
  });
  return findings;
}

export { checkDiscardedWriteCounts };
