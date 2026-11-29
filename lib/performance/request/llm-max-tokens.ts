import { ts } from '../engine/compiler.js';
import {
  effectiveProperty,
  isUnshadowedGlobal,
  staticMemberName,
  unwrapExpression,
} from '../../shared/analysis/ast-semantics.js';
import type {
  CallExpression,
  ElementAccessExpression,
  Expression,
  ObjectLiteralElementLike,
  ObjectLiteralExpression,
  PropertyAccessExpression,
} from 'typescript';
import type { CheckerAdapter, PerformanceRuleContext } from '../../shared/types.js';

const RULE_ID = 'llm-call-without-max-tokens';
// The OpenAI resources whose create() has an optional output cap. Anthropic's messages.create is
// absent on purpose: its types require max_tokens, so the call cannot omit it.
const RESOURCE_TYPES = ['Completions', 'Responses'];
const OUTPUT_CAP_KEYS = ['max_tokens', 'max_completion_tokens', 'max_output_tokens'];

// `a.b`, `a['b']` or `(a).b` when the member read is one of `names`.
function memberAccess(
  expression: Expression,
  names: readonly string[],
): PropertyAccessExpression | ElementAccessExpression | undefined {
  const access = unwrapExpression(expression);
  if (!ts.isPropertyAccessExpression(access) && !ts.isElementAccessExpression(access)) return;
  const name = staticMemberName(access);
  return name !== undefined && names.includes(name) ? access : undefined;
}

function isOpenAiCreate(call: CallExpression, context: PerformanceRuleContext): boolean {
  const callee = memberAccess(call.expression, ['create']);
  const resource = callee && memberAccess(callee.expression, ['completions', 'responses']);
  if (!resource) return false;
  // The legacy `client.completions` resource takes only `max_tokens`, so the chat remedy would not apply.
  if (staticMemberName(resource) === 'completions' && !memberAccess(resource.expression, ['chat'])) return false;
  return context.isPackageType(resource, ['openai'], RESOURCE_TYPES);
}

// `undefined` and `void 0` are dropped on serialization and `null` is the API's "no limit", so none
// caps the output. Unlike staticFalsy, `0`, `false` and `''` count as set: they are sent and rejected.
function isUnsetValue(property: ObjectLiteralElementLike, checker: CheckerAdapter): boolean {
  if (!ts.isPropertyAssignment(property)) return false;
  const value = unwrapExpression(property.initializer);
  return (
    value.kind === ts.SyntaxKind.NullKeyword ||
    ts.isVoidExpression(value) ||
    isUnshadowedGlobal(value, 'undefined', checker)
  );
}

// True when every output cap is known to be absent or unset where the last write decides. A spread
// of a non-literal or a dynamic computed key may carry the cap from elsewhere, so those calls stay quiet.
function lacksOutputCap(options: ObjectLiteralExpression, checker: CheckerAdapter): boolean {
  return OUTPUT_CAP_KEYS.every((key) => {
    const property = effectiveProperty(options, key, { guardSpreadGetters: true });
    return property === undefined || (property !== 'unknown' && isUnsetValue(property, checker));
  });
}

function check(call: CallExpression, context: PerformanceRuleContext): void {
  const [firstArgument] = call.arguments;
  const options = unwrapExpression(firstArgument);
  if (!options || !ts.isObjectLiteralExpression(options) || !lacksOutputCap(options, context.checker)) return;
  if (!isOpenAiCreate(call, context)) return;
  context.report(
    call,
    RULE_ID,
    'This OpenAI call sets no output token limit, so a long or runaway completion is billed in full and holds the request open. Set `max_completion_tokens` (chat completions) or `max_output_tokens` (responses) to a limit the feature can justify.',
  );
}

export { check };
