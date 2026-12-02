// Looks up pinned versions through the OSV API. Only package identities and versions leave the machine.
// Answers are cached for a day so a repeated run makes no
// requests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomic } from '../../shared/system/atomic-write.js';
import { isRecord } from '../../shared/system/is-record.js';
import type {
  OsvRecord,
  OsvVulnerability,
  PackageVersion,
  VulnerabilityLookupOptions,
} from '../types/osv-vulnerability.js';

const osvOrigin = 'https://api.osv.dev';
const maxBatchSize = 1000;
const detailConcurrency = 8;
const requestTimeoutMs = 30_000;
const cacheLifetimeMs = 24 * 60 * 60 * 1000;
const cacheFileName = 'osv-ecosystem-v2.json';
const legacyCacheFileName = 'osv-npm-v1.json';

function configuredOrigin() {
  const configured = process.env.LOADWISE_OSV_URL;
  if (!configured) return osvOrigin;
  let parsed: URL;
  try {
    parsed = new URL(configured);
  } catch {
    throw new Error('LOADWISE_OSV_URL needs a local HTTP or HTTPS URL.');
  }
  const { protocol, hostname, origin } = parsed;
  if (!['http:', 'https:'].includes(protocol) || !['127.0.0.1', '[::1]', 'localhost'].includes(hostname)) {
    throw new Error('LOADWISE_OSV_URL needs a local HTTP or HTTPS URL.');
  }
  return origin;
}

function defaultCacheDirectory() {
  const home = os.homedir();
  const base =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
      : process.platform === 'darwin'
        ? path.join(home, 'Library', 'Caches')
        : process.env.XDG_CACHE_HOME || path.join(home, '.cache');
  return path.join(base, 'loadwise');
}

interface QueryEntry {
  at: number;
  ids: string[];
}

interface VulnerabilityEntry {
  at: number;
  vulnerability: OsvVulnerability;
}

// Answers by `name@version`, and vulnerability records by id, each stamped with when it was
// fetched.
interface OsvCache {
  queries: Record<string, QueryEntry>;
  vulnerabilities: Record<string, VulnerabilityEntry>;
}

// One package@version of a batch query; later pages of a long answer name their token.
interface OsvQuery {
  package: { name: string; ecosystem: string };
  version: string;
  page_token?: string;
}

interface OsvBatchResult {
  vulns?: { id: string }[];
  next_page_token?: string;
}

function readCache(cacheDirectory: string | undefined, now: number, filename = cacheFileName): OsvCache {
  const empty: OsvCache = { queries: Object.create(null), vulnerabilities: Object.create(null) };
  if (!cacheDirectory) return empty;
  let cache: Partial<OsvCache> | null;
  try {
    cache = JSON.parse(fs.readFileSync(path.join(cacheDirectory, filename), 'utf8'));
  } catch {
    // A missing, corrupt or unreadable cache only costs speed: every package is looked up again.
    return empty;
  }
  if (!cache || typeof cache !== 'object') return empty;
  const isFresh = (entry: { at: number } | undefined) =>
    entry && typeof entry.at === 'number' && now - entry.at < cacheLifetimeMs;
  const freshEntries = <Entry extends { at: number }>(
    bucket: Record<string, Entry> | undefined,
    isValid: (entry: Entry) => boolean,
  ): Record<string, Entry> => {
    const result: Record<string, Entry> = Object.create(null);
    if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return result;
    for (const [key, entry] of Object.entries(bucket)) {
      if (isFresh(entry) && isValid(entry)) result[key] = entry;
    }
    return result;
  };
  return {
    queries: freshEntries(cache.queries, (entry) => Array.isArray(entry.ids)),
    vulnerabilities: freshEntries(
      cache.vulnerabilities,
      (entry) => typeof entry.vulnerability === 'object' && entry.vulnerability !== null,
    ),
  };
}

// A cache that cannot be written only costs speed, so failures here must not fail the check.
function writeCache(cacheDirectory: string, cache: OsvCache) {
  try {
    fs.mkdirSync(cacheDirectory, { recursive: true, mode: 0o700 });
    writeFileAtomic(path.join(cacheDirectory, cacheFileName), JSON.stringify(cache), 0o600);
  } catch {
    // Ignored on purpose; see above.
  }
}

