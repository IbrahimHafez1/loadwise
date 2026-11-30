import type { Finding } from '../types.js';

const automaticFixSignal = 'loadwise:automatic-fixes-available';
const collectFixSignals = 'LOADWISE_INTERNAL_COLLECT_FIX_SIGNALS';

function reportAutomaticFixes(findings: readonly Finding[]): void {
  if (!process.send || !process.connected || process.env[collectFixSignals] !== '1') return;
  if (findings.some(({ fix }) => fix?.changes.length && !fix.requiresReview)) {
    process.send(automaticFixSignal, undefined, undefined, () => undefined);
  }
}

export { automaticFixSignal, collectFixSignals, reportAutomaticFixes };
