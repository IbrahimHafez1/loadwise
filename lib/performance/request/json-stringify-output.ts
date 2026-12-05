import { ts } from '../engine/compiler.js';
import { effectiveProperty, isUnshadowedGlobal, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import { identifiersByName, isGlobalMethodCall, valueSymbol } from './phase5-ast.js';
import type { CallExpression, Node, VariableDeclaration } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

const MAPPING_METHODS = new Set(['map', 'flatMap']);
const OUTPUT_METHODS = new Set(['push', 'write']);

// The whole string expression that `node` is concatenated or interpolated into.
function enclosingText(node: Node): Node {
  let value = node;
  for (let parent = value.parent; ; value = parent, parent = parent.parent) {
    if (ts.isParenthesizedExpression(parent) || ts.isTemplateSpan(parent) || ts.isTemplateExpression(parent)) continue;
    if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken) continue;
    return value;
  }
}

const consoleOutputMethods = new Set(['debug', 'error', 'info', 'log', 'warn']);

function isConsoleOutput(call: CallExpression, checker: CheckerAdapter): boolean {
  const callee = unwrapExpression(call.expression);
  return (
    ts.isPropertyAccessExpression(callee) &&
    consoleOutputMethods.has(callee.name.text) &&
    isGlobalMethodCall(call, 'console', callee.name.text, checker)
  );
}

function isOutputArgument(value: Node, checker: CheckerAdapter, allowWrappedCallee = false): boolean {
  const parent = value.parent;
  if (!ts.isCallExpression(parent) || !parent.arguments.some((argument) => argument === value)) return false;
  const output = allowWrappedCallee ? unwrapExpression(parent.expression) : parent.expression;
  // A bare `write(line)` is an injected sink, such as a stream writer passed in by the caller.
  if (ts.isIdentifier(output)) return OUTPUT_METHODS.has(output.text);
  return (
    ts.isPropertyAccessExpression(output) && (OUTPUT_METHODS.has(output.name.text) || isConsoleOutput(parent, checker))
  );
}

const queryParameterMethods = new Set(['query', 'execute']);

// `manager.query(sql, [row.line, JSON.stringify(outcome)])`: the value is one bound parameter of this
// row's statement, so it cannot be serialized once for the whole loop.
function outermostTypeWrapper(node: Node): Node {
  let outer = node;
  while (
    ts.isParenthesizedExpression(outer.parent) ||
    ts.isAsExpression(outer.parent) ||
    ts.isSatisfiesExpression(outer.parent) ||
    ts.isTypeAssertionExpression(outer.parent) ||
    ts.isNonNullExpression(outer.parent)
  )
    outer = outer.parent;
  return outer;
}

function isQueryParameter(value: Node): boolean {
  const parameters = outermostTypeWrapper(value).parent;
  if (!ts.isArrayLiteralExpression(parameters)) return false;
  const argument = outermostTypeWrapper(parameters);
  const query = argument.parent;
  return (
    ts.isCallExpression(query) &&
    query.arguments.some((candidate) => candidate === argument) &&
    ts.isPropertyAccessExpression(query.expression) &&
    queryParameterMethods.has(query.expression.name.text)
  );
}

// A `const` whose only use is being pushed or written. Any other use makes the string reusable.
function isSavedForOutput(
  declaration: VariableDeclaration,
  checker: CheckerAdapter,
  allowWrappedCallee = false,
): boolean {
  const { name, parent: list } = declaration;
  if (!ts.isIdentifier(name) || (list.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return false;
  const statement = list.parent;
  if (!ts.isVariableStatement(statement) || !ts.isBlock(statement.parent)) return false;
  const symbol = checker.getSymbolAtLocation(name);
  if (!symbol) return false;
  // The name alone also matches shadowing bindings, so each candidate is resolved.
  const references = (identifiersByName(statement.parent).get(name.text) ?? []).filter(
    (candidate) => candidate !== name && valueSymbol(candidate, checker) === symbol,
  );
  return references.length === 1 && isOutputArgument(enclosingText(references[0]), checker, allowWrappedCallee);
}

// Follow a serialized field through its enclosing value, such as a record built for each item.
function enclosingOutputValue(node: Node): Node {
  let value = enclosingText(node);
  for (let parent = value.parent; parent; value = parent, parent = parent.parent) {
    if (
      ts.isParenthesizedExpression(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isObjectLiteralExpression(parent) ||
      ts.isArrayLiteralExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isSatisfiesExpression(parent) ||
      ts.isTypeAssertionExpression(parent) ||
      ts.isNonNullExpression(parent) ||
      (ts.isConditionalExpression(parent) && (parent.whenTrue === value || parent.whenFalse === value))
    ) {
      continue;
    }
    return value;
  }
  return value;
}

function isFetchBody(value: Node, checker: CheckerAdapter): boolean {
  const body = outermostTypeWrapper(value);
  const property = body.parent;
  if (
    !ts.isPropertyAssignment(property) ||
    property.initializer !== body ||
    !ts.isObjectLiteralExpression(property.parent)
  )
    return false;
  const options = outermostTypeWrapper(property.parent);
  const send = options.parent;
  return (
    ts.isCallExpression(send) &&
    send.arguments[1] === options &&
    isUnshadowedGlobal(unwrapExpression(send.expression), 'fetch', checker) &&
    effectiveProperty(property.parent, 'body', { guardSpreadGetters: true }) === property
  );
}

function consoleDiagnosticCall(call: CallExpression, checker: CheckerAdapter): CallExpression | undefined {
  const argument = enclosingOutputValue(call);
  const diagnostic = argument.parent;
  if (
    ts.isCallExpression(diagnostic) &&
    diagnostic.arguments.some((candidate) => candidate === argument) &&
    isConsoleOutput(diagnostic, checker)
  )
    return diagnostic;
}

// Serialization that forms each item's output cannot move out of the loop.
function isPerItemOutput(
  call: CallExpression,
  loop: Node,
  checker: CheckerAdapter,
  isDirectItemValue: () => boolean,
): boolean {
  const value = enclosingText(call);
  if (isQueryParameter(value) || isOutputArgument(value, checker)) return true;
  const direct = value.parent;
  if (ts.isVariableDeclaration(direct) && direct.initializer === value && isSavedForOutput(direct, checker))
    return true;
  const output = enclosingOutputValue(call);
  const parent = output.parent;
  const isAdditionalOutput =
    isFetchBody(value, checker) ||
    isOutputArgument(output, checker, true) ||
    (ts.isVariableDeclaration(parent) && parent.initializer === output && isSavedForOutput(parent, checker, true));
  if (isAdditionalOutput && isDirectItemValue()) return true;
  if (!ts.isCallExpression(loop) || !ts.isPropertyAccessExpression(loop.expression)) return false;
  if (!MAPPING_METHODS.has(loop.expression.name.text)) return false;
  const callback = loop.arguments[0];
  if (
    ts.isArrowFunction(callback) &&
    !ts.isBlock(callback.body) &&
    ts.isExpression(output) &&
    unwrapExpression(callback.body) === unwrapExpression(output)
  ) {
    return true;
  }
  return ts.isReturnStatement(parent) && ts.findAncestor(parent, ts.isFunctionLike) === callback;
}

export { consoleDiagnosticCall, enclosingText, isPerItemOutput };
