import { pillarOfRule } from '../rule-registry.js';
import type { PillarName } from '../types/pillar-name.js';

const repositoryUrl = 'https://github.com/IbrahimHafez1/loadwise';

// syntax-error skips the unparsable file instead of becoming a finding, so it has no page.
const undocumentedRules: ReadonlySet<string> = new Set(['syntax-error']);

function ruleDocPath(checker: PillarName, ruleId: string): string {
  return `rules/${checker}/${ruleId}`;
}

/** The documentation page of a registered rule, or undefined for an id with no page. */
function ruleDocUrl(ruleId: string): string | undefined {
  const pillar = pillarOfRule(ruleId);
  if (!pillar || undocumentedRules.has(ruleId)) return undefined;
  return `${repositoryUrl}/blob/main/docs/${ruleDocPath(pillar, ruleId)}.md`;
}

export { repositoryUrl, ruleDocPath, ruleDocUrl, undocumentedRules };
