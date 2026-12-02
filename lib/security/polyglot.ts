import { scanPolyglot } from '../performance/polyglot.js';
import { packagePath } from '../shared/package-root.js';
import type { PolyglotFinding, PolyglotScan } from '../performance/polyglot.js';

const securityConfig = packagePath('polyglot/security/sgconfig.yml');

/** Run ast-grep polyglot security checks on the given files or directories. */
async function checkSecurityPolyglot(
  paths: readonly string[],
  isIgnored?: (fileBase: string, file: string) => boolean,
): Promise<PolyglotScan> {
  const report = await scanPolyglot(securityConfig, paths, isIgnored);
  return {
    ...report,
    findings: report.findings.map((finding) => {
      if (finding.ruleId === 'csharp-binaryformatter-request-deserialization') {
        return {
          ...finding,
          contextualReason:
            'The in-box implementation throws on .NET 9 and newer. A compatibility package may supply a working legacy formatter.',
        };
      }
      return finding;
    }),
  };
}

export { checkSecurityPolyglot };
export type { PolyglotFinding, PolyglotScan };
