/**
 * Whether a file is outside the scan: ignored by the project's ignore rules, or not one of the
 * changed files.
 */
export type PathPredicate = (absolute: string, subtree?: boolean) => boolean;

/** The files of a project for the file checks. */
export interface ProjectFiles {
  /** Absolute paths. */
  files: string[];
  /** Whether the files come from git. */
  tracked: boolean;
  /**
   * Files directly in the git top-level above the project, where a monorepo keeps shared
   * configuration.
   */
  topLevelFiles: string[];
  /** Canonical tracked parents by checkout path. Missing parents are undefined and unverified ones are null. */
  trackedDirectories?: ReadonlyMap<string, string | null | undefined>;
  /** Eligible tracked files whose parent could not be verified inside the workspace. */
  unverifiedTrackedFiles?: readonly string[];
  /** A worktree grep must not open unknown or out-of-scope tracked paths. */
  unsafeTrackedDirectories?: boolean;
  /** Git pathspecs for ignored folders, so a repository-wide search can skip them. */
  exclusions?: Set<string>;
}
