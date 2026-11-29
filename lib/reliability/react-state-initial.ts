// Which properties `useState` state is known to hold at runtime. A declared type or assertion proves nothing, so this
// reads the initial value and every use of the state and its setter, and gives up on anything else.
import { ts } from '../performance/engine/compiler.js';
import { REACT_MODULES, importedName } from '../performance/frontend/frontend-helpers.js';
import { effectiveProperty, staticMemberName, symbolOf, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { walkNodes } from './walk.js';
import { isAccess, withoutParentheses } from './source-helpers.js';
import type { AccessExpression } from './source-helpers.js';
import type { Expression, Identifier, Node, SourceFile } from 'typescript';
import type { CheckerAdapter } from '../shared/types.js';

// Kept per file so each state does not walk the whole file again.
const identifiersByFile = new WeakMap<SourceFile, Map<string, Identifier[]>>();
// Whether a state binding keeps a property, so repeated writes do not check the same uses again.
const verdictsByBinding = new WeakMap<Node, Map<string, boolean>>();

function identifiersNamed(name: Identifier): Identifier[] {
  const sourceFile = name.getSourceFile();
  let identifiers = identifiersByFile.get(sourceFile);
  if (!identifiers) {
    const collected = new Map<string, Identifier[]>();
    walkNodes(sourceFile, (node: Node) => {
      if (!ts.isIdentifier(node)) return;
      const named = collected.get(node.text);
      if (named) named.push(node);
      else collected.set(node.text, [node]);
    });
    identifiersByFile.set(sourceFile, collected);
    identifiers = collected;
  }
  return identifiers.get(name.text) ?? [];
}

function usesOf(name: Identifier, checker: CheckerAdapter): Identifier[] {
  const symbol = checker.getSymbolAtLocation(name);
  return identifiersNamed(name).filter((use) => use.pos !== name.pos && symbolOf(use, checker) === symbol);
}

// The node that stands where `node` is used, past wrappers such as parentheses, `as` and `!`.
function outermostWrapper(node: Node): Node {
  let outer = node;
  while (unwrapExpression(outer.parent) !== outer.parent) outer = outer.parent;
  return outer;
}

function isNonNullishLiteral(value: Expression): boolean {
  const literal = unwrapExpression(value);
  if (ts.isPrefixUnaryExpression(literal))
    return literal.operator === ts.SyntaxKind.MinusToken && isNonNullishLiteral(literal.operand);
  return (
    ts.isStringLiteralLike(literal) ||
    ts.isNumericLiteral(literal) ||
    ts.isBigIntLiteral(literal) ||
    literal.kind === ts.SyntaxKind.TrueKeyword ||
    literal.kind === ts.SyntaxKind.FalseKeyword
  );
}

// An object literal whose own `member` ends up as a non-nullish literal, with nothing later that may replace it.
function startsWith(initial: Expression, member: string): boolean {
  const object = unwrapExpression(initial);
  if (!ts.isObjectLiteralExpression(object)) return false;
  const property = effectiveProperty(object, member);
  if (property === undefined || property === 'unknown') return false;
  return ts.isPropertyAssignment(property) && isNonNullishLiteral(property.initializer);
}

// What is called when `name` is the callee, allowing the parentheses that `stateSetterCalledBy` allows.
function parenthesized(name: Node): Node {
  let outer = name;
  while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
  return outer;
}

// `setState(state)`, which gives React the object it already holds.
function isSetBack(use: Identifier, state: object, checker: CheckerAdapter): boolean {
  const callee = parenthesized(use);
  const call = callee.parent;
  if (!ts.isCallExpression(call) || call.expression !== callee) return false;
  const argument = call.arguments[0] && unwrapExpression(call.arguments[0]);
  return Boolean(argument && ts.isIdentifier(argument) && checker.getSymbolAtLocation(argument) === state);
}

// The only uses of the state that cannot remove `member`, or let other code do so: `setState(state)` and
// `state.member ??= value`.
function keepsMember(use: Identifier, member: string, setter: object, checker: CheckerAdapter): boolean {
  const value = outermostWrapper(use);
  const parent = value.parent;
  if (ts.isCallExpression(parent) && parent.arguments[0] === value) {
    const callee = withoutParentheses(parent.expression);
    return ts.isIdentifier(callee) && checker.getSymbolAtLocation(callee) === setter;
  }
  if (!isAccess(parent) || parent.expression !== value || staticMemberName(parent) !== member) return false;
  const target = outermostWrapper(parent);
  const write = target.parent;
  return (
    ts.isBinaryExpression(write) &&
    write.left === target &&
    write.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken
  );
}

function provesMember(binding: Node, member: string, checker: CheckerAdapter): boolean {
  if (!ts.isBindingElement(binding) || !ts.isIdentifier(binding.name)) return false;
  const pattern = binding.parent;
  if (!ts.isArrayBindingPattern(pattern)) return false;
  const [stateElement, setterElement] = pattern.elements;
  if (stateElement?.pos !== binding.pos) return false;
  if (!setterElement || !ts.isBindingElement(setterElement) || !ts.isIdentifier(setterElement.name)) return false;
  const declaration = pattern.parent;
  // A module-level binding could be exported, so only one inside a function has all its uses in view.
  if (!ts.isVariableDeclaration(declaration) || !ts.findAncestor(declaration, ts.isFunctionLike)) return false;
  if ((declaration.parent.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return false;
  const initializer = declaration.initializer && withoutParentheses(declaration.initializer);
  if (!initializer || !ts.isCallExpression(initializer)) return false;
  if (importedName(initializer.expression, checker, REACT_MODULES) !== 'useState') return false;
  const [initial] = initializer.arguments;
  if (!initial || !startsWith(initial, member)) return false;
  const state = checker.getSymbolAtLocation(binding.name);
  const setter = checker.getSymbolAtLocation(setterElement.name);
  if (!state || !setter) return false;
  // Any other setter call, or the setter handed elsewhere, could replace the state with a value that is not known.
  return (
    usesOf(setterElement.name, checker).every((use) => isSetBack(use, state, checker)) &&
    usesOf(binding.name, checker).every((use) => keepsMember(use, member, setter, checker))
  );
}

// Whether `state.member` certainly holds a value, so `state.member ??= value` never writes it.
function isAlwaysInState(target: AccessExpression, checker: CheckerAdapter): boolean {
  const root = unwrapExpression(target.expression);
  const member = staticMemberName(target);
  if (member === undefined || !ts.isIdentifier(root)) return false;
  const binding = checker.getSymbolAtLocation(root)?.declarations?.[0];
  if (!binding) return false;
  let verdicts = verdictsByBinding.get(binding);
  if (!verdicts) verdictsByBinding.set(binding, (verdicts = new Map()));
  let verdict = verdicts.get(member);
  if (verdict === undefined) verdicts.set(member, (verdict = provesMember(binding, member, checker)));
  return verdict;
}

export { isAlwaysInState };
