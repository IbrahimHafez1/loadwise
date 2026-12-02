import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import type { scanProjectFiles } from '../../lib/security/files/index.js';
import { packagePath } from '../../lib/shared/package-root.js';
import { tempProject } from '../shared/temp-project.js';

test('js-yaml reviews the constructor schema of the resolved installed package', (context) => {
  const source = [
    "import yaml from 'js-yaml';",
    "import { all as legacyTypes } from 'js-yaml-js-types';",
    'declare const options: unknown;',
    'declare const input: string;',
    'yaml.load(input);',
    'yaml.load(input, { schema: yaml.DEFAULT_SAFE_SCHEMA });',
    'yaml.load(input, { schema: yaml.DEFAULT_SCHEMA.extend(legacyTypes) });',
    'yaml.load(input, options);',
    'const unrelated = { load(_text: string) {} };',
    'unrelated.load(input);',
    'yaml.loadAll(input, (_document: unknown) => {});',
    'const configured = yaml.DEFAULT_SCHEMA.extend(legacyTypes);',
    'yaml.load(input, { schema: configured });',
    'yaml.safeLoad(input, { schema: yaml.DEFAULT_FULL_SCHEMA });',
    'const preview = "title: Preview";',
    'const legacyOptions = { schema: yaml.DEFAULT_FULL_SCHEMA };',
    'yaml.loadAll(preview, { schema: yaml.DEFAULT_FULL_SCHEMA });',
    'yaml.loadAll(preview, legacyOptions);',
    'const configuredOptions = { schema: configured };',
    'yaml.loadAll(preview, { schema: configured });',
    'yaml.loadAll(preview, configuredOptions);',
    'const handleDocument = (_document: unknown) => {};',
    'yaml.loadAll(preview, handleDocument);',
    'const mutableOptions = { schema: configured };',
    'mutableOptions.schema = yaml.DEFAULT_SCHEMA;',
    'yaml.loadAll(preview, mutableOptions);',
  ].join('\n');
  for (const [version, expected] of [
    ['3.14.2', [5, 11, 14, 17, 18]],
    ['4.2.0', [7, 13, 20, 21]],
  ] as const) {
    const root = tempProject(context, {
      'app.ts': source,
      'node_modules/js-yaml/package.json': JSON.stringify({ name: 'js-yaml', version, main: 'index.js' }),
      'node_modules/js-yaml/index.js': '',
    });
    const run = spawnSync(
      process.execPath,
      [packagePath('dist/bin/loadwise.js'), 'sec', '-p', root, '--json', '--include-contextual'],
      { encoding: 'utf8' },
    );
    assert.ok(run.status === 0 || run.status === 1, run.stderr);
    const report: Awaited<ReturnType<typeof scanProjectFiles>> = JSON.parse(run.stdout);
    const findings = report.findings.filter(({ ruleId }) => ruleId === 'js-yaml-unsafe-schema');
    assert.deepEqual(
      findings.map(({ line }) => line),
      [...expected],
    );
    assert.ok(findings.every(({ contextualReason, fix }) => contextualReason && !fix));
  }
});
