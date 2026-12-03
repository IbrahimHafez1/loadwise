import { requireNative } from './native-runtime.js';
import type * as TypeScript from 'typescript';
import type {
  BindingElement,
  CaseOrDefaultClause,
  Expression,
  HasDecorators,
  HasModifiers,
  IterationStatement,
  Modifier,
  ModifierLike,
  Node,
  OmittedExpression,
  OptionalChain,
  ParameterPropertyDeclaration,
  SourceFile,
} from 'typescript';
import type { NativeNode } from '../types/native-typescript.js';
const ast = requireNative('typescript/ast');
const guards = requireNative('typescript/ast/is');
const { getCombinedModifierFlags } = requireNative('typescript/ast/utils');
const { ModifierFlags, ObjectFlags, SymbolFlags, TypeFlags } = requireNative('typescript/sync');

function findAncestor<Match extends Node>(
  node: Node | undefined,
  predicate: (candidate: Node) => candidate is Match,
): Match | undefined;
function findAncestor(node: Node | undefined, predicate: (candidate: Node) => boolean | 'quit'): Node | undefined;
function findAncestor(node: Node | undefined, predicate: (candidate: Node) => boolean | 'quit'): Node | undefined {
  for (let ancestor = node; ancestor; ancestor = ancestor.parent) {
    const verdict = predicate(ancestor);
    // As in TypeScript, 'quit' ends the walk without a match even though the string is truthy.
    if (verdict === 'quit') return;
    if (verdict) return ancestor;
  }
}

// A write to the length property cannot be replaced with a count. An assignment
// target can be nested inside a destructuring pattern or transparent wrapper.
function isAssignmentTarget(node: Node): boolean {
  for (let parent: Node | undefined = node.parent; parent; parent = node.parent) {
    if (guards.isBinaryExpression(parent)) {
      return parent.left === node && guards.isAssignmentOperator(parent.operatorToken.kind);
    }
    if (guards.isPrefixUnaryExpression(parent) || guards.isPostfixUnaryExpression(parent)) {
      return parent.operator === ast.SyntaxKind.PlusPlusToken || parent.operator === ast.SyntaxKind.MinusMinusToken;
    }
    if (guards.isForInStatement(parent) || guards.isForOfStatement(parent)) return parent.initializer === node;
    if (
      guards.isSpreadAssignment(parent) ||
      (guards.isPropertyAssignment(parent) && parent.initializer === node) ||
      (guards.isShorthandPropertyAssignment(parent) && parent.name === node)
    ) {
      node = parent.parent;
      continue;
    }
    if (
      !guards.isParenthesizedExpression(parent) &&
      !guards.isArrayLiteralExpression(parent) &&
      !guards.isNonNullExpression(parent) &&
      !guards.isSpreadElement(parent)
    )
      return false;
    node = parent;
  }
  return false;
}

// Decorators sit in the modifier list, as in TypeScript 5 and later.
function getDecorators(node: HasDecorators) {
  const decorators = node.modifiers?.filter(guards.isDecorator);
  return decorators?.length ? decorators : undefined;
}

function isCaseOrDefaultClause(node: Node): node is CaseOrDefaultClause {
  return guards.isCaseClause(node) || guards.isDefaultClause(node);
}

function hasStatement(node: Node): node is Node & { statement: Node } {
  return 'statement' in node;
}

function isIterationStatement(node: Node, lookInLabeledStatement: boolean): node is IterationStatement {
  if (
    node.kind === ast.SyntaxKind.ForStatement ||
    guards.isForInStatement(node) ||
    guards.isForOfStatement(node) ||
    node.kind === ast.SyntaxKind.WhileStatement ||
    node.kind === ast.SyntaxKind.DoStatement
  ) {
    return true;
  }
  return (
    lookInLabeledStatement &&
    node.kind === ast.SyntaxKind.LabeledStatement &&
    hasStatement(node) &&
    isIterationStatement(node.statement, true)
  );
}

function isParameterPropertyDeclaration(node: Node, parent: Node): node is ParameterPropertyDeclaration {
  return (
    guards.isParameterDeclaration(node) &&
    parent.kind === ast.SyntaxKind.Constructor &&
    Boolean(getCombinedModifierFlags(node) & ModifierFlags.ParameterPropertyModifier)
  );
}

// Any native node that carries a modifier list can have modifiers; the rest read as having none.
function canHaveModifiers(node: Node): node is HasModifiers {
  return 'modifiers' in node;
}

function isModifier(candidate: ModifierLike): candidate is Modifier {
  return !guards.isDecorator(candidate);
}

