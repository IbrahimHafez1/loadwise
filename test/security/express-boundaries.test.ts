import assert from 'node:assert/strict';
import test from 'node:test';
import { lintBothWays, stubs } from './helpers.js';

function contextualLines(source: string[], ruleId: string, files: Record<string, string> = {}): (number | undefined)[] {
  const { typed, untyped } = lintBothWays(source.join('\n'), { ...stubs.express, ...files });
  const projectFindings = typed.filter((finding) => finding.ruleId === ruleId);
  assert.ok(projectFindings.every((finding) => finding.contextualReason && !finding.fix));
  assert.deepEqual(
    projectFindings.map(({ line, column }) => [line, column]),
    untyped.filter((finding) => finding.ruleId === ruleId).map(({ line, column }) => [line, column]),
  );
  return projectFindings.map(({ line }) => line);
}

test('raw Content-Disposition checks request data within the filename parameter only', () => {
  const source = [
    "import express from 'express';",
    "import disposition from 'content-disposition';",
    'const app = express();',
    "const header = 'CONTENT-DISPOSITION';",
    "app.get('/download', (req, res) => {",
    '  const filename = req.query.filename;',
    '  const headerValue = `attachment; filename="${filename}.txt"`;',
    '  res.setHeader(header, headerValue);',
    '  res.set("content-disposition", "attachment; filename*=UTF-8\'\'" + req.query.localized);',
    '  res.setHeader("Content-Disposition", `attachment; comment="${filename}"; filename="safe.txt"`);',
    '  res.setHeader("Content-Disposition", `attachment; comment="note; filename=${filename}"`);',
    '  res.setHeader("Content-Disposition", "attachment; filename=\\"safe.txt\\"" + filename);',
    '  res.setHeader("Another-Header", `filename="${filename}"`);',
    '  res.setHeader("Content-Disposition", `attachment; filename="résumé.txt"`);',
    '  res.setHeader("Content-Disposition", `attachment; filename="report with \\"quotes\\".txt"`);',
    '  res.setHeader("Content-Disposition", disposition(filename));',
    '  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(filename)}"`);',
    '  const encoded = encodeURIComponent(filename);',
    '  res.setHeader("Content-Disposition", `attachment; filename="${encoded}"`);',
    '  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8\'\'${encodeURIComponent(filename)}`);',
    '  res.attachment(filename);',
    '  const e = { setHeader(_name: string, _value: string) {} };',
    '  e.setHeader(header, headerValue);',
    '});',
  ];
  assert.deepEqual(contextualLines(source, 'raw-content-disposition-filename'), [7, 9]);
});

test('the verifier boundary distinguishes prior mounts and verifies the same event body', () => {
  const source = [
    "import express from 'express';",
    "import Stripe from 'stripe';",
    "import { PrismaClient } from '@prisma/client';",
    'const app = express();',
    'const store = new PrismaClient();',
    'declare const stripeApiKey: string;',
    'declare const signingKey: string;',
    'const stripe = new Stripe(stripeApiKey);',
    'declare function customVerifier(...args: unknown[]): void;',
    'const alias = app;',
    "alias.use('/Protected', customVerifier);",
    "app.post('/protected/stripe', async (req, res) => {",
    "  const signature = req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.data.object } });',
    '});',
    "app.post('/stripe', async (req, res) => {",
    "  const signature = req.get('stripe-signature');",
    "  stripe.webhooks.constructEvent('separate inert sample', signature, signingKey);",
    '  await store.receipt.create({ data: { reference: req.body.data.object } });',
    '});',
  ];
  assert.deepEqual(contextualLines(source, 'webhook-body-without-verification'), [19]);
});

