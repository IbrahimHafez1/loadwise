// File reads, parses and writes, and the functions and exports a path flows through, for the
// parse-failure-resets-file rule.
import { constants } from 'node:fs';
import { ts } from '../performance/engine/compiler.js';
import { walkNodes } from './walk.js';
import { isAccess } from './source-helpers.js';
import {
  effectiveProperty,
  forEachExecutedNode,
  isUnshadowedGlobal,
  resolveImportedBinding,
  staticMemberName,
  staticPropertyName,
  unwrapExpression,
} from '../shared/analysis/ast-semantics.js';
import { moduleName } from '../security/bindings.js';
import type { CheckerAdapter } from '../shared/types.js';
import type {
  CallExpression,
  ClassLikeDeclaration,
  Expression,
  FunctionLikeDeclaration,
  Identifier,
  Node,
  ParameterDeclaration,
  VariableDeclaration,
} from 'typescript';
import type { Scan, Write } from './types/parse-failure.js';

interface ModuleExport {
  readonly module: string;
  readonly name: string;
}

interface NamedFunction {
  readonly name: Identifier;
  readonly declaration: Node;
}

const maxDepth = 4;
const maxCallerDepth = 2;

const fsModules = new Set(['fs', 'fs-extra', 'graceful-fs']);
const parsers = new Map<string, readonly string[]>([
  ['yaml', ['parse']],
  ['js-yaml', ['load', 'safeLoad']],
  ['json5', ['parse']],
  ['toml', ['parse']],
  ['@iarna/toml', ['parse']],
  ['smol-toml', ['parse']],
]);
const copyMethods = new Set([
  'copy',
  'copyFile',
  'copyFileSync',
  'copySync',
  'cp',
  'cpSync',
  'move',
  'moveSync',
  'rename',
  'renameSync',
]);
const fsExtraWrite = /^(?:write|output)(?:Json|JSON|File)(?:Sync)?$/;
const fsExtraRead = /^read(?:Json|JSON)(?:Sync)?$/;
const validCopyModeBits = constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE | constants.COPYFILE_FICLONE_FORCE;

function outermost(node: Node): Node {
  const inner = unwrapExpression(node);
  let current = node;
  while (current.parent && unwrapExpression(current.parent) === inner) current = current.parent;
  return current;
}

function idOf(node: Node, scan: Scan): number {
  let id = scan.ids.get(node);
  if (id === undefined) {
    id = scan.ids.size;
    scan.ids.set(node, id);
  }
  return id;
}

function within(node: Node, container: Node): boolean {
  return node.pos >= container.pos && node.end <= container.end;
}

// `await using` carries the const flag too.
function isConstDeclaration(declaration: VariableDeclaration): boolean {
  return (
    ts.isVariableDeclarationList(declaration.parent) &&
    (declaration.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const
  );
}

function isFunctionNode(node: Node): node is FunctionLikeDeclaration {
  return (
    (ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node) ||
      ts.isConstructorDeclaration(node)) &&
    node.body !== undefined
  );
}

function isImmediatelyInvoked(fn: Node): boolean {
  if (!ts.isFunctionExpression(fn) && !ts.isArrowFunction(fn)) return false;
  const outer = outermost(fn);
  return ts.isCallExpression(outer.parent) && outer.parent.expression === outer;
}

// The function whose body runs `node` when it runs; undefined at module level.
function executedOwner(node: Node): FunctionLikeDeclaration | undefined {
  for (let current = node.parent; current; current = current.parent)
    if (isFunctionNode(current) && !isImmediatelyInvoked(current)) return current;
}

function enclosingFunctions(node: Node): FunctionLikeDeclaration[] {
  const found: FunctionLikeDeclaration[] = [];
  for (let current = node.parent; current; current = current.parent) if (isFunctionNode(current)) found.push(current);
  return found;
}

