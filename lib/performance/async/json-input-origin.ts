// Evidence that JSON.parse receives text from a request, a file, or another outside source.
import { ts } from '../engine/compiler.js';
import { calleeName } from '../analysis/call-syntax.js';
import { isFunctionLikeDeclaration, parameterName } from '../request/request-handlers.js';
import { chainRoot } from '../request/request-inputs.js';
import { staticPropertyName, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import type {
  BindingElement,
  CallExpression,
  ElementAccessExpression,
  Expression,
  Identifier,
  Node,
  ParameterDeclaration,
  PropertyAccessExpression,
  SignatureDeclaration,
} from 'typescript';

/**
 * What kind of outside data a value is: a file next to the code, a read file, a call, the
 * environment, a request or a message.
 */
type OutsideInputKind = 'local-file' | 'file' | 'call' | 'env' | 'request' | 'message';

const REQUEST_MEMBERS = new Set(['body', 'query', 'params', 'headers', 'cookies', 'signedCookies']);
const REQUEST_DECORATORS = new Set(['Body', 'Query', 'Param', 'Headers']);
const REQUEST_OBJECT = /^req(?:uest)?$/;
const MESSAGE_ROOT = /msg|message|event|record|job|payload|delivery|envelope/i;
const MESSAGE_MEMBERS = new Set(['data', 'value', 'content', 'body']);
const READ_FILE = /^readFile(?:Sync)?$/;
const BROWSER_STORAGE = new Set(['localStorage', 'sessionStorage']);
const STRING_CONVERSIONS = new Set(['toString', 'trim', 'String']);
const MAX_ALIAS_DEPTH = 3;

function enclosingFunction(node: Node): SignatureDeclaration | undefined {
  return ts.findAncestor(node.parent, ts.isFunctionLike);
}

function functionBody(node: Node): Node {
  const owner = enclosingFunction(node);
  return (owner && isFunctionLikeDeclaration(owner) ? owner.body : undefined) ?? node.getSourceFile();
}

function forEachInScope(scope: Node, visit: (node: Node) => void): void {
  (function walk(node: Node): void {
    visit(node);
    ts.forEachChild(node, walk);
  })(scope);
}

// The value a local `const` was initialised with, so `const file = fs.createReadStream(p);
// file.pipe(res)` resolves.
function localInitializer(identifier: Identifier): Expression | undefined {
  const scope = functionBody(identifier);
  let found: Expression | undefined;
  forEachInScope(scope, (node: Node) => {
    if (found || !ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) return;
    if (node.name.text === identifier.text && node.initializer) found = node.initializer;
  });
  return found && ts.skipOuterExpressions(found);
}

function localDeclaration(identifier: Identifier): BindingElement | undefined {
  let found: BindingElement | undefined;
  forEachInScope(functionBody(identifier), (node: Node) => {
    if (!found && ts.isBindingElement(node) && ts.isIdentifier(node.name) && node.name.text === identifier.text)
      found = node;
  });
  return found;
}

function hasRequestDecorator(parameter: ParameterDeclaration): boolean {
  return !!parameter.modifiers?.some(
    (modifier) =>
      ts.isDecorator(modifier) &&
      ts.isCallExpression(modifier.expression) &&
      ts.isIdentifier(modifier.expression.expression) &&
      REQUEST_DECORATORS.has(modifier.expression.expression.text),
  );
}

function declaringParameter(identifier: Identifier): ParameterDeclaration | undefined {
  for (let scope = enclosingFunction(identifier); scope; scope = enclosingFunction(scope)) {
    const parameter = scope.parameters.find((item) => parameterName(item) === identifier.text);
    if (parameter) return parameter;
  }
}

function firstMember(access: PropertyAccessExpression | ElementAccessExpression): string | undefined {
  let current: PropertyAccessExpression | ElementAccessExpression = access;
  while (ts.isPropertyAccessExpression(current.expression) || ts.isElementAccessExpression(current.expression))
    current = current.expression;
  if (ts.isPropertyAccessExpression(current)) return current.name.text;
}

function isRequestRead(value: Expression): boolean {
  const root = chainRoot(value);
  if (!ts.isIdentifier(root)) return false;
  const parameter = declaringParameter(root);
  if (!parameter) return false;
  if (hasRequestDecorator(parameter)) return true;
  if (!ts.isPropertyAccessExpression(value) && !ts.isElementAccessExpression(value)) return false;
  const member = firstMember(value);
  return REQUEST_OBJECT.test(root.text) && member !== undefined && REQUEST_MEMBERS.has(member);
}

function isMessagePayload(value: Expression): boolean {
  if (!ts.isPropertyAccessExpression(value) || !MESSAGE_MEMBERS.has(value.name.text)) return false;
  const root = chainRoot(value);
  return ts.isIdentifier(root) && MESSAGE_ROOT.test(root.text);
}

function isOutsideCall(call: CallExpression): boolean {
  const callee = ts.skipOuterExpressions(call.expression);
  const name = calleeName(call) ?? '';
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const receiver = ts.skipOuterExpressions(callee.expression);
  if (name === 'getItem') return ts.isIdentifier(receiver) && BROWSER_STORAGE.has(receiver.text);
  // `await response.text()` on a fetch Response.
  return name === 'text' && call.arguments.length === 0 && ts.isAwaitExpression(call.parent);
}

// A file the tool ships next to its own code, such as `path.join(path.resolve(import.meta.dirname, '..'),
// 'package.json')`, is not outside input: it is as trustworthy as the code that reads it. Every
// other path part must be a literal, so
// `path.join(import.meta.dirname, 'uploads', name)` still counts as outside input.
function isBundledPath(node: Node, depth = 0): boolean {
  const value = ts.skipOuterExpressions(node);
  if (ts.isIdentifier(value)) {
    if (value.text === '__dirname' || value.text === 'import.meta.dirname') return true;
    const initializer = depth < MAX_ALIAS_DEPTH ? localInitializer(value) : undefined;
    return !!initializer && isBundledPath(initializer, depth + 1);
  }
  if (!ts.isCallExpression(value)) return false;
  const parts = value.arguments;
  return (
    parts.some((part) => isBundledPath(part, depth)) &&
    parts.every((part) => ts.isStringLiteralLike(part) || isBundledPath(part, depth))
  );
}

const PATH_BUILDERS = new Set(['join', 'resolve', 'normalize']);
const DIRECTORY_LISTINGS = new Set(['readdir', 'readdirSync']);

// `await readdir("fixed/folder")` or `readdirSync(...)`, with the folder itself project-local.
function isLocalDirectoryListing(node: Node, depth: number): boolean {
  let value = ts.skipOuterExpressions(node);
  while (ts.isAwaitExpression(value)) value = ts.skipOuterExpressions(value.expression);
  if (ts.isIdentifier(value) && depth < MAX_ALIAS_DEPTH) {
    const initializer = localInitializer(value);
    return !!initializer && isLocalDirectoryListing(initializer, depth + 1);
  }
  return (
    ts.isCallExpression(value) &&
    DIRECTORY_LISTINGS.has(calleeName(value) ?? '') &&
    !!value.arguments[0] &&
    isProjectLocalPath(value.arguments[0], depth)
  );
}

// A file name taken from the listing of a fixed folder: `files.map((name) => ...)` over
// `readdir("fixed/")`.
function isListedFileName(identifier: Identifier, depth: number): boolean {
  const parameter = declaringParameter(identifier);
  const callback = parameter?.parent;
  const call = callback?.parent;
  if (!callback || !call || !ts.isCallExpression(call) || call.arguments[0] !== callback) return false;
  if (callback.parameters[0] !== parameter || !ts.isPropertyAccessExpression(call.expression)) return false;
  return isLocalDirectoryListing(call.expression.expression, depth + 1);
}

// A path built only from literals, `import.meta.dirname`, `process.cwd()` and the file names of a fixed
// folder: it is read from the project's own disk, and no request can steer it.
function isProjectLocalPath(node: Node, depth = 0): boolean {
  const value = ts.skipOuterExpressions(node);
  if (
    ts.isStringLiteralLike(value) ||
    value.getText() === '__dirname' ||
    value.getText() === 'import.meta.dirname' ||
    value.getText() === 'process.cwd()'
  )
    return true;
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken)
    return isProjectLocalPath(value.left, depth) && isProjectLocalPath(value.right, depth);
  if (ts.isTemplateExpression(value))
    return value.templateSpans.every((span) => isProjectLocalPath(span.expression, depth));
  if (ts.isCallExpression(value))
    return (
      PATH_BUILDERS.has(calleeName(value) ?? '') && value.arguments.every((part) => isProjectLocalPath(part, depth))
    );
  if (!ts.isIdentifier(value) || depth >= MAX_ALIAS_DEPTH) return false;
  const initializer = localInitializer(value);
  if (initializer) return isProjectLocalPath(initializer, depth + 1);
  return isListedFileName(value, depth);
}