test('Stripe webhook body writes require provider evidence and a known middleware chain', () => {
  const source = [
    "import express from 'express';",
    "import Stripe from 'stripe';",
    "import { PrismaClient } from '@prisma/client';",
    'const app = express();',
    'const store = new PrismaClient();',
    'declare const stripeApiKey: string;',
    'declare const signingKey: string;',
    'const stripe = new Stripe(stripeApiKey);',
    'declare function customVerifier(...args: unknown[]): void;',
    "app.post('/stripe/unsigned', async (req, res) => {",
    "  const signature = req.get('Stripe-Signature');",
    '  if (!signature) return res.sendStatus(400);',
    '  await store.receipt.create({ data: { reference: req.body.data.object } });',
    '});',
    "app.post('/stripe/signed', express.raw({ type: 'application/json' }), async (req, res) => {",
    "  const signature = req.headers['stripe-signature'];",
    '  const event = stripe.webhooks.constructEvent(req.body, signature, signingKey);',
    '  await store.receipt.create({ data: { reference: event.data.object } });',
    '});',
    "app.post('/stripe/custom', customVerifier, async (req, res) => {",
    "  const signature = req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.data.object } });',
    '});',
    "app.post('/webhook', async (req, res) => {",
    '  await store.receipt.create({ data: { reference: req.body.data.object } });',
    '});',
    "app.post('/stripe/read', async (req, res) => {",
    "  const signature = req.get('stripe-signature');",
    '  const row = await store.receipt.findUnique({ where: { reference: req.body.id } });',
    '  return res.send(row);',
    '});',
  ];
  assert.deepEqual(contextualLines(source, 'webhook-body-without-verification'), [13]);
});

test('webhook review distinguishes plain body parsers from possible verification middleware', () => {
  const source = [
    "import express from 'express';",
    "import bodyParser from 'body-parser';",
    "import { PrismaClient } from '@prisma/client';",
    'const store = new PrismaClient();',
    'declare function verify(...args: unknown[]): void;',
    'declare const options: object;',
    'const app = express();',
    "app.post('/stripe/plain', express.json(), async (req, res) => {",
    "  const signature = req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.data.object } });',
    '});',
    "app.post('/stripe/local', express.raw({ ['verify']: verify }), async (req, res) => {",
    "  const signature = req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.data.object } });',
    '});',
    "app.post('/stripe/unknown', express.json(options), async (req, res) => {",
    "  const signature = req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.data.object } });',
    '});',
    "app.use('/stripe/mounted', bodyParser.json({ verify }));",
    "app.post('/stripe/mounted', async (req, res) => {",
    "  const signature = req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.data.object } });',
    '});',
  ];
  assert.deepEqual(contextualLines(source, 'webhook-body-without-verification'), [10]);
});

test('webhook review leaves mounted routers and earlier matching registrations unclassified', () => {
  const source = [
    "import express from 'express';",
    "import { PrismaClient } from '@prisma/client';",
    'const store = new PrismaClient();',
    'declare function verify(...args: unknown[]): void;',
    'const app = express();',
    'const router = express.Router();',
    'const exported = express();',
    'export { exported as webhookApp };',
    "app.use('/hooks', verify, router);",
    "app.all('/stripe', verify);",
    "app.post('/another', verify);",
    "router.post('/example', async (req, res) => {",
    "  req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.id } });',
    '});',
    "exported.post('/example', async (req, res) => {",
    "  req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.id } });',
    '});',
    "app.post('/stripe', async (req, res) => {",
    "  req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.id } });',
    '});',
    "app.post('/another', async (req, res) => {",
    "  req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.id } });',
    '});',
    "app.post('/unrelated', async (req, res) => {",
    "  req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.id } });',
    '});',
  ];
  const files = {
    'parent.ts': [
      "import express from 'express';",
      "import { webhookApp } from './main.js';",
      'declare function verify(...args: unknown[]): void;',
      'const parent = express();',
      "parent.use('/hooks', verify, webhookApp);",
    ].join('\n'),
  };
  assert.deepEqual(contextualLines(source, 'webhook-body-without-verification', files), [30]);
});

test('webhook review sees an app alias referenced by a function declared earlier', () => {
  const app = [
    "import express from 'express';",
    "import { PrismaClient } from '@prisma/client';",
    'const store = new PrismaClient();',
    'declare function verify(...args: unknown[]): void;',
    'const app = express();',
  ];
  const route = [
    "alias.post('/stripe', async (req, res) => {",
    "  req.get('stripe-signature');",
    '  await store.receipt.create({ data: { reference: req.body.id } });',
    '});',
  ];
  const rule = 'webhook-body-without-verification';
  const forwardAlias = [
    ...app,
    'function configure() { alias.use(verify); }',
    'const alias = app;',
    'configure();',
    ...route,
  ];
  assert.deepEqual(contextualLines(forwardAlias, rule), []);
  const verifyingParser = [...app, 'const alias = app;', 'alias.use(express.raw({ verify }));', ...route];
  assert.deepEqual(contextualLines(verifyingParser, rule), []);
  const parserOnly = [...app, 'const alias = app;', 'alias.use(express.raw());', ...route];
  assert.deepEqual(contextualLines(parserOnly, rule), [10]);
});
