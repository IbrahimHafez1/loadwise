import ts from 'typescript';
import { walkNodes } from '../analysis/walk.js';
import { originalProgram } from '../site-fixes/isolated-program.js';
import { importedMember, staticMemberName, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import { bindingNames } from '../unused/module-usage-dynamic.js';
import type { CallExpression, Expression, Node, SourceFile } from 'typescript';
import type { CheckerAdapter, Finding, ModuleBinding } from '../../shared/types.js';

// Callback APIs with a promise form, keyed by module. `fs.exists` is left to deprecated-node-api.
// child_process `exec`/`execFile` are left out: callers often use the callback to read output of a
// failed command, which the promisified form only gives through the rejection.
const callbackMembers: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  [
    'fs',
    new Set([
      'access',
      'appendFile',
      'chmod',
      'chown',
      'copyFile',
      'cp',
      'lstat',
      'mkdir',
      'mkdtemp',
      'readFile',
      'readdir',
      'readlink',
      'realpath',
      'rename',
      'rm',
      'rmdir',
      'stat',
      'symlink',
      'truncate',
      'unlink',
      'utimes',
      'writeFile',
    ]),
  ],
  [
    'dns',
    new Set([
      'lookup',
      'resolve',
      'resolve4',
      'resolve6',
      'resolveCname',
      'resolveMx',
      'resolveNs',
      'resolveSrv',
      'resolveTxt',
      'reverse',
    ]),
  ],
  ['crypto', new Set(['generateKeyPair', 'pbkdf2', 'randomBytes', 'scrypt'])],
  [
    'zlib',
    new Set(['brotliCompress', 'brotliDecompress', 'deflate', 'deflateRaw', 'gunzip', 'gzip', 'inflate', 'unzip']),
  ],
]);

const promiseModuleFor: Readonly<Record<string, string>> = { fs: 'node:fs/promises', dns: 'node:dns/promises' };

