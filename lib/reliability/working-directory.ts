import { ts } from '../performance/engine/compiler.js';
import { callSites, changesWorkingDirectory, executedOwner } from './parse-failure-paths.js';
import { walkNodes } from './walk.js';
import type { FunctionLikeDeclaration, Node } from 'typescript';
import type { Scan } from './types/parse-failure.js';

export function directoryChangeSites(scan: Scan): Node[] {
  if (!/chdir|\\/.test(scan.sourceFile.text)) return [];
  const changes = new Set<Node>();
  walkNodes(scan.sourceFile, (node) => {
    if (changesWorkingDirectory(node, scan.checker) && !completedModuleSetup(node)) changes.add(node);
  });
  const visited = new Set<FunctionLikeDeclaration>();
  // Set iteration also visits newly added call sites. Each owner is expanded once, including in recursive call graphs.
  for (const site of changes) {
    const owner = executedOwner(site);
    if (!owner || visited.has(owner)) continue;
    visited.add(owner);
    for (const call of callSites(owner, scan)) changes.add(call);
  }
  return [...changes];
}

function statementIn(block: Node, node: Node): Node | undefined {
  return ts.findAncestor(node, (ancestor) => ancestor.parent === block && ts.isStatement(ancestor));
}

function completedModuleSetup(change: Node): boolean {
  if (!ts.isCallExpression(change) || change.arguments.length !== 1 || !ts.isStringLiteralLike(change.arguments[0]))
    return false;
  const statement = change.parent;
  if (!ts.isExpressionStatement(statement) || !ts.isSourceFile(statement.parent)) return false;
  // Hoisted function declarations have no execution here. Any other preceding statement may have started work.
  for (const earlier of statement.parent.statements) {
    if (earlier === statement) return true;
    if (
      !ts.isImportDeclaration(earlier) &&
      !ts.isFunctionDeclaration(earlier) &&
      !ts.isTypeAliasDeclaration(earlier) &&
      !ts.isInterfaceDeclaration(earlier)
    )
      return false;
  }
  return false;
}

export function stableDirectoryBetween(read: Node, write: Node, changes: readonly Node[]): boolean {
  if (!changes.length) return true;
  const readOwner = executedOwner(read);
  const writeOwner = executedOwner(write);
  return !changes.some((change) => {
    const owner = executedOwner(change);
    if (change.end > read.end && change.end < write.end) return true;
    if (owner !== readOwner && owner !== writeOwner && owner !== undefined) return false;
    if (owner !== readOwner || owner !== writeOwner) return true;
    const block = ts.findAncestor(
      change,
      (candidate) =>
        (ts.isBlock(candidate) || ts.isSourceFile(candidate)) &&
        candidate.pos <= Math.min(read.pos, write.pos) &&
        candidate.end >= Math.max(read.end, write.end),
    );
    if (!block) return true;
    const statement = statementIn(block, change);
    const readStep = statementIn(block, read);
    const writeStep = statementIn(block, write);
    // A change outside the sibling statements that perform both operations cannot intervene between them.
    if (!statement || !readStep || !writeStep || readStep.pos > writeStep.pos) return true;
    return !(statement.end <= readStep.pos || statement.pos >= writeStep.end);
  });
}
