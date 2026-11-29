// React state bindings from `useState`, and the rule for state changed in place and passed back to its own setter.
import { isDefaultLibrary, ts } from '../performance/engine/compiler.js';
import { REACT_MODULES, importedName } from '../performance/frontend/frontend-helpers.js';
import { staticMemberName, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { assignmentStatementOf } from './react-effect-bindings.js';
import { walkNodes } from './walk.js';
import { findingAt, isAccess, isAssignmentOperator, withoutParentheses } from './source-helpers.js';
import type { AccessExpression } from './source-helpers.js';
import type { CallExpression, CaseBlock, Expression, Identifier, Node, SourceFile } from 'typescript';
import type { CheckerAdapter, Finding } from '../shared/types.js';

interface StateSetter {
  setterSymbol: object;
  stateSymbol: object | undefined;
}

// What a binding refers to once assigned: another binding's value, or `undefined` when that is not known. A binding
// with no entry refers to itself.
type Aliases = Map<object, object | undefined>;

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
// Built-in methods that run a callback before they return, and the default library interfaces that declare them that
// way. Lazy iterator helpers and look-alike methods on other types are not among them.
const synchronousCallbackMethods = new Set([
  'every',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flatMap',
  'forEach',
  'from',
  'map',
  'reduce',
  'reduceRight',
  'replace',
  'replaceAll',
  'some',
  'sort',
  'toSorted',
]);
const synchronousCallbackOwner =
  /^(?:(?:Readonly)?(?:Array|Map|Set)|ArrayConstructor|String|(?:Big)?(?:Int|Uint|Float)\d+(?:Clamped)?Array)$/;
// React functions that run a callback before they return, with the modules that export them.
const synchronousCallbackExports = new Map([
  ['startTransition', ['react', 'preact/compat']],
  ['flushSync', ['react-dom', 'preact/compat']],
  ['unstable_batchedUpdates', ['react-dom', 'react-native', 'preact/compat']],
]);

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

// Identifiers a file assigns to, by name. Kept per file so each call does not walk the whole file again; symbols are
// resolved on lookup because they belong to one checker.
const assignedNamesByFile = new WeakMap<SourceFile, Map<string, Identifier[]>>();

function assignedIdentifiers(sourceFile: SourceFile): Map<string, Identifier[]> {
  const cached = assignedNamesByFile.get(sourceFile);
  if (cached) return cached;
  const assigned = new Map<string, Identifier[]>();
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isIdentifier(node) || !ts.isAssignmentTarget(node)) return;
    const named = assigned.get(node.text);
    if (named) named.push(node);
    else assigned.set(node.text, [node]);
  });
  assignedNamesByFile.set(sourceFile, assigned);
  return assigned;
}

// A write cannot have replaced the setter yet when it is a later statement of a block that is running the call.
function isWrittenAfter(call: CallExpression, target: Identifier): boolean {
  const statement = assignmentStatementOf(target, ts.findAncestor(call, ts.isFunctionLike));
  if (!statement || !ts.isBlock(statement.parent)) return false;
  return Boolean(ts.findAncestor(call, (node) => node.parent === statement.parent && node.end <= statement.pos));
}

function writtenSymbol(target: Identifier, checker: CheckerAdapter): object | undefined {
  return ts.isShorthandPropertyAssignment(target.parent) && target.parent.name === target
    ? checker.getShorthandAssignmentValueSymbol(target.parent)
    : checker.getSymbolAtLocation(target);
}

