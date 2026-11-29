import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { executable } from '../../../lib/performance/engine/native-runtime.js';

const useNative = process.env.PERF_CHECK_TEST_NATIVE === '1';
let skip = false;
if (useNative) {
  try {
    executable();
  } catch {
    skip = true;
  }
}

const schema = [
  'datasource db {',
  '  provider = "postgresql"',
  '}',
  'model Order {',
  '  id Int @id',
  '  reference String',
  '}',
].join('\n');

test('Prisma fallback shares one package walk per scan and refreshes schema ownership', { skip }, async (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-prisma-inventory-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (name: string, contents: string) => {
    const filename = path.join(root, name);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
    return filename;
  };
  write('pnpm-workspace.yaml', 'packages: ["apps/*", "packages/*"]\n');
  write('packages/database/package.json', '{"name":"database"}');
  write('packages/database/prisma/schema.prisma', schema);
  const appFiles = ['first', 'second'].map((name) => {
    write(`apps/${name}/package.json`, JSON.stringify({ name }));
    return write(
      `apps/${name}/src/orders.ts`,
      [
        'declare const prisma: any;',
        'export async function orders() {',
        ...Array.from(
          { length: 6 },
          (_, index) => `  await prisma.order.findMany({ where: { reference: "${index}" } });`,
        ),
        '  await prisma.invoice.findMany({ where: { reference: "new" } });',
        '}',
      ].join('\n'),
    );
  });
  const directoryReads = context.mock.method(fs, 'readdirSync');
  const scan = useNative
    ? (await import('../../../lib/performance/engine/native.js')).analyzeNative
    : (await import('../../../lib/performance/projects.js')).analyzeSources;
  const run = () => {
    const report = scan({ files: appFiles });
    assert.ok('findings' in report);
    return report.findings.filter((finding) => finding.ruleId === 'index-missing-filter');
  };
  const repositoryReads = () =>
    directoryReads.mock.calls.filter(({ arguments: [directory] }) => path.resolve(String(directory)) === root).length;

  const initial = run();
  assert.equal(initial.length, 12);
  assert.equal(repositoryReads(), 1);
  assert.deepEqual(run(), initial);
  assert.equal(repositoryReads(), 2);

  write('packages/second-database/package.json', '{"name":"second-database"}');
  write(
    'packages/second-database/prisma/schema.prisma',
    schema + '\nmodel Invoice {\n  id Int @id\n  reference String\n}\n',
  );
  const refreshed = run();
  assert.equal(refreshed.length, appFiles.length);
  assert.ok(refreshed.every((finding) => finding.message.includes('Invoice.reference')));
  assert.equal(repositoryReads(), 3);

  if (useNative) return;
  const { analyzeFile } = await import('../../../lib/performance/analyze.js');
  const { default: ts } = await import('typescript');
  const program = ts.createProgram(appFiles, { noLib: true, types: [] });
  const sourceFile = program.getSourceFile(appFiles[0]);
  assert.ok(sourceFile);
  // Editor callers can analyze a file directly, outside a project scan.
  const inEditor = analyzeFile(program, sourceFile).filter(({ ruleId }) => ruleId === 'index-missing-filter');
  assert.equal(inEditor.length, 1);
  assert.equal(inEditor[0].message, refreshed[0].message);
  assert.equal(repositoryReads(), 4);
});
