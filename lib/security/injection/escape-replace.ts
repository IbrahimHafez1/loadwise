// `escape-replace-incomplete`: a hand-written escape that leaves some input unescaped. Either
// `replace` with a string or non-global regex pattern escapes only the first match, or a delimiter is
// escaped with a backslash while backslashes themselves are not, so an input `\|` becomes `\\|`
// and the `|` is bare again.
import { ts, isDefaultLibrary } from '../../performance/engine/compiler.js';
import { staticMemberName, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import { declarationsOf, declaredInDefaultLibrary } from '../exposure/frontend-security.js';
import type { CallExpression, Expression, Identifier, Node } from 'typescript';
import type { SecurityRuleContext } from '../../shared/types.js';

const ruleId = 'escape-replace-incomplete';
const REPLACE_METHODS = new Set(['replace', 'replaceAll']);
const BACKSLASH = '\\';
// Characters that markup, string literals, shells, Markdown tables and URLs give a meaning.
const ESCAPE_RELEVANT = new Set(['<', '>', '&', '"', "'", '`', BACKSLASH, '|', '%', '\n']);
const NAMED_ENTITIES = new Map([
  ['lt', '<'],
  ['gt', '>'],
  ['amp', '&'],
  ['quot', '"'],
  ['apos', "'"],
]);
const REGEX_SYNTAX = new Set('\\^$.|?*+()[]{}/');
const ESCAPED_LETTERS = new Map([
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
]);
const ENTITY_PATTERN = /^&(?:#x([\da-f]+)|#(\d+)|([a-z]+));$/i;
const PERCENT_PATTERN = /^%([\da-f]{2})$/i;
const MAX_DEPTH = 8;
// Global functions whose result never contains a backslash.
const BACKSLASH_FREE_RESULTS = new Set(['encodeURIComponent', 'encodeURI', 'escape', 'btoa']);

// What a pattern argument matches: one character or a class of them, and whether every match is
// replaced. Undefined for any other pattern.
interface Pattern {
  characters: ReadonlySet<string>;
  global: boolean;
}

// `\|` is `|`, `\n` a newline; undefined for class escapes such as `\d` and code escapes such as `\x7c`.
function regexEscape(character: string): string | undefined {
  if (ESCAPED_LETTERS.has(character)) return ESCAPED_LETTERS.get(character);
  return /^[^\da-z]$/i.test(character) ? character : undefined;
}

// `["'|]`: the characters of a class without ranges or negation.
function classCharacters(body: string): Set<string> | undefined {
  const characters = new Set<string>();
  const parts = Array.from(body.slice(1, -1));
  if (parts.length === 0 || parts[0] === '^') return;
  for (let index = 0; index < parts.length; index++) {
    let character: string | undefined = parts[index];
    if (character === BACKSLASH) character = regexEscape(parts[++index] ?? '');
    else if (character === '[' || character === ']' || (character === '-' && index > 0 && index < parts.length - 1))
      return;
    if (character === undefined) return;
    characters.add(character);
  }
  return characters;
}

function regexCharacters(body: string): Set<string> | undefined {
  if (body.startsWith('[') && body.endsWith(']')) return classCharacters(body);
  const parts = [...body];
  if (parts.length === 1) return REGEX_SYNTAX.has(body) ? undefined : new Set(parts);
  const escaped = parts.length === 2 && parts[0] === BACKSLASH ? regexEscape(parts[1]) : undefined;
  return escaped === undefined ? undefined : new Set([escaped]);
}

// A literal argument, or the initializer of the `const` it names.
function constantValue(argument: Expression, context: SecurityRuleContext): Expression {
  const value = unwrapExpression(argument);
  if (!ts.isIdentifier(value)) return value;
  const declaration = declarationsOf(value, context)[0];
  if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer) return value;
  const isConstant =
    ts.isVariableDeclarationList(declaration.parent) && (declaration.parent.flags & ts.NodeFlags.Const) !== 0;
  return isConstant ? unwrapExpression(declaration.initializer) : value;
}

function patternOf(argument: Expression, context: SecurityRuleContext): Pattern | undefined {
  const pattern = constantValue(argument, context);
  if (ts.isStringLiteralLike(pattern)) {
    const parts = [...pattern.text];
    return parts.length === 1 ? { characters: new Set(parts), global: false } : undefined;
  }
  if (!ts.isRegularExpressionLiteral(pattern)) return;
  const end = pattern.text.lastIndexOf('/');
  const flags = pattern.text.slice(end + 1);
  const characters = flags.includes('y') ? undefined : regexCharacters(pattern.text.slice(1, end));
  return characters && { characters, global: flags.includes('g') };
}

// `&lt;`, `&#60;` or `&#x3c;` for `<`.
function isEntityFor(character: string, replacement: string) {
  const match = ENTITY_PATTERN.exec(replacement);
  if (!match) return false;
  const [, hex, decimal, name] = match;
  if (name !== undefined) return NAMED_ENTITIES.get(name.toLowerCase()) === character;
  const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
  return code === character.codePointAt(0);
}

function isPercentFor(character: string, replacement: string) {
  const match = PERCENT_PATTERN.exec(replacement);
  return match !== null && Number.parseInt(match[1], 16) === character.codePointAt(0);
}

function isBackslashFor(character: string, replacement: string) {
  return replacement === BACKSLASH + character || (character === '\n' && replacement === '\\n');
}

function isEscapedForm(character: string, replacement: string) {
  const text = replacement.replaceAll('$&', character);
  return isBackslashFor(character, text) || isEntityFor(character, text) || isPercentFor(character, text);
}

// The callee name of `s.replace(...)`, `s?.replace(...)` or `s['replace'](...)`.
function methodName(call: CallExpression): { name: string; nameNode: Node; receiver: Expression } | undefined {
  const callee = unwrapExpression(call.expression);
  if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return;
  const name = staticMemberName(callee);
  const nameNode = ts.isPropertyAccessExpression(callee) ? callee.name : callee.argumentExpression;
  return name === undefined ? undefined : { name, nameNode, receiver: callee.expression };
}

// The method resolves to `String.prototype.replace`: a project class with its own `replace` and an
// untyped receiver do not.
function isStringMethod(nameNode: Node, context: SecurityRuleContext) {
  const declarations = declarationsOf(nameNode, context);
  return (
    declarations.length > 0 &&
    declarations.every(
      (declaration) =>
        isDefaultLibrary(context.checker, declaration.getSourceFile()) &&
        ts.isInterfaceDeclaration(declaration.parent) &&
        declaration.parent.name.text === 'String',
    )
  );
}

// A pattern that is not a literal may match backslashes.
function matchesBackslash(argument: Expression | undefined, context: SecurityRuleContext) {
  if (!argument) return false;
  const pattern = constantValue(argument, context);
  if (ts.isStringLiteralLike(pattern)) return pattern.text.includes(BACKSLASH);
  return !ts.isRegularExpressionLiteral(pattern) || pattern.text.includes(BACKSLASH + BACKSLASH);
}

// `replace(/\\/g, ...)`, `replaceAll('\\', ...)` or `split('\\')`, whatever the receiver.
function escapesBackslash(node: Node, context: SecurityRuleContext) {
  if (!ts.isCallExpression(node)) return false;
  const method = methodName(node)?.name;
  return (
    method !== undefined &&
    (REPLACE_METHODS.has(method) || method === 'split') &&
    matchesBackslash(node.arguments[0], context)
  );
}

interface ChainWalk {
  context: SecurityRuleContext;
  // The text of each variable or property the value is read from.
  roots: Set<string>;
  seen: Set<Node>;
}

// A call into project code is opaque and counts as escaped; a library call passes on its input.
function escapedByCall(call: CallExpression, walk: ChainWalk, next: (part: Expression) => boolean): boolean {
  if (escapesBackslash(call, walk.context)) return true;
  const callee = unwrapExpression(call.expression);
  const nameNode = ts.isIdentifier(callee) ? callee : methodName(call)?.nameNode;
  if (!nameNode || !declaredInDefaultLibrary(nameNode, walk.context)) return true;
  if (ts.isIdentifier(callee) && BACKSLASH_FREE_RESULTS.has(callee.text)) return true;
  const input = ts.isIdentifier(callee) ? call.arguments[0] : methodName(call)?.receiver;
  return input !== undefined && next(input);
}

function escapedInInitializer(variable: Identifier, walk: ChainWalk, next: (part: Expression) => boolean): boolean {
  walk.roots.add(variable.text);
  const declaration = declarationsOf(variable, walk.context)[0];
  if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.initializer) return false;
  if (walk.seen.has(declaration)) return false;
  walk.seen.add(declaration);
  return next(declaration.initializer);
}

