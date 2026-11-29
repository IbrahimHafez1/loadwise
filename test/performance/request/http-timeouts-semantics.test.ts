import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { check } from '../../../lib/performance/request/http-timeouts.js';
import { lint } from '../helpers.js';
import { scanWithFixes, requireOnlyChange } from '../site-fix-helpers.js';
import type { Finding, PerformanceRuleContext } from '../../../lib/shared/types.js';
import type { FileMap } from '../../types/project-files.js';

const rule = 'http-call-without-timeout';
const axiosTypes = `
  export interface AxiosRequestConfig { timeout?: number; signal?: AbortSignal; url?: string }
  export interface AxiosStatic {
    (config: AxiosRequestConfig): Promise<unknown>;
    get(url: string, config?: AxiosRequestConfig): Promise<unknown>;
    defaults: { timeout?: number };
  }
  declare const axios: AxiosStatic;
  export default axios;`;
const typedAxios: FileMap = { 'node_modules/axios/index.d.ts': axiosTypes };
const awsTypes: FileMap = {
  'node_modules/@aws-sdk/client-s3/index.d.ts': `
    export interface S3ClientConfig { region?: string; requestHandler?: unknown }
    export class S3Client {
      constructor(config?: S3ClientConfig);
      send(command: object, options?: { abortSignal?: unknown }): Promise<unknown>;
    }`,
};
const init = 'interface Init { method?: string; mode?: string; signal?: unknown }\n';

function count(source: string, files: FileMap = typedAxios): number {
  return lint(source, files).filter((finding: Finding) => finding.ruleId === rule).length;
}

function only(source: string, files: FileMap = typedAxios): Finding {
  const found = lint(source, files).filter((finding: Finding) => finding.ruleId === rule);
  assert.equal(found.length, 1, source);
  return found[0];
}

test('options behind as, satisfies and non-null assertions are read', () => {
  for (const source of [
    `${init}export async function run(url: string) { await fetch(url, { method: 'POST' } as Init); }`,
    `${init}export async function run(url: string) { const options = { method: 'POST' } satisfies Init; await fetch(url, options); }`,
    "export async function run() { await fetch('https://a.test' as string); }",
  ]) {
    assert.equal(count(source), 1, source);
  }
  for (const source of [
    `${init}export async function run(url: string) { await fetch(url, { signal: AbortSignal.timeout(1) } as Init); }`,
    "import axios, { type AxiosRequestConfig } from 'axios';\nexport async function run() { await axios({ url: '/x', timeout: 5 } as AxiosRequestConfig); }",
    "export async function run() { await fetch('/api/x' as string); }",
  ]) {
    assert.equal(count(source), 0, source);
  }
});

test('the fix adds the limit inside an asserted options literal', (context) => {
  const { findings } = scanWithFixes(context, {
    'a.ts': `${init}export async function run(url: string) { await fetch(url, { method: 'POST' } as Init); }`,
  });
  const [finding] = findings.filter((entry) => entry.ruleId === rule);
  assert.match(
    requireOnlyChange(finding).after,
    /\{ method: 'POST', signal: AbortSignal\.timeout\(10_000\) \} as Init/,
  );
});

test('static computed keys and literal spreads count as option keys; dynamic keys and other spreads stay unknown', () => {
  for (const source of [
    "export async function run(url: string) { await fetch(url, { ['method']: 'POST' }); }",
    "export async function run(url: string) { await fetch(url, { ...{ method: 'POST' } }); }",
  ]) {
    assert.equal(count(source), 1, source);
  }
  for (const source of [
    "export async function run(url: string) { await fetch(url, { ['signal']: AbortSignal.timeout(1) }); }",
    'export async function run(url: string, s: AbortSignal) { await fetch(url, { ...{ signal: s } }); }',
    "export async function run(url: string, key: string) { await fetch(url, { [key]: 'x' }); }",
    "export async function run(url: string, o: object) { await fetch(url, { method: 'POST', ...o }); }",
  ]) {
    assert.equal(count(source), 0, source);
  }
  const browser = only("export async function run(url: string) { await fetch(url, { ['mode']: 'cors' }); }");
  assert.match(browser.contextualReason ?? '', /browser/);
  const serverOption = only("export async function run(url: string) { await fetch(url, { ['cache']: 'no-store' }); }");
  assert.equal(serverOption.contextualReason, undefined);
});

test('fetch options may inherit a signal unless they have an own signal', () => {
  const prototype = '__proto__: { signal: AbortSignal.timeout(1000) }';
  const source = (options: string) => `export async function run(url: string) { await fetch(url, { ${options} }); }`;
  assert.equal(count(source(`${prototype}, ...{ method: 'GET' }`)), 0);
  assert.equal(count(source(`${prototype}, signal: undefined`)), 1);
  assert.equal(count(source(`...{ ${prototype} }`)), 1);
  assert.equal(count(source(`['__proto__']: { signal: AbortSignal.timeout(1000) }`)), 1);
});

