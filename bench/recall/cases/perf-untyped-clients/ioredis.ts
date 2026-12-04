import Redis from 'ioredis';

const redis = new Redis();

export async function loadSessions(keys: string[]) {
  for (const key of keys) {
    await redis.get(key);
  }
}