// A `let` or `var` setter that may be replaced before `call` runs is not trusted to be the `useState` setter.
// A redeclared `var` has more than one declaration on its symbol.
function keepsSetter(declaration: Node, call: CallExpression, setter: Identifier, checker: CheckerAdapter): boolean {
  if ((declaration.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const) return true;
  const symbol = checker.getSymbolAtLocation(setter);
  if (symbol?.declarations?.length !== 1) return false;
  const writes = assignedIdentifiers(declaration.getSourceFile()).get(setter.text) ?? [];
  return writes.every((target) => writtenSymbol(target, checker) !== symbol || isWrittenAfter(call, target));
}

function stateSetterCalledBy(call: CallExpression, checker: CheckerAdapter): StateSetter | undefined {
  const callee = withoutParentheses(call.expression);
  if (!ts.isIdentifier(callee)) return;
  const symbol = checker.getSymbolAtLocation(callee);
  // The symbol's declaration is the binding element; the useState call hangs off the declaration two levels up.
  const declaration = symbol?.declarations?.[0]?.parent?.parent;
  const setter = declaration && stateSetterOf(declaration, checker);
  if (!declaration || !setter || setter.setterSymbol !== symbol) return;
  return keepsSetter(declaration, call, callee, checker) ? setter : undefined;
}

// --- react-state-mutated-in-place ---

function referentOf(symbol: object, aliases: Aliases): object | undefined {
  return aliases.has(symbol) ? aliases.get(symbol) : symbol;
}

// An alias is followed back to the state it points at, so `const alias = items; alias.push(x)` changes `items`.
function stateSymbolOfRoot(expression: Expression, checker: CheckerAdapter, aliases: Aliases): object | undefined {
  let current = unwrapExpression(expression);
  while (isAccess(current)) current = unwrapExpression(current.expression);
  const symbol = ts.isIdentifier(current) ? checker.getSymbolAtLocation(current) : undefined;
  return symbol && referentOf(symbol, aliases);
}

function isCollection(receiver: Expression, checker: CheckerAdapter): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const name = type.getSymbol()?.name;
  return name !== undefined && collectionTypeNames.has(name);
}

// Arrays, tuples and typed arrays have numeric indexes. An unresolved or generic type is trusted, and so is `never`,
// which is what state initialized with only `null` or `undefined` narrows to.
function mayBeIndexedList(receiver: Expression, checker: CheckerAdapter): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const members = type.isUnion() && type.types ? type.types : [type];
  const trustedFlags = ts.TypeFlags.Any | ts.TypeFlags.TypeParameter | ts.TypeFlags.Never;
  return members.every(
    (member) =>
      Boolean(member.flags & trustedFlags) ||
      checker.isArrayType(member) ||
      checker.getIndexInfosOfType(member).some((index) => index.keyType.flags & ts.TypeFlags.Number),
  );
}

function isMutatingCall(callee: Expression, checker: CheckerAdapter): callee is AccessExpression {
  if (!isAccess(callee)) return false;
  const method = staticMemberName(callee);
  if (method === undefined) return false;
  if (mutatingArrayMethods.has(method)) return mayBeIndexedList(callee.expression, checker);
  return mutatingCollectionMethods.has(method) && isCollection(callee.expression, checker);
}

// An array's `length` is always a number, so `??=` never assigns it.
function isSkippedWrite(operator: number, target: AccessExpression, checker: CheckerAdapter): boolean {
  if (operator !== ts.SyntaxKind.QuestionQuestionEqualsToken || staticMemberName(target) !== 'length') return false;
  return checker.isArrayType(checker.getNonNullableType(checker.getTypeAtLocation(target.expression)));
}

function mutatedSymbolOf(node: Node, checker: CheckerAdapter, aliases: Aliases): object | undefined {
  if (ts.isCallExpression(node)) {
    const callee = unwrapExpression(node.expression);
    // A call result in the chain (`items.map(...).sort()`) is a copy, and the root lookup finds no state behind it.
    return isMutatingCall(callee, checker) ? stateSymbolOfRoot(callee.expression, checker, aliases) : undefined;
  }
  if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
    const target = unwrapExpression(node.left);
    if (!isAccess(target) || isSkippedWrite(node.operatorToken.kind, target, checker)) return;
    return stateSymbolOfRoot(target, checker, aliases);
  }
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    const isStep = node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken;
    const target = unwrapExpression(node.operand);
    return isStep && isAccess(target) ? stateSymbolOfRoot(target, checker, aliases) : undefined;
  }
}

