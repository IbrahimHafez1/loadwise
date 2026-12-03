import { createHash } from 'node:crypto';
import type { DeclarativeImportRule } from '../declarative-rule-packs.js';

const collectRulePackFingerprint = 'LOADWISE_INTERNAL_COLLECT_RULE_PACK_FINGERPRINT';
const messagePrefix = 'loadwise:rule-pack-fingerprint:';

function rulePackFingerprint(rules: readonly DeclarativeImportRule[] | undefined): string {
  return createHash('sha256')
    .update(JSON.stringify(rules ?? []))
    .digest('hex');
}

function reportRulePackFingerprint(rules: readonly DeclarativeImportRule[] | undefined): void {
  if (!process.send || !process.connected || process.env[collectRulePackFingerprint] !== '1') return;
  process.send(messagePrefix + rulePackFingerprint(rules), undefined, undefined, () => undefined);
}

function readRulePackFingerprint(message: unknown): string | undefined {
  if (typeof message !== 'string' || !message.startsWith(messagePrefix)) return;
  const fingerprint = message.slice(messagePrefix.length);
  if (/^[0-9a-f]{64}$/.test(fingerprint)) return fingerprint;
}

export { collectRulePackFingerprint, readRulePackFingerprint, reportRulePackFingerprint, rulePackFingerprint };
