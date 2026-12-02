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
import type { CallExpression, Expression, FunctionDeclaration, NewExpression, Node, SourceFile } from 'typescript';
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

function callsNativeArrayPredicate(call: CallExpression, checker: CheckerAdapter): boolean {
  const member = call.expression;
  if (!ts.isPropertyAccessExpression(member) && !ts.isElementAccessExpression(member)) return false;
  if (!predicates.has(staticMemberName(member) ?? '') || !isStandardArrayCall(call, checker)) return false;
  // A custom type can borrow a library call signature through an indexed access type.
  const receiver = checker.getTypeAtLocation(member.expression);
  const types = receiver.isUnion() ? (receiver.types ?? []) : [receiver];
  return types.length > 0 && types.every((type) => checker.isArrayType(type) || checker.isTupleType?.(type));
}

function asyncArrayPredicate(call: CallExpression, checker: CheckerAdapter): Expression | undefined {
  const predicate = unwrapExpression(call.arguments[0]);
  if (!predicate || ts.isSpreadElement(predicate) || !callsNativeArrayPredicate(call, checker)) return;
  const signatures = checker.getTypeAtLocation(predicate).getCallSignatures();
  if (
    signatures.length &&
    signatures.every((signature) => definitelyThenable(checker.getReturnTypeOfSignature(signature), checker))
  )
    return predicate;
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
  globalPromiseProperty: boolean;
}

type GetSourceWrites = (sourceFile: SourceFile) => SourceWrites;

function writesGlobalPromiseProperty(node: Node, checker: CheckerAdapter): boolean {
  return (
    (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
    staticMemberName(node) === 'Promise' &&
    ts.isAssignmentTarget(node) &&
    isUnshadowedGlobal(unwrapExpression(node.expression), 'globalThis', checker)
  );
}

function sourceWriteLookup(checker: CheckerAdapter): GetSourceWrites {
  const writtenByFile = new WeakMap<SourceFile, SourceWrites>();
  return (sourceFile) => {
    const cached = writtenByFile.get(sourceFile);
    if (cached) return cached;
    const writes: SourceWrites = { bindings: new Set(), globalPromiseProperty: false };
    walkNodes(sourceFile, (node) => {
      if (ts.isIdentifier(node) && ts.isAssignmentTarget(node)) {
        const parent = node.parent;
        const symbol =
          ts.isShorthandPropertyAssignment(parent) && parent.name === node
            ? checker.getShorthandAssignmentValueSymbol(parent)
            : checker.getSymbolAtLocation(node);
        if (symbol) writes.bindings.add(symbol);
      } else {
        writes.globalPromiseProperty ||= writesGlobalPromiseProperty(node, checker);
      }
    });
    writtenByFile.set(sourceFile, writes);
    return writes;
  };
}

function asyncExecutor(executor: Expression, checker: CheckerAdapter, getSourceWrites: GetSourceWrites): boolean {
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
        return false;
      return !getSourceWrites(declaration.getSourceFile()).bindings.has(binding);
    }
  }
  return isAsyncFunction(definition);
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
    isDefaultLibrary(checker, declaration.getSourceFile()) &&
    asyncExecutor(executor, checker, getSourceWrites)
  ) {
    const writes = getSourceWrites(node.getSourceFile());
    const binding = checker.getSymbolAtLocation(constructor);
    if (!writes.globalPromiseProperty && (!binding || !writes.bindings.has(binding))) return executor;
  }
}

function checkPromiseUsage(sourceFile: SourceFile, file: string, checker: CheckerAdapter): Finding[] {
  const findings: Finding[] = [];
  const getSourceWrites = sourceWriteLookup(checker);
  walkNodes(sourceFile, (node) => {
    if (ts.isCallExpression(node)) {
      const predicate = asyncArrayPredicate(node, checker);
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