// Every name written in `target`, including destructured ones, no longer has a known value.
function forgetWritten(target: Node, checker: CheckerAdapter, aliases: Aliases) {
  walkNodes(target, (node: Node) => {
    if (!ts.isIdentifier(node) || !ts.isAssignmentTarget(node)) return;
    const symbol = writtenSymbol(node, checker);
    if (symbol) aliases.set(symbol, undefined);
  });
}

// The function a call certainly names: an immediately invoked one, or the one the called name was declared with.
function calledFunction(call: CallExpression, checker: CheckerAdapter): Node | undefined {
  const callee = unwrapExpression(call.expression);
  if (ts.isArrowFunction(callee) || ts.isFunctionExpression(callee)) return callee;
  if (!ts.isIdentifier(callee)) return;
  const declaration = checker.getSymbolAtLocation(callee)?.declarations?.[0];
  if (!declaration) return;
  if (ts.isFunctionDeclaration(declaration)) return declaration;
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return;
  const value = unwrapExpression(declaration.initializer);
  return value && ts.isFunctionLike(value) ? value : undefined;
}

// A called helper is not walked, so whatever it or the helpers it calls may assign becomes unknown.
function forgetHelperWrites(call: CallExpression, checker: CheckerAdapter, aliases: Aliases) {
  const seen = new Set<Node>();
  function forget(helper: Node | undefined) {
    if (!helper || seen.has(helper)) return;
    seen.add(helper);
    forgetWritten(helper, checker, aliases);
    walkNodes(helper, (node: Node) => {
      if (ts.isCallExpression(node)) forget(calledFunction(node, checker));
    });
  }
  forget(calledFunction(call, checker));
}

// Writes other than `name = value`, such as `[alias] = [[]]`, `alias &&= copy` or `for (alias of lists)`.
function forgetOverwritten(node: Node, checker: CheckerAdapter, aliases: Aliases) {
  const parent = node.parent;
  // A loop assigns its target before the body runs, so it is forgotten as soon as the target is reached.
  if ((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.initializer === node)
    forgetWritten(node, checker, aliases);
  if (ts.isCallExpression(node)) forgetHelperWrites(node, checker, aliases);
  else if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
    forgetWritten(node.operand, checker, aliases);
  else if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
    const isPlainName = node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left);
    if (!isPlainName) forgetWritten(node.left, checker, aliases);
  }
}

// `const alias = items` makes `alias` another name for the same state value, until it is assigned something else.
// Only a plain name shares the value. The state binding itself stops referring to the state value when it is assigned
// a replacement.
function recordAlias(node: Node, checker: CheckerAdapter, aliases: Aliases) {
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
  const named = unwrapExpression(value);
  aliases.set(aliasSymbol, ts.isIdentifier(named) ? stateSymbolOfRoot(named, checker, aliases) : undefined);
}

function isCallbackArgument(node: Node): boolean {
  return (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isCallExpression(node.parent) &&
    node.parent.arguments.some((argument) => argument === node)
  );
}

// An async callback can resume after the caller is done, and calling a generator runs none of its body.
function isSuspendable(callback: Node): boolean {
  if (ts.isFunctionExpression(callback) && callback.asteriskToken) return true;
  if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) return false;
  return Boolean(callback.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword));
}

