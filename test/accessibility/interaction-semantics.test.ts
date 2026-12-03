import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { jsxDocument } from '../../lib/accessibility/jsx-elements.js';
import { attributeNamed } from '../../lib/accessibility/markup.js';
import { checkMarkup } from '../../lib/accessibility/rules.js';
import { templateDocument } from '../../lib/accessibility/template-elements.js';
import { checkTemplateFile } from './check-template-file.js';

const missingChecked = 'a11y-aria-role-missing-checked';
const placeholderLink = 'a11y-placeholder-link-action';

function htmlFindings(source: string, rule: string) {
  return checkTemplateFile('page.html', source).filter(({ ruleId }) => ruleId === rule);
}

function jsxFindings(source: string, rule: string) {
  const file = 'App.tsx';
  return checkMarkup(jsxDocument(ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true), file)).filter(
    ({ ruleId }) => ruleId === rule,
  );
}

test('explicit checkbox and switch roles need a checked state on custom widgets', () => {
  for (const role of ['checkbox', 'switch']) {
    const [finding] = htmlFindings(`<div role="${role}" tabindex="0" aria-label="Select"></div>`, missingChecked);
    assert.match(finding?.message ?? '', new RegExp(role));
    for (const source of [
      `<div role="${role}" aria-checked="false"></div>`,
      `<input type="checkbox" role="${role}">`,
      `<div role="button ${role}"></div>`,
    ])
      assert.deepEqual(htmlFindings(source, missingChecked), [], source);
  }
  assert.equal(htmlFindings('<div role="unrecognized switch"></div>', missingChecked).length, 1);

  const jsx = `const view = <main>
    <div role="checkbox" />
    <div role="switch" aria-checked={checked} />
    <div role="switch" aria-checked={false} />
    <div role="checkbox" {...props} />
    <input type={kind} role="checkbox" />
    <Widget role="checkbox" />
  </main>;`;
  assert.deepEqual(
    jsxFindings(jsx, missingChecked).map(({ line }) => line),
    [2],
  );
});

test('anchors with click actions and unusable destinations are reviewed as actions', () => {
  for (const source of [
    '<a onclick="show()">Open dialog</a>',
    '<a href="" onclick="show()">Open dialog</a>',
    '<a href="javascript:void(0)" onclick="show()">Open dialog</a>',
    '<a href="JaVaScRiPt:    ;" onclick="show()">Open dialog</a>',
    '<a href="javascript:  void  (  0  )  ;" onclick="show()">Open dialog</a>',
    '<a href="#" role="button" onclick="show()">Open dialog</a>',
    '<a xlink:href="/help" onclick="show()">Open dialog</a>',
    '<svg><a href="" xlink:href="/help" onclick="show()">Open dialog</a></svg>',
    '<svg><foreignObject><a xlink:href="/help" onclick="show()">Open dialog</a></foreignObject></svg>',
  ])
    assert.equal(htmlFindings(source, placeholderLink).length, 1, source);

  for (const source of [
    '<a href="#">Back to top</a>',
    '<a href="#" onclick="track()">Back to top</a>',
    '<a href="#details" onclick="track()">Details</a>',
    '<a href="javascript:  void  (  1  )  ;" onclick="track()">Other script</a>',
    '<a href="#/settings" onclick="track()">Settings</a>',
    '<a href="" download onclick="save()">Save</a>',
    '<a routerLink="/settings" onclick="track()">Settings</a>',
    '<div hidden><a onclick="show()">Open dialog</a></div>',
    '<iframe><a onclick="show()">Open dialog</a></iframe>',
    '<a href="{{ destination }}" onclick="show()">Open dialog</a>',
    '<button onclick="show()">Open dialog</button>',
    '<svg><a xlink:href="/help" onclick="track()">Help</a></svg>',
  ])
    assert.deepEqual(htmlFindings(source, placeholderLink), [], source);

  const jsx = `const view = <main>
    <a onClick={show}>Open dialog</a>
    <a href={destination} onClick={show}>Open dialog</a>
    <a onClick={show} {...props}>Open dialog</a>
    <a onClick={() => {}}>Open dialog</a>
    <Link onClick={show}>Open dialog</Link>
    <a onClick={null}>Label</a>
    <a onClick={void 0}>Label</a>
    <svg><a xlinkHref="/help" onClick={track}>Help</a></svg>
    <svg><a xlinkHref={link} onClick={track}>Help</a></svg>
  </main>;`;
  assert.deepEqual(
    jsxFindings(jsx, placeholderLink).map(({ line }) => line),
    [2],
  );
});

test('placeholder links reuse ancestor visibility within one markup scan', () => {
  const linkCount = 24;
  const maxReadsPerScan = 4;
  const links = '<a onclick="show()">Open dialog</a>'.repeat(linkCount);
  const document = templateDocument('page.html', `<main aria-hidden="false">${links}</main>`, 'html');
  const visibility = attributeNamed(document.roots[0], 'aria-hidden')?.value;
  assert.ok(visibility?.kind === 'static');
  let value = ' '.repeat(4096) + 'FALSE';
  let reads = 0;
  Object.defineProperty(visibility, 'text', {
    get() {
      reads++;
      return value;
    },
  });
  const findings = () => checkMarkup(document).filter(({ ruleId }) => ruleId === placeholderLink);

  assert.equal(findings().length, linkCount);
  assert.ok(reads <= maxReadsPerScan, `Read shared aria-hidden value ${reads} times`);
  value = 'TRUE';
  reads = 0;
  assert.deepEqual(findings(), []);
  assert.ok(reads <= maxReadsPerScan, `Read shared aria-hidden value ${reads} times`);
});

test('SVG placeholder links reuse their nearest namespace boundary', (context) => {
  const ancestorName = 'x'.repeat(2048);
  const svgLink = '<a xlink:href="/help" onclick="show()">Open</a>';
  const linkCount = 24;
  const document = templateDocument(
    'page.html',
    `<svg><${ancestorName}>\n${Array.from({ length: linkCount }, () => svgLink).join('\n')}\n</${ancestorName}></svg>`,
    'html',
  );
  const original = String.prototype.toLowerCase;
  let folds = 0;
  context.mock.method(String.prototype, 'toLowerCase', function (this: string) {
    if (this === ancestorName) folds++;
    return original.call(this);
  });

  assert.deepEqual(
    checkMarkup(document).filter(({ ruleId }) => ruleId === placeholderLink),
    [],
  );
  assert.ok(folds <= 1, `Case-folded the same ancestor tag ${folds} times`);
  const mixed = `<svg><foreignObject>
${svgLink}
<svg><g>${svgLink}</g></svg>
${svgLink}
</foreignObject></svg>`;
  assert.deepEqual(
    htmlFindings(mixed, placeholderLink).map(({ ruleId, line, column }) => [ruleId, line, column]),
    [
      [placeholderLink, 2, 1],
      [placeholderLink, 4, 1],
    ],
  );
});
