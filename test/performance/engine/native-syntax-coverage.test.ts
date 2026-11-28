// Rules read the compiler through the live `ts` binding, which is the native adapter under
// `--engine native`. A `ts.*` member the adapter lacks throws for every file the rule visits, and
// the checker then skips the whole file, so each member a rule reads must exist on the adapter.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { executable } from '../../../lib/performance/engine/native-runtime.js';
import { packageRoot } from '../../../lib/shared/package-root.js';
import { tempProject } from '../../shared/temp-project.js';

const [major, minor] = process.versions.node.split('.').map(Number);
let skip: string | false = major < 22 || (major === 22 && minor < 13) ? 'native requires Node 22.13+' : false;
try {
  if (!skip) executable();
} catch {
  skip = 'optional native compiler is absent';
}

// Site fixes run inside `withSyntax(bundled, ...)`, and the contracts command never selects the
// native compiler, so their members come from the bundled module.
const bundledOnly = [/^lib\/(performance|reliability|security)\/site-fixes\//, /^lib\/performance\/contracts\//];
const usesLiveBinding = /import \{[^}]*\bts\b[^}]*\} from '[./]+(performance\/)?engine\/compiler\.js'/;

function sourceFiles(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : sourceFiles(file);
    return /\.c?ts$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [file] : [];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

test('every ts member a rule reads exists on the native syntax adapter', { skip }, async () => {
  const { default: nativeSyntax } = await import('../../../lib/performance/engine/native-syntax.js');
  const missing: string[] = [];
  for (const file of sourceFiles(path.join(packageRoot, 'lib'))) {
    const relative = path.relative(packageRoot, file).replaceAll('\\', '/');
    const text = fs.readFileSync(file, 'utf8');
    if (!usesLiveBinding.test(text) || bundledOnly.some((pattern) => pattern.test(relative))) continue;
    const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'ts') {
        const member = node.name.text;
        const parent = node.parent;
        const nested = ts.isPropertyAccessExpression(parent) && parent.expression === node ? parent : undefined;
        const value: unknown = Reflect.get(nativeSyntax, member);
        // `ts.Enum?.Member ?? fallback` already tolerates a missing member.
        const tolerated = nested?.questionDotToken !== undefined;
        let absent: string | undefined;
        if (value === undefined && !tolerated) absent = member;
        else if (nested && isRecord(value) && !(nested.name.text in value)) absent = `${member}.${nested.name.text}`;
        if (absent) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          missing.push(`${relative}:${line} ts.${absent}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  assert.deepEqual(missing, []);
});

function scan(checker: string, directory: string, engine: string) {
  const result = spawnSync(
    process.execPath,
    [path.join(packageRoot, 'dist/bin/loadwise.js'), checker, '-p', directory, '--engine', engine, '--json'],
    { encoding: 'utf8' },
  );
  const report: { findings: { ruleId: string; file: string; line: number }[]; skippedFiles?: unknown[] } = JSON.parse(
    result.stdout,
  );
  return {
    findings: report.findings.map(({ ruleId, file, line }) => `${ruleId} ${path.basename(file)}:${line}`),
    skippedFiles: report.skippedFiles ?? [],
  };
}

test('a mutable uncaughtException listener and an Angular templateUrl scan alike on both engines', { skip }, (t) => {
  const tsconfig = JSON.stringify({
    compilerOptions: { target: 'es2022', module: 'commonjs', strict: true, experimentalDecorators: true, types: [] },
    include: ['src'],
  });
  const directory = tempProject(t, {
    'tsconfig.json': tsconfig,
    'node_modules/@angular/core/index.d.ts': 'export declare function Component(metadata: object): ClassDecorator;',
    'src/handler.ts': [
      'declare const process: { on(event: string, listener: (error: unknown) => void): void };',
      'let onCrash = (error: unknown) => { console.error(error); };',
      "process.on('uncaughtException', onCrash);",
      'export async function run(f: () => Promise<void>) { try { await f(); } catch {} }',
    ].join('\n'),
    'src/x.component.ts': [
      "import { Component } from '@angular/core';",
      "@Component({ selector: 'x', templateUrl: './x.component.html' })",
      'export class X {}',
    ].join('\n'),
    'src/x.component.html': '<li *ngFor="let item of items">{{ item }}</li>',
  });
  const [reliability, performance] = ['rel', 'perf'].map((checker) => {
    const native = scan(checker, directory, 'native');
    assert.deepEqual(native.skippedFiles, [], checker);
    assert.deepEqual(native, scan(checker, directory, 'js'), checker);
    return native.findings;
  });
  assert.ok(reliability.includes('swallowed-error handler.ts:4'), reliability.join('\n'));
  assert.ok(
    performance.some((finding) => finding.startsWith('angular-ngfor-missing-trackby')),
    performance.join('\n'),
  );
});
