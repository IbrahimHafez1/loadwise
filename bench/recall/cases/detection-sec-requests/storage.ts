// File download helpers. Each receives a name chosen by the client in files.ts.
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const UPLOAD_ROOT = path.resolve('/var/app/uploads');
const REPORTS = new Map([
  ['daily', 'daily.csv'],
  ['weekly', 'weekly.csv'],
]);

export async function readUpload(name: string) {
  return readFile(path.join(UPLOAD_ROOT, name)); // expect: path-traversal
}

export async function readUploadSafely(name: string) {
  const fullPath = path.resolve(UPLOAD_ROOT, name);
  if (!fullPath.startsWith(UPLOAD_ROOT + path.sep)) throw new Error('Forbidden');
  return readFile(fullPath); // clean: path-traversal
}

export function readAvatar(name: string) {
  return fs.readFileSync(path.join(UPLOAD_ROOT, 'avatars', path.basename(name))); // clean: path-traversal
}

export function readReport(kind: string) {
  const file = REPORTS.get(kind);
  if (!file) throw new Error('Unknown report');
  return fs.readFileSync(path.join(UPLOAD_ROOT, 'reports', file)); // clean: path-traversal
}