function getModifiers(node: HasModifiers): readonly Modifier[] | undefined {
  const modifiers: Modifier[] = [];
  for (const candidate of node.modifiers ?? []) {
    if (isModifier(candidate)) modifiers.push(candidate);
  }
  return modifiers.length ? modifiers : undefined;
}

function canHaveDecorators(node: Node): node is HasDecorators {
  return (
    guards.isParameterDeclaration(node) ||
    guards.isPropertyDeclaration(node) ||
    guards.isMethodDeclaration(node) ||
    guards.isGetAccessorDeclaration(node) ||
    guards.isSetAccessorDeclaration(node) ||
    guards.isClassDeclaration(node) ||
    guards.isClassExpression(node)
  );
}

function isNativeNode(node: Node): node is NativeNode {
  return 'forEachChild' in node;
}

function forEachChildOf<Result>(node: Node, visit: (child: Node) => Result | undefined): Result | undefined {
  if (!isNativeNode(node)) throw new Error('Expected a node produced by the native compiler.');
  return node.forEachChild(visit);
}

const leadingTriviaPattern = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/;
const typeTagPattern = /@type\s*\{/;

function sourceTextOf(node: Node): string {
  let root = node;
  while (root.parent) root = root.parent;
  return 'text' in root && typeof root.text === 'string' ? root.text : '';
}

// The native tree drops JSDoc, so a JavaScript type annotation is recovered from the comments before the node.
function leadingCommentText(node: Node): string {
  return leadingTriviaPattern.exec(sourceTextOf(node).slice(node.pos))?.[0] ?? '';
}

// A JSDoc cast `/** @type {T} */ (value)` annotates the parenthesised node itself, so that node is not peeled.
function skipParentheses(node: Expression, excludeJSDocTypeAssertions?: boolean): Expression {
  let current = node;
  while (guards.isParenthesizedExpression(current)) {
    if (excludeJSDocTypeAssertions && typeTagPattern.test(leadingCommentText(current))) break;
    current = current.expression;
  }
  return current;
}

// A variable's `@type` tag sits before its statement, not before the declaration.
function jsDocTypeOwner(node: Node): Node {
  const list = node.parent;
  const isListed =
    node.kind === ast.SyntaxKind.VariableDeclaration && list?.kind === ast.SyntaxKind.VariableDeclarationList;
  return isListed && list.parent ? list.parent : node;
}

// Only truthiness is read from the result: whether the node carries an `@type {T}` annotation.
function getJSDocType(node: Node): TypeScript.TypeNode | undefined {
  const annotated = typeTagPattern.test(leadingCommentText(jsDocTypeOwner(node)));
  // oxlint-disable-next-line typescript/consistent-type-assertions -- a presence marker stands in for the dropped type node
  return annotated ? (node as TypeScript.TypeNode) : undefined;
}

// A function expression or arrow takes its JSDoc from the declaration, assignment, property or export around it.
const transparentJSDocHosts = new Set<number>([
  ast.SyntaxKind.ParenthesizedExpression,
  ast.SyntaxKind.VariableDeclaration,
  ast.SyntaxKind.PropertyAssignment,
  ast.SyntaxKind.PropertyDeclaration,
  ast.SyntaxKind.BinaryExpression,
  ast.SyntaxKind.ExpressionStatement,
  ast.SyntaxKind.ExportAssignment,
  ast.SyntaxKind.ReturnStatement,
]);

function functionJSDocText(owner: Node): string {
  const isExpression = owner.kind === ast.SyntaxKind.FunctionExpression || owner.kind === ast.SyntaxKind.ArrowFunction;
  let text = leadingCommentText(owner);
  if (!isExpression) return text;
  for (let host = owner.parent; host && transparentJSDocHosts.has(host.kind); host = host.parent) {
    text += leadingCommentText(jsDocTypeOwner(host));
  }
  return text;
}

interface ParamTag {
  name: string | undefined;
  typed: boolean;
}

// Index of the brace closing the one at the start of the text, or -1 when it never closes.
function closingBraceIndex(text: string): number {
  let depth = 0;
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '{') depth++;
    if (text[index] === '}' && --depth === 0) return index;
  }
  return -1;
}