function aliasesDefaultFsPromises(identifier: Identifier, checker: CheckerAdapter): boolean {
  const alias = checker.getSymbolAtLocation(identifier)?.declarations?.[0];
  if (!alias || !ts.isVariableDeclaration(alias) || !isConstDeclaration(alias) || !alias.initializer) return false;
  const initializer = unwrapExpression(alias.initializer);
  if (!isAccess(initializer) || staticMemberName(initializer) !== 'promises') return false;
  const receiver = unwrapExpression(initializer.expression);
  if (!ts.isIdentifier(receiver)) return false;
  const declaration = checker.getSymbolAtLocation(receiver)?.declarations?.[0];
  if (
    !declaration ||
    !ts.isImportClause(declaration) ||
    declaration.isTypeOnly ||
    !ts.isImportDeclaration(declaration.parent)
  )
    return false;
  const specifier = declaration.parent.moduleSpecifier;
  return ts.isStringLiteralLike(specifier) && (specifier.text === 'node:fs' || specifier.text === 'fs');
}

// `fs`, `fs/promises`, `fs.promises` and other whole modules, as an import, a require or a `const` alias of one.
function moduleOf(expression: Expression, checker: CheckerAdapter): string | undefined {
  const value = unwrapExpression(expression);
  if (ts.isIdentifier(value)) {
    const binding = resolveImportedBinding(value, checker);
    if (!binding) return aliasesDefaultFsPromises(value, checker) ? 'fs/promises' : undefined;
    if (binding.exported === 'promises' && fsModules.has(binding.module)) return 'fs/promises';
    return binding.exported === '*' || binding.exported === 'default' ? binding.module : undefined;
  }
  if (ts.isCallExpression(value)) {
    const [specifier] = value.arguments;
    if (value.arguments.length !== 1 || !ts.isStringLiteralLike(specifier)) return;
    return isUnshadowedGlobal(value.expression, 'require', checker) ? moduleName(specifier.text) : undefined;
  }
  if (
    isAccess(value) &&
    staticMemberName(value) === 'promises' &&
    fsModules.has(moduleOf(value.expression, checker) ?? '')
  )
    return 'fs/promises';
}

// The module export an expression names: `readFileSync` imported from fs, `fs.writeFile`, `yaml.load`.
function exportOf(expression: Expression, checker: CheckerAdapter): ModuleExport | undefined {
  const value = unwrapExpression(expression);
  if (ts.isIdentifier(value)) {
    const binding = resolveImportedBinding(value, checker);
    return binding?.exported === undefined ? undefined : { module: binding.module, name: binding.exported };
  }
  if (!isAccess(value)) return;
  const module = moduleOf(value.expression, checker);
  const name = staticMemberName(value);
  return module === undefined || name === undefined ? undefined : { module, name };
}

function isFsModule(module: string): boolean {
  return module === 'fs/promises' || fsModules.has(module);
}

function readKind(call: CallExpression, checker: CheckerAdapter): 'text' | 'json' | undefined {
  const target = exportOf(call.expression, checker);
  if (!target || !isFsModule(target.module)) return;
  if (target.module === 'fs/promises') return target.name === 'readFile' ? 'text' : undefined;
  if (target.name === 'readFileSync') return 'text';
  if (target.module !== 'fs-extra') return;
  if (target.name === 'readFile') return 'text';
  return fsExtraRead.test(target.name) ? 'json' : undefined;
}

function isParser(expression: Expression, checker: CheckerAdapter): boolean {
  const value = unwrapExpression(expression);
  if (
    isAccess(value) &&
    staticMemberName(value) === 'parse' &&
    isUnshadowedGlobal(unwrapExpression(value.expression), 'JSON', checker)
  )
    return true;
  const target = exportOf(value, checker);
  return target !== undefined && parsers.get(target.module)?.includes(target.name) === true;
}

function resolveOptions(options: Expression, scan: Scan): Expression | undefined {
  let value = unwrapExpression(options);
  if (ts.isIdentifier(value)) {
    const declaration = scan.checker.getSymbolAtLocation(value)?.declarations?.[0];
    if (
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !ts.isIdentifier(declaration.name) ||
      !isConstDeclaration(declaration) ||
      !declaration.initializer ||
      declaration.end > value.getStart() ||
      referencesOf(declaration, declaration.name, scan, declaration.getSourceFile()).some((use) => use !== value)
    )
      return;
    value = unwrapExpression(declaration.initializer);
  }
  if (
    ts.isObjectLiteralExpression(value) &&
    value.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        !ts.isComputedPropertyName(property.name) &&
        staticPropertyName(property.name) === '__proto__' &&
        unwrapExpression(property.initializer).kind !== ts.SyntaxKind.NullKeyword,
    )
  )
    return;
  return value;
}

