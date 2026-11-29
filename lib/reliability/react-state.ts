// The rule for React state changed in place and passed back to its own setter.
import { ts } from '../performance/engine/compiler.js';
import { staticFalsy, staticMemberName, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import {
  finishesBeforeCallerContinues,
  fulfilledReceiverOf,
  isAwaitedAsyncInvocation,
  isBuiltInMember,
  isCallbackArgument,
  isMemberReceiver,
  isNeverCalled,
  mayRunAfterSiblings,
  memberSymbol,
  outermostWrapper,
  synchronousPrefixEnd,
} from './callback-completion.js';
import { isAlwaysInState } from './react-state-initial.js';
import {
  assignedIdentifiers,
  isLoop,
  mayBeReboundBeforeRunning,
  stateSetterCalledBy,
  writtenSymbol,
} from './react-state-setter.js';
import type { StateSetter } from './react-state-setter.js';
import { alwaysJumps, endsInJump, literalValue } from './switch-fallthrough.js';
import type { CaseValue, Subject } from './switch-fallthrough.js';
import { walkNodes } from './walk.js';
import { findingAt, isAccess, isAssignmentOperator } from './source-helpers.js';
import type { AccessExpression } from './source-helpers.js';
import type {
  Block,
  CallExpression,
  CaseBlock,
  CatchClause,
  Expression,
  Identifier,
  Node,
  SourceFile,
  TryStatement,
  TypeNode,
} from 'typescript';
import type { CheckerAdapter, Finding } from '../shared/types.js';

// What a binding refers to once assigned: another binding's value, or `undefined` when that is not known. A binding
// with no entry refers to itself. While a path is tried, `changes` keeps what each binding it assigns referred to
// before, so undoing the path costs what it assigned rather than every alias known.
interface Aliases {
  referents: Map<object, object | undefined>;
  changes: Map<object, object | undefined> | undefined;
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
// The default library interfaces that declare the array methods of arrays, tuples and typed arrays.
const indexedListOwner = /^(?:(?:Readonly)?Array|(?:Big)?(?:Int|Uint|Float)\d+(?:Clamped)?Array)$/;
// Map and Set methods that change the collection they are called on.
const mutatingCollectionMethods = new Set(['set', 'add', 'delete', 'clear']);
const collectionTypeNames = new Set(['Map', 'Set', 'WeakMap', 'WeakSet']);
// The default library interfaces that declare those methods.
const collectionOwner = /^(?:Weak)?(?:Map|Set)$/;

// --- react-state-mutated-in-place ---

function referentOf(symbol: object, aliases: Aliases): object | undefined {
  return aliases.referents.has(symbol) ? aliases.referents.get(symbol) : symbol;
}

function assignReferent(aliases: Aliases, symbol: object, referent: object | undefined) {
  const previous = referentOf(symbol, aliases);
  if (previous === referent) return;
  if (aliases.changes && !aliases.changes.has(symbol)) aliases.changes.set(symbol, previous);
  aliases.referents.set(symbol, referent);
}

// Runs a path, undoes what it assigned and returns what each of those bindings referred to at its end.
function tryPath(aliases: Aliases, walkPath: () => void): Map<object, object | undefined> {
  const outerChanges = aliases.changes;
  const changes = new Map<object, object | undefined>();
  aliases.changes = changes;
  walkPath();
  aliases.changes = outerChanges;
  const outcome = new Map<object, object | undefined>();
  for (const [symbol, previous] of changes) {
    outcome.set(symbol, referentOf(symbol, aliases));
    aliases.referents.set(symbol, previous);
  }
  return outcome;
}

// A getter may build a new value on every read, so what is read through one is not known to be part of state.
function readsGetter(access: AccessExpression, checker: CheckerAdapter): boolean {
  if (staticMemberName(access) === undefined) return false;
  const declarations = memberSymbol(access, checker)?.declarations ?? [];
  return declarations.some((declaration: Node) => ts.isGetAccessorDeclaration(declaration));
}

// An alias is followed back to the state it points at, so `const alias = items; alias.push(x)` changes `items`.
function stateSymbolOfRoot(expression: Expression, checker: CheckerAdapter, aliases: Aliases): object | undefined {
  let current = unwrapExpression(expression);
  while (isAccess(current)) {
    if (readsGetter(current, checker)) return;
    current = unwrapExpression(current.expression);
  }
  const symbol = ts.isIdentifier(current) ? checker.getSymbolAtLocation(current) : undefined;
  return symbol && referentOf(symbol, aliases);
}

function isCollection(receiver: Expression, checker: CheckerAdapter): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const name = type.getSymbol()?.name;
  return name !== undefined && collectionTypeNames.has(name);
}

// Arrays, tuples and typed arrays have numeric indexes, but so may a custom object, whose methods the caller checks
// separately. An unresolved or generic type is trusted, and so is `never`, which is what state initialized with only
// `null` or `undefined` narrows to.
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
  if (mutatingArrayMethods.has(method))
    return mayBeIndexedList(callee.expression, checker) && isBuiltInMember(callee, indexedListOwner, checker);
  if (!mutatingCollectionMethods.has(method)) return false;
  // The type name rules out untyped receivers, and the declaration a local class or interface with the same name.
  return isCollection(callee.expression, checker) && isBuiltInMember(callee, collectionOwner, checker);
}

