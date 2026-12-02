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

function jsxNameFindings(markup: string) {
  const file = 'App.tsx';
  const source = `const view = ${markup};`;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return checkMarkup(jsxDocument(sourceFile, file)).filter(({ ruleId }) => ruleId === svgNameRule);
}

test('static HTML can prove an ordinary missing or duplicate reference and an unnamed image', () => {
  const findings = referenceFindings(
    [
      '',
      '  <span id="shipping">Shipping</span>',
      '    <span id="shipping">Dispatch</span>',
      '    <p aria-describedby="shipping unavailable"></p>',
      '  <svg role="img"></svg>',
    ].join('\n'),
  );
  assert.deepEqual(
    findings.map(({ ruleId, line, column }) => ({ ruleId, line, column })),
    [
      { ruleId: idReferenceRule, line: 4, column: 8 },
      { ruleId: idReferenceRule, line: 4, column: 8 },
      { ruleId: svgNameRule, line: 5, column: 3 },
    ],
  );
  assert.deepEqual(findings[0].related, [
    { file: 'orders.html', line: 2, column: 3 },
    { file: 'orders.html', line: 3, column: 5 },
  ]);
  assert.match(findings[1].message, /no matching ID/);
});

test('ambiguous references retain two precise target locations when many elements share the ID', () => {
  const count = 160;
  const targets = [
    '  <span id="shipping">Shipping</span>',
    '    <span id="shipping">Dispatch</span>',
    ...Array.from({ length: count - 2 }, () => '<span id="shipping">Delivery</span>'),
  ];
  const references = Array.from({ length: count }, () => '    <p aria-describedby="shipping"></p>');
  const findings = referenceFindings(['', ...targets, ...references].join('\n'));

  assert.equal(findings.length, count);
  for (const [index, entry] of findings.entries()) {
    assert.equal(entry.ruleId, idReferenceRule);
    assert.equal(entry.line, count + index + 2);
    assert.equal(entry.column, 8);
    assert.deepEqual(entry.related, [
      { file: 'orders.html', line: 2, column: 3 },
      { file: 'orders.html', line: 3, column: 5 },
    ]);
  }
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
    assert.equal(jsxNameFindings(`<svg role="img">${title}</svg>`).length, named ? 0 : 1, title);
  }
});

test('SVG naming stays uncertain when a JSX prop can render the title', () => {
  assert.deepEqual(
    jsxNameFindings('<svg role="img" dangerouslySetInnerHTML={{ __html: "<title>Orders</title>" }} />'),
    [],
  );
  assert.equal(jsxNameFindings('<svg role="img" />').length, 1);
});

test('SVG display suppression applies to the image and its SVG ancestors', () => {
  for (const markup of [
    '<svg role="img" display="none"></svg>',
    '<svg><g display="none"><svg role="img"></svg></g></svg>',
    '<svg display="none"><svg role="img"></svg></svg>',
  ]) {
    assert.deepEqual(referenceFindings(markup), [], markup);
    assert.deepEqual(jsxNameFindings(markup), [], markup);
  }
  for (const markup of [
    '<svg role="img" display="inline"></svg>',
    '<svg><g display="inline"><svg role="img"></svg></g></svg>',
    '<div display="none"><svg role="img"></svg></div>',
    '<svg><foreignObject><div display="none"><svg role="img"></svg></div></foreignObject></svg>',
  ]) {
    assert.equal(referenceFindings(markup).length, 1, markup);
  }
  assert.equal(jsxNameFindings('<svg role="img" display="inline" />').length, 1);
});