// The code of the system error behind a failed request, or the error's own message.
function describeNetworkError(error: unknown) {
  if (!(error instanceof Error)) return String(error);
  const { cause } = error;
  const code = typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
  return String(code ?? error.message);
}

interface OsvBatchBody {
  results?: OsvBatchResult[];
}

function isBatchBody(value: unknown): value is OsvBatchBody {
  return isRecord(value) && (value.results === undefined || Array.isArray(value.results));
}

function isVulnerabilityRecord(value: unknown): value is OsvRecord {
  return isRecord(value) && typeof value.id === 'string';
}

// A body is accepted only when the caller's guard confirms the part of its shape the report reads.
async function requestJson<Body>(
  fetchImpl: typeof fetch,
  url: string,
  isBody: (value: unknown) => value is Body,
  init?: RequestInit,
): Promise<Body> {
  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(requestTimeoutMs) });
  } catch (error) {
    throw new Error(
      `Could not reach the OSV vulnerability database (${describeNetworkError(error)}). Check the network connection and retry.`,
    );
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`The OSV vulnerability database answered HTTP ${response.status} for ${url}.`);
  }
  // A proxy or captive portal can answer 200 with HTML or an empty body; that must read as a
  // database problem.
  const body: unknown = await response.json().catch(() => null);
  if (!isBody(body)) {
    throw new Error(`The OSV vulnerability database returned an unexpected answer for ${url}. Retry later.`);
  }
  return body;
}

// Keeps what the report needs, so the cache stays small.
function summarizeVulnerability(vulnerability: OsvRecord): OsvVulnerability {
  return {
    id: vulnerability.id,
    aliases: vulnerability.aliases ?? [],
    summary: vulnerability.summary ?? '',
    withdrawn: Boolean(vulnerability.withdrawn),
    severity: vulnerability.severity ?? [],
    databaseSeverity: vulnerability.database_specific?.severity,
    affected: (vulnerability.affected ?? []).flatMap(({ package: affectedPackage, ranges, versions }) =>
      affectedPackage?.ecosystem === 'npm' || affectedPackage?.ecosystem === 'crates.io'
        ? [
            {
              name: affectedPackage.name,
              ...(affectedPackage.ecosystem === 'crates.io' && { ecosystem: 'crates.io' as const }),
              ranges: ranges === undefined ? [] : ranges,
              versions: versions === undefined ? [] : versions,
            },
          ]
        : [],
    ),
  };
}

async function requestBatch(fetchImpl: typeof fetch, origin: string, queries: OsvQuery[]): Promise<OsvBatchResult[]> {
  const body = await requestJson(fetchImpl, `${origin}/v1/querybatch`, isBatchBody, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ queries }),
  });
  if (!Array.isArray(body.results) || body.results.length !== queries.length) {
    throw new Error('The OSV vulnerability database returned an unexpected answer to the batch query.');
  }
  return body.results;
}

// OSV pages a query's results with next_page_token; only the queries that have more pages are sent
// again. The cap stops a server that keeps answering with a token from looping forever.
const maxBatchPages = 100;

async function queryBatch(
  fetchImpl: typeof fetch,
  origin: string,
  packages: readonly PackageVersion[],
): Promise<string[][]> {
  const idLists: string[][] = packages.map(() => []);
  let pending: { index: number; query: OsvQuery }[] = packages.map(({ name, version, ecosystem = 'npm' }, index) => ({
    index,
    query: { package: { name, ecosystem }, version },
  }));
  for (let page = 0; pending.length; page++) {
    if (page === maxBatchPages) {
      throw new Error('The OSV vulnerability database kept paging the batch query. Retry later.');
    }
    const results = await requestBatch(
      fetchImpl,
      origin,
      pending.map(({ query }) => query),
    );
    const nextPending: typeof pending = [];
    results.forEach((result, position) => {
      const { index, query } = pending[position];
      idLists[index].push(...(result.vulns ?? []).map(({ id }) => id));
      if (result.next_page_token) nextPending.push({ index, query: { ...query, page_token: result.next_page_token } });
    });
    pending = nextPending;
  }
  return idLists;
}

