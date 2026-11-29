// React state bindings from `useState`, and the rule for state changed in place and passed back to its own setter.
import { isDefaultLibrary, ts } from '../performance/engine/compiler.js';
import { REACT_MODULES, importedName } from '../performance/frontend/frontend-helpers.js';
import { immediateInvocation, staticMemberName, unwrapExpression } from '../shared/analysis/ast-semantics.js';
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
// Built-in methods that run a callback before they return, and the default library interfaces that declare them that
// way. Lazy iterator helpers and look-alike methods declared on other types are not among them.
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
// Methods whose callback results form the list they return.
const listMappingMethods = new Set(['flatMap', 'from', 'map']);
// Promise methods that run a callback before the promise they return settles.
const promiseStepMethods = new Set(['catch', 'finally', 'then']);
const promiseOwner = /^Promise(?:Like)?$/;
// `race` and `any` can settle while other work is still pending.
const promiseAggregationMethods = new Set(['all', 'allSettled']);
const promiseAggregationOwner = /^PromiseConstructor$/;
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
  return mutatingCollectionMethods.has(method) && isCollection(callee.expression, checker);
}

// A property declared as exactly `true` or `false`, and never optional. The type of the access is checked too, because
// a mapped type keeps the declaration of the property it was made from while changing its type. Like any declared
// type, this trusts an assertion such as `as { flag: true }`.
function isDeclaredBoolean(target: AccessExpression, value: boolean, checker: CheckerAdapter): boolean {
  const symbol = checker.getSymbolAtLocation(memberNode(target));
  if (!symbol || symbol.flags & ts.SymbolFlags.Optional) return false;
  const literal = value ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword;
  const declarations = symbol.declarations ?? [];
  return (
    declarations.length > 0 &&
    declarations.every(
      (declaration: Node) =>
        ts.isPropertySignature(declaration) &&
        !declaration.questionToken &&
        declaration.type !== undefined &&
        ts.isLiteralTypeNode(declaration.type) &&
        declaration.type.literal.kind === literal,
    ) &&
    checker.typeToString(checker.getTypeAtLocation(target)) === String(value)
  );
}

// An array's `length` is always a number, so `??=` never assigns it. A property that is always `true` is never
// assigned by `||=`, and one that is always `false` never by `&&=`.
function isSkippedWrite(operator: number, target: AccessExpression, checker: CheckerAdapter): boolean {
  if (operator === ts.SyntaxKind.BarBarEqualsToken) return isDeclaredBoolean(target, true, checker);
  if (operator === ts.SyntaxKind.AmpersandAmpersandEqualsToken) return isDeclaredBoolean(target, false, checker);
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

function isCallbackArgument(node: Node): boolean {
  return (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isCallExpression(node.parent) &&
    node.parent.arguments.some((argument) => argument === node)
  );
}

function isGenerator(callback: Node): boolean {
  return ts.isFunctionExpression(callback) && Boolean(callback.asteriskToken);
}

function isAsync(callback: Node): boolean {
  if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) return false;
  return Boolean(callback.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword));
}

function memberNode(access: AccessExpression): Node {
  return ts.isPropertyAccessExpression(access) ? access.name : access.argumentExpression;
}

// For each binding, the members a file assigns on it, such as `queue.forEach = ...`. Kept per checker and file so the
// file is walked once.
const assignedMembersByChecker = new WeakMap<CheckerAdapter, WeakMap<SourceFile, Map<object, Set<string>>>>();

function assignedMembers(sourceFile: SourceFile, checker: CheckerAdapter): Map<object, Set<string>> {
  let membersByFile = assignedMembersByChecker.get(checker);
  if (!membersByFile) assignedMembersByChecker.set(checker, (membersByFile = new WeakMap()));
  const cached = membersByFile.get(sourceFile);
  if (cached) return cached;
  const assigned = new Map<object, Set<string>>();
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
    const target = unwrapExpression(node.left);
    if (!isAccess(target)) return;
    const receiver = unwrapExpression(target.expression);
    const member = staticMemberName(target);
    const symbol = ts.isIdentifier(receiver) ? checker.getSymbolAtLocation(receiver) : undefined;
    if (!symbol || member === undefined) return;
    const members = assigned.get(symbol);
    if (members) members.add(member);
    else assigned.set(symbol, new Set([member]));
  });
  membersByFile.set(sourceFile, assigned);
  return assigned;
}

