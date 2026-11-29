import { ts } from '../engine/compiler.js';
import { enclosingRequestHandler } from '../request/request-handlers.js';
import { findRepeatOwner } from './repeated.js';
import {
  forEachExecutedNode,
  isUnshadowedGlobal,
  staticMemberName,
  unwrapExpression,
} from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, Expression, Identifier, Node, VariableDeclaration } from 'typescript';
import type { CheckerAdapter, PerformanceRuleContext } from '../../shared/types.js';

const RULE_ID = 'json-roundtrip-clone';
const MESSAGE =
  '`JSON.parse(JSON.stringify(value))` serialises and re-parses the whole value on every call, which costs CPU and memory on a hot path. Use `structuredClone(value)` or copy only the fields you change. Note that the JSON round trip also turns Dates into strings and drops `undefined`, functions, Maps and Sets, so check what the code relies on.';

// `JSON.parse(...)`, `JSON['parse'](...)` or `(JSON).parse(...)` on the global JSON.
function isGlobalJsonCall(node: Node, methodName: string, checker: CheckerAdapter): node is CallExpression {
  if (!ts.isCallExpression(node) || node.arguments.length !== 1 || ts.isSpreadElement(node.arguments[0])) return false;
  const callee = unwrapExpression(node.expression);
  return (
    (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
    staticMemberName(callee) === methodName &&
    isUnshadowedGlobal(unwrapExpression(callee.expression), 'JSON', checker)
  );
}

function isSingleArgumentStringify(node: Node, checker: CheckerAdapter): boolean {
  return isGlobalJsonCall(node, 'stringify', checker);
}

function isConstDeclaration(declaration: VariableDeclaration): boolean {
  const list = declaration.parent;
  return ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
}

function hasOtherReference(
  argument: Identifier,
  declaration: VariableDeclaration,
  scope: Node,
  checker: CheckerAdapter,
): boolean {
  function visit(node: Node): boolean | undefined {
    if (ts.isIdentifier(node) && node !== argument && node !== declaration.name && node.text === argument.text) {
      const symbol =
        ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node);
      if (symbol?.declarations?.includes(declaration)) return true;
    }
    return ts.forEachChild(node, visit);
  }
  return visit(scope) === true;
}

function sharesRepeatedExecution(initializer: Expression, parse: CallExpression, checker: CheckerAdapter): boolean {
  const parseOwner = findRepeatOwner(parse, checker);
  if (parseOwner) {
    const stringifyOwner = findRepeatOwner(initializer, checker);
    if (!stringifyOwner) return false;
    for (let owner: typeof parseOwner | undefined = parseOwner; owner; owner = findRepeatOwner(owner, checker)) {
      if (owner === stringifyOwner) return true;
    }
    return false;
  }
  const handler = enclosingRequestHandler(parse);
  if (!handler?.body) return false;
  let executesStringify = false;
  let executesParse = false;
  forEachExecutedNode(handler.body, (node) => {
    if (node === initializer) executesStringify = true;
    if (node === parse) executesParse = true;
  });
  return executesStringify && executesParse;
}

// `const text = JSON.stringify(value); JSON.parse(text)` with `text` read nowhere else, so the string
// exists only to be parsed back.
function isTwoStepStringify(argument: Expression, parse: CallExpression, checker: CheckerAdapter): boolean {
  if (!ts.isIdentifier(argument)) return false;
  const declaration = checker.getSymbolAtLocation(argument)?.declarations?.[0];
  if (!declaration || !ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name)) return false;
  if (!isConstDeclaration(declaration) || !declaration.initializer) return false;
  if (!isSingleArgumentStringify(unwrapExpression(declaration.initializer), checker)) return false;
  if (!sharesRepeatedExecution(declaration.initializer, parse, checker)) return false;
  const scope = ts.findAncestor(declaration, (node) => ts.isBlock(node) || ts.isSourceFile(node));
  return !!scope && !hasOtherReference(argument, declaration, scope, checker);
}

function isRoundTrip(node: Node, checker: CheckerAdapter): boolean {
  if (!isGlobalJsonCall(node, 'parse', checker)) return false;
  const inner = unwrapExpression(node.arguments[0]);
  return isSingleArgumentStringify(inner, checker) || isTwoStepStringify(inner, node, checker);
}

function check(node: Node, context: PerformanceRuleContext): void {
  if (!isRoundTrip(node, context.checker)) return;
  // A one-off clone at startup or in a script is cheap; only per-request or per-item clones add up.
  if (!enclosingRequestHandler(node) && !context.isRepeated(node)) return;
  context.report(node, RULE_ID, MESSAGE);
}

export { check };
