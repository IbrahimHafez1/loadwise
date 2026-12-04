// Request-input tracing shared by the page-size and offset rules: walks a computed value back to
// the request fields it reads and decides whether a cap is visible.
import { ts } from '../engine/compiler.js';
import { propertyName, symbolDeclarations } from '../schema/ts-helpers.js';
import { parameterName } from './request-handlers.js';
import type {
  BinaryExpression,
  BindingElement,
  BindingName,
  BindingPattern,
  CallExpression,
  Expression,
  Identifier,
  Node,
  OmittedExpression,
  ParameterDeclaration,
  PropertyAccessExpression,
  VariableDeclaration,
} from 'typescript';
import type { PerformanceRuleContext } from '../../shared/types.js';
import type { FunctionWithBody } from '../../shared/types/function-summaries.js';
import type { InputSource, InputSourceOf } from '../types/request-input.js';

/** Whether a schema text caps a field, and whether the schema names the field at all. */
interface SchemaFieldInfo {
  capped: boolean;
  named: boolean;
}

type BoundStatus = 'bounded' | 'unbounded' | 'unknown';

const MAX_ALIAS_DEPTH = 4;
const MAX_SCHEMA_DEPTH = 3;
// A comparison against a literal this small is a lower-bound check such as `page < 1`.
const LOWER_BOUND_LITERAL = 1;
const REQUEST_PARAMETER_DECORATORS = new Set(['Query', 'Body', 'Param']);
const REQUEST_INPUT_MEMBERS = new Set(['query', 'body', 'params']);
const TRPC_INPUT = 'input';
const REQUEST_PARAMETER = /^req(?:uest)?$/;
const VALIDATOR_METHODS = new Set(['parse', 'safeParse', 'parseAsync', 'safeParseAsync', 'validate', 'validateSync']);
const VALUE_PRESERVING_FUNCTIONS = new Set(['Number', 'parseInt', 'parseFloat']);
const VALUE_PRESERVING_MATH = new Set(['max', 'floor', 'ceil', 'round', 'trunc', 'abs']);
const CLAMP_NAME = /clamp|Math\.min/i;
// Validation text that caps a numeric field: zod, joi, yup and class-validator.
const MAX_CONSTRAINT = /\.(?:max|lte|lt|maximum|less)\(|@Max\(|\.between\(|@Clamp/;
function isArithmeticOperator(kind: number): boolean {
  return (
    kind === ts.SyntaxKind.PlusToken ||
    kind === ts.SyntaxKind.MinusToken ||
    kind === ts.SyntaxKind.AsteriskToken ||
    kind === ts.SyntaxKind.SlashToken ||
    kind === ts.SyntaxKind.PercentToken ||
    kind === ts.SyntaxKind.BarBarToken ||
    kind === ts.SyntaxKind.QuestionQuestionToken ||
    kind === ts.SyntaxKind.AmpersandAmpersandToken
  );
}
function isUpperBoundOperator(kind: number): boolean {
  return kind === ts.SyntaxKind.GreaterThanToken || kind === ts.SyntaxKind.GreaterThanEqualsToken;
}
function isLowerBoundOperator(kind: number): boolean {
  return kind === ts.SyntaxKind.LessThanToken || kind === ts.SyntaxKind.LessThanEqualsToken;
}

function chainRoot(node: Node) {
  let current = ts.skipOuterExpressions(node);
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
    current = ts.skipOuterExpressions(current.expression);
  }
  return current;
}

function leafName(node: Node): string | undefined {
  const value = ts.skipOuterExpressions(node);
  if (ts.isPropertyAccessExpression(value)) return value.name.text;
  if (ts.isElementAccessExpression(value) && ts.isStringLiteralLike(value.argumentExpression)) {
    return value.argumentExpression.text;
  }
  if (ts.isIdentifier(value)) return value.text;
}

function bindingFieldName(element: BindingElement): string | undefined {
  const name = element.propertyName ?? element.name;
  return ts.isIdentifier(name) ? name.text : undefined;
}

function declaredNames(name: BindingName): Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  const elements: readonly (BindingElement | OmittedExpression)[] = name.elements;
  return elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : declaredNames(element.name)));
}

