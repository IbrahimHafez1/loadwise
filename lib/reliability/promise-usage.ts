import { isDefaultLibrary, ts } from '../performance/engine/compiler.js';
import { isStandardArrayCall } from '../performance/collections/repeated.js';
import {
  constInitializer,
  isUnshadowedGlobal,
  staticMemberName,
  unwrapExpression,
} from '../shared/analysis/ast-semantics.js';
import { findingAt } from './source-helpers.js';
import { walkNodes } from './walk.js';
import type {
  ArrowFunction,
  CallExpression,
  Expression,
  FunctionDeclaration,
  FunctionExpression,
  NewExpression,
  Node,
  SourceFile,
  Statement,
} from 'typescript';
import type { CheckerAdapter, Finding, SymbolAdapter, TypeAdapter } from '../shared/types.js';

const predicates = new Set(['every', 'filter', 'find', 'findIndex', 'some']);

function definitelyThenable(type: TypeAdapter, checker: CheckerAdapter): boolean {
  const members = type.isUnion() ? (type.types ?? []) : [type];
  return (
    members.length > 0 &&
    members.every((member) => {
      if (!member.getProperty('then')) return false;
      const awaited = checker.getAwaitedType(member);
      return awaited !== undefined && awaited !== member;
    })
  );
}

function nativeArrayPredicateMember(call: CallExpression, checker: CheckerAdapter) {
  const member = call.expression;
  if (!ts.isPropertyAccessExpression(member) && !ts.isElementAccessExpression(member)) return;
  const name = staticMemberName(member);
  if (!name || !predicates.has(name) || !isStandardArrayCall(call, checker)) return;
  // A custom type can borrow a library call signature through an indexed access type.
  const receiver = checker.getTypeAtLocation(member.expression);
  const types = receiver.isUnion() ? (receiver.types ?? []) : [receiver];
  if (types.length > 0 && types.every((type) => checker.isArrayType(type) || checker.isTupleType?.(type)))
    return { receiver: member.expression, name };
}

function declaredAsync(predicate: Expression, checker: CheckerAdapter): boolean {
  if (isAsyncFunction(predicate)) return true;
  if (!ts.isIdentifier(predicate)) return false;
  const initializer = constInitializer(predicate, checker);
  if (initializer) return isAsyncFunction(initializer);
  const declaration = checker.getSymbolAtLocation(predicate)?.valueDeclaration;
  return declaration !== undefined && ts.isFunctionDeclaration(declaration) && isAsyncFunction(declaration);
}

function asyncArrayPredicate(
  call: CallExpression,
  checker: CheckerAdapter,
  getSourceWrites: GetSourceWrites,
  strictNullChecks: boolean,
): Expression | undefined {
  const predicate = unwrapExpression(call.arguments[0]);
  if (!predicate || ts.isSpreadElement(predicate)) return;
  // Without strictNullChecks an optional `Promise<T> | undefined` field reads as `Promise<T>`, so
  // only an async function proves that every call returns a promise.
  if (!strictNullChecks && !declaredAsync(predicate, checker)) return;
  const member = nativeArrayPredicateMember(call, checker);
  if (!member) return;
  const signatures = checker.getTypeAtLocation(predicate).getCallSignatures();
  if (
    signatures.length &&
    signatures.every((signature) => definitelyThenable(checker.getReturnTypeOfSignature(signature), checker))
  ) {
    const writes = getSourceWrites(call.getSourceFile()).arrayMembers;
    const key = writes.size ? arrayMemberIdentity(member.receiver, member.name, checker) : undefined;
    if (!key || !writes.get(key.receiver)?.has(key.path)) return predicate;
  }
}

function isAsyncFunction(node: Expression | FunctionDeclaration): boolean {
  if (!ts.isArrowFunction(node) && !ts.isFunctionDeclaration(node) && !ts.isFunctionExpression(node)) return false;
  // Calling an async generator returns an iterator rather than the promise this rule diagnoses.
  return (
    !('asteriskToken' in node && node.asteriskToken) &&
    Boolean(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Async)
  );
}

interface SourceWrites {
  bindings: Set<SymbolAdapter>;
  arrayMembers: Map<Node | SymbolAdapter, Set<string>>;
  globalPromiseProperty: boolean;
}

type GetSourceWrites = (sourceFile: SourceFile) => SourceWrites;
const sourceWritesByChecker = new WeakMap<CheckerAdapter, WeakMap<SourceFile, SourceWrites>>();
const aliasTargetsByChecker = new WeakMap<CheckerAdapter, WeakMap<Expression, Expression>>();

