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

export function currentText(file: string): string | undefined {
  try {
    return readFixText(file);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined;
    throw error;
  }
}
