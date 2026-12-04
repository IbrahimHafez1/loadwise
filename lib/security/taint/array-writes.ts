// `const parts = []; for (...) parts.push(value)`: the elements a local array literal receives
// through `push` and `unshift` calls in its own function, so `parts.join(',')` carries their taint.
import { stripExpression as strip } from '../bindings.js';
import { ts } from '../../performance/engine/compiler.js';
import { declarationOf } from './trace-nodes.js';
import type { CallExpression, Identifier, Node, VariableDeclaration } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

const appendingMethods = new Set(['push', 'unshift']);

const appendsByDeclaration = new WeakMap<VariableDeclaration, readonly CallExpression[]>();

function collectAppends(declaration: VariableDeclaration, checker: CheckerAdapter): readonly CallExpression[] {
  const cached = appendsByDeclaration.get(declaration);
  if (cached) return cached;
  const appends: CallExpression[] = [];
  const name = declaration.name;
  const scope = ts.findAncestor(declaration, (node: Node) => ts.isFunctionLike(node) || ts.isSourceFile(node));
  if (scope && ts.isIdentifier(name)) {
    (function visit(node: Node): void {
      if (ts.isCallExpression(node)) {
        const callee = strip(node.expression);
        if (
          ts.isPropertyAccessExpression(callee) &&
          appendingMethods.has(callee.name.text) &&
          ts.isIdentifier(callee.expression) &&
          callee.expression.text === name.text &&
          declarationOf(callee.expression, checker) === declaration
        )
          appends.push(node);
      }
      ts.forEachChild(node, visit);
    })(scope);
  }
  appendsByDeclaration.set(declaration, appends);
  return appends;
}

// The append calls on an array-literal variable that come before `use` in source order. A later
// append cannot reach the read except through a loop, which the join-after-loop shape does not
// need.
export function appendsBefore(
  declaration: VariableDeclaration,
  use: Identifier,
  checker: CheckerAdapter,
): readonly CallExpression[] {
  const initializer = strip(declaration.initializer);
  if (!initializer || !ts.isArrayLiteralExpression(initializer)) return [];
  return collectAppends(declaration, checker).filter((call) => call.end <= use.pos);
}
