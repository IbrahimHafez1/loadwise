import type { RulePolicy } from '../../shared/types.js';
import type { RuleOptions } from '../../shared/types/settings.js';
import type { ParallelReadGroups } from './parallel-reads.js';

/** The project policy once validated: `parallelReads` is already indexed by module and export. */
export interface PerformancePolicy extends RulePolicy {
  parallelReads?: ParallelReadGroups;
  ruleOptions?: (ruleId: string, relativeFile?: string) => Readonly<RuleOptions> | undefined;
  projectDirectory?: string;
  performanceRuleEnabled?: (ruleId: string, filename: string) => boolean;
}
