import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { testPathKind, testPathKindInProject } from '../../../lib/shared/analysis/execution-context.js';
import { tempProject } from '../temp-project.js';

test('test path kinds distinguish test cases, support files and production paths', () => {
  const paths = {
    'src/latest/a.ts': undefined,
    'src/contest/a.ts': undefined,
    'src/attest/a.ts': undefined,
    'src/latest-utils/a.ts': undefined,
    'src/retrieval/a.ts': undefined,
    'src/testing/a.ts': undefined,
    'spec/a.ts': 'test-directory',
    'specs/a.ts': 'test-directory',
    'src/__tests__/a.ts': 'test-directory',
    'src\\__tests__\\a.ts': 'test-directory',
    'test/a.ts': 'test-directory',
    'tests/a.ts': 'test-directory',
    'integration-tests/a.ts': 'test-directory',
    'test-d/foo.ts': 'test-directory',
    'type-tests/foo.ts': 'test-directory',
    'dtslint/foo.ts': 'test-directory',
    'src/a.test.ts': 'test-file',
    'src/a.test-d.ts': 'test-file',
    'src/a.spec.ts': 'test-file',
    'a.e2e-spec.ts': 'e2e',
    'a.e2e-test.ts': 'e2e',
    'a.cy.ts': 'e2e',
    'cypress/component/a.tsx': 'e2e',
    'e2e/a.ts': 'e2e',
    'a.stories.tsx': undefined,
    'test-utils/a.ts': 'helper',
    'medusa-test-utils/a.ts': 'helper',
    'agent-evals/a.ts': 'helper',
    'src/testSetup.ts': 'helper',
    'jest.setup.ts': 'helper',
    'fixtures/a.ts': 'fixture',
    'test/__fixtures__/a.test.ts': 'fixture',
    'src/__mocks__/a.ts': 'fixture',
  };

  assert.deepEqual(Object.fromEntries(Object.keys(paths).map((file) => [file, testPathKind(file)])), paths);
});

test('absolute paths classify inside their own project', (context) => {
  const root = tempProject(context, { 'tests/standalone/package.json': '{"private":true}' }, { isolate: false });
  assert.equal(testPathKindInProject(path.join(root, 'tests/standalone/src/server.ts')), undefined);
  assert.equal(testPathKindInProject(path.join(root, 'tests/standalone/test/server.ts')), 'test-directory');
});

test('a nested TypeScript-only config keeps the source path inside its owning package', (context) => {
  const root = tempProject(context, {
    'packages/service/package.json': '{"private":true}',
    'packages/service/src/__tests__/resources/case/tsconfig.json': '{}',
  });
  const file = path.join(root, 'packages/service/src/__tests__/resources/case/fixture.ts');
  assert.equal(testPathKindInProject(file), 'test-directory');
});
