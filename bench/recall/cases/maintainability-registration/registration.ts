import { basename, dirname } from 'node:path';

export function labelBytes(file: string) {
  return new Buffer(basename(file));
}

// @ts-expect-error
export const locationCode: number = 'north';
