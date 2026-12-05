import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createTempDirectory, removeTempDirectory } from '../../shared/temp-project.js';
import { once, EventEmitter } from 'node:events';
import { watchProject } from '../../../lib/performance/cli/watch.js';
import type { Finding } from '../../../lib/shared/types.js';

const retryIntervalMs = 5_000;
const retryAttempts = 8;

type WatchResult = Parameters<Parameters<typeof watchProject>[1]['onResult']>[0];

test('each watch refresh discovers Prisma schema packages once and updates count fixes', (context) => {
  const directory = createTempDirectory('loadwise-prisma-watch-');
  const write = (name: string, content: string) => {
    const filename = path.join(directory, name);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, content);
    return filename;
  };
  write('pnpm-workspace.yaml', 'packages: ["packages/*"]');
  const policy = write('loadwise.json', '{}');
  const config = write(
    'tsconfig.json',
    '{"compilerOptions":{"target":"ES2022","lib":["ES2022"],"types":[]},"files":["src/first/orders.ts","src/second/orders.ts"]}',
  );
  const source = [
    'declare const prisma: any;',
    'export async function exists() {',
    '  if ((await prisma.order.count({ where: { ref: 1 } })) > 0) return true;',
    '  return (await prisma.order.count({ where: { ref: 2 } })) > 0;',
    '}',
  ].join('\n');
  write('src/first/orders.ts', source);
  write('src/second/orders.ts', source);
  write('packages/database/package.json', '{}');
  write('packages/database/prisma/schema.prisma', 'model Order {\n  id Int @id\n  ref Int\n}');
  const directories = context.mock.method(fs, 'readdirSync');
  const policies = context.mock.method(fs, 'watchFile');
  const updates: WatchResult[] = [];
  const watch = watchProject(config, {
    onResult: (result) => updates.push(result),
    onError: (error) => {
      throw error;
    },
    policySource: { filename: policy, read: () => undefined },
  });
  context.after(() => {
    watch.close();
    removeTempDirectory(directory);
  });
  const idFields = (index: number) =>
    updates[index].findings
      .filter(({ ruleId }) => ruleId === 'prisma-count-for-existence')
      .map(({ idField }) => idField);
  const rootReads = () =>
    directories.mock.calls.filter(({ arguments: [filename] }) => path.resolve(String(filename)) === directory).length;
  assert.deepEqual(idFields(0), ['id', 'id', 'id', 'id']);
  assert.equal(rootReads(), 1);

  write('packages/second-database/package.json', '{}');
  write('packages/second-database/prisma/schema.prisma', 'model Order {\n  alt Int @id\n  ref Int\n}');
  const stat = fs.statSync(policy);
  policies.mock.calls[0].result?.emit('change', stat, stat);
  assert.equal(updates.length, 2);
  assert.deepEqual(idFields(1), [undefined, undefined, undefined, undefined]);
  assert.equal(rootReads(), 2);
});

test('the watch refresh rereads Next env publication when its config or nearest package changes', (context) => {
  const directory = createTempDirectory('loadwise-next-watch-');
  const src = path.join(directory, 'src');
  fs.mkdirSync(src);
  const config = path.join(directory, 'tsconfig.json');
  fs.writeFileSync(config, '{"compilerOptions":{"types":[],"noLib":true},"files":["src/client.ts"]}');
  fs.writeFileSync(path.join(directory, 'package.json'), '{}');
  fs.writeFileSync(path.join(src, 'client.ts'), "'use client'; export const url = process.env.apiUrl;");
  const polls = context.mock.method(fs, 'watchFile');
  const reports: boolean[] = [];
  const watch = watchProject(config, {
    onResult: ({ findings }) => reports.push(findings.some(({ ruleId }) => ruleId === 'next-server-env-in-client')),
    onError: (error) => {
      throw error;
    },
  });
  context.after(() => {
    watch.close();
    removeTempDirectory(directory);
  });
  function writeWatchedFile(filename: string, content: string): void {
    const poll = polls.mock.calls.find(({ arguments: [file] }) => path.resolve(String(file)) === filename)?.result;
    assert.ok(poll, filename);
    fs.writeFileSync(filename, content);
    const stat = fs.statSync(filename);
    poll.emit('change', stat, stat);
  }
  writeWatchedFile(path.join(directory, 'next.config.js'), "module.exports = { env: { apiUrl: '' } }");
  writeWatchedFile(path.join(src, 'package.json'), '{}');
  assert.deepEqual(reports, [true, false, true]);
});

