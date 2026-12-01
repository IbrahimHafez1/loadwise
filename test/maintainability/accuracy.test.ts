import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempDirectory } from '../shared/temp-project.js';
import ts from 'typescript';
import { analyzeArchitecture } from '../../lib/maintainability/architecture/architecture.js';
import { defaultLimits } from '../../lib/maintainability/quality/limits.js';
import { scan } from '../../lib/maintainability/scan.js';
import type { MaintainabilityPolicy } from '../../lib/maintainability/types/policy.js';

function cycleFindings(contents: FileMap, compilerOptions = {}) {
  const names = new Set(Object.keys(contents));
  const files = [...names].map((file) => ({
    file,
    compilerOptions,
    sourceFile: ts.createSourceFile('/repo/' + file, contents[file], ts.ScriptTarget.Latest, true),
  }));
  function resolve(specifier: string) {
    return specifier.startsWith('.')
      ? [specifier.slice(2) + '.ts'].find((candidate) => names.has(candidate))
      : undefined;
  }
  return analyzeArchitecture({ files, resolve, boundaries: [] }).filter((row) => row.ruleId === 'dependency-cycle');
}

test('entity imports read only inside relation callbacks do not form a load-time cycle', () => {
  const entity = (own: string, other: string) =>
    `import { ManyToOne } from 'typeorm';\nimport { ${other} } from './${other}';\n` +
    `export class ${own} { @ManyToOne(() => ${other}, (peer) => peer.items) peer!: ${other}; }`;
  assert.equal(cycleFindings({ 'A.ts': entity('A', 'B'), 'B.ts': entity('B', 'A') }).length, 0);
});

test('imports read while the module loads still close a cycle', () => {
  const importer = (other: string, body: string) => `import { ${other} } from './${other}';\n${body}`;
  for (const [first, second] of [
    ['export const value = B;', 'export const other = A;'],
    ['export class A extends B {}', 'export const lazy = () => A;\nexport const other = A;'],
    ['@B() export class A {}', '@A() export class B {}'],
  ]) {
    const findings = cycleFindings({ 'A.ts': importer('B', first), 'B.ts': importer('A', second) });
    assert.equal(findings.length, 1, first);
  }
  const lazyOnly = {
    'A.ts': importer('B', 'export const make = () => B;'),
    'B.ts': importer('A', 'export const value = A;'),
  };
  assert.equal(cycleFindings(lazyOnly).length, 0);
});

test('decorator metadata types keep a cycle unless metadata is off, erased, or supplied via type thunk', () => {
  const service = (own: string, other: string, member: string, importClause = `{ ${other} }`) =>
    `import ${importClause} from './${other}';\n@Injectable() export class ${own} { ${member} }`;
  const cycle = (
    member: (other: string) => string,
    compilerOptions: Record<string, unknown> = { emitDecoratorMetadata: true },
    importClause?: (other: string) => string,
  ) =>
    cycleFindings(
      {
        'A.ts': service('A', 'B', member('B'), importClause?.('B')),
        'B.ts': service('B', 'A', member('A'), importClause?.('A')),
      },
      compilerOptions,
    );
  const ctor = (other: string) => `constructor(private peer: ${other}) {}`;
  const ctorFindings = cycle(ctor);
  assert.deepEqual(
    ctorFindings.map(({ ruleId, file, line, column }) => ({ ruleId, file, line, column })),
    [{ ruleId: 'dependency-cycle', file: 'A.ts', line: 1, column: 19 }],
  );
  const propFindings = cycle((other: string) => `@Inject() peer!: ${other};`);
  assert.deepEqual(
    propFindings.map(({ ruleId, file, line, column }) => ({ ruleId, file, line, column })),
    [{ ruleId: 'dependency-cycle', file: 'A.ts', line: 1, column: 19 }],
  );
  assert.equal(cycle(ctor, { emitDecoratorMetadata: false }).length, 0);
  assert.equal(cycle(ctor, { emitDecoratorMetadata: true }, (other: string) => `type { ${other} }`).length, 0);
  assert.equal(cycle(ctor, { emitDecoratorMetadata: true }, (other: string) => `{ type ${other} }`).length, 0);
  assert.equal(cycle((other: string) => `@Inject(forwardRef(() => ${other})) peer!: ${other};`).length, 0);
  assert.equal(cycle((other: string) => `@ManyToOne(() => ${other}) peer!: ${other};`).length, 0);
  assert.deepEqual(
    cycleFindings(
      {
        'A.ts':
          "import { B } from './B';\nexport function makeA() { @Injectable() class Local { constructor(private peer: B) {} } return Local; }",
        'B.ts': "import { makeA } from './A';\nexport const ref = makeA;\nexport class B {}",
      },
      { emitDecoratorMetadata: true },
    ),
    [],
  );
});