function parameterDeclaring(scope: FunctionWithBody, identifier: Identifier): ParameterDeclaration | undefined {
  return scope.parameters.find((parameter) =>
    declaredNames(parameter.name).some((name) => name.text === identifier.text),
  );
}

function localDeclarations(scope: FunctionWithBody, name: string): VariableDeclaration[] {
  const found: VariableDeclaration[] = [];
  (function visit(node: Node): void {
    if (ts.isVariableDeclaration(node) && declaredNames(node.name).some((declared) => declared.text === name)) {
      found.push(node);
    }
    if (node === scope.body || !ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  })(scope.body);
  return found;
}

function bindingElementFor(declaration: VariableDeclaration, name: string): BindingElement | undefined {
  if (ts.isIdentifier(declaration.name)) return;
  return (function find(pattern: BindingPattern): BindingElement | undefined {
    const elements: readonly (BindingElement | OmittedExpression)[] = pattern.elements;
    for (const element of elements) {
      if (ts.isOmittedExpression(element)) continue;
      if (ts.isIdentifier(element.name) && element.name.text === name) return element;
      const nested = ts.isIdentifier(element.name) ? undefined : find(element.name);
      if (nested) return nested;
    }
  })(declaration.name);
}

// A variable that is reassigned through a clamp is bounded wherever it is read.
function isClampedByReassignment(scope: FunctionWithBody, name: string): boolean {
  let clamped = false;
  (function visit(node: Node): void {
    const isAssignment =
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left);
    if (isAssignment && node.left.text === name && CLAMP_NAME.test(node.right.getText())) clamped = true;
    ts.forEachChild(node, visit);
  })(scope.body);
  return clamped;
}

// Walks the value an offset is computed from back to the function inputs it reads.
// `sourceOf(parameter, node)` says whether reading `node` off that parameter counts as an input;
// Math.min and clamp calls cut the walk, since what they wrap is bounded.
function traceInputs<Extra extends object = object>(
  value: Node,
  scope: FunctionWithBody,
  sourceOf: InputSourceOf<Extra>,
): (InputSource & Extra)[] {
  const sources: (InputSource & Extra)[] = [];
  function visitReference(
    node: Node,
    depth: number,
    fieldName?: string,
    schema?: Expression,
    aliases: readonly string[] = [],
  ): void {
    const root = chainRoot(node);
    if (!ts.isIdentifier(root)) return;
    const name = fieldName ?? leafName(node);
    const nextAliases = [...aliases, root.text, ...(name ? [name] : [])];
    const parameter = parameterDeclaring(scope, root);
    if (parameter) {
      const source = sourceOf(parameter, node);
      if (source) {
        const names = [...new Set(nextAliases)];
        sources.push({ ...source, name, names, node, schema: schema ?? source.schema });
      }
      return;
    }
    if (depth >= MAX_ALIAS_DEPTH || isClampedByReassignment(scope, root.text)) return;
    for (const declaration of localDeclarations(scope, root.text)) {
      if (!declaration.initializer) continue;
      const element = bindingElementFor(declaration, root.text);
      visit(declaration.initializer, depth + 1, element ? bindingFieldName(element) : name, schema, nextAliases);
    }
  }
  function visitCall(
    node: CallExpression,
    depth: number,
    fieldName?: string,
    schema?: Expression,
    aliases: readonly string[] = [],
  ): void {
    const callee = ts.skipOuterExpressions(node.expression);
    const text = callee.getText();
    if (CLAMP_NAME.test(text)) return;
    const isValidator = ts.isPropertyAccessExpression(callee) && VALIDATOR_METHODS.has(callee.name.text);
    const preservesValue =
      VALUE_PRESERVING_FUNCTIONS.has(text) ||
      (ts.isPropertyAccessExpression(callee) &&
        callee.expression.getText() === 'Math' &&
        VALUE_PRESERVING_MATH.has(callee.name.text));
    if (!isValidator && !preservesValue) return;
    const argumentSchema = isValidator ? callee.expression : schema;
    for (const argument of node.arguments) visit(argument, depth, fieldName, argumentSchema, aliases);
  }
  function visit(
    node: Node,
    depth: number,
    fieldName?: string,
    schema?: Expression,
    aliases: readonly string[] = [],
  ): void {
    const current = ts.skipOuterExpressions(node);
    if (ts.isIdentifier(current) || ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
      visitReference(current, depth, fieldName, schema, aliases);
    } else if (ts.isAwaitExpression(current)) {
      visit(current.expression, depth, fieldName, schema, aliases);
    } else if (ts.isCallExpression(current)) {
      visitCall(current, depth, fieldName, schema, aliases);
    } else if (ts.isBinaryExpression(current) && isArithmeticOperator(current.operatorToken.kind)) {
      visit(current.left, depth, fieldName, schema, aliases);
      visit(current.right, depth, fieldName, schema, aliases);
    } else if (ts.isPrefixUnaryExpression(current)) {
      visit(current.operand, depth, fieldName, schema, aliases);
    } else if (ts.isConditionalExpression(current)) {
      visit(current.whenTrue, depth, fieldName, schema, aliases);
      visit(current.whenFalse, depth, fieldName, schema, aliases);
    }
  }
  visit(value, 0);
  return sources;
}

