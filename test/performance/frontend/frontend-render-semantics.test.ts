import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { createRuleContext, withProgram } from '../helpers.js';
import { checkFrontendFile } from '../../../lib/performance/frontend/frontend-perf.js';
import type { Node } from 'typescript';
import type { CheckerAdapter, ProgramAdapter } from '../../../lib/shared/types.js';
import type { NodeFinding } from '../../types/node-finding.js';

const packages = {
  'node_modules/react/index.d.ts': `
    export declare function useEffect(effect: () => void | (() => void), deps?: unknown[]): void;
    export declare function memo<T>(component: T): T;
    export declare function forwardRef<T>(component: T): T;
  `,
  'node_modules/@angular/core/index.d.ts': 'export declare function Component(metadata: object): ClassDecorator;',
};
const REACT_IMPORT = "import { memo } from 'react';\n";
const ANGULAR_IMPORT = "import { Component } from '@angular/core';\n";

function findings(source: string, ruleId: string, fileName = 'view.tsx', onBindingLookup?: () => void): NodeFinding[] {
  const options = { lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], jsx: ts.JsxEmit.Preserve, experimentalDecorators: true };
  return withProgram(
    'export {};',
    { ...packages, [fileName]: source },
    (program: ProgramAdapter) => {
      assert.ok(program.getSourceFiles);
      const sourceFile = program.getSourceFiles().find((file) => file.fileName.endsWith(fileName));
      assert.ok(sourceFile);
      const found: NodeFinding[] = [];
      const checker = program.getTypeChecker();
      const observedChecker: CheckerAdapter = Object.create(checker);
      observedChecker.getSymbolAtLocation = (node) => {
        onBindingLookup?.();
        return checker.getSymbolAtLocation(node);
      };
      const context = createRuleContext(program, {
        checker: observedChecker,
        report(node: Node, reported: string, message: string, contextualReason?: string) {
          if (reported === ruleId) found.push({ ruleId: reported, message, contextualReason, node });
        },
      });
      checkFrontendFile(sourceFile, context);
      return found;
    },
    options,
  );
}

const nested = (source: string) => findings(source, 'react-component-defined-in-component');
const names = (found: NodeFinding[]) => found.map((finding) => /^`(\w+)`/.exec(finding.message)?.[1]);

function untracked(template: string, key = 'template'): NodeFinding[] {
  const source = `${ANGULAR_IMPORT}@Component({ selector: 'x', ${key}: ${JSON.stringify(template)} })\nexport class X {}`;
  return findings(source, 'angular-ngfor-missing-trackby', 'x.ts');
}

test('react-component-defined-in-component ignores a nested component used only inside an unused local function', () => {
  const unusedHelper =
    'export function List() { const Row = () => <li />; const unused = () => <Row />; return <ul />; }';
  const unusedDeclaration =
    'export function List() { const Row = () => <li />; function unused() { return <Row />; } return <ul />; }';
  const unrenderedComponent =
    'export function List() { const Row = () => <li />; const Other = () => <Row />; return <ul />; }';
  for (const source of [unusedHelper, unusedDeclaration, unrenderedComponent]) {
    assert.deepEqual(nested(source), [], source);
  }
});

test('react-component-defined-in-component still sees a nested component rendered by a called, passed or rendered local', () => {
  const called =
    'export function List() { const Row = () => <li />; const renderRow = () => <Row />; return <ul>{renderRow()}</ul>; }';
  const passed =
    'export function List(p: { n: number[] }) { const Row = () => <li />; function renderRow() { return <Row />; } return <ul>{p.n.map(renderRow)}</ul>; }';
  const shorthand =
    'export function List(p: { show: (r: { renderRow: () => unknown }) => unknown }) { const Row = () => <li />; const renderRow = () => <Row />; return <ul>{p.show({ renderRow })}</ul>; }';
  for (const source of [called, passed, shorthand]) {
    assert.deepEqual(names(nested(source)), ['Row'], source);
  }
  const rendered =
    'export function List() { const Row = () => <li />; const Other = () => <Row />; return <Other />; }';
  assert.deepEqual(names(nested(rendered)).toSorted(), ['Other', 'Row']);
});