function isAssignedMember(access: AccessExpression, checker: CheckerAdapter): boolean {
  const receiver = unwrapExpression(access.expression);
  const symbol = ts.isIdentifier(receiver) ? checker.getSymbolAtLocation(receiver) : undefined;
  if (!symbol) return false;
  const members = assignedMembers(access.getSourceFile(), checker).get(symbol);
  return Boolean(members?.has(staticMemberName(access) ?? ''));
}

// A member that the default library declares on `owner`. Untyped code gives a member no declaration, so its name is
// trusted unless the file assigns that member itself; a member declared anywhere else is not.
function isBuiltInMember(access: AccessExpression, owner: RegExp, checker: CheckerAdapter): boolean {
  const declarations = checker.getSymbolAtLocation(memberNode(access))?.declarations ?? [];
  if (declarations.length === 0) return !isAssignedMember(access, checker);
  return declarations.every(
    (declaration: Node) =>
      ts.isInterfaceDeclaration(declaration.parent) &&
      owner.test(declaration.parent.name.text) &&
      isDefaultLibrary(checker, declaration.getSourceFile()),
  );
}

// A call of one of `methods` that is a built-in member of `owner`.
function isBuiltInMethodCall(
  call: CallExpression,
  methods: Set<string>,
  owner: RegExp,
  checker: CheckerAdapter,
): boolean {
  const callee = unwrapExpression(call.expression);
  if (!isAccess(callee) || !methods.has(staticMemberName(callee) ?? '')) return false;
  return isBuiltInMember(callee, owner, checker);
}

function isPromiseAggregation(call: CallExpression, checker: CheckerAdapter): boolean {
  const callee = unwrapExpression(call.expression);
  if (!isAccess(callee)) return false;
  const receiver = unwrapExpression(callee.expression);
  if (!ts.isIdentifier(receiver) || receiver.text !== 'Promise') return false;
  return isBuiltInMethodCall(call, promiseAggregationMethods, promiseAggregationOwner, checker);
}

// `node` together with the parentheses and type syntax around it.
function outermostWrapper(node: Node): Node {
  let current = node;
  while (unwrapExpression(current.parent) === node) current = current.parent;
  return current;
}

type NodeTest = (node: Node, checker: CheckerAdapter) => boolean;

// Every callback in a promise chain or list asks about the same ancestors, so each node is classified once.
function cachedPerNode(classify: NodeTest): NodeTest {
  const answersByChecker = new WeakMap<CheckerAdapter, WeakMap<Node, boolean>>();
  return (node, checker) => {
    let answers = answersByChecker.get(checker);
    if (!answers) answersByChecker.set(checker, (answers = new WeakMap()));
    let answer = answers.get(node);
    if (answer === undefined) answers.set(node, (answer = classify(node, checker)));
    return answer;
  };
}

// `const tasks = ...; await Promise.all(tasks);`. Only the very next statement is accepted, so no other statement runs
// between creating the promises and waiting for them.
function isAwaitedByNextStatement(declaration: Node, checker: CheckerAdapter): boolean {
  if (!ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name)) return false;
  const list = declaration.parent;
  if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const)
    return false;
  // A later declarator of the same statement would run before the wait.
  if (list.declarations[list.declarations.length - 1] !== declaration) return false;
  const statement = list.parent;
  const block = statement.parent;
  if (!ts.isVariableStatement(statement) || !ts.isBlock(block)) return false;
  const next = block.statements[block.statements.indexOf(statement) + 1];
  if (!next || !ts.isExpressionStatement(next)) return false;
  const awaited = unwrapExpression(next.expression);
  if (!ts.isAwaitExpression(awaited)) return false;
  const aggregation = unwrapExpression(awaited.expression);
  if (!ts.isCallExpression(aggregation) || !isPromiseAggregation(aggregation, checker)) return false;
  const argument = aggregation.arguments[0] && unwrapExpression(aggregation.arguments[0]);
  if (!argument || !ts.isIdentifier(argument)) return false;
  return checker.getSymbolAtLocation(argument) === checker.getSymbolAtLocation(declaration.name);
}