// A written type with one value of the given truthiness, such as `1`, `'done'`, `true`, `null` or `undefined`.
function isUnitType(type: TypeNode, truthy: boolean, checker: CheckerAdapter): boolean {
  if (type.kind === ts.SyntaxKind.UndefinedKeyword) return !truthy;
  return ts.isLiteralTypeNode(type) && staticFalsy(type.literal, checker) !== truthy;
}

// A property declared as one value of the given truthiness, and never optional. The type of the access is compared too,
// because a mapped type keeps the declaration of the property it was made from while changing its type. Like any
// declared type, this trusts an assertion such as `as { count: 1 }`.
function isDeclaredUnit(target: AccessExpression, truthy: boolean, checker: CheckerAdapter): boolean {
  const symbol = memberSymbol(target, checker);
  if (!symbol || symbol.flags & ts.SymbolFlags.Optional) return false;
  const declarations = symbol.declarations ?? [];
  if (declarations.length === 0) return false;
  const accessType = checker.typeToString(checker.getTypeAtLocation(target));
  return declarations.every(
    (declaration: Node) =>
      ts.isPropertySignature(declaration) &&
      !declaration.questionToken &&
      declaration.type !== undefined &&
      isUnitType(declaration.type, truthy, checker) &&
      checker.typeToString(checker.getTypeAtLocation(declaration.type)) === accessType,
  );
}

// An array's `length` is always a number, so `??=` never assigns it, nor a property that state is known to hold.
// A property that is always truthy is never assigned by `||=`, and one that is always falsy never by `&&=`.
function isSkippedWrite(operator: number, target: AccessExpression, checker: CheckerAdapter): boolean {
  if (operator === ts.SyntaxKind.BarBarEqualsToken) return isDeclaredUnit(target, true, checker);
  if (operator === ts.SyntaxKind.AmpersandAmpersandEqualsToken) return isDeclaredUnit(target, false, checker);
  if (operator !== ts.SyntaxKind.QuestionQuestionEqualsToken) return false;
  if (isAlwaysInState(target, checker)) return true;
  if (staticMemberName(target) !== 'length') return false;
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
    return stateSymbolOfRoot(target.expression, checker, aliases);
  }
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    const isStep = node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken;
    const target = unwrapExpression(node.operand);
    return isStep && isAccess(target) ? stateSymbolOfRoot(target.expression, checker, aliases) : undefined;
  }
}

// Every name written in `target`, including destructured ones, no longer has a known value.
function forgetWritten(target: Node, checker: CheckerAdapter, aliases: Aliases) {
  walkNodes(target, (node: Node) => {
    if (!ts.isIdentifier(node) || !ts.isAssignmentTarget(node)) return;
    const symbol = writtenSymbol(node, checker);
    if (symbol) assignReferent(aliases, symbol, undefined);
  });
}

