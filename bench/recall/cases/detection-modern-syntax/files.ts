// Node callback APIs. Positives pass an inline callback to fs, dns, crypto and zlib; negatives use
// the promise or sync forms, keep a returned handle, or call a same-named local function.
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as crypto from 'node:crypto';
import { lookup } from 'node:dns';
import { gzip } from 'node:zlib';
import { report } from './store.js';

export function readConfig(path: string) {
  fs.readFile(path, 'utf8', (error, text) => report(error ?? text)); // expect: node-callback-api
}

export function saveConfig(path: string, text: string) {
  fs.writeFile(path, text, (error) => report(error)); // expect: node-callback-api
}

export function token() {
  crypto.randomBytes(16, (error, bytes) => report(error ?? bytes.toString('hex'))); // expect: node-callback-api
}

export function resolveHost(host: string) {
  lookup(host, (error, address) => report(error ?? address)); // expect: node-callback-api
}

export function compress(text: string) {
  gzip(text, (error, out) => report(error ?? out.length)); // expect: node-callback-api
}

export async function readConfigAsync(path: string) {
  return readFile(path, 'utf8'); // clean: node-callback-api
}

export function readConfigSync(path: string) {
  const bytes = crypto.randomBytes(16); // clean: node-callback-api
  fs.watch(path, () => report(bytes)); // clean: node-callback-api
  return fs.readFileSync(path, 'utf8'); // clean: node-callback-api
}

function stat(path: string, done: (size: number) => void) {
  done(path.length);
}

export function localStat(path: string) {
  stat(path, (size) => report(size)); // clean: node-callback-api
}
