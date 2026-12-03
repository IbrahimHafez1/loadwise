import { scanPolyglot } from '../performance/polyglot.js';
import { packagePath } from '../shared/package-root.js';
import type { PolyglotFinding, PolyglotScan } from '../performance/polyglot.js';

const securityConfig = packagePath('polyglot/security/sgconfig.yml');
const javaDesRule = 'java-des-cipher';
const javaDesModeEvidenceRule = 'java-des-cipher-mode-evidence';

/** Run ast-grep polyglot security checks on the given files or directories. */
async function checkSecurityPolyglot(
  paths: readonly string[],
  isIgnored?: (fileBase: string, file: string, subtree?: boolean) => boolean,
  isRuleOffEverywhere?: (ruleId: string) => boolean,
): Promise<PolyglotScan> {
  if (isRuleOffEverywhere?.(javaDesRule))
    return scanPolyglot(securityConfig, paths, isIgnored, [javaDesRule, javaDesModeEvidenceRule]);
  const report = await scanPolyglot(securityConfig, paths, isIgnored);
  const key = ({ file, line, column }: PolyglotFinding) => JSON.stringify([file, line, column]);
  const modes = new Map(
    report.findings
      .filter(({ ruleId }) => ruleId === javaDesModeEvidenceRule)
      .map((finding) => [key(finding), finding.message]),
  );
  return {
    ...report,
    findings: report.findings
      .filter(({ ruleId }) => ruleId !== javaDesModeEvidenceRule)
      .map((finding) => {
        if (finding.ruleId !== javaDesRule) return finding;
        const mode = modes.get(key(finding));
        if (mode === 'ENCRYPT_MODE')
          return {
            ...finding,
            message: 'A JCA DES cipher is initialized for encryption. Review a migration to authenticated encryption.',
          };
        if (mode === 'DECRYPT_MODE')
          return {
            ...finding,
            contextualReason:
              'The next statement initializes this cipher for decryption. It may be required for legacy migration.',
          };
        return {
          ...finding,
          message: 'JCA explicitly selects DES. The operation mode is not visible here. Verify how the cipher is used.',
        };
      }),
  };
}

export { checkSecurityPolyglot, javaDesModeEvidenceRule };
export type { PolyglotFinding, PolyglotScan };