test(
  'watch reports complete snapshots, follows dependency edits, and recovers from invalid inputs',
  { timeout: 90_000 },
  async (context) => {
    const directory = createTempDirectory('loadwise-watch-');
    const config = path.join(directory, 'tsconfig.json');
    const route = path.join(directory, 'route.ts');
    const model = path.join(directory, 'model.ts');
    const runtime = path.join(directory, 'runtime.d.ts');
    const validConfig = JSON.stringify({
      compilerOptions: { target: 'ES2022', lib: ['ES2022'], types: [], incremental: true },
      files: ['route.ts', 'model.ts', 'runtime.d.ts'],
    });
    const slowRoute = `import type { Labels, ItemDelegate } from './model';
export function select(ids: string[], labels: Labels) {
  return ids.filter(id => labels.includes(id));
}
export async function count(items: ItemDelegate) { return (await items.findMany()).length; }`;
    const freshRoute = 'export const count = 1;';
    const modelText = `// This is code generated by Prisma
import type { Item } from '@prisma/client/runtime/fixture';
export interface ItemDelegate { findMany(): Promise<Item[]> }
export type Labels = string[];`;
    fs.writeFileSync(config, validConfig);
    fs.writeFileSync(route, slowRoute);
    fs.writeFileSync(model, modelText);
    fs.writeFileSync(
      runtime,
      "declare module '@prisma/client/runtime/fixture' { export interface Item { id: string } }",
    );
    // oxlint-disable-next-line prefer-const -- the cleanup hook below closes it, so it is declared before it is assigned
    let watch: ReturnType<typeof watchProject> | undefined;
    context.after(() => {
      watch?.close();
      removeTempDirectory(directory);
    });
    const updates = new EventEmitter();
    const callbacks = {
      onResult: (result: WatchResult) => updates.emit('update', result),
      onError: (error: unknown) => updates.emit('update', error),
    };
    // Each step is named in the test output, so a missed file event shows which edit it was.
    // macOS can drop the event for a write made soon after the watcher started, so the change is
    // repeated until the watcher reports it instead of waiting once for a fixed time.
    async function change(description: string, apply: () => void) {
      context.diagnostic(description);
      const received = once(updates, 'update');
      let arrived = false;
      void received.then(() => {
        arrived = true;
      });
      for (let attempt = 0; attempt < retryAttempts && !arrived; attempt++) {
        apply();
        await Promise.race([received, new Promise((resolve) => setTimeout(resolve, retryIntervalMs))]);
      }
      return (await received)[0];
    }
    function edit(filename: string, text: string) {
      return change(`editing ${path.basename(filename)}: ${text.slice(0, 40)}`, () => fs.writeFileSync(filename, text));
    }

    const initial = once(updates, 'update');
    watch = watchProject(config, callbacks);
    const [first] = await initial;
    assert.equal(first.scannedFiles, 2);
    assert.deepEqual(
      first.findings.map((finding: Finding) => finding.ruleId),
      ['array-repeated-membership', 'prisma-count-materialization'],
    );

    const headerEdit = await edit(model, modelText.replace('This is code generated by Prisma', 'Application model'));
    assert.deepEqual(
      headerEdit.findings.map((finding: Finding) => finding.ruleId),
      ['array-repeated-membership'],
    );
    const dependencyEdit = await edit(
      model,
      modelText.replace('type Labels = string[];', 'interface Labels { includes(id: string): boolean }'),
    );
    assert.deepEqual(
      dependencyEdit.findings.map((finding: Finding) => finding.ruleId),
      ['prisma-count-materialization'],
    );
    const restored = await edit(model, modelText);
    assert.deepEqual(restored, first);
    const invalidCode = await edit(route, 'const = ;');
    assert.ok(invalidCode instanceof Error);
    assert.match(invalidCode.message, /route\.ts/);
    assert.deepEqual(await edit(route, freshRoute), { scannedFiles: 2, findings: [] });
    const invalidConfig = await edit(config, '{ "compilerOptions": { "badOption": true } }');
    assert.ok(invalidConfig instanceof Error);
    assert.match(invalidConfig.message, /badOption/);
    const incompatibleConfig = await edit(
      config,
      JSON.stringify({
        compilerOptions: { module: 'ESNext', moduleResolution: 'NodeNext' },
        files: ['route.ts', 'model.ts', 'runtime.d.ts'],
      }),
    );
    assert.ok(incompatibleConfig instanceof Error);
    assert.match(incompatibleConfig.message, /module.*NodeNext/);
    assert.deepEqual(await edit(config, validConfig), { scannedFiles: 2, findings: [] });
    const missingConfig = await change('deleting tsconfig.json', () => fs.rmSync(config, { force: true }));
    assert.ok(missingConfig instanceof Error);
    assert.match(missingConfig.message, /config does not exist/);
    assert.deepEqual(await edit(config, validConfig), { scannedFiles: 2, findings: [] });
    assert.deepEqual(fs.readdirSync(directory).sort(), ['model.ts', 'route.ts', 'runtime.d.ts', 'tsconfig.json']);
  },
);
