import assert from 'node:assert/strict';
import test from 'node:test';
import { jsxDocument } from '../../lib/accessibility/jsx-elements.js';
import { checkMarkup } from '../../lib/accessibility/rules.js';
import ts from 'typescript';
import { checkTemplateFile } from './check-template-file.js';

const missingName = 'a11y-button-missing-name';
const nestedControls = 'a11y-nested-interactive';

function templateFindings(file: string, source: string, rule: string) {
  return checkTemplateFile(file, source).filter(({ ruleId }) => ruleId === rule);
}

function jsxFindings(source: string, rule: string) {
  const file = 'App.tsx';
  return checkMarkup(jsxDocument(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true), file)).filter(
    ({ ruleId }) => ruleId === rule,
  );
}

test('native buttons without text or visible children need an accessible name', () => {
  const hiddenIcon = '<svg aria-hidden="true"><path d="M 0 1"></path></svg>';
  const unlabelled = `<button type="button">${hiddenIcon}</button>`;
  for (const [file, source] of [
    ['page.html', '<button type="button"></button>'],
    ['page.html', unlabelled],
    ['Page.vue', `<template>${unlabelled}</template>`],
  ])
    assert.equal(templateFindings(file, source, missingName).length, 1, source);

  for (const source of [
    `<button aria-label="Search">${hiddenIcon}</button>`,
    '<label for="search">Search</label><button id="search"></button>',
    '<button aria-labelledby="search"></button>',
    '<button title="Search"></button>',
    '<button>Search</button>',
    '<button><span>Search</span></button>',
    '<iframe><button> </button></iframe>',
  ])
    assert.deepEqual(templateFindings('page.html', source, missingName), [], source);

  for (const source of [
    '<template><button>{{ label }}</button></template>',
    '<template><button v-text="label"></button></template>',
    '<template><button><slot /></button></template>',
    '<template><button><template v-if="show">Search</template></button></template>',
    '<template><button v-bind="attrs"></button></template>',
    '<template><button v-if="show"></button></template>',
    '<template><template v-if="show"><button></button></template></template>',
    '<template><Panel><button /></Panel></template>',
  ])
    assert.deepEqual(templateFindings('Page.vue', source, missingName), [], source);

  const jsx = `const view = <main>
    <button type="button"><svg aria-hidden={true} /></button>
    <button type="button">{label}</button>
    <button type="button"><Icon /></button>
    <button type="button" {...props}><svg aria-hidden /></button>
    <button type="button"><>{label}</></button>
  </main>;`;
  assert.deepEqual(
    jsxFindings(jsx, missingName).map(({ line }) => line),
    [2],
  );
  assert.deepEqual(templateFindings('page.astro', '<button>{label}</button>', missingName), []);
});

test('statically inert buttons and buttons in statically inert containers are outside the name check', () => {
  for (const source of ['<button inert></button>', '<main inert><button></button></main>'])
    assert.deepEqual(templateFindings('page.html', source, missingName), [], source);
  assert.equal(templateFindings('page.html', '<button disabled></button>', missingName).length, 1);
  assert.equal(templateFindings('page.html', '<button></button>', missingName).length, 1);
  const jsx = `const view = <main>
    <button inert />
    <section inert><button /></section>
    <button inert={false} />
    <button disabled />
  </main>;`;
  assert.deepEqual(
    jsxFindings(jsx, missingName).map(({ line }) => line),
    [4, 5],
  );
});

test('Astro leaves button-name conclusions open without direct text evidence', () => {
  for (const source of ['<button set:text="Search" />', '<button />'])
    assert.deepEqual(templateFindings('page.astro', source, missingName), [], source);
  assert.equal(templateFindings('page.html', '<button></button>', missingName).length, 1);
});

test('button names are checked inside open dialogs while statically closed dialogs are skipped', () => {
  assert.deepEqual(templateFindings('page.html', '<dialog><button></button></dialog>', missingName), []);
  assert.equal(templateFindings('page.html', '<dialog open><button></button></dialog>', missingName).length, 1);
  const jsx = `const view = <main>
    <dialog><button /></dialog>
    <dialog open={false}><button /></dialog>
    <dialog open><button /></dialog>
    <dialog open={dialogIsOpen}><button /></dialog>
  </main>;`;
  assert.deepEqual(
    jsxFindings(jsx, missingName).map(({ line }) => line),
    [4, 5],
  );
});

test('native anchor and button nesting reports the inner tag and relates the outer tag', () => {
  for (const [source, column] of [
    ['<a href="/details"><button>Buy</button></a>', 20],
    ['<button><a href="/details">Buy</a></button>', 9],
  ] as const) {
    const results = templateFindings('page.html', source, nestedControls);
    assert.equal(results.length, 1, source);
    assert.equal(results[0].column, column);
    assert.deepEqual(results[0].related, [{ file: 'page.html', line: 1, column: 1 }]);
  }

  for (const source of [
    '<a><button>Buy</button></a>',
    '<a href="/details">Details</a><button>Buy</button>',
    '<a href="/details"><template><button>Buy</button></template></a>',
    '<label><input></label>',
  ])
    assert.deepEqual(templateFindings('page.html', source, nestedControls), [], source);

  const vue = '<template><button><a href="/details">Buy</a></button></template>';
  assert.equal(templateFindings('Page.vue', vue, nestedControls).length, 1);
  for (const source of [
    '<template><a :href="target"><button>Buy</button></a></template>',
    '<template><a href="/details"><button v-if="show">Buy</button></a></template>',
    '<template><a href="/details"><template v-if="show"><button>Buy</button></template></a></template>',
    '<template><a href="/details"><Panel><button>Buy</button></Panel></a></template>',
  ])
    assert.deepEqual(templateFindings('Page.vue', source, nestedControls), [], source);

  const jsx = `const controls = <main>
    <a href="/details"><button>Buy</button></a>
    <a href="/details"><Widget><button>Buy</button></Widget>{show && <button>Buy</button>}</a>
    <a href="/details" hint={<button>Buy</button>}>Details</a>
  </main>;`;
  assert.deepEqual(
    jsxFindings(jsx, nestedControls).map(({ line }) => line),
    [2],
  );

  assert.deepEqual(templateFindings('page.astro', '<a href="/details">{<button>Buy</button>}</a>', nestedControls), []);
});
