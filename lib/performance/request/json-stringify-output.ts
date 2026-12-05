import { ts } from '../engine/compiler.js';
import { effectiveProperty, isUnshadowedGlobal, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import { identifiersByName, isGlobalMethodCall, valueSymbol } from './phase5-ast.js';
import type { CallExpression, FunctionLikeDeclaration, Identifier, Node, VariableDeclaration } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

const MAPPING_METHODS = new Set(['map', 'flatMap']);
const OUTPUT_METHODS = new Set(['push', 'write']);
// What a project `write()` or `push()` helper may hand its line to: a stream, array, file or response.
const HELPER_OUTPUT_CALLS = new Set([
  ...OUTPUT_METHODS,
  'appendFile',
  'appendFileSync',
  'end',
  'enqueue',
  'send',
  'writeFile',
  'writeFileSync',
  'writeSync',
]);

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

// The call that receives `value` as an argument, and its callee.
function receivingCall(value: Node, allowWrappedCallee: boolean): { call: CallExpression; callee: Node } | undefined {
  const call = value.parent;
  if (!ts.isCallExpression(call) || !call.arguments.some((argument) => argument === value)) return undefined;
  return { call, callee: allowWrappedCallee ? unwrapExpression(call.expression) : call.expression };
}

// `stream.write(line)`, `chunks.push(line)` or `console.log(line)`.
function isMethodOutput(call: CallExpression, callee: Node, checker: CheckerAdapter): boolean {
  return (
    ts.isPropertyAccessExpression(callee) && (OUTPUT_METHODS.has(callee.name.text) || isConsoleOutput(call, checker))
  );
}

// A function this file or project declares, such as `function write(line) {}` or `const push = (row) => {}`.
function projectHelper(callee: Identifier, checker: CheckerAdapter): FunctionLikeDeclaration | undefined {
  let symbol = checker.getSymbolAtLocation(callee);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  // An overloaded function lists its body-less signatures before the implementation.
  const declaration = symbol?.declarations?.find((candidate) => !ts.isFunctionDeclaration(candidate) || candidate.body);
  if (!declaration || declaration.getSourceFile().isDeclarationFile) return undefined;
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return undefined;
  const initializer = unwrapExpression(declaration.initializer);
  return ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer) ? initializer : undefined;
}

// `fs.appendFileSync(file, line)`, `appendFileSync(file, line)` or `console.log(line)` inside a helper.
function isHelperOutput(call: CallExpression, callee: Node, checker: CheckerAdapter): boolean {
  if (ts.isIdentifier(callee)) return HELPER_OUTPUT_CALLS.has(callee.text);
  return (
    ts.isPropertyAccessExpression(callee) &&
    (HELPER_OUTPUT_CALLS.has(callee.name.text) || isConsoleOutput(call, checker))
  );
}

// The helper hands its first parameter straight to a stream, array, file, response or console call.
function forwardsToOutput(helper: FunctionLikeDeclaration, checker: CheckerAdapter): boolean {
  // A `this: Type` parameter only types the receiver; the line is the first real parameter.
  const parameter = helper.parameters.find(({ name }) => !ts.isIdentifier(name) || name.text !== 'this')?.name;
  if (!parameter || !ts.isIdentifier(parameter) || !helper.body) return false;
  const symbol = checker.getSymbolAtLocation(parameter);
  // An explicit stack keeps operator chains thousands deep off the call stack.
  const pending: Node[] = [helper.body];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (ts.isIdentifier(node) && node.text === parameter.text && valueSymbol(node, checker) === symbol) {
      const receiver = receivingCall(outermostTypeWrapper(enclosingText(outermostTypeWrapper(node))), true);
      if (receiver && isHelperOutput(receiver.call, receiver.callee, checker)) return true;
      continue;
    }
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return false;
}

// A bare `write(line)` is a sink when it is injected, such as a stream writer passed in by the caller, or
// comes from a library. A project helper counts only when it forwards the line to a real output method,
// because one that collects or compares its argument leaves the repeated serialization in the loop.
function isBareOutput(callee: Identifier, checker: CheckerAdapter): boolean {
  if (!OUTPUT_METHODS.has(callee.text)) return false;
  const helper = projectHelper(callee, checker);
  return !helper || forwardsToOutput(helper, checker);
}

function isOutputArgument(value: Node, checker: CheckerAdapter, allowWrappedCallee = false): boolean {
  const receiver = receivingCall(value, allowWrappedCallee);
  if (!receiver) return false;
  if (ts.isIdentifier(receiver.callee)) return isBareOutput(receiver.callee, checker);
  return isMethodOutput(receiver.call, receiver.callee, checker);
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
