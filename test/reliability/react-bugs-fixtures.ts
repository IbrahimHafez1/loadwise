import assert from 'node:assert/strict';
import ts from 'typescript';
import { checkReactBugs } from '../../lib/reliability/react-bugs.js';
import { withProgram } from '../performance/helpers.js';

const packages = {
  'node_modules/react/index.d.ts': `
    export declare function useEffect(effect: () => void | (() => void), deps?: unknown[]): void;
    export declare function useState<T>(initial: T): [T, (value: T | ((previous: T) => T)) => void];
    declare const React: { useEffect: typeof useEffect };
    export default React;
  `,
  'hooks.ts': 'export default { useEffect(callback: () => void) { callback(); } };',
};
const options = { lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], jsx: ts.JsxEmit.Preserve };

function ruleIds(source: string, fileName = 'view.tsx', files: Record<string, string> = {}): string[] {
  return withProgram(
    'export {};',
    { ...packages, ...files, [fileName]: source },
    (program) => {
      assert.ok(program.getSourceFiles);

      const sourceFile = program.getSourceFiles().find((file) => file.fileName.endsWith(fileName));
      assert.ok(sourceFile);
      return checkReactBugs(sourceFile, fileName, program.getTypeChecker()).map(({ ruleId }) => ruleId);
    },
    options,
  );
}

export { options, packages, ruleIds };
