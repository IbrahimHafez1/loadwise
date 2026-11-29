// React state bindings from `useState`, and the rule for state changed in place and passed back to its own setter.
import { ts } from '../performance/engine/compiler.js';
import { REACT_MODULES, importedName } from '../performance/frontend/frontend-helpers.js';
import { staticMemberName, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { walkNodes } from './walk.js';
import { findingAt, isAccess, isAssignmentOperator, withoutParentheses } from './source-helpers.js';
import type { AccessExpression } from './source-helpers.js';
import type { BinaryExpression, CallExpression, Expression, Node, SourceFile } from 'typescript';
import type { CheckerAdapter, Finding } from '../shared/types.js';

interface StateSetter {
  setterSymbol: object;
  stateSymbol: object | undefined;
}

// Array methods that change the array they are called on.
const mutatingArrayMethods = new Set([
  'push',
  'pop',
  'shift',
  'unshift',
  'splice',
  'sort',
  'reverse',
  'fill',
  'copyWithin',
]);
// Map and Set methods that change the collection they are called on.
const mutatingCollectionMethods = new Set(['set', 'add', 'delete', 'clear']);
const collectionTypeNames = new Set(['Map', 'Set', 'WeakMap', 'WeakSet']);

// --- state setters ---

// `const [items, setItems] = useState(...)` -> the symbols of `items` and `setItems`.
function stateSetterOf(declaration: Node, checker: CheckerAdapter): StateSetter | undefined {
  if (!ts.isVariableDeclaration(declaration) || !ts.isArrayBindingPattern(declaration.name)) return;
  const initializer = declaration.initializer && withoutParentheses(declaration.initializer);
  if (!initializer || !ts.isCallExpression(initializer)) return;
  if (importedName(initializer.expression, checker, REACT_MODULES) !== 'useState') return;
  const [stateElement, setterElement] = declaration.name.elements;
  if (!setterElement || !ts.isBindingElement(setterElement) || !ts.isIdentifier(setterElement.name)) return;
  const setterSymbol = checker.getSymbolAtLocation(setterElement.name);
  if (!setterSymbol) return;
  const stateName = stateElement && ts.isBindingElement(stateElement) ? stateElement.name : undefined;
  const stateSymbol = stateName && ts.isIdentifier(stateName) ? checker.getSymbolAtLocation(stateName) : undefined;
  return { setterSymbol, stateSymbol };
}

function stateSetterCalledBy(call: CallExpression, checker: CheckerAdapter): StateSetter | undefined {
  const callee = withoutParentheses(call.expression);
  if (!ts.isIdentifier(callee)) return;
  const symbol = checker.getSymbolAtLocation(callee);
  // The symbol's declaration is the binding element; the useState call hangs off the declaration two levels up.
  const declaration = symbol?.declarations?.[0]?.parent?.parent;
  const setter = declaration && stateSetterOf(declaration, checker);
  return setter && setter.setterSymbol === symbol ? setter : undefined;
}

// --- react-state-mutated-in-place ---

// An alias is followed back to the state it points at, so `const alias = items; alias.push(x)` changes `items`.
function stateSymbolOfRoot(
  expression: Expression,
  checker: CheckerAdapter,
  aliases: Map<object, object>,
): object | undefined {
  let current = unwrapExpression(expression);
  while (isAccess(current)) current = unwrapExpression(current.expression);
  const symbol = ts.isIdentifier(current) ? checker.getSymbolAtLocation(current) : undefined;
  return symbol && (aliases.get(symbol) ?? symbol);
}

function isCollection(receiver: Expression, checker: CheckerAdapter): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const name = type.getSymbol()?.name;
  return name !== undefined && collectionTypeNames.has(name);
}

function isMutatingCall(callee: Expression, checker: CheckerAdapter): callee is AccessExpression {
  if (!isAccess(callee)) return false;
  const method = staticMemberName(callee);
  if (method === undefined) return false;
  if (mutatingArrayMethods.has(method)) return true;
  return mutatingCollectionMethods.has(method) && isCollection(callee.expression, checker);
}

