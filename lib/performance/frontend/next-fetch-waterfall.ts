import { ts } from '../engine/compiler.js';
import { isUnshadowedGlobal, staticPropertyName, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import {
  hasUseClientDirective,
  packageUsesNext,
  workspaceScopedPath,
} from '../../shared/analysis/execution-context.js';
import type { CheckerAdapter, PerformanceRuleContext } from '../../shared/types.js';
import type { Block, CallExpression, Expression, SourceFile, Statement } from 'typescript';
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

function asyncArrowBody(expression: Expression | undefined): Block | undefined {
  const arrow = unwrapExpression(expression);
  if (!arrow || !ts.isArrowFunction(arrow) || !ts.isBlock(arrow.body)) return;
  if (ts.getCombinedModifierFlags(arrow) & ts.ModifierFlags.Async) return arrow.body;
}

// A default export names the page through an exported function, an inline arrow or a top-level const arrow.
function defaultAsyncPageBody(sourceFile: SourceFile): Block | undefined {
  // Read per call: the native engine swaps `ts` after modules load.
  const defaultAsync = ts.ModifierFlags.Default | ts.ModifierFlags.Async;
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      const flags = ts.getCombinedModifierFlags(statement);
      if ((flags & defaultAsync) === defaultAsync) return statement.body;
      continue;
    }
    if (!ts.isExportAssignment(statement) || statement.isExportEquals) continue;
    const exported = unwrapExpression(statement.expression);
    if (!ts.isIdentifier(exported)) return asyncArrowBody(exported);
    return asyncArrowBody(topLevelConstInitializer(sourceFile, exported.text));
  }
}

function topLevelConstInitializer(sourceFile: SourceFile, name: string): Expression | undefined {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) return declaration.initializer;
    }
  }
}

function checkNextPageFetches(sourceFile: SourceFile, { checker, report }: PerformanceRuleContext): void {
  if (!/\/page\.[cm]?[jt]sx?$/i.test(normalizeSlashes(sourceFile.fileName)) || hasUseClientDirective(sourceFile))
    return;
  if (
    !/^(?:src\/)?app\/(?:.*\/)?page\.[cm]?[jt]sx?$/i.test(workspaceScopedPath(sourceFile.fileName)) ||
    !packageUsesNext(sourceFile.fileName)
  )
    return;
  const body = defaultAsyncPageBody(sourceFile);
  if (!body) return;
  let previous: FetchRead | undefined;
  for (const statement of body.statements) {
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
