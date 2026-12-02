import fs from 'node:fs/promises';
import path from 'node:path';
import { configFileName, parseConfigFile } from '../shared/config.js';
import { errorCode } from '../shared/system/error-code.js';

const maxPolicyKiB = 256;
const maxPolicyBytes = maxPolicyKiB * 1024;

async function readProjectCheckers(root: string): Promise<string[] | undefined> {
  const filename = path.join(root, configFileName);
  let file;
  try {
    file = await fs.open(filename, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'EISDIR') return undefined;
    throw error;
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile()) return undefined;
    const tooLarge = `The editor policy ${filename} exceeds the limit of ${maxPolicyKiB} KiB.`;
    if (stat.size > maxPolicyBytes) throw new Error(tooLarge);
    // Read one byte beyond the limit to detect growth after stat without loading the entire file.
    const buffer = Buffer.alloc(maxPolicyBytes + 1);
    let used = 0;
    while (used < buffer.length) {
      const { bytesRead } = await file.read(buffer, used, buffer.length - used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    if (used > maxPolicyBytes) throw new Error(tooLarge);
    return parseConfigFile(filename, buffer.toString('utf8', 0, used)).config.checkers;
  } finally {
    await file.close();
  }
}

export { readProjectCheckers };
