import {
  addProperty,
  ancestor,
  editableOptionsLiteral,
  hasCommentBetween,
  replaceNode,
  ts,
} from '../../performance/site-fixes/helpers.js';
import { unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import type { Finding, FixResult, SiteFixBuilder, SiteFixInput } from '../../shared/types.js';

const timeoutOption = 'connectionTimeoutMillis';
const maximumTimeout = 2 ** 31 - 1;

function timeoutBudget(finding: Finding): number | undefined {
  const timeout = finding.configuredTimeout;
  if (typeof timeout === 'number' && Number.isSafeInteger(timeout) && timeout >= 1 && timeout <= maximumTimeout)
    return timeout;
}

function poolTimeoutFix({ finding, node, text }: SiteFixInput): FixResult | undefined {
  const timeout = timeoutBudget(finding);
  if (timeout === undefined || !node || text === undefined) return;
  const construction = ancestor(node, ts.isNewExpression);
  if (construction?.arguments?.length !== 1) return;
  const literal = editableOptionsLiteral(construction.arguments[0]);
  if (!literal) return;
  if (
    literal.properties.some((property) => ts.isSpreadAssignment(property) || ts.isComputedPropertyName(property.name))
  )
    return;
  const matching = literal.properties.filter((property) => {
    const name = property.name;
    return name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) && name.text === timeoutOption;
  });
  const [existing] = matching;
  let edit;
  if (existing) {
    if (matching.length !== 1 || !ts.isPropertyAssignment(existing)) return;
    const value = unwrapExpression(existing.initializer);
    if (!ts.isNumericLiteral(value) || Number(value.text) !== 0) return;
    edit = replaceNode(value, String(timeout));
  } else {
    const trailingTrivia = literal.properties.at(-1)?.end ?? literal.getStart();
    if (hasCommentBetween(text, trailingTrivia, literal.end)) return;
    edit = addProperty(literal, `${timeoutOption}: ${timeout}`, text);
  }
  return {
    edits: [edit],
    note: 'Uses the project-configured connection acquisition budget. Review the caller’s timeout and error handling.',
    requiresReview: true,
  };
}

export default {
  'pool-without-connection-timeout': Object.assign(poolTimeoutFix, {
    canPreview: (finding: Finding) => timeoutBudget(finding) !== undefined,
  }),
} satisfies Record<string, SiteFixBuilder>;
