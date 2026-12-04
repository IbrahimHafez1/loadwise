// Shared by the formats that point at source: levels and repo-relative paths.
import fs from 'node:fs';
import path from 'node:path';
import { contractRules } from './contract-rules.js';
import { realTarget } from '../system/real-target.js';
import type { Finding } from '../types.js';
import type { FindingLevel, FormatPillar, RepositoryPath } from '../types/report-formats.js';

function findingLevel(pillar: FormatPillar, finding: Finding): FindingLevel {
  if (finding.level === 'warn') return 'warning';
  if (finding.level === 'error') return 'error';
  if (contractRules[pillar].has(finding.ruleId)) return 'error';
  return finding.contextualReason ? 'note' : 'warning';
}

// Reports need paths relative to the repository root, while findings are relative to the scanned
// project.
function findRepositoryRoot(start: string, fallback: string = start): string {
  for (let directory = path.resolve(start); ; directory = path.dirname(directory)) {
    if (fs.existsSync(path.join(directory, '.git'))) return directory;
    if (path.dirname(directory) === directory) return path.resolve(fallback);
  }
}

// Both sides are resolved: a checker may report from a resolved working directory while the
// repository was found through a symlinked parent (macOS /var -> /private/var), which would turn the
// path into a chain of "../".
function repositoryPathFor(findingRoot: string, repositoryDirectory = findingRoot): RepositoryPath {
  const repository = realTarget(findRepositoryRoot(repositoryDirectory));
  return (file, mode) =>
    path
      .relative(
        repository,
        mode === 'canonical' && file !== undefined ? file : realTarget(path.resolve(findingRoot, file ?? '')),
      )
      .split(path.sep)
      .join('/');
}

// A repository-relative path that names a place inside the repository: not the root itself, not above it
// and not on another drive.
function localPath(relative: string): string | undefined {
  if (relative && relative !== '..' && !relative.startsWith('../') && !/^(?:[A-Za-z]:)?\//.test(relative)) {
    return relative;
  }
}

// File-less findings and files outside the repository have no location a CI consumer can point at.
function repositoryFilePath(repositoryPath: RepositoryPath, file: string | undefined): string | undefined {
  return file ? localPath(repositoryPath(file)) : undefined;
}

function positivePosition(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? Math.trunc(value) : 1;
}

export { findingLevel, findRepositoryRoot, localPath, positivePosition, repositoryFilePath, repositoryPathFor };