// `flag: 'wx'` creates the file only when it is missing and `'a'` or `'r+'` keep what is there.
function canReplaceWithOptions(options: Expression | undefined, stream: boolean, scan: Scan): boolean {
  if (!options) return true;
  const value = resolveOptions(options, scan);
  if (!value) return false;
  if (value.kind === ts.SyntaxKind.NullKeyword || (!stream && ts.isStringLiteralLike(value))) return true;
  if (!ts.isObjectLiteralExpression(value)) return false;
  const descriptor = stream ? effectiveProperty(value, 'fd') : undefined;
  if (
    descriptor &&
    (descriptor === 'unknown' ||
      !ts.isPropertyAssignment(descriptor) ||
      unwrapExpression(descriptor.initializer).kind !== ts.SyntaxKind.NullKeyword)
  )
    return false;
  const property = effectiveProperty(value, stream ? 'flags' : 'flag');
  if (!property) return true;
  if (property === 'unknown' || !ts.isPropertyAssignment(property)) return false;
  const flag = unwrapExpression(property.initializer);
  return ts.isStringLiteralLike(flag) && !/^[ar]|x/.test(flag.text);
}

function canReplaceWithCp(options: Expression | undefined, scan: Scan): boolean {
  if (!options || isUnshadowedGlobal(unwrapExpression(options), 'undefined', scan.checker)) return true;
  const value = resolveOptions(options, scan);
  if (!value || !ts.isObjectLiteralExpression(value) || effectiveProperty(value, 'filter')) return false;
  const force = effectiveProperty(value, 'force');
  return (
    !force ||
    (force !== 'unknown' &&
      ts.isPropertyAssignment(force) &&
      unwrapExpression(force.initializer).kind === ts.SyntaxKind.TrueKeyword)
  );
}

function copyMode(mode: Expression | undefined, checker: CheckerAdapter): number | undefined {
  const value = unwrapExpression(mode);
  if (!value || isUnshadowedGlobal(value, 'undefined', checker)) return 0;
  if (ts.isNumericLiteral(value)) {
    const mode = Number(value.text);
    return Number.isInteger(mode) && mode >= 0 && mode <= validCopyModeBits ? mode : undefined;
  }
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.BarToken) {
    const left = copyMode(value.left, checker);
    const right = copyMode(value.right, checker);
    return left !== undefined && right !== undefined ? left | right : undefined;
  }
  if (!isAccess(value)) return;
  const target = exportOf(value.expression, checker);
  if (!target || !isFsModule(target.module) || target.name !== 'constants') return;
  const name = staticMemberName(value);
  if (name === 'COPYFILE_EXCL' || name === 'COPYFILE_FICLONE' || name === 'COPYFILE_FICLONE_FORCE')
    return constants[name];
}

// The argument holding the path a call replaces.
function directWriteIndex(call: CallExpression, scan: Scan): number | undefined {
  const target = exportOf(call.expression, scan.checker);
  if (!target) return;
  const { module, name } = target;
  if (module === 'write-file-atomic') return name === 'default' || name === '*' || name === 'sync' ? 0 : undefined;
  if (!isFsModule(module)) return;
  if (name === 'writeFile' || name === 'writeFileSync')
    return canReplaceWithOptions(call.arguments.at(2), false, scan) ? 0 : undefined;
  if (name === 'createWriteStream') return canReplaceWithOptions(call.arguments.at(1), true, scan) ? 0 : undefined;
  if (name === 'copyFile' || name === 'copyFileSync') {
    const mode = copyMode(call.arguments.at(2), scan.checker);
    return mode !== undefined && (mode & constants.COPYFILE_EXCL) === 0 ? 1 : undefined;
  }
  if (name === 'cp' || name === 'cpSync') return canReplaceWithCp(call.arguments.at(2), scan) ? 1 : undefined;
  if (copyMethods.has(name)) return 1;
  if (module === 'fs-extra' && fsExtraWrite.test(name)) return 0;
}

function isCopy(call: CallExpression, checker: CheckerAdapter): boolean {
  const target = exportOf(call.expression, checker);
  return target !== undefined && isFsModule(target.module) && copyMethods.has(target.name);
}

