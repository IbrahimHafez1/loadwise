import path from 'node:path';
import { ts } from '../performance/engine/compiler.js';
import { isSeedSource, relativeToProject } from '../performance/analysis/review-context.js';
import {
  classifyExecutionContext,
  testPathKind,
  testPathKindInProject,
  workspaceScopedPath,
} from '../shared/analysis/execution-context.js';
import type { Expression, Node, SourceFile } from 'typescript';

// Fixtures, mocks, examples and stories hold sample values on purpose, so security findings there
// are contextual.
const sampleSourcePattern = /(?:^|[/\\])(?:mocks?|examples?)[/\\]/i;
const specDirectory = /(?:^|\/)specs?(?=\/)/gi;
const storySourcePattern = /\.stories\.[cm]?[jt]sx?$/i;
const testSourceReason = 'Test or example source.';

// Relative to the folder Loadwise runs in, so a project that itself sits in an `examples/` folder
// keeps its findings while an example app inside the checked repository stays contextual. A file
// outside that folder is taken relative to its own project.
function relativeToCheckedFolder(file: string) {
  const relative = path.relative(process.cwd(), path.resolve(file));
  return relative.startsWith('..') || path.isAbsolute(relative) ? relativeToProject(file) : relative;
}

function isTestSource(file: string) {
  return (
    Boolean(testPathKindInProject(file)) ||
    isSeedSource(file) ||
    testPathKind(relativeToCheckedFolder(file)) === 'fixture' ||
    sampleSourcePattern.test(relativeToCheckedFolder(file)) ||
    sampleSourcePattern.test(workspaceScopedPath(file)) ||
    storySourcePattern.test(file)
  );
}

// A production feature directory may be named "specs". Rules for server registration
// keep their prior coverage when that name is the only test evidence.
export function onlySpecDirectoryContext(file: string): boolean {
  if (testPathKindInProject(file) !== 'test-directory' || isSeedSource(file) || storySourcePattern.test(file))
    return false;
  const scoped = workspaceScopedPath(file);
  const withoutSpecs = scoped.replaceAll(specDirectory, '');
  const checked = relativeToCheckedFolder(file);
  return (
    withoutSpecs !== scoped &&
    !testPathKind(withoutSpecs) &&
    testPathKind(checked) !== 'fixture' &&
    !sampleSourcePattern.test(checked) &&
    !sampleSourcePattern.test(scoped)
  );
}

const nonProductionNames = /^(?:isDev|isDevelopment|isTest|isLocal|debug|DEBUG)$/;

// `process.env.NODE_ENV !== 'production'`, `NODE_ENV === 'development'` or a dev flag such as
// `isDev`.
function isNonProductionCondition(condition: Expression): boolean {
  const expression = ts.skipOuterExpressions(condition);
  if (ts.isIdentifier(expression) || ts.isPropertyAccessExpression(expression)) {
    const name = ts.isIdentifier(expression) ? expression.text : expression.name.text;
    return nonProductionNames.test(name);
  }
  if (!ts.isBinaryExpression(expression)) return false;
  const operator = expression.operatorToken.kind;
  if (operator === ts.SyntaxKind.AmpersandAmpersandToken)
    return isNonProductionCondition(expression.left) || isNonProductionCondition(expression.right);
  const equality = operator === ts.SyntaxKind.EqualsEqualsEqualsToken || operator === ts.SyntaxKind.EqualsEqualsToken;
  const inequality =
    operator === ts.SyntaxKind.ExclamationEqualsEqualsToken || operator === ts.SyntaxKind.ExclamationEqualsToken;
  if (!equality && !inequality) return false;
  const [environment, literal] = ts.isStringLiteralLike(expression.right)
    ? [expression.left, expression.right]
    : [expression.right, expression.left];
  if (!ts.isStringLiteralLike(literal) || !environment.getText().endsWith('NODE_ENV')) return false;
  return inequality ? literal.text === 'production' : literal.text !== 'production';
}

// True when `node` only runs on the branch of an if/conditional whose condition says the process is
// not production.
function underNonProductionGuard(node: Node) {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isIfStatement(parent) || ts.isConditionalExpression(parent)) {
      const [condition, thenBranch] = ts.isIfStatement(parent)
        ? [parent.expression, parent.thenStatement]
        : [parent.condition, parent.whenTrue];
      if (child === thenBranch && isNonProductionCondition(condition)) return true;
    }
    if (ts.isFunctionLike(parent)) return false;
  }
  return false;
}

function createFileContext(sourceFile: SourceFile) {
  let testSource: boolean | undefined;
  const resolveTestSource = (): boolean =>
    (testSource ??=
      isTestSource(sourceFile.fileName) || classifyExecutionContext(sourceFile).runtime === 'test-fixture');
  return {
    get isTestSource() {
      return resolveTestSource();
    },
    get testSourceReason() {
      return resolveTestSource() ? testSourceReason : undefined;
    },
    underNonProductionGuard,
  };
}

export { createFileContext, isTestSource, underNonProductionGuard, testSourceReason };