test('a logical assignment can change the signal in a const options object', () => {
  const source = (assignment: string) =>
    `export async function run(url: string) { const options: RequestInit = { signal: undefined }; ${assignment} await fetch(url, options); }`;
  assert.equal(count(source('')), 1);
  for (const operator of ['??=', '||=']) {
    assert.equal(count(source(`options.signal ${operator} AbortSignal.timeout(1000);`)), 0, operator);
  }
});

test('deleting an own signal can expose an inherited fetch timeout', () => {
  const source = (mutation: string) =>
    `export async function run(url: string) {
      const options: RequestInit & { __proto__?: object } = {
        __proto__: { signal: AbortSignal.timeout(1000) }, signal: undefined,
      };
      ${mutation}
      await fetch(url, options);
    }`;
  assert.equal(count(source('')), 1);
  assert.equal(count(source('delete options.method;')), 1);
  assert.equal(count(source('delete options.signal;')), 0);
  assert.equal(count(source("delete options['signal'];")), 0);
});

test('an AWS client whose every send passes an abortSignal, under any static key, is quiet', () => {
  const client = (options: string) =>
    [
      "import { S3Client } from '@aws-sdk/client-s3';",
      "const client = new S3Client({ region: 'auto' });",
      `export function run(command: object, key: string) { return client.send(command, ${options}); }`,
    ].join('\n');
  assert.equal(count(client('{ abortSignal: AbortSignal.timeout(1000) }'), awsTypes), 0);
  assert.equal(count(client("{ ['abortSignal']: AbortSignal.timeout(1000) }"), awsTypes), 0);
  assert.equal(count(client('{ [key]: AbortSignal.timeout(1000) }'), awsTypes), 1);
});

test('fetch declared only in a project .d.ts is the global; a local fetch is not', () => {
  const ambient: FileMap = {
    'types/fetch.d.ts': 'declare function fetch(input: string, init?: { signal?: unknown }): Promise<unknown>;',
  };
  assert.equal(count("export async function run() { await fetch('https://a.test'); }", ambient), 1);
  assert.equal(
    count("const fetch = (url: string) => url;\nexport async function run() { await fetch('https://a.test'); }"),
    0,
  );
});

test('a project-declared fetch called with a non-URL primitive is not an HTTP request', () => {
  const lookup: FileMap = { 'types/cache.d.ts': 'declare function fetch(id: number): Promise<string>;' };
  assert.equal(count('export async function run() { await fetch(42); }', lookup), 0);
  assert.equal(count('export async function run(id: number) { await fetch(id); }', lookup), 0);
  const keyed: FileMap = { 'types/cache.d.ts': 'declare function fetch(key: bigint | boolean): Promise<string>;' };
  assert.equal(count('export async function run(key: bigint) { await fetch(key); }', keyed), 0);
  assert.equal(count('export async function run(key: boolean) { await fetch(key); }', keyed), 0);
  assert.equal(count('export async function run(key: bigint | boolean) { await fetch(key); }', keyed), 0);
  const numeric: FileMap = { 'types/cache.d.ts': 'declare function fetch(key: number | bigint): Promise<string>;' };
  assert.equal(count('export async function run(key: number | bigint) { await fetch(key); }', numeric), 0);
  const mixed: FileMap = { 'types/cache.d.ts': 'declare function fetch(key: string | number): Promise<string>;' };
  assert.equal(count('export async function run(key: string | number) { await fetch(key); }', mixed), 1);
});

test('a module reading an ambient window on load is browser code; a local window is not', () => {
  const ambient: FileMap = { 'types/window.d.ts': 'declare const window: { location: { href: string } };' };
  const call = "\nexport async function run() { await fetch('https://a.test'); }";
  assert.equal(count(`const here = window.location.href;${call}`, ambient), 0);
  assert.equal(count(`const window = { location: { href: '' } };\nconst here = window.location.href;${call}`), 1);
});

test('untyped axios is recognised through default-as, destructured require and namespace imports', () => {
  for (const header of [
    "import axios from 'axios';",
    "import { default as axios } from 'axios';",
    "const { default: axios } = require('axios');",
    "import * as axios from 'axios';",
  ]) {
    assert.equal(count(`${header}\nexport async function run() { await axios.get('/x'); }`, {}), 1, header);
  }
  for (const header of ["import { axios } from 'axios';", "import axios from 'not-axios';"]) {
    assert.equal(count(`${header}\nexport async function run() { await axios.get('/x'); }`, {}), 0, header);
  }
});

