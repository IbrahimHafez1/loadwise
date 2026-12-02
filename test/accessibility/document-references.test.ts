import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { jsxDocument } from '../../lib/accessibility/jsx-elements.js';
import { checkMarkup } from '../../lib/accessibility/rules.js';
import { checkTemplateFile } from './check-template-file.js';

const idReferenceRule = 'a11y-invalid-id-reference';
const svgNameRule = 'a11y-svg-image-missing-name';

function referenceFindings(body: string) {
  const page = `<!doctype html><html lang="en"><head><title>Order details</title></head><body>${body}</body></html>`;
  return checkTemplateFile('orders.html', page).filter(
    ({ ruleId }) => ruleId === idReferenceRule || ruleId === svgNameRule,
  );
}

test('static HTML can prove an ordinary missing or duplicate reference and an unnamed image', () => {
  const findings = referenceFindings(
    '<span id="shipping">Shipping</span><span id="shipping">Dispatch</span>' +
      '<p aria-describedby="shipping unavailable"></p><svg role="img"></svg>',
  );
  assert.deepEqual(
    findings.map(({ ruleId }) => ruleId),
    [idReferenceRule, idReferenceRule, svgNameRule],
  );
  assert.equal(Array.isArray(findings[0].related) && findings[0].related.length, 2);
  assert.match(findings[1].message, /no matching ID/);
});

test('complete documents with HTML character references do not imply broken references or missing SVG names', () => {
  for (const body of [
    '<span id="shipping&amp;delivery">Dispatch</span><svg role="img" aria-labelledby="shipping&#38;delivery"></svg>',
    '<span id="delivery">Dispatch</span><svg role="img" aria-labelledby="deli&#118;ery"></svg>',
    '<span id="delivery">Dispatch</span><svg role="img" aria-labelledby="deli&#x76;ery"></svg>',
    '<span id="\u00a0delivery">Dispatch</span><svg role="img" aria-labelledby="\u00a0delivery"></svg>',
  ])
    assert.deepEqual(referenceFindings(body), [], body);
});

test('an SVG with a real name and incomplete document controls remain quiet', () => {
  assert.deepEqual(
    referenceFindings(
      '<span id="orders">Orders</span><svg role="img" aria-labelledby="orders"></svg>' +
        '<svg role="img"><title>Orders</title></svg><svg role="img" aria-label="Orders"></svg>',
    ),
    [],
  );
  assert.deepEqual(
    referenceFindings('<script src="runtime.js"></script><svg role="img" aria-labelledby="dynamic"></svg>'),
    [],
  );
});

test('SVG images require nonblank direct titles in HTML and JSX', () => {
  for (const title of ['', ' \n\t ']) {
    const svg = `<svg role="img"><title>${title}</title></svg>`;
    assert.deepEqual(
      referenceFindings(svg).map(({ ruleId }) => ruleId),
      [svgNameRule],
    );
  }
  assert.deepEqual(referenceFindings('<svg role="img"><title>{{ currentTitle }}</title></svg>'), []);

  for (const [title, named] of [
    ['<title />', false],
    ['<title></title>', false],
    ['<title>    </title>', false],
    ['<title>{" "}</title>', false],
    ['<title>Orders</title>', true],
    ['<title>{currentTitle}</title>', true],
  ] as const) {
    const file = 'App.tsx';
    const source = `const view = <svg role="img">${title}</svg>;`;
    const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const findings = checkMarkup(jsxDocument(sourceFile, file)).filter(({ ruleId }) => ruleId === svgNameRule);
    assert.equal(findings.length, named ? 0 : 1, title);
  }
});