// A file that names none of the modules as a string cannot import them.
const WATCHED_MODULE_LITERAL = /['"`](?:node:)?(?:fs|dns|crypto|zlib)['"`]/;
const WATCHED_MODULE = /^(?:node:)?(?:fs|dns|crypto|zlib)$/;
const watchedMemberNames = new Set([...callbackMembers.values()].flatMap((members) => [...members]));

function isWatchedSpecifier(node: Node | undefined): boolean {
  return node !== undefined && ts.isStringLiteralLike(node) && WATCHED_MODULE.test(node.text);
}

function requiresWatchedModule(node: Node): boolean {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require')
    return isWatchedSpecifier(node.arguments[0]);
  return ts.forEachChild(node, (child) => requiresWatchedModule(child) || undefined) ?? false;
}

// Local names an import or require of a watched module binds in this file.
function watchedBindingNames(sourceFile: SourceFile): Set<string> {
  const names = new Set<string>();
  walkNodes(sourceFile, (node: Node) => {
    if (ts.isImportDeclaration(node) && isWatchedSpecifier(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (clause?.name) names.add(clause.name.text);
      const named = clause?.namedBindings;
      if (named && ts.isNamespaceImport(named)) names.add(named.name.text);
      if (named && ts.isNamedImports(named)) for (const element of named.elements) names.add(element.name.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      isWatchedSpecifier(node.moduleReference.expression)
    ) {
      names.add(node.name.text);
    } else if (ts.isVariableDeclaration(node) && node.initializer && requiresWatchedModule(node.initializer)) {
      for (const binding of bindingNames(node.name)) names.add(binding.text);
    }
  });
  return names;
}

// A cheap syntactic gate before building a type checker: `it('x', () => {})` names no watched API.
function mayNameWatchedApi(callee: Expression, boundNames: () => Set<string>): boolean {
  const target = unwrapExpression(callee);
  if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
    const member = staticMemberName(target);
    return member !== undefined && watchedMemberNames.has(member);
  }
  return ts.isIdentifier(target) && boundNames().has(target.text);
}

function messageFor({ module, exported }: ModuleBinding): string {
  const promiseModule = promiseModuleFor[module];
  const promiseForm = promiseModule
    ? `Import \`${exported}\` from \`${promiseModule}\` and \`await\` it`
    : `Wrap it once with \`util.promisify(${module}.${exported})\` and \`await\` the result`;
  return `\`${module}.${exported}()\` is called with a callback, the older Node.js style. ${promiseForm} inside try/catch, so its errors follow the same path as the rest of the async code instead of a separate \`err\` argument.`;
}

function isFunctionLiteral(node: Expression | undefined): boolean {
  const value = unwrapExpression(node);
  return value !== undefined && (ts.isArrowFunction(value) || ts.isFunctionExpression(value));
}

function isPromiseExecutor(node: Node): boolean {
  const parent = node.parent;
  return ts.isNewExpression(parent) && ts.isIdentifier(parent.expression) && parent.expression.text === 'Promise';
}

function callsWithFirstArgument(node: Node, callees: ReadonlySet<string>, firstArgument: string): boolean {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && callees.has(node.expression.text)) {
    const [first] = node.arguments;
    if (first && ts.isIdentifier(first) && first.text === firstArgument) return true;
  }
  return ts.forEachChild(node, (child) => callsWithFirstArgument(child, callees, firstArgument) || undefined) ?? false;
}

// The parameters of a function and the variables its body declares at the top, such as
// `const callback = typeof options === 'function' ? options : maybeCallback`.
function outerNames(outer: ts.SignatureDeclaration): Set<string> {
  const names = outer.parameters.flatMap((parameter) => bindingNames(parameter.name));
  const body = 'body' in outer ? outer.body : undefined;
  if (body && ts.isBlock(body))
    for (const statement of body.statements)
      if (ts.isVariableStatement(statement))
        names.push(...statement.declarationList.declarations.flatMap((declaration) => bindingNames(declaration.name)));
  return new Set(names.map((name) => name.text));
}

// `function lookup(host, options, callback) { dns.lookup(host, options, (err, address) => callback(err, address)); }`
// implements a callback API itself, such as an http agent's `lookup` hook, so the inner call cannot just be awaited.
// Forwarding to a `new Promise` executor's `reject` is a hand-written promisify and stays reported.
function forwardsErrorToOuterCallback(callback: Expression | undefined): boolean {
  const literal = unwrapExpression(callback);
  if (!literal || (!ts.isArrowFunction(literal) && !ts.isFunctionExpression(literal))) return false;
  const errorName = literal.parameters[0]?.name;
  const outer = ts.findAncestor(literal.parent, ts.isFunctionLike);
  if (!errorName || !ts.isIdentifier(errorName) || !outer || isPromiseExecutor(outer)) return false;
  return callsWithFirstArgument(literal.body, outerNames(outer), errorName.text);
}

// Only a call whose result is discarded, so nothing depends on what the callback form returns.
function isCallbackCandidate(node: Node): node is CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isExpressionStatement(node.parent) &&
    node.arguments.length >= 2 &&
    isFunctionLiteral(node.arguments[node.arguments.length - 1])
  );
}

function checkNodeCallbackApis(sourceFile: SourceFile, file: string): Finding[] {
  if (!WATCHED_MODULE_LITERAL.test(sourceFile.text)) return [];
  const findings: Finding[] = [];
  let checker: CheckerAdapter | undefined;
  let boundNames: Set<string> | undefined;
  const watchedNames = () => (boundNames ??= watchedBindingNames(sourceFile));
  walkNodes(sourceFile, (node: Node) => {
    if (!isCallbackCandidate(node) || !mayNameWatchedApi(node.expression, watchedNames)) return;
    checker ??= originalProgram(sourceFile).getTypeChecker();
    const binding = importedMember(node.expression, checker);
    if (!binding?.exported || !callbackMembers.get(binding.module)?.has(binding.exported)) return;
    if (forwardsErrorToOuterCallback(node.arguments[node.arguments.length - 1])) return;
    const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    findings.push({
      file,
      line: position.line + 1,
      column: position.character + 1,
      ruleId: 'node-callback-api',
      message: messageFor(binding),
    });
  });
  return findings;
}

export { checkNodeCallbackApis };
