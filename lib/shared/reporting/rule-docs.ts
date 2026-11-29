import { pillarOfRule } from '../rule-registry.js';
import type { PillarName } from '../types/pillar-name.js';

const repositoryUrl = 'https://github.com/IbrahimHafez1/loadwise';
const rulePagesUrl = `${repositoryUrl}/blob/main/docs/rules`;
const categorizedCheckers: ReadonlySet<PillarName> = new Set([
  'accessibility',
  'maintainability',
  'performance',
  'reliability',
  'security',
]);

// syntax-error skips the unparsable file instead of becoming a finding, so it has no page.
const undocumentedRules: ReadonlySet<string> = new Set(['syntax-error']);

/** The documentation page of a registered rule, or undefined for an id with no page. */
function ruleDocUrl(ruleId: string): string | undefined {
  const checker = pillarOfRule(ruleId);
  if (!checker || undocumentedRules.has(ruleId)) return undefined;
  const directory = categorizedCheckers.has(checker) ? `${checker}/` : '';
  return `${rulePagesUrl}/${directory}${ruleId}.md`;
}

export { repositoryUrl, ruleDocUrl, undocumentedRules };
