import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildFix, createFileCache, loadBuilders } from '../../lib/performance/site-fix.js';
import { tempProject } from '../shared/temp-project.js';

const ruleId = 'a11y-input-missing-autocomplete';
const field = '<input type="email" id="email" name="email" aria-label="Email"';

test('personal email previews use native HTML and JSX spelling and require review', async (context) => {
  await loadBuilders();
  const directory = tempProject(context);
  for (const [name, source, tag, attribute] of [
    ['profile.html', '<form>\r\n  ' + field.replace('<input', '<INPUT') + '></form>', '<INPUT', 'autocomplete'],
    ['profile.tsx', 'const field = ' + field + ' />;', '<input', 'autoComplete'],
  ]) {
    const file = path.join(directory, name);
    const before = source.slice(0, source.indexOf(tag)).split('\n');
    const finding = { file, line: before.length, column: before[before.length - 1].length + 1, ruleId, message: '' };
    fs.writeFileSync(file, source);
    const preview = () => buildFix(finding, createFileCache(), { comments: false });
    const first = preview();
    assert.equal(first?.requiresReview, true);
    assert.match(first.note ?? '', /own email address/);
    assert.deepEqual(preview(), first);
    assert.equal(fs.readFileSync(file, 'utf8'), source);
    const expected = source.replace(tag, tag + ' ' + attribute + '="email"');
    assert.ok(first.changes.some((change) => change.after.includes(tag + ' ' + attribute + '="email"')));
    fs.writeFileSync(file, expected);
    assert.equal(preview(), undefined);
  }
});

test('uncertain ownership, existing tokens and values, or dynamic markup retain manual review', async (context) => {
  await loadBuilders();
  const directory = tempProject(context);
  const input = field + '>';
  const cases = [
    ['form.html', '<form><h1>Invite a teammate</h1>' + input + '</form>'],
    ['profile.html', '<form><h2>Guardian details</h2>' + input + '</form>'],
    ['profile.tsx', 'const registration = <form>Guardian details' + field + ' /></form>;'],
    ['profile.html', '<form aria-label="Emergency contact">' + input + '</form>'],
    ['admin-search.html', input],
    ['pages/invite/index.html', input],
    ['profile.html', '<form role="search">' + input + '</form>'],
    ['profile.html', '<form autocomplete="off">' + input + '</form>'],
    ['profile.html', input + input],
    ...[
      'autocomplete="off"',
      'autocomplete=""',
      'value="existing"',
      'form="outside"',
      'aria-labelledby="caption"',
      'type="password"',
      'name="other"',
      'multiple',
    ].map((attr) => ['profile.html', field + ' ' + attr + '>']),
    ['profile.html', input.replace('type="email"', 'type="password"')],
    ['profile.html', input.replace('id="email"', 'id="confirmation"')],
    ['profile.html', input.replace('name="email"', 'name="account"')],
    ['profile.component.html', input],
    ['profile.html', input + '{{caption}}'],
    ['profile.html', '<script src="form.js"></script>' + input],
    ['profile.tsx', 'const field = ' + field + ' {...props} />;'],
    ['profile.tsx', 'const field = <form>{caption}' + field + ' /></form>;'],
    ['profile.tsx', 'const field = enabled && ' + field + ' />;'],
    ['profile.tsx', 'const field = <Layout>' + field + ' /></Layout>;'],
  ];
  for (const [name, source] of cases) {
    const file = path.join(directory, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
    const finding = { file, line: 1, column: source.indexOf('<input') + 1, ruleId, message: '' };
    assert.equal(buildFix(finding, createFileCache(), { comments: false }), undefined, source);
  }
});
