// Request data of Next.js, Hono, Fastify, Koa and tRPC handlers reaches SQL text; the same code outside
// a handler does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceFileNamed } from './helpers.js';
import { withProgram } from '../performance/helpers.js';
import type { ProgramAdapter } from '../../lib/shared/types.js';
import type { LocatedFinding } from '../types/security.js';
import { analyzeFile } from '../../lib/security/analyze.js';

const RULE_ID = 'prisma-raw-unsafe-dynamic';
const prelude = 'declare const prisma: any;\n';
const preludeLines = prelude.split('\n').length - 1;

// Lines (relative to `body`) of default findings of the rule in a file called `fileName`.
function taintedLines(fileName: string, body: string, directive = '') {
  const source = directive + prelude + body;
  const offset = preludeLines + directive.split('\n').length - 1;
  const findings = withProgram('', { [fileName]: source }, (program: ProgramAdapter) =>
    analyzeFile(program, sourceFileNamed(program, fileName)),
  );
  return findings
    .filter((finding: LocatedFinding) => finding.ruleId === RULE_ID && !finding.contextualReason)
    .map((finding: LocatedFinding) => finding.line - offset);
}

test('Next App Router handler parameters are request data whatever they are called', () => {
  const body = [
    'export async function GET(incoming: Request, { params }: { params: { id: string } }) {',
    '  const sort = new URL(incoming.url).searchParams.get("sort");',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE id = ${params.id}`);',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t ORDER BY ${(incoming as any).nextUrl.searchParams.get("sort")}`);',
    '}',
    'export const POST = async (input: Request) => prisma.$queryRawUnsafe(await input.text());',
    'function helper(params: { id: string }) { return prisma.$queryRawUnsafe(`SELECT ${params.id}`); }',
  ].join('\n');
  assert.deepEqual(taintedLines('app/api/users/route.ts', body), [3, 4, 6]);
  assert.deepEqual(taintedLines('lib/users.ts', body), []);
});

test('Next Pages API default exports read req.query and req.body', () => {
  const body = [
    'export default async function (incoming: any, outgoing: any) {',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE a = ${incoming.query.a}`);',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE b = ${incoming.body.b}`);',
    '}',
  ].join('\n');
  assert.deepEqual(taintedLines('pages/api/users.ts', body), [2, 3]);
  assert.deepEqual(taintedLines('lib/users.ts', body), []);
});

test('server action arguments and FormData entries are request data', () => {
  const body = [
    'export async function search(term: string, form: FormData) {',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE a = ${term}`);',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE b = ${form.get("b")}`);',
    '}',
    'async function internal(term: string) { await prisma.$queryRawUnsafe(`SELECT ${term}`); }',
  ].join('\n');
  assert.deepEqual(taintedLines('actions.ts', body, "'use server';\n"), [2, 3]);
  assert.deepEqual(taintedLines('actions.ts', body), []);
  const inline = [
    'export function Page() {',
    '  async function save(term: string) {',
    "    'use server';",
    '    await prisma.$queryRawUnsafe(`SELECT ${term}`);',
    '  }',
    '  return save;',
    '}',
  ].join('\n');
  assert.deepEqual(taintedLines('page.ts', inline), [4]);
});

test('Hono context reads are request data', () => {
  const body = [
    "import { Hono } from 'hono';",
    'const app = new Hono();',
    "app.get('/users', async (c) => {",
    "  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE a = ${c.req.query('a')}`);",
    "  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE b = ${c.req.param('b')}`);",
    '  const payload = await c.req.json();',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE c = ${payload.c}`);',
    "  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE d = ${c.req.valid('json').d}`);",
    '  return c.json({});',
    '});',
    "app.get('/safe', async (c) => { await prisma.$queryRawUnsafe(`SELECT ${c.get('tenant')}`); return c.text(''); });",
  ].join('\n');
  assert.deepEqual(taintedLines('main.ts', body), [4, 5, 7, 8]);
});

test('Fastify request fields are request data in route calls and route options', () => {
  const body = [
    "import fastify from 'fastify';",
    'const server: any = fastify();',
    "server.get('/a', async (incoming: any) => prisma.$queryRawUnsafe(`SELECT ${incoming.query.a}`));",
    "server.route({ method: 'POST', url: '/b', handler: async (incoming: any) => prisma.$queryRawUnsafe(`SELECT ${incoming.body.b}`) });",
    "server.get('/c', async (incoming: any) => prisma.$queryRawUnsafe(`SELECT ${incoming.user.id}`));",
  ].join('\n');
  assert.deepEqual(taintedLines('main.ts', body), [3, 4]);
});

test('Koa middleware exported from a route module reads ctx.request, ctx.params and cookies', () => {
  const body = [
    'export const show = async (ctx: any) => {',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE a = ${ctx.request.body.a}`);',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE b = ${ctx.params.b}`);',
    "  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE c = ${ctx.cookies.get('c')}`);",
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE d = ${ctx.request.querystring}`);',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE e = ${ctx.state.user.id}`);',
    '  ctx.body = { ok: true };',
    '};',
    'export async function list(ctx: any, next: any) {',
    "  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE f = ${ctx.query.f + ctx.get('x-f')}`);",
    '  ctx.status = 204;',
    '  await next();',
    '}',
  ].join('\n');
  assert.deepEqual(taintedLines('routes/users.ts', body), [2, 3, 4, 5, 10]);
});

