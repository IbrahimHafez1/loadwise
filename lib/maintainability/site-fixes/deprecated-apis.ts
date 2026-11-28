import ts from 'typescript';
import { walkNodes } from '../analysis/walk.js';
import { declaresName, isBufferConstruction } from '../quality/deprecated-apis.js';
import type { Expression, Node, SourceFile } from 'typescript';
import type { FixResult, SiteFixBuilder, SiteFixInput } from '../../shared/types.js';

const urlModules: readonly string[] = ['url', 'node:url'];

// The call the finding starts at: its offset is the start of the `new`, the callee or the receiver.
function flaggedCall(
  { finding, node, sourceFile }: SiteFixInput & { sourceFile: SourceFile; node: Node },
  isCandidate: (candidate: Node) => candidate is ts.NewExpression | ts.CallExpression,
): ts.NewExpression | ts.CallExpression | undefined {
  if (finding.line === undefined || finding.column === undefined) return;
  const offset = sourceFile.getPositionOfLineAndCharacter(finding.line - 1, finding.column - 1);
  return ts.findAncestor(
    node,
    (candidate): candidate is ts.NewExpression | ts.CallExpression =>
      isCandidate(candidate) && candidate.getStart(sourceFile) === offset,
  );
}

// `new Buffer(5)` allocates, `new Buffer('text')` copies; which one a variable means is unknowable.
function bufferReplacement(argumentsList: readonly Expression[]): string | undefined {
  const [first, second] = argumentsList;
  if (!first || argumentsList.length > 2) return;
  if (ts.isNumericLiteral(first)) return argumentsList.length === 1 ? 'Buffer.alloc' : undefined;
  const copiesText = ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first);
  if (copiesText || (ts.isArrayLiteralExpression(first) && second === undefined)) return 'Buffer.from';
  return;
}

function replaceBufferConstruction(input: SiteFixInput): FixResult | undefined {
  const { node, sourceFile } = input;
  if (!node || !sourceFile || declaresName(sourceFile, 'Buffer', ['buffer', 'node:buffer'])) return;
  const call = flaggedCall({ ...input, node, sourceFile }, isBufferConstruction);
  const replacement = call && bufferReplacement(call.arguments ?? []);
  if (!call || !replacement) return;
  return {
    edits: [{ start: call.getStart(sourceFile), end: call.expression.end, text: replacement }],
    note: 'A literal argument says whether the buffer is allocated or copied, so the explicit factory means the same thing.',
  };
}

// Names bound to the `url` module itself, and names bound to its `parse` export.
interface UrlBindings {
  modules: Set<string>;
  parsers: Set<string>;
}

// Fields both results carry with the same value for an absolute URL. `search`, `hash` and `port`
// are null in one and '' in the other; `query`, `path`, `auth` and `slashes` exist only on the old one.
const sharedUrlFields: ReadonlySet<string> = new Set(['href', 'protocol', 'host', 'hostname', 'pathname']);

const absoluteUrlStart = /^[a-z][a-z\d+.-]*:\/\//i;

function isUrlModuleRequire(node: Node): boolean {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression) || node.expression.text !== 'require')
    return false;
  const [specifier] = node.arguments;
  return node.arguments.length === 1 && ts.isStringLiteralLike(specifier) && urlModules.includes(specifier.text);
}

