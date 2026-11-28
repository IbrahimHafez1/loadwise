import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { applyBulkFixes } from '../../../lib/shared/fix.js';
import { tempProject } from '../temp-project.js';
import type { Finding } from '../../../lib/shared/types.js';

const bin = path.resolve(import.meta.dirname, '../../../bin/loadwise.js');

function unusedImportFix(file: string): Finding {
  return {
    id: 'u1',
    ruleId: 'unused-import',
    checker: 'maint',
    file: 'a.ts',
    line: 1,
    message: 'join is unused',
    fix: {
      changes: [
        {
          file,
          line: 1,
          before: "import { join } from 'node:path';\nimport { readFileSync } from 'node:fs';",
          after: "import { readFileSync } from 'node:fs';",
        },
      ],
    },
  };
}

for (const newline of ['\n', '\r\n']) {
  const label = newline === '\n' ? 'LF' : 'CRLF';
  test(`a line-1 fix applies to a ${label} file with a byte order mark and keeps both`, (context) => {
    const lines = [
      "import { join } from 'node:path';",
      "import { readFileSync } from 'node:fs';",
      'export const x = 1;',
      '',
    ];
    const root = tempProject(context, { 'a.ts': '\uFEFF' + lines.join(newline) });
    const file = path.join(root, 'a.ts');
    const result = applyBulkFixes([unusedImportFix(file)], root, { verifyTypes: false });
    assert.deepEqual(
      result.applied.map((finding) => finding.id),
      ['u1'],
    );
    assert.deepEqual(result.refused, []);
    assert.equal(fs.readFileSync(file, 'utf8'), '\uFEFF' + lines.slice(1).join(newline));
  });
}

function handlerFindings(file: string): { wrapper: Finding; inner: Finding } {
  return {
    wrapper: {
      id: 'wrap',
      ruleId: 'async-route-unhandled-rejection',
      checker: 'rel',
      file: 'route.ts',
      line: 2,
      message: 'wrap in try',
      fix: {
        changes: [
          {
            file,
            line: 2,
            before: "app.get('/x', async (req, res) => {\n  await read(req.params.name);\n  res.send('ok');",
            after: [
              "app.get('/x', async (req, res, next) => {",
              '  try {',
              '    await read(req.params.name);',
              "    res.send('ok');",
              '  } catch (error) {',
              '    next(error);',
              '  }',
            ].join('\n'),
          },
        ],
      },
    },
    inner: {
      id: 'inner',
      ruleId: 'path-traversal',
      checker: 'sec',
      file: 'route.ts',
      line: 3,
      message: 'contain the path',
      fix: {
        changes: [
          {
            file,
            line: 3,
            before: '  await read(req.params.name);',
            after: '  // contained\n  await read(basename(req.params.name));',
          },
        ],
      },
    },
  };
}

const handler = [
  'declare const app: any, read: any, basename: any;',
  "app.get('/x', async (req, res) => {",
  '  await read(req.params.name);',
  "  res.send('ok');",
  '});',
  '',
].join('\n');

for (const order of ['wrapper first', 'inner first']) {
  test(`an edit inside a wrapping edit applies after it in the next pass (${order})`, (context) => {
    const root = tempProject(context, { 'route.ts': handler });
    const file = path.join(root, 'route.ts');
    const { wrapper, inner } = handlerFindings(file);
    const findings = order === 'wrapper first' ? [wrapper, inner] : [inner, wrapper];
    const result = applyBulkFixes(findings, root, { verifyTypes: false });
    assert.deepEqual(result.applied.map((finding) => finding.id).sort(), ['inner', 'wrap']);
    assert.deepEqual(result.refused, []);
    assert.equal(
      fs.readFileSync(file, 'utf8'),
      [
        'declare const app: any, read: any, basename: any;',
        "app.get('/x', async (req, res, next) => {",
        '  try {',
        '    // contained',
        '    await read(basename(req.params.name));',
        "    res.send('ok');",
        '  } catch (error) {',
        '    next(error);',
        '  }',
        '});',
        '',
      ].join('\n'),
    );
  });
}

test('a deferred fix stays in its rewritten handler when another handler has the same line', (context) => {
  const otherHandler = handler.slice(handler.indexOf('app.get')).replace("'/x'", "'/other'");
  const root = tempProject(context, { 'route.ts': handler + otherHandler });
  const file = path.join(root, 'route.ts');
  const { wrapper, inner } = handlerFindings(file);
  const result = applyBulkFixes([wrapper, inner], root, { verifyTypes: false });
  assert.deepEqual(result.refused, []);
  const updated = fs.readFileSync(file, 'utf8');
  assert.match(updated, /^ {4}await read\(basename\(req\.params\.name\)\);$/m);
  assert.ok(updated.endsWith(otherHandler));
});

