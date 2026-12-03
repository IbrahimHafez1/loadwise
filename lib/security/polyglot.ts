import { scanPolyglot } from '../performance/polyglot.js';
import { packagePath } from '../shared/package-root.js';
import type { PolyglotFinding, PolyglotScan } from '../performance/polyglot.js';

const securityConfig = packagePath('polyglot/security/sgconfig.yml');

/** Run ast-grep polyglot security checks on the given files or directories. */
async function checkSecurityPolyglot(
  paths: readonly string[],
  isIgnored?: (fileBase: string, file: string, subtree?: boolean) => boolean,
): Promise<PolyglotScan> {
  return scanPolyglot(securityConfig, paths, isIgnored);
}

export { checkSecurityPolyglot };
export type { PolyglotFinding, PolyglotScan };
