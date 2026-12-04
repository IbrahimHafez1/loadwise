import path from 'node:path';
import type { LoadwiseSettings } from '../../shared/types/settings.js';
import type { AnalysisLimits, SizeLimits } from '../types/policy.js';
import { relativePosix } from '../../shared/system/posix-path.js';

// Defaults for the size rules; the "maintainability" config section can override each one under "limits".
const defaultLimits: SizeLimits = { largeModuleLines: 600, largeClassMembers: 30, longParameterCount: 5 };

export function configuredLimits(settings: LoadwiseSettings, root: string, legacy: SizeLimits) {
  const base = settings.filename ? path.dirname(settings.filename) : root;
  return (file: string): AnalysisLimits => {
    const relative = relativePosix(base, path.resolve(root, file));
    function option(ruleId: string, key: string): number | undefined {
      const value = settings.ruleOptions(ruleId, relative)?.[key];
      return typeof value === 'number' ? value : undefined;
    }
    const allowedMethods = settings.ruleOptions('stray-console', relative)?.allowedMethods;
    return {
      allowedConsoleMethods: Array.isArray(allowedMethods) ? allowedMethods : undefined,
      largeModuleLines: option('large-module', 'maxLines') ?? legacy.largeModuleLines,
      largeClassMembers: option('large-class', 'maxMethods') ?? legacy.largeClassMembers,
      longParameterCount: option('long-parameter-list', 'maxParams') ?? legacy.longParameterCount,
      maxClassLines: option('large-class', 'maxLines'),
      maxDepth: option('deep-control-flow', 'maxDepth'),
      maxComplexity: option('high-branch-complexity', 'maxComplexity'),
      minDuplicateNodes: option('duplicate-implementation', 'minNodes'),
    };
  };
}

export { defaultLimits };