function textReadPath(expression: Expression, checker: CheckerAdapter): Expression | undefined {
  const value = unwrapExpression(expression);
  const read = ts.isAwaitExpression(value) ? unwrapExpression(value.expression) : value;
  if (!ts.isCallExpression(read)) return;
  if (readKind(read, checker) === 'text') return read.arguments.at(0);
  const callee = unwrapExpression(read.expression);
  if (!isAccess(callee) || staticMemberName(callee) !== 'toString' || read.arguments.length !== 0) return;
  const buffer = unwrapExpression(callee.expression);
  if (ts.isCallExpression(buffer) && readKind(buffer, checker) === 'text') return buffer.arguments.at(0);
}

// The path a parse call reads: `JSON.parse(fs.readFileSync(path, 'utf8'))`, the same through a variable holding the
// text, or fs-extra's `readJsonSync(path)`.
function parsedReadPath(call: CallExpression, checker: CheckerAdapter): Expression | undefined {
  if (readKind(call, checker) === 'json') return call.arguments.at(0);
  const [text] = call.arguments;
  if (!text || !isParser(call.expression, checker)) return;
  const direct = textReadPath(text, checker);
  if (direct) return direct;
  const value = unwrapExpression(text);
  if (!ts.isIdentifier(value)) return;
  const declaration = checker.getSymbolAtLocation(value)?.declarations?.[0];
  return declaration &&
    ts.isVariableDeclaration(declaration) &&
    isConstDeclaration(declaration) &&
    declaration.initializer &&
    declaration.end <= call.getStart() &&
    executedOwner(declaration) === executedOwner(call)
    ? textReadPath(declaration.initializer, checker)
    : undefined;
}

// `scope` must be the same on every call for one declaration: the result is cached.
function referencesOf(declaration: Node, name: Identifier, scan: Scan, scope: Node = scan.sourceFile): Identifier[] {
  const cached = scan.references.get(declaration);
  if (cached) return cached;
  const found: Identifier[] = [];
  walkNodes(scope, (node) => {
    if (!ts.isIdentifier(node) || node === name || node.text !== name.text) return;
    const symbol =
      ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? scan.checker.getShorthandAssignmentValueSymbol(node.parent)
        : scan.checker.getSymbolAtLocation(node);
    if (symbol?.declarations?.includes(declaration)) found.push(node);
  });
  scan.references.set(declaration, found);
  return found;
}

// A function declaration, or a function held by a `const`.
function namedFunction(fn: FunctionLikeDeclaration): NamedFunction | undefined {
  if (ts.isFunctionDeclaration(fn)) return fn.name && { name: fn.name, declaration: fn };
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return;
  const outer = outermost(fn);
  const holder = outer.parent;
  return ts.isVariableDeclaration(holder) &&
    holder.initializer === outer &&
    ts.isIdentifier(holder.name) &&
    isConstDeclaration(holder)
    ? { name: holder.name, declaration: holder }
    : undefined;
}

// A method, or a function held by a class property, with the class or object literal it belongs to.
function memberOf(fn: FunctionLikeDeclaration): { container: Node; name: string; member: Node } | undefined {
  let member: Node = fn;
  if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
    const holder = outermost(fn).parent;
    if (!ts.isPropertyDeclaration(holder)) return;
    member = holder;
  } else if (!ts.isMethodDeclaration(fn)) return;
  if (!ts.isMethodDeclaration(member) && !ts.isPropertyDeclaration(member)) return;
  const name = staticPropertyName(member.name);
  return name === undefined ? undefined : { container: member.parent, name, member };
}

function isThisCall(node: Node, name: string): node is CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const callee = unwrapExpression(node.expression);
  return (
    isAccess(callee) &&
    unwrapExpression(callee.expression).kind === ts.SyntaxKind.ThisKeyword &&
    staticMemberName(callee) === name
  );
}

function callSites(fn: FunctionLikeDeclaration, scan: Scan): CallExpression[] {
  const cached = scan.callSites.get(fn);
  if (cached) return cached;
  const calls: CallExpression[] = [];
  scan.callSites.set(fn, calls);
  const named = namedFunction(fn);
  const member = named ? undefined : memberOf(fn);
  if (named) {
    for (const reference of referencesOf(named.declaration, named.name, scan)) {
      const outer = outermost(reference);
      if (ts.isCallExpression(outer.parent) && outer.parent.expression === outer) calls.push(outer.parent);
    }
  } else if (member) {
    walkNodes(member.container, (node) => {
      if (isThisCall(node, member.name)) calls.push(node);
    });
  }
  return calls;
}

