// Characterizes every rule's own test-path pattern so they can be merged deliberately. Divergences today:
// - `spec/` and `specs/` folders count only for duplicates (`spec/` only), literal-awaits, type-safety-hygiene and
//   tsconfig-strict.
// - `*.cy.ts` counts only for type-safety-hygiene; a `cypress/` folder adds only the http-timeouts family below.
// - `*.stories.tsx` counts only for security and stray-console; execution-context knows `stories/` folders, not the suffix.
// - The http-timeouts family (http-timeouts, backend-security-mastery, transaction-io, request-heavy-work,
//   pure-js-hashing) and rate-limits miss `test/`, `tests/` and `test-utils/`.
// - rate-limits, duplicates and the test-write classifier miss `*.e2e-spec.ts`; rate-limits also misses `e2e/`.
// - `integration-tests/` is missed by review-context and index-rules-table although execution-context has it.
// - literal-awaits knows `fixtures/` but not `__fixtures__/`; the http-timeouts family knows only `__fixtures__/`.
// - `src/testing/` counts only for error-values and `src/mocks/` only for security.
// - Rules handed the absolute `sourceFile.fileName` (the http-timeouts family, literal-awaits, rate-limits) also
//   match test folders above the project root.
// - `latest`, `contest` and `attest` folders match nothing: no pattern matches `test` as a bare substring.
// Deliberate: both secrets modules judge basenames and count mock, fake or sample names; error-values,
// stray-console and tsconfig-strict use wider non-production folder lists; suspicious-logic only skips fixtures.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { classifyExecutionContext } from '../../../lib/shared/analysis/execution-context.js';
import { createFileContext } from '../../../lib/security/file-context.js';
import {
  createTestWriteClassifier,
  isTestSource as isPerformanceTestSource,
} from '../../../lib/performance/analysis/review-context.js';
import { isTestSource as isIndexRuleTestSource } from '../../../lib/performance/index-rules/index-rules-table.js';
import { testSourcePattern as snapshotTestSource } from '../../../lib/maintainability/analysis/snapshot-context.js';
import { testFile as duplicateTestFile } from '../../../lib/maintainability/quality/duplicates.js';
import { packagePath } from '../../../lib/shared/package-root.js';

function privatePattern(module: string, name: string): RegExp {
  const file = packagePath('lib', ...module.split('/'));
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name) continue;
      const initializer = declaration.initializer;
      assert.ok(
        initializer && ts.isRegularExpressionLiteral(initializer),
        `${module}: ${name} is no longer a regex literal`,
      );
      const literal = initializer.text;
      const end = literal.lastIndexOf('/');
      return new RegExp(literal.slice(1, end), literal.slice(end + 1));
    }
  }
  assert.fail(`${module}: ${name} not found`);
}

const posix = (file: string) => file.replaceAll('\\', '/');
// Per-node rules read `sourceFile.fileName`, which is absolute.
const absolute = (file: string) => '/repo/' + file;
const baseName = (file: string) => file.split(/[\\/]/).pop() ?? file;

function classifiers(root: string): Record<string, (file: string) => boolean> {
  const inProject = (file: string) => path.join(root, ...file.split(/[\\/]/));
  const sourceAt = (file: string) => ts.createSourceFile(inProject(file), '', ts.ScriptTarget.Latest, true);
  const testWrite = createTestWriteClassifier();
  const regex = (module: string, name: string, input: (file: string) => string) => {
    const pattern = privatePattern(module, name);
    return (file: string) => pattern.test(input(file));
  };
  return {
    'execution-context': (file) => classifyExecutionContext(sourceAt(file)).runtime === 'test-fixture',
    'security/file-context': (file) => createFileContext(sourceAt(file)).isTestSource,
    'review-context': (file) => isPerformanceTestSource(inProject(file)),
    'review-context/test-write': (file) => testWrite(inProject(file), 'prisma-dependent-writes') !== undefined,
    'index-rules-table': (file) => isIndexRuleTestSource(inProject(file)),
    'snapshot-context': (file) => snapshotTestSource.test(posix(file)),
    duplicates: (file) => duplicateTestFile.test(posix(file)),
    'http-timeouts': regex('performance/request/http-timeouts.ts', 'testFile', (file) => posix(absolute(file))),
    'backend-security-mastery': regex('security/exposure/backend-security-mastery.ts', 'TEST_FILE', (file) =>
      posix(absolute(file)),
    ),
    'literal-awaits': regex('performance/site-fixes/literal-awaits.ts', 'testFile', absolute),
    'type-safety-hygiene': regex('maintainability/quality/type-safety-hygiene.ts', 'TEST_FILE', posix),
    'transaction-io': regex('performance/query-loops/transaction-io.ts', 'TEST_FILE', (file) => posix(absolute(file))),
    'request-heavy-work': regex('performance/request/request-heavy-work.ts', 'TEST_FILE', (file) =>
      posix(absolute(file)),
    ),
    'pure-js-hashing': regex('performance/request/pure-js-hashing.ts', 'TEST_FILE', (file) => posix(absolute(file))),
    'rate-limits': regex('security/auth-crypto/rate-limits.ts', 'testFile', absolute),
    'files/secrets': regex('security/files/secrets.ts', 'testFileName', baseName),
    'auth-crypto/secrets': regex('security/auth-crypto/secrets.ts', 'sampleFileName', baseName),
    'error-values': regex('reliability/error-values.ts', 'looseFolder', posix),
    'suspicious-logic': regex('reliability/suspicious-logic.ts', 'fixtureFolder', posix),
    'tsconfig-strict': regex('maintainability/quality/tsconfig-strict.ts', 'NON_PRODUCTION_FOLDER', posix),
    'stray-console': regex('maintainability/quality/stray-console.ts', 'NON_PRODUCTION_PATH', posix),
  };
}