test('react-component-defined-in-component reads memo and forwardRef through their React binding', () => {
  const aliased =
    "import { memo as m } from 'react';\nexport function List() { const Row = m(() => <li />); return <Row />; }";
  const namespace =
    "import * as React from 'react';\nexport function List() { const Row = React.forwardRef(() => <li />); return <Row />; }";
  for (const source of [aliased, namespace]) {
    assert.deepEqual(names(nested(source)), ['Row'], source);
  }
  const projectMethod =
    'const helpers = { memo: <T,>(f: T): T => f };\nexport function List() { const Rows = helpers.memo(() => { const Cell = () => <li />; return <Cell />; }); return <ul>{Rows}</ul>; }';
  const shadowedReact =
    'const React = { memo: <T,>(f: T): T => f };\nexport function List() { const Rows = React.memo(() => { const Cell = () => <li />; return <Cell />; }); return <ul>{Rows}</ul>; }';
  for (const source of [projectMethod, shadowedReact]) {
    assert.deepEqual(nested(source), [], source);
  }
});

test('react-component-defined-in-component matches a returned local by binding, not by name', () => {
  const shadowedByParameter =
    'export function List(content: null) { const Row = () => <li />; { const content = <Row />; } return content; }';
  assert.deepEqual(nested(`${REACT_IMPORT}${shadowedByParameter}`), []);
  const innerShadowAfter =
    'export function List(p: { x: boolean }) { const Row = () => <li />; const content = <Row />; if (p.x) { const content = null; } return content; }';
  assert.deepEqual(names(nested(`${REACT_IMPORT}${innerShadowAfter}`)), ['Row']);
});

test('angular-ngfor-missing-trackby needs a trackBy binding key, not a local or string of that name', () => {
  for (const template of [
    '<li *ngFor="let trackBy of items">x</li>',
    `<li *ngFor="let item of lookup('trackBy: id')">x</li>`,
  ]) {
    assert.equal(untracked(template).length, 1, template);
  }
  for (const template of [
    '<li *ngFor="let trackBy of items; trackBy: byId">x</li>',
    '<li *ngFor="let item of items; let i = index; trackBy byId">x</li>',
  ]) {
    assert.deepEqual(untracked(template), [], template);
  }
});

test('angular-ngfor-missing-trackby reads a computed template key and skips a dynamic one', () => {
  const loop = '<li *ngFor="let item of items">x</li>';
  assert.equal(untracked(loop, "['template']").length, 1);
  assert.equal(untracked(loop, "'template'").length, 1);
  const dynamic = `${ANGULAR_IMPORT}declare const key: string;\n@Component({ selector: 'x', [key]: '${loop}' })\nexport class X {}`;
  assert.deepEqual(findings(dynamic, 'angular-ngfor-missing-trackby', 'x.ts'), []);
});

test('react-component-defined-in-component resolves references once for sibling candidates', () => {
  const siblingCount = 20;
  const locals = Array.from(
    { length: siblingCount },
    (_, index) =>
      `const Row${index} = () => <li />; { const render = () => <Row${index} />; const unused = { render: null }; }`,
  ).join('\n');
  const source = `export function List() { ${locals} return <ul />; }`;
  let lookups = 0;
  const found = findings(source, 'react-component-defined-in-component', 'view.tsx', () => lookups++);
  assert.equal(found.length, 0);
  assert.ok(lookups < siblingCount * 10, `expected fewer than ${siblingCount * 10} binding lookups, got ${lookups}`);
});

test('angular-ngfor-missing-trackby respects escaped quotes in the loop expression', () => {
  const tracked = String.raw`<li *ngFor="let item of lookup('it\'s ready'); trackBy: byId; let suffix = 'end'">x</li>`;
  assert.equal(untracked(tracked).length, 0);
  const untrackedLoop = String.raw`<li *ngFor="let item of lookup('it\'s trackBy: byId')">x</li>`;
  assert.equal(untracked(untrackedLoop).length, 1);
});

test('react-component-defined-in-component ignores JSX locals definitely overwritten before return', () => {
  const overwritten =
    'export function List() { const Row = () => <li />; let content = <Row />; content = null; return content; }';
  assert.equal(nested(overwritten).length, 0);
  const conditional =
    'export function List(flag: boolean) { const Row = () => <li />; let content = <Row />; if (flag) content = null; return content; }';
  assert.deepEqual(names(nested(conditional)), ['Row']);
  const afterReturn =
    'export function List() { const Row = () => <li />; let content = <Row />; return content; content = null; }';
  assert.deepEqual(names(nested(afterReturn)), ['Row']);
});