async function fetchVulnerabilities(fetchImpl: typeof fetch, origin: string, ids: readonly string[]) {
  const fetched: [string, OsvVulnerability][] = [];
  const pending = [...ids];
  const workers = Array.from({ length: Math.min(detailConcurrency, pending.length) }, async () => {
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      const detail = await requestJson(
        fetchImpl,
        `${origin}/v1/vulns/${encodeURIComponent(id)}`,
        isVulnerabilityRecord,
      );
      fetched.push([id, summarizeVulnerability(detail)]);
    }
  });
  await Promise.all(workers);
  return fetched;
}

function packageKey({ name, version, ecosystem = 'npm' }: PackageVersion): string {
  // Preserve the npm cache format for existing users.
  return ecosystem === 'npm' ? `${name}@${version}` : `${ecosystem}:${name}@${version}`;
}

function isNpmPackage({ ecosystem = 'npm' }: PackageVersion): boolean {
  return ecosystem === 'npm';
}

function findMissingAdvisoryDetails(packages: readonly PackageVersion[], cache: OsvCache, legacyCache: () => OsvCache) {
  const missingIds = new Set<string>();
  const legacyDetails = new Map<string, VulnerabilityEntry>();
  for (const entry of packages) {
    for (const id of cache.queries[packageKey(entry)].ids) {
      if (cache.vulnerabilities[id]) continue;
      const legacy = isNpmPackage(entry) && legacyCache().vulnerabilities[id];
      if (legacy) legacyDetails.set(id, legacy);
      else missingIds.add(id);
    }
  }
  return { missingIds, legacyDetails };
}

// Resolves to a map of package identities to their advisories.
async function findVulnerabilities(
  packages: readonly PackageVersion[],
  { fetchImpl = fetch, cacheDirectory, now = Date.now() }: VulnerabilityLookupOptions = {},
) {
  const origin = configuredOrigin();
  const cachePath = cacheDirectory ?? (origin === osvOrigin ? defaultCacheDirectory() : undefined);
  const cache = readCache(cachePath, now);
  let legacy: OsvCache | undefined;
  const legacyCache = () => (legacy ??= readCache(cachePath, now, legacyCacheFileName));
  const uncached: PackageVersion[] = [];
  const seenUncached = new Set<string>();
  for (const entry of packages) {
    const key = packageKey(entry);
    if (cache.queries[key] || seenUncached.has(key)) continue;
    const reused = isNpmPackage(entry) && legacyCache().queries[key];
    if (reused) {
      cache.queries[key] = reused;
      continue;
    }
    seenUncached.add(key);
    uncached.push(entry);
  }
  for (let start = 0; start < uncached.length; start += maxBatchSize) {
    const batch = uncached.slice(start, start + maxBatchSize);
    const idLists = await queryBatch(fetchImpl, origin, batch);
    batch.forEach((entry, index) => {
      cache.queries[packageKey(entry)] = { at: now, ids: idLists[index] };
    });
  }
  // Legacy summaries contain only npm records. Never write them into the ecosystem-aware detail cache.
  const { missingIds, legacyDetails } = findMissingAdvisoryDetails(packages, cache, legacyCache);
  for (const [requestedId, vulnerability] of await fetchVulnerabilities(fetchImpl, origin, [...missingIds])) {
    const entry = { at: now, vulnerability };
    cache.vulnerabilities[requestedId] = entry;
    cache.vulnerabilities[vulnerability.id] = entry;
  }
  if (cachePath && (uncached.length || missingIds.size)) writeCache(cachePath, cache);
  const found = new Map<string, OsvVulnerability[]>();
  for (const entry of packages) {
    const key = packageKey(entry);
    const vulnerabilities = cache.queries[key].ids
      .map((id) => (cache.vulnerabilities[id] ?? legacyDetails.get(id))?.vulnerability)
      .filter((vulnerability): vulnerability is OsvVulnerability => Boolean(vulnerability && !vulnerability.withdrawn));
    if (vulnerabilities.length) found.set(key, vulnerabilities);
  }
  return found;
}

export { findVulnerabilities, defaultCacheDirectory, packageKey };
