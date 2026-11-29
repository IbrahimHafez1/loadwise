import type { BigIntStats, Stats } from 'node:fs';

// Two NTFS-sized file ids that are one value as numbers and two values as bigints.
const collidingFileIds = [2n ** 53n, 2n ** 53n + 1n] as const;

// Reports `fileId` the way Node would: rounded unless the caller asked for bigint stats.
function withFileId<Result extends Stats | BigIntStats>(stats: Result, fileId: bigint): Result {
  return Object.assign(stats, { ino: typeof stats.ino === 'bigint' ? fileId : Number(fileId) });
}

export { collidingFileIds, withFileId };
