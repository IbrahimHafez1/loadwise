import { effectiveProperty } from '../../shared/analysis/ast-semantics.js';
import { addProperty, ancestor, editableOptionsLiteral, hasCommentBetween, ts } from './helpers.js';
import type { Finding, FixResult, SiteFixBuilder, SiteFixInput } from '../../shared/types.js';

function previewBudget(finding: Finding) {
  const budget = finding.configuredOutputBudget;
  const key = finding.outputCapKey;
  if (typeof budget !== 'number' || !Number.isSafeInteger(budget) || budget < 1) return;
  if (key === 'max_completion_tokens' || key === 'max_output_tokens') return { budget, key };
}

function tokenBudget({ finding, node, text }: SiteFixInput): FixResult | undefined {
  const preview = previewBudget(finding);
  if (!preview || !node || text === undefined) return;
  const call = ancestor(node, ts.isCallExpression);
  const options = editableOptionsLiteral(call?.arguments[0]);
  if (!options) return;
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
    edits: [addProperty(options, `${preview.key}: ${preview.budget}`, text)],
    note: 'Uses the project’s explicit token budget. Review the feature’s truncation behavior before applying it.',
    requiresReview: true,
  };
}

export default {
  'llm-call-without-max-tokens': Object.assign(tokenBudget, {
    canPreview: (finding: Finding) => previewBudget(finding) !== undefined,
  }),
} satisfies Record<string, SiteFixBuilder>;
