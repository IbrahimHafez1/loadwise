/** The lockfile parts a finding reports: where it is and which package manager owns it. */
export interface Lockfile {
  filename: string;
  /** `npm`, `pnpm` or `yarn`. */
  manager: string;
}

export interface ManifestDeclaration {
  directory: string;
  name: string;
}

/** One package@version a lockfile pins. */
export interface LockfilePackage {
  name: string;
  version: string;
  /** Declared by a project manifest rather than reached through another package. */
  direct: boolean;
  /** Development-only in every occurrence. */
  dev: boolean;
  /** Every occurrence in the lockfile is wrapped by a Yarn `patch:` protocol locator. */
  patched?: boolean;
  line: number;
  /** Each manifest key paired with the directory that declared it. */
  declarations: ManifestDeclaration[];
}