test('only a non-zero timeout assigned to the default axios instance silences its calls', () => {
  const call = "\nexport async function run() { await axios.get('/x'); }";
  const header = "import axios from 'axios';\n";
  for (const setup of [
    'axios.defaults.timeout = 5000;',
    "axios.defaults['timeout'] = 5000;",
    'axios.defaults.timeout = undefined; axios.defaults.timeout ??= 5000;',
    "axios.defaults.timeout = null; axios.defaults['timeout'] ??= 5000;",
  ]) {
    assert.equal(count(`${header}${setup}${call}`), 0, setup);
  }
  for (const setup of [
    'export function configure() { axios.defaults.timeout ||= 5000; }',
    '// axios.defaults.timeout is configured elsewhere',
    'axios.defaults.timeout = 0;',
    'axios.defaults.timeout ??= 5000;',
    "axios.defaults['timeout'] ??= 5000;",
    'axios.defaults.timeout = 0; axios.defaults.timeout ??= 5000;',
    'if (Date.now()) axios.defaults.timeout = undefined; axios.defaults.timeout ??= 5000;',
    'console.log(axios.defaults.timeout);',
    'const other = { defaults: { timeout: 0 } };\nother.defaults.timeout = 5000;',
  ]) {
    assert.equal(count(`${header}${setup}${call}`), 1, setup);
  }
});

test('axios default timeout writes must precede the request on its execution path', () => {
  const header = "import axios from 'axios';\n";
  const request = "axios.get('/x');";
  const set = 'axios.defaults.timeout = 5000;';
  for (const source of [
    `${request}${set}`,
    `run(); ${set} function run() { ${request} }`,
    `${set} (axios.defaults.timeout = 0, axios.get('/x'));`,
    `function configure() { ${set} }\n${request}`,
    `if (Date.now()) { ${set} }\n${request}`,
    `${set} axios.defaults.timeout = 0; ${request}`,
    `${set} delete axios.defaults.timeout; ${request}`,
    `${set} if (Date.now()) axios.defaults.timeout = 0; ${request}`,
    `${set} export function run() { axios.defaults.timeout = 0; ${request} }`,
  ]) {
    assert.equal(count(header + source), 1, source);
  }
  for (const source of [
    `${set}${request}`,
    `export function run() { ${set}${request} }`,
    `const defaults = axios.defaults; defaults.timeout = 5000; ${request}`,
    `const { defaults } = axios; defaults.timeout = 5000; ${request}`,
  ]) {
    assert.equal(count(header + source), 0, source);
  }
});

test('fetch recognizes ineffective getters and known prototype values', () => {
  const source = (options: string) =>
    `export function run(url: string, unknown: object) { return fetch(url, { ${options} }); }`;
  for (const options of [
    'get signal() { const absent = undefined; return undefined; }',
    'get signal() { const absent = undefined; }',
    '__proto__: {}',
    '__proto__: { __proto__: { signal: AbortSignal.timeout(1000) }, signal: undefined }',
  ]) {
    assert.equal(count(source(options)), 1, options);
  }
  for (const options of [
    'get signal() { if (Date.now()) return AbortSignal.timeout(1000); }',
    '__proto__: unknown',
    '__proto__: { __proto__: { signal: AbortSignal.timeout(1000) } }',
  ]) {
    assert.equal(count(source(options)), 0, options);
  }
});

test('axios default evidence follows module handlers and standalone blocks', () => {
  const header = "import axios from 'axios';\n";
  const configured = 'axios.defaults.timeout = 5000;';
  const request = "axios.get('/x')";
  for (const source of [
    `${configured} export const run = () => ${request};`,
    `${configured} export const run = () => { return ${request}; };`,
    `${configured} { ${request}; }`,
    `export function run() { ${configured} { ${request}; } }`,
  ]) {
    assert.equal(count(header + source), 0, source);
  }
  for (const source of [
    `export const run = () => ${request}; run(); ${configured}`,
    `${configured} export const run = () => (axios.defaults.timeout = 0, ${request});`,
    `${configured} export const run = () => { axios.defaults.timeout = 0; return ${request}; };`,
  ]) {
    assert.equal(count(header + source), 1, source);
  }
});

test('executed local resets and Object.assign invalidate the Axios timeout default', () => {
  const header = "import axios from 'axios';\n";
  const configured = 'axios.defaults.timeout = 5000;';
  const request = "axios.get('/x');";
  for (const setup of [
    'function reset() { axios.defaults.timeout = 0; } reset();',
    'const reset = () => { axios.defaults.timeout = 0; }; reset();',
    'Object.assign(axios.defaults, { timeout: 0 });',
    'const config = axios.defaults; Object.assign(config, { ...{ timeout: 0 } });',
  ]) {
    assert.equal(count(header + configured + setup + request), 1, setup);
  }
  for (const setup of [
    'function reset() { axios.defaults.timeout = 0; }',
    'function prepare() { return 1; } prepare();',
    'Object.assign(axios.defaults, { headers: {} });',
    'Object.assign(axios, { defaults: { timeout: 0 } });',
    'function run(Object: { assign(...args: unknown[]): void }) { Object.assign(axios.defaults, { timeout: 0 }); }',
  ]) {
    assert.equal(count(header + configured + setup + request), 0, setup);
  }
});

