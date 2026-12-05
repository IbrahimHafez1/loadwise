// Session cache on ioredis. Positives send one round trip per key; negatives batch or walk a cursor.
import Redis from 'ioredis';

const redis = new Redis();

export async function loadSessions(sessionIds: string[]) {
  const sessions = [];
  for (const sessionId of sessionIds) {
    sessions.push(await redis.get(`session:${sessionId}`)); // expect: redis-command-in-loop
  }
  return sessions;
}

export async function expireSessions(sessionIds: string[]) {
  for (const sessionId of sessionIds) {
    await redis.del(`session:${sessionId}`); // expect: redis-command-in-loop
  }
}

export async function loadSessionsBatched(sessionIds: string[]) {
  return redis.mget(...sessionIds.map((sessionId) => `session:${sessionId}`)); // clean: redis-command-in-loop
}

export async function touchSessions(sessionIds: string[]) {
  const pipeline = redis.pipeline();
  for (const sessionId of sessionIds) {
    pipeline.expire(`session:${sessionId}`, 3600); // clean: redis-command-in-loop
  }
  await pipeline.exec();
}

export async function countSessionKeys() {
  let cursor = '0';
  let total = 0;
  do {
    const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', 'session:*', 'COUNT', 500); // clean: redis-command-in-loop
    cursor = nextCursor;
    total += keys.length;
  } while (cursor !== '0');
  return total;
}
