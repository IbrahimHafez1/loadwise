import { ts } from '../../performance/engine/compiler.js';
import { fileMentions, libraryFunction } from './shared.js';
import type { CallExpression, Node } from 'typescript';
import type { SecurityRuleContext } from '../../shared/types.js';

const synchronousVerifyArgumentCount = 4;

function checkDiscardedSignatureVerification(call: CallExpression, context: SecurityRuleContext) {
  if (
    call.arguments.length !== synchronousVerifyArgumentCount ||
    call.arguments.some(ts.isSpreadElement) ||
    !fileMentions(context.sourceFile, ['crypto'])
  )
    return;
  let expression: Node = call;
  while (ts.isOuterExpression(expression.parent)) expression = expression.parent;
  if (!ts.isExpressionStatement(expression.parent) || libraryFunction(call, context, ['crypto']) !== 'verify') return;
  context.report(
    call,
    'discarded-signature-verification-result',
    'The synchronous Node.js crypto.verify() result is ignored. Check the boolean or return it before trusting the signed data.',
  );
}

export { checkDiscardedSignatureVerification };