function constAliasTarget(expression: Expression, checker: CheckerAdapter): Expression {
  const start = unwrapExpression(expression);
  if (!ts.isIdentifier(start)) return start;
  let targets = aliasTargetsByChecker.get(checker);
  if (!targets) aliasTargetsByChecker.set(checker, (targets = new WeakMap()));

  let target: Expression = start;
  const visited = new Set<Expression>();
  while (ts.isIdentifier(target)) {
    if (visited.has(target)) return target;
    const cached = targets.get(target);
    if (cached) {
      target = cached;
      break;
    }
    const initializer = constInitializer(target, checker);
    if (!initializer) break;
    visited.add(target);
    target = initializer;
  }

  // Different call sites share initializer nodes. Cache that shared path instead of each occurrence.
  for (const alias of visited) if (alias !== start) targets.set(alias, target);
  return target;
}

function thisReceiverIdentity(target: Node): { receiver: Node; classSide?: 'static' | 'instance' } {
  let child = target;
  for (let parent = target.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isClassLike(parent)) {
      const staticMember =
        ts.isClassStaticBlockDeclaration(child) ||
        (ts.canHaveModifiers(child) &&
          ts.getModifiers(child)?.some(({ kind }) => kind === ts.SyntaxKind.StaticKeyword));
      return { receiver: parent, classSide: staticMember ? 'static' : 'instance' };
    }
    // Arrows inherit this. A non-class method or ordinary function binds its own this.
    if (ts.isFunctionLike(parent) && !ts.isArrowFunction(parent) && !ts.isClassLike(parent.parent))
      return { receiver: parent };
  }
  return { receiver: target.getSourceFile() };
}

function arrayMemberIdentity(expression: Expression, name: string, checker: CheckerAdapter) {
  let target = constAliasTarget(expression, checker);
  // Static paths distinguish unrelated members on the same object and normalize dot and bracket access.
  const visited = new Set<Expression>();
  const path = [name];
  while (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
    const member = staticMemberName(target);
    if (!member || visited.has(target)) return;
    visited.add(target);
    path.push(member);
    target = constAliasTarget(target.expression, checker);
  }
  if (target.kind === ts.SyntaxKind.ThisKeyword) {
    const { receiver, classSide } = thisReceiverIdentity(target);
    if (classSide) path.push(classSide);
    return { receiver, path: JSON.stringify(path) };
  }
  const receiver = ts.isIdentifier(target) ? (checker.getSymbolAtLocation(target) ?? target) : target;
  return { receiver, path: JSON.stringify(path) };
}

function sourceWriteLookup(checker: CheckerAdapter): GetSourceWrites {
  const writtenByFile = sourceWritesByChecker.get(checker) ?? new WeakMap<SourceFile, SourceWrites>();
  sourceWritesByChecker.set(checker, writtenByFile);
  return (sourceFile) => {
    const cached = writtenByFile.get(sourceFile);
    if (cached) return cached;
    // Textual order cannot establish runtime order across callbacks; any matching write makes the built-in uncertain.
    const writes: SourceWrites = { bindings: new Set(), arrayMembers: new Map(), globalPromiseProperty: false };
    walkNodes(sourceFile, (node) => {
      if (ts.isIdentifier(node)) {
        if (!ts.isAssignmentTarget(node)) return;
        const parent = node.parent;
        const symbol =
          ts.isShorthandPropertyAssignment(parent) && parent.name === node
            ? checker.getShorthandAssignmentValueSymbol(parent)
            : checker.getSymbolAtLocation(node);
        if (symbol) writes.bindings.add(symbol);
      } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const name = staticMemberName(node);
        if (!name || (name !== 'Promise' && !predicates.has(name)) || !ts.isAssignmentTarget(node)) return;
        if (name === 'Promise') {
          writes.globalPromiseProperty ||= isUnshadowedGlobal(
            constAliasTarget(node.expression, checker),
            'globalThis',
            checker,
          );
          return;
        }
        const key = arrayMemberIdentity(node.expression, name, checker);
        if (!key) return;
        const members = writes.arrayMembers.get(key.receiver) ?? new Set<string>();
        members.add(key.path);
        writes.arrayMembers.set(key.receiver, members);
      }
    });
    writtenByFile.set(sourceFile, writes);
    return writes;
  };
}

type ExecutorFunction = ArrowFunction | FunctionDeclaration | FunctionExpression;

function asyncExecutor(
  executor: Expression,
  checker: CheckerAdapter,
  getSourceWrites: GetSourceWrites,
): ExecutorFunction | undefined {
  let definition = executor;
  if (ts.isIdentifier(executor)) {
    const initializer = constInitializer(executor, checker);
    if (initializer) definition = initializer;
    else {
      const binding = checker.getSymbolAtLocation(executor);
      const declaration = binding?.valueDeclaration;
      if (
        !binding ||
        !declaration ||
        !ts.isFunctionDeclaration(declaration) ||
        !declaration.body ||
        !isAsyncFunction(declaration)
      )
        return;
      return getSourceWrites(declaration.getSourceFile()).bindings.has(binding) ? undefined : declaration;
    }
  }
  if ((ts.isArrowFunction(definition) || ts.isFunctionExpression(definition)) && isAsyncFunction(definition))
    return definition;
}