function mutatedSymbolOf(node: Node, checker: CheckerAdapter, aliases: Map<object, object>): object | undefined {
  if (ts.isCallExpression(node)) {
    const callee = unwrapExpression(node.expression);
    // A call result in the chain (`items.map(...).sort()`) is a copy, and the root lookup finds no state behind it.
    return isMutatingCall(callee, checker) ? stateSymbolOfRoot(callee.expression, checker, aliases) : undefined;
  }
  if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
    const target = unwrapExpression(node.left);
    return isAccess(target) ? stateSymbolOfRoot(target, checker, aliases) : undefined;
  }
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    const isStep = node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken;
    const target = unwrapExpression(node.operand);
    return isStep && isAccess(target) ? stateSymbolOfRoot(target, checker, aliases) : undefined;
  }
}

// `const alias = items` makes `alias` another name for the same state value, until it is assigned something else.
function recordAlias(node: Node, checker: CheckerAdapter, aliases: Map<object, object>) {
  let name: Node;
  let value: Expression;
  if (ts.isVariableDeclaration(node) && node.initializer) {
    name = node.name;
    value = node.initializer;
  } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    name = node.left;
    value = node.right;
  } else return;
  const aliasSymbol = ts.isIdentifier(name) ? checker.getSymbolAtLocation(name) : undefined;
  if (!aliasSymbol) return;
  const source = stateSymbolOfRoot(value, checker, aliases);
  if (source && ts.isIdentifier(unwrapExpression(value))) aliases.set(aliasSymbol, source);
  else aliases.delete(aliasSymbol);
}

function isCallbackArgument(node: Node): boolean {
  return (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isCallExpression(node.parent) &&
    node.parent.arguments.some((argument) => argument === node)
  );
}

// Callbacks passed straight to a call (`items.forEach(...)`) run as part of the function; a nested helper that is
// only declared does not, and is checked as a function of its own.
// Two branches of one `if` or `?:` never both run, so each is walked with the facts known before the branch.
// A call's receiver and an assignment's target are fixed before the arguments, computed key or value run, so
// `beforeOperands` sees the aliases as they were then.
function walkRunningCode(
  root: Node,
  visit: (node: Node) => void,
  beforeOperands: (node: CallExpression | BinaryExpression) => void,
  branches: BranchTracker,
) {
  (function walk(node: Node): void {
    if (node !== root && ts.isFunctionLike(node) && !isCallbackArgument(node)) return;
    const exclusive = exclusiveBranches(node);
    if (exclusive) {
      walk(exclusive.condition);
      branches.begin();
      walk(exclusive.first);
      branches.next(exclusive.first);
      if (exclusive.second) walk(exclusive.second);
      branches.end(exclusive.second);
    } else if (ts.isCallExpression(node)) {
      walk(node.expression);
      beforeOperands(node);
      node.arguments.forEach(walk);
    } else if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      const target = unwrapExpression(node.left);
      const key = ts.isElementAccessExpression(target) ? target.argumentExpression : undefined;
      walk(ts.isElementAccessExpression(target) ? target.expression : node.left);
      beforeOperands(node);
      if (key) walk(key);
      walk(node.right);
    } else {
      ts.forEachChild(node, walk);
    }
    // A node takes effect after its operands run: `items.push((setItems(items), 1))` calls the setter first.
    visit(node);
  })(root);
}

function exclusiveBranches(node: Node): { condition: Node; first: Node; second: Node | undefined } | undefined {
  if (ts.isIfStatement(node))
    return { condition: node.expression, first: node.thenStatement, second: node.elseStatement };
  if (ts.isConditionalExpression(node))
    return { condition: node.condition, first: node.whenTrue, second: node.whenFalse };
}

// A branch that returns or throws never reaches the code after the `if`, so its facts must not flow there.
function leavesFunction(branch: Node): boolean {
  const statements = ts.isBlock(branch) ? branch.statements : [branch];
  return statements.some((statement) => ts.isReturnStatement(statement) || ts.isThrowStatement(statement));
}

// `break` and `continue` skip the rest of the loop body too.
function jumpsWithinLoop(branch: Node): boolean {
  const statements = ts.isBlock(branch) ? branch.statements : [branch];
  return statements.some((statement) => ts.isBreakStatement(statement) || ts.isContinueStatement(statement));
}

interface BranchTracker {
  begin(): void;
  next(first: Node): void;
  end(second: Node | undefined): void;
}

