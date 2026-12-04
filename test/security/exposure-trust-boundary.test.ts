// trust-boundary-violation: request data written into application-wide state (Express app.locals,
// Koa app.context). Validated values, constants and per-user stores such as the session are silent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintBothWays, stubs } from './helpers.js';
import type { LocatedFinding } from '../types/security.js';

const ruleId = 'trust-boundary-violation';

function route(...body: string[]) {
  return [
    "import express from 'express';",
    'const app = express();',
    "app.post('/banner', (req: any, res) => {",
    ...body,
    '});',
  ].join('\n');
}

function findingLines(source: string) {
  const { typed } = lintBothWays(source, stubs.express);
  return typed.filter((finding: LocatedFinding) => finding.ruleId === ruleId).map((finding) => finding.line);
}

test('request data stored in app.locals or Koa app.context is reported', () => {
  const source = route(
    'req.app.locals.announcement = String(req.query.text);',
    "res.app.locals['banner'] = req.body.banner;",
    'Object.assign(req.app.locals, { motd: req.body.motd, fixed: 1 });',
    'const text = `${req.headers.referer}`;',
    'app.locals.announcement = text;',
  );
  assert.deepEqual(findingLines(source), [4, 5, 6, 8]);
});

test('Koa middleware storing request data in app.context is reported', () => {
  const source = [
    'export const banner = async (ctx: any) => {',
    '  ctx.app.context.announcement = String(ctx.query.text);',
    '  ctx.body = { ok: true };',
    '};',
  ].join('\n');
  assert.deepEqual(findingLines(source), [2]);
});

test('validated values, constants, sessions and per-request locals are silent', () => {
  const source = route(
    'const value = String(req.query.text);',
    "if (!/^[a-zA-Z0-9 _.-]+$/.test(value)) { res.send('invalid'); return; }",
    'req.app.locals.announcement = value;',
    'req.app.locals.count = parseFloat(String(req.query.count));',
    "req.app.locals.updatedAt = 'now';",
    'req.session.data = String(req.query.text);',
    'res.locals.banner = req.body.banner;',
    'Object.assign(req.session, { banner: req.body.banner });',
  );
  assert.deepEqual(findingLines(source), []);
});

test('a request-local object named app and request data under an app key are silent', () => {
  const source = route(
    "const app = { locals: { banner: '' } };",
    'app.locals.banner = req.body.banner;',
    'req.body.app.locals.banner = req.query.text;',
  );
  assert.deepEqual(findingLines(source), []);
});

test('an app parameter typed as an Express application is reported', () => {
  const source = [
    "import type { Application, Request } from 'express';",
    'export function mount(app: Application) {',
    "  app.post('/banner', (req: Request) => {",
    '    app.locals.banner = req.body.banner;',
    '  });',
    '}',
  ].join('\n');
  assert.deepEqual(findingLines(source), [4]);
});

test('an app parameter typed as a local or unrelated Application is silent', () => {
  const mount = (imports: string) =>
    [
      "import express from 'express';",
      "import type { Request } from 'express';",
      imports,
      'const server = express();',
      'export function mount(app: Application) {',
      "  server.post('/banner', (req: Request) => {",
      '    app.locals.banner = req.body.banner;',
      '  });',
      '}',
    ].join('\n');
  assert.deepEqual(findingLines(mount('class Application { locals: Record<string, unknown> = {}; }')), []);
  assert.deepEqual(findingLines(mount("import type { Application } from './models';")), []);
  assert.deepEqual(findingLines(mount("import type { Application } from 'express';")), [7]);
});

test('an app parameter typed as an Express Response is per-request state and silent', () => {
  const source = [
    "import express from 'express';",
    "import type { Request, Response } from 'express';",
    'const server = express();',
    "server.post('/banner', (req: Request, app: Response) => {",
    '  app.locals.banner = req.body.banner;',
    '});',
  ].join('\n');
  assert.deepEqual(findingLines(source), []);
});

test('an app parameter typed as a resolved Express Application is reported', () => {
  const files = {
    'node_modules/express/index.d.ts': [
      'export interface Request { body: any }',
      'export interface Response { locals: Record<string, unknown> }',
      'export interface Application { locals: Record<string, unknown>;',
      '  post(path: string, handler: (req: Request, res: Response) => unknown): void }',
    ].join('\n'),
  };
  const source = [
    "import type { Application, Request, Response } from 'express';",
    'export function mount(app: Application) {',
    "  app.post('/banner', (req: Request, res: Response) => {",
    '    app.locals.banner = req.body.banner;',
    '    res.locals.banner = req.body.banner;',
    '  });',
    '}',
    'export function handle(req: Request, app: Response) {',
    '  app.locals.banner = req.body.banner;',
    '}',
  ].join('\n');
  const { typed } = lintBothWays(source, files);
  assert.deepEqual(
    typed.filter((finding: LocatedFinding) => finding.ruleId === ruleId).map((finding) => finding.line),
    [4],
  );
});

test('a property a later spread or source replaces is not stored', () => {
  const source = route(
    "Object.assign(app.locals, { banner: req.body.banner, ...{ banner: 'Welcome' } });",
    "Object.assign(app.locals, { banner: req.body.banner }, { banner: 'Welcome' });",
    'Object.assign(app.locals, { banner: req.body.banner, ...defaults });',
    "Object.assign(app.locals, { banner: req.body.banner, ...{ title: 'Welcome' } });",
    "Object.assign(app.locals, { ...{ banner: 'Welcome' }, banner: req.body.banner });",
  );
  assert.deepEqual(findingLines(`${source}\ndeclare const defaults: object;`), [7, 8]);
});

test('LDAP filter escaping does not clear a value stored in app-wide state', () => {
  const source = route(
    'const escaped = String(req.query.text).replace(/[\\\\*()\\0]/g, (char: string) => `\\\\${char.charCodeAt(0).toString(16)}`);',
    'req.app.locals.announcement = escaped;',
  );
  assert.deepEqual(findingLines(source), [5]);
});
