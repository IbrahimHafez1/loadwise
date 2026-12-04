import { createClient } from 'redis';

const client = createClient();

export async function loadCarts(keys: string[]) {
  for (const key of keys) {
    await client.get(key);
  }
}
