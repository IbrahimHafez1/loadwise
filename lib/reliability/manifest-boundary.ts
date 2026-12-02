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
import type { CallExpression, Expression, Node, SourceFile } from 'typescript';
import type { CheckerAdapter } from '../shared/types.js';
import type { AccessExpression } from './source-helpers.js';

const maxExpressionDepth = 12;
const maxManifestBytes = 1 << 20;
const gitTimeout = 1000;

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

function sourceRelativePath(expression: Expression, checker: CheckerAdapter, depth = 0): string | undefined {
  const value = unwrapExpression(expression);
  if (depth >= maxExpressionDepth) return;
  const fromSource = (argument: Expression) => sourceRelativePath(argument, checker, depth + 1);
  const filename = value.getSourceFile().fileName;
  if (ts.isIdentifier(value)) {
    const initializer = constInitializer(value, checker);
    return initializer && fromSource(initializer);
  }
  if (
    ts.isNewExpression(value) &&
    (isUnshadowedGlobal(value.expression, 'URL', checker) || nodeExport(value.expression, 'url', checker) === 'URL') &&
    value.arguments?.length === 2
  ) {
    const [relative, base] = value.arguments.map((argument) => unwrapExpression(argument));
    if (!ts.isStringLiteralLike(relative) || !importMetaUrl(base)) return;
    if (/^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(relative.text)) return;
    try {
      return fileURLToPath(new URL(relative.text, pathToFileURL(filename)));
    } catch {
      return;
    }
  }
  if (!ts.isCallExpression(value) || !value.arguments.length) return;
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

function repositoryRoot(filename: string): string | undefined {
  for (let directory = path.dirname(filename); ; directory = path.dirname(directory)) {
    if (fs.existsSync(path.join(directory, '.git'))) return directory;
    if (directory === path.dirname(directory)) return;
  }
}

function readTrackedManifest(filename: string, sourceFile: SourceFile): unknown {
  const root = repositoryRoot(sourceFile.fileName);
  if (!root || path.basename(filename) !== 'package.json') return;
  const relative = path.relative(root, filename);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return;
  try {
    const actualRoot = fs.realpathSync(root);
    const actualFile = fs.realpathSync(filename);
    if (path.relative(path.join(actualRoot, relative), actualFile)) return;
    const metadata = fs.lstatSync(actualFile);
    if (!metadata.isFile() || metadata.size > maxManifestBytes) return;
    const tracked = spawnSync(
      'git',
      ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', relative.split(path.sep).join('/')],
      { cwd: root, stdio: 'ignore', timeout: gitTimeout, windowsHide: true },
    );
    if (tracked.status === 0) {
      const manifest: unknown = JSON.parse(fs.readFileSync(actualFile, 'utf8'));
      return manifest;
    }
  } catch {
    // An unreadable or invalid manifest provides no evidence about the runtime shape.
  }
}

function parsedOrigin(expression: Expression, checker: CheckerAdapter, keys?: string[]): CallExpression | undefined {
  let value = expression;
  for (let depth = 0; depth < maxExpressionDepth; depth++) {
    value = unwrapExpression(value);
    if (ts.isIdentifier(value)) {
      const initializer = constInitializer(value, checker);
      if (!initializer) return;
      value = initializer;
    } else if (isAccess(value) && (!keys || !value.questionDotToken)) {
      if (keys) {
        const key = staticMemberName(value);
        if (key === undefined) return;
        keys.unshift(key);
      }
      value = value.expression;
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

function possibleMutations(sourceFile: SourceFile, checker: CheckerAdapter): Map<number, Node[]> {
  const mutations = new Map<number, Node[]>();
  walkNodes(sourceFile, (node) => {
    const record = (expression: Expression) => {
      const origin = parsedOrigin(expression, checker);
      if (!origin) return;
      const change = mutations.get(origin.pos);
      if (change) change.push(node);
      else mutations.set(origin.pos, [node]);
    };
    if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
      if (isAccess(unwrapExpression(node.left))) record(node.left);
      record(node.right);
    } else if (ts.isDeleteExpression(node)) {
      record(node.expression);
    } else if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
      if (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
        record(node.operand);
    } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const callee = unwrapExpression(node.expression);
      if (isAccess(callee)) record(callee.expression);
      for (const argument of node.arguments ?? [])
        record(ts.isSpreadElement(argument) ? argument.expression : argument);
    } else if (ts.isVariableDeclaration(node) && node.initializer) {
      if (!ts.isIdentifier(node.name) || !(node.parent.flags & ts.NodeFlags.Const)) record(node.initializer);
    } else if (ts.isReturnStatement(node) && node.expression) {
      record(node.expression);
    }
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

function createVerifiedManifestAccess(sourceFile: SourceFile, checker: CheckerAdapter) {
  const manifests = new Map<string, unknown>();
  let mutations: Map<number, Node[]> | undefined;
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
    const value = parsedOrigin(writesLeaf ? finalAccess.expression : finalAccess, checker, keys);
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
    mutations ??= possibleMutations(sourceFile, checker);
    if (mutations.get(value.pos)?.some((mutation) => couldPrecede(mutation, finalAccess))) return false;
    if (!manifests.has(filename)) manifests.set(filename, readTrackedManifest(filename, sourceFile));
    let field = manifests.get(filename);
    for (const key of keys) {
      if (!field || typeof field !== 'object' || !Object.hasOwn(field, key)) return false;
      field = Reflect.get(field, key);
    }
    return writesLeaf ? !!field && typeof field === 'object' : field !== undefined;
  };
}

export { createVerifiedManifestAccess };