function isLowerBoundLiteral(node: Node): boolean {
  const value = ts.skipOuterExpressions(node);
  return ts.isNumericLiteral(value) && Number(value.text) <= LOWER_BOUND_LITERAL;
}

function isNumericAllowlistCheck(node: Node, nameSet: ReadonlySet<string>): boolean {
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) return false;
  const callee = ts.skipOuterExpressions(node.expression);
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'includes') return false;
  const receiver = ts.skipOuterExpressions(callee.expression);
  if (!ts.isArrayLiteralExpression(receiver) || !receiver.elements.length) return false;
  if (!receiver.elements.every((el) => ts.isNumericLiteral(ts.skipOuterExpressions(el)))) return false;
  const subjectName = leafName(node.arguments[0]);
  return subjectName !== undefined && nameSet.has(subjectName);
}

function hasUpperBoundComparison(node: BinaryExpression, nameSet: ReadonlySet<string>): boolean {
  const operator = node.operatorToken.kind;
  if (!isUpperBoundOperator(operator) && !isLowerBoundOperator(operator)) return false;
  return [
    [node.left, node.right],
    [node.right, node.left],
  ].some(([subject, limit]) => {
    const subjectName = leafName(subject);
    return subjectName !== undefined && nameSet.has(subjectName) && !isLowerBoundLiteral(limit);
  });
}

// `if (page > MAX_PAGE) ...`, `page <= 100`, or `[10, 25, 50].includes(page)`: the field is
// compared against an upper limit somewhere.
function isComparedToUpperLimit(scope: FunctionWithBody, names: readonly string[]): boolean {
  const nameSet = new Set(names);
  if (!nameSet.size) return false;
  let compared = false;
  (function visit(node: Node): void {
    if (compared) return;
    if (ts.isBinaryExpression(node) && hasUpperBoundComparison(node, nameSet)) compared = true;
    else if (isNumericAllowlistCheck(node, nameSet)) compared = true;
    ts.forEachChild(node, visit);
  })(scope.body);
  return compared;
}

function declaresMaxFor(root: Node, name: string | undefined): SchemaFieldInfo {
  let capped = false;
  let named = false;
  (function visit(node: Node): void {
    const isField =
      (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) &&
      propertyName(node) === name;
    if (isField) {
      named = true;
      if (MAX_CONSTRAINT.test(node.getText())) capped = true;
    }
    ts.forEachChild(node, visit);
  })(root);
  return { capped, named };
}

// A schema named by a reference is read from its declaration; an inline schema is read as written.
function schemaDeclarations(schema: Expression, context: PerformanceRuleContext): readonly Node[] {
  const value = ts.skipOuterExpressions(schema);
  if (!ts.isIdentifier(value) && !ts.isPropertyAccessExpression(value)) return [value];
  return symbolDeclarations(value, context.checker);
}

