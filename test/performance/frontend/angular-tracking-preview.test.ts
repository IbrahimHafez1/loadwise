import assert from 'node:assert/strict';
import test from 'node:test';
import { angularTrackingCandidate } from '../../../lib/performance/frontend/template-tracking.js';
import { angularTrackingFix } from '../../../lib/performance/site-fixes/template-tracking-fixes.js';
import { ts } from '../../../lib/performance/site-fixes/helpers.js';

const expression = 'let item of items';
const nativeLoop = '<li *ngFor="let item of items" [id]="item.kind"></li>';

test('Angular tracking only uses a component host ID when it is an explicit attribute binding', () => {
  assert.ok(angularTrackingCandidate(nativeLoop, expression));
  assert.equal(
    angularTrackingCandidate('<my-row *ngFor="let item of items" [id]="item.kind"></my-row>', expression),
    undefined,
  );
  assert.ok(angularTrackingCandidate('<my-row *ngFor="let item of items" [attr.id]="item.kind"></my-row>', expression));
});

test('Angular tracking defers list previews when the template declares a same-name local', () => {
  for (const template of [
    `<ng-container *ngIf="otherItems as items">${nativeLoop}</ng-container>`,
    `<ng-template let-items>${nativeLoop}</ng-template>`,
    `<input #items>${nativeLoop}`,
    `<ng-container *ngIf="otherItems &#97;s items">${nativeLoop}</ng-container>`,
    `@let items = otherItems; ${nativeLoop}`,
    `@for (items of groups; track items) { ${nativeLoop} }`,
  ]) {
    assert.equal(angularTrackingCandidate(template, expression), undefined, template);
  }
  assert.ok(
    angularTrackingCandidate(`<ng-container *ngIf="visible as shown">${nativeLoop}</ng-container>`, expression),
  );
});

test('Angular tracking avoids literal class member names and inline template reference names', () => {
  const template = `<input #trackListItem2>${nativeLoop}`;
  const candidate = angularTrackingCandidate(template, expression);
  assert.ok(candidate);
  const source = [
    '@Component({ template: `' + template + '` })',
    'class Widget {',
    '  items: { kind: string }[] = [];',
    "  'trackListItem' = 0;",
    "  ['trackListItem3'] = 1;",
    '}',
  ].join('\n');
  const sourceFile = ts.createSourceFile('widget.ts', source, ts.ScriptTarget.Latest, true);
  const [component] = sourceFile.statements;
  assert.ok(ts.isClassDeclaration(component));
  const [decorator] = ts.getDecorators(component) ?? [];
  assert.ok(decorator && ts.isCallExpression(decorator.expression));
  const [metadata] = decorator.expression.arguments;
  assert.ok(ts.isObjectLiteralExpression(metadata));
  const [property] = metadata.properties;
  const fix = angularTrackingFix({
    finding: {
      file: 'widget.ts',
      ruleId: 'angular-ngfor-missing-trackby',
      message: 'The template needs trackBy.',
      angularTracking: { expression, ...candidate },
    },
    node: property,
    sourceFile,
    load: () => null,
  });
  assert.ok(fix?.requiresReview);
  assert.ok(fix.edits);
  assert.match(fix.edits[0].text, /trackBy: trackListItem4$/);
  assert.match(fix.edits[1].text, /trackListItem4\(_index: number, item: \{ readonly kind: string \}\)/);
});

test('Angular tracking defers list previews when encoded underscores can hide a local', () => {
  const expression = 'let item of _items';
  const loop = '<li *ngFor="let item of _items" [attr.id]="item.kind"></li>';
  assert.ok(angularTrackingCandidate(loop, expression));
  for (const entity of ['&lowbar;', '&UnderBar;']) {
    const template = `<ng-container *ngIf="otherItems as ${entity}items">${loop}</ng-container>`;
    assert.equal(angularTrackingCandidate(template, expression), undefined, template);
  }
});
