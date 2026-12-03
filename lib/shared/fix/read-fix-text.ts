import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import { errorCode } from '../system/error-code.js';

// Validate bytes before decoding: replacement characters inserted by Node cannot be recovered on write.
export function readFixText(file: string): string {
  const bytes = fs.readFileSync(file);
  if (!isUtf8(bytes))
    throw new Error('Invalid UTF-8 in fix target: ' + file + '. Save the file as UTF-8 before applying fixes.');
  return bytes.toString('utf8');
}

export function readBoundedFixText(file: string, maximumBytes: number): string | undefined {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  try {
    const stats = fs.fstatSync(fd);
    if (!stats.isFile() || stats.size > maximumBytes) return;
    // Leave room to detect growth without reading beyond the observed size.
    const bytes = Buffer.alloc(stats.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = fs.readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    const complete = bytes.subarray(0, length);
    if (length <= stats.size && isUtf8(complete)) return complete.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

export function currentText(file: string): string | undefined {
  try {
    return readFixText(file);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}
