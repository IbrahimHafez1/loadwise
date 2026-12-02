import { isDefaultLibrary, ts } from '../../performance/engine/compiler.js';
import { staticMemberName } from '../../shared/analysis/ast-semantics.js';
import { bodyOf, declaredNameOf } from '../declarations.js';
import type { CheckerAdapter, SymbolAdapter } from '../../shared/types.js';
import type { Expression, Node, ObjectBindingPattern, SignatureDeclaration } from 'typescript';

const maximumAdvisoryPixels = 4096;
const diagnosticMethods = new Set(['debug', 'info', 'log', 'warn', 'error']);

function defaultGlobal(node: Expression, name: string, checker: CheckerAdapter): boolean {
  return (
    ts.isIdentifier(node) &&
    node.text === name &&
    (checker
      .getSymbolAtLocation(node)
      ?.declarations?.some((declaration) => isDefaultLibrary(checker, declaration.getSourceFile())) ??
      false)
  );
}

function member(node: Node) {
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return;
  const name = staticMemberName(node);
  if (name !== undefined) return { name, receiver: node.expression };
}

function mathArguments(node: Expression, name: string, checker: CheckerAdapter) {
  const call = ts.skipOuterExpressions(node);
  if (!ts.isCallExpression(call) || call.arguments.length !== 2) return;
  const method = member(call.expression);
  if (method?.name === name && defaultGlobal(method.receiver, 'Math', checker)) return call.arguments;
}

function dimensionInput(node: Expression, checker: CheckerAdapter) {
  const value = ts.skipOuterExpressions(node);
  if (!ts.isTemplateExpression(value) || value.head.text !== '' || value.templateSpans.length !== 1) return;
  const [span] = value.templateSpans;
  if (span.literal.text !== 'px') return;
  const upper = mathArguments(span.expression, 'min', checker);
  if (!upper) return;
  const [cap, lower] = upper;
  if (!ts.isNumericLiteral(cap) || !(Number(cap.text) <= maximumAdvisoryPixels)) return;
  const minimum = mathArguments(lower, 'max', checker);
  if (!minimum) return;
  const [floor, conversion] = minimum;
  if (!ts.isNumericLiteral(floor) || Number(floor.text) !== 0 || !ts.isCallExpression(conversion)) return;
  if (conversion.arguments.length === 1 && defaultGlobal(conversion.expression, 'Number', checker))
    return conversion.arguments[0];
}

function iframeDimension(node: Expression, checker: CheckerAdapter) {
  const dimension = member(node);
  if (dimension?.name !== 'height' && dimension?.name !== 'width') return false;
  const style = member(dimension.receiver);
  if (style?.name !== 'style' || !ts.isIdentifier(style.receiver)) return false;
  const symbol = checker.getTypeAtLocation(style.receiver).getSymbol();
  return symbol?.declarations?.some(
    (declaration) =>
      declaredNameOf(declaration) === 'HTMLIFrameElement' && isDefaultLibrary(checker, declaration.getSourceFile()),
  );
}

function recordDataBinding(pattern: ObjectBindingPattern, checker: CheckerAdapter, values: Set<SymbolAdapter>) {
  // Restrict this to a single static data property. Defaults and other reads may have their own effects.
  if (pattern.elements.length !== 1) return false;
  const [property] = pattern.elements;
  const name = property.propertyName ?? property.name;
  if (property.initializer || property.dotDotDotToken || !ts.isIdentifier(property.name)) return false;
  if (!(ts.isIdentifier(name) || ts.isStringLiteral(name)) || name.text !== 'data') return false;
  const symbol = checker.getSymbolAtLocation(property.name);
  if (!symbol) return false;
  values.add(symbol);
  return true;
}