// Whether the value may already have its backslashes escaped: by a call earlier in its chain or in
// the initializer of a variable it reads.
function escapedInChain(expression: Expression, walk: ChainWalk, depth: number): boolean {
  const value = unwrapExpression(expression);
  if (depth > MAX_DEPTH) return true;
  const next = (part: Expression) => escapedInChain(part, walk, depth + 1);
  if (ts.isCallExpression(value)) return escapedByCall(value, walk, next);
  if (ts.isIdentifier(value)) return escapedInInitializer(value, walk, next);
  if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
    walk.roots.add(value.getText(walk.context.sourceFile));
    return false;
  }
  if (ts.isTemplateExpression(value)) return value.templateSpans.some((span) => next(span.expression));
  if (ts.isBinaryExpression(value)) return next(value.left) || next(value.right);
  if (ts.isConditionalExpression(value)) return next(value.whenTrue) || next(value.whenFalse);
  return false;
}

// The variable or property a chain such as `s.trim().replace(...)` starts from.
function chainRoot(call: CallExpression, context: SecurityRuleContext): string | undefined {
  let value: Expression = call;
  while (ts.isCallExpression(value)) {
    const callee = unwrapExpression(value.expression);
    const input = ts.isIdentifier(callee) ? value.arguments[0] : methodName(value)?.receiver;
    if (!input) return;
    value = unwrapExpression(input);
  }
  const isReference =
    ts.isIdentifier(value) || ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value);
  return isReference ? value.getText(context.sourceFile) : undefined;
}

