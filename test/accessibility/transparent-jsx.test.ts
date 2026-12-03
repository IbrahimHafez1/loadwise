import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { analyzeFile } from '../../lib/accessibility/analyze.js';
import type { ProgramAdapter } from '../../lib/shared/types.js';
import { withProgram } from '../performance/helpers.js';

const missingLabel = 'a11y-missing-form-label';
const skippedHeading = 'a11y-heading-level-skipped';

test('proven JSX wrappers preserve form-label and heading-order context', async () => {
  const contents = '<input /><h1>Start</h1><h4>End</h4>';
  const lines = [
    'import { Imported } from "./Imported.js";',
    'const Frame = ({ children: body }) => <section>{body}</section>;',
    'const Layout = (props) => { return <main>{props.children}</main>; };',
    'const Labelled = ({ children }) => <label>Search {children}</label>;',
    'const Repeats = ({ children }) => <div>{children}{children}</div>;',
    'const AddsHeading = ({ children }) => <div><h3>Added</h3>{children}</div>;',
    'const Branches = ({ children }) => ready ? <div>{children}</div> : null;',
    'const WithProps = ({ children }) => <div {...props}>{children}</div>;',
    'let Mutable = ({ children }) => <div>{children}</div>;',
    `const page = <Layout><Frame>${contents}</Frame></Layout>;`,
    `const baseline = <main>${contents}</main>;`,
    'const labelled = <Labelled><Frame><input /></Frame></Labelled>;',
    'const nativeLabel = <label>Search <Frame><input /></Frame></label>;',
    `const repeated = <Repeats>${contents}</Repeats>;`,
    `const added = <AddsHeading>${contents}</AddsHeading>;`,
    `const branches = <Branches>${contents}</Branches>;`,
    `const supplied = <Frame {...props}>${contents}</Frame>;`,
    `const spread = <WithProps>${contents}</WithProps>;`,
    `const mutable = <Mutable>${contents}</Mutable>;`,
    `const imported = <Imported>${contents}</Imported>;`,
    `function Shadowed(Frame) { return <Frame>${contents}</Frame>; }`,
    'const ordered = <main><h1>Start</h1><Frame><h4>End</h4></Frame></main>;',
  ];
  const files = {
    'App.tsx': lines.join('\n'),
    'Imported.tsx': 'export const Imported = ({ children }) => <div>{children}</div>;',
  };
  function verify(program: ProgramAdapter, sourceFile: ts.SourceFile): void {
    const findings = analyzeFile(program, sourceFile);
    for (const [rule, tag, expectedLines] of [
      [missingLabel, '<input', [10, 11]],
      [skippedHeading, '<h4', [10, 11, 22]],
    ] as const) {
      assert.deepEqual(
        findings.filter(({ ruleId }) => ruleId === rule).map(({ ruleId, line, column }) => [ruleId, line, column]),
        expectedLines.map((line) => [rule, line, lines[line - 1].indexOf(tag) + 1]),
      );
    }
  }
  if (process.env.PERF_CHECK_TEST_NATIVE === '1') {
    const { withNativeFixture } = await import('../performance/native-fixture.js');
    withNativeFixture('App.tsx', files, verify);
    return;
  }
  withProgram(
    '',
    files,
    (program) => {
      const sourceFile = program.getSourceFiles?.().find((file) => path.basename(file.fileName) === 'App.tsx');
      assert.ok(sourceFile);
      verify(program, sourceFile);
    },
    { jsx: ts.JsxEmit.Preserve },
  );
});
