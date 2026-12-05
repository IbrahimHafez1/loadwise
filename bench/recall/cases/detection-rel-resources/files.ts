// File handles and timers in an upload worker. Positives leak a descriptor or an interval; negatives close in finally or keep the handle.
import { open } from 'node:fs/promises';
import fs from 'node:fs/promises';

export async function readHeader(path: string): Promise<Buffer> {
  const handle = await open(path, 'r'); // expect: file-handle-not-closed
  const header = Buffer.alloc(16);
  await handle.read(header, 0, 16, 0);
  await handle.close();
  return header;
}

export async function appendLine(path: string, line: string): Promise<void> {
  const handle = await fs.open(path, 'a'); // expect: file-handle-not-closed
  await handle.write(`${line}\n`);
}

export async function fileSize(path: string): Promise<number> {
  const handle = await open(path, 'r'); // clean: file-handle-not-closed
  try {
    const stats = await handle.stat();
    return stats.size;
  } finally {
    await handle.close();
  }
}

export async function copyHead(source: string, target: string): Promise<void> {
  await using input = await open(source, 'r'); // clean: file-handle-not-closed
  const chunk = Buffer.alloc(1024);
  await input.read(chunk, 0, 1024, 0);
  await fs.writeFile(target, chunk);
}

export async function openForCaller(path: string) {
  const handle = await open(path, 'r'); // clean: file-handle-not-closed
  return handle;
}

async function pollQueue(): Promise<void> {
  await fs.readdir('/var/spool/uploads');
}

export function startPolling(): void {
  setInterval(() => {
    // expect: interval-not-cleared
    void pollQueue().catch((error) => console.error(error));
  }, 5000);
}

export class QueueWatcher {
  private timer: ReturnType<typeof setInterval> | undefined;

  start(): void {
    this.timer = setInterval(() => void pollQueue().catch(console.error), 5000); // clean: interval-not-cleared
  }

  stop(): void {
    clearInterval(this.timer);
  }
}

export function watchFor(durationMs: number): () => void {
  const timer = setInterval(() => void pollQueue().catch(console.error), 1000); // clean: interval-not-cleared
  return () => clearInterval(timer);
}