// The variable or property `const x = ...` or `x = ...` stores a chain's result in.
function assignedTarget(call: CallExpression, context: SecurityRuleContext): string | undefined {
  let outer: Node = call;
  while (
    ts.isParenthesizedExpression(outer.parent) ||
    (ts.isPropertyAccessExpression(outer.parent) && ts.isCallExpression(outer.parent.parent)) ||
    (ts.isCallExpression(outer.parent) && outer.parent.expression !== outer)
  )
    outer = ts.isPropertyAccessExpression(outer.parent) ? outer.parent.parent : outer.parent;
  const parent = outer.parent;
  if (ts.isVariableDeclaration(parent) && parent.initializer === outer && ts.isIdentifier(parent.name))
    return parent.name.text;
  const assigns =
    ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === outer;
  return assigns ? parent.left.getText(context.sourceFile) : undefined;
}

function enclosingBody(node: Node): Node {
  let current = node.parent;
  while (current && !ts.isFunctionLike(current) && !ts.isSourceFile(current)) current = current.parent;
  return current ?? node.getSourceFile();
}

// `s = s.replace(/\\/g, '\\\\')` or `out = input.replaceAll('\\', '\\\\')` earlier in the function,
// on a variable or property the escaped value is read from.
function escapedEarlierInFunction(call: CallExpression, roots: ReadonlySet<string>, context: SecurityRuleContext) {
  const start = call.getStart(context.sourceFile);
  let found = false;
  const visit = (node: Node) => {
    if (found || node.pos >= start) return;
    if (ts.isCallExpression(node) && node.end <= start && escapesBackslash(node, context)) {
      const touched = [chainRoot(node, context), assignedTarget(node, context)];
      found = touched.some((text) => text !== undefined && roots.has(text));
    }
    ts.forEachChild(node, visit);
  };
  visit(enclosingBody(call));
  return found;
}

function firstOnlyMessage(patternText: string) {
  return `This \`replace(${patternText}, ...)\` escapes only the first match and leaves every later one unescaped (incomplete escaping). Use \`replaceAll\` or a regex with the \`g\` flag.`;
}

function unescapedBackslashMessage(character: string) {
  const escaped = BACKSLASH + character;
  return `This escapes \`${character}\` with a backslash but leaves backslashes unescaped, so an input \`${escaped}\` becomes \`${BACKSLASH}${escaped}\` and the \`${character}\` is bare again (incomplete escaping). Escape backslashes first with \`.replaceAll('\\\\', '\\\\\\\\')\`, or use the format's own escaping function.`;
}

// The delimiter a backslash escape covers: `|` for `replaceAll('|', '\\|')` and for
// `replace(/["|]/g, '\\$&')`.
function backslashEscapedCharacter(pattern: Pattern, replacement: string) {
  if (pattern.characters.has(BACKSLASH) || pattern.characters.has('\n')) return;
  if (pattern.characters.size === 1) {
    const [character] = pattern.characters;
    return isBackslashFor(character, replacement.replaceAll('$&', character)) ? character : undefined;
  }
  if (replacement !== '\\$&') return;
  return [...pattern.characters].find((character) => ESCAPE_RELEVANT.has(character));
}

function checkEscapeReplace(call: CallExpression, context: SecurityRuleContext) {
  const method = methodName(call);
  if (!method || !REPLACE_METHODS.has(method.name) || call.arguments.length !== 2) return;
  const [patternArgument, replacementArgument] = call.arguments;
  const replacementNode = constantValue(replacementArgument, context);
  if (!ts.isStringLiteralLike(replacementNode)) return;
  const pattern = patternOf(patternArgument, context);
  if (!pattern || !isStringMethod(method.nameNode, context)) return;
  const replacement = replacementNode.text;
  const replacesAll = method.name === 'replaceAll' || pattern.global;
  if (!replacesAll) {
    if (pattern.characters.size !== 1) return;
    const [character] = pattern.characters;
    if (ESCAPE_RELEVANT.has(character) && isEscapedForm(character, replacement))
      context.report(method.nameNode, ruleId, firstOnlyMessage(patternArgument.getText(context.sourceFile)));
    return;
  }
  const character = backslashEscapedCharacter(pattern, replacement);
  if (character === undefined || !ESCAPE_RELEVANT.has(character)) return;
  const walk: ChainWalk = { context, roots: new Set(), seen: new Set() };
  if (escapedInChain(method.receiver, walk, 0) || escapedEarlierInFunction(call, walk.roots, context)) return;
  context.report(method.nameNode, ruleId, unescapedBackslashMessage(character));
}

export { checkEscapeReplace };
