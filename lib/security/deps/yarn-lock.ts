import type { LockfilePackage } from '../types/lockfile.js';

type Manifest = Partial<
  Record<'dependencies' | 'devDependencies' | 'optionalDependencies' | 'peerDependencies', Record<string, unknown>>
>;
type YarnManifest = Manifest & { workspaces?: unknown };
interface YarnEntry {
  selectors: string[];
  dependencies: string[];
  version: string;
  line: number;
  unknownEdges: boolean;
}

function descriptor(name: string, range: string): string {
  return name + '@' + range.replace(/^npm:/, '');
}

function packageSelector(value: string): { name: string; range: string } | undefined {
  const boundary = value.indexOf('@', 1);
  if (boundary < 1) return undefined;
  return { name: value.slice(0, boundary), range: value.slice(boundary + 1) };
}

function yarnEntries(text: string): YarnEntry[] {
  const entries: YarnEntry[] = [];
  let entry: YarnEntry | undefined;
  let readingEdges = false;
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (/^\S.*:$/.test(line) && !line.startsWith('#')) {
      const selectors = line
        .slice(0, -1)
        .split(',')
        .map((part) => part.trim().replaceAll(/^"|"$/g, ''));
      entry = { selectors, dependencies: [], version: '', line: index + 1, unknownEdges: false };
      entries.push(entry);
      readingEdges = false;
    } else if (entry && /^  \S/.test(line)) {
      const version = /^  version:? "?([^"\s]+)"?$/.exec(line);
      if (version) entry.version = version[1];
      readingEdges = /^  (?:dependencies|optionalDependencies|peerDependencies):$/.test(line);
    } else if (entry && readingEdges && line.trim() && !line.trimStart().startsWith('#')) {
      const edge = /^    "?([^"\s:]+)"?:?\s+"?([^"\s]+)"?$/.exec(line);
      if (edge) entry.dependencies.push(descriptor(edge[1], edge[2]));
      else entry.unknownEdges = true;
    }
  }
  return entries;
}

function reachable(selectors: string[], entries: ReadonlyMap<string, YarnEntry>) {
  const reached = new Set<YarnEntry>();
  const pending = [...selectors];
  let complete = true;
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    const entry = entries.get(key);
    if (!entry) {
      complete = false;
      continue;
    }
    if (reached.has(entry)) continue;
    reached.add(entry);
    if (entry.unknownEdges) complete = false;
    pending.push(...entry.dependencies);
  }
  return { reached, complete };
}

function manifestSelectors(fields: Manifest | undefined, keys: readonly (keyof Manifest)[]): string[] {
  return keys.flatMap((key) =>
    Object.entries(fields?.[key] ?? {}).flatMap(([name, range]) =>
      typeof range === 'string' ? [descriptor(name, range)] : [],
    ),
  );
}

export function yarnPackages(text: string, root: string, manifest: YarnManifest | undefined): LockfilePackage[] {
  const entries = yarnEntries(text);
  const bySelector = new Map<string, YarnEntry>();
  const workspaceRoots: string[] = [];
  for (const entry of entries) {
    for (const selector of entry.selectors) {
      const parsed = packageSelector(selector);
      if (!parsed) continue;
      bySelector.set(descriptor(parsed.name, parsed.range), entry);
      // A non-root workspace may introduce production edges absent from the root manifest.
      if (parsed.range.startsWith('workspace:') && parsed.range !== 'workspace:.')
        workspaceRoots.push(descriptor(parsed.name, parsed.range));
    }
  }
  const productionRoots = manifestSelectors(manifest, ['dependencies', 'optionalDependencies', 'peerDependencies']);
  const devRoots = manifestSelectors(manifest, ['devDependencies']);
  const declaredSelectors = new Set([...productionRoots, ...devRoots]);
  const production = reachable([...productionRoots, ...workspaceRoots], bySelector);
  const development = reachable(devRoots, bySelector);
  // Classic lockfiles omit workspace declarations, so a root dev pin may also serve a workspace.
  const complete = production.complete && !(manifest?.workspaces && !/^__metadata:/m.test(text));
  return entries.flatMap((entry) => {
    const parsed = packageSelector(entry.selectors[0]);
    if (!parsed || !entry.version || /^(?:link|file|workspace|portal|patch|git|github|https?):/.test(parsed.range))
      return [];
    const aliasTarget = parsed.range.startsWith('npm:') ? packageSelector(parsed.range.slice(4)) : undefined;
    const names = entry.selectors.flatMap((selector) => {
      const declared = packageSelector(selector);
      return declared && declaredSelectors.has(descriptor(declared.name, declared.range)) ? [declared.name] : [];
    });
    return [
      {
        name: aliasTarget?.name ?? parsed.name,
        version: entry.version,
        direct: names.length > 0,
        dev: complete && development.reached.has(entry) && !production.reached.has(entry),
        line: entry.line,
        declarations: [...new Set(names)].map((name) => ({ directory: root, name })),
      },
    ];
  });
}
