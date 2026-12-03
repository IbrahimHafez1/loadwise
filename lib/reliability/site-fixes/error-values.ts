import path from 'node:path';
import { errorCausePlan } from '../error-cause-plan.js';
import type { CauseFinding } from '../error-cause-plan.js';
import { throwStringPlan } from '../throw-string-plan.js';
import type { ThrowStringFinding } from '../throw-string-plan.js';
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

function wrapThrownString({ finding, text }: SiteFixInput & { finding: ThrowStringFinding }): FixResult | undefined {
  const plan = finding[throwStringPlan];
  if (!plan || !finding.file || plan.source.text !== text) return;
  const { file } = finding;
  return {
    edits: [plan.edit],
    sourceSnapshot: {
      hash: plan.snapshot.hash,
      ...(plan.snapshot.membership && {
        membership: {
          ...plan.snapshot.membership,
          root: path.relative(process.cwd(), plan.snapshot.membership.root) || '.',
        },
      }),
      files: plan.snapshot.files.map((name) =>
        path.relative(process.cwd(), name === plan.source.fileName ? file : name),
      ),
    },
    requiresReview: true,
    note: 'The caught value becomes an Error object. Review callers that compare the thrown value or check its type.',
  };
}

const builders: Record<string, SiteFixBuilder> = {
  'error-rethrown-without-cause': addCause,
  'throw-non-error': wrapThrownString,
};
export default builders;
