import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint } from '../helpers.js';
import type { Finding } from '../../../lib/shared/types.js';

const axiosTypes = `
  export interface AxiosStatic {
    get(url: string): Promise<unknown>;
    defaults: { timeout?: number };
  }
  declare const axios: AxiosStatic;
  export default axios;`;
const header = "import axios from 'axios';\n";
const configure = 'axios.defaults.timeout = 5000;';
const request = "axios.get('/x');";
const handler = `export async function run() { await ${request} }`;

function count(source: string): number {
  const findings = lint(header + source, { 'node_modules/axios/index.d.ts': axiosTypes });
  return findings.filter((finding: Finding) => finding.ruleId === 'http-call-without-timeout').length;
}

function assertCounts(expected: number, sources: string[]): void {
  for (const source of sources) assert.equal(count(source), expected, source);
}

test('a helper write that reaches only replaced Axios defaults keeps the limit', () => {
  const run = (setup: string, body: string) => `${configure} ${setup} function reset() { ${body} } reset(); ${request}`;
  assertCounts(0, [
    run('axios.defaults = {};', 'axios.defaults.timeout = 0;'),
    run('axios.defaults = {};', 'delete axios.defaults.timeout;'),
  ]);
  assertCounts(1, [
    run('', 'axios.defaults.timeout = 0;'),
    run('const original = axios.defaults; axios.defaults = {};', 'original.timeout = 0;'),
  ]);
  // The same helper is summarized separately for each defaults identity.
  const reset = 'function reset() { axios.defaults.timeout = 0; } reset();';
  assert.equal(count(`${reset} ${configure} axios.defaults = {}; reset(); ${request}`), 0);
});

test('a no-op helper call before setup does not count as a call without a limit', () => {
  const run = (helper: string) => `${helper} ready(); ${configure} ${handler}`;
  assertCounts(0, [run('function ready() {}'), run("const ready = () => { console.log('boot'); };")]);
  assertCounts(1, [
    run('function ready() { void run(); }'),
    run('function ready(task = run()) {}'),
    run('let ready = () => {};'),
    run('function ready() {} ready = run;'),
  ]);
});

test('Object.assign through a confirmed defaults alias sets the limit', () => {
  const assign = 'Object.assign(defaults, { timeout: 5000 });';
  assertCounts(0, [
    `const defaults = axios.defaults; ${assign} ${request}`,
    `const { defaults } = axios; ${assign} ${request}`,
    `const defaults = axios.defaults; axios.defaults = {}; ${assign} ${request}`,
  ]);
  assertCounts(1, [
    `axios.defaults = {}; const defaults = axios.defaults; ${assign} ${request}`,
    `const defaults = axios.defaults; if (Date.now()) ${assign} ${request}`,
    `const defaults = axios.defaults; Object.assign(defaults, { timeout: 0 }); ${request}`,
  ]);
});

test('a hoisted handler declared before setup sees the loaded limit', () => {
  assertCounts(0, [`${handler} ${configure}`, `${handler} ${configure} void run();`]);
  assertCounts(1, [`${handler} void run(); ${configure}`, `${handler} ${configure} axios.defaults.timeout = 0;`]);
});

test('an uncalled function in a multi-declaration initializer does not run', () => {
  assertCounts(0, [
    `${configure} const reset = () => { axios.defaults.timeout = 0; }, other = 1; ${request}`,
    `${configure} const reset = function () { axios.defaults.timeout = 0; }, other = 1; ${request}`,
  ]);
  assertCounts(1, [
    `${configure} const reset = (() => { axios.defaults.timeout = 0; })(), other = 1; ${request}`,
    `${configure} const reset = (axios.defaults.timeout = 0), other = 1; ${request}`,
  ]);
});

test('a load-time construction before a constant handler is declared cannot call it', () => {
  const constant = `export const read = async () => { await ${request} };`;
  assertCounts(0, [`new Date(); ${configure} ${constant}`]);
  assertCounts(1, [
    `new Date(); ${configure} ${handler}`,
    `${configure} ${constant} axios.defaults.timeout = 0; new Date(); ${configure}`,
  ]);
});
