import type { RulePolicy } from '../../shared/types.js';
import type { ParallelReadGroups } from './parallel-reads.js';

/** The project policy once validated: `parallelReads` is already indexed by module and export. */
export interface PerformancePolicy extends RulePolicy {
  parallelReads?: ParallelReadGroups;
  ruleOptions?: (ruleId: string, relativeFile?: string) => Record<string, number | string | boolean> | undefined;
  projectDirectory?: string;
  performanceRuleEnabled?: (ruleId: string, filename: string) => boolean;
}