function messageEffectAdvisory(handler: SignatureDeclaration, checker: CheckerAdapter): string | undefined {
  const body = bodyOf(handler);
  const [parameter] = handler.parameters;
  if (!body || handler.parameters.length !== 1 || parameter.initializer || parameter.dotDotDotToken) return;

  const dataBindings = new Set<SymbolAdapter>();
  const pixelBindings = new Set<SymbolAdapter>();
  const event = ts.isIdentifier(parameter.name) ? checker.getSymbolAtLocation(parameter.name) : undefined;
  if (
    !event &&
    (!ts.isObjectBindingPattern(parameter.name) || !recordDataBinding(parameter.name, checker, dataBindings))
  )
    return;

  let logs = false;
  let resizes = false;

  function isEvent(node: Node): boolean {
    return event !== undefined && ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === event;
  }

  function isMessageData(node: Expression): boolean {
    const value = ts.skipOuterExpressions(node);
    if (ts.isIdentifier(value)) {
      const symbol = checker.getSymbolAtLocation(value);
      return symbol !== undefined && dataBindings.has(symbol);
    }
    const access = member(value);
    return !!access && ((access.name === 'data' && isEvent(access.receiver)) || isMessageData(access.receiver));
  }

  function isReadOnlyValue(node: Expression): boolean {
    const value = ts.skipOuterExpressions(node);
    switch (value.kind) {
      case ts.SyntaxKind.TrueKeyword:
      case ts.SyntaxKind.FalseKeyword:
      case ts.SyntaxKind.NullKeyword:
        return true;
    }
    if (ts.isStringLiteralLike(value) || ts.isNumericLiteral(value)) return true;
    if (ts.isTypeOfExpression(value)) return isMessageData(value.expression);
    if (ts.isBinaryExpression(value)) {
      const operator = value.operatorToken.kind;
      return (
        (operator === ts.SyntaxKind.EqualsEqualsEqualsToken ||
          operator === ts.SyntaxKind.ExclamationEqualsEqualsToken) &&
        isReadOnlyValue(value.left) &&
        isReadOnlyValue(value.right)
      );
    }
    return isMessageData(value);
  }

  function isBoundedSize(node: Expression): boolean {
    const value = ts.skipOuterExpressions(node);
    if (ts.isIdentifier(value)) {
      const symbol = checker.getSymbolAtLocation(value);
      return symbol !== undefined && pixelBindings.has(symbol);
    }
    const input = dimensionInput(value, checker);
    return input !== undefined && isReadOnlyValue(input);
  }

  function recordDeclaration(node: Node): boolean {
    if (!ts.isVariableDeclaration(node) || !node.initializer) return false;
    if (ts.isObjectBindingPattern(node.name))
      return isEvent(node.initializer) && recordDataBinding(node.name, checker, dataBindings);
    if (!ts.isIdentifier(node.name) || !isBoundedSize(node.initializer)) return false;
    const symbol = checker.getSymbolAtLocation(node.name);
    if (!symbol) return false;
    pixelBindings.add(symbol);
    return true;
  }

  function advisoryExpression(node: Expression): boolean {
    const expression = ts.skipOuterExpressions(node);
    if (ts.isCallExpression(expression)) {
      const method = member(expression.expression);
      if (
        !method ||
        !diagnosticMethods.has(method.name) ||
        !defaultGlobal(method.receiver, 'console', checker) ||
        !expression.arguments.every(isReadOnlyValue)
      )
        return false;
      logs = true;
      return true;
    }
    if (
      !ts.isBinaryExpression(expression) ||
      expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
      !iframeDimension(expression.left, checker) ||
      !isBoundedSize(expression.right)
    )
      return false;
    resizes = true;
    return true;
  }

  // Unknown statements and nested effects keep the existing default classification.
  function advisoryNode(node: Node): boolean {
    if (ts.isBlock(node)) return node.statements.every(advisoryNode);
    if (ts.isIfStatement(node))
      return (
        isReadOnlyValue(node.expression) &&
        advisoryNode(node.thenStatement) &&
        (!node.elseStatement || advisoryNode(node.elseStatement))
      );
    if (ts.isReturnStatement(node)) return !node.expression;
    if (ts.isVariableStatement(node))
      return (
        Boolean(node.declarationList.flags & ts.NodeFlags.Const) &&
        node.declarationList.declarations.every(recordDeclaration)
      );
    if (ts.isExpressionStatement(node)) return advisoryExpression(node.expression);
    return ts.isExpression(node) && advisoryExpression(node);
  }

  if (!advisoryNode(body)) return;
  if (resizes && logs) return 'This listener only updates a bounded layout dimension and records diagnostic output.';
  if (resizes) return 'This listener only updates a bounded layout dimension.';
  if (logs) return 'This listener only records diagnostic output.';
}

export { messageEffectAdvisory };
