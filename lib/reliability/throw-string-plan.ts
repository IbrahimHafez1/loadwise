import { isDefaultLibrary, ts } from '../performance/engine/compiler.js';
import { isUnshadowedGlobal, staticMemberName, symbolOf } from '../shared/analysis/ast-semantics.js';
import { outermostWrapper } from './resource-leaks.js';
import { walkNodes } from './walk.js';
import fs from 'node:fs';
import path from 'node:path';
import { sourceHash } from '../shared/fix/fix-source-snapshot.js';
import { projectMembership } from '../shared/fix/fix-project-membership.js';
import { readBoundedFixText } from '../shared/fix/read-fix-text.js';
import type {
  CheckerAdapter,
  Finding,
  FixSourceSnapshot,
  ProgramAdapter,
  SymbolAdapter,
  TextEdit,
} from '../shared/types.js';
import type { Node, SourceFile, StringLiteralLike } from 'typescript';

const throwStringPlan = Symbol('throwStringPlan');

interface ThrowStringFinding extends Finding {
  [throwStringPlan]?: { source: SourceFile; snapshot: FixSourceSnapshot; edit: TextEdit };
}

const errorName = 'Error';
const globalNames = new Set(['globalThis', 'global', 'window', 'self']);
const projectErrorSources = new WeakMap<ProgramAdapter, FixSourceSnapshot | undefined>();
const compilerConfigByteLimit = 1024 * 1024;

function changesGlobalErrorBinding(root: Node): boolean {
  let current = outermostWrapper(root);
  while (true) {
    const access = current.parent;
    if (
      !(ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access)) ||
      access.expression !== current
    )
      return true;
    const member = staticMemberName(access);
    if (member === undefined) return true;
    current = outermostWrapper(access);
    const writes = ts.isAssignmentTarget(current) || ts.isDeleteExpression(current.parent);
    if (member === errorName || !globalNames.has(member)) return member === errorName && writes;
    if (writes) return true;
  }
}

function hasGlobalErrorWrite(sourceFile: SourceFile, checker: CheckerAdapter, expected: SymbolAdapter): boolean {
  let changed = false;
  walkNodes(sourceFile, (node) => {
    if (!ts.isIdentifier(node)) return;
    if (
      node.text === errorName &&
      ts.isAssignmentTarget(outermostWrapper(node)) &&
      symbolOf(node, checker) === expected
    ) {
      changed = true;
      return true;
    }
    if (!globalNames.has(node.text) || !isUnshadowedGlobal(node, node.text, checker)) return;
    changed = changesGlobalErrorBinding(node);
    return changed;
  });
  return changed;
}

function isUnderProject(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function safeProjectSources(program: ProgramAdapter, checker: CheckerAdapter, constructor: SymbolAdapter) {
  if (projectErrorSources.has(program)) return projectErrorSources.get(program);
  const sources = (program.getToolingSourceFiles?.() ?? program.getSourceFiles?.())?.filter(
    (source) => !source.isDeclarationFile && !/[\\/]node_modules[\\/]/i.test(source.fileName),
  );
  let snapshot: FixSourceSnapshot | undefined;
  if (sources?.length && !sources.some((source) => hasGlobalErrorWrite(source, checker, constructor))) {
    const configPath = program.getCompilerOptions().configFilePath;
    const compilerConfig = typeof configPath === 'string' ? configPath : undefined;
    const texts: (string | undefined)[] = sources.map(({ text }) => text);
    const files = sources.map(({ fileName }) => fileName);
    if (compilerConfig) {
      files.push(compilerConfig);
      try {
        texts.push(readBoundedFixText(compilerConfig, compilerConfigByteLimit));
      } catch {
        texts.push(undefined);
      }
    }
    const hash = sourceHash(texts);
    const root = path.dirname(compilerConfig ?? files[0]);
    const membership = projectMembership(root);
    if (hash && membership && files.every((file) => isUnderProject(root, file))) {
      snapshot = { files, hash, membership: { root, hash: membership } };
    } else if (hash && files.every((file) => !fs.existsSync(file))) {
      // An in-memory compiler host has no on-disk inventory.
      snapshot = { files, hash };
    }
  }
  projectErrorSources.set(program, snapshot);
  return snapshot;
}

function planThrownString(
  literal: StringLiteralLike,
  checker: CheckerAdapter,
  program: ProgramAdapter,
): ThrowStringFinding[typeof throwStringPlan] {
  // Replacing a literal inside a type assertion or satisfies expression can make it invalid.
  let operand: Node = literal;
  while (ts.isParenthesizedExpression(operand.parent)) operand = operand.parent;
  if (!ts.isThrowStatement(operand.parent) || ts.findAncestor(literal, ts.isWithStatement)) return;
  const constructor = checker.resolveName(errorName, literal, ts.SymbolFlags.Value, false);
  const declarations = constructor?.declarations;
  if (
    !constructor ||
    !declarations?.some((declaration) => isDefaultLibrary(checker, declaration.getSourceFile())) ||
    declarations.some(
      (declaration) =>
        !ts.isInterfaceDeclaration(declaration) && !isDefaultLibrary(checker, declaration.getSourceFile()),
    )
  )
    return;
  const source = literal.getSourceFile();
  const snapshot = safeProjectSources(program, checker, constructor);
  if (!snapshot?.files.includes(source.fileName)) return;
  return {
    source,
    snapshot,
    edit: { start: literal.getStart(source), end: literal.end, text: `new Error(${literal.getText(source)})` },
  };
}

export { planThrownString, throwStringPlan };
export type { ThrowStringFinding };
