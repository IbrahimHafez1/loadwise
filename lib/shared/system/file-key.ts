import path from 'node:path';

// Files are compared by resolved path. Windows paths compare case-insensitively, and git, the compiler and editors
// can spell the same path with different case, such as the drive letter.
function fileKey(filename: string): string {
  const resolved = path.resolve(filename);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export { fileKey };