test('react-component-defined-in-component recognizes immutable wrappers destructured from React', () => {
  const component = 'export function List() { const Row = wrap(() => <li />); return <Row />; }';
  assert.deepEqual(names(nested("import React from 'react'; const { memo: wrap } = React; " + component)), ['Row']);
  assert.deepEqual(names(nested("import * as React from 'react'; const { memo: wrap } = React; " + component)), [
    'Row',
  ]);
  const local = 'const React = { memo: <T,>(component: T) => component }; const { memo: wrap } = React; ';
  assert.equal(nested(local + component).length, 0);
});

test('angular-ngfor-missing-trackby reads the effective inline template property', () => {
  const untrackedLoop = JSON.stringify('<li *ngFor="let item of items">x</li>');
  const trackedLoop = JSON.stringify('<li *ngFor="let item of items; trackBy: byId">x</li>');
  const inspect = (properties: string) =>
    findings(
      `${ANGULAR_IMPORT}declare const override: object; declare const key: string;
@Component({${properties}}) export class X {}`,
      'angular-ngfor-missing-trackby',
      'x.ts',
    ).length;
  assert.equal(inspect(`template: ${untrackedLoop}, ['template']: ${trackedLoop}`), 0);
  assert.equal(inspect(`['template']: ${trackedLoop}, template: ${untrackedLoop}`), 1);
  assert.equal(inspect(`template: ${untrackedLoop}, ...{template: ${trackedLoop}}`), 0);
  assert.equal(inspect(`template: ${untrackedLoop}, ...override`), 0);
  assert.equal(inspect(`template: ${untrackedLoop}, [key]: ${trackedLoop}`), 0);
  assert.equal(inspect(`...override, template: ${untrackedLoop}`), 1);
});

test('angular-ngfor-missing-trackby accepts a parenthesized trackBy expression without a colon', () => {
  assert.equal(untracked(`<li *ngFor="let item of lookup('trackBy: id'); trackBy (byId)">x</li>`).length, 0);
});

test('angular-ngfor-missing-trackby distinguishes iterable calls from parenthesized tracking clauses', () => {
  for (const expression of ['let item of trackBy (items)', 'let item of lookup(groups, trackBy (items))']) {
    assert.equal(untracked(`<li *ngFor="${expression}">x</li>`).length, 1, expression);
  }
  assert.equal(untracked('<li *ngFor="let item of items, trackBy (byId)">x</li>').length, 0);
});

test('react-component-defined-in-component follows local helpers only from reachable references', () => {
  const helpers = `
    const Row = () => <li />;
    function renderRow() { return <Row />; }
    function renderList() { return renderRow(); }
    function unused() { return renderList(); }
  `;
  assert.deepEqual(names(nested(`export function List() { ${helpers} return <ul />; }`)), []);
  assert.deepEqual(names(nested(`export function List() { ${helpers} return <ul>{renderList()}</ul>; }`)), ['Row']);

  const unusedCycle = `
    export function List(flag: boolean) {
      const Row = () => <li />;
      function renderRow() { return flag ? renderList() : <Row />; }
      function renderList() { return renderRow(); }
      return <ul />;
    }
  `;
  assert.deepEqual(names(nested(unusedCycle)), []);
  assert.deepEqual(names(nested(unusedCycle.replace('return <ul />;', 'return <ul>{renderList()}</ul>;'))), ['Row']);
});

test('react-component-defined-in-component keeps a clearing assignment across inert statements only', () => {
  const component = (intervening: string) => `
    export function List() {
      const Row = () => <li />;
      let content = <Row />;
      const restore = () => { content = <Row />; };
      content = null;
      ${intervening}
      return content;
    }
  `;
  assert.deepEqual(names(nested(component('void 0;'))), []);
  assert.deepEqual(names(nested(component('void 0; ; void 1;'))), []);
  assert.deepEqual(names(nested(component('void restore();'))), ['Row']);
  assert.deepEqual(names(nested(component('content = <Row />;'))), ['Row']);
});

test('angular-ngfor-missing-trackby reads trackBy after a member named as', () => {
  for (const iterable of ['model.as', 'model?.as']) {
    assert.equal(untracked(`<li *ngFor="let item of ${iterable} trackBy: byId">x</li>`).length, 0, iterable);
  }
  assert.equal(untracked('<li *ngFor="let item of items; index as trackBy byId">x</li>').length, 1);
});