// The declaration of a schema and of the schemas it is built from, such as `base.extend({ ... })`.
function schemaFields(
  schema: Expression,
  name: string | undefined,
  context: PerformanceRuleContext,
  depth: number,
): SchemaFieldInfo[] {
  const fields: SchemaFieldInfo[] = [];
  for (const declaration of schemaDeclarations(schema, context)) {
    fields.push(declaresMaxFor(declaration, name));
    const base =
      ts.isVariableDeclaration(declaration) && declaration.initializer && leftmostReference(declaration.initializer);
    if (base && depth < MAX_SCHEMA_DEPTH) fields.push(...schemaFields(base, name, context, depth + 1));
  }
  return fields;
}

function leftmostReference(expression: Expression): Identifier | undefined {
  let current = ts.skipOuterExpressions(expression);
  while (ts.isCallExpression(current) || ts.isPropertyAccessExpression(current)) {
    current = ts.skipOuterExpressions(current.expression);
  }
  return ts.isIdentifier(current) ? current : undefined;
}

// 'bounded' when a limit is visible, 'unknown' when the input is validated by a schema this scan
// cannot read, otherwise 'unbounded'.
function boundOf(source: InputSource, scope: FunctionWithBody, context: PerformanceRuleContext): BoundStatus {
  const candidateNames = source.names?.length ? source.names : source.name ? [source.name] : [];
  if (isComparedToUpperLimit(scope, candidateNames)) return 'bounded';
  if (declaresMaxFor(source.node.getSourceFile(), source.name).capped) return 'bounded';
  if (ts.isPropertyAccessExpression(source.node)) {
    const declarations = context.checker.getSymbolAtLocation(source.node.name)?.declarations ?? [];
    if (declarations.some((declaration) => MAX_CONSTRAINT.test(declaration.getText()))) return 'bounded';
  }
  if (!source.schema) return 'unbounded';
  const fields = schemaFields(source.schema, source.name, context, 0);
  if (fields.some((field) => field.capped)) return 'bounded';
  return fields.some((field) => field.named) ? 'unbounded' : 'unknown';
}

function hasRequestDecorator(parameter: ParameterDeclaration): boolean {
  return !!parameter.modifiers?.some(
    (modifier) =>
      ts.isDecorator(modifier) &&
      ts.isCallExpression(modifier.expression) &&
      ts.isIdentifier(modifier.expression.expression) &&
      REQUEST_PARAMETER_DECORATORS.has(modifier.expression.expression.text),
  );
}

// `procedure.input(schema).query(({ input }) => ...)`: the schema that validates the resolver's
// input.
function trpcInputSchema(handler: FunctionWithBody): Expression | undefined {
  let node: Expression | undefined = ts.isCallExpression(handler.parent) ? handler.parent.expression : undefined;
  while (node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'input'
    ) {
      return node.arguments[0];
    }
    if (!ts.isCallExpression(node) && !ts.isPropertyAccessExpression(node)) return;
    node = node.expression;
  }
}

function isTrpcInput(handler: FunctionWithBody, parameter: ParameterDeclaration, node: Node): boolean {
  const pattern = parameter === handler.parameters[0] && parameter.name;
  const root = chainRoot(node);
  if (!pattern || !ts.isObjectBindingPattern(pattern) || !ts.isIdentifier(root) || root.text !== TRPC_INPUT)
    return false;
  return pattern.elements.some((element) => ts.isIdentifier(element.name) && element.name.text === TRPC_INPUT);
}

function requestInputOf(handler: FunctionWithBody): InputSourceOf {
  return (parameter, node) => {
    if (hasRequestDecorator(parameter)) return {};
    if (isTrpcInput(handler, parameter, node)) return { schema: trpcInputSchema(handler) };
    const isRequestObject =
      parameter === handler.parameters[0] && REQUEST_PARAMETER.test(parameterName(parameter) ?? '');
    if (!isRequestObject) return;
    const member = ts.skipOuterExpressions(node);
    const firstSegment = ts.isPropertyAccessExpression(member) && memberAfterRoot(member);
    if (firstSegment && REQUEST_INPUT_MEMBERS.has(firstSegment)) return {};
  };
}

// `req.query.page` -> 'query'.
function memberAfterRoot(access: PropertyAccessExpression): string {
  let current = access;
  while (ts.isPropertyAccessExpression(current.expression)) current = current.expression;
  return current.name.text;
}

export { traceInputs, boundOf, requestInputOf, chainRoot, leafName };
