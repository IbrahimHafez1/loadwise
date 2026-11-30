import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { isRecord } from '../shared/system/is-record.js';

const repository = 'IbrahimHafez1/loadwise';
const metadataTimeoutMs = 30_000;
const downloadTimeoutMs = 300_000;

export function currentTarget(architecture: string = process.arch): string {
  if (!['win32', 'darwin', 'linux'].includes(process.platform) || !['x64', 'arm64'].includes(architecture))
    throw new Error(`No official Loadwise editor package for ${process.platform}-${architecture}.`);
  if (process.platform === 'linux') {
    const report = process.report.getReport();
    if (!(isRecord(report) && isRecord(report.header) && report.header.glibcVersionRuntime))
      throw new Error('The official Linux editor package requires glibc.');
  }
  return `${process.platform}-${architecture}`;
}

export function vsixFilename(version: string, target = currentTarget()): string {
  return `loadwise-${version}-${target}.vsix`;
}

export async function downloadVsix(
  destination: string,
  version: string,
  target: string,
  request = fetch,
): Promise<void> {
  const tag = 'v' + version;
  const filename = vsixFilename(version, target);
  const release = await request(`https://api.github.com/repos/${repository}/releases/tags/${encodeURIComponent(tag)}`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(metadataTimeoutMs),
  });
  if (!release.ok)
    throw new Error(
      `Cannot read Loadwise release ${tag} (GitHub HTTP ${release.status}). Use --vsix <file> with a local build or release asset.`,
    );
  const metadata: unknown = await release.json();
  const asset =
    isRecord(metadata) && metadata.tag_name === tag && Array.isArray(metadata.assets)
      ? metadata.assets.find((item: unknown) => isRecord(item) && item.name === filename)
      : undefined;
  if (!isRecord(asset))
    throw new Error(`Release ${tag} has no ${filename}. Use --vsix <file> with a matching local build.`);
  if (
    typeof asset.digest !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/i.test(asset.digest) ||
    typeof asset.size !== 'number' ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0
  )
    throw new Error(`GitHub did not provide a valid SHA-256 digest and size for ${filename}.`);
  const download = await request(
    `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(filename)}`,
    { signal: AbortSignal.timeout(downloadTimeoutMs) },
  );
  if (!download.ok || !download.body) throw new Error(`Cannot download ${filename} (GitHub HTTP ${download.status}).`);
  const hash = createHash('sha256');
  const file = await open(destination, 'wx', 0o600);
  let size = 0;
  try {
    for await (const chunk of download.body) {
      size += chunk.length;
      if (size > asset.size) throw new Error(`Downloaded size exceeds the release size for ${filename}.`);
      hash.update(chunk);
      await file.writeFile(chunk);
    }
  } finally {
    await file.close();
  }
  if (size !== asset.size || 'sha256:' + hash.digest('hex') !== asset.digest.toLowerCase())
    throw new Error(`Release integrity check failed for ${filename}.`);
}
