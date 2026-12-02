import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ts } from '../performance/engine/compiler.js';
import {
  constInitializer,
  isUnshadowedGlobal,
  resolveImportedBinding,
  staticMemberName,
  unwrapExpression,
} from '../shared/analysis/ast-semantics.js';
import { isAccess, isAssignmentOperator } from './source-helpers.js';
import { walkNodes } from './walk.js';
import type { CallExpression, Expression, NewExpression, Node, SourceFile } from 'typescript';
import type { CheckerAdapter } from '../shared/types.js';
import type { AccessExpression } from './source-helpers.js';

const maxExpressionDepth = 12;
const maxManifestBytes = 1 << 20;
const gitTimeout = 1000;
const manifestsByChecker = new WeakMap<CheckerAdapter, Map<string, unknown>>();

function nodeExport(expression: Expression, module: string, checker: CheckerAdapter): string | undefined {
  const member = unwrapExpression(expression);
  const owner = ts.isPropertyAccessExpression(member) ? unwrapExpression(member.expression) : member;
  const binding = resolveImportedBinding(owner, checker, { includeNamespaceImports: true, allowRequire: true });
  if (!binding || binding.module.replace(/^node:/, '') !== module) return;
  if (!ts.isPropertyAccessExpression(member)) return binding.exported;
  if (binding.exported === '*' || binding.exported === 'default') return member.name.text;
}

function importMetaUrl(expression: Expression): boolean {
  const value = unwrapExpression(expression);
  return (
    ts.isPropertyAccessExpression(value) &&
    value.name.text === 'url' &&
    ts.isMetaProperty(value.expression) &&
    value.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    value.expression.name.text === 'meta'
  );
}

function relativeUrlPath(value: NewExpression, checker: CheckerAdapter): string | undefined {
  if (
    value.arguments?.length !== 2 ||
    (!isUnshadowedGlobal(value.expression, 'URL', checker) && nodeExport(value.expression, 'url', checker) !== 'URL')
  )
    return;
  const [relative, base] = value.arguments.map((argument) => unwrapExpression(argument));
  if (!ts.isStringLiteralLike(relative) || !importMetaUrl(base)) return;
  if (/^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(relative.text)) return;
  try {
    return fileURLToPath(new URL(relative.text, pathToFileURL(value.getSourceFile().fileName)));
  } catch {
    return;
  }
}

function sourcePathCall(value: CallExpression, checker: CheckerAdapter, depth: number): string | undefined {
  const filename = value.getSourceFile().fileName;
  if (!value.arguments.length) return;
  const fromSource = (argument: Expression) => sourceRelativePath(argument, checker, depth + 1);
  const [first, ...remaining] = value.arguments;
  if (nodeExport(value.expression, 'url', checker) === 'fileURLToPath' && !remaining.length)
    return importMetaUrl(first) ? filename : fromSource(first);
  const operation = nodeExport(value.expression, 'path', checker);
  if (operation !== 'dirname' && operation !== 'join' && operation !== 'resolve') return;
  const base = fromSource(first);
  if (!base) return;
  if (operation === 'dirname') return remaining.length === 0 ? path.dirname(base) : undefined;
  const segments: string[] = [];
  for (const argument of remaining) {
    const value = unwrapExpression(argument);
    if (!ts.isStringLiteralLike(value) || path.isAbsolute(value.text) || /^[A-Za-z]:/.test(value.text)) return;
    segments.push(value.text);
  }
  return operation === 'join' ? path.join(base, ...segments) : path.resolve(base, ...segments);
}

function sourceRelativePath(expression: Expression, checker: CheckerAdapter, depth = 0): string | undefined {
  const value = unwrapExpression(expression);
  if (depth >= maxExpressionDepth) return;
  if (ts.isIdentifier(value)) {
    const initializer = constInitializer(value, checker);
    return initializer && sourceRelativePath(initializer, checker, depth + 1);
  }
  if (ts.isNewExpression(value)) return relativeUrlPath(value, checker);
  if (ts.isCallExpression(value)) return sourcePathCall(value, checker, depth);
}

function repositoryRoot(filename: string): string | undefined {
  for (let directory = path.dirname(filename); ; directory = path.dirname(directory)) {
    if (fs.existsSync(path.join(directory, '.git'))) return directory;
    if (directory === path.dirname(directory)) return;
  }
}