function hasExportModifier(node: Node): boolean {
  return (
    (ts.isFunctionDeclaration(node) || ts.isVariableStatement(node) || ts.isClassDeclaration(node)) &&
    node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true
  );
}

function isCommonJsExports(target: Expression, checker: CheckerAdapter): boolean {
  let root = unwrapExpression(target);
  while (isAccess(root)) {
    if (
      isUnshadowedGlobal(unwrapExpression(root.expression), 'module', checker) &&
      staticMemberName(root) === 'exports'
    )
      return true;
    root = unwrapExpression(root.expression);
  }
  return isUnshadowedGlobal(root, 'exports', checker);
}

// `export { name }`, `export default name`, `module.exports = { name }` or `exports.name = name`.
function isExportReference(reference: Identifier, checker: CheckerAdapter): boolean {
  let node: Node = reference;
  while (
    ts.isShorthandPropertyAssignment(node.parent) ||
    (ts.isPropertyAssignment(node.parent) && node.parent.initializer === node) ||
    ts.isObjectLiteralExpression(node.parent) ||
    ts.isParenthesizedExpression(node.parent)
  )
    node = node.parent;
  const parent = node.parent;
  if (ts.isExportAssignment(parent)) return true;
  return (
    ts.isBinaryExpression(parent) &&
    parent.right === node &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    isCommonJsExports(parent.left, checker)
  );
}

function isExportedName(declaration: Node, name: Identifier | undefined, scan: Scan): boolean {
  const statement = ts.isVariableDeclaration(declaration) ? declaration.parent.parent : declaration;
  if (hasExportModifier(statement)) return true;
  if (!name || statement.parent !== scan.sourceFile) return false;
  const listed = scan.sourceFile.statements.some(
    (candidate) =>
      ts.isExportDeclaration(candidate) &&
      !candidate.moduleSpecifier &&
      candidate.exportClause !== undefined &&
      ts.isNamedExports(candidate.exportClause) &&
      candidate.exportClause.elements.some((element) => (element.propertyName ?? element.name).text === name.text),
  );
  return (
    listed || referencesOf(declaration, name, scan).some((reference) => isExportReference(reference, scan.checker))
  );
}

// Exported from the module, or a public method of an exported class: callers elsewhere can read and write in turn.
function isPublic(fn: FunctionLikeDeclaration, scan: Scan): boolean {
  const member = memberOf(fn);
  if (member) {
    const { container, member: declaration } = member;
    if (!ts.isClassLike(container) || !(ts.isMethodDeclaration(declaration) || ts.isPropertyDeclaration(declaration)))
      return false;
    if (ts.isPrivateIdentifier(declaration.name)) return false;
    const hidden = declaration.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.PrivateKeyword || modifier.kind === ts.SyntaxKind.ProtectedKeyword,
    );
    return hidden !== true && isExportedName(container, container.name, scan);
  }
  const named = namedFunction(fn);
  return named !== undefined && isExportedName(named.declaration, named.name, scan);
}

// A named function nothing refers to never runs, so a write in it does not count.
function isLiveFunction(fn: FunctionLikeDeclaration, scan: Scan): boolean {
  if (isImmediatelyInvoked(fn)) return true;
  const named = namedFunction(fn);
  if (!named) return true;
  return (
    isPublic(fn, scan) || referencesOf(named.declaration, named.name, scan).some((reference) => !within(reference, fn))
  );
}

function isLive(node: Node, scan: Scan): boolean {
  return enclosingFunctions(node).every((fn) => isLiveFunction(fn, scan));
}

function thisClass(node: Node): ClassLikeDeclaration | undefined {
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isArrowFunction(current)) continue;
    if (ts.isClassLike(current)) return current;
    if (ts.isFunctionDeclaration(current) || ts.isFunctionExpression(current)) return;
    if (isFunctionNode(current)) return ts.isClassLike(current.parent) ? current.parent : undefined;
  }
}

function stableParameter(parameter: ParameterDeclaration, scan: Scan): boolean {
  return (
    ts.isIdentifier(parameter.name) &&
    !parameter.dotDotDotToken &&
    !referencesOf(parameter, parameter.name, scan, parameter.getSourceFile()).some((use) => ts.isAssignmentTarget(use))
  );
}