test('decorator arguments and static initializers run at class definition and keep a cycle', () => {
  const importer = (body: string) => `import { A } from './A';\n${body}`;
  const a = "import { B } from './B';\nexport const make = B;";
  for (const body of [
    'export class B { static peer = A.name; }',
    'export class B { @Inject(A) peer!: unknown; }',
    'export class B { @Inject(A) method() {} }',
    'export class B { method(@Inject(A) peer: unknown) {} }',
    'export class B { constructor(@Inject(A) peer: unknown) {} }',
  ]) {
    assert.equal(cycleFindings({ 'A.ts': a, 'B.ts': importer(body) }).length, 1, body);
  }
  const lazy = 'export class B { peer = A.name; method() { return A; } }';
  assert.equal(cycleFindings({ 'A.ts': a, 'B.ts': importer(lazy) }).length, 0);
});

import { createDuplicateIndex } from '../../lib/maintainability/quality/duplicates.js';
import type { FileMap } from '../types/project-files.js';

const sharedBody = `{
  const cleaned = input.trim();
  if (!cleaned || cleaned.length > 20) return fallback;
  const pieces = cleaned.split("-");
  return pieces.map(piece => piece.toLowerCase()).join("_");
}`;
const declaration = (name: string) => `function ${name}(input: string, fallback: string) ${sharedBody}`;

function duplicateFindings(files: FileMap) {
  const index = createDuplicateIndex();
  for (const [file, source] of Object.entries(files)) {
    index.add(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true), file);
  }
  return index.findings();
}

test('test-local setup closures nested in test callbacks are not duplicate implementations', () => {
  const nested = (name: string) => `describe('x', () => {\n${declaration(name)}\n});`;
  assert.equal(duplicateFindings({ 'a.test.ts': nested('one'), 'b.test.ts': nested('two') }).length, 0);
  // Top-level helpers shared between tests, and nested closures in production code, still report.
  assert.equal(duplicateFindings({ 'a.test.ts': declaration('one'), 'b.test.ts': declaration('two') }).length, 1);
  const production = (name: string) => `export function outer() {\n${declaration(name)}\n}`;
  assert.equal(duplicateFindings({ 'a.ts': production('one'), 'b.ts': production('two') }).length, 1);
});

test('standalone sample, fixture, seed, migration and per-release directories are not duplicate implementations', () => {
  for (const directory of [
    'sample/app',
    'examples/app',
    'integration/app',
    'src/migrations',
    'test/fixtures',
    'src/dev-seeder/data',
    'src/seeds',
    'src/upgrade-commands/2-34',
    'src/upgrades/v1.2.0',
  ]) {
    const files = { [directory + '/a.ts']: declaration('one'), 'src/b.ts': declaration('two') };
    assert.equal(duplicateFindings(files).length, 0, directory);
    const both = { [directory + '/a.ts']: declaration('one'), [directory + '/b.ts']: declaration('two') };
    assert.equal(duplicateFindings(both).length, 0, directory);
  }
  assert.equal(duplicateFindings({ 'src/a.ts': declaration('one'), 'src/b.ts': declaration('two') }).length, 1);
  // Live API versions are maintained side by side, so copies between them still count.
  assert.equal(duplicateFindings({ 'src/v1/a.ts': declaration('one'), 'src/v2/b.ts': declaration('two') }).length, 1);
});

test('scanning on worker threads gives the same result as a single thread, also with unparsable files', async (context) => {
  const policy: MaintainabilityPolicy = { exclude: [], boundaries: [], placement: [], limits: defaultLimits };
  const root = tempDirectory(context, 'maintainability-parallel-');
  const duplicated = (name: string) => `export ${declaration(name)}`;
  fs.writeFileSync(path.join(root, 'a.ts'), "import { b } from './b';\nexport const a = b;\n" + duplicated('one'));
  fs.writeFileSync(path.join(root, 'b.ts'), "import { a } from './a';\nexport const b = a;\n" + duplicated('two'));
  for (let index = 0; index < 40; index++)
    fs.writeFileSync(path.join(root, `f${index}.ts`), `export const v${index} = ${index};\n`);
  const single = await scan(root, policy, { parallelFrom: Infinity });
  const threaded = await scan(root, policy, { parallelFrom: 1 });
  assert.deepEqual(threaded, single);
  assert.ok(single.findings.some((row) => row.ruleId === 'duplicate-implementation'));
  assert.ok(single.findings.some((row) => row.ruleId === 'dependency-cycle'));
  fs.writeFileSync(path.join(root, 'f30.ts'), 'export const = ;\n');
  fs.writeFileSync(path.join(root, 'f10.ts'), 'export const = 1;\n');
  // Unparsable files are skipped with a note on both paths, so the reports still match.
  const reports: Awaited<ReturnType<typeof scan>>[] = [];
  for (const parallelFrom of [Infinity, 1]) reports.push(await scan(root, policy, { parallelFrom }));
  assert.deepEqual(reports[1], reports[0]);
  const [firstReport] = reports;
  assert.ok(firstReport);
  assert.deepEqual(
    firstReport.skippedFiles?.map((skipped) => skipped.file),
    ['f10.ts', 'f30.ts'],
  );
});
