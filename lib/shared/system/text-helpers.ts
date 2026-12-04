import fs from 'node:fs';

/** The file's UTF-8 text, or an empty string when it cannot be read. */
function readTextOrEmpty(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

export { readTextOrEmpty };