function readCommittedManifest(filename: string, root: string): unknown {
  if (path.basename(filename) !== 'package.json') return;
  const relative = path.relative(root, filename);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return;
  try {
    const actualRoot = fs.realpathSync(root);
    const actualFile = fs.realpathSync(filename);
    if (path.relative(path.join(actualRoot, relative), actualFile)) return;
    const metadata = fs.lstatSync(actualFile);
    if (!metadata.isFile() || metadata.size > maxManifestBytes) return;
    const committed = spawnSync('git', ['cat-file', 'blob', `HEAD:${relative.split(path.sep).join('/')}`], {
      cwd: root,
      timeout: gitTimeout,
      maxBuffer: maxManifestBytes,
      windowsHide: true,
    });
    if (committed.status === 0 && committed.stdout.equals(fs.readFileSync(actualFile))) {
      const manifest: unknown = JSON.parse(committed.stdout.toString('utf8'));
      return manifest;
    }
  } catch {
    // An unreadable or invalid manifest provides no evidence about the runtime shape.
  }
}

function recordedReceiver(access: AccessExpression, keys?: string[]): Expression | undefined {
  if (!keys) return access.expression;
  if (access.questionDotToken) return;
  const key = staticMemberName(access);
  if (key === undefined) return;
  keys.unshift(key);
  return access.expression;
}

function parsedOrigin(expression: Expression, checker: CheckerAdapter, keys?: string[]): CallExpression | undefined {
  let value = expression;
  for (let depth = 0; depth < maxExpressionDepth; depth++) {
    value = unwrapExpression(value);
    if (ts.isIdentifier(value)) {
      const initializer = constInitializer(value, checker);
      if (!initializer) return;
      value = initializer;
    } else if (isAccess(value)) {
      const receiver = recordedReceiver(value, keys);
      if (!receiver) return;
      value = receiver;
    } else break;
  }
  if (!ts.isCallExpression(value) || value.arguments.length !== 1) return;
  const parse = unwrapExpression(value.expression);
  if (
    ts.isPropertyAccessExpression(parse) &&
    parse.name.text === 'parse' &&
    isUnshadowedGlobal(parse.expression, 'JSON', checker)
  )
    return value;
}

function writtenExpression(node: Node): Expression | undefined {
  if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
    if (isAccess(unwrapExpression(node.left))) return node.left;
  }
  if (ts.isDeleteExpression(node)) return node.expression;
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
    if (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
      return node.operand;
  }
}

function storedExpressions(node: Node): readonly Expression[] {
  if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) return [node.right];
  if (ts.isPropertyAssignment(node)) return [node.initializer];
  if (ts.isShorthandPropertyAssignment(node)) return [node.name];
  if (ts.isArrayLiteralExpression(node)) return node.elements;
  if (ts.isSpreadAssignment(node) || ts.isExportAssignment(node)) return [node.expression];
  if (ts.isReturnStatement(node) || ts.isYieldExpression(node)) return node.expression ? [node.expression] : [];
  if (!ts.isVariableDeclaration(node) || !node.initializer) return [];
  const parent = node.parent.parent;
  const exported =
    ts.isVariableStatement(parent) &&
    parent.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
  return exported || !ts.isIdentifier(node.name) || !(node.parent.flags & ts.NodeFlags.Const) ? [node.initializer] : [];
}

function escapingExpressions(node: Node): readonly Expression[] {
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return storedExpressions(node);
  const callee = unwrapExpression(node.expression);
  const argumentsList = node.arguments ?? [];
  return isAccess(callee) ? [callee.expression, ...argumentsList] : argumentsList;
}

function namedExportValue(node: Node, checker: CheckerAdapter): Expression | undefined {
  if (!ts.isExportSpecifier(node) || node.isTypeOnly) return;
  const statement = node.parent.parent;
  if (statement.isTypeOnly || statement.moduleSpecifier) return;
  const name = node.propertyName ?? node.name;
  const symbol = checker.resolveName(name.text, node, ts.SymbolFlags.Value, true);
  const declaration = symbol?.valueDeclaration;
  if (declaration && ts.isVariableDeclaration(declaration)) return declaration.initializer;
}

