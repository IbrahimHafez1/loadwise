import type { PackageVersion } from './osv-vulnerability.js';

/** The lockfile parts a finding reports: where it is and which package manager owns it. */
export interface Lockfile {
  filename: string;
  /** npm, pnpm, Yarn, Deno, Bun or Cargo. */
  manager: string;
}

export interface DependencyCoverage {
  lockfile: string;
  manager: string;
  skippedIdentities: number;
}

export interface ManifestDeclaration {
  directory: string;
  name: string;
}

/** One installed occurrence reached through a lockfile's resolved dependency edges. */
export interface DependencyPathTrace {
  project: string;
  location: string;
  identity: string;
  previous?: DependencyPathTrace;
}

/** One package identity a lockfile pins. */
export interface LockfilePackage extends PackageVersion {
  /** Declared by a project manifest rather than reached through another package. */
  direct: boolean;
  /** Development-only in every occurrence. */
  dev: boolean;
  /** The lock adapter could not establish whether this package is production-reachable. */
  productionReachability?: 'unknown';
  /** Every occurrence in the lockfile is wrapped by a Yarn `patch:` protocol locator. */
  patched?: boolean;
  dependencyPathTraces?: DependencyPathTrace[];
  line: number;
  /** Each manifest key paired with the directory that declared it. */
  declarations: ManifestDeclaration[];
}
