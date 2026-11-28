// A `try` that reads a file and parses it, whose `catch` turns every failure into a default value, while the same path
// is written afterwards: a file that fails to parse (a typo from a hand edit, a write cut short) is replaced by the
// default and its contents are lost. Reported as contextual: resetting state the program can rebuild is often intended.
import { ts } from '../performance/engine/compiler.js';
import { walkNodes } from './walk.js';
import { isAccess, isIgnoredSource } from './source-helpers.js';
import {
  effectiveProperty,
  forEachExecutedNode,
  isUnshadowedGlobal,
  resolveImportedBinding,
  staticFalsy,
  staticMemberName,
  staticPropertyName,
  unwrapExpression,
} from '../shared/analysis/ast-semantics.js';
import { moduleName } from '../security/bindings.js';
import type { CheckerAdapter, Finding } from '../shared/types.js';
import type {
  BindingName,
  CallExpression,
  ClassLikeDeclaration,
  ConciseBody,
  Expression,
  FunctionLikeDeclaration,
  Identifier,
  Node,
  SourceFile,
  TryStatement,
  VariableDeclaration,
} from 'typescript';

interface ModuleExport {
  readonly module: string;
  readonly name: string;
}

interface NamedFunction {
  readonly name: Identifier;
  readonly declaration: Node;
}

interface Scan {
  readonly sourceFile: SourceFile;
  readonly checker: CheckerAdapter;
  readonly ids: Map<Node, number>;
  readonly references: Map<Node, Identifier[]>;
  readonly callSites: Map<Node, CallExpression[]>;
  readonly wrappers: Map<Node, number[]>;
}

// What a `catch` block or a `.catch()` handler does with the failure.
interface Fallback {
  readonly returns: boolean;
  readonly assigned: readonly Expression[];
  // It sets something to `null`, `undefined` or another falsy value, which later code tells apart from data.
  readonly clears: boolean;
  readonly flags: readonly Node[];
}

interface Site {
  readonly report: Node;
  readonly path: Expression;
  readonly owner: FunctionLikeDeclaration | undefined;
  // Writes here run only when the read succeeded.
  readonly region: Node;
  // Writes here run only when it failed.
  readonly fallback: Node;
  // The default goes on to the code after `region` in `owner`.
  readonly continues: boolean;
  // `owner` hands the default to its callers.
  readonly returnsDefault: boolean;
  // The default is kept outside `owner`, where any function of the module can write it.
  readonly moduleState: boolean;
  readonly names: readonly string[];
}

interface Write {
  readonly call: CallExpression;
  readonly path: Expression;
  readonly keys: ReadonlySet<string>;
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
const transientWords = new Set(['cache', 'cached', 'caches', 'temp', 'temporary', 'tmp', 'tmpdir']);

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

// The node whose parent shows how a value is used, past parentheses, `as`, `!` and `satisfies`.
function outermost(node: Node): Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current.parent) ||
    ts.isAsExpression(current.parent) ||
    ts.isNonNullExpression(current.parent) ||
    ts.isSatisfiesExpression(current.parent) ||
    ts.isTypeAssertionExpression(current.parent)
  )
    current = current.parent;
  return current;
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

