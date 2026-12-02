import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { major, valid } from 'semver';
import { ts } from '../../performance/engine/compiler.js';
import { effectiveProperty, staticMemberName } from '../../shared/analysis/ast-semantics.js';
import { importedFrom, stripExpression } from '../bindings.js';
import { calledExport, fieldWritesOf, initializerOf } from '../injection/shared.js';
import { objectLiteralOf } from './literals.js';
import type { CallExpression, Expression } from 'typescript';
import type { SecurityRuleContext } from '../../shared/types.js';

const ruleId = 'js-yaml-unsafe-schema';
const loaders = new Set(['load', 'loadAll', 'safeLoad', 'safeLoadAll']);
const versions = new WeakMap<SecurityRuleContext, number | undefined>();

function manifestMajor(filename: string): number | undefined {
  try {
    const manifest: { name?: string; version?: string } = JSON.parse(fs.readFileSync(filename, 'utf8'));
    return manifest.name === 'js-yaml' && manifest.version && valid(manifest.version)
      ? major(manifest.version)
      : undefined;
  } catch {
    return undefined;
  }
}

function installedMajor(context: SecurityRuleContext): number | undefined {
  if (versions.has(context)) return versions.get(context);
  let version: number | undefined;
  try {
    // Resolve the package as seen by this source file. Never import or evaluate its code.
    const fromSource = createRequire(path.resolve(context.sourceFile.fileName));
    let directory = path.dirname(fromSource.resolve('js-yaml'));
    for (;;) {
      const manifest = path.join(directory, 'package.json');
      if (fs.existsSync(manifest)) {
        version = manifestMajor(manifest);
        break;
      }
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  } catch {
    // Declared dependency ranges do not prove which version resolves at this call.
  }
  versions.set(context, version);
  return version;
}

function importedMember(
  expression: Expression | undefined,
  module: string,
  context: SecurityRuleContext,
): string | undefined {
  const value = stripExpression(expression);
  if (!value) return;
  if (ts.isIdentifier(value)) {
    const binding = importedFrom(value, context.checker);
    return binding?.module === module ? binding.exported : undefined;
  }
  if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
    const binding = importedFrom(stripExpression(value.expression), context.checker);
    return binding?.module === module ? staticMemberName(value) : undefined;
  }
}

function enablesConstructors(schema: Expression, version: number, context: SecurityRuleContext): boolean {
  const original = stripExpression(schema);
  const value = (ts.isIdentifier(original) && initializerOf(original, context.checker)) || original;
  if (version === 3) return importedMember(value, 'js-yaml', context) === 'DEFAULT_FULL_SCHEMA';
  if (version !== 4 || !ts.isCallExpression(value)) return false;
  const callee = stripExpression(value.expression);
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === 'extend' &&
    importedMember(callee.expression, 'js-yaml', context) === 'DEFAULT_SCHEMA' &&
    importedMember(value.arguments[0], 'js-yaml-js-types', context) === 'all'
  );
}

function optionsArgument(call: CallExpression, name: string, context: SecurityRuleContext): Expression | undefined {
  const second = stripExpression(call.arguments[1]);
  if (!name.endsWith('All')) return second;
  if (call.arguments[2]) return stripExpression(call.arguments[2]);
  return objectLiteralOf(second, context.checker) ? second : undefined;
}

function check(call: CallExpression, context: SecurityRuleContext) {
  const callee = stripExpression(call.expression);
  if (ts.isPropertyAccessExpression(callee) && !loaders.has(callee.name.text)) return;
  const binding = context.libraryCall(call);
  const name = calledExport(binding);
  if (binding?.module !== 'js-yaml' || !name || !loaders.has(name)) return;
  const version = installedMajor(context);
  if (version !== 3 && version !== 4) return;
  if (version === 4 && name.startsWith('safe')) return;
  const option = optionsArgument(call, name, context);
  // A dynamic second argument to loadAll may be an iterator or options. It cannot prove a default.
  const second = stripExpression(call.arguments[1]);
  if (!option && second && !ts.isArrowFunction(second) && !ts.isFunctionExpression(second)) return;
  if (option && ts.isIdentifier(option) && fieldWritesOf(option, context.checker).length) return;
  const options = objectLiteralOf(option, context.checker);
  if (option && !options) return;
  const schema = options && effectiveProperty(options, 'schema', { guardSpreadGetters: true });
  if (schema === 'unknown') return;
  const value =
    schema &&
    (ts.isPropertyAssignment(schema)
      ? schema.initializer
      : ts.isShorthandPropertyAssignment(schema)
        ? initializerOf(schema.name, context.checker)
        : undefined);
  const unsafe = schema
    ? value && enablesConstructors(value, version, context)
    : version === 3 && (name === 'load' || name === 'loadAll');
  if (!unsafe) return;
  context.report(
    call,
    ruleId,
    'This resolved js-yaml loader enables JavaScript-specific construction. Review the required input schema and keep data-only formats at untrusted boundaries.',
    'The source schema is visible. Whether the input is externally controlled requires review.',
  );
}

export { check };
