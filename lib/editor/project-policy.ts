import { addAbortListener } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { configFileName, parseEditorConfigFile } from '../shared/config.js';
import { errorCode } from '../shared/system/error-code.js';

const maxPolicyKiB = 256;
const maxPolicyBytes = maxPolicyKiB * 1024;

async function readProjectCheckers(root: string, signal: AbortSignal): Promise<string[] | undefined> {
  const filename = path.join(root, configFileName);
  let file;
  let source: string;
  try {
    file = await fs.open(filename, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'EISDIR') return undefined;
    throw error;
  }
  try {
    signal.throwIfAborted();
    const stat = await file.stat();
    signal.throwIfAborted();
    if (!stat.isFile()) return undefined;
    const tooLarge = `The editor policy ${filename} exceeds the limit of ${maxPolicyKiB} KiB.`;
    if (stat.size > maxPolicyBytes) throw new Error(tooLarge);
    // Read one byte beyond the limit to detect growth after stat without loading the entire file.
    const buffer = Buffer.alloc(maxPolicyBytes + 1);
    let used = 0;
    while (used < buffer.length) {
      const { bytesRead } = await file.read(buffer, used, buffer.length - used);
      signal.throwIfAborted();
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used > maxPolicyBytes) throw new Error(tooLarge);
    source = buffer.toString('utf8', 0, used);
  } finally {
    await file.close();
  }
  return (await parseEditorConfigFile(filename, source, signal)).config.checkers;
}

export function whileActive<Result>(read: Promise<Result>, signal: AbortSignal): Promise<Result> {
  const aborted = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => aborted.reject(signal.reason));
  return Promise.race([read, aborted.promise]).finally(() => listener[Symbol.dispose]());
}

export function createProjectCheckerReader(root: string) {
  let outstanding: Promise<string[] | undefined> | undefined;
  return async (signal: AbortSignal): Promise<string[] | undefined> => {
    // An obsolete read may still own an OS request. Only opted-in scans wait for it, and only
    // one request per folder can be outstanding. Its results are never used for a newer scan.
    while (outstanding) {
      await whileActive(
        outstanding.then(
          () => undefined,
          () => undefined,
        ),
        signal,
      );
      signal.throwIfAborted();
    }
    signal.throwIfAborted();
    const read = readProjectCheckers(root, signal);
    outstanding = read;
    const clear = () => {
      outstanding = undefined;
    };
    void read.then(clear, clear);
    return whileActive(read, signal);
  };
}