// Keys naming the file a path expression stands for: a stable binding, a static string or a readonly property.
// Map a reader parameter only when there is one call site, so ordering and path evidence refer to the same call.
function pathKeys(expression: Expression | undefined, scan: Scan, mapParameters: boolean, depth = 0): string[] {
  const value = unwrapExpression(expression);
  if (!value || depth > maxDepth) return [];
  if (ts.isStringLiteralLike(value)) return [`s:${value.text}`];
  if (value.kind === ts.SyntaxKind.ThisKeyword) {
    const owner = thisClass(value);
    return owner ? [`t:${idOf(owner, scan)}`] : [];
  }
  if (isAccess(value)) {
    const name = staticMemberName(value);
    if (name === undefined) return [];
    const property = scan.checker.getSymbolAtLocation(ts.isPropertyAccessExpression(value) ? value.name : value)
      ?.declarations?.[0];
    if (
      !property ||
      (!ts.isPropertyDeclaration(property) && !ts.isParameter(property)) ||
      !property.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword)
    )
      return [];
    return pathKeys(value.expression, scan, mapParameters, depth).map((key) => `${key}.${idOf(property, scan)}`);
  }
  if (!ts.isIdentifier(value)) return [];
  const declaration = scan.checker.getSymbolAtLocation(value)?.declarations?.[0];
  if (
    !declaration ||
    (!(ts.isVariableDeclaration(declaration) && isConstDeclaration(declaration)) &&
      !(ts.isParameter(declaration) && stableParameter(declaration, scan)))
  )
    return [];
  const keys = [`b:${idOf(declaration, scan)}`];
  if (ts.isVariableDeclaration(declaration) && isConstDeclaration(declaration))
    keys.push(...pathKeys(declaration.initializer, scan, mapParameters, depth + 1));
  if (
    mapParameters &&
    depth < maxCallerDepth &&
    ts.isParameter(declaration) &&
    ts.isIdentifier(declaration.name) &&
    !declaration.dotDotDotToken &&
    isFunctionNode(declaration.parent)
  ) {
    const index = declaration.parent.parameters.indexOf(declaration);
    const calls = callSites(declaration.parent, scan);
    if (calls.length === 1 && !calls[0].arguments.slice(0, index + 1).some(ts.isSpreadElement))
      keys.push(...pathKeys(calls[0].arguments.at(index), scan, true, depth + 1));
  }
  return keys;
}

function calledFunction(call: CallExpression, checker: CheckerAdapter): FunctionLikeDeclaration | undefined {
  const callee = unwrapExpression(call.expression);
  if (!ts.isIdentifier(callee)) return;
  let symbol = checker.getSymbolAtLocation(callee);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol?.declarations?.[0];
  if (!declaration || declaration.getSourceFile().isDeclarationFile) return;
  if (ts.isFunctionDeclaration(declaration)) return declaration.body ? declaration : undefined;
  if (!ts.isVariableDeclaration(declaration) || !isConstDeclaration(declaration)) return;
  const initializer = unwrapExpression(declaration.initializer);
  return initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
    ? initializer
    : undefined;
}

// The parameter a path inside `fn` is: the parameter itself, a `const` holding it, `realpathSync(it)`,
// `path.resolve(it)`, or a conditional choosing between those.
function parameterIndex(
  expression: Expression | undefined,
  fn: FunctionLikeDeclaration,
  scan: Scan,
  depth = 0,
): number | undefined {
  const value = unwrapExpression(expression);
  if (!value || depth > maxDepth) return;
  if (ts.isAwaitExpression(value)) return parameterIndex(value.expression, fn, scan, depth + 1);
  if (ts.isConditionalExpression(value)) {
    const chosen = parameterIndex(value.whenTrue, fn, scan, depth + 1);
    return chosen === parameterIndex(value.whenFalse, fn, scan, depth + 1) ? chosen : undefined;
  }
  if (ts.isCallExpression(value)) {
    const target = exportOf(value.expression, scan.checker);
    const resolves =
      target !== undefined &&
      ((target.module === 'path' && (target.name === 'resolve' || target.name === 'normalize')) ||
        (isFsModule(target.module) && (target.name === 'realpath' || target.name === 'realpathSync')));
    return resolves && value.arguments.length === 1
      ? parameterIndex(value.arguments[0], fn, scan, depth + 1)
      : undefined;
  }
  if (!ts.isIdentifier(value)) return;
  const declaration = scan.checker.getSymbolAtLocation(value)?.declarations?.[0];
  if (!declaration) return;
  if (ts.isParameter(declaration))
    return declaration.parent === fn && stableParameter(declaration, scan)
      ? fn.parameters.indexOf(declaration)
      : undefined;
  if (ts.isVariableDeclaration(declaration) && isConstDeclaration(declaration))
    return parameterIndex(declaration.initializer, fn, scan, depth + 1);
}