// Whether the code reaches an `await` that cannot finish before this list of promises has.
const isAwaitedList = cachedPerNode((list, checker) => {
  const value = outermostWrapper(list);
  const parent = value.parent;
  if (ts.isVariableDeclaration(parent) && parent.initializer === value)
    return isAwaitedByNextStatement(parent, checker);
  if (ts.isSpreadElement(parent))
    return ts.isArrayLiteralExpression(parent.parent) && isAwaitedList(parent.parent, checker);
  if (!ts.isCallExpression(parent) || parent.arguments[0] !== value) return false;
  return isPromiseAggregation(parent, checker) && isAwaitedPromise(parent, checker);
});

// Whether the code waits for this promise: directly, through `.then`, or as one of an awaited `Promise.all`. A promise
// handed to any other function may be ignored by it.
const isAwaitedPromise = cachedPerNode((promise, checker) => {
  const value = outermostWrapper(promise);
  const parent = value.parent;
  if (ts.isAwaitExpression(parent)) return true;
  if (ts.isArrayLiteralExpression(parent)) return isAwaitedList(parent, checker);
  if (isAccess(parent) && parent.expression === value) {
    const method = outermostWrapper(parent);
    const step = method.parent;
    if (!ts.isCallExpression(step) || step.expression !== method) return false;
    return isBuiltInMethodCall(step, promiseStepMethods, promiseOwner, checker) && isAwaitedPromise(step, checker);
  }
  // `ids.map((id) => load(id).then(...))` puts the promise in the mapped list, and `.then(() => load())` waits for the
  // promise its callback returns.
  if (!ts.isArrowFunction(parent) || parent.body !== value || !isCallbackArgument(parent)) return false;
  const call = parent.parent;
  if (!ts.isCallExpression(call)) return false;
  if (isBuiltInMethodCall(call, promiseStepMethods, promiseOwner, checker)) return isAwaitedPromise(call, checker);
  return isAwaitedMapping(call, checker);
});

function isAwaitedMapping(call: CallExpression, checker: CheckerAdapter): boolean {
  return (
    isBuiltInMethodCall(call, listMappingMethods, synchronousCallbackOwner, checker) && isAwaitedList(call, checker)
  );
}

// `await (async () => {})()` finishes the function before the caller continues.
function isAwaitedAsyncInvocation(node: Node, checker: CheckerAdapter): boolean {
  if (!isAsync(node) || isGenerator(node)) return false;
  const invocation = immediateInvocation(node);
  return Boolean(invocation && ts.isCallExpression(invocation) && isAwaitedPromise(invocation, checker));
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

// Whether the callback has finished when the caller continues. Only built-in and React functions are known to do that:
// a local `startTransition` or a stream's own `map` may keep the callback for later.
function finishesBeforeCallerContinues(callback: Node, checker: CheckerAdapter): boolean {
  const call = callback.parent;
  // Calling a generator runs none of its body.
  if (!ts.isCallExpression(call) || isGenerator(callback)) return false;
  if (isBuiltInMethodCall(call, promiseStepMethods, promiseOwner, checker)) return isAwaitedPromise(call, checker);
  // An async callback returns at its first `await`; only waiting for the mapped promises finishes it.
  if (isAsync(callback)) return isAwaitedMapping(call, checker);
  if (isBuiltInMethodCall(call, synchronousCallbackMethods, synchronousCallbackOwner, checker)) return true;
  const callee = unwrapExpression(call.expression);
  if (isTransitionStarter(callee, checker)) return true;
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

// A `for` increment runs after the body, although it is written before it.
function forEachInRunningOrder(node: Node, walk: (child: Node) => void) {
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
  function walk(node: Node): void {
    const isNestedFunction = node !== root && ts.isFunctionLike(node);
    if (isNestedFunction && !isCallbackArgument(node) && !isAwaitedAsyncInvocation(node, checker)) return;
    if (node === root) run(node);
    else if (isCallbackArgument(node) && !finishesBeforeCallerContinues(node, checker)) walkDeferred(node);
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
    tryPath(aliases, () => run(node));
    replaceMembers(mutated, mutatedBefore);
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
