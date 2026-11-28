import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { checkReactBugs } from '../../lib/reliability/react-bugs.js';
import { withProgram } from '../performance/helpers.js';

const packages = {
  'node_modules/react/index.d.ts': `
    export declare function useEffect(effect: () => void | (() => void), deps?: unknown[]): void;
    export declare function useState<T>(initial: T): [T, (value: T | ((previous: T) => T)) => void];
  `,
};
const options = { lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], jsx: ts.JsxEmit.Preserve };

function ruleIds(source: string, fileName = 'view.tsx'): string[] {
  return withProgram(
    'export {};',
    { ...packages, [fileName]: source },
    (program) => {
      assert.ok(program.getSourceFiles);
      const sourceFile = program.getSourceFiles().find((file) => file.fileName.endsWith(fileName));
      assert.ok(sourceFile);
      return checkReactBugs(sourceFile, fileName, program.getTypeChecker()).map(({ ruleId }) => ruleId);
    },
    options,
  );
}

const reactImport = "import { useEffect, useState } from 'react';\n";
const mutated = ['react-state-mutated-in-place'];
const looping = ['react-effect-sets-state-every-render'];

function mutationView(statements: string): string {
  return `${reactImport}export function View() {
    const [items, setItems] = useState<number[]>([]);
    const [seen, setSeen] = useState(new Set<number>());
    function update(item: number) {
      ${statements}
    }
    return null;
  }`;
}

function effectView(effect: string, hooks = reactImport): string {
  return `${hooks}export function View() {
    const [items, setItems] = useState<number[]>([]);
    ${effect}
    return null;
  }`;
}

test('react-state-mutated-in-place sees state through type assertions and non-null assertions', () => {
  const flagged = [
    '(items as number[]).push(item); setItems(items);',
    'items!.push(item); setItems(items);',
    'const alias = items as number[]; alias.push(item); setItems(items);',
    'items.push(item); setItems(items as number[]);',
  ];
  for (const statements of flagged) assert.deepEqual(ruleIds(mutationView(statements)), mutated, statements);
  const copies = [
    'const next = [...items] as number[]; next.push(item); setItems(next);',
    'setItems([...(items as number[]), item]);',
  ];
  for (const statements of copies) assert.deepEqual(ruleIds(mutationView(statements)), [], statements);
});

test('react-state-mutated-in-place reads bracket method calls', () => {
  assert.deepEqual(ruleIds(mutationView("items['push'](item); setItems(items);")), mutated);
  assert.deepEqual(ruleIds(mutationView("seen['add'](item); setSeen(seen);")), mutated);
  assert.deepEqual(ruleIds(mutationView("items['indexOf'](item); setItems(items);")), []);
  assert.deepEqual(ruleIds(mutationView("items['map']((value) => value).sort(); setItems(items);")), []);
});

test('react-effect-sets-state-every-render and react-async-effect-callback see through type assertions', () => {
  assert.deepEqual(ruleIds(effectView('useEffect(() => { setItems([1] as number[]); });')), looping);
  assert.deepEqual(ruleIds(effectView('useEffect(() => { setItems(items as number[]); });')), []);
  assert.deepEqual(
    ruleIds(effectView('useEffect(() => { setItems((previous) => [...previous, 1] as number[]); });')),
    looping,
  );
  assert.deepEqual(ruleIds(effectView('useEffect((async () => { await fetch("/a"); }) as () => void, []);')), [
    'react-async-effect-callback',
  ]);
  assert.deepEqual(ruleIds(effectView('useEffect((() => { void fetch("/a"); }) as () => void, []);')), []);
});

test('react hooks resolve through require, const destructuring of the namespace and bracket access', () => {
  const effect = 'useEffect(() => { setItems([1]); });';
  const hookSources = [
    "const { useEffect, useState } = require('react');\n",
    "import * as React from 'react';\nconst { useEffect, useState } = React;\n",
    "const React = require('react');\nconst useEffect = React.useEffect;\nconst useState = React['useState'];\n",
  ];
  for (const hooks of hookSources) assert.deepEqual(ruleIds(effectView(effect, hooks)), looping, hooks);
  const bracket = "import * as React from 'react';\nconst { useState } = React;\n";
  assert.deepEqual(ruleIds(effectView("React['useEffect'](() => { setItems([1]); });", bracket)), looping);
});

test('react hooks from another module are still ignored after resolving aliases', () => {
  const effect = 'useEffect(() => { setItems([1]); });';
  const hookSources = [
    "const { useEffect, useState } = require('./hooks');\n",
    "import * as Hooks from './hooks';\nconst { useEffect, useState } = Hooks;\n",
    "import * as React from 'react';\nlet { useEffect, useState } = React;\n",
  ];
  for (const hooks of hookSources) assert.deepEqual(ruleIds(effectView(effect, hooks)), [], hooks);
});

test('next-server-env-in-client sees a typeof window guard through a type assertion', () => {
  const client = (expression: string) => `'use client';\nexport const value = ${expression};`;
  assert.deepEqual(
    ruleIds(client("(typeof window as string) === 'undefined' ? process.env.DATABASE_URL : ''"), 'client.ts'),
    [],
  );
  assert.deepEqual(
    ruleIds(client("(typeof window as string) !== 'undefined' ? process.env.DATABASE_URL : ''"), 'client.ts'),
    ['next-server-env-in-client'],
  );
});