test('a ctx parameter without a Koa-only use is not request data', () => {
  const body = [
    'export function draw(ctx: any) {',
    '  return prisma.$queryRawUnsafe(`SELECT * FROM t WHERE a = ${ctx.query.a}`);',
    '}',
    'export async function reply(ctx: any, other: any) {',
    '  ctx.body = other;',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE b = ${ctx.params.b}`);',
    '}',
  ].join('\n');
  assert.deepEqual(taintedLines('routes/users.ts', body), []);
});

test('a Koa-only use of a ctx a nested function declares does not make the outer ctx a Koa context', () => {
  const body = [
    'export function draw(ctx: any) {',
    '  const handler = (ctx: any) => { ctx.body = 1; };',
    '  return prisma.$queryRawUnsafe(`SELECT * FROM t WHERE a = ${ctx.query.a}`);',
    '}',
  ].join('\n');
  assert.deepEqual(taintedLines('routes/users.ts', body), []);
});

test('a Koa-only use inside a closure over the ctx parameter makes it a Koa context', () => {
  const body = [
    'export async function show(ctx: any) {',
    '  const done = () => { ctx.body = 1; };',
    '  await prisma.$queryRawUnsafe(`SELECT * FROM t WHERE a = ${ctx.query.a}`);',
    '  done();',
    '}',
  ].join('\n');
  assert.deepEqual(taintedLines('routes/users.ts', body), [3]);
});

test('a local Koa-shaped helper that is neither exported nor registered is not request data', () => {
  const body = [
    'function render(ctx: any) {',
    "  ctx.body = 'ok';",
    '  return prisma.$queryRawUnsafe(ctx.query.sql);',
    '}',
    'const helper = async (ctx: any) => {',
    '  ctx.status = 200;',
    '  await prisma.$queryRawUnsafe(ctx.query.sql);',
    '};',
    'export function run(context: any) { render(context); return helper(context); }',
  ].join('\n');
  assert.deepEqual(taintedLines('routes/users.ts', body), []);
});

test('an export list naming an unrelated top-level binding does not export a nested Koa-shaped helper', () => {
  const body = [
    'const show = 1;',
    'export function run(context: any) {',
    '  function show(ctx: any) {',
    "    ctx.body = 'ok';",
    '    return prisma.$queryRawUnsafe(ctx.query.sql);',
    '  }',
    '  return show(context);',
    '}',
    'export { show };',
  ].join('\n');
  assert.deepEqual(taintedLines('routes/users.ts', body), []);
  // A type-only export of a same-named type alias resolves to a non-alias symbol and must not throw.
  const typeExport = body
    .replace('const show = 1;', 'type show = string;')
    .replace('export { show };', 'export type { show as Show };');
  assert.deepEqual(taintedLines('routes/users.ts', typeExport), []);
});

test('Koa middleware exported through CommonJS, export lists or default exports is request data', () => {
  const lines = (exporting: string) =>
    taintedLines(
      'routes/users.js',
      [
        'const show = async (ctx) => {',
        '  ctx.body = await prisma.$queryRawUnsafe(ctx.query.sql);',
        '};',
        'function list(ctx) {',
        '  ctx.status = 204;',
        '  return prisma.$queryRawUnsafe(ctx.query.sql);',
        '}',
        exporting,
      ].join('\n'),
    );
  assert.deepEqual(lines('module.exports = { show, list };'), [2, 6]);
  assert.deepEqual(lines('module.exports = { show: show, other: list };'), [2, 6]);
  assert.deepEqual(lines('exports.show = show; module.exports.list = list;'), [2, 6]);
  assert.deepEqual(lines('export { show, list as other };'), [2, 6]);
  assert.deepEqual(lines('export default show;'), [2]);
  assert.deepEqual(lines("app.use(show); router.get('/list', list);"), [2, 6]);
  assert.deepEqual(
    taintedLines(
      'routes/users.js',
      'module.exports = async (ctx) => { ctx.body = await prisma.$queryRawUnsafe(ctx.query.sql); };',
    ),
    [1],
  );
  assert.deepEqual(
    taintedLines(
      'routes/users.js',
      'export default async (ctx) => { ctx.body = await prisma.$queryRawUnsafe(ctx.query.sql); };',
    ),
    [1],
  );
  assert.deepEqual(
    taintedLines(
      'routes/users.js',
      'module.exports = { async show(ctx) { ctx.body = await prisma.$queryRawUnsafe(ctx.query.sql); } };',
    ),
    [1],
  );
});

test('tRPC procedure input is request data', () => {
  const body = [
    'declare const publicProcedure: any, schema: object;',
    'const router = {',
    '  list: publicProcedure.input(schema).query(async ({ input }: any) => prisma.$queryRawUnsafe(`SELECT ${input.sort}`)),',
    '  other: publicProcedure.input(schema).query(async ({ ctx }: any) => prisma.$queryRawUnsafe(`SELECT ${ctx.tenant}`)),',
    '};',
  ].join('\n');
  assert.deepEqual(taintedLines('main.ts', body), [3]);
});
