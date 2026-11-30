import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import semver from 'semver';

// Prefer the project's checkers when they speak the report format used by this server.
const compatibleVersions = '^0.6.0';

async function checkerIn(directory, manifest) {
  const cli = manifest?.bin?.loadwise;
  if (
    manifest?.name !== 'loadwise' ||
    typeof cli !== 'string' ||
    !semver.satisfies(manifest.version, compatibleVersions)
  )
    return;
  if (manifest.engines?.node && !semver.satisfies(process.versions.node, manifest.engines.node)) return;
  const script = path.resolve(directory, cli);
  if ((await stat(script)).isFile()) return script;
}

export async function projectCli(folder) {
  for (let root = folder; ; root = path.dirname(root)) {
    const directory = path.join(root, 'node_modules', 'loadwise');
    let contents;
    try {
      contents = await readFile(path.join(directory, 'package.json'), 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT' || path.dirname(root) === root) return;
      continue;
    }
    try {
      return await checkerIn(directory, JSON.parse(contents));
    } catch {
      // An incomplete install should use the bundled checkers until the next configuration request.
      return;
    }
  }
}
