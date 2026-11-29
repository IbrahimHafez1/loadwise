import { ts } from '../performance/engine/compiler.js';
import { unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { forgetOverwritten, mutatedSymbolOf, recordAlias, stateSymbolOfRoot } from './react-state-aliases.js';
import type { Aliases, WritersByName } from './react-state-aliases.js';
import { mayBeReboundBeforeRunning, stateSetterCalledBy } from './react-state-setter.js';
import { walkRunningCode } from './react-state-walker.js';
import { findingAt } from './source-helpers.js';
import { walkNodes } from './walk.js';
import type { Node, SourceFile } from 'typescript';
import type { CheckerAdapter, Finding } from '../shared/types.js';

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
