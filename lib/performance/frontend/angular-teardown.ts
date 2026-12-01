import { ts } from '../engine/compiler.js';
import { propertyName } from '../schema/ts-helpers.js';
import { importedName } from './frontend-helpers.js';
import { mayExit } from './effect-cleanup.js';
import type { CallExpression, ClassDeclaration, Expression, Statement } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

export interface AngularTeardown {
  subscriptions: Set<string>;
  notifiers: Set<string>;
  ownedNotifiers: Set<string>;
}

export function thisField(expression: Expression | undefined): string | undefined {
  return expression &&
    ts.isPropertyAccessExpression(expression) &&
    expression.expression.kind === ts.SyntaxKind.ThisKeyword
    ? expression.name.text
    : undefined;
}

export function subscriptionField(call: CallExpression): string | undefined {
  const parent = call.parent;
  if (ts.isPropertyDeclaration(parent) && parent.initializer === call) return propertyName(parent);
  if (ts.isBinaryExpression(parent) && parent.right === call && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)
    return thisField(parent.left);
}

function recordTeardown(statement: Statement, teardown: AngularTeardown): void {
  const expression =
    ts.isExpressionStatement(statement) || ts.isReturnStatement(statement) ? statement.expression : undefined;
  if (expression && ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression)) {
    const callee = expression.expression;
    const field = thisField(callee.expression);
    if (field && callee.name.text === 'unsubscribe') teardown.subscriptions.add(field);
    if (field && callee.name.text === 'next') teardown.notifiers.add(field);
  }
}

export function angularTeardown(classNode: ClassDeclaration, checker: CheckerAdapter): AngularTeardown {
  const teardown: AngularTeardown = { subscriptions: new Set(), notifiers: new Set(), ownedNotifiers: new Set() };
  for (const member of classNode.members) {
    if (
      ts.isPropertyDeclaration(member) &&
      member.initializer &&
      ts.isNewExpression(member.initializer) &&
      importedName(member.initializer.expression, checker, ['rxjs'])?.endsWith('Subject')
    ) {
      const field = propertyName(member);
      if (field) teardown.ownedNotifiers.add(field);
    }
    if (!ts.isMethodDeclaration(member) || propertyName(member) !== 'ngOnDestroy') continue;
    for (const statement of member.body?.statements ?? []) {
      recordTeardown(statement, teardown);
      if (mayExit(statement)) break;
    }
  }
  return teardown;
}
