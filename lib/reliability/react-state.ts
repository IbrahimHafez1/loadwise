// React state bindings from `useState`, and the rule for state changed in place and passed back to its own setter.
import { ts } from '../performance/engine/compiler.js';
import { REACT_MODULES, importedName } from '../performance/frontend/frontend-helpers.js';
import { staticMemberName, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { walkNodes } from './walk.js';
import { findingAt, isAccess, isAssignmentOperator, withoutParentheses } from './source-helpers.js';
import type { AccessExpression } from './source-helpers.js';
import type { CallExpression, Expression, Identifier, Node, SourceFile } from 'typescript';
import type { CheckerAdapter, Finding } from '../shared/types.js';

interface StateSetter {
  setterSymbol: object;
  stateSymbol: object | undefined;
}

// What a binding refers to once it has been assigned; a binding with no fact refers to itself. A fact that holds on
// only some paths is trusted no deeper than the join that produced it, because a later branch may exclude those paths.
interface AliasFact {
  source: object | undefined;
  maxDepth: number;
}

interface Aliases {
  facts: Map<object, AliasFact>;
  branchDepth: number;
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
// Methods and functions that run a callback before they return; any other callback may run after the caller is done.
const synchronousCallbackMethods = new Set([
  'every',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flatMap',
  'forEach',
  'map',
  'reduce',
  'reduceRight',
  'replace',
  'replaceAll',
  'some',
  'sort',
  'toSorted',
]);
const synchronousCallbackFunctions = new Set(['flushSync', 'startTransition', 'unstable_batchedUpdates']);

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

// A `let` or `var` setter that is replaced anywhere may no longer be the `useState` setter when it is called.
// A redeclared `var` has more than one declaration on its symbol.
function keepsSetter(declaration: Node, setter: Identifier, symbol: object, checker: CheckerAdapter): boolean {
  if ((declaration.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const) return true;
  if (checker.getSymbolAtLocation(setter)?.declarations?.length !== 1) return false;
  const writes = assignedIdentifiers(declaration.getSourceFile()).get(setter.text) ?? [];
  return !writes.some((target) => {
    const written =
      ts.isShorthandPropertyAssignment(target.parent) && target.parent.name === target
        ? checker.getShorthandAssignmentValueSymbol(target.parent)
        : checker.getSymbolAtLocation(target);
    return written === symbol;
  });
}

function stateSetterCalledBy(call: CallExpression, checker: CheckerAdapter): StateSetter | undefined {
  const callee = withoutParentheses(call.expression);
  if (!ts.isIdentifier(callee)) return;
  const symbol = checker.getSymbolAtLocation(callee);
  // The symbol's declaration is the binding element; the useState call hangs off the declaration two levels up.
  const declaration = symbol?.declarations?.[0]?.parent?.parent;
  const setter = declaration && stateSetterOf(declaration, checker);
  if (!declaration || !setter || setter.setterSymbol !== symbol) return;
  return keepsSetter(declaration, callee, symbol, checker) ? setter : undefined;
}

// --- react-state-mutated-in-place ---

// An alias is followed back to the state it points at, so `const alias = items; alias.push(x)` changes `items`.
function stateSymbolOfRoot(expression: Expression, checker: CheckerAdapter, aliases: Aliases): object | undefined {
  let current = unwrapExpression(expression);
  while (isAccess(current)) current = unwrapExpression(current.expression);
  const symbol = ts.isIdentifier(current) ? checker.getSymbolAtLocation(current) : undefined;
  const fact = symbol && aliases.facts.get(symbol);
  if (!fact) return symbol;
  return aliases.branchDepth <= fact.maxDepth ? fact.source : undefined;
}

function isCollection(receiver: Expression, checker: CheckerAdapter): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const name = type.getSymbol()?.name;
  return name !== undefined && collectionTypeNames.has(name);
}

// Arrays, tuples and typed arrays have numeric indexes. An unresolved or generic type is trusted.
function mayBeIndexedList(receiver: Expression, checker: CheckerAdapter): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const members = type.isUnion() && type.types ? type.types : [type];
  return members.every(
    (member) =>
      Boolean(member.flags & (ts.TypeFlags.Any | ts.TypeFlags.TypeParameter)) ||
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

function certainAlias(source: object | undefined): AliasFact {
  return { source, maxDepth: Infinity };
}

// `const alias = items` makes `alias` another name for the same state value, until it is assigned something else.
// The state binding itself stops referring to the state value when it is assigned a replacement.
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
  aliases.facts.set(aliasSymbol, aliasFactOf(value, checker, aliases));
}

// Only a plain name shares the value, and a copy of a possible alias is no more certain than the original.
function aliasFactOf(value: Expression, checker: CheckerAdapter, aliases: Aliases): AliasFact {
  const named = unwrapExpression(value);
  if (!ts.isIdentifier(named)) return certainAlias(undefined);
  const symbol = checker.getSymbolAtLocation(named);
  const maxDepth = (symbol && aliases.facts.get(symbol)?.maxDepth) ?? Infinity;
  return { source: stateSymbolOfRoot(named, checker, aliases), maxDepth };
}

function isCallbackArgument(node: Node): boolean {
  return (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isCallExpression(node.parent) &&
    node.parent.arguments.some((argument) => argument === node)
  );
}

function runsBeforeCallReturns(callback: Node): boolean {
  if (!ts.isCallExpression(callback.parent)) return false;
  const callee = unwrapExpression(callback.parent.expression);
  if (ts.isIdentifier(callee)) return synchronousCallbackFunctions.has(callee.text);
  const method = staticMemberName(callee);
  if (method === undefined || !isAccess(callee)) return false;
  if (method === 'from') return callee.expression.getText() === 'Array';
  return synchronousCallbackMethods.has(method) || synchronousCallbackFunctions.has(method);
}

// A `for` increment runs after the body, although it is written before it.
function forEachInRunningOrder(node: Node, walk: (child: Node) => void) {
  if (!ts.isForStatement(node)) {
    ts.forEachChild(node, walk);
    return;
  }
  for (const part of [node.initializer, node.condition, node.statement, node.incrementor]) if (part) walk(part);
}

// Callbacks passed straight to a call (`items.forEach(...)`) run as part of the function; a nested helper that is
// only declared does not, and is checked as a function of its own. A deferred callback sees the facts known where it
// is passed, but what it does is not carried back to the caller.
// Two branches of one `if` or `?:` never both run, so each is walked with the facts known before the branch.
// A call's receiver and a write's target are fixed before the computed keys, arguments or value run, so
// `writtenBy` sees the aliases as they were then.
function walkRunningCode(
  root: Node,
  visit: (node: Node, written: object | undefined) => void,
  writtenBy: (node: Node) => object | undefined,
  branches: BranchTracker,
) {
  (function walk(node: Node): void {
    if (node !== root && ts.isFunctionLike(node) && !isCallbackArgument(node)) return;
    const written = writtenBy(node);
    const exclusive = exclusiveBranches(node);
    if (exclusive) {
      walk(exclusive.condition);
      branches.begin();
      walk(exclusive.first);
      branches.next(exclusive.first);
      if (exclusive.second) walk(exclusive.second);
      branches.end(exclusive.second);
    } else if (node !== root && isCallbackArgument(node) && !runsBeforeCallReturns(node)) {
      branches.isolate(() => forEachInRunningOrder(node, walk));
    } else {
      forEachInRunningOrder(node, walk);
    }
    // A node takes effect after its operands run: `items.push((setItems(items), 1))` calls the setter first.
    visit(node, written);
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
  isolate(walkDeferred: () => void): void;
}

interface BranchFrame {
  before: Set<object>;
  fromBranches: Set<object>;
  factsBefore: Map<object, AliasFact>;
  factsAfter: Map<object, AliasFact>[];
  hasExit: boolean;
}

function replaceContents<Key, Value>(target: Map<Key, Value>, next: Map<Key, Value>) {
  target.clear();
  for (const [key, value] of next) target.set(key, value);
}

function replaceMembers<Member>(target: Set<Member>, next: Set<Member>) {
  target.clear();
  for (const member of next) target.add(member);
}

// Branches that agree keep the fact. An alias held by only some of them is possible, not certain; one that branches
// point at different sources is ambiguous and dropped.
function mergedFact(symbol: object, facts: AliasFact[], joinDepth: number): AliasFact {
  const sources = new Set(facts.map((fact) => fact.source));
  if (sources.size === 1) {
    const [source] = sources;
    return { source, maxDepth: Math.min(...facts.map((fact) => fact.maxDepth)) };
  }
  const otherSources = [...sources].filter((source) => source !== undefined && source !== symbol);
  if (otherSources.length > 1) return certainAlias(undefined);
  return { source: otherSources[0] ?? symbol, maxDepth: joinDepth };
}

function mergedFacts(branches: Map<object, AliasFact>[], joinDepth: number): Map<object, AliasFact> {
  const symbols = new Set(branches.flatMap((branch) => [...branch.keys()]));
  return new Map(
    [...symbols].map((symbol) => {
      const facts = branches.map((branch) => branch.get(symbol) ?? certainAlias(symbol));
      return [symbol, mergedFact(symbol, facts, joinDepth)];
    }),
  );
}

// Code after an early exit runs on only some paths, so a merely possible alias can no longer be trusted there.
function dropPossibleAliases(facts: Map<object, AliasFact>) {
  for (const [symbol, fact] of facts) if (fact.maxDepth !== Infinity) facts.set(symbol, certainAlias(undefined));
}

// Facts from before a branch stay visible inside it. After it, mutations and aliases from either continuing branch
// count. A branch ending in `break` or `continue` keeps its mutations but not its aliases: where it resumes is not
// tracked, and a missed alias costs less than a false report.
function branchTrackerFor(mutated: Set<object>, aliases: Aliases): BranchTracker {
  const open: BranchFrame[] = [];
  const closeBranch = (frame: BranchFrame, branch: Node | undefined) => {
    const leaves = Boolean(branch && leavesFunction(branch));
    const jumps = Boolean(branch && jumpsWithinLoop(branch));
    frame.hasExit ||= leaves || jumps;
    if (leaves) return;
    for (const symbol of mutated) frame.fromBranches.add(symbol);
    if (!jumps) frame.factsAfter.push(new Map(aliases.facts));
  };
  return {
    begin() {
      open.push({
        before: new Set(mutated),
        fromBranches: new Set(),
        factsBefore: new Map(aliases.facts),
        factsAfter: [],
        hasExit: false,
      });
      aliases.branchDepth = open.length;
    },
    next(first) {
      const frame = open[open.length - 1];
      if (!frame) return;
      closeBranch(frame, first);
      replaceMembers(mutated, frame.before);
      replaceContents(aliases.facts, frame.factsBefore);
    },
    end(second) {
      const frame = open.pop();
      if (!frame) return;
      closeBranch(frame, second);
      aliases.branchDepth = open.length;
      replaceMembers(mutated, frame.fromBranches);
      replaceContents(aliases.facts, mergedFacts(frame.factsAfter, open.length));
      if (frame.hasExit) dropPossibleAliases(aliases.facts);
    },
    isolate(walkDeferred) {
      const mutatedBefore = new Set(mutated);
      const factsBefore = new Map(aliases.facts);
      walkDeferred();
      replaceMembers(mutated, mutatedBefore);
      replaceContents(aliases.facts, factsBefore);
    },
  };
}

function checkStateMutations(sourceFile: SourceFile, file: string, checker: CheckerAdapter, findings: Finding[]) {
  // A call sits inside every function that encloses it, so each is reported once.
  const reported = new Set<Node>();
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isFunctionLike(node) || !('body' in node) || !node.body) return;
    const mutated = new Set<object>();
    const aliases: Aliases = { facts: new Map(), branchDepth: 0 };
    const setterCalls: { call: CallExpression; setter: StateSetter }[] = [];
    // Source order puts the mutation before the setter call it feeds; a mutation after the call is another update.
    walkRunningCode(
      node.body,
      (inner: Node, written: object | undefined) => {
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
