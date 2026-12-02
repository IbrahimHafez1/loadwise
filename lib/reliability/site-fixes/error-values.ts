import { errorCausePlan } from '../error-cause-plan.js';
import type { CauseFinding } from '../error-cause-plan.js';
import type { FixResult, SiteFixBuilder, SiteFixInput } from '../../shared/types.js';

function addCause({ finding, text }: SiteFixInput & { finding: CauseFinding }): FixResult | undefined {
  const plan = finding[errorCausePlan];
  // The checker proved the binding and compiler capability against this exact source snapshot.
  if (!plan || plan.source !== text) return;
  return {
    edits: [plan.edit],
    requiresReview: true,
    note: 'Confirm the error is meant to retain the original cause and all deployed runtimes support ErrorOptions.',
  };
}

const builders: Record<string, SiteFixBuilder> = { 'error-rethrown-without-cause': addCause };
export default builders;
