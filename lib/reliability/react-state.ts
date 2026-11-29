// The rule for React state changed in place and passed back to its own setter.
import { isDefaultLibrary, ts } from '../performance/engine/compiler.js';
import {
  effectiveProperty,
  neverEvaluatesRight,
  staticMemberName,
  unwrapExpression,
} from '../shared/analysis/ast-semantics.js';
import {
  chainedReceiverOf,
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
  promiseStepSettlement,
  synchronousPrefixEnd,
} from './callback-completion.js';
import { isSkippedByInitialValue } from './react-state-initial.js';
import {
  assignedIdentifiers,
  isLoop,
  isReboundBeforeReaction,
  isStableBinding,
  mayBeReboundBeforeRunning,
  mayThrow,
  operandsMayThrow,
  stateSetterCalledBy,
  writtenSymbol,
} from './react-state-setter.js';
import {
  addExit,
  exitPaths,
  forwardExits,
  joinPaths,
  jumpOf,
  mayRepeat,
  noExits,
  takeExit,
} from './react-state-paths.js';
import type { ConfinedContinue, Exits, Path, SwitchBoundary } from './react-state-paths.js';
import {
  caseGuardOf,
  choosesAlikeOnEveryPass,
  enterClause,
  leaveClause,
  literalValue,
  noFallthrough,
  switchSubject,
  valuesInArm,
  valuesProvenFor,
} from './switch-fallthrough.js';
import type { CaseValue, CaseWrites, Fallthrough, Subject } from './switch-fallthrough.js';
import { walkNodes } from './walk.js';
import { findingAt, isAccess, isAssignmentOperator } from './source-helpers.js';
import type { AccessExpression } from './source-helpers.js';
import type {
  Block,
  CallExpression,
  CaseBlock,
  CatchClause,
  Expression,
  GetAccessorDeclaration,
  Identifier,
  IterationStatement,
  LabeledStatement,
  Node,
  SourceFile,
  TryStatement,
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

// `get rows() { return this.stored; }` beside a plain `stored` property gives the stored value, not a new one.
function returnsOwnData(getter: GetAccessorDeclaration): boolean {
  const holder = getter.parent;
  const statements = getter.body?.statements;
  const statement = statements?.[0];
  if (!ts.isObjectLiteralExpression(holder) || statements?.length !== 1 || !statement) return false;
  if (!ts.isReturnStatement(statement) || !statement.expression) return false;
  const returned = unwrapExpression(statement.expression);
  if (!isAccess(returned) || unwrapExpression(returned.expression).kind !== ts.SyntaxKind.ThisKeyword) return false;
  const field = staticMemberName(returned);
  const property = field === undefined ? undefined : effectiveProperty(holder, field);
  if (property === undefined || property === 'unknown') return false;
  return ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property);
}

// A getter may build a new value on every read, so what is read through one is not known to be part of state unless the
// getter only hands back a stored property.
function readsGetter(access: AccessExpression, checker: CheckerAdapter): boolean {
  if (staticMemberName(access) === undefined) return false;
  const declarations = memberSymbol(access, checker)?.declarations ?? [];
  return declarations.some(
    (declaration: Node) => ts.isGetAccessorDeclaration(declaration) && !returnsOwnData(declaration),
  );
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

// A method with no declaration, as a local class's index signature leaves it, is only trusted on a type that the default
// library declares. A declared method is checked by its own declarations.
function isCollection(access: AccessExpression, checker: CheckerAdapter): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(access.expression));
  const symbol = type.getSymbol();
  if (!symbol || !collectionTypeNames.has(symbol.name)) return false;
  if (memberSymbol(access, checker)?.declarations?.length) return true;
  return Boolean(
    symbol.declarations?.some((declaration: Node) => isDefaultLibrary(checker, declaration.getSourceFile())),
  );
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
  // The type rules out untyped receivers and local look-alikes, and the declaration a method of another owner.
  return isCollection(callee, checker) && isBuiltInMember(callee, collectionOwner, checker);
}

// The state a mutation of `receiver` changes. A promise reaction reads an alias when it runs, which may be after
// something else has given the alias another value.
function mutatedStateOf(receiver: Expression, checker: CheckerAdapter, aliases: Aliases): object | undefined {
  const referent = stateSymbolOfRoot(receiver, checker, aliases);
  let root = unwrapExpression(receiver);
  while (isAccess(root)) root = unwrapExpression(root.expression);
  if (!referent || !ts.isIdentifier(root) || referent === checker.getSymbolAtLocation(root)) return referent;
  return isReboundBeforeReaction(root, root, checker) ? undefined : referent;
}