// `fs`, `fs/promises`, `fs.promises` and other whole modules, as an import, a require or a `const` alias of one.
function moduleOf(expression: Expression, checker: CheckerAdapter): string | undefined {
  const value = unwrapExpression(expression);
  if (ts.isIdentifier(value)) {
    const binding = resolveImportedBinding(value, checker);
    if (!binding) return;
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

// `flag: 'wx'` creates the file only when it is missing and `'a'` or `'r+'` keep what is there, so none of them
// replaces the contents.
function keepsContents(options: Expression | undefined, key: string): boolean {
  const value = unwrapExpression(options);
  if (!value || !ts.isObjectLiteralExpression(value)) return false;
  const property = effectiveProperty(value, key);
  if (!property || property === 'unknown' || !ts.isPropertyAssignment(property)) return false;
  const flag = unwrapExpression(property.initializer);
  return ts.isStringLiteralLike(flag) && /^[ar]|x/.test(flag.text);
}

// The argument holding the path a call replaces.
function directWriteIndex(call: CallExpression, checker: CheckerAdapter): number | undefined {
  const target = exportOf(call.expression, checker);
  if (!target) return;
  const { module, name } = target;
  if (module === 'write-file-atomic') return name === 'default' || name === '*' || name === 'sync' ? 0 : undefined;
  if (!isFsModule(module)) return;
  if (name === 'writeFile' || name === 'writeFileSync')
    return keepsContents(call.arguments.at(2), 'flag') ? undefined : 0;
  if (name === 'createWriteStream') return keepsContents(call.arguments.at(1), 'flags') ? undefined : 0;
  if (copyMethods.has(name)) return 1;
  if (module === 'fs-extra' && fsExtraWrite.test(name)) return 0;
}

function isCopy(call: CallExpression, checker: CheckerAdapter): boolean {
  const target = exportOf(call.expression, checker);
  return target !== undefined && isFsModule(target.module) && copyMethods.has(target.name);
}

function readPathIn(node: Node, checker: CheckerAdapter): Expression | undefined {
  let path: Expression | undefined;
  forEachExecutedNode(node, (child) => {
    if (path === undefined && ts.isCallExpression(child) && readKind(child, checker) !== undefined)
      path = child.arguments.at(0);
  });
  return path;
}

// The path a parse call reads: `JSON.parse(fs.readFileSync(path, 'utf8'))`, the same through a variable holding the
// text, or fs-extra's `readJsonSync(path)`.
function parsedReadPath(call: CallExpression, checker: CheckerAdapter): Expression | undefined {
  if (readKind(call, checker) === 'json') return call.arguments.at(0);
  const [text] = call.arguments;
  if (!text || !isParser(call.expression, checker)) return;
  const direct = readPathIn(text, checker);
  if (direct) return direct;
  const value = unwrapExpression(text);
  if (!ts.isIdentifier(value)) return;
  const declaration = checker.getSymbolAtLocation(value)?.declarations?.[0];
  return declaration &&
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer &&
    executedOwner(declaration) === executedOwner(call)
    ? readPathIn(declaration.initializer, checker)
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

// Keys naming the file a path expression stands for: the same binding, the same static string or the same property
// of the same binding (`this.file` within one class). On the read side a parameter also stands for the arguments its
// function is called with in this file.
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
    return pathKeys(value.expression, scan, mapParameters, depth).map((key) => `${key}.${name}`);
  }
  if (!ts.isIdentifier(value)) return [];
  const declaration = scan.checker.getSymbolAtLocation(value)?.declarations?.[0];
  if (!declaration) return [];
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
    for (const call of callSites(declaration.parent, scan))
      keys.push(...pathKeys(call.arguments.at(index), scan, true, depth + 1));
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
  checker: CheckerAdapter,
  depth = 0,
): number | undefined {
  const value = unwrapExpression(expression);
  if (!value || depth > maxDepth) return;
  if (ts.isAwaitExpression(value)) return parameterIndex(value.expression, fn, checker, depth + 1);
  if (ts.isConditionalExpression(value)) {
    const chosen = parameterIndex(value.whenTrue, fn, checker, depth + 1);
    return chosen === parameterIndex(value.whenFalse, fn, checker, depth + 1) ? chosen : undefined;
  }
  if (ts.isCallExpression(value)) {
    const target = exportOf(value.expression, checker);
    const resolves =
      target !== undefined &&
      ((target.module === 'path' && (target.name === 'resolve' || target.name === 'normalize')) ||
        (isFsModule(target.module) && (target.name === 'realpath' || target.name === 'realpathSync')));
    return resolves && value.arguments.length === 1
      ? parameterIndex(value.arguments[0], fn, checker, depth + 1)
      : undefined;
  }
  if (!ts.isIdentifier(value)) return;
  const declaration = checker.getSymbolAtLocation(value)?.declarations?.[0];
  if (!declaration) return;
  if (ts.isParameter(declaration))
    return declaration.parent === fn && !declaration.dotDotDotToken ? fn.parameters.indexOf(declaration) : undefined;
  if (ts.isVariableDeclaration(declaration) && isConstDeclaration(declaration))
    return parameterIndex(declaration.initializer, fn, checker, depth + 1);
}

// The parameters a function in the program replaces the file at, such as a `writeFileAtomic(filename, text)` helper.
function wrapperIndexes(fn: FunctionLikeDeclaration, scan: Scan): number[] {
  const cached = scan.wrappers.get(fn);
  if (cached) return cached;
  const indexes: number[] = [];
  scan.wrappers.set(fn, indexes);
  if (fn.body)
    forEachExecutedNode(fn.body, (node) => {
      if (!ts.isCallExpression(node)) return;
      const argument = directWriteIndex(node, scan.checker);
      const index = argument === undefined ? undefined : parameterIndex(node.arguments.at(argument), fn, scan.checker);
      if (index !== undefined && index >= 0 && !indexes.includes(index)) indexes.push(index);
    });
  return indexes;
}

function writtenPaths(call: CallExpression, scan: Scan): Expression[] {
  const index = directWriteIndex(call, scan.checker);
  if (index !== undefined) return call.arguments.slice(index, index + 1);
  const fn = calledFunction(call, scan.checker);
  return fn ? wrapperIndexes(fn, scan).flatMap((wrapped) => call.arguments.slice(wrapped, wrapped + 1)) : [];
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

function isProcessExit(call: CallExpression, checker: CheckerAdapter): boolean {
  const callee = unwrapExpression(call.expression);
  const name = staticMemberName(callee);
  return (
    isAccess(callee) &&
    (name === 'exit' || name === 'abort') &&
    isUnshadowedGlobal(unwrapExpression(callee.expression), 'process', checker)
  );
}

// The error only reaches a statement-level call such as `console.warn(error)` or `logger.error({ err: error }, ...)`:
// it is reported, not inspected.
function isReportOnly(reference: Identifier, checker: CheckerAdapter): boolean {
  let node: Node = reference;
  for (;;) {
    const parent = node.parent;
    if (
      (isAccess(parent) && parent.expression === node) ||
      ts.isTemplateSpan(parent) ||
      ts.isTemplateExpression(parent) ||
      ts.isArrayLiteralExpression(parent) ||
      ts.isObjectLiteralExpression(parent) ||
      ts.isShorthandPropertyAssignment(parent) ||
      (ts.isPropertyAssignment(parent) && parent.initializer === node) ||
      (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken) ||
      unwrapExpression(parent) !== parent ||
      ts.isParenthesizedExpression(parent)
    ) {
      node = parent;
      continue;
    }
    if (!ts.isCallExpression(parent) || parent.expression === node) return false;
    if (isUnshadowedGlobal(unwrapExpression(parent.expression), 'String', checker)) {
      node = parent;
      continue;
    }
    const statement = ts.isAwaitExpression(parent.parent) ? parent.parent.parent : parent.parent;
    return ts.isExpressionStatement(statement);
  }
}

// What the handler does when every error lands in it, or undefined when it rethrows, inspects the error (an ENOENT or
// SyntaxError check), exits, leaves the loop, keeps a copy of the file or gives back no default.
function fallbackOf(body: ConciseBody, variable: BindingName | undefined, scan: Scan): Fallback | undefined {
  if (variable && !ts.isIdentifier(variable)) return;
  if (variable) {
    const declaration = scan.checker.getSymbolAtLocation(variable)?.declarations?.[0];
    const used = declaration ? referencesOf(declaration, variable, scan, body) : [];
    if (!used.every((reference) => isReportOnly(reference, scan.checker))) return;
  }
  if (!ts.isBlock(body))
    return staticFalsy(unwrapExpression(body), scan.checker)
      ? undefined
      : { returns: true, assigned: [], clears: false, flags: [] };
  let swallows = true;
  let returns = false;
  let defaulted = false;
  let clears = false;
  const assigned: Expression[] = [];
  const flags: Node[] = [];
  forEachExecutedNode(body, (node) => {
    if (ts.isThrowStatement(node) || ts.isBreakStatement(node) || ts.isContinueStatement(node)) swallows = false;
    else if (ts.isCallExpression(node) && (isProcessExit(node, scan.checker) || isCopy(node, scan.checker)))
      swallows = false;
    else if (ts.isReturnStatement(node)) {
      returns = true;
      if (node.expression && !staticFalsy(node.expression, scan.checker)) defaulted = true;
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const value = unwrapExpression(node.right);
      const target = unwrapExpression(node.left);
      if (value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword) {
        const declaration = ts.isIdentifier(target)
          ? scan.checker.getSymbolAtLocation(target)?.declarations?.[0]
          : undefined;
        if (declaration) flags.push(declaration);
      } else if (staticFalsy(value, scan.checker)) clears = true;
      else assigned.push(target);
    }
  });
  if (!swallows || (returns && !defaulted)) return;
  return { returns, assigned, clears, flags };
}

function inCondition(reference: Node): boolean {
  let node = reference;
  for (let parent = node.parent; parent && !isFunctionNode(parent); node = parent, parent = parent.parent) {
    if (
      (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) &&
      parent.expression === node
    )
      return true;
    if (ts.isConditionalExpression(parent) && parent.condition === node) return true;
    if (
      ts.isBinaryExpression(parent) &&
      parent.left === node &&
      (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        parent.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    )
      return true;
    if (ts.isStatement(parent)) return false;
  }
  return false;
}

// A flag the handler sets and that a condition elsewhere reads, such as `if (!corrupt) save()`.
function isGuarded(flags: readonly Node[], body: Node, scan: Scan): boolean {
  return flags.some(
    (flag) =>
      ts.isVariableDeclaration(flag) &&
      ts.isIdentifier(flag.name) &&
      referencesOf(flag, flag.name, scan).some((reference) => !within(reference, body) && inCondition(reference)),
  );
}

function rootDeclaration(target: Expression, checker: CheckerAdapter): Node | 'this' | undefined {
  let value = unwrapExpression(target);
  while (isAccess(value)) value = unwrapExpression(value.expression);
  if (value.kind === ts.SyntaxKind.ThisKeyword) return 'this';
  return ts.isIdentifier(value) ? checker.getSymbolAtLocation(value)?.declarations?.[0] : undefined;
}

function hasDefaultInitializer(target: Expression, checker: CheckerAdapter): boolean {
  const value = unwrapExpression(target);
  if (!ts.isIdentifier(value)) return false;
  const declaration = checker.getSymbolAtLocation(value)?.declarations?.[0];
  return (
    declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer !== undefined &&
    !staticFalsy(declaration.initializer, checker)
  );
}

function returnsAfter(
  owner: FunctionLikeDeclaration | undefined,
  position: number,
  matches: (value: Expression) => boolean,
): boolean {
  if (!owner?.body) return false;
  let found = false;
  forEachExecutedNode(owner.body, (node) => {
    if (!found && ts.isReturnStatement(node) && node.pos >= position && node.expression && matches(node.expression))
      found = true;
  });
  return found;
}

function functionName(fn: FunctionLikeDeclaration | undefined): string {
  if (!fn) return '';
  const named = namedFunction(fn);
  if (named) return named.name.text;
  return memberOf(fn)?.name ?? '';
}

// Where a default that stays in `owner` goes after `position`: kept in a variable (or property) the rest of the
// function or module reads, or returned.
function flowSite(
  base: Pick<Site, 'report' | 'path' | 'owner' | 'region' | 'fallback'>,
  target: Expression,
  position: number,
  scan: Scan,
): Site {
  const root = rootDeclaration(target, scan.checker);
  const owner = base.owner;
  const moduleState = root === 'this' || owner === undefined || (root !== undefined && !within(root, owner));
  const returnsDefault =
    root !== undefined &&
    root !== 'this' &&
    returnsAfter(owner, position, (value) => {
      const returned = unwrapExpression(value);
      return ts.isIdentifier(returned) && scan.checker.getSymbolAtLocation(returned)?.declarations?.[0] === root;
    });
  return {
    ...base,
    continues: true,
    returnsDefault,
    moduleState,
    names: [...pathTexts(base.path, scan), target.getText(scan.sourceFile), functionName(owner)],
  };
}

function assignedTarget(tryBlock: Node, parse: Node): Expression | undefined {
  let target: Expression | undefined;
  forEachExecutedNode(tryBlock, (node) => {
    if (
      target === undefined &&
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      within(parse, node.right)
    )
      target = node.left;
  });
  return target;
}

function trySite(statement: TryStatement, scan: Scan): Site | undefined {
  const clause = statement.catchClause;
  if (!clause) return;
  let parse: CallExpression | undefined;
  let path: Expression | undefined;
  forEachExecutedNode(statement.tryBlock, (node) => {
    if (path !== undefined || !ts.isCallExpression(node)) return;
    path = parsedReadPath(node, scan.checker);
    if (path) parse = node;
  });
  if (!parse || !path) return;
  const fallback = fallbackOf(clause.block, clause.variableDeclaration?.name, scan);
  if (!fallback || isGuarded(fallback.flags, clause.block, scan)) return;
  const owner = executedOwner(statement);
  const base = { report: parse, path, owner, region: statement.tryBlock, fallback: clause.block };
  const names = [...pathTexts(path, scan), functionName(owner)];
  if (fallback.returns) return { ...base, continues: false, returnsDefault: true, moduleState: false, names };
  if (
    ts.findAncestor(parse, (node) => node === statement.tryBlock || ts.isReturnStatement(node)) !== statement.tryBlock
  ) {
    const defaultReturned = returnsAfter(owner, statement.end, (value) => !staticFalsy(value, scan.checker));
    return defaultReturned ? { ...base, continues: false, returnsDefault: true, moduleState: false, names } : undefined;
  }
  const tryTarget = assignedTarget(statement.tryBlock, parse);
  const target = tryTarget ?? fallback.assigned.at(0);
  if (!target) return;
  if (fallback.assigned.length === 0 && (fallback.clears || !hasDefaultInitializer(target, scan.checker))) return;
  return flowSite(base, target, statement.end, scan);
}

// `readFile(path, 'utf8').then(JSON.parse).catch(() => ({}))`.
function chainSite(call: CallExpression, scan: Scan): Site | undefined {
  const callee = unwrapExpression(call.expression);
  if (!isAccess(callee) || staticMemberName(callee) !== 'catch') return;
  const handler = unwrapExpression(call.arguments.at(0));
  if (!handler || (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler))) return;
  const chain = callee.expression;
  let path: Expression | undefined;
  let parses = false;
  walkNodes(chain, (node) => {
    if (ts.isCallExpression(node)) {
      const kind = readKind(node, scan.checker);
      if (kind !== undefined && path === undefined) path = node.arguments.at(0);
      if (kind === 'json') parses = true;
    }
    if ((isAccess(node) || ts.isIdentifier(node)) && isParser(node, scan.checker)) parses = true;
  });
  if (!path || !parses) return;
  const fallback = fallbackOf(handler.body, handler.parameters.at(0)?.name, scan);
  if (!fallback?.returns || isGuarded(fallback.flags, handler.body, scan)) return;
  const owner = executedOwner(call);
  const base = { report: call, path, owner, region: chain, fallback: handler };
  let outer = outermost(call);
  if (ts.isAwaitExpression(outer.parent)) outer = outermost(outer.parent);
  const user = outer.parent;
  if (ts.isReturnStatement(user) || (ts.isArrowFunction(user) && user.body === outer))
    return {
      ...base,
      continues: false,
      returnsDefault: true,
      moduleState: false,
      names: [...pathTexts(path, scan), functionName(owner)],
    };
  let target: Expression | undefined;
  if (ts.isVariableDeclaration(user) && user.initializer === outer && ts.isIdentifier(user.name)) target = user.name;
  else if (ts.isBinaryExpression(user) && user.right === outer && user.operatorToken.kind === ts.SyntaxKind.EqualsToken)
    target = user.left;
  return target ? flowSite(base, target, call.end, scan) : undefined;
}

// The path as written, and what a `const` it names was set to.
function pathTexts(path: Expression, scan: Scan): string[] {
  const texts = [path.getText(scan.sourceFile)];
  const value = unwrapExpression(path);
  const declaration = ts.isIdentifier(value) ? scan.checker.getSymbolAtLocation(value)?.declarations?.[0] : undefined;
  if (
    declaration &&
    ts.isVariableDeclaration(declaration) &&
    isConstDeclaration(declaration) &&
    declaration.initializer
  )
    texts.push(declaration.initializer.getText(declaration.getSourceFile()));
  return texts;
}

function hasTransientName(texts: readonly string[]): boolean {
  return texts.some((text) =>
    (text.match(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])/g) ?? []).some((word) => transientWords.has(word.toLowerCase())),
  );
}

