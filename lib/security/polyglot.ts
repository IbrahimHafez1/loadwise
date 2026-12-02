import { scanPolyglot } from '../performance/polyglot.js';
import { packagePath } from '../shared/package-root.js';
import type { PolyglotFinding, PolyglotScan } from '../performance/polyglot.js';

const securityConfig = packagePath('polyglot/security/sgconfig.yml');
const javaDesModeEvidenceRule = 'java-des-cipher-mode-evidence';

/** Run ast-grep polyglot security checks on the given files or directories. */
async function checkSecurityPolyglot(
  paths: readonly string[],
  isIgnored?: (fileBase: string, file: string) => boolean,
): Promise<PolyglotScan> {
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
        if (finding.ruleId !== 'java-des-cipher') return finding;
        const mode = modes.get(key(finding));
        return mode === 'ENCRYPT_MODE'
          ? {
              ...finding,
              message:
                'A JCA DES cipher is initialized for encryption. Review a migration to authenticated encryption.',
            }
          : {
              ...finding,
              contextualReason:
                mode === 'DECRYPT_MODE'
                  ? 'The next statement initializes this cipher for decryption. It may be required for legacy migration.'
                  : 'The operation mode is not visible at this factory call.',
            };
      }),
  };
}

export { checkSecurityPolyglot, javaDesModeEvidenceRule };
export type { PolyglotFinding, PolyglotScan };