function containsAwait(node: Node): boolean {
  if (ts.isAwaitExpression(node) || (ts.isForOfStatement(node) && node.awaitModifier)) return true;
  // A nested function's awaits reject that function's own promise, not the executor's.
  if (ts.isFunctionLike(node)) return false;
  return ts.forEachChild(node, containsAwait) ?? false;
}

function callsBinding(statement: Statement, binding: SymbolAdapter, checker: CheckerAdapter): boolean {
  const expression =
    ts.isExpressionStatement(statement) || ts.isReturnStatement(statement) ? statement.expression : undefined;
  if (!expression) return false;
  const call = unwrapExpression(expression);
  if (!ts.isCallExpression(call)) return false;
  const callee = unwrapExpression(call.expression);
  return ts.isIdentifier(callee) && checker.getSymbolAtLocation(callee) === binding;
}

// Every path must reach the reject call before any other statement that could throw first.
function rejectsFirst(statements: readonly Statement[], binding: SymbolAdapter, checker: CheckerAdapter): boolean {
  for (const statement of statements) {
    if (callsBinding(statement, binding, checker)) return true;
    if (ts.isBlock(statement)) return rejectsFirst(statement.statements, binding, checker);
    if (!ts.isIfStatement(statement) || !rejectsFirst([statement.thenStatement], binding, checker)) return false;
    if (statement.elseStatement) return rejectsFirst([statement.elseStatement], binding, checker);
  }
  return false;
}

// A body that is one try whose catch calls the reject parameter on every path settles the outer promise on
// every rejection, so the ignored async promise cannot leave callers pending.
function forwardsErrorsToReject(executor: ExecutorFunction, checker: CheckerAdapter): boolean {
  const rejectName = executor.parameters[1]?.name;
  const body = executor.body;
  if (!rejectName || !ts.isIdentifier(rejectName) || !body || !ts.isBlock(body)) return false;
  const [tryStatement, ...rest] = body.statements;
  if (!tryStatement || rest.length || !ts.isTryStatement(tryStatement)) return false;
  const { catchClause, finallyBlock } = tryStatement;
  if (!catchClause || containsAwait(catchClause.block) || (finallyBlock && containsAwait(finallyBlock))) return false;
  const binding = checker.getSymbolAtLocation(rejectName);
  return binding !== undefined && rejectsFirst(catchClause.block.statements, binding, checker);
}

function ignoredAsyncExecutor(
  node: NewExpression,
  checker: CheckerAdapter,
  getSourceWrites: GetSourceWrites,
): Expression | undefined {
  const executor = unwrapExpression(node.arguments?.[0]);
  const constructor = unwrapExpression(node.expression);
  if (!executor || !isUnshadowedGlobal(constructor, 'Promise', checker)) return;
  const declaration = checker.getResolvedSignature(node)?.declaration;
  if (
    declaration &&
    ts.isInterfaceDeclaration(declaration.parent) &&
    declaration.parent.name.text === 'PromiseConstructor' &&
    isDefaultLibrary(checker, declaration.getSourceFile())
  ) {
    const definition = asyncExecutor(executor, checker, getSourceWrites);
    if (!definition || forwardsErrorsToReject(definition, checker)) return;
    const writes = getSourceWrites(node.getSourceFile());
    const binding = checker.getSymbolAtLocation(constructor);
    if (!writes.globalPromiseProperty && (!binding || !writes.bindings.has(binding))) return executor;
  }
}

function checkPromiseUsage(
  sourceFile: SourceFile,
  file: string,
  checker: CheckerAdapter,
  strictNullChecks: boolean,
): Finding[] {
  const findings: Finding[] = [];
  const getSourceWrites = sourceWriteLookup(checker);
  walkNodes(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      const predicate = asyncArrayPredicate(node, checker, getSourceWrites, strictNullChecks);
      if (predicate)
        findings.push(
          findingAt(
            sourceFile,
            file,
            predicate,
            'async-array-predicate',
            'This array method tests each result immediately. A promise object is truthy even when it fulfills with false.',
          ),
        );
    } else if (ts.isNewExpression(node)) {
      const executor = ignoredAsyncExecutor(node, checker, getSourceWrites);
      if (executor)
        findings.push(
          findingAt(
            sourceFile,
            file,
            executor,
            'async-promise-executor',
            'The Promise constructor ignores the promise returned by its async executor. If that executor rejects without forwarding the error, callers can stay pending.',
          ),
        );
    }
  });
  return findings;
}

export { checkPromiseUsage };
