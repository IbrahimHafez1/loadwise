import { ts } from '../engine/compiler.js';
import { declaredInPackage } from '../schema/ts-helpers.js';
import { effectiveProperty, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, Expression } from 'typescript';
import type { PerformanceRuleContext } from '../../shared/types.js';

const packages = ['@supabase/supabase-js'];
const supabaseReadSteps = new Set([
  'select',
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'like',
  'ilike',
  'is',
  'in',
  'contains',
  'filter',
  'match',
  'or',
  'order',
  'range',
  'limit',
  'single',
  'maybeSingle',
]);

function selectsHeadOnly(options: Expression | undefined): boolean {
  const value = unwrapExpression(options);
  if (!value || !ts.isObjectLiteralExpression(value)) return false;
  const head = effectiveProperty(value, 'head', { guardSpreadGetters: true });
  return (
    head !== undefined &&
    head !== 'unknown' &&
    ts.isPropertyAssignment(head) &&
    unwrapExpression(head.initializer)?.kind === ts.SyntaxKind.TrueKeyword
  );
}

function supabaseRead(call: CallExpression, context: PerformanceRuleContext) {
  let current = call;
  const steps = new Set<string>();
  let previous: string | undefined;
  let headOnly = false;
  while (ts.isPropertyAccessExpression(current.expression)) {
    const access = current.expression;
    const method = access.name.text;
    if (method === 'from') {
      if (
        previous === 'select' &&
        declaredInPackage(access, context.checker, packages) &&
        context.isPackageType(access.expression, packages, ['SupabaseClient'])
      )
        return { steps, headOnly };
      return;
    }
    const receiver = ts.skipOuterExpressions(access.expression);
    if (!supabaseReadSteps.has(method) || !ts.isCallExpression(receiver)) return;
    steps.add(method);
    if (method === 'select') headOnly = selectsHeadOnly(current.arguments[1]);
    previous = method;
    current = receiver;
  }
}

export { supabaseReadSteps, supabaseRead };