test('Axios retains default evidence only for the request and object that use it', () => {
  const header = "import axios from 'axios';\n";
  const configure = 'axios.defaults.timeout = 5000;';
  const call = "axios.get('/x')";
  for (const source of [
    `const timeoutMs = 5000; axios.defaults.timeout = timeoutMs; ${call};`,
    `const previous = axios.defaults; axios.defaults = {}; previous.timeout = 5000; ${call};`,
    `const { defaults: previous } = axios; axios.defaults = {}; { previous.timeout = 5000; ${call}; }`,
    `${configure} axios.defaults = {}; ${call};`,
    `${configure} const request = ${call}, reset = (axios.defaults.timeout = 0);`,
    `console.log('starting'); ${configure} export function run() { return ${call}; }`,
  ]) {
    assert.equal(count(header + source), 0, source);
  }
  for (const source of [
    `const timeoutMs = 0; axios.defaults.timeout = timeoutMs; ${call};`,
    `const timeoutMs = undefined; axios.defaults.timeout = timeoutMs; ${call};`,
    `axios.defaults = {}; axios.defaults.timeout = 5000; ${call};`,
    `axios.defaults = {}; const defaults = axios.defaults; defaults.timeout = 5000; ${call};`,
    `${configure} const reset = (axios.defaults.timeout = 0), request = ${call};`,
    `${configure} const request = axios.get((axios.defaults.timeout = 0, '/x')), result = 0;`,
  ]) {
    assert.equal(count(header + source), 1, source);
  }
});

test('only the second request is reported when a prior declarator resets the timeout', () => {
  const source = `import axios from 'axios';
axios.defaults.timeout = 5000;
const started = axios.get('/x'), reset = (axios.defaults.timeout = 0);
axios.get('/x');`;
  assert.equal(only(source).line, 4);
});

test('Fetch options may acquire a signal through a property definition or spread getter', () => {
  const configure = "Object.defineProperty(options, 'signal', { value: AbortSignal.timeout(1000) });";
  const source = (mutation: string) =>
    `export function run(url: string) { const options = { signal: undefined }; ${mutation} return fetch(url, options); }`;
  assert.equal(count(source(configure)), 0);
  assert.equal(count(source(configure.replace("'signal'", "'method'"))), 1);
  assert.equal(count(source('')), 1);
  assert.equal(
    count(`export function run(url: string) {
    return fetch(url, { ...{
      get prepare() { Object.defineProperty(this, 'signal', { value: AbortSignal.timeout(1000) }); return true; },
      signal: undefined,
    } });
  }`),
    0,
  );
});

test('conditional public Axios defaults replacement keeps both possible object identities', () => {
  const header = "import axios from 'axios';\n";
  const configure = 'axios.defaults.timeout = 5000;';
  const replace = 'axios.defaults = {};';
  const reset = 'axios.defaults.timeout = 0;';
  const request = "axios.get('/x')";
  for (const source of [
    `${configure} if (Date.now() > 0) ${replace} ${reset} ${request};`,
    `${configure} if (Date.now() > 0) ${replace} const current = axios.defaults; current.timeout = 0; ${request};`,
  ]) {
    assert.equal(count(header + source), 1, source);
  }
  for (const source of [
    `${configure} ${replace} ${reset} ${request};`,
    `const original = axios.defaults; if (Date.now() > 0) ${replace} original.timeout = 5000; ${request};`,
    `${configure} if (Date.now() > 0) ${replace} axios.defaults.timeout = 3000; ${request};`,
  ]) {
    assert.equal(count(header + source), 0, source);
  }
});

