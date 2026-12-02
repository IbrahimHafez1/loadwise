import path from 'node:path';
import bundled from 'typescript';
import { isRecord } from '../../shared/system/is-record.js';
import { realTarget } from '../../shared/system/real-target.js';
import type { CompilerOptions, ExportDeclaration, ImportDeclaration, SourceFile } from 'typescript';
import { ts } from '../engine/compiler.js';

const defaultSubpathPackages = new Set(['lodash', 'lodash-es', '@mui/icons-material']);

function packageDirectory(filename: string, name: string): string | undefined {
  for (let directory = path.dirname(filename); ; directory = path.dirname(directory)) {
    const text = bundled.sys.readFile(path.join(directory, 'package.json'));
    if (text) {
      const manifest: unknown = JSON.parse(text);
      if (isRecord(manifest) && typeof manifest.name === 'string')
        return manifest.name === name && manifest.sideEffects === false ? directory : undefined;
    }
    if (path.dirname(directory) === directory) return;
  }
}

function inPackage(root: string, file: string): boolean {
  const relative = path.relative(realTarget(root), realTarget(file));
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function readSource(filename: string): SourceFile | undefined {
  const text = bundled.sys.readFile(filename);
  if (text === undefined) return;
  const source = bundled.createSourceFile(filename, text, bundled.ScriptTarget.Latest, true);
  if ('parseDiagnostics' in source && Array.isArray(source.parseDiagnostics) && source.parseDiagnostics.length) return;
  return source;
}

function hasExport(source: SourceFile, name: string): boolean {
  return source.statements.some((statement) => {
    if (bundled.isExportAssignment(statement)) return !statement.isExportEquals && name === 'default';
    if (bundled.isExportDeclaration(statement))
      return Boolean(
        statement.exportClause &&
        bundled.isNamedExports(statement.exportClause) &&
        statement.exportClause.elements.some((element) => element.name.text === name),
      );
    if (!bundled.canHaveModifiers(statement)) return false;
    const modifiers = bundled.getModifiers(statement);
    if (!modifiers?.some((modifier) => modifier.kind === bundled.SyntaxKind.ExportKeyword)) return false;
    if (modifiers.some((modifier) => modifier.kind === bundled.SyntaxKind.DefaultKeyword)) return name === 'default';
    if (bundled.isVariableStatement(statement))
      return statement.declarationList.declarations.some(
        (declaration) => bundled.isIdentifier(declaration.name) && declaration.name.text === name,
      );
    return (
      (bundled.isFunctionDeclaration(statement) || bundled.isClassDeclaration(statement)) &&
      statement.name?.text === name
    );
  });
}

interface BarrelSubpathContext {
  root: string;
  name: string;
  file: string;
  barrel: SourceFile;
  typeBarrel: SourceFile;
  reexports: readonly ExportDeclaration[];
  resolve: (specifier: string, containing: string, runtime: boolean) => string | undefined;
}

function verifiedSubpath(context: BarrelSubpathContext, imported: string): string | undefined {
  const { root, name, file, barrel, typeBarrel, reexports, resolve } = context;
  const expectedExport = defaultSubpathPackages.has(name) ? 'default' : imported;
  for (const candidate of [`${name}/${imported}`, `${name}/${imported}.js`]) {
    const typePath = resolve(candidate, file, false);
    const runtimePath = resolve(candidate, file, true);
    if (!typePath || !runtimePath || !inPackage(root, typePath) || !inPackage(root, runtimePath)) continue;
    const runtimeSource = readSource(runtimePath);
    const typeSource = typePath === runtimePath ? runtimeSource : readSource(typePath);
    if (
      !runtimeSource ||
      !typeSource ||
      !hasExport(runtimeSource, expectedExport) ||
      !hasExport(typeSource, expectedExport)
    )
      continue;
    const equivalent = reexports.some((entry) => {
      if (!entry.moduleSpecifier || !bundled.isStringLiteral(entry.moduleSpecifier)) return false;
      const exportClause = entry.exportClause;
      const matchesExport = exportClause
        ? bundled.isNamedExports(exportClause) &&
          exportClause.elements.some(
            (element) =>
              element.name.text === imported && (element.propertyName ?? element.name).text === expectedExport,
          )
        : expectedExport === imported;
      if (!matchesExport) return false;
      const target = resolve(entry.moduleSpecifier.text, barrel.fileName, true);
      return target !== undefined && realTarget(target) === realTarget(runtimePath);
    });
    // Only a direct named re-export proves that the public declarations share a binding.
    const sameDeclaration =
      equivalent &&
      typeBarrel.statements.some((entry) => {
        if (
          !bundled.isExportDeclaration(entry) ||
          entry.isTypeOnly ||
          entry.attributes ||
          !entry.moduleSpecifier ||
          !bundled.isStringLiteral(entry.moduleSpecifier) ||
          !entry.exportClause ||
          !bundled.isNamedExports(entry.exportClause)
        )
          return false;
        const exportsBinding = entry.exportClause.elements.some(
          (element) =>
            !element.isTypeOnly &&
            element.name.text === imported &&
            (element.propertyName ?? element.name).text === expectedExport,
        );
        return exportsBinding && resolve(entry.moduleSpecifier.text, typeBarrel.fileName, false) === typePath;
      });
    if (sameDeclaration) return candidate;
  }
}

function proveBarrelSubpaths(
  declaration: ImportDeclaration,
  options: CompilerOptions,
): Record<string, string> | undefined {
  if (!ts.isStringLiteral(declaration.moduleSpecifier) || declaration.attributes) return;
  const name = declaration.moduleSpecifier.text;
  if (!defaultSubpathPackages.has(name) && name !== 'date-fns') return;
  const clause = declaration.importClause;
  const bindings = clause?.namedBindings;
  if (!bindings || !ts.isNamedImports(bindings) || clause.name || clause.isTypeOnly) return;
  const file = declaration.getSourceFile().fileName;
  const runtimeOptions = { ...options, allowJs: true, noDtsResolution: true };
  function resolve(specifier: string, containing: string, runtime: boolean) {
    const settings = runtime ? runtimeOptions : options;
    const mode = bundled.getImpliedNodeFormatForFile(containing, undefined, bundled.sys, settings);
    return bundled.resolveModuleName(specifier, containing, settings, bundled.sys, undefined, undefined, mode)
      .resolvedModule?.resolvedFileName;
  }
  try {
    const runtime = resolve(name, file, true);
    if (!runtime) return;
    const root = packageDirectory(runtime, name);
    const barrel = root && inPackage(root, runtime) && readSource(runtime);
    if (!root || !barrel) return;
    const typeBarrelPath = resolve(name, file, false);
    const typeBarrel = typeBarrelPath && inPackage(root, typeBarrelPath) && readSource(typeBarrelPath);
    if (!typeBarrel) return;
    // An explicit package declaration of side-effect freedom is necessary. Still reject visible
    // initialization in the barrel itself and require that its re-export points at the same file.
    const reexports = barrel.statements.filter(bundled.isExportDeclaration);
    if (reexports.length !== barrel.statements.length) return;
    const context = { root, name, file, barrel, typeBarrel, reexports, resolve };
    const destinations: [string, string][] = [];
    for (const binding of bindings.elements) {
      if (binding.isTypeOnly) continue;
      const imported = binding.propertyName ?? binding.name;
      if (!ts.isIdentifier(imported)) return;
      const subpath = verifiedSubpath(context, imported.text);
      if (!subpath) return;
      destinations.push([imported.text, subpath]);
    }
    if (destinations.length) return Object.fromEntries(destinations);
  } catch {
    // Missing manifests, paths or source leave the finding as a manual edit.
  }
}

export { defaultSubpathPackages, proveBarrelSubpaths };
