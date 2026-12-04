import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { checkAssignment } from '../../lib/security/exposure/prototype-pollution.js';
import { checkCall } from '../../lib/security/exposure/url-secrets.js';
import type { SecurityRuleContext } from '../../lib/shared/types.js';

function fixture(text: string) {
  const name = 'security-fast-paths-fixture.ts';
  const sourceFile = ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true);
  const options = { noLib: true, types: [] };
  const host = ts.createCompilerHost(options, true);
  host.getSourceFile = (file) => (file === name ? sourceFile : undefined);
  const program = ts.createProgram([name], options, host);
  const findings: string[] = [];
  const traceInputs: string[] = [];
  const context: SecurityRuleContext = {
    checker: program.getTypeChecker(),
    program,
    sourceFile,
    strictNullChecks: true,
    isPackageType: () => false,
    report: (_node, ruleId) => {
      findings.push(ruleId);
    },
    fileContext: { isTestSource: false, testSourceReason: undefined, underNonProductionGuard: () => false },
    libraryCall: () => undefined,
    taint: {
      trace: (expression) => {
        traceInputs.push(expression.getText());
        return undefined;
      },
      isUntracedParameter: () => false,
      urlControl: () => undefined,
    },
  };
  return { sourceFile, context, findings, traceInputs };
}

test('a shadowed undefined is checked by its type while literal primitives stay fast', () => {
  const { context, sourceFile, traceInputs } = fixture(`
declare const values: Record<string, unknown>, key: string;
function collect(undefined: object) {
  values[key] = undefined;
  values[key] = null;
  values[key] = 1;
}
`);
  const body = sourceFile.statements.find(ts.isFunctionDeclaration)?.body;
  assert.ok(body);
  for (const statement of body.statements) {
    assert.ok(ts.isExpressionStatement(statement) && ts.isBinaryExpression(statement.expression));
    checkAssignment(statement.expression, context);
  }
  assert.deepEqual(traceInputs, ['key']);
});

test('query argument detection uses the decoded name of an options property', () => {
  for (const [property, expected] of [
    ["'\\u0070arams'", ['secret-in-url-query']],
    ['params', ['secret-in-url-query']],
    ['details', []],
  ] as const) {
    const { context, sourceFile, findings } = fixture(`
declare const setting: string;
declare function get(path: string, options: object): void;
get('/example', { ${property}: { apiKey: setting } });
`);
    const statement = sourceFile.statements.at(-1);
    assert.ok(statement && ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression));
    checkCall(statement.expression, context);
    assert.deepEqual(findings, expected, property);
  }
});