interface BranchFrame {
  before: Set<object>;
  fromBranches: Set<object>;
  aliasesBefore: Map<object, object>;
  aliasesAfter: Map<object, object>[];
}

function replaceAliases(aliases: Map<object, object>, next: Map<object, object> | undefined) {
  aliases.clear();
  for (const [alias, source] of next ?? []) aliases.set(alias, source);
}

// An alias held by any branch is kept; one that branches point at different sources is ambiguous and dropped.
function mergedAliases(branches: Map<object, object>[]): Map<object, object> {
  const merged = new Map(branches.flatMap((branch) => [...branch]));
  for (const branch of branches) {
    for (const [alias, source] of branch) if (merged.get(alias) !== source) merged.delete(alias);
  }
  return merged;
}

// Facts from before a branch stay visible inside it. After it, mutations and aliases from either continuing branch
// count. A branch ending in `break` or `continue` keeps its mutations but not its aliases: where it resumes is not
// tracked, and a missed alias costs less than a false report.
function branchTrackerFor(mutated: Set<object>, aliases: Map<object, object>): BranchTracker {
  const open: BranchFrame[] = [];
  const closeBranch = (frame: BranchFrame, branch: Node | undefined) => {
    if (branch && leavesFunction(branch)) return;
    for (const symbol of mutated) frame.fromBranches.add(symbol);
    if (!branch || !jumpsWithinLoop(branch)) frame.aliasesAfter.push(new Map(aliases));
  };
  return {
    begin: () =>
      open.push({
        before: new Set(mutated),
        fromBranches: new Set(),
        aliasesBefore: new Map(aliases),
        aliasesAfter: [],
      }),
    next(first) {
      const frame = open[open.length - 1];
      if (!frame) return;
      closeBranch(frame, first);
      mutated.clear();
      for (const symbol of frame.before) mutated.add(symbol);
      replaceAliases(aliases, frame.aliasesBefore);
    },
    end(second) {
      const frame = open.pop();
      if (!frame) return;
      closeBranch(frame, second);
      mutated.clear();
      for (const symbol of frame.fromBranches) mutated.add(symbol);
      replaceAliases(aliases, mergedAliases(frame.aliasesAfter));
    },
  };
}

function checkStateMutations(sourceFile: SourceFile, file: string, checker: CheckerAdapter, findings: Finding[]) {
  // A call sits inside every function that encloses it, so each is reported once.
  const reported = new Set<Node>();
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isFunctionLike(node) || !('body' in node) || !node.body) return;
    const mutated = new Set<object>();
    const aliases = new Map<object, object>();
    const setterCalls: { call: CallExpression; setter: StateSetter }[] = [];
    const writtenTo = new Map<Node, object>();
    // Source order puts the mutation before the setter call it feeds; a mutation after the call is another update.
    walkRunningCode(
      node.body,
      (inner: Node) => {
        recordAlias(inner, checker, aliases);
        const isCapturedEarly = ts.isCallExpression(inner) || ts.isBinaryExpression(inner);
        const symbol = isCapturedEarly ? writtenTo.get(inner) : mutatedSymbolOf(inner, checker, aliases);
        if (symbol) mutated.add(symbol);
        if (!ts.isCallExpression(inner)) return;
        const setter = stateSetterCalledBy(inner, checker);
        const argument = inner.arguments[0] && unwrapExpression(inner.arguments[0]);
        if (!setter?.stateSymbol || !argument || !ts.isIdentifier(argument)) return;
        if (checker.getSymbolAtLocation(argument) === setter.stateSymbol && mutated.has(setter.stateSymbol))
          setterCalls.push({ call: inner, setter });
      },
      (operation) => {
        const target = mutatedSymbolOf(operation, checker, aliases);
        if (target) writtenTo.set(operation, target);
      },
      branchTrackerFor(mutated, aliases),
    );
    for (const { call } of setterCalls) {
      if (reported.has(call)) continue;
      reported.add(call);
      findings.push(
        findingAt(
          sourceFile,
          file,
          call,
          'react-state-mutated-in-place',
          'This state value is changed in place and then passed back to its own setter. React compares by reference, sees the same object and skips the re-render. Set a copy instead, such as `setItems([...items, item])`.',
        ),
      );
    }
  });
}

export { checkStateMutations, stateSetterCalledBy };
