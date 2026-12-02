import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { finishesBeforeCallerContinues } from '../../lib/reliability/callback-completion.js';
import { withProgram } from '../performance/helpers.js';

test('Object.groupBy and Map.groupBy finish the grouping callback, but do not await it', () => {
  const source = `
    const items = [1, 2];
    let total = 0;
    Object.groupBy(items, (item) => total += item);
    Map.groupBy(items, (item) => total += item);
    Object.groupBy(items, async (item) => total += await Promise.resolve(item));
    const deferred = { groupBy(items, callback) { setTimeout(callback, 0); } };
    deferred.groupBy(items, (item) => total += item);
    Map.groupBy(() => total++, (item) => item);
  `;
  withProgram(
    source,
    {},
    (program, sourceFile) => {
      const checker = program.getTypeChecker();
      const finished = sourceFile.statements.flatMap((statement) => {
        if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) return [];
        return statement.expression.arguments
          .filter(ts.isArrowFunction)
          .map((callback) => finishesBeforeCallerContinues(callback, checker));
      });
      assert.deepEqual(finished, [true, true, false, false, false, true]);
    },
    { lib: ['lib.es2024.d.ts'] },
  );
});