const testSuffixMatchers = [
  'execution-context',
  'security/file-context',
  'review-context',
  'review-context/test-write',
  'index-rules-table',
  'snapshot-context',
  'duplicates',
  'http-timeouts',
  'backend-security-mastery',
  'literal-awaits',
  'type-safety-hygiene',
  'transaction-io',
  'request-heavy-work',
  'pure-js-hashing',
  'rate-limits',
];
const testFolderMatchers = [
  'execution-context',
  'security/file-context',
  'review-context',
  'review-context/test-write',
  'index-rules-table',
  'snapshot-context',
  'duplicates',
  'literal-awaits',
  'type-safety-hygiene',
  'error-values',
  'tsconfig-strict',
  'stray-console',
];
const underscoreTestsMatchers = [
  'execution-context',
  'security/file-context',
  'review-context',
  'review-context/test-write',
  'index-rules-table',
  'snapshot-context',
  'duplicates',
  'http-timeouts',
  'backend-security-mastery',
  'literal-awaits',
  'type-safety-hygiene',
  'transaction-io',
  'request-heavy-work',
  'pure-js-hashing',
  'rate-limits',
  'error-values',
  'tsconfig-strict',
  'stray-console',
];

// Path -> the patterns that treat it as test (or fixture, sample, non-production) source, in declaration order.
const expected: Record<string, readonly string[]> = {
  'src/a.ts': [],
  'src/a.test.ts': [...testSuffixMatchers, 'files/secrets'],
  'src/a.spec.ts': testSuffixMatchers,
  'a.e2e-spec.ts': [
    'execution-context',
    'security/file-context',
    'review-context',
    'index-rules-table',
    'snapshot-context',
    'http-timeouts',
    'backend-security-mastery',
    'literal-awaits',
    'type-safety-hygiene',
    'transaction-io',
    'request-heavy-work',
    'pure-js-hashing',
    'files/secrets',
  ],
  'a.cy.ts': ['type-safety-hygiene'],
  'a.stories.tsx': ['security/file-context', 'stray-console'],
  'test/a.ts': testFolderMatchers,
  'tests/a.ts': testFolderMatchers,
  'spec/a.ts': ['duplicates', 'literal-awaits', 'type-safety-hygiene', 'tsconfig-strict'],
  'specs/a.ts': ['literal-awaits', 'type-safety-hygiene', 'tsconfig-strict'],
  '__tests__/a.ts': underscoreTestsMatchers,
  // Every caller normalizes separators or uses a `[/\\]` class, so a Windows path classifies the same.
  'src\\__tests__\\a.ts': underscoreTestsMatchers,
  'e2e/a.ts': [
    'execution-context',
    'security/file-context',
    'review-context',
    'index-rules-table',
    'snapshot-context',
    'http-timeouts',
    'backend-security-mastery',
    'literal-awaits',
    'type-safety-hygiene',
    'transaction-io',
    'request-heavy-work',
    'pure-js-hashing',
    'error-values',
    'tsconfig-strict',
  ],
  'cypress/component/a.tsx': ['http-timeouts', 'backend-security-mastery', 'type-safety-hygiene', 'request-heavy-work'],
  'integration-tests/a.ts': [
    'execution-context',
    'security/file-context',
    'snapshot-context',
    'type-safety-hygiene',
    'error-values',
  ],
  'test-utils/a.ts': ['execution-context', 'security/file-context', 'review-context', 'error-values'],
  'fixtures/a.ts': [
    'execution-context',
    'security/file-context',
    'literal-awaits',
    'error-values',
    'suspicious-logic',
    'stray-console',
  ],
  '__fixtures__/a.ts': [
    'execution-context',
    'security/file-context',
    'http-timeouts',
    'backend-security-mastery',
    'request-heavy-work',
    'error-values',
    'suspicious-logic',
  ],
  'src/mocks/a.ts': ['security/file-context'],
  'src/a.mock.ts': ['files/secrets', 'auth-crypto/secrets'],
  'src/testing/a.ts': ['error-values'],
  'src/latest/a.ts': [],
  'src/contest/a.ts': [],
  'src/attest/a.ts': [],
};

test('test-path patterns classify the shared path table as recorded', (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loadwise-path-table-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  const table = Object.entries(classifiers(root));
  const actual = Object.fromEntries(
    Object.keys(expected).map((file) => [file, table.filter(([, matches]) => matches(file)).map(([name]) => name)]),
  );
  assert.deepEqual(actual, expected);
});