// Writes other than `name = value`, such as `[alias] = [[]]`, `alias &&= copy` or `for (alias of lists)`.
function forgetOverwritten(node: Node, checker: CheckerAdapter, aliases: Aliases) {
  const parent = node.parent;
  // A loop assigns its target before the body runs, so it is forgotten as soon as the target is reached.
  if ((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.initializer === node)
    forgetWritten(node, checker, aliases);
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
    forgetWritten(node.operand, checker, aliases);
  else if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
    const isPlainName = node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left);
    if (!isPlainName) forgetWritten(node.left, checker, aliases);
  }
}

// For each symbol a name can refer to, the functions that assign it. Resolved once per name, so many aliases that share
// a name do not resolve the same writes again.
type WritersByName = Map<string, Map<object, Set<Node | undefined>>>;

function writersOf(name: Identifier, checker: CheckerAdapter, writersByName: WritersByName) {
  const cached = writersByName.get(name.text);
  if (cached) return cached;
  const writers = new Map<object, Set<Node | undefined>>();
  for (const target of assignedIdentifiers(name.getSourceFile()).get(name.text) ?? []) {
    const symbol = writtenSymbol(target, checker);
    if (!symbol) continue;
    const owner = ts.findAncestor(target, ts.isFunctionLike);
    const owners = writers.get(symbol);
    if (owners) owners.add(owner);
    else writers.set(symbol, new Set([owner]));
  }
  writersByName.set(name.text, writers);
  return writers;
}

// Another function may run at any point, so a binding it assigns has no value that source order can show.
function isWrittenByAnotherFunction(name: Identifier, checker: CheckerAdapter, writersByName: WritersByName): boolean {
  const symbol = checker.getSymbolAtLocation(name);
  const declaration = symbol?.declarations?.[0];
  if (!symbol || !declaration) return false;
  const declaringFunction = ts.findAncestor(declaration, ts.isFunctionLike);
  const owners = writersOf(name, checker, writersByName).get(symbol);
  return owners !== undefined && (owners.size > 1 || !owners.has(declaringFunction));
}

// `const alias = items` makes `alias` another name for the same state value, until it is assigned something else.
// Only a plain name shares the value. The state binding itself stops referring to the state value when it is assigned
// a replacement.
function recordAlias(node: Node, checker: CheckerAdapter, aliases: Aliases, writersByName: WritersByName) {
  let name: Node;
  let value: Expression;
  if (ts.isVariableDeclaration(node) && node.initializer) {
    name = node.name;
    value = node.initializer;
  } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    name = node.left;
    value = node.right;
  } else return;
  if (!ts.isIdentifier(name)) return;
  const aliasSymbol = checker.getSymbolAtLocation(name);
  if (!aliasSymbol) return;
  const named = unwrapExpression(value);
  const referent = ts.isIdentifier(named) ? stateSymbolOfRoot(named, checker, aliases) : undefined;
  // Giving a binding its own value back is not an alias, so writes elsewhere do not matter to it.
  const isWithheld =
    referent !== undefined && referent !== aliasSymbol && isWrittenByAnotherFunction(name, checker, writersByName);
  assignReferent(aliases, aliasSymbol, isWithheld ? undefined : referent);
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
  // The only functions walked are callbacks and awaited invocations, and a `return` in one does not leave the caller.
  if (ts.isCaseClause(node) || ts.isDefaultClause(node) || ts.isCatchClause(node) || ts.isFunctionLike(node))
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

// A function written in a call runs only once the callee and every argument have been evaluated.
function forEachOperand(call: CallExpression, walk: (child: Node) => void) {
  const operands = [call.expression, ...call.arguments];
  const isFunction = (operand: Expression) => ts.isFunctionLike(unwrapExpression(operand));
  for (const operand of operands) if (!isFunction(operand)) walk(operand);
  for (const operand of operands) if (isFunction(operand)) walk(operand);
}

// A `for` increment runs after the body, although it is written before it.
function forEachInRunningOrder(node: Node, walk: (child: Node) => void) {
  if (ts.isCallExpression(node)) {
    forEachOperand(node, walk);
    return;
  }
  if (!ts.isForStatement(node)) {
    ts.forEachChild(node, walk);
    return;
  }
  for (const part of [node.initializer, node.condition, node.statement, node.incrementor]) if (part) walk(part);
}

