import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { readBoundedFixText } from '../../shared/fix/read-fix-text.js';
import { isRecord } from '../../shared/system/is-record.js';
import { isPathInside } from '../../shared/system/path-inside.js';
import { packageNameOf } from '../../shared/system/text-helpers.js';
import { maxConsumerBytes } from '../analysis/source-facts.js';
import type { Finding } from '../../shared/types.js';
import type { DeclarationUsage, ModuleUsage } from '../types/module-usage.js';

const manifestFile = 'package.json';
const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const explicitDependencies = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const dependencyDeclarations = new Set<string>([...explicitDependencies, 'overrides', 'resolutions']);
const packageToken = /[@a-zA-Z0-9._-]+(?:\/[@a-zA-Z0-9._-]+)*/g;
const lockfiles = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.ya?ml|yarn\.lock|bun\.lockb?)$/i;
const binaryAssets = /\.(?:png|jpe?g|gif|ico|webp|avif|woff2?|ttf|otf)$/i;
// These packages can be injected into emitted output without a source-level import.
const compilerRuntimes = new Set([
  'tslib',
  '@babel/runtime',
  '@babel/runtime-corejs2',
  '@babel/runtime-corejs3',
  'core-js',
  'core-js-pure',
  'regenerator-runtime',
  '@swc/helpers',
]);
const untrackedLoader =
  /\bcreateRequire\b|\b(?:import|require(?:\s*\.\s*resolve)?)\s*\(\s*(?:`(?!\.)[^`\\\r\n]*\$\{|(['"])(?!\.)[^'"\r\n]*\1\s*\+)/u;
const manualReview = 'Check deployment, plug-in and integration usage before removing the dependency.';

interface PackageInventory {
  inventory: readonly string[];
  usages: readonly ModuleUsage[];
  declarations: readonly DeclarationUsage[];
}

function readEvidence(filename: string): string | undefined {
  try {
    return readBoundedFixText(filename, maxConsumerBytes);
  } catch {
    return;
  }
}

function manifestObject(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return;
  try {
    const value: unknown = JSON.parse(text.replace(/^\uFEFF/u, ''));
    if (isRecord(value)) return value;
  } catch {
    return;
  }
}

function declaredNames(manifest: Record<string, unknown>, section: string): string[] {
  const names = manifest[section];
  return isRecord(names) ? Object.keys(names).filter((name) => packageName.test(name)) : [];
}

function installedManifest(root: string, name: string): Record<string, unknown> | undefined {
  try {
    const filename = fs.realpathSync(path.join(root, 'node_modules', name, manifestFile));
    if (isPathInside(root, filename)) return manifestObject(readEvidence(filename));
  } catch {
    return;
  }
}

function candidatesFor(root: string, manifest: Record<string, unknown>): Set<string> {
  const dependencies = new Set(explicitDependencies.flatMap((section) => declaredNames(manifest, section)));
  const installed = new Map([...dependencies].map((name) => [name, installedManifest(root, name)]));
  const implied = new Set([
    ...declaredNames(manifest, 'optionalDependencies'),
    ...declaredNames(manifest, 'peerDependencies'),
  ]);
  for (const metadata of installed.values()) {
    if (!metadata) continue;
    for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies', 'peerDependenciesMeta'])
      for (const name of declaredNames(metadata, section)) implied.add(name);
  }
  return new Set(
    declaredNames(manifest, 'dependencies').filter((name) => {
      const metadata = installed.get(name);
      // A package providing a CLI can be invoked under a separate executable name or by a deployment script.
      return (
        metadata?.name === name &&
        !metadata.bin &&
        !compilerRuntimes.has(name) &&
        !implied.has(name) &&
        !name.startsWith('@types/')
      );
    }),
  );
}

function omitTextReferences(candidates: Set<string>, text: string): void {
  for (const [token] of text.matchAll(packageToken)) {
    candidates.delete(packageNameOf(token));
    if (token.includes('node_modules/')) {
      for (const installed of token.split(/(?:^|\/)node_modules\//).slice(1))
        candidates.delete(packageNameOf(installed));
    }
  }
}

function hasCompleteEvidence(
  root: string,
  candidates: Set<string>,
  { inventory, usages, declarations }: PackageInventory,
): boolean {
  if (usages.some(({ dynamicUnresolved }) => dynamicUnresolved.some(({ directory }) => directory === undefined)))
    return false;
  // Type-only, static, and literal runtime imports count, including escaped string literals the text
  // pass would otherwise miss.
  for (const source of [...usages, ...declarations]) {
    for (const { specifier } of [...source.unresolved, ...(source.uncertainTypeImports ?? [])])
      candidates.delete(packageNameOf(specifier));
  }
  for (const file of inventory) {
    if (!candidates.size) return false;
    if (file === manifestFile || lockfiles.test(file) || binaryAssets.test(file)) continue;
    const text = readEvidence(path.join(root, file));
    if (text === undefined || untrackedLoader.test(text)) return false;
    if (file.endsWith('/package.json')) {
      const nested = manifestObject(text);
      if (!nested || nested.workspaces !== undefined) return false;
    }
    omitTextReferences(candidates, text);
  }
  return true;
}

function manifestFindings(text: string, names: ReadonlySet<string>): Finding[] {
  const source = ts.parseJsonText(manifestFile, text);
  const statement = source.statements[0];
  if (!statement || !ts.isExpressionStatement(statement) || !ts.isObjectLiteralExpression(statement.expression))
    return [];
  const dependencies = statement.expression.properties.find(
    (property) =>
      ts.isPropertyAssignment(property) && ts.isStringLiteral(property.name) && property.name.text === 'dependencies',
  );
  if (
    !dependencies ||
    !ts.isPropertyAssignment(dependencies) ||
    !ts.isObjectLiteralExpression(dependencies.initializer)
  )
    return [];
  return dependencies.initializer.properties.flatMap((property) => {
    if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.name) || !names.has(property.name.text))
      return [];
    const { line, character } = source.getLineAndCharacterOfPosition(property.name.getStart(source));
    return [
      {
        ruleId: 'unused-dependency',
        file: manifestFile,
        line: line + 1,
        column: character + 1,
        message:
          'No references to the installed runtime dependency "' + property.name.text + '" were found in this project.',
        suggestion: manualReview,
      },
    ];
  });
}

function checkUnusedDependencies(root: string, inputs: PackageInventory): Finding[] {
  const { inventory } = inputs;
  if (!inventory.includes(manifestFile)) return [];
  if (inventory.some((file) => /(?:^|\/)(?:pnpm-workspace\.yaml|lerna\.json)$/iu.test(file))) return [];
  const manifestText = readEvidence(path.join(root, manifestFile));
  const manifest = manifestObject(manifestText);
  if (manifestText === undefined || manifest?.private !== true || manifest.workspaces !== undefined) return [];

  const candidates = candidatesFor(fs.realpathSync(root), manifest);
  if (inventory.some((file) => /\.[jt]sx$/i.test(file))) {
    // JSX can load the configured JSX runtime even without a literal React or Preact import.
    for (const name of ['react', 'react-dom', 'preact']) candidates.delete(name);
  }
  const usage = Object.entries(manifest).filter(([name]) => !dependencyDeclarations.has(name));
  omitTextReferences(candidates, JSON.stringify(usage));
  if (!candidates.size || !hasCompleteEvidence(root, candidates, inputs)) return [];
  return manifestFindings(manifestText, candidates);
}

export { checkUnusedDependencies };
