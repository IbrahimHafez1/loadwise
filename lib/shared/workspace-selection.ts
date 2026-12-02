import fs from 'node:fs';
import path from 'node:path';
import { realTarget } from './system/real-target.js';
import type { WorkspaceDirectory } from './workspaces.js';

function isWithin(directory: string, filename: string): boolean {
  const relative = path.relative(directory, filename);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

const workspaceBoundaryError = 'Workspace packages must stay within the configured project.';

function workspaceBoundary(root: string): (filename: string) => boolean {
  const canonicalRoot = realTarget(root);
  const results = new Map<string, boolean>();
  return (filename) => {
    const previous = results.get(filename);
    if (previous !== undefined) return previous;
    let contained = false;
    try {
      contained = isWithin(canonicalRoot, realTarget(filename));
    } catch {
      // An unresolvable workspace entry cannot be classified as inside the root.
    }
    results.set(filename, contained);
    return contained;
  };
}

function isExplicitPath(selector: string): boolean {
  if (path.isAbsolute(selector) || selector === '.' || selector === '..') return true;
  return /[\\/]/.test(selector) && !/^@[^\\/]+\/[^\\/]+$/.test(selector);
}

function scopedWorkspaceDirectories(
  root: string,
  selectors: readonly string[],
  caller: string,
  candidates: readonly string[],
  withinBoundary: (filename: string) => boolean,
  readWorkspace: (directory: string) => WorkspaceDirectory,
): WorkspaceDirectory[] {
  const canonicalRoot = realTarget(root);
  const selected = new Map<string, WorkspaceDirectory>();
  let names: WorkspaceDirectory[] | undefined;
  for (const selector of selectors) {
    const paths = [...new Set([path.resolve(caller, selector), path.resolve(root, selector)])];
    const localPaths = paths.filter((candidate) => isWithin(root, candidate) || isWithin(canonicalRoot, candidate));
    const containedPaths = localPaths.filter(withinBoundary);
    const leavesProject = !localPaths.length || containedPaths.length !== localPaths.length;
    const explicitPath = isExplicitPath(selector);
    if (explicitPath && leavesProject) throw new Error(workspaceBoundaryError);
    const requested = new Set(containedPaths.map((candidate) => realTarget(candidate)));
    const matches = candidates.filter((candidate) => requested.has(realTarget(candidate))).map(readWorkspace);
    if (!explicitPath) {
      names ??= candidates.flatMap((candidate) => {
        try {
          return [readWorkspace(candidate)];
        } catch {
          // Unreadable or malformed manifests cannot identify a workspace by name.
          return [];
        }
      });
      matches.push(...names.filter(({ name }) => name === selector));
    }
    if (!matches.length) {
      if (leavesProject) throw new Error(workspaceBoundaryError);
      throw new Error(`--workspace ${selector} matches no workspace package.`);
    }
    for (const workspace of matches) selected.set(workspace.directory, workspace);
  }
  return candidates.flatMap((candidate) => {
    const workspace = selected.get(candidate);
    return workspace ? [workspace] : [];
  });
}

function realDirectory(directory: string): string {
  try {
    return fs.realpathSync.native(directory);
  } catch {
    return path.resolve(directory);
  }
}

// A selector is a package name or a path to its folder, relative to the working directory or to the
// root.
function selectWorkspaces<Workspace extends WorkspaceDirectory>(
  packages: readonly Workspace[],
  root: string,
  selectors: readonly string[],
  caller = process.cwd(),
): readonly Workspace[] {
  if (!selectors.length) return packages;
  const chosen = new Set<Workspace>();
  for (const selector of selectors) {
    const resolvedCandidates = [path.resolve(caller, selector), path.resolve(root, selector)];
    const candidates = new Set(resolvedCandidates);
    const realCandidates = new Set(resolvedCandidates.map(realDirectory));
    const matched = packages.filter(
      ({ name, directory }) =>
        name === selector || candidates.has(directory) || realCandidates.has(realDirectory(directory)),
    );
    if (!matched.length) {
      throw new Error(`--workspace ${selector} matches no workspace package.`);
    }
    for (const entry of matched) chosen.add(entry);
  }
  return packages.filter((entry) => chosen.has(entry));
}

export { isWithin, scopedWorkspaceDirectories, selectWorkspaces, workspaceBoundary, workspaceBoundaryError };