// Every `@param` tag keeps its position; whether it carries a `{type}` expression is read separately.
function parseParamTags(jsDocText: string): ParamTag[] {
  const tags: ParamTag[] = [];
  for (const segment of jsDocText.split(/@param\b/).slice(1)) {
    let rest = segment.trimStart();
    let typed = false;
    if (rest.startsWith('{')) {
      const close = closingBraceIndex(rest);
      typed = close !== -1;
      rest = close === -1 ? '' : rest.slice(close + 1);
    }
    const name = /^\s*\[?([\w$.]+)/.exec(rest)?.[1];
    if (name?.includes('.')) continue;
    tags.push({ name, typed });
  }
  return tags;
}

function parameterIdentifierName(parameter: Node): string | undefined {
  const parameterName = 'name' in parameter ? parameter.name : undefined;
  if (typeof parameterName !== 'object' || parameterName === null) return undefined;
  const isIdentifier = 'kind' in parameterName && parameterName.kind === ast.SyntaxKind.Identifier;
  return isIdentifier && 'text' in parameterName && typeof parameterName.text === 'string'
    ? parameterName.text
    : undefined;
}

function isBindingPatternParameter(parameter: Node): boolean {
  const parameterName = 'name' in parameter ? parameter.name : undefined;
  return (
    typeof parameterName === 'object' &&
    parameterName !== null &&
    'kind' in parameterName &&
    (parameterName.kind === ast.SyntaxKind.ObjectBindingPattern ||
      parameterName.kind === ast.SyntaxKind.ArrayBindingPattern)
  );
}

// Once a function's JSDoc types at least one parameter, anything that cannot be matched with confidence
// (missing name, count mismatch) counts as annotated, so unusual JSDoc layouts err toward quiet.
function isParameterAnnotated(parameter: Node, owner: Node, tags: readonly ParamTag[]): boolean {
  if (!tags.some((tag) => tag.typed)) return false;
  if (isBindingPatternParameter(parameter)) {
    const parameters: readonly Node[] =
      'parameters' in owner && Array.isArray(owner.parameters) ? owner.parameters : [];
    const position = parameters.indexOf(parameter);
    if (position === -1 || position >= tags.length) return true;
    return tags[position].typed;
  }
  const name = parameterIdentifierName(parameter);
  const tag = name === undefined ? undefined : tags.find((candidate) => candidate.name === name);
  return tag === undefined ? true : tag.typed;
}

// Likewise, a `@param {T} name` tag in the comment before the function. As in TypeScript, an identifier
// parameter matches by name and a binding pattern matches the `@param` tag at its position.
function getJSDocParameterTags(parameter: Node): readonly TypeScript.JSDocParameterTag[] {
  const owner = parameter.parent;
  if (!owner || parameter.kind !== ast.SyntaxKind.Parameter) return [];
  const tags = parseParamTags(functionJSDocText(owner));
  if (!isParameterAnnotated(parameter, owner, tags)) return [];
  const presenceTag: unknown = { typeExpression: parameter };
  return isParameterTag(presenceTag) ? [presenceTag] : [];
}

// The rules read only whether a tag carries a type expression, so a marker with that field stands in for the tag.
function isParameterTag(value: unknown): value is TypeScript.JSDocParameterTag {
  return typeof value === 'object' && value !== null && 'typeExpression' in value;
}

const nativeSyntax: Partial<typeof TypeScript> = {
  ...ast,
  ...guards,
  ModifierFlags,
  ObjectFlags,
  SymbolFlags,
  TypeFlags,
  getCombinedModifierFlags,
  // A skipped array binding slot is a nameless BindingElement in the native tree.
  isOmittedExpression: (node: Node): node is OmittedExpression =>
    guards.isOmittedExpression(node) || (guards.isBindingElement(node) && !node.name),
  isBindingElement: (node: Node): node is BindingElement => guards.isBindingElement(node) && Boolean(node.name),
  isFunctionLike: guards.isFunctionLikeDeclaration,
  isClassLike: guards.isClassLikeDeclaration,
  isParameter: guards.isParameterDeclaration,
  isStringLiteralLike: guards.isStringLiteralLikeNode,
  isOptionalChain: (node: Node): node is OptionalChain => Boolean(node.flags & ast.NodeFlags.OptionalChain),
  forEachChild: <Result>(node: Node, visit: (child: Node) => Result | undefined): Result | undefined =>
    forEachChildOf(node, visit),
  findAncestor,
  isAssignmentTarget,
  isTypeAssertionExpression: guards.isTypeAssertion,
  isPropertySignature: guards.isPropertySignatureDeclaration,
  isMethodSignature: guards.isMethodSignatureDeclaration,
  isCaseOrDefaultClause,
  isIterationStatement,
  isParameterPropertyDeclaration,
  getModeForUsageLocation: (file: SourceFile) => file.impliedNodeFormat,
  skipParentheses,
  getJSDocType,
  getJSDocParameterTags,
  getDecorators,
  canHaveDecorators,
  getModifiers,
  canHaveModifiers,
};

// The native syntax stands in for the `typescript` module wherever the rules call `loadSyntax()`;
// it implements the subset of that module the rules use.
// The rules read only that subset, so this one assertion widens the partial module to the full type.
// oxlint-disable-next-line typescript/consistent-type-assertions -- the object is a deliberate partial of the compiler module
export default nativeSyntax as typeof TypeScript;
