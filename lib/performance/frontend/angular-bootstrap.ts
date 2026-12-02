import { ts } from '../engine/compiler.js';
import { initializerOf, propertyName } from '../schema/ts-helpers.js';
import { ANGULAR_MODULES, importedName, walkAll, walkSkippingFunctions } from './frontend-helpers.js';
import type { CheckerAdapter, PerformanceRuleContext, ProgramAdapter } from '../../shared/types.js';
import type { Expression, SourceFile, Statement } from 'typescript';

const angularBrowser = ['@angular/platform-browser'];
const zonelessProviders = new Set(['provideZonelessChangeDetection', 'provideExperimentalZonelessChangeDetection']);
const zonelessByProgram = new WeakMap<ProgramAdapter, ReadonlyMap<string, boolean>>();

function literalValue(expression: Expression | undefined, checker: CheckerAdapter) {
  if (!expression) return;
  const value = ts.skipOuterExpressions(expression);
  return ts.isIdentifier(value) || ts.isPropertyAccessExpression(value) ? initializerOf(value, checker) : value;
}

function hasZonelessProvider(expression: Expression | undefined, checker: CheckerAdapter): boolean {
  const config = literalValue(expression, checker);
  if (!config || !ts.isObjectLiteralExpression(config) || config.properties.some(ts.isSpreadAssignment)) return false;
  const providers = config.properties.find((property) => propertyName(property) === 'providers');
  if (!providers || !ts.isPropertyAssignment(providers)) return false;
  const values = literalValue(providers.initializer, checker);
  if (!values || !ts.isArrayLiteralExpression(values) || values.elements.some(ts.isSpreadElement)) return false;
  const names = values.elements.map((provider) =>
    ts.isCallExpression(provider) ? importedName(provider.expression, checker, ANGULAR_MODULES) : undefined,
  );
  return names.some((name) => name && zonelessProviders.has(name)) && !names.includes('provideZoneChangeDetection');
}

function runtimeModuleSpecifier(statement: Statement): Expression | undefined {
  if (ts.isExportDeclaration(statement)) {
    const named = statement.exportClause;
    if (
      statement.isTypeOnly ||
      (named &&
        ts.isNamedExports(named) &&
        named.elements.length > 0 &&
        named.elements.every((entry) => entry.isTypeOnly))
    )
      return;
    return statement.moduleSpecifier;
  }
  if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) return;
  const named = statement.importClause?.namedBindings;
  if (
    !statement.importClause?.name &&
    named &&
    ts.isNamedImports(named) &&
    named.elements.every((entry) => entry.isTypeOnly)
  )
    return;
  return statement.moduleSpecifier;
}

function reachableSources(root: SourceFile, checker: CheckerAdapter): ReadonlySet<string> {
  const visited = new Set<string>();
  const pending = [root];
  while (pending.length) {
    const source = pending.pop();
    if (!source || visited.has(source.fileName)) continue;
    visited.add(source.fileName);
    const enqueue = (target: Expression | undefined) => {
      if (!target || !ts.isStringLiteralLike(target)) return;
      const declarations = checker.getSymbolAtLocation(target)?.declarations ?? [];
      pending.push(...declarations.filter(ts.isSourceFile).filter((declaration) => !declaration.isDeclarationFile));
    };
    for (const statement of source.statements) enqueue(runtimeModuleSpecifier(statement));
    // Angular routes can reach a component without a static import from the owning application.
    walkAll(source, (node) => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) enqueue(node.arguments[0]);
    });
  }
  return visited;
}

function bootstrapModes({ program, checker }: PerformanceRuleContext): ReadonlyMap<string, boolean> {
  const cached = zonelessByProgram.get(program);
  if (cached) return cached;
  const modes = new Map<string, boolean>();
  const sources = program.getToolingSourceFiles?.() ?? program.getSourceFiles?.() ?? [];
  for (const source of sources) {
    if (source.isDeclarationFile || !source.text.includes('bootstrapApplication')) continue;
    walkSkippingFunctions(source, (node) => {
      if (
        !ts.isCallExpression(node) ||
        importedName(node.expression, checker, angularBrowser) !== 'bootstrapApplication'
      )
        return;
      const [component, config] = node.arguments;
      const root = literalValue(component, checker);
      if (!root || !ts.isClassDeclaration(root)) return;
      const zoneless = hasZonelessProvider(config, checker);
      for (const filename of reachableSources(root.getSourceFile(), checker))
        modes.set(filename, zoneless && modes.get(filename) !== false);
    });
  }
  zonelessByProgram.set(program, modes);
  return modes;
}

export function inZonelessAngularApp(source: SourceFile, context: PerformanceRuleContext): boolean {
  return bootstrapModes(context).get(source.fileName) === true;
}
