import assert from 'node:assert/strict';
import test from 'node:test';
import { loadBuilders } from '../../lib/performance/site-fix.js';
import type { FixResult, TextEdit } from '../../lib/shared/types.js';
import { checkTemplateFile } from './check-template-file.js';

const missingLanguage = 'a11y-html-missing-lang';
const malformedLanguage = 'a11y-html-invalid-lang';

test('the HTML language review edit preserves spelling and quoting and fixes the finding on rescan', async () => {
  const builders = await loadBuilders();
  assert.ok(builders);
  const builder = builders.get(missingLanguage);
  assert.ok(builder);
  for (const [declared, expected] of [
    [
      "<HTML XML:LANG='fr-CA'><body>Bonjour</body></HTML>",
      "<HTML lang='fr-CA' XML:LANG='fr-CA'><body>Bonjour</body></HTML>",
    ],
    [
      '<!doctype html>\r\n<html xml:lang="x-private"><body></body></html>',
      '<!doctype html>\r\n<html lang="x-private" xml:lang="x-private"><body></body></html>',
    ],
    ['<html xml:lang=fr-CA><body></body></html>', '<html lang=fr-CA xml:lang=fr-CA><body></body></html>'],
  ]) {
    const finding = checkTemplateFile('page.html', declared).find(({ ruleId }) => ruleId === missingLanguage);
    assert.ok(finding);
    const fix: FixResult | undefined = builder({ finding, text: declared, load: () => null });
    assert.ok(fix?.requiresReview);
    assert.equal(fix.edits?.length, 1);
    const edit: TextEdit | undefined = fix.edits?.[0];
    assert.ok(edit);
    const fixed: string = declared.slice(0, edit.start) + edit.text + declared.slice(edit.end);
    assert.equal(fixed, expected);
    assert.deepEqual(
      checkTemplateFile('page.html', fixed).map(({ ruleId }) => ruleId),
      [],
    );
  }
  assert.equal(builders.has(malformedLanguage), false);
});

test('the HTML language review edit defers ambiguous or unsupported sources', async () => {
  const builders = await loadBuilders();
  assert.ok(builders);
  const builder = builders.get(missingLanguage);
  assert.ok(builder);
  for (const [file, text] of [
    ['page.html', '<html><body>Bonjour</body></html>'],
    ['page.html', '<html xml:lang=""><body></body></html>'],
    ['page.html', '<html xml:lang="fr_CA"><body></body></html>'],
    ['page.html', '<html xml:lang="fr en"><body></body></html>'],
    ['page.html', '<html xml:lang="fr" xml:lang="en"><body></body></html>'],
    ['page.html', '<html xml:lang="{{ locale }}"><body></body></html>'],
    ['page.html', '<html lang="" xml:lang="fr"><body></body></html>'],
    ['page.html', '<html lang="fr" xml:lang="fr"><body></body></html>'],
    ['app.component.html', '<html xml:lang="fr"><body></body></html>'],
  ]) {
    const finding = checkTemplateFile(file, text).find(({ ruleId }) => ruleId === missingLanguage);
    if (finding) assert.equal(builder({ finding, text, load: () => null }), undefined, text);
  }
  assert.deepEqual(
    checkTemplateFile('page.html', '<html lang="1234"><body></body></html>').map(({ ruleId }) => ruleId),
    [malformedLanguage],
  );
});

test('build-time placeholders and template expressions in the document language are left alone', () => {
  for (const [file, lang] of [
    ['src/app.html', '%lang%'],
    ['src/app.html', '%paraglide.lang%'],
    ['index.html', '%VITE_APP_LANG%'],
    ['index.html', '{{ locale }}'],
    ['index.html', '${locale}'],
    ['index.html', '<%= locale %>'],
    ['index.html', '__LANG__'],
    ['index.html', '$LANG'],
    ['index.html', '[[lang]]'],
    ['index.html', '#{lang}'],
    ['App.vue', '%lang%'],
    ['app.component.html', '%lang%'],
  ]) {
    const source = file.endsWith('.vue')
      ? `<template><html lang="${lang}"></html></template>`
      : `<html lang="${lang}"><body></body></html>`;
    assert.deepEqual(
      checkTemplateFile(file, source).filter(({ ruleId }) => ruleId === malformedLanguage),
      [],
      `${file}: ${lang}`,
    );
  }
  for (const lang of ['en_US', 'en us', 'en--US', '1234'])
    assert.deepEqual(
      checkTemplateFile('index.html', `<html lang="${lang}"><body></body></html>`).map(({ ruleId }) => ruleId),
      [malformedLanguage],
      lang,
    );
});

test('an Angular binding can override a static document language', () => {
  const file = 'app.component.html';
  for (const attributes of ['lang="en_US" [attr.lang]="locale"', '[attr.lang]="locale" lang="en_US"']) {
    assert.deepEqual(checkTemplateFile(file, `<html ${attributes}></html>`), []);
  }
  const malformed = checkTemplateFile(file, '<html lang="en_US"></html>');
  assert.deepEqual(
    malformed.map(({ ruleId, line, column }) => [ruleId, line, column]),
    [[malformedLanguage, 1, 1]],
  );
});
