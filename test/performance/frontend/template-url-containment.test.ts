import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { createRuleContext } from '../helpers.js';
import { checkFrontendFile } from '../../../lib/performance/frontend/frontend-perf.js';
import type { Node } from 'typescript';
import type { TestContext } from 'node:test';

const UNTRACKED_LOOP = '<li *ngFor="let item of items">{{ item }}</li>';

// `<temp>/outside.html` and `<temp>/outside/` sit beside the project `<temp>/app/`, whose package.json marks its root.
function createWorkspace(context: TestContext) {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-template-url-'));
  context.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const outside = path.join(workspace, 'outside');
  const app = path.join(workspace, 'app');
  fs.mkdirSync(outside);
  fs.mkdirSync(path.join(app, 'src'), { recursive: true });
  fs.mkdirSync(path.join(app, 'node_modules', '@angular', 'core'), { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "app" }');
  fs.writeFileSync(
    path.join(app, 'node_modules', '@angular', 'core', 'index.d.ts'),
    'export declare function Component(metadata: object): ClassDecorator;',
  );
  fs.writeFileSync(path.join(workspace, 'outside.html'), UNTRACKED_LOOP);
  fs.writeFileSync(path.join(outside, 'outside.html'), UNTRACKED_LOOP);
  return { app, outside };
}

function trackByFindings(app: string, templateUrl: string): string[] {
  const componentFile = path.join(app, 'src', 'x.component.ts');
  fs.writeFileSync(
    componentFile,
    `import { Component } from '@angular/core';
@Component({ selector: 'x', templateUrl: ${JSON.stringify(templateUrl)} })
export class X {}`,
  );
  const program = ts.createProgram([componentFile], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    experimentalDecorators: true,
    skipLibCheck: true,
    types: [],
  });
  const sourceFile = program.getSourceFiles().find((file) => path.resolve(file.fileName) === componentFile);
  assert.ok(sourceFile);
  const found: string[] = [];
  checkFrontendFile(
    sourceFile,
    createRuleContext(program, {
      report(_node: Node, ruleId: string, message: string) {
        if (ruleId === 'angular-ngfor-missing-trackby') found.push(message);
      },
    }),
  );
  return found;
}

test('a templateUrl that leaves the project root is not read', (context) => {
  const { app } = createWorkspace(context);
  assert.deepEqual(trackByFindings(app, '../../outside.html'), []);
  assert.deepEqual(trackByFindings(app, '../../outside/outside.html'), []);
});

test('a templateUrl inside the project root is still read and reported', (context) => {
  const { app } = createWorkspace(context);
  fs.writeFileSync(path.join(app, 'shared.html'), UNTRACKED_LOOP);
  fs.writeFileSync(path.join(app, 'src', 'x.component.html'), UNTRACKED_LOOP);
  assert.equal(trackByFindings(app, './x.component.html').length, 1);
  const [message] = trackByFindings(app, '../shared.html');
  assert.match(message, /in `\.\.\/shared\.html`/);
});

test('a package may read a shared template within its Git repository', (context) => {
  const { app } = createWorkspace(context);
  const repository = path.dirname(app);
  fs.mkdirSync(path.join(repository, '.git'));
  fs.writeFileSync(path.join(repository, 'shared.html'), UNTRACKED_LOOP);
  assert.equal(trackByFindings(app, '../../shared.html').length, 1);
});

test('a templateUrl through a link inside the project that leads out of it is not read', (context) => {
  const { app, outside } = createWorkspace(context);
  const link = path.join(app, 'src', 'linked');
  try {
    fs.symlinkSync(outside, link, 'junction');
  } catch {
    context.skip('this machine does not allow creating a directory link');
    return;
  }
  assert.deepEqual(trackByFindings(app, './linked/outside.html'), []);
  fs.writeFileSync(path.join(app, 'src', 'x.component.html'), UNTRACKED_LOOP);
  assert.equal(trackByFindings(app, './x.component.html').length, 1);
});

test('a linked template inside the project is read from its resolved path', (context) => {
  const { app } = createWorkspace(context);
  const shared = path.join(app, 'shared');
  fs.mkdirSync(shared);
  const template = path.join(shared, 'items.html');
  fs.writeFileSync(template, UNTRACKED_LOOP);
  const link = path.join(app, 'src', 'linked');
  try {
    fs.symlinkSync(shared, link, 'junction');
  } catch {
    context.skip('this machine does not allow creating a directory link');
    return;
  }
  const readFile = context.mock.method(ts.sys, 'readFile');
  assert.equal(trackByFindings(app, './linked/items.html').length, 1);
  const templateReads = readFile.mock.calls
    .map((call) => call.arguments[0])
    .filter((file) => path.basename(file) === 'items.html');
  assert.deepEqual(templateReads, [fs.realpathSync.native(template)]);
});
