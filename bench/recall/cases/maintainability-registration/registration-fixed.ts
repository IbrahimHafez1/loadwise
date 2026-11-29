import { basename } from 'node:path';

export function labelBytes(file: string) {
  return Buffer.from(basename(file));
}

// @ts-expect-error The legacy importer intentionally receives this invalid fixture.
export const locationCode: number = 'north';