function isEnvRead(value: Node): boolean {
  const text = value.getText();
  return /^process\.env(?:\.|\[)/.test(text);
}

function outsideCallInput(call: CallExpression, depth: number): OutsideInputKind | undefined {
  const name = calleeName(call) ?? '';
  if (STRING_CONVERSIONS.has(name)) {
    const inner = ts.isPropertyAccessExpression(call.expression) ? call.expression.expression : call.arguments[0];
    return inner && outsideInput(inner, depth);
  }
  if (!READ_FILE.test(name)) return isOutsideCall(call) ? 'call' : undefined;
  const [file] = call.arguments;
  if (!file) return 'file';
  if (isBundledPath(file)) return;
  return isProjectLocalPath(file) ? 'local-file' : 'file';
}

// Which kind of outside input `value` is, following string conversions and local aliases.
function outsideInput(node: Expression, depth = 0): OutsideInputKind | undefined {
  const value = ts.skipOuterExpressions(node);
  if (ts.isAwaitExpression(value)) return outsideInput(value.expression, depth);
  if (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    return outsideInput(value.left, depth);
  if (ts.isCallExpression(value)) return outsideCallInput(value, depth);
  if (isEnvRead(value)) return 'env';
  if (isRequestRead(value)) return 'request';
  if (isMessagePayload(value)) return 'message';
  if (ts.isIdentifier(value) && depth < MAX_ALIAS_DEPTH) {
    const initializer = localInitializer(value);
    return initializer ? outsideInput(initializer, depth + 1) : destructuredRequestField(value, depth);
  }
}

// `const { raw } = req.body` and `const { body } = req`: a field taken from request input is request
// input. Other kinds stay out, because a field of a file's text or of an environment string is not
// the outside text itself.
function destructuredRequestField(identifier: Identifier, depth: number): OutsideInputKind | undefined {
  const element = localDeclaration(identifier);
  const pattern = element?.parent;
  const variable = pattern?.parent;
  if (!element || element.dotDotDotToken || !pattern || !ts.isObjectBindingPattern(pattern)) return;
  if (!variable || !ts.isVariableDeclaration(variable) || !variable.initializer) return;
  const source = unwrapExpression(variable.initializer);
  const field = element.propertyName ? staticPropertyName(element.propertyName) : identifier.text;
  if (ts.isIdentifier(source) && REQUEST_OBJECT.test(source.text) && declaringParameter(source))
    return field !== undefined && REQUEST_MEMBERS.has(field) ? 'request' : undefined;
  return outsideInput(source, depth + 1) === 'request' ? 'request' : undefined;
}

export {
  READ_FILE,
  STRING_CONVERSIONS,
  MAX_ALIAS_DEPTH,
  PATH_BUILDERS,
  enclosingFunction,
  functionBody,
  forEachInScope,
  localDeclaration,
  localInitializer,
  hasRequestDecorator,
  outsideInput,
};
export type { OutsideInputKind };