function mutatedSymbolOf(node: Node, checker: CheckerAdapter, aliases: Aliases): object | undefined {
  if (ts.isCallExpression(node)) {
    const callee = unwrapExpression(node.expression);
    // A call result in the chain (`items.map(...).sort()`) is a copy, and the root lookup finds no state behind it.
    return isMutatingCall(callee, checker) ? mutatedStateOf(callee.expression, checker, aliases) : undefined;
  }
  if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
    const target = unwrapExpression(node.left);
    // A logical assignment is skipped only when the value that state holds is known; a declared or asserted type does
    // not show it.
    if (!isAccess(target) || isSkippedByInitialValue(node.operatorToken.kind, target, checker)) return;
    return mutatedStateOf(target.expression, checker, aliases);
  }
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    const isStep = node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken;
    const target = unwrapExpression(node.operand);
    return isStep && isAccess(target) ? mutatedStateOf(target.expression, checker, aliases) : undefined;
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

// Whether evaluating `node` takes a value apart, as in `const { size } = value` or `[first] = list`.
function destructures(node: Node): boolean {
  if (ts.isFunctionLike(node)) return false;
  if (ts.isVariableDeclaration(node) && !ts.isIdentifier(node.name)) return true;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const target = node.left;
    if (ts.isObjectLiteralExpression(target) || ts.isArrayLiteralExpression(target)) return true;
  }
  return Boolean(ts.forEachChild(node, (child) => destructures(child) || undefined));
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