function declaredNameNode(node: Node): Node | undefined {
  if (
    ts.isImportSpecifier(node) ||
    ts.isImportClause(node) ||
    ts.isNamespaceImport(node) ||
    ts.isImportEqualsDeclaration(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isParameter(node) ||
    ts.isBindingElement(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node)
  )
    return node.name;
  return;
}

function addUrlImport(declaration: ts.ImportDeclaration, bindings: UrlBindings): void {
  const clause = declaration.importClause;
  if (!clause || clause.isTypeOnly) return;
  if (clause.name) bindings.modules.add(clause.name.text);
  const named = clause.namedBindings;
  if (named && ts.isNamespaceImport(named)) bindings.modules.add(named.name.text);
  if (!named || !ts.isNamedImports(named)) return;
  for (const element of named.elements) {
    if (!element.isTypeOnly && (element.propertyName ?? element.name).text === 'parse')
      bindings.parsers.add(element.name.text);
  }
}

function addUrlRequire(name: ts.BindingName, bindings: UrlBindings): void {
  if (ts.isIdentifier(name)) bindings.modules.add(name.text);
  if (!ts.isObjectBindingPattern(name)) return;
  for (const element of name.elements) {
    const source = element.propertyName ?? element.name;
    if (ts.isIdentifier(element.name) && ts.isIdentifier(source) && source.text === 'parse')
      bindings.parsers.add(element.name.text);
  }
}

// A name declared a second time anywhere (a parameter or local that shadows the binding) is not
// trusted to mean the module, as there is no type checker to tell the two apart.
function urlBindingsOf(sourceFile: SourceFile): UrlBindings {
  const found: UrlBindings = { modules: new Set(), parsers: new Set() };
  const declarationCounts = new Map<string, number>();
  walkNodes(sourceFile, (node) => {
    const name = declaredNameNode(node);
    if (name && ts.isIdentifier(name)) declarationCounts.set(name.text, (declarationCounts.get(name.text) ?? 0) + 1);
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (urlModules.includes(node.moduleSpecifier.text)) addUrlImport(node, found);
    } else if (ts.isVariableDeclaration(node) && node.initializer && isUrlModuleRequire(node.initializer)) {
      addUrlRequire(node.name, found);
    }
  });
  const declaredOnce = (name: string): boolean => declarationCounts.get(name) === 1;
  return {
    modules: new Set([...found.modules].filter(declaredOnce)),
    parsers: new Set([...found.parsers].filter(declaredOnce)),
  };
}

function callsUrlParse(call: ts.CallExpression, bindings: UrlBindings): boolean {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return bindings.parsers.has(callee.text);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'parse') return false;
  const receiver = callee.expression;
  return ts.isIdentifier(receiver) ? bindings.modules.has(receiver.text) : isUrlModuleRequire(receiver);
}

// `new URL()` throws on a relative input, so only a literal that starts with `scheme://` is known to
// parse the same way.
function isAbsoluteUrlLiteral(argument: Expression): boolean {
  if (ts.isStringLiteralLike(argument)) return absoluteUrlStart.test(argument.text);
  return ts.isTemplateExpression(argument) && absoluteUrlStart.test(argument.head.text);
}

function readsSharedField(call: ts.CallExpression): boolean {
  let result: Node = call;
  while (ts.isParenthesizedExpression(result.parent)) result = result.parent;
  const read = result.parent;
  return ts.isPropertyAccessExpression(read) && read.expression === result && sharedUrlFields.has(read.name.text);
}

function replaceUrlParse(input: SiteFixInput): FixResult | undefined {
  const { node, sourceFile } = input;
  if (!node || !sourceFile || declaresName(sourceFile, 'URL', urlModules)) return;
  const bindings = urlBindingsOf(sourceFile);
  const call = flaggedCall(
    { ...input, node, sourceFile },
    (candidate): candidate is ts.CallExpression => ts.isCallExpression(candidate) && callsUrlParse(candidate, bindings),
  );
  if (!call || !ts.isCallExpression(call) || call.arguments.length !== 1) return;
  if (!isAbsoluteUrlLiteral(call.arguments[0]) || !readsSharedField(call)) return;
  return {
    edits: [{ start: call.getStart(sourceFile), end: call.expression.end, text: 'new URL' }],
    requiresReview: true,
    note: 'The input is an absolute URL and only a field both APIs provide is read. `new URL()` can still differ in edge cases such as IPv6 hostnames (kept in brackets) and percent-encoding.',
  };
}

const builders: Record<string, SiteFixBuilder> = {
  'deprecated-node-api': (input) => {
    const message = input.finding.message;
    if (message.startsWith('`new Buffer()`')) return replaceBufferConstruction(input);
    if (message.startsWith('`url.parse()`')) return replaceUrlParse(input);
    return;
  },
};

export default builders;
