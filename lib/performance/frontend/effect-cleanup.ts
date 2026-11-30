import { ts } from '../engine/compiler.js';
import { walkSkippingFunctions } from './frontend-helpers.js';
import type { Expression, Node } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

// Unknown options can run getters or change between registration and removal.
export function listenerCapture(options?: Expression): boolean | undefined {
  if (!options || options.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (options.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (!ts.isObjectLiteralExpression(options)) return;
  let capture = false;
  for (const property of options.properties) {
    if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) return;
    if (property.name.text !== 'capture') continue;
    if (property.initializer.kind === ts.SyntaxKind.TrueKeyword) capture = true;
    else if (property.initializer.kind === ts.SyntaxKind.FalseKeyword) capture = false;
    else return;
  }
  return capture;
}

function sameValue(left: Expression | undefined, right: Expression | undefined, checker: CheckerAdapter): boolean {
  if (!left || !right) return false;
  if (ts.isStringLiteralLike(left) && ts.isStringLiteralLike(right)) return left.text === right.text;
  if (ts.isIdentifier(left) && ts.isIdentifier(right)) {
    const symbol = checker.getSymbolAtLocation(left);
    return !!symbol && symbol === checker.getSymbolAtLocation(right);
  }
  return (
    ts.isPropertyAccessExpression(left) &&
    ts.isPropertyAccessExpression(right) &&
    left.name.text === right.name.text &&
    sameValue(left.expression, right.expression, checker)
  );
}

export function releases(acquisition: Node, method: string, release: Expression, checker: CheckerAdapter): boolean {
  if (!ts.isCallExpression(release)) return false;
  if (method === 'removeEventListener') {
    if (
      !ts.isCallExpression(acquisition) ||
      !ts.isPropertyAccessExpression(acquisition.expression) ||
      !ts.isPropertyAccessExpression(release.expression) ||
      release.expression.name.text !== method
    )
      return false;
    const capture = listenerCapture(acquisition.arguments[2]);
    return (
      capture !== undefined &&
      capture === listenerCapture(release.arguments[2]) &&
      sameValue(acquisition.expression.expression, release.expression.expression, checker) &&
      sameValue(acquisition.arguments[0], release.arguments[0], checker) &&
      sameValue(acquisition.arguments[1], release.arguments[1], checker)
    );
  }
  const owner = acquisition.parent;
  if (!ts.isVariableDeclaration(owner) || !ts.isIdentifier(owner.name)) return false;
  if (method === 'clearInterval')
    return (
      ts.isIdentifier(release.expression) &&
      release.expression.text === method &&
      sameValue(owner.name, release.arguments[0], checker)
    );
  return (
    ts.isPropertyAccessExpression(release.expression) &&
    release.expression.name.text === method &&
    sameValue(owner.name, release.expression.expression, checker)
  );
}

export interface EffectCleanup {
  lastEarlyReturn: number;
  // An undefined branch delegates cleanup to an opaque helper.
  branches: (Expression[] | undefined)[];
}

export function mayExit(node: Node): boolean {
  if (ts.isFunctionLike(node)) return false;
  return (
    ts.isReturnStatement(node) ||
    ts.isThrowStatement(node) ||
    (ts.forEachChild(node, (child) => mayExit(child) || undefined) ?? false)
  );
}

function returnedDisposers(expression: Expression): EffectCleanup['branches'] {
  const disposer = ts.skipOuterExpressions(expression);
  if (ts.isConditionalExpression(disposer))
    return [...returnedDisposers(disposer.whenTrue), ...returnedDisposers(disposer.whenFalse)];
  if (!ts.isArrowFunction(disposer) && !ts.isFunctionExpression(disposer)) {
    const opaque =
      (ts.isIdentifier(disposer) && disposer.text !== 'undefined') ||
      ts.isCallExpression(disposer) ||
      ts.isPropertyAccessExpression(disposer);
    return [opaque ? undefined : []];
  }
  if (!ts.isBlock(disposer.body)) return [[disposer.body]];
  const expressions: Expression[] = [];
  for (const statement of disposer.body.statements) {
    if (ts.isExpressionStatement(statement)) expressions.push(statement.expression);
    if (ts.isReturnStatement(statement) && statement.expression) expressions.push(statement.expression);
    if (mayExit(statement)) break;
  }
  return [expressions];
}

export function effectCleanup(body: Node): EffectCleanup {
  let lastEarlyReturn = -1;
  const final = ts.isBlock(body) && body.statements.at(-1);
  if (!final || !ts.isReturnStatement(final) || !final.expression) return { lastEarlyReturn, branches: [[]] };
  walkSkippingFunctions(body, (node) => {
    if (ts.isReturnStatement(node) && node !== final) lastEarlyReturn = Math.max(lastEarlyReturn, node.pos);
  });
  return { lastEarlyReturn, branches: returnedDisposers(final.expression) };
}

export function effectDisposes(
  cleanup: EffectCleanup,
  site: Node,
  matches: (expression: Expression) => boolean,
): boolean {
  return site.end > cleanup.lastEarlyReturn && cleanup.branches.every((branch) => !branch || branch.some(matches));
}