// Whether the code around `node` can carry on without having run all of it, such as the right side of `&&`. The arms
// of `if` and `?:`, loop bodies, labels, `switch` and `try` follow the paths through them instead.
function mayBeSkipped(node: Node): boolean {
  // The only functions walked are callbacks and awaited invocations.
  if (ts.isFunctionLike(node)) return true;
  const parent = node.parent;
  if (ts.isForStatement(parent)) return node === parent.incrementor;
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
function forEachInRunningOrder(node: Node, walk: (child: Node) => void, checker: CheckerAdapter) {
  if (ts.isBinaryExpression(node) && neverEvaluatesRight(node, checker)) {
    walk(node.left);
    return;
  }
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

interface ExclusiveBranches {
  condition: Expression;
  first: Node;
  second: Node | undefined;
}

function exclusiveBranches(node: Node): ExclusiveBranches | undefined {
  if (ts.isIfStatement(node))
    return { condition: node.expression, first: node.thenStatement, second: node.elseStatement };
  if (ts.isConditionalExpression(node))
    return { condition: node.condition, first: node.whenTrue, second: node.whenFalse };
}

// `ready` or `!ready`, where `ready` keeps one value for as long as `root` runs.
interface Guard {
  symbol: object;
  isNegated: boolean;
}

function guardOf(condition: Expression, root: Node, checker: CheckerAdapter): Guard | undefined {
  const expression = unwrapExpression(condition);
  const isNegated = ts.isPrefixUnaryExpression(expression) && expression.operator === ts.SyntaxKind.ExclamationToken;
  const operand = isNegated ? unwrapExpression(expression.operand) : expression;
  if (!ts.isIdentifier(operand) || !isStableBinding(operand, checker)) return;
  const symbol = checker.getSymbolAtLocation(operand);
  const declaration = symbol?.declarations?.[0];
  if (!symbol || !declaration) return;
  // A binding made inside a loop or callback of `root` is a new one on each run of it.
  const isInRoot = root.pos <= declaration.pos && declaration.end <= root.end;
  const repeats =
    isInRoot &&
    ts.findAncestor(declaration.parent, (node) => (node === root ? 'quit' : isLoop(node) || ts.isFunctionLike(node)));
  return repeats ? undefined : { symbol, isNegated };
}

// What is held after an `if` only when its guard binding was truthy, and only when it was falsy.
interface GuardedFacts {
  statement: Node;
  symbol: object;
  onlyWhen: Map<boolean, Set<object>>;
}

// Whether `node` is written after `statement` in the same list, so that it runs only once `statement` has completed.
function followsInSameList(node: Node, statement: Node): boolean {
  const list = statement.parent;
  const isList = ts.isBlock(list) || ts.isCaseClause(list) || ts.isDefaultClause(list);
  return isList && statement.end <= node.pos && node.end <= list.end;
}

interface RunningState {
  checker: CheckerAdapter;
  aliases: Aliases;
  writersByName: WritersByName;
}

// Callbacks passed straight to a call (`items.forEach(...)`) and awaited async invocations run as part of the function;
// a nested helper that is only declared does not, and is checked as a function of its own. A callback that may run
// later sees the aliases known where it is passed, but what it does is not carried back to the caller.
// A call's receiver and a write's target are fixed before the computed keys, arguments or value run, so
// `writtenBy` sees the aliases as they were then.
// `visit` names the state that a setter call hands back. The calls whose state had changed on a path there are returned.
function walkRunningCode(
  root: Node,
  { checker, aliases, writersByName }: RunningState,
  visit: (node: Node) => object | undefined,
  writtenBy: (node: Node) => object | undefined,
): Set<CallExpression> {
  // What the running path has changed. Code that no path reaches is not walked.
  const mutated = new Set<object>();
  let isReachable = true;
  // The innermost switched binding, and which of its values can be on the running path.
  let subject: Subject | undefined;
  let entries: ReadonlySet<CaseValue> = new Set();
  // What the paths that have jumped hold, until they arrive.
  let exits = noExits();
  // For each loop, its `continue`s that wait apart until the loop takes them.
  const confinedContinues = new Map<Node, ConfinedContinue[]>();
  // What awaited callbacks change, which the caller sees only once the wait is over.
  let pending = new Set<object>();
  // What the `try` being walked has changed wherever it can throw, which is all its `catch` can rely on.
  let thrown: Set<object> | undefined;
  const pendingByReceiver = new Map<Node, Set<object>>();
  const changedByStep = new Map<Node, Set<object>>();
  // Where the running `async` callback's synchronous prefix ends, and what had changed by then.
  let prefixEnd: Node | undefined;
  let changedInPrefix = new Set<object>();
  // What the statements of the running `case` or `finally` write.
  let writes: CaseWrites | undefined;
  // The last guarded `if` walked, for the one written straight after it.
  let lastGuarded: GuardedFacts | undefined;
  const handBacks: { call: CallExpression; state: object }[] = [];
  const changedHandBacks = new Set<CallExpression>();

  function walk(node: Node): void {
    if (!isReachable) return;
    if (ts.isCallExpression(node) && isMemberReceiver(node)) walkReceiver(node);
    else dispatch(node);
    if (node === prefixEnd) changedInPrefix = new Set(mutated);
    const jump = jumpOf(node);
    const leaving = jump && currentPath();
    if (!jump || !leaving) return;
    addExit(exits, jump, leaving);
    resume([]);
  }

  function dispatch(node: Node) {
    const isNestedFunction = node !== root && ts.isFunctionLike(node);
    if (isNestedFunction && !isCallbackArgument(node) && !isAwaitedAsyncInvocation(node, checker)) return;
    if (isNestedFunction && isNeverCalled(node, checker)) return;
    if (node === root) run(node);
    else if (isCallbackArgument(node) && !finishesBeforeCallerContinues(node, checker)) walkDeferred(node);
    else if (isNestedFunction && mayRunAfterSiblings(node, checker)) walkLater(node);
    else if (mayBeSkipped(node)) walkShortCircuited(node);
    else if (ts.isCaseBlock(node)) walkCases(node);
    else run(node);
  }

  function currentPath(): Path | undefined {
    return isReachable ? { facts: new Set(mutated), entries } : undefined;
  }

  // Goes on from where these paths meet. With none of them, nothing after this point runs.
  function resume(paths: (Path | undefined)[]) {
    const reached = paths.filter((path): path is Path => path !== undefined);
    const joined = joinPaths(reached);
    isReachable = reached.length > 0;
    replaceMembers(mutated, joined.facts);
    entries = joined.entries;
  }

  // Joins a path that jumped here with the one that ran on.
  function arrive(path: Path | undefined) {
    if (path) resume([currentPath(), path]);
  }

  // Keeps the jumps made inside apart, for a construct that all of them pass through.
  function walkEnclosed(walkPart: () => void, boundary?: SwitchBoundary): Exits {
    const outerExits = exits;
    const enclosed = noExits(boundary);
    exits = enclosed;
    walkPart();
    exits = outerExits;
    return enclosed;
  }

  function noteWrite(symbol: object) {
    const reaching = writes?.get(symbol);
    if (reaching) reaching.add(entries);
    else writes?.set(symbol, new Set([entries]));
  }

  function collectWrites(walkPart: () => void): CaseWrites {
    const outerWrites = writes;
    const collected: CaseWrites = new Map();
    writes = collected;
    walkPart();
    writes = outerWrites;
    return collected;
  }

  // What a part that may not run assigns is not known afterwards.
  function walkOptionally(walkPart: () => void) {
    walkAlternatives(aliases, [walkPart, () => {}]);
  }

  // A part that may not run cannot undo an earlier mutation, even when each of its own branches returns.
  function walkSkippable(node: Node, walkPart = () => run(node)) {
    const skipped = currentPath();
    walkOptionally(walkPart);
    resume([skipped, currentPath()]);
  }

  // `kind === 1 && items.push(1)` writes only for the values that can make the left side go on.
  function walkShortCircuited(node: Node) {
    walkSkippable(node, () => {
      const parent = node.parent;
      if (ts.isBinaryExpression(parent)) {
        const operator = parent.operatorToken.kind;
        const isAnd = operator === ts.SyntaxKind.AmpersandAmpersandToken;
        const guard = isAnd || operator === ts.SyntaxKind.BarBarToken ? caseGuardOf(parent.left, subject) : undefined;
        if (guard) entries = valuesInArm(guard, entries, isAnd);
      }
      run(node);
    });
  }

  // A `case` sees an earlier body's mutations only by falling through. Its selector runs only while no earlier one has
  // matched, and falling through runs no selector. After the `switch` are only the paths that break out of it, run off
  // its end or match nothing.
  function walkCases(caseBlock: CaseBlock) {
    const { selected, matched } = walkSelectors(caseBlock);
    const afterSelectors = new Set(mutated);
    const outerSubject = subject;
    const outerEntries = entries;
    subject = switchSubject(caseBlock, checker);
    // With no `default`, a value that matches nothing goes straight on.
    const unmatched =
      matched || caseBlock.clauses.some(ts.isDefaultClause) ? undefined : { facts: afterSelectors, entries };
    const written = new Set<object>();
    let fallthrough: Fallthrough | undefined;
    const boundary: SwitchBoundary = { statement: caseBlock.parent, outerEntries, valuesLeaving: new Map() };
    const walkClauses = () => {
      for (const clause of caseBlock.clauses) {
        // `default` is chosen only after every selector has run.
        const isDefault = ts.isDefaultClause(clause);
        const held = isDefault ? (matched ? undefined : afterSelectors) : selected.get(clause);
        // Neither a matching value nor an earlier body leads here.
        if (!held && !fallthrough) continue;
        const entering = fallthrough ?? noFallthrough();
        if (held) enterClause(entering, isDefault ? undefined : literalValue(clause.expression), held);
        resume([{ facts: new Set(entering.holders.keys()), entries: entering.values }]);
        const clauseWrites = collectWrites(() => walkOptionally(() => clause.statements.forEach(walk)));
        for (const symbol of clauseWrites.keys()) written.add(symbol);
        fallthrough = isReachable ? leaveClause(entering, mutated, entries, clauseWrites) : undefined;
      }
    };
    const enclosed = walkEnclosed(walkClauses, boundary);
    const ranOffEnd = fallthrough ? currentPath() : undefined;
    const broke = takeExit(enclosed, { kind: 'break', target: caseBlock.parent });
    resume([unmatched, ranOffEnd, broke]);
    confineContinues(caseBlock, enclosed, boundary, ranOffEnd);
    subject = outerSubject;
    entries = outerEntries;
    forwardExits(enclosed, exits, (path) => path);
    for (const symbol of written) noteWrite(symbol);
  }

  // A `continue` is confined when the `switch` chooses alike on every pass of its loop, and no value that takes it can
  // also break out of the `switch` or run off its end. A value that matches nothing is never one of its literal labels.
  function confineContinues(
    caseBlock: CaseBlock,
    enclosed: Exits,
    { statement, valuesLeaving }: SwitchBoundary,
    ranOffEnd: Path | undefined,
  ) {
    const completing = [...(valuesLeaving.get(statement) ?? [])];
    if (ranOffEnd) completing.push(ranOffEnd.entries);
    let valuesPast: Set<CaseValue> | undefined;
    for (const [loop, leaving] of valuesLeaving) {
      if (!loop || 'switchStatement' in loop || !isLoop(loop)) continue;
      if (!choosesAlikeOnEveryPass(caseBlock, subject, loop)) continue;
      const past = (valuesPast ??= new Set(completing.flatMap((values) => [...values])));
      if ([...leaving].some((values) => [...values].some((value) => past.has(value)))) continue;
      const path = takeExit(enclosed, { kind: 'continue', target: loop });
      if (!path) continue;
      const confined = { loop, switchStatement: statement };
      enclosed.continue.set(confined, path);
      const others = confinedContinues.get(loop);
      if (others) others.push(confined);
      else confinedContinues.set(loop, [confined]);
    }
  }

  // What has changed when each selector matches. A literal that matches a literal subject ends the search, and one that
  // differs from it never matches.
  function walkSelectors(caseBlock: CaseBlock) {
    const selected = new Map<Node, Set<object>>();
    const value = literalValue(caseBlock.parent.expression);
    let matched = false;
    // The first selector always runs, and so does each one after literals that cannot match a literal subject.
    let isCertain = true;
    for (const clause of caseBlock.clauses) {
      if (matched || !ts.isCaseClause(clause)) continue;
      if (isCertain) walk(clause.expression);
      else walkSkippable(clause.expression, () => walk(clause.expression));
      const label = literalValue(clause.expression);
      const isDecided = value !== undefined && label !== undefined;
      matched = isDecided && label === value;
      if (!isDecided || matched) selected.set(clause, new Set(mutated));
      isCertain &&= isDecided;
    }
    return { selected, matched };
  }

  // Any pass may be the last, and there may be none. A `continue` also leads to the next pass, where the setter calls
  // in the loop see what had changed when the rest of the earlier pass was skipped. After a confined one, no pass gets
  // past its `switch`.
  function walkLoop(loop: IterationStatement) {
    const firstHandBack = handBacks.length;
    let continued: { path: Path; barrier: Node | undefined }[] = [];
    const walkPart = (part: Node) => {
      if (part !== loop.statement) {
        walk(part);
        return;
      }
      walkSkippable(part, () => walk(part));
      continued = takeContinues(loop);
      for (const { path } of continued) arrive(path);
    };
    forEachInRunningOrder(loop, walkPart, checker);
    arrive(takeExit(exits, { kind: 'break', target: loop }));
    if (continued.length === 0 || !mayRepeat(loop)) return;
    for (const { call, state } of handBacks.slice(firstHandBack)) {
      const isCarried = continued.some(
        ({ path, barrier }) => path.facts.has(state) && !(barrier && followsInSameList(call, barrier)),
      );
      if (isCarried) changedHandBacks.add(call);
    }
  }

  // The waiting `continue`s of `loop`, each with the `switch` that no later pass gets past, if there is one.
  function takeContinues(loop: IterationStatement) {
    return [undefined, ...(confinedContinues.get(loop) ?? [])].flatMap((confined) => {
      const path = takeExit(exits, { kind: 'continue', target: confined ?? loop });
      return path ? [{ path, barrier: confined?.switchStatement }] : [];
    });
  }

  function walkLabeled(labeled: LabeledStatement) {
    walkOptionally(() => walk(labeled.statement));
    arrive(takeExit(exits, { kind: 'break', target: labeled }));
  }

  // A `return` ends only the function it is in. One that can only throw still settles, so a handler that goes on sees
  // what it held.
  function walkFunction(callback: Node) {
    const outerEntries = entries;
    const enclosed = walkEnclosed(() => forEachInRunningOrder(callback, walk, checker));
    const finished = [currentPath(), takeExit(enclosed, { kind: 'return', target: undefined })];
    resume(finished.some(Boolean) ? finished : exitPaths(enclosed));
    isReachable = true;
    entries = outerEntries;
  }

  function run(node: Node) {
    const written = writtenBy(node);
    // An `await` waits for what its own operand starts, not for what a sibling expression has left pending.
    const outerPending = pending;
    if (ts.isAwaitExpression(node)) pending = new Set();
    const exclusive = exclusiveBranches(node);
    if (exclusive) {
      walk(exclusive.condition);
      walkBranches(node, exclusive);
    } else if (ts.isTryStatement(node)) walkTry(node);
    else if (isLoop(node)) walkLoop(node);
    else if (ts.isLabeledStatement(node)) walkLabeled(node);
    else if (ts.isFunctionLike(node)) walkFunction(node);
    else forEachInRunningOrder(node, walk, checker);
    // Before an `await` settles: when it rejects, what it was waiting for may not have run.
    if (thrown && mayThrow(node)) for (const symbol of mutated) thrown.add(symbol);
    if (ts.isAwaitExpression(node)) settleAwait(node, outerPending);
    if (written) {
      mutated.add(written);
      noteWrite(written);
    }
    // A node takes effect after its operands run: `items.push((setItems(items), 1))` calls the setter first.
    const state = visit(node);
    if (!state || !ts.isCallExpression(node)) return;
    handBacks.push({ call: node, state });
    if (mutated.has(state)) changedHandBacks.add(node);
  }

  // Two arms of one `if` or `?:` never both run. After them, mutations from either continuing arm count. An `if`
  // written straight after another on the same stable guard also skips what only the opposite outcome changed.
  function walkBranches(node: Node, { condition, first, second }: ExclusiveBranches) {
    const before = new Set(mutated);
    const entriesBefore = entries;
    const guard = ts.isIfStatement(node) ? guardOf(node.expression, root, checker) : undefined;
    const caseGuard = caseGuardOf(condition, subject);
    const paired =
      lastGuarded?.symbol === guard?.symbol &&
      lastGuarded?.statement.parent === node.parent &&
      lastGuarded?.statement.end === node.pos
        ? lastGuarded
        : undefined;
    // What each continuing outcome holds at its end, inherited changes included.
    const held = new Map<boolean, Set<object>>();
    // The path off the end of each arm, and whether a jump inside one dropped values that the arm started with.
    const ends: (Path | undefined)[] = [];
    let isNarrowedInside = false;
    const arms = [first, second].map((arm, index) => () => {
      // Whether the guard binding is truthy in this arm.
      const isTruthy = (index === 0) !== guard?.isNegated;
      const excluded = guard && paired?.onlyWhen.get(!isTruthy);
      const entering = caseGuard ? valuesInArm(caseGuard, entriesBefore, index === 0) : entriesBefore;
      resume([{ facts: new Set([...before].filter((symbol) => !excluded?.has(symbol))), entries: entering }]);
      if (arm) walk(arm);
      ends[index] = currentPath();
      if (!isReachable) return;
      isNarrowedInside ||= entries !== entering;
      held.set(isTruthy, new Set(mutated));
    });
    walkAlternatives(aliases, arms);
    resume(ends);
    if (caseGuard) {
      const [whenTrue, whenFalse] = ends;
      if (!whenTrue || !whenFalse) entries = valuesProvenFor(caseGuard, entries, Boolean(whenTrue));
      else if (!isNarrowedInside) entries = entriesBefore;
    }
    if (!guard) return;
    const onlyWhen = new Map<boolean, Set<object>>();
    for (const [isTruthy, facts] of held)
      onlyWhen.set(isTruthy, new Set([...facts].filter((symbol) => !held.get(!isTruthy)?.has(symbol))));
    lastGuarded = { statement: node, symbol: guard.symbol, onlyWhen };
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

  // What a promise chain has surely changed by the time it settles, either way. Each step is worked out once.
  function changedOnceSettled(promise: Node): Set<object> | undefined {
    const known = changedByStep.get(promise);
    if (known) return known;
    const step = promiseStepSettlement(promise, checker);
    if (!step) return;
    const changed = new Set(changedOnceSettled(step.receiver));
    // A throw also settles the promise, so nothing after a call that may throw is sure to have run.
    // What the callback assigns to its aliases is followed while it is read, then undone.
    tryPath(aliases, () => {
      for (const evaluation of step.evaluated) {
        // A pattern's reads, keys and defaults can write or throw, and are not followed.
        if (destructures(evaluation)) break;
        const value = ts.isVariableDeclaration(evaluation) ? evaluation.initializer : evaluation;
        if (!value) continue;
        const operation = unwrapExpression(value);
        if (operandsMayThrow(operation)) break;
        const symbol = mutatedSymbolOf(operation, checker, aliases);
        if (symbol) changed.add(symbol);
        else if (mayThrow(operation)) break;
        // A nested write leaves its name unknown; only a plain declaration or assignment makes an alias.
        forgetWritten(operation, checker, aliases);
        recordAlias(ts.isVariableDeclaration(evaluation) ? evaluation : operation, checker, aliases, writersByName);
      }
    });
    changedByStep.set(promise, changed);
    return changed;
  }

  // The callback sees what the promise it follows has surely done. What it changes itself stays pending for its
  // siblings, except what an `async` function does before it can first suspend.
  function walkLater(callback: Node) {
    const before = new Set(mutated);
    const receiver = fulfilledReceiverOf(callback, checker);
    for (const symbol of (receiver && pendingByReceiver.get(receiver)) ?? []) mutated.add(symbol);
    const chained = chainedReceiverOf(callback, checker);
    for (const symbol of (chained && changedOnceSettled(chained)) ?? []) mutated.add(symbol);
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

  // Every path out of the `try` or `catch`, jumping or not, runs `finally` first. What `finally` writes goes on with
  // each of them, unless it jumps away itself and replaces them all.
  function walkTry({ tryBlock, catchClause, finallyBlock }: TryStatement) {
    const walkProtected = () => {
      if (catchClause) walkTryCatch(tryBlock, catchClause);
      else walkOptionally(() => walk(tryBlock));
    };
    if (!finallyBlock) {
      walkProtected();
      return;
    }
    const leaving = walkEnclosed(walkProtected);
    const completed = currentPath();
    resume([completed, ...exitPaths(leaving)]);
    const entering = new Set(mutated);
    const written = collectWrites(() => walk(finallyBlock));
    const added = [...written.keys(), ...[...mutated].filter((symbol) => !entering.has(symbol))];
    const withAdded = (path: Path): Path => ({ facts: new Set([...path.facts, ...added]), entries: path.entries });
    if (isReachable) {
      forwardExits(leaving, exits, withAdded);
      resume([completed && withAdded(completed)]);
    }
    for (const symbol of written.keys()) noteWrite(symbol);
  }

  function walkTryCatch(tryBlock: Block, catchClause: CatchClause) {
    const before = new Set(mutated);
    const entriesBefore = entries;
    const outerThrown = thrown;
    const reached = new Set<object>();
    thrown = reached;
    const leaving = walkEnclosed(() => walkOptionally(() => walk(tryBlock)));
    thrown = outerThrown;
    // The `catch` takes every `throw` of its `try`; what those held is among what was reached.
    leaving.throw.clear();
    forwardExits(leaving, exits, (path) => path);
    const completed = currentPath();
    resume([{ facts: new Set([...before, ...reached]), entries: entriesBefore }]);
    walkOptionally(() => walk(catchClause));
    arrive(completed);
  }

  walk(root);
  return changedHandBacks;
}

function checkStateMutations(sourceFile: SourceFile, file: string, checker: CheckerAdapter, findings: Finding[]) {
  // A call sits inside every function that encloses it, so each is reported once.
  const reported = new Set<Node>();
  const writersByName: WritersByName = new Map();
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isFunctionLike(node) || !('body' in node) || !node.body) return;
    const aliases: Aliases = { referents: new Map(), changes: undefined };
    // What each call's first argument referred to when read, before later arguments could rebind the name.
    const passed = new Map<Node, object | undefined>();
    // Source order puts the mutation before the setter call it feeds; a mutation after the call is another update.
    const changedCalls = walkRunningCode(
      node.body,
      { checker, aliases, writersByName },
      (inner: Node) => {
        forgetOverwritten(inner, checker, aliases);
        recordAlias(inner, checker, aliases, writersByName);
        if (!ts.isCallExpression(inner)) return;
        const setter = stateSetterCalledBy(inner, checker);
        const argument = inner.arguments[0] && unwrapExpression(inner.arguments[0]);
        if (!setter?.stateSymbol || !argument || !ts.isIdentifier(argument)) return;
        if (checker.getSymbolAtLocation(argument) !== setter.stateSymbol) return;
        // A reassigned state binding hands the setter another value, not the mutated one.
        return passed.get(inner) === setter.stateSymbol ? setter.stateSymbol : undefined;
      },
      (operation) => {
        const first = ts.isCallExpression(operation) ? operation.arguments[0] : undefined;
        if (first) passed.set(operation, stateSymbolOfRoot(first, checker, aliases));
        return mutatedSymbolOf(operation, checker, aliases);
      },
    );
    for (const call of changedCalls) {
      const argument = unwrapExpression(call.arguments[0]);
      if (reported.has(call) || !ts.isIdentifier(argument)) continue;
      if (mayBeReboundBeforeRunning(call, argument, checker)) continue;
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
