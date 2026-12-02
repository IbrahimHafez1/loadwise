import { randomUUID } from 'node:crypto';
import type { GlobPattern } from 'vscode-languageserver/node';

interface WatchChoice {
  project: string;
  pattern: GlobPattern;
}

interface ProjectWatch extends WatchChoice {
  id: string;
  acknowledged: boolean;
}

interface WatchClient {
  register(id: string, pattern: GlobPattern): Promise<void>;
  unregister(id: string): Promise<void>;
  logError(message: string): void;
}

export function createProjectWatches(client: WatchClient) {
  const current = new Map<object, ProjectWatch>();
  const unreleased = new Set<ProjectWatch>();
  let stopped = false;
  let closed = false;

  async function release(watch: ProjectWatch): Promise<void> {
    unreleased.delete(watch);
    try {
      await client.unregister(watch.id).catch(() => {
        if (!closed) return client.unregister(watch.id);
      });
    } catch (error) {
      if (closed) return;
      unreleased.add(watch);
      client.logError('Could not release watch for ' + watch.project + ': ' + String(error));
    }
  }
  function retryReleases(): void {
    // Snapshot the set because a release may add itself back after an unsuccessful retry.
    const retrying = [...unreleased];
    for (const watch of retrying) void release(watch);
  }
  function remove(owner: object): void {
    const watch = current.get(owner);
    current.delete(owner);
    if (watch?.acknowledged) void release(watch);
  }
  async function register(owner: object, watch: ProjectWatch, catchUp: () => void): Promise<void> {
    try {
      await client.register(watch.id, watch.pattern).catch((error: unknown) => {
        if (current.get(owner) === watch) return client.register(watch.id, watch.pattern);
        throw error;
      });
    } catch (error) {
      if (current.get(owner) !== watch) return;
      current.delete(owner);
      client.logError('Could not watch project ' + watch.project + ': ' + String(error));
      catchUp();
      return;
    }
    if (closed) return;
    if (current.get(owner) !== watch) return release(watch);
    watch.acknowledged = true;
    // The client could not deliver events for this path before the acknowledgement.
    catchUp();
  }
  return {
    update(owner: object, choice: WatchChoice | undefined, catchUp: () => void): void {
      if (stopped) return;
      retryReleases();
      if (current.get(owner)?.project === choice?.project) return;
      remove(owner);
      if (!choice) return;
      const watch = { ...choice, id: randomUUID(), acknowledged: false };
      current.set(owner, watch);
      void register(owner, watch, catchUp);
    },
    remove,
    stop(): void {
      stopped = true;
      retryReleases();
      for (const owner of current.keys()) remove(owner);
    },
    close(): void {
      stopped = true;
      closed = true;
      current.clear();
      unreleased.clear();
    },
  };
}