// A call of `fn` runs in a function around `node`, or in one around a call of it: the defaulted value can be what
// that code writes back.
function feeds(node: Node, fn: FunctionLikeDeclaration, scan: Scan, depth = 0): boolean {
  const calls = callSites(fn, scan);
  if (calls.length === 0) return false;
  const around = enclosingFunctions(node);
  if (around.some((enclosing) => calls.some((call) => within(call, enclosing)))) return true;
  const [innermost] = around;
  if (!innermost) return calls.some((call) => executedOwner(call) === undefined);
  if (depth >= maxCallerDepth) return false;
  return callSites(innermost, scan).some((call) => feeds(call, fn, scan, depth + 1));
}

function followsFailure(site: Site, write: Write, scan: Scan): boolean {
  const { call } = write;
  if (within(call, site.region) || !isLive(call, scan)) return false;
  if (within(call, site.fallback)) return true;
  if (executedOwner(call) === site.owner || (site.owner && within(call, site.owner)))
    return site.continues && call.pos >= site.fallback.end;
  if (site.moduleState) return true;
  if (!site.returnsDefault || !site.owner) return false;
  const owner = site.owner;
  return (
    feeds(call, owner, scan) ||
    (isPublic(owner, scan) && enclosingFunctions(call).some((enclosing) => isPublic(enclosing, scan)))
  );
}

