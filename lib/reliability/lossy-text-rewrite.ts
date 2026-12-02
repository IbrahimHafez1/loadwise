import { ts } from '../performance/engine/compiler.js';
import { constInitializer, staticMemberName, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import {
  callSites,
  changesWorkingDirectory,
  executedOwner,
  exportOf,
  isFunctionNode,
  isPublic,
  maxDepth,
  stableParameter,
} from './parse-failure-paths.js';
import { findingAt, isAccess, isIgnoredSource } from './source-helpers.js';
import { walkNodes } from './walk.js';
import type { CallExpression, Expression, Node, SourceFile } from 'typescript';
import type { CheckerAdapter, Finding } from '../shared/types.js';
import type { Scan } from './types/parse-failure.js';

function origin(expression: Expression | undefined, checker: CheckerAdapter, depth = 0): Expression | undefined {
  const value = unwrapExpression(expression);
  if (!value || !ts.isIdentifier(value) || depth >= maxDepth) return value;
  const initializer = constInitializer(value, checker);
  return initializer ? origin(initializer, checker, depth + 1) : value;
}

function fsCall(expression: Expression | undefined, name: string, checker: CheckerAdapter): CallExpression | undefined {
  if (!expression || !ts.isCallExpression(expression) || expression.arguments.some(ts.isSpreadElement)) return;
  const target = exportOf(expression.expression, checker);
  return target?.module === 'fs' && target.name === name ? expression : undefined;
}

function utf8(expression: Expression | undefined): boolean {
  const value = unwrapExpression(expression);
  return !!value && ts.isStringLiteralLike(value) && /^utf-?8$/i.test(value.text);
}

function readUtf8(expression: Expression | undefined, checker: CheckerAdapter) {
  const value = origin(expression, checker);
  const direct = fsCall(value, 'readFileSync', checker);
  if (direct?.arguments.length === 2 && utf8(direct.arguments[1])) return direct;
  if (
    !value ||
    !ts.isCallExpression(value) ||
    value.arguments.length > 1 ||
    (value.arguments.length && !utf8(value.arguments[0]))
  )
    return;
  const method = unwrapExpression(value.expression);
  if (!isAccess(method) || staticMemberName(method) !== 'toString') return;
  const read = fsCall(origin(method.expression, checker), 'readFileSync', checker);
  return read?.arguments.length === 1 ? read : undefined;
}

function stableDirectoryBetween(read: CallExpression, write: CallExpression, changeSites: readonly Node[]): boolean {
  if (!changeSites.length) return true;
  const readOwner = executedOwner(read);
  const writeOwner = executedOwner(write);
  const readStatement = ts.findAncestor(read, ts.isStatement);
  const writeStatement = ts.findAncestor(write, ts.isStatement);
  return !changeSites.some((change) => {
    if (change.end > read.end && change.end < write.end) return true;
    const owner = executedOwner(change);
    if (owner !== readOwner && owner !== writeOwner && owner !== undefined) return false;
    // A straight-line read and write can exclude sibling statements before or after the edit.
    if (
      readOwner === writeOwner &&
      readStatement &&
      readStatement.parent === writeStatement?.parent &&
      ts.findAncestor(change, ts.isStatement)?.parent === readStatement.parent &&
      read.end <= write.end
    ) {
      return false;
    }
    return true;
  });
}

function overwritesEditedText(call: CallExpression, scan: Scan, changeSites: readonly Node[]): boolean {
  const { checker } = scan;
  if (
    !fsCall(call, 'writeFileSync', checker) ||
    call.arguments.length < 2 ||
    call.arguments.length > 3 ||
    (call.arguments.length === 3 && !utf8(call.arguments[2]))
  )
    return false;
  const edit = origin(call.arguments[1], checker);
  if (!edit || !ts.isCallExpression(edit) || edit.arguments.length !== 2 || edit.arguments.some(ts.isSpreadElement))
    return false;
  const method = unwrapExpression(edit.expression);
  if (!isAccess(method) || !['replace', 'replaceAll'].includes(staticMemberName(method) ?? '')) return false;
  const read = readUtf8(method.expression, checker);
  if (!read || !stableDirectoryBetween(read, call, changeSites)) return false;
  const source = origin(read.arguments[0], checker);
  const destination = origin(call.arguments[0], checker);
  if (!source || !destination || !ts.isIdentifier(source) || !ts.isIdentifier(destination)) return false;
  const parameter = checker.getSymbolAtLocation(source)?.valueDeclaration;
  return (
    !!parameter &&
    ts.isParameter(parameter) &&
    checker.getSymbolAtLocation(destination)?.valueDeclaration === parameter &&
    !!(checker.getTypeAtLocation(source).flags & ts.TypeFlags.String) &&
    isFunctionNode(parameter.parent) &&
    isPublic(parameter.parent, scan) &&
    stableParameter(parameter, scan)
  );
}

export function checkLossyTextRewrite(sourceFile: SourceFile, file: string, checker: CheckerAdapter): Finding[] {
  if (
    !sourceFile.text.includes('readFileSync') ||
    !sourceFile.text.includes('writeFileSync') ||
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
  const changeSites = new Set<Node>();
  if (sourceFile.text.includes('chdir')) {
    walkNodes(sourceFile, (node) => {
      if (!changesWorkingDirectory(node, checker)) return;
      changeSites.add(node);
      const owner = executedOwner(node);
      if (owner) for (const call of callSites(owner, scan)) changeSites.add(call);
    });
  }
  const directoryChanges = [...changeSites];
  const findings: Finding[] = [];
  walkNodes(sourceFile, (node) => {
    if (!ts.isCallExpression(node) || !overwritesEditedText(node, scan, directoryChanges)) return;
    const finding = findingAt(
      sourceFile,
      file,
      node,
      'lossy-same-file-text-rewrite',
      'This in-place text edit decodes bytes as UTF-8 with replacement. Invalid UTF-8 outside the edit can change when the file is overwritten.',
    );
    finding.contextualReason = 'Check whether callers guarantee valid UTF-8 or validate the input before writing.';
    findings.push(finding);
  });
  return findings;
}