function replaceMembers<Member>(target: Set<Member>, next: Set<Member>) {
  target.clear();
  for (const member of next) target.add(member);
}

// Runs each path from the same starting aliases. An alias stays known afterwards only when every path agrees on it, so
// what one arm or a possibly skipped part assigns never reaches code that can run without it.
function walkAlternatives(aliases: Aliases, paths: (() => void)[]) {
  const outcomes = paths.map((walkPath) => tryPath(aliases, walkPath));
  for (const symbol of new Set(outcomes.flatMap((outcome) => [...outcome.keys()]))) {
    const unchanged = referentOf(symbol, aliases);
    const referents = new Set(outcomes.map((outcome) => (outcome.has(symbol) ? outcome.get(symbol) : unchanged)));
    const [agreed] = referents;
    assignReferent(aliases, symbol, referents.size === 1 ? agreed : undefined);
  }
}

// A branch that returns or throws never reaches the code after the `if`, so its mutations must not count there.
function leavesFunction(branch: Node): boolean {
  const statements = ts.isBlock(branch) ? branch.statements : [branch];
  return statements.some((statement) => ts.isReturnStatement(statement) || ts.isThrowStatement(statement));
}

// Whether a `case` can hand control to the code after its `switch` or to the next pass of a loop around it.
function mayJumpToCaller(node: Node, clause: Node = node): boolean {
  if (ts.isBreakStatement(node) || ts.isContinueStatement(node)) {
    // A labeled jump goes to its label; a plain one to the nearest loop, or for `break` the nearest `switch`.
    const target = ts.findAncestor(node.parent, (ancestor) => {
      if (node.label) return ts.isLabeledStatement(ancestor) && ancestor.label.text === node.label.text;
      return isLoop(ancestor) || (ts.isBreakStatement(node) && ts.isSwitchStatement(ancestor));
    });
    return !target || target.pos < clause.pos || target.end > clause.end;
  }
  if (ts.isFunctionLike(node)) return false;
  return ts.forEachChild(node, (child) => mayJumpToCaller(child, clause) || undefined) ?? false;
}

// Where control can move to a `catch`. A loop may fail on a later pass, after what its body has written.
function mayThrow(node: Node): boolean {
  return (
    ts.isCallExpression(node) ||
    ts.isNewExpression(node) ||
    ts.isTaggedTemplateExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isYieldExpression(node) ||
    ts.isThrowStatement(node) ||
    isLoop(node)
  );
}

function exclusiveBranches(node: Node): { condition: Node; first: Node; second: Node | undefined } | undefined {
  if (ts.isIfStatement(node))
    return { condition: node.expression, first: node.thenStatement, second: node.elseStatement };
  if (ts.isConditionalExpression(node))
    return { condition: node.condition, first: node.whenTrue, second: node.whenFalse };
}

function switchSubject(caseBlock: CaseBlock, checker: CheckerAdapter): Subject | undefined {
  const expression = unwrapExpression(caseBlock.parent.expression);
  if (!ts.isIdentifier(expression)) return;
  const symbol = checker.getSymbolAtLocation(expression);
  if (!symbol) return;
  const writes = assignedIdentifiers(expression.getSourceFile()).get(expression.text) ?? [];
  return { symbol, checker, isReassigned: writes.some((target) => writtenSymbol(target, checker) === symbol) };
}

interface RunningState {
  checker: CheckerAdapter;
  aliases: Aliases;
  mutated: Set<object>;
}