test('Axios preserves only demonstrated setup and ordered initializer timeout effects', () => {
  const header = "import axios from 'axios';\n";
  const configure = 'axios.defaults.timeout = 5000;';
  const request = "axios.get('/x')";
  for (const source of [
    `${configure} export default () => ${request};`,
    `${configure} export default (function () { return ${request}; });`,
    `Object.assign(axios.defaults, { timeout: 5000 }); ${request};`,
    `function configure() { axios.defaults.timeout = 5000; } configure(); ${request};`,
    `const configure = () => { axios.defaults.timeout = 5000; }; configure(); export default () => ${request};`,
    `${configure} const { result } = { result: ${request} }, reset = (axios.defaults.timeout = 0);`,
  ]) {
    assert.equal(count(header + source), 0, source);
  }
  for (const source of [
    `${configure} const reset = (axios.defaults.timeout = 0), { result } = { result: ${request} };`,
    `${configure} const { reset = (axios.defaults.timeout = 0) } = {}, result = ${request};`,
    `${configure} export default () => (axios.defaults.timeout = 0, ${request});`,
    `if (Date.now()) Object.assign(axios.defaults, { timeout: 5000 }); ${request};`,
    `function configure() { if (Date.now()) axios.defaults.timeout = 5000; } configure(); ${request};`,
    `function configure() { axios.defaults.timeout = 5000; } configure = () => {}; configure(); ${request};`,
    `axios.defaults = {}; Object.assign(axios.defaults, { timeout: 5000 }); ${request};`,
  ]) {
    assert.equal(count(header + source), 1, source);
  }
});

test('a no-op signal assignment and a primitive spread getter still allow a Fetch warning', () => {
  const source = (mutation: string) =>
    `export function run(url: string) { const options = { signal: undefined }; ${mutation} return fetch(url, options); }`;
  assert.equal(count(source('options.signal &&= AbortSignal.timeout(1000);')), 1);
  assert.equal(count(source('options.signal ||= AbortSignal.timeout(1000);')), 0);
  assert.equal(
    count(source('options.signal &&= AbortSignal.timeout(1000); options.signal = AbortSignal.timeout(1000);')),
    0,
  );
  assert.equal(
    count(`export function run(url: string) {
    return fetch(url, { ...{ get method() { return 'GET'; }, signal: undefined } });
  }`),
    1,
  );
});

test('only operations reaching live Axios defaults change the inferred limit', () => {
  const header = "import axios from 'axios';\n";
  const configure = 'axios.defaults.timeout = 5000;';
  const request = "axios.get('/x');";
  for (const source of [
    `${configure} axios.defaults = {}; Object.assign(axios.defaults, { timeout: 0 }); ${request}`,
    `${configure} axios.defaults = {}; delete axios.defaults.timeout; ${request}`,
    `${configure} axios.defaults = {}; const current = axios.defaults; Object.assign(current, { timeout: 0 }); ${request}`,
    `const { defaults: original, get } = axios; axios.defaults = {}; original.timeout = 5000; ${request}`,
    `if (Date.now()) axios.defaults.timeout = 5000; else axios.defaults.timeout = undefined; axios.defaults.timeout ??= 3000; ${request}`,
    `if (Date.now()) { axios.defaults.timeout = 5000; } else { axios.defaults.timeout = 1000; } ${request}`,
  ]) {
    assert.equal(count(header + source), 0, source);
  }
  for (const source of [
    `${configure} Object.assign(axios.defaults, { timeout: 0 }); ${request}`,
    `${configure} delete (axios.defaults.timeout); ${request}`,
    `${configure} const original = axios.defaults; axios.defaults = {}; Object.assign(original, { timeout: 0 }); ${request}`,
    `const { first = (axios.defaults = {}), defaults: current } = axios; current.timeout = 5000; ${request}`,
    `if (Date.now()) axios.defaults.timeout = 0; else axios.defaults.timeout = undefined; axios.defaults.timeout ??= 3000; ${request}`,
    `axios.defaults.timeout ??= 3000; ${request}`,
  ]) {
    assert.equal(count(header + source), 1, source);
  }
});

test('Fetch sees possible options mutations outside the handler or in the prototype', () => {
  const source = (mutation: string) => `const options = { signal: undefined };
    function run(url: string) { return fetch(url, options); }
    ${mutation}
    void run('https://a.test');`;
  assert.equal(count(source("Object.defineProperty(options, 'signal', { value: AbortSignal.timeout(1000) });")), 0);
  assert.equal(count(source('')), 1);
  const prototype = (mutation: string) => `export function run(url: string) {
    const options = { __proto__: null, method: 'GET' };
    ${mutation}
    return fetch(url, options);
  }`;
  assert.equal(count(prototype('Object.setPrototypeOf(options, { signal: AbortSignal.timeout(1000) });')), 0);
  assert.equal(count(prototype('')), 1);
});

test('a conditional timeout write preserves the limit only on detached Axios defaults', () => {
  const source = (replacement: string) => `import axios from 'axios';
axios.defaults.timeout = 5000;
${replacement}
if (Date.now()) axios.defaults.timeout = 0;
axios.get('/x');`;
  assert.equal(count(source('axios.defaults = {};')), 0);
  assert.equal(count(source('')), 1);
  assert.equal(count(source('if (Date.now()) axios.defaults = {};')), 1);
});