// The parameters a function in the program replaces the file at, such as a `writeFileAtomic(filename, text)` helper.
function wrapperIndexes(fn: FunctionLikeDeclaration, scan: Scan): number[] {
  const cached = scan.wrappers.get(fn);
  if (cached) return cached;
  const indexes: number[] = [];
  scan.wrappers.set(fn, indexes);
  if (fn.body)
    forEachExecutedNode(fn.body, (node) => {
      if (!ts.isCallExpression(node) || !directBodyCall(node, fn, scan.checker)) return;
      const argument = directWriteIndex(node, scan);
      const index = argument === undefined ? undefined : parameterIndex(node.arguments.at(argument), fn, scan);
      if (index !== undefined && index >= 0 && !indexes.includes(index)) indexes.push(index);
    });
  return indexes;
}

function writtenPaths(call: CallExpression, scan: Scan): Expression[] {
  if (call.arguments.some(ts.isSpreadElement)) return [];
  const index = directWriteIndex(call, scan);
  if (index !== undefined) return call.arguments.slice(index, index + 1);
  const fn = calledFunction(call, scan.checker);
  return fn ? wrapperIndexes(fn, scan).flatMap((wrapped) => call.arguments.slice(wrapped, wrapped + 1)) : [];
}

function isProcessExit(call: CallExpression, checker: CheckerAdapter): boolean {
  const callee = unwrapExpression(call.expression);
  const name = staticMemberName(callee);
  return (
    isAccess(callee) &&
    (name === 'exit' || name === 'abort') &&
    isUnshadowedGlobal(unwrapExpression(callee.expression), 'process', checker)
  );
}

function mayExit(statement: Node, checker: CheckerAdapter, target?: Node): boolean {
  let exits = false;
  forEachExecutedNode(statement, (node) => {
    // An enclosing return, throw, or exit call evaluates its operands before exiting.
    if (target && (node.pos >= target.pos || within(target, node))) return;
    if (
      ts.isReturnStatement(node) ||
      ts.isThrowStatement(node) ||
      ts.isBreakStatement(node) ||
      ts.isContinueStatement(node) ||
      (ts.isCallExpression(node) && isProcessExit(node, checker))
    )
      exits = true;
  });
  return exits;
}

function directBodyCall(call: CallExpression, owner: FunctionLikeDeclaration, checker: CheckerAdapter): boolean {
  if (!owner.body || !ts.isBlock(owner.body)) return false;
  let expression = outermost(call);
  if (ts.isAwaitExpression(expression.parent)) expression = outermost(expression.parent);
  const statement = expression.parent;
  if (!ts.isExpressionStatement(statement) || statement.parent !== owner.body) return false;
  return owner.body.statements.every(
    (earlier) =>
      earlier.pos >= statement.pos ||
      ((ts.isVariableStatement(earlier) || ts.isExpressionStatement(earlier)) && !mayExit(earlier, checker)),
  );
}

function collectWrites(scan: Scan): Write[] {
  const writes: Write[] = [];
  walkNodes(scan.sourceFile, (node) => {
    if (!ts.isCallExpression(node)) return;
    for (const path of writtenPaths(node, scan)) {
      const keys = new Set(pathKeys(path, scan, false));
      if (keys.size > 0) writes.push({ call: node, path, keys });
    }
  });
  return writes;
}

export {
  callSites,
  maxCallerDepth,
  collectWrites,
  directBodyCall,
  isProcessExit,
  mayExit,
  enclosingFunctions,
  executedOwner,
  isConstDeclaration,
  isCopy,
  isFunctionNode,
  isLive,
  isParser,
  isPublic,
  memberOf,
  namedFunction,
  outermost,
  parsedReadPath,
  pathKeys,
  readKind,
  referencesOf,
  within,
};
