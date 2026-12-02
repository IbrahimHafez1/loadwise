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
import type { CallExpression, Expression, FunctionDeclaration, NewExpression, SourceFile } from 'typescript';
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

function asyncArrayPredicate(call: CallExpression, checker: CheckerAdapter): Expression | undefined {
  const predicate = unwrapExpression(call.arguments[0]);
  if (
    !predicate ||
    ts.isSpreadElement(predicate) ||
    !predicates.has(staticMemberName(call.expression) ?? '') ||
    !isStandardArrayCall(call, checker)
  )
    return;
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

type IsBindingWritten = (sourceFile: SourceFile, binding: SymbolAdapter) => boolean;

function bindingWriteLookup(checker: CheckerAdapter): IsBindingWritten {
  const writtenByFile = new WeakMap<SourceFile, Set<SymbolAdapter>>();
  return (sourceFile, binding) => {
    let written = writtenByFile.get(sourceFile);
    if (!written) {
      const writes = new Set<SymbolAdapter>();
      walkNodes(sourceFile, (node) => {
        if (!ts.isIdentifier(node) || !ts.isAssignmentTarget(node)) return;
        const parent = node.parent;
        const symbol =
          ts.isShorthandPropertyAssignment(parent) && parent.name === node
            ? checker.getShorthandAssignmentValueSymbol(parent)
            : checker.getSymbolAtLocation(node);
        if (symbol) writes.add(symbol);
      });
      writtenByFile.set(sourceFile, writes);
      written = writes;
    }
    return written.has(binding);
  };
}

function asyncExecutor(executor: Expression, checker: CheckerAdapter, isBindingWritten: IsBindingWritten): boolean {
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
      return !isBindingWritten(declaration.getSourceFile(), binding);
    }
  }
  return isAsyncFunction(definition);
}

function ignoredAsyncExecutor(
  node: NewExpression,
  checker: CheckerAdapter,
  isBindingWritten: IsBindingWritten,
): Expression | undefined {
  const executor = unwrapExpression(node.arguments?.[0]);
  if (!executor || !isUnshadowedGlobal(unwrapExpression(node.expression), 'Promise', checker)) return;
  const declaration = checker.getResolvedSignature(node)?.declaration;
  if (
    declaration &&
    ts.isInterfaceDeclaration(declaration.parent) &&
    declaration.parent.name.text === 'PromiseConstructor' &&
    isDefaultLibrary(checker, declaration.getSourceFile()) &&
    asyncExecutor(executor, checker, isBindingWritten)
  )
    return executor;
}

function checkPromiseUsage(sourceFile: SourceFile, file: string, checker: CheckerAdapter): Finding[] {
  const findings: Finding[] = [];
  const isBindingWritten = bindingWriteLookup(checker);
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
      const executor = ignoredAsyncExecutor(node, checker, isBindingWritten);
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