// Callbacks passed straight to a call (`items.forEach(...)`) and awaited async invocations run as part of the function;
// a nested helper that is only declared does not, and is checked as a function of its own. A callback that may run
// later sees the aliases known where it is passed, but what it does is not carried back to the caller.
// A call's receiver and a write's target are fixed before the computed keys, arguments or value run, so
// `writtenBy` sees the aliases as they were then.
function walkRunningCode(
  root: Node,
  { checker, aliases, mutated }: RunningState,
  visit: (node: Node, written: object | undefined) => void,
  writtenBy: (node: Node) => object | undefined,
) {
  // What awaited callbacks change, which the caller sees only once the wait is over.
  let pending = new Set<object>();
  // What the `try` being walked has changed wherever it can throw, which is all its `catch` can rely on.
  let thrown: Set<object> | undefined;
  const pendingByReceiver = new Map<Node, Set<object>>();
  // Where the running `async` callback's synchronous prefix ends, and what had changed by then.
  let prefixEnd: Node | undefined;
  let changedInPrefix = new Set<object>();

  function walk(node: Node): void {
    if (ts.isCallExpression(node) && isMemberReceiver(node)) walkReceiver(node);
    else dispatch(node);
    if (node !== prefixEnd) return;
    changedInPrefix = new Set(mutated);
  }

  function dispatch(node: Node) {
    const isNestedFunction = node !== root && ts.isFunctionLike(node);
    if (isNestedFunction && !isCallbackArgument(node) && !isAwaitedAsyncInvocation(node, checker)) return;
    if (isNestedFunction && isNeverCalled(node, checker)) return;
    if (node === root) run(node);
    else if (isCallbackArgument(node) && !finishesBeforeCallerContinues(node, checker)) walkDeferred(node);
    else if (isNestedFunction && mayRunAfterSiblings(node, checker)) walkLater(node);
    else if (mayBeSkipped(node)) walkSkippable(node);
    else if (ts.isCaseBlock(node)) walkCases(node);
    else run(node);
  }

  // A `case` sees an earlier one's mutations only by falling through. After the `switch`, only those of a path that
  // goes on in the caller are left, as with the arms of an `if`.
  function walkCases(caseBlock: CaseBlock) {
    const before = new Set(mutated);
    const afterCases = new Set(before);
    let fallingThrough = new Set<object>();
    const subject = switchSubject(caseBlock, checker);
    let enteringValues: CaseValue[] = [];
    for (const clause of caseBlock.clauses) {
      enteringValues.push(ts.isCaseClause(clause) ? literalValue(clause.expression) : undefined);
      replaceMembers(mutated, new Set([...before, ...fallingThrough]));
      walk(clause);
      if (mayJumpToCaller(clause)) for (const symbol of mutated) afterCases.add(symbol);
      const leaves =
        endsInJump([...clause.statements]) ||
        clause.statements.some((statement) => alwaysJumps(statement, enteringValues, subject));
      fallingThrough = leaves ? new Set() : new Set(mutated);
      if (leaves) enteringValues = [];
    }
    // The last `case` may also run off the end of the `switch`.
    for (const symbol of fallingThrough) afterCases.add(symbol);
    replaceMembers(mutated, afterCases);
  }

  function run(node: Node) {
    const written = writtenBy(node);
    // An `await` waits for what its own operand starts, not for what a sibling expression has left pending.
    const outerPending = pending;
    if (ts.isAwaitExpression(node)) pending = new Set();
    const exclusive = exclusiveBranches(node);
    if (exclusive) {
      walk(exclusive.condition);
      walkBranches(exclusive.first, exclusive.second);
    } else if (ts.isTryStatement(node)) walkTry(node);
    else forEachInRunningOrder(node, walk);
    // Before an `await` settles: when it rejects, what it was waiting for may not have run.
    if (thrown && mayThrow(node)) for (const symbol of mutated) thrown.add(symbol);
    if (ts.isAwaitExpression(node)) settleAwait(node, outerPending);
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
      if (arm && leavesFunction(arm)) return;
      for (const symbol of mutated) afterArms.add(symbol);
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
    const outerPending = pending;
    const outerThrown = thrown;
    pending = new Set();
    thrown = undefined;
    tryPath(aliases, () => run(node));
    pending = outerPending;
    thrown = outerThrown;
    replaceMembers(mutated, mutatedBefore);
  }

  // The callback sees what the promise it follows has done. What it changes itself stays pending for its siblings,
  // except what an `async` function does before it can first suspend.
  function walkLater(callback: Node) {
    const before = new Set(mutated);
    const receiver = fulfilledReceiverOf(callback, checker);
    for (const symbol of (receiver && pendingByReceiver.get(receiver)) ?? []) mutated.add(symbol);
    const outerPending = pending;
    const outerPrefixEnd = prefixEnd;
    const outerChangedInPrefix = changedInPrefix;
    pending = new Set();
    prefixEnd = synchronousPrefixEnd(callback, checker);
    changedInPrefix = new Set();
    walkSkippable(callback);
    for (const symbol of mutated) if (!before.has(symbol)) outerPending.add(symbol);
    for (const symbol of pending) outerPending.add(symbol);
    pending = outerPending;
    replaceMembers(mutated, new Set([...before, ...changedInPrefix]));
    prefixEnd = outerPrefixEnd;
    changedInPrefix = outerChangedInPrefix;
  }

  // Keeps what one promise leaves pending apart from its siblings, for the step chained onto it.
  function walkReceiver(call: CallExpression) {
    const outerPending = pending;
    pending = new Set();
    dispatch(call);
    pendingByReceiver.set(call, pending);
    for (const symbol of pending) outerPending.add(symbol);
    pending = outerPending;
  }

  // An `await` that is a whole statement also waits for promises an earlier one started, as in `await Promise.all(tasks)`.
  function settleAwait(node: Node, outerPending: Set<object>) {
    for (const symbol of pending) mutated.add(symbol);
    pending = outerPending;
    if (!ts.isExpressionStatement(outermostWrapper(node).parent)) return;
    for (const symbol of pending) mutated.add(symbol);
    pending.clear();
  }

  function walkTry({ tryBlock, catchClause, finallyBlock }: TryStatement) {
    if (!catchClause) walk(tryBlock);
    else walkTryCatch(tryBlock, catchClause);
    if (finallyBlock) walk(finallyBlock);
  }

  function walkTryCatch(tryBlock: Block, catchClause: CatchClause) {
    const before = new Set(mutated);
    const outerThrown = thrown;
    const reached = new Set<object>();
    thrown = reached;
    walk(tryBlock);
    thrown = outerThrown;
    const completed = new Set(mutated);
    const entering = new Set([...before, ...reached]);
    replaceMembers(mutated, entering);
    walk(catchClause);
    // A `catch` that leaves takes what only the failing path held with it.
    if (leavesFunction(catchClause.block))
      for (const symbol of entering) if (!completed.has(symbol)) mutated.delete(symbol);
    for (const symbol of completed) mutated.add(symbol);
  }

  walk(root);
}

