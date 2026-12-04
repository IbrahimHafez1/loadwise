import { ts } from '../engine/compiler.js';
import { isUnshadowedGlobal, staticPropertyName, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import {
  hasUseClientDirective,
  packageUsesNext,
  workspaceScopedPath,
} from '../../shared/analysis/execution-context.js';
import type { CheckerAdapter, PerformanceRuleContext } from '../../shared/types.js';
import type { CallExpression, SourceFile, Statement } from 'typescript';
import { normalizeSlashes } from '../../shared/system/posix-path.js';

interface FetchRead {
  call: CallExpression;
  url: string;
}

function awaitedGet(statement: Statement, checker: CheckerAdapter): FetchRead | undefined {
  if (!ts.isVariableStatement(statement) || statement.declarationList.declarations.length !== 1) return;
  const [binding] = statement.declarationList.declarations;
  if (!ts.isIdentifier(binding.name)) return;
  const awaited = unwrapExpression(binding.initializer);
  if (!awaited || !ts.isAwaitExpression(awaited)) return;
  const call = unwrapExpression(awaited.expression);
  if (!ts.isCallExpression(call) || !isUnshadowedGlobal(unwrapExpression(call.expression), 'fetch', checker)) return;
  if (call.arguments.length > 2) return;
  const url = unwrapExpression(call.arguments[0]);
  if (!url || !ts.isStringLiteralLike(url) || !/^https?:\/\//i.test(url.text)) return;
  const options = unwrapExpression(call.arguments[1]);
  if (options) {
    if (!ts.isObjectLiteralExpression(options) || options.properties.length !== 1) return;
    const [method] = options.properties;
    if (!ts.isPropertyAssignment(method) || staticPropertyName(method.name) !== 'method') return;
    const value = unwrapExpression(method.initializer);
    if (!ts.isStringLiteralLike(value) || value.text !== 'GET') return;
  }
  return { call, url: url.text };
}

function checkNextPageFetches(sourceFile: SourceFile, { checker, report }: PerformanceRuleContext): void {
  if (!/\/page\.[cm]?[jt]sx?$/i.test(normalizeSlashes(sourceFile.fileName)) || hasUseClientDirective(sourceFile))
    return;
  if (
    !/^(?:src\/)?app\/(?:.*\/)?page\.[cm]?[jt]sx?$/i.test(workspaceScopedPath(sourceFile.fileName)) ||
    !packageUsesNext(sourceFile.fileName)
  )
    return;
  const page = sourceFile.statements.find(
    (statement) =>
      ts.isFunctionDeclaration(statement) &&
      (ts.getCombinedModifierFlags(statement) & (ts.ModifierFlags.Default | ts.ModifierFlags.Async)) ===
        (ts.ModifierFlags.Default | ts.ModifierFlags.Async),
  );
  if (!page || !ts.isFunctionDeclaration(page) || !page.body) return;
  let previous: FetchRead | undefined;
  for (const statement of page.body.statements) {
    const read = awaitedGet(statement, checker);
    if (read && previous && read.url !== previous.url)
      report(
        read.call,
        'next-server-fetch-waterfall',
        'This Server Component waits for one GET before starting another request with an independent URL.',
        'Check ordering, abort and error-handling requirements before starting the requests concurrently.',
      );
    previous = read;
  }
}

export { checkNextPageFetches };
