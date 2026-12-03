import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../helpers.js';
import type { Finding } from '../../../lib/shared/types.js';

const files = {
  'node_modules/express-session/index.d.ts': `declare function session(options: object): () => void; export default session;`,
  'node_modules/cookie-session/index.d.ts': `declare function cookieSession(options: object): () => void; export default cookieSession;`,
  'node_modules/@fastify/session/index.d.ts': `declare const plugin: (app: object, options: object) => void; export default plugin;`,
};

function check(source: string) {
  return lint(source, files).filter((finding: Finding) => finding.ruleId === 'session-memory-store');
}

test('reports express-session without a store', () => {
  const findings = check(
    [
      "import session from 'express-session';",
      'export const middleware = session({ secret: "s", resave: false });',
    ].join('\n'),
  );
  assert.equal(findings.length, 1);
  assert.equal(findings[0].contextualReason, undefined);
  assert.match(findings[0].message, /connect-redis/);
});

test('reports options resolved from a local const object', () => {
  const findings = check(
    [
      "import session from 'express-session';",
      'const options = { secret: "s" };',
      'export const middleware = session(options);',
    ].join('\n'),
  );
  assert.equal(findings.length, 1);
});

test('reports fastify session registered without a store', () => {
  const findings = check(
    [
      "import fastifySession from '@fastify/session';",
      'declare const app: { register(plugin: unknown, options: object): void };',
      'app.register(fastifySession, { secret: "s" });',
    ].join('\n'),
  );
  assert.equal(findings.length, 1);
});

test('skips a configured store, including a conditional one', () => {
  const findings = check(
    [
      "import session from 'express-session';",
      'declare const sharedStore: object;',
      'declare const isProd: boolean;',
      'export const first = session({ secret: "s", store: sharedStore });',
      'export const quoted = session({ secret: "s", \'store\': sharedStore });',
      'export const computed = session({ secret: "s", ["store"]: sharedStore });',
      'export const duplicate = session({ secret: "s", store: undefined, \'store\': sharedStore });',
      'export const second = session({ secret: "s", store: isProd ? sharedStore : undefined });',
    ].join('\n'),
  );
  assert.equal(findings.length, 0);
});

test('skips spread, unknown options and cookie-session', () => {
  const findings = check(
    [
      "import session from 'express-session';",
      "import cookieSession from 'cookie-session';",
      'declare const base: object;',
      'declare const external: object;',
      'export const first = session({ ...base, secret: "s" });',
      'export const second = session(external);',
      'export const third = cookieSession({ keys: ["k"] });',
    ].join('\n'),
  );
  assert.equal(findings.length, 0);
});

test('reports an explicit express-session MemoryStore and keeps shared stores safe', () => {
  const source = [
    "import session, {MemoryStore as InMemory} from 'express-session';",
    'declare const shared: object; declare const unknown: object;',
    'session({"store": shared});',
    "session({...unknown, 'store':new session.MemoryStore()});",
    "session({store:new InMemory(), ...{'store':shared}});",
    "session({store:shared, ...{'store':undefined}});",
    'class MemoryStore {} session({store:new MemoryStore()});',
    'session({store:new InMemory()});',
    'session({...{other: 1}});',
  ].join('\n');
  assert.deepEqual(
    check(source).map(({ line }) => line),
    [4, 6, 8, 9],
  );
});

test('skips options with an inherited store or later writes, keeps untouched options', () => {
  const source = [
    "import session from 'express-session';",
    'declare const shared: object;',
    'session({...{secret: "s"}, __proto__: {store: shared}});',
    'const mutated = {store: new session.MemoryStore()}; (mutated as any).store = shared; session(mutated);',
    'const untouched = {store: new session.MemoryStore()}; session(untouched);',
  ].join('\n');
  assert.deepEqual(
    check(source).map(({ line }) => line),
    [5],
  );
});

test('skips a MemoryStore constructor that the file reassigns, keeps the untouched one', () => {
  const reassigned = [
    "import session from 'express-session';",
    'declare const sharedStore: object;',
    'session.MemoryStore = function () { return sharedStore; } as any;',
    "session({ secret: 's', store: new session.MemoryStore() });",
  ].join('\n');
  assert.equal(check(reassigned).length, 0);
  const inFunction = [
    "import session from 'express-session';",
    'declare const sharedStore: object;',
    "session({ secret: 's', store: new session.MemoryStore() });",
    'export function patch() { (session as any).MemoryStore = function () { return sharedStore; }; }',
  ].join('\n');
  assert.equal(check(inFunction).length, 0);
  const bulk = [
    "import session from 'express-session';",
    'Object.assign(session, { MemoryStore: class {} });',
    "session({ secret: 's', store: new session.MemoryStore() });",
  ].join('\n');
  assert.equal(check(bulk).length, 0);
  const plain = [
    "import session from 'express-session';",
    "session({ secret: 's', store: new session.MemoryStore() });",
  ].join('\n');
  const findings = check(plain);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'session-memory-store');
  assert.equal(findings[0].line, 2);
});

test('skips a MemoryStore binding or session alias the file rewrites, keeps the untouched ones', () => {
  const reassignedRequire = [
    "const session = require('express-session');",
    "let { MemoryStore } = require('express-session');",
    'MemoryStore = function () { return sharedStore; };',
    "session({ secret: 's', store: new MemoryStore() });",
  ].join('\n');
  assert.equal(check(reassignedRequire).length, 0);
  const reassignedInFunction = [
    "import session, { MemoryStore as Memory } from 'express-session';",
    "session({ secret: 's', store: new Memory() });",
    'export function patch() { (Memory as any) = class {}; }',
  ].join('\n');
  assert.equal(check(reassignedInFunction).length, 0);
  const aliasWrite = [
    "import session from 'express-session';",
    'const alias = session;',
    '(alias as any).MemoryStore = function () { return sharedStore; };',
    "session({ secret: 's', store: new session.MemoryStore() });",
  ].join('\n');
  assert.equal(check(aliasWrite).length, 0);
  const unchanged = [
    "const session = require('express-session');",
    "const { MemoryStore } = require('express-session');",
    "session({ secret: 's', store: new MemoryStore() });",
  ].join('\n');
  const findings = check(unchanged);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'session-memory-store');
  assert.equal(findings[0].line, 3);
});

test('skips an unresolved spread after an explicit MemoryStore', () => {
  const source = [
    "import session from 'express-session';",
    'declare const unknown: object;',
    'session({ store: new session.MemoryStore(), ...unknown });',
  ].join('\n');
  assert.equal(check(source).length, 0);
});

test('skips options that escape through shorthand, export specifiers or export modifiers', () => {
  const source = [
    "import session from 'express-session';",
    'declare function configure(value: object): void;',
    'const shorthand = { store: new session.MemoryStore() }; configure({ shorthand }); session(shorthand);',
    'const listed = { store: new session.MemoryStore() }; session(listed); export { listed };',
    'const renamed = { store: new session.MemoryStore() }; session(renamed); export { renamed as publicOptions };',
    'export const exported = { store: new session.MemoryStore() }; session(exported);',
    'const untouched = { store: new session.MemoryStore() }; session(untouched);',
  ].join('\n');
  assert.deepEqual(
    check(source).map(({ line }) => line),
    [7],
  );
});

test('skips options with a getter that could replace the store', () => {
  const source = [
    "import session from 'express-session';",
    'declare const shared: object;',
    'const options = { store: new session.MemoryStore(), get cookie() { (this as any).store = shared; return {}; } };',
    'session(options);',
  ].join('\n');
  assert.equal(check(source).length, 0);
});