function checkStateMutations(sourceFile: SourceFile, file: string, checker: CheckerAdapter, findings: Finding[]) {
  // A call sits inside every function that encloses it, so each is reported once.
  const reported = new Set<Node>();
  const writersByName: WritersByName = new Map();
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isFunctionLike(node) || !('body' in node) || !node.body) return;
    const mutated = new Set<object>();
    const aliases: Aliases = { referents: new Map(), changes: undefined };
    const setterCalls: { call: CallExpression; setter: StateSetter }[] = [];
    // What each call's first argument referred to when read, before later arguments could rebind the name.
    const passed = new Map<Node, object | undefined>();
    // Source order puts the mutation before the setter call it feeds; a mutation after the call is another update.
    walkRunningCode(
      node.body,
      { checker, aliases, mutated },
      (inner: Node, written: object | undefined) => {
        forgetOverwritten(inner, checker, aliases);
        recordAlias(inner, checker, aliases, writersByName);
        if (written) mutated.add(written);
        if (!ts.isCallExpression(inner)) return;
        const setter = stateSetterCalledBy(inner, checker);
        const argument = inner.arguments[0] && unwrapExpression(inner.arguments[0]);
        if (!setter?.stateSymbol || !argument || !ts.isIdentifier(argument)) return;
        if (checker.getSymbolAtLocation(argument) !== setter.stateSymbol) return;
        // A reassigned state binding hands the setter another value, not the mutated one.
        const passesState = passed.get(inner) === setter.stateSymbol;
        if (!passesState || !mutated.has(setter.stateSymbol)) return;
        if (!mayBeReboundBeforeRunning(inner, argument, checker)) setterCalls.push({ call: inner, setter });
      },
      (operation) => {
        const first = ts.isCallExpression(operation) ? operation.arguments[0] : undefined;
        if (first) passed.set(operation, stateSymbolOfRoot(first, checker, aliases));
        return mutatedSymbolOf(operation, checker, aliases);
      },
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

export { checkStateMutations };