test('an overlapping edit that no longer matches is not applied while other fixes still are', (context) => {
  const root = tempProject(context, {
    'route.ts': handler,
    'a.ts': "import { join } from 'node:path';\nimport { readFileSync } from 'node:fs';\n",
  });
  const file = path.join(root, 'route.ts');
  const { wrapper } = handlerFindings(file);
  const rewrite: Finding = {
    id: 'rewrite',
    ruleId: 'r-rewrite',
    checker: 'perf',
    file: 'route.ts',
    line: 3,
    message: 'rewrite the read',
    fix: {
      changes: [{ file, line: 3, before: '  await read(req.params.name);', after: '  void read(req.params.name);' }],
    },
  };
  const tight: Finding = {
    id: 'tight',
    ruleId: 'r-tight',
    checker: 'perf',
    file: 'route.ts',
    line: 3,
    message: 'partially overlaps the wrapper',
    fix: {
      changes: [
        {
          file,
          line: 3,
          before: "  await read(req.params.name);\n  res.send('ok');\n});",
          after: "  await read(req.params.name);\n  res.send('done');\n});",
        },
      ],
    },
  };
  const result = applyBulkFixes([wrapper, tight, rewrite, unusedImportFix(path.join(root, 'a.ts'))], root, {
    verifyTypes: false,
  });
  assert.deepEqual(result.applied.map((finding) => finding.id).sort(), ['rewrite', 'u1', 'wrap']);
  assert.deepEqual(
    result.refused.map(({ finding }) => finding.id),
    ['tight'],
  );
  assert.match(result.refused[0].reason, /^#wrap changes .*route\.ts:3 in this run; run the fix again after it$/);
  const updated = fs.readFileSync(file, 'utf8');
  assert.match(updated, /^ {4}void read\(req\.params\.name\);$/m);
  assert.doesNotMatch(updated, /done/);
  assert.equal(fs.readFileSync(path.join(root, 'a.ts'), 'utf8'), "import { readFileSync } from 'node:fs';\n");
});

test('fix --all applies a path-traversal fix inside an async Express handler it also wraps', (context) => {
  const root = tempProject(context, {
    'package.json': JSON.stringify({ name: 'probe', private: true, type: 'module', dependencies: { express: '4' } }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: { target: 'es2022', module: 'nodenext', moduleResolution: 'nodenext', noEmit: true },
      include: ['src'],
    }),
    'node_modules/express/package.json': JSON.stringify({ name: 'express', version: '0.0.0', types: 'index.d.ts' }),
    'node_modules/express/index.d.ts': 'declare function express(): any;\nexport default express;\n',
    'src/promises.ts': [
      "import { readFile } from 'node:fs/promises';",
      "import path from 'node:path';",
      "import express from 'express';",
      'const app = express();',
      "app.get('/x', async (req, res) => {",
      "  await readFile(path.resolve('/data', req.params.name));",
      "  res.send('ok');",
      '});',
      '',
    ].join('\n'),
    'src/other.ts':
      "import { join } from 'node:path';\nimport { readFileSync } from 'node:fs';\nexport const x = readFileSync;\n",
  });
  const fix = (): ReturnType<typeof spawnSync> =>
    spawnSync(process.execPath, [bin, 'fix', '--all', '--json', '--no-format'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
  const first = fix();
  assert.equal(first.status, 0, String(first.stderr));
  const report = JSON.parse(String(first.stdout));
  const applied = new Set(report.applied.map((finding: Finding) => finding.ruleId));
  for (const ruleId of ['async-route-unhandled-rejection', 'path-traversal', 'unused-import'])
    assert.ok(applied.has(ruleId), ruleId);
  assert.deepEqual(report.notApplied, []);
  const handlerText = fs.readFileSync(path.join(root, 'src/promises.ts'), 'utf8');
  assert.match(handlerText, /^ {2}try \{$/m);
  assert.match(handlerText, /^ {4}await readFile\(path\.resolve\('\/data', path\.basename\(req\.params\.name\)\)\);$/m);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/other.ts'), 'utf8'), /join/);

  const second = fix();
  assert.equal(second.status, 0, String(second.stderr));
  const rerun = JSON.parse(String(second.stdout));
  assert.equal(rerun.changedFiles, 0);
  assert.equal(fs.readFileSync(path.join(root, 'src/promises.ts'), 'utf8'), handlerText);
});

test('a file without a byte order mark does not gain one', (context) => {
  const root = tempProject(context, {
    'a.ts': "import { join } from 'node:path';\nimport { readFileSync } from 'node:fs';\n",
  });
  const file = path.join(root, 'a.ts');
  applyBulkFixes([unusedImportFix(file)], root, { verifyTypes: false });
  assert.equal(fs.readFileSync(file, 'utf8'), "import { readFileSync } from 'node:fs';\n");
});