test('a static computed defaults binding preserves the identity captured by destructuring', () => {
  const source = (property: string, replacementBeforeCapture: boolean) => `import axios from 'axios';
axios.defaults.timeout = 5000;
${replacementBeforeCapture ? 'axios.defaults = {};' : ''}
const { ${property}: current } = axios;
${replacementBeforeCapture ? '' : 'axios.defaults = {};'}
current.timeout = 0;
axios.get('/x');`;
  assert.equal(count(source("['defaults']", true)), 0);
  assert.equal(count(source('defaults', true)), 0);
  assert.equal(count(source("['defaults']", false)), 1);
  assert.equal(
    count(`import axios from 'axios';
const { [(axios.defaults = {}, 'other')]: ignored, defaults: current } = axios;
current.timeout = 5000;
axios.get('/x');`),
    1,
  );
});

test('a single non-URL argument to a direct Axios call is read as its config', () => {
  const source = (body: string) => `import axios, { type AxiosRequestConfig } from 'axios';\n${body}`;
  for (const body of [
    'export async function run(config: AxiosRequestConfig) { await axios(config); }',
    'export async function run(build: () => AxiosRequestConfig) { await axios(build()); }',
    "export async function run() { const config = { url: '/x', timeout: 5 }; await axios(config); }",
  ]) {
    assert.equal(count(source(body)), 0, body);
  }
  for (const body of [
    "export async function run() { const config = { url: '/x' }; await axios(config); }",
    'export async function run(url: string) { await axios(url); }',
    "export async function run(base: string) { await axios(base + '/x'); }",
  ]) {
    assert.equal(count(source(body)), 1, body);
  }
});

function fixed(context: TestContext, source: string) {
  const { findings } = scanWithFixes(context, { 'a.ts': source, ...typedAxios });
  const found = findings.filter((entry) => entry.ruleId === rule);
  assert.equal(found.length, 1, source);
  return found[0].fix;
}

test('the fix never appends a second argument after a possible Axios config', (context) => {
  const source =
    "import axios from 'axios';\nexport async function run() { const config = { url: '/x' }; await axios(config); }";
  assert.equal(fixed(context, source), undefined);
});

test('the fix leaves a literal constrained by satisfies alone', (context) => {
  for (const options of [
    "{ method: 'POST' } satisfies Init",
    "({ method: 'POST' } satisfies Init) as Init",
    '{ signal: undefined } satisfies Init',
    '{ ...({ signal: undefined } satisfies Init) }',
  ]) {
    const source = `${init}export async function run(url: string) { await fetch(url, ${options}); }`;
    assert.equal(fixed(context, source), undefined, options);
  }
});

test('the fix is withheld when AbortSignal is not the global', (context) => {
  for (const binding of [
    'const AbortSignal = { any: 1 };',
    "import { AbortSignal } from './signals';",
    'class AbortSignal {}',
  ]) {
    const source = `${binding}\nexport async function run(url: string) { await fetch(url); }`;
    assert.equal(fixed(context, source), undefined, binding);
  }
});

test('a body supplied through a literal spread marks the fix for review', (context) => {
  const source = "export async function run(url: string) { await fetch(url, { ...{ body: 'x', method: 'POST' } }); }";
  assert.equal(fixed(context, source)?.requiresReview, true);
});

test('writes to a const options object are read from the syntax tree', () => {
  const source = (mutation: string, options = '$options', initial = '{ timeout: 0 }') =>
    [
      "import axios from 'axios';",
      'export async function run(url: string, key: string, items: string[]) {',
      `  const ${options}: { timeout?: number; signal?: AbortSignal; method?: string } = ${initial};`,
      `  ${mutation}`,
      `  await axios.get(url, ${options});`,
      '}',
    ].join('\n');
  assert.equal(count(source('')), 1);
  for (const mutation of [
    '$options.timeout = 1000;',
    '$options.timeout += 1000;',
    '$options.timeout!++;',
    '[$options.timeout] = [1000];',
    '({ limit: $options.timeout } = { limit: 1000 });',
    "$options['timeout'] = 1000;",
    '$options[key] = 1000;',
    '($options as { timeout: number }).timeout = 1000;',
    'const alias = $options; alias.timeout = 1000;',
    'Object.assign($options, { timeout: 1000 });',
    "Object['assign']($options, { timeout: 1000 });",
    "Object['defineProperty']($options, `timeout`, { value: 1000 });",
    "Reflect.defineProperty($options, 'timeout', { value: 1000 });",
    "Reflect.set($options, 'timeout', 1000);",
    "Reflect.deleteProperty($options, 'signal');",
  ]) {
    assert.equal(count(source(mutation)), 0, mutation);
  }
  for (const mutation of [
    "$options.method = 'GET';",
    "const copy = { ...$options }; copy.timeout = 1000; console.log($options['timeout']);",
    "Object.defineProperty($options, 'method', { value: 'GET' });",
    'function other($options: { timeout: number }) { $options.timeout = 1; }',
  ]) {
    assert.equal(count(source(mutation)), 1, mutation);
  }
});

