import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { check as checkJsYaml } from '../../lib/security/exposure/js-yaml.js';
import { loadSettings } from '../../lib/shared/config.js';
import type { SecurityRuleContext } from '../../lib/shared/types.js';
import { main as securityMain } from '../../lib/security/cli.js';
import type { scanProjectFiles } from '../../lib/security/files/index.js';
import { tempProject } from '../shared/temp-project.js';

test('js-yaml reviews the constructor schema of the resolved installed package', async (context) => {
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
    'yaml.load(...[input, { schema: yaml.DEFAULT_SAFE_SCHEMA }]);',
    'yaml.load(...[input]);',
    'yaml.load(input, ...args);',
    'yaml.load(input, { __proto__: { schema: yaml.DEFAULT_SAFE_SCHEMA } });',
    'yaml.load(input, { __proto__: null });',
    'yaml.load(input, { ["__proto__"]: { schema: yaml.DEFAULT_SAFE_SCHEMA } });',
    'yaml.load(input, { __proto__: inherit, schema: yaml.DEFAULT_FULL_SCHEMA });',
    'declare const args: unknown[];',
    'declare const inherit: object;',
    'yaml.load = yaml.safeLoad;',
    'yaml.load(input);',
  ].join('\n');
  const commonJsSource = [
    "const yaml = require('js-yaml');",
    'const text = "title: Preview";',
    'yaml.load(text);',
    'yaml.dump = () => text;',
    'yaml.load(text);',
    'yaml.load = yaml.safeLoad;',
    'yaml.load(text);',
  ].join('\n');
  const bindingsSource = [
    "const yaml = require('js-yaml');",
    "let { load, safeLoad } = require('js-yaml');",
    'const text = "title: Preview";',
    'load(text);',
    'load = safeLoad;',
    'load(text);',
    'const untouched = {};',
    'yaml.load(text, untouched);',
    'const options = {};',
    'const alias = options;',
    'alias.schema = yaml.DEFAULT_SAFE_SCHEMA;',
    'yaml.load(text, options);',
  ].join('\n');
  const reassignmentSource = [
    "let yaml = require('js-yaml');",
    "let { DEFAULT_FULL_SCHEMA: selectedSchema } = require('js-yaml');",
    'const text = "title: Preview";',
    'yaml.load(text, { schema: selectedSchema });',
    'selectedSchema = yaml.DEFAULT_SAFE_SCHEMA;',
    'yaml.load(text, { schema: selectedSchema });',
    'yaml.load(text);',
    'yaml = { load: yaml.safeLoad };',
    'yaml.load(text);',
  ].join('\n');
  const loopSource = [
    "let { load, safeLoad } = require('js-yaml');",
    'const text = "title: Preview";',
    'for (let step = 0; step < 2; step++) {',
    '  if (step === 1) load(text);',
    '  load = safeLoad;',
    '}',
    "let { load: changedAfterLoop } = require('js-yaml');",
    'for (let step = 0; step < 2; step++) changedAfterLoop(text);',
    'changedAfterLoop = safeLoad;',
  ].join('\n');
  const log = context.mock.method(console, 'log', () => {});
  for (const [version, expected] of [
    ['3.14.2', [5, 11, 14, 17, 18, 28, 31, 32, 33, 4, 8, 8, 3, 5, 4, 7]],
    ['4.2.0', [7, 13, 20, 21]],
  ] as const) {
    const root = tempProject(context, {
      'app.ts': source,
      'bindings.cjs': bindingsSource,
      'loops.cjs': loopSource,
      'reader.cjs': commonJsSource,
      'reassignments.cjs': reassignmentSource,
      'node_modules/js-yaml/package.json': JSON.stringify({ name: 'js-yaml', version, main: 'index.js' }),
      'node_modules/js-yaml/index.js': '',
    });
    log.mock.resetCalls();
    const status = await securityMain(['-p', root, '--json', '--include-contextual']);
    assert.ok(status === 0 || status === 1);
    const report: Awaited<ReturnType<typeof scanProjectFiles>> = JSON.parse(log.mock.calls.at(-1)?.arguments[0] ?? '');
    const findings = report.findings.filter(({ ruleId }) => ruleId === 'js-yaml-unsafe-schema');
    assert.deepEqual(
      findings.map(({ line }) => line),
      [...expected],
    );
    assert.ok(findings.every(({ contextualReason, fix }) => contextualReason && !fix));
  }
});

test('without an installed js-yaml only the v4 js-types schema is reported', async (context) => {
  const source = [
    "import yaml from 'js-yaml';",
    "import { all as legacyTypes } from 'js-yaml-js-types';",
    'declare const input: string;',
    'yaml.load(input);',
    'yaml.load(input, { schema: yaml.DEFAULT_FULL_SCHEMA });',
    'yaml.load(input, { schema: yaml.JSON_SCHEMA });',
    'yaml.load(input, { schema: yaml.DEFAULT_SCHEMA.extend(legacyTypes) });',
    'yaml.safeLoad(input, { schema: yaml.DEFAULT_SCHEMA.extend(legacyTypes) });',
  ].join('\n');
  const commonJsSource = [
    "const jsYaml = require('js-yaml');",
    "const jsYamlJsTypes = require('js-yaml-js-types');",
    'const text = "title: Preview";',
    'jsYaml.load(text, { schema: jsYaml.DEFAULT_SCHEMA.extend(jsYamlJsTypes.all) });',
    'jsYaml.load(text, { schema: jsYaml.CORE_SCHEMA });',
  ].join('\n');
  const log = context.mock.method(console, 'log', () => {});
  const root = tempProject(context, { 'app.ts': source, 'reader.cjs': commonJsSource });
  const status = await securityMain(['-p', root, '--json', '--include-contextual']);
  assert.ok(status === 0 || status === 1);
  const report: Awaited<ReturnType<typeof scanProjectFiles>> = JSON.parse(log.mock.calls.at(-1)?.arguments[0] ?? '');
  const findings = report.findings.filter(({ ruleId }) => ruleId === 'js-yaml-unsafe-schema');
  assert.deepEqual(
    findings.map(({ file, line }) => `${path.basename(file ?? '')}:${line}`),
    ['app.ts:7', 'reader.cjs:4'],
  );
});

test('disabling the js-yaml rule skips semantic analysis and respects file overrides', (context) => {
  const rule = 'js-yaml-unsafe-schema';
  const root = tempProject(context, {
    'loadwise.config.json': JSON.stringify({
      rules: { [rule]: 'off' },
      overrides: [{ files: ['enabled.ts'], rules: { [rule]: 'warn' } }],
    }),
  });
  const { isRuleEnabled } = loadSettings({ directory: root });
  const filename = path.join(root, 'disabled.ts');
  assert.equal(isRuleEnabled(rule, filename), false);
  assert.equal(isRuleEnabled(rule, path.join(root, 'enabled.ts')), true);
  const call = ts.factory.createCallExpression(ts.factory.createIdentifier('load'), undefined, []);
  const infer = () => assert.fail('a disabled rule must not perform semantic analysis');
  const ruleContext: SecurityRuleContext = {
    policy: { isRuleEnabled },
    sourceFile: ts.createSourceFile(filename, '', ts.ScriptTarget.Latest),
    strictNullChecks: false,
    libraryCall: infer,
    isPackageType: infer,
    report: infer,
    get checker() {
      return infer();
    },
    get program() {
      return infer();
    },
    get fileContext() {
      return infer();
    },
    get taint() {
      return infer();
    },
  };
  checkJsYaml(call, ruleContext);
});