interface ManifestUse {
  node: Node;
  escapedField?: string[];
}

function possibleMutations(sourceFile: SourceFile, checker: CheckerAdapter): Map<number, ManifestUse[]> {
  const mutations = new Map<number, ManifestUse[]>();
  walkNodes(sourceFile, (node) => {
    const record = (expression: Expression, escape = false) => {
      const value = ts.isSpreadElement(expression) ? expression.expression : expression;
      const origin = parsedOrigin(value, checker);
      if (!origin) return;
      const field: string[] = [];
      const escapedField = escape && parsedOrigin(value, checker, field) ? field : undefined;
      const use = { node, escapedField };
      const change = mutations.get(origin.pos);
      if (change) change.push(use);
      else mutations.set(origin.pos, [use]);
    };
    const written = writtenExpression(node);
    if (written) record(written);
    const exported = namedExportValue(node, checker);
    if (exported) record(exported, true);
    for (const escaped of escapingExpressions(node)) record(escaped, true);
  });
  return mutations;
}

function couldPrecede(mutation: Node, access: Expression): boolean {
  if (mutation.end <= access.pos) return true;
  return Boolean(
    ts.findAncestor(mutation, ts.isFunctionLike) !== ts.findAncestor(access, ts.isFunctionLike) ||
    ts.findAncestor(
      access,
      (ancestor) =>
        ts.isIterationStatement(ancestor, false) && ancestor.pos <= mutation.pos && mutation.end <= ancestor.end,
    ),
  );
}

function verifiedField(field: unknown, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (!field || typeof field !== 'object' || !Object.hasOwn(field, key)) return;
    field = Reflect.get(field, key);
  }
  return field;
}

function mutableEscape(manifest: unknown, escape: ManifestUse): boolean {
  if (!escape.escapedField) return true;
  const field = verifiedField(manifest, escape.escapedField);
  return field === undefined || (field !== null && typeof field === 'object');
}

function createManifestReader(sourceFile: SourceFile, checker: CheckerAdapter) {
  let root: string | undefined;
  let resolvedRoot = false;
  let manifests = manifestsByChecker.get(checker);
  if (!manifests) manifestsByChecker.set(checker, (manifests = new Map()));
  return (filename: string): unknown => {
    if (!resolvedRoot) {
      root = repositoryRoot(sourceFile.fileName);
      resolvedRoot = true;
    }
    if (!root) return;
    const key = root + '\0' + filename;
    if (!manifests.has(key)) manifests.set(key, readCommittedManifest(filename, root));
    return manifests.get(key);
  };
}

function createVerifiedManifestAccess(sourceFile: SourceFile, checker: CheckerAdapter) {
  const readManifest = createManifestReader(sourceFile, checker);
  let mutations: Map<number, ManifestUse[]> | undefined;
  return (access: AccessExpression): boolean => {
    let finalAccess = access;
    while (isAccess(finalAccess.parent) && finalAccess.parent.expression === finalAccess)
      finalAccess = finalAccess.parent;
    const parent = finalAccess.parent;
    const writesLeaf =
      ts.isBinaryExpression(parent) &&
      parent.left === finalAccess &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    const keys: string[] = [];
    const value = parsedOrigin(writesLeaf ? finalAccess.expression : access, checker, keys);
    if (!value) return false;
    const read = unwrapExpression(value.arguments[0]);
    if (
      !ts.isCallExpression(read) ||
      !read.arguments[0] ||
      nodeExport(read.expression, 'fs', checker) !== 'readFileSync'
    )
      return false;
    const filename = sourceRelativePath(read.arguments[0], checker);
    if (!filename) return false;
    const manifest = readManifest(filename);
    if (manifest === undefined) return false;
    mutations ??= possibleMutations(sourceFile, checker);
    if (mutations.get(value.pos)?.some((use) => couldPrecede(use.node, finalAccess) && mutableEscape(manifest, use)))
      return false;
    const field = verifiedField(manifest, keys);
    if (writesLeaf) return !!field && typeof field === 'object';
    return field !== undefined && (field !== null || finalAccess === access);
  };
}

export { createVerifiedManifestAccess };