test('a later write in the same loop reaches the next request', () => {
  const source = (mutation: string) =>
    `export async function run(urls: string[]) {
      const options: RequestInit = {};
      for (const url of urls) {
        await fetch(url, options);
        ${mutation}
      }
    }`;
  assert.equal(count(source('')), 1);
  assert.equal(count(source("Object.defineProperty(options, 'signal', { value: AbortSignal.timeout(1) });")), 0);
  assert.equal(count(source('Object.setPrototypeOf(options, { signal: AbortSignal.timeout(1) });')), 0);
});

test('a self-referencing const URL does not recurse forever', () => {
  const source =
    "export async function run(flag: boolean) { const url: string = flag ? '/x' : url; await fetch(url); }";
  assert.equal(count(source), 1);
});

test('a lone Axios argument that may be a URL string is reported', () => {
  const source = (body: string) => `import axios from 'axios';\n${body}`;
  for (const body of [
    'export async function run(u: string | undefined) { await axios(u); }',
    'export async function run(f: boolean) { await axios(f ? "https://a.test/x" : "https://b.test/x"); }',
    'export async function run(u: "https://a.test" | "https://b.test") { await axios(u); }',
    'export async function run<T extends string>(u: T) { await axios(u); }',
    'export async function run<T extends string | null>(u: T) { await axios(u); }',
    'export async function run(u: string & { brand?: true }) { await axios(u); }',
    'export async function run<T>(u: T) { await axios(u); }',
    'export async function run(u: any) { await axios(u); }',
    'export async function run(u: unknown) { await axios(u as any); }',
    'export async function run(b: any) { await axios(b.url); }',
  ]) {
    assert.equal(count(source(body)), 1, body);
  }
  const generic = 'export async function run<T extends { url: string }>(c: T) { await axios(c); }';
  assert.equal(count(source(generic)), 0);
});

test('an untyped lone Axios argument is reported without a fix', (context) => {
  for (const body of ['(u) { await axios(u); }', '(o) { await axios(o.url); }']) {
    const { findings } = scanWithFixes(context, {
      'a.js': `import axios from 'axios';\nexport async function run${body}`,
    });
    const found = findings.filter((entry) => entry.ruleId === rule);
    assert.equal(found.length, 1, body);
    assert.equal(found[0].fix, undefined, body);
  }
});

test('writes made by a called local helper count as writes to the options', () => {
  const source = (helper: string, call: string) =>
    `${helper}
    export async function run(url: string) {
      const options: RequestInit = {};
      ${call}
      await fetch(url, options);
    }`;
  const write = 'init.signal = AbortSignal.timeout(1000);';
  for (const [helper, call] of [
    [`function configure(init: RequestInit) { ${write} }`, 'configure(options);'],
    [`const configure = (url: string, init: RequestInit) => { ${write} };`, 'configure(url, options);'],
    [`const helpers = { configure(init: RequestInit) { ${write} } };`, 'helpers.configure(options);'],
    [
      `function inner(init: RequestInit) { ${write} } function outer(init: RequestInit) { inner(init); }`,
      'outer(options);',
    ],
  ]) {
    assert.equal(count(source(helper, call)), 0, helper);
  }
  for (const [helper, call] of [
    [`function configure(init: RequestInit) { ${write} }`, ''],
    ['function log(init: RequestInit) { console.log(init.method, init); log(init); }', 'log(options);'],
  ]) {
    assert.equal(count(source(helper, call)), 1, helper);
  }
});

test('a long chain of root-relative URL consts stays browser-only', () => {
  const chain = Array.from({ length: 12 }, (_, index) => `const u${index + 1} = flag ? u${index} : '/x';`).join(' ');
  const source = `export async function run(flag: boolean) { const u0 = '/x'; ${chain} await fetch(u12); }`;
  assert.equal(count(source), 0);
});

// Runs the rule over every call and counts symbol lookups, which grow with the work done.
function symbolLookups(source: string) {
  const options = { noLib: true, noResolve: true };
  const sourceFile = ts.createSourceFile('/scaling.ts', source, ts.ScriptTarget.ES2022, true);
  const host = ts.createCompilerHost(options, true);
  host.getSourceFile = (name) => (name === sourceFile.fileName ? sourceFile : undefined);
  const program = ts.createProgram([sourceFile.fileName], options, host);
  const checker = program.getTypeChecker();
  const result = { lookups: 0, findings: 0 };
  const counted = new Proxy(checker, {
    get(target, property, receiver) {
      if (property !== 'getSymbolAtLocation') return Reflect.get(target, property, receiver);
      return (node: ts.Node) => {
        result.lookups++;
        return target.getSymbolAtLocation(node);
      };
    },
  });
  // The rule reads only these three members.
  const context: PerformanceRuleContext = Object.create(null);
  Object.assign(context, { checker: counted, program, report: () => result.findings++ });
  (function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) check(node, context);
    ts.forEachChild(node, visit);
  })(sourceFile);
  return result;
}

