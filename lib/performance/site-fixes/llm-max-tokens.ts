import { unwrapExpression, effectiveProperty } from '../../shared/analysis/ast-semantics.js';
import { addProperty, ancestor, hasCommentBetween, ts } from './helpers.js';
import type { FixResult, SiteFixBuilder, SiteFixInput } from '../../shared/types.js';

function tokenBudget({ finding, node, text }: SiteFixInput): FixResult | undefined {
  const budget = finding.configuredOutputBudget;
  const key = finding.outputCapKey;
  if (typeof budget !== 'number' || !Number.isSafeInteger(budget) || budget < 1) return;
  if (!node || text === undefined || (key !== 'max_completion_tokens' && key !== 'max_output_tokens')) return;
  const call = ancestor(node, ts.isCallExpression);
  const options = unwrapExpression(call?.arguments[0]);
  if (!options || !ts.isObjectLiteralExpression(options)) return;
  if (
    options.properties.some((property) => ts.isSpreadAssignment(property) || ts.isComputedPropertyName(property.name))
  )
    return;
  for (const cap of ['max_tokens', 'max_completion_tokens', 'max_output_tokens']) {
    if (effectiveProperty(options, cap, { guardSpreadGetters: true }) !== undefined) return;
  }
  const trailingTrivia = options.properties.at(-1)?.end ?? options.getStart();
  if (hasCommentBetween(text, trailingTrivia, options.end)) return;
  return {
    edits: [addProperty(options, `${key}: ${budget}`, text)],
    note: 'Uses the project’s explicit token budget. Review the feature’s truncation behavior before applying it.',
    requiresReview: true,
  };
}

export default {
  'llm-call-without-max-tokens': tokenBudget,
} satisfies Record<string, SiteFixBuilder>;