// Untyped code gives array methods no declaration, but `useState([])` still shows that the state is an array.
function isArrayLiteralState(receiver: Expression, checker: CheckerAdapter): boolean {
  const named = unwrapExpression(receiver);
  if (!ts.isIdentifier(named)) return false;
  const symbol = checker.getSymbolAtLocation(named);
  const declaration = symbol?.declarations?.[0]?.parent?.parent;
  if (!declaration || !ts.isVariableDeclaration(declaration)) return false;
  if (stateSetterOf(declaration, checker)?.stateSymbol !== symbol) return false;
  if ((declaration.parent.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return false;
  const useStateCall = declaration.initializer && withoutParentheses(declaration.initializer);
  if (!useStateCall || !ts.isCallExpression(useStateCall)) return false;
  const initialValue = useStateCall.arguments[0];
  return Boolean(initialValue && ts.isArrayLiteralExpression(withoutParentheses(initialValue)));
}

function isBuiltInIteration(callee: Expression, checker: CheckerAdapter): boolean {
  if (!isAccess(callee) || !synchronousCallbackMethods.has(staticMemberName(callee) ?? '')) return false;
  const member = ts.isPropertyAccessExpression(callee) ? callee.name : callee.argumentExpression;
  const declarations = checker.getSymbolAtLocation(member)?.declarations ?? [];
  if (declarations.length === 0) return isArrayLiteralState(callee.expression, checker);
  return declarations.every(
    (declaration: Node) =>
      ts.isInterfaceDeclaration(declaration.parent) &&
      synchronousCallbackOwner.test(declaration.parent.name.text) &&
      isDefaultLibrary(checker, declaration.getSourceFile()),
  );
}

// `const [pending, startTransition] = useTransition()` runs its callback at once, like the `react` export.
function isTransitionStarter(callee: Expression, checker: CheckerAdapter): boolean {
  if (!ts.isIdentifier(callee)) return false;
  const element = checker.getSymbolAtLocation(callee)?.declarations?.[0];
  if (!element || !ts.isBindingElement(element) || !ts.isArrayBindingPattern(element.parent)) return false;
  const declaration = element.parent.parent;
  if (element.parent.elements[1] !== element || !ts.isVariableDeclaration(declaration)) return false;
  if ((declaration.parent.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return false;
  const initializer = declaration.initializer && unwrapExpression(declaration.initializer);
  if (!initializer || !ts.isCallExpression(initializer)) return false;
  return importedName(initializer.expression, checker, REACT_MODULES) === 'useTransition';
}

// Only a callback of a known built-in or React function is certain to run before its call returns. The name alone
// proves nothing: a local `startTransition` or a stream's `map` may keep the callback for later.
function runsBeforeCallReturns(callback: Node, checker: CheckerAdapter): boolean {
  if (!ts.isCallExpression(callback.parent) || isSuspendable(callback)) return false;
  const callee = unwrapExpression(callback.parent.expression);
  if (isBuiltInIteration(callee, checker) || isTransitionStarter(callee, checker)) return true;
  return [...synchronousCallbackExports].some(([name, modules]) => importedName(callee, checker, modules) === name);
}

function isShortCircuit(operator: number): boolean {
  return (
    operator === ts.SyntaxKind.AmpersandAmpersandToken ||
    operator === ts.SyntaxKind.BarBarToken ||
    operator === ts.SyntaxKind.QuestionQuestionToken ||
    operator === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
    operator === ts.SyntaxKind.BarBarEqualsToken ||
    operator === ts.SyntaxKind.QuestionQuestionEqualsToken
  );
}

// Whether the code around `node` can carry on without having run all of it, such as a loop body, one `case` or the
// right side of `&&`. The arms of `if` and `?:` are handled as a pair instead.
function mayBeSkipped(node: Node): boolean {
  if (ts.isCaseClause(node) || ts.isDefaultClause(node) || ts.isCatchClause(node) || isCallbackArgument(node))
    return true;
  const parent = node.parent;
  if (ts.isForStatement(parent)) return node === parent.statement || node === parent.incrementor;
  if (
    ts.isForInStatement(parent) ||
    ts.isForOfStatement(parent) ||
    ts.isWhileStatement(parent) ||
    ts.isDoStatement(parent) ||
    ts.isLabeledStatement(parent)
  )
    return node === parent.statement;
  if (ts.isTryStatement(parent)) return node === parent.tryBlock;
  if (ts.isBinaryExpression(parent)) return node === parent.right && isShortCircuit(parent.operatorToken.kind);
  // Arguments of `log?.(...)` do not run when there is nothing to call.
  if (!ts.isCallExpression(parent) || !(parent.flags & ts.NodeFlags.OptionalChain)) return false;
  return node !== parent.expression;
}

// A `for` increment runs after the body, although it is written before it.
function forEachInRunningOrder(node: Node, walk: (child: Node) => void) {
  if (!ts.isForStatement(node)) {
    ts.forEachChild(node, walk);
    return;
  }
  for (const part of [node.initializer, node.condition, node.statement, node.incrementor]) if (part) walk(part);
}

function replaceContents<Key, Value>(target: Map<Key, Value>, next: Map<Key, Value>) {
  target.clear();
  for (const [key, value] of next) target.set(key, value);
}

function replaceMembers<Member>(target: Set<Member>, next: Set<Member>) {
  target.clear();
  for (const member of next) target.add(member);
}

function forgetDisagreements(aliases: Aliases, other: Aliases) {
  for (const symbol of new Set([...aliases.keys(), ...other.keys()]))
    if (referentOf(symbol, aliases) !== referentOf(symbol, other)) aliases.set(symbol, undefined);
}

// Runs each path from the same starting aliases. An alias stays known afterwards only when every path agrees on it, so
// what one arm or a possibly skipped part assigns never reaches code that can run without it.
function walkAlternatives(aliases: Aliases, paths: (() => void)[]) {
  const before = new Map(aliases);
  const outcomes = paths.map((walkPath) => {
    replaceContents(aliases, before);
    walkPath();
    return new Map(aliases);
  });
  for (const outcome of outcomes) forgetDisagreements(aliases, outcome);
}

// A branch that returns or throws never reaches the code after the `if`, so its mutations must not count there.
function leavesFunction(branch: Node): boolean {
  const statements = ts.isBlock(branch) ? branch.statements : [branch];
  return statements.some((statement) => ts.isReturnStatement(statement) || ts.isThrowStatement(statement));
}

function exclusiveBranches(node: Node): { condition: Node; first: Node; second: Node | undefined } | undefined {
  if (ts.isIfStatement(node))
    return { condition: node.expression, first: node.thenStatement, second: node.elseStatement };
  if (ts.isConditionalExpression(node))
    return { condition: node.condition, first: node.whenTrue, second: node.whenFalse };
}

// A `case` ending this way never runs on into the next one.
function endsInJump(statements: readonly Node[]): boolean {
  const last = statements[statements.length - 1];
  if (!last) return false;
  if (ts.isBlock(last)) return endsInJump([...last.statements]);
  return (
    ts.isBreakStatement(last) || ts.isContinueStatement(last) || ts.isReturnStatement(last) || ts.isThrowStatement(last)
  );
}

interface RunningState {
  checker: CheckerAdapter;
  aliases: Aliases;
  mutated: Set<object>;
}

// Callbacks passed straight to a call (`items.forEach(...)`) run as part of the function; a nested helper that is
// only declared does not, and is checked as a function of its own. A callback that may run later sees the aliases
// known where it is passed, but what it does is not carried back to the caller.
// A call's receiver and a write's target are fixed before the computed keys, arguments or value run, so
// `writtenBy` sees the aliases as they were then.
function walkRunningCode(
  root: Node,
  { checker, aliases, mutated }: RunningState,
  visit: (node: Node, written: object | undefined) => void,
  writtenBy: (node: Node) => object | undefined,
) {
  function walk(node: Node): void {
    if (node !== root && ts.isFunctionLike(node) && !isCallbackArgument(node)) return;
    if (node === root) run(node);
    else if (isCallbackArgument(node) && !runsBeforeCallReturns(node, checker)) walkDeferred(node);
    else if (mayBeSkipped(node)) walkSkippable(node);
    else if (ts.isCaseBlock(node)) walkCases(node);
    else run(node);
  }

  // A `case` sees an earlier one's mutations only by falling through. After the `switch`, any of them may have run.
  function walkCases(caseBlock: CaseBlock) {
    const before = new Set(mutated);
    const afterCases = new Set(before);
    let fallingThrough = new Set<object>();
    for (const clause of caseBlock.clauses) {
      replaceMembers(mutated, new Set([...before, ...fallingThrough]));
      walk(clause);
      for (const symbol of mutated) afterCases.add(symbol);
      fallingThrough = endsInJump([...clause.statements]) ? new Set() : new Set(mutated);
    }
    replaceMembers(mutated, afterCases);
  }

  function run(node: Node) {
    const written = writtenBy(node);
    const exclusive = exclusiveBranches(node);
    if (exclusive) {
      walk(exclusive.condition);
      walkBranches(exclusive.first, exclusive.second);
    } else forEachInRunningOrder(node, walk);
    // A node takes effect after its operands run: `items.push((setItems(items), 1))` calls the setter first.
    visit(node, written);
  }

  // Two arms of one `if` or `?:` never both run. After them, mutations from either continuing arm count.
  function walkBranches(first: Node, second: Node | undefined) {
    const before = new Set(mutated);
    const afterArms = new Set<object>();
    const arms = [first, second].map((arm) => () => {
      replaceMembers(mutated, before);
      if (arm) walk(arm);
      if (!arm || !leavesFunction(arm)) for (const symbol of mutated) afterArms.add(symbol);
    });
    walkAlternatives(aliases, arms);
    replaceMembers(mutated, afterArms);
  }

  // A part that may not run cannot undo an earlier mutation, even when each of its own branches returns.
  function walkSkippable(node: Node) {
    const before = new Set(mutated);
    walkAlternatives(aliases, [() => run(node), () => {}]);
    for (const symbol of before) mutated.add(symbol);
  }

  function walkDeferred(node: Node) {
    const mutatedBefore = new Set(mutated);
    const aliasesBefore = new Map(aliases);
    run(node);
    replaceMembers(mutated, mutatedBefore);
    replaceContents(aliases, aliasesBefore);
  }

  walk(root);
}

function checkStateMutations(sourceFile: SourceFile, file: string, checker: CheckerAdapter, findings: Finding[]) {
  // A call sits inside every function that encloses it, so each is reported once.
  const reported = new Set<Node>();
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isFunctionLike(node) || !('body' in node) || !node.body) return;
    const mutated = new Set<object>();
    const aliases: Aliases = new Map();
    const setterCalls: { call: CallExpression; setter: StateSetter }[] = [];
    // Source order puts the mutation before the setter call it feeds; a mutation after the call is another update.
    walkRunningCode(
      node.body,
      { checker, aliases, mutated },
      (inner: Node, written: object | undefined) => {
        forgetOverwritten(inner, checker, aliases);
        recordAlias(inner, checker, aliases);
        if (written) mutated.add(written);
        if (!ts.isCallExpression(inner)) return;
        const setter = stateSetterCalledBy(inner, checker);
        const argument = inner.arguments[0] && unwrapExpression(inner.arguments[0]);
        if (!setter?.stateSymbol || !argument || !ts.isIdentifier(argument)) return;
        if (checker.getSymbolAtLocation(argument) !== setter.stateSymbol) return;
        // A reassigned state binding hands the setter another value, not the mutated one.
        const stillHoldsState = stateSymbolOfRoot(argument, checker, aliases) === setter.stateSymbol;
        if (stillHoldsState && mutated.has(setter.stateSymbol)) setterCalls.push({ call: inner, setter });
      },
      (operation) => mutatedSymbolOf(operation, checker, aliases),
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