test('a branching chain of URL consts is resolved once per const', () => {
  const links = 16;
  const consts = Array.from(
    { length: links },
    (_, index) => `const u${index}: string = f ? u${index + 1} : u${index + 1};`,
  ).join(' ');
  const source = `export async function run(f: boolean) { ${consts} const u${links}: string = '/x'; await fetch(u0); }`;
  const { lookups, findings } = symbolLookups(source);
  assert.equal(findings, 0);
  assert.ok(lookups < links * 10, `${lookups} symbol lookups`);
});

test('requests that share forwarding helpers do not rescan the file for each helper', () => {
  const size = 30;
  const helpers = Array.from({ length: size }, (_, index) => {
    const next = index + 1 < size ? `h${index + 1}(init);` : 'console.log(init);';
    return `function h${index}(init: object) { ${next} }`;
  }).join(' ');
  const requests = Array.from(
    { length: size },
    (_, index) => `export async function run${index}(url: string) { const o = {}; h0(o); await fetch(url, o); }`,
  ).join(' ');
  const { lookups, findings } = symbolLookups(`${helpers} ${requests}`);
  assert.equal(findings, size);
  assert.ok(lookups < size * size * 5, `${lookups} symbol lookups`);
});

test('Object.defineProperties that sets a limit before the request counts as a write', () => {
  const source = (descriptors: string) =>
    `export async function run(url: string, extra: PropertyDescriptorMap) {
      const options: RequestInit = {};
      Object.defineProperties(options, ${descriptors});
      await fetch(url, options);
    }`;
  assert.equal(count(source('{ signal: { value: AbortSignal.timeout(1000) } }')), 0);
  assert.equal(count(source('extra')), 0);
  assert.equal(count(source("{ method: { value: 'GET' } }")), 1);
});

test('writes made by an imported helper count as writes to the options', () => {
  const files = {
    'configure.ts': `
      export function limit(init: RequestInit) { init.signal = AbortSignal.timeout(1000); }
      export function describe(init: RequestInit) { return init.method; }
      export function overloaded(init: RequestInit): void;
      export function overloaded(init: RequestInit) { init.signal = AbortSignal.timeout(1000); }
      export default limit;`,
    'index-barrel.ts': "export { limit as barrelLimit } from './configure';",
  };
  const source = (imports: string, call: string) =>
    `${imports}
    export async function run(url: string) {
      const options: RequestInit = {};
      ${call}
      await fetch(url, options);
    }`;
  for (const [imports, call] of [
    ["import { limit } from './configure';", 'limit(options);'],
    ["import configure from './configure';", 'configure(options);'],
    ["import * as helpers from './configure';", 'helpers.limit(options);'],
    ["import { barrelLimit } from './index-barrel';", 'barrelLimit(options);'],
    ["import { overloaded } from './configure';", 'overloaded(options);'],
  ]) {
    assert.equal(count(source(imports, call), files), 0, imports);
  }
  for (const [imports, call] of [
    ["import { describe } from './configure';", 'describe(options);'],
    ["import { limit } from './missing';", 'limit(options);'],
  ]) {
    assert.equal(count(source(imports, call), files), 1, imports);
  }
});

test('a member of the options that runs code using this counts as a write', () => {
  const source = (member: string, use: string) =>
    `export async function run(url: string) {
      const options = { method: 'GET', ${member} };
      ${use}
      await fetch(url, options);
    }`;
  const write = 'Object.assign(this, { signal: AbortSignal.timeout(1000) });';
  for (const [member, use] of [
    [`configure() { ${write} }`, "options['configure']();"],
    [`configure() { ${write} }`, 'options.configure();'],
    [`configure: function () { ${write} }`, 'options.configure();'],
    [`get ready() { ${write} return true; }`, 'console.log(options.ready);'],
    [`set mode(value: string) { ${write} }`, "options.mode = 'x';"],
  ]) {
    assert.equal(count(source(member, use)), 0, `${member} ${use}`);
  }
  for (const [member, use] of [
    [`configure() { ${write} }`, ''],
    [`configure() { ${write} }`, 'console.log(options.method);'],
    ["describe() { return 'request'; }", 'options.describe();'],
  ]) {
    assert.equal(count(source(member, use)), 1, `${member} ${use}`);
  }
});

test('the fix is withheld when a namespace replaces AbortSignal', (context) => {
  const source = `namespace AbortSignal { export const any = 1; }
    export async function run(url: string) { await fetch(url); }`;
  assert.equal(fixed(context, source), undefined);
});
