// The language server's watcher also reports security's source findings, from the Program it keeps, so a save
// no longer starts a full `loadwise sec` type-check. `loadwise sec` beside it checks only the project files.
import { resolveFormat } from '../../shared/formats/index.js';
import { isEditorWatchSecurity } from '../../shared/system/environment.js';
import * as sourceReport from '../../shared/reporting/source-report.js';
import * as security from '../../security/cli.js';
import { printResult } from './cli-output.js';
import type { ScanResult } from '../../shared/types.js';
import type { SourceAnalyzer } from '../types/source-analyzer.js';
import type { PerformanceScanResult, PolicySource, ScanValues } from './cli-types.js';

type PolicyForSettings = (settings: ScanValues['settings']) => ReturnType<PolicySource['read']>;

interface WatchSecurity {
  securityAnalyzer?: SourceAnalyzer;
  policyForSettings: PolicyForSettings;
}

/** The security pass the editor asked for in a JSON watch, with the policy `loadwise sec` would use. */
function watchSecurity(values: ScanValues, policyForSettings: PolicyForSettings): WatchSecurity {
  if (!isEditorWatchSecurity() || resolveFormat(values) !== 'json') return { policyForSettings };
  return {
    securityAnalyzer: security.analyzer,
    // `loadwise sec` also hands its analyzer the configured rule switches.
    policyForSettings: (settings) => ({ ...policyForSettings(settings), isRuleEnabled: settings.isRuleEnabled }),
  };
}

/**
 * Prints the perf watch report. With a security pass it stays one JSON line, whose `security` holds the report
 * `loadwise sec --json` prints.
 */
async function printWatchReport(
  result: PerformanceScanResult,
  securityResult: ScanResult | undefined,
  values: ScanValues,
): Promise<void> {
  if (!securityResult) {
    await printResult(result, values);
    return;
  }
  const lines: string[] = [];
  await printResult(result, values, (line) => lines.push(line));
  await sourceReport.printResult(securityResult, values, security.pillar, (line) => lines.push(line));
  const report: Record<string, unknown> = JSON.parse(lines[0]);
  console.log(JSON.stringify({ ...report, security: JSON.parse(lines[1]) }));
}

export { printWatchReport, watchSecurity };