function checkParseFailureReset(sourceFile: SourceFile, file: string, checker: CheckerAdapter): Finding[] {
  const text = sourceFile.text;
  if (!text.includes('catch') || !/read(?:FileSync|File|Json|JSON)/.test(text) || isIgnoredSource(sourceFile, file))
    return [];
  const scan: Scan = {
    sourceFile,
    checker,
    ids: new Map(),
    references: new Map(),
    callSites: new Map(),
    wrappers: new Map(),
  };
  const sites: Site[] = [];
  walkNodes(sourceFile, (node) => {
    const site = ts.isTryStatement(node)
      ? trySite(node, scan)
      : ts.isCallExpression(node)
        ? chainSite(node, scan)
        : undefined;
    if (site && !hasTransientName(site.names)) sites.push(site);
  });
  if (sites.length === 0) return [];
  const writes = collectWrites(scan).filter((write) => !hasTransientName(pathTexts(write.path, scan)));
  const findings: Finding[] = [];
  for (const site of sites) {
    const readKeys = new Set(pathKeys(site.path, scan, true));
    const write = writes.find(
      (candidate) => [...candidate.keys].some((key) => readKeys.has(key)) && followsFailure(site, candidate, scan),
    );
    if (!write) continue;
    const position = sourceFile.getLineAndCharacterOfPosition(site.report.getStart(sourceFile));
    const writeLine = sourceFile.getLineAndCharacterOfPosition(write.call.getStart(sourceFile)).line + 1;
    findings.push({
      file,
      line: position.line + 1,
      column: position.character + 1,
      ruleId: 'parse-failure-resets-file',
      message: `A failure to read or parse this file falls back to a default value, and line ${writeLine} writes the same path afterwards, so a file that does not parse (a typo from a hand edit, a write cut short) is replaced by the default and its contents are lost. Fall back only when the error code is ENOENT, or skip the write when parsing failed.`,
      contextualReason:
        'Resetting is harmless when the file only holds state the program can rebuild; it loses data when the file holds user edits or records that cannot be recreated.',
    });
  }
  return findings.sort(
    (left, right) => (left.line ?? 0) - (right.line ?? 0) || (left.column ?? 0) - (right.column ?? 0),
  );
}

export { checkParseFailureReset };
