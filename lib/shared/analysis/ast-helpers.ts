// Small syntax helpers that rules share. They read `ts` from the engine at call time, so they work on
// trees from both the bundled and the native compiler; trees parsed directly with bundled TypeScript
// (the maintainability site fixes) need their own copies.
import { ts } from '../../performance/engine/compiler.js';
import type { Expression } from 'typescript';

function withoutParentheses(expression: Expression): Expression {
  let current = expression;
  while (ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

export { withoutParentheses };
