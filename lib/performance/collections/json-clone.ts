import { ts } from '../engine/compiler.js';
import { enclosingRequestHandler } from '../request/request-handlers.js';
import { findRepeatOwner } from './repeated.js';
import { workspaceScopedPath } from '../../shared/analysis/execution-context.js';
import {
  forEachExecutedNode,
  isUnshadowedGlobal,
  staticMemberName,
  unwrapExpression,
} from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, Expression, Identifier, Node, VariableDeclaration } from 'typescript';
import type { CheckerAdapter, PerformanceRuleContext, TypeAdapter } from '../../shared/types.js';

const RULE_ID = 'json-roundtrip-clone';
const MESSAGE =
  '`JSON.parse(JSON.stringify(value))` serialises and re-parses the whole value on every call, which costs CPU and memory on a hot path. Use `structuredClone(value)` or copy only the fields you change. Note that the JSON round trip also turns Dates into strings and drops `undefined`, functions, Maps and Sets, so check what the code relies on.';

// `JSON.parse(...)`, `JSON['parse'](...)` or `(JSON).parse(...)` on the global JSON.
function isGlobalJsonCall(node: Node, methodName: string, checker: CheckerAdapter): node is CallExpression {
  if (!ts.isCallExpression(node) || node.arguments.length !== 1 || ts.isSpreadElement(node.arguments[0])) return false;
  const callee = unwrapExpression(node.expression);
  return (
    (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
    staticMemberName(callee) === methodName &&
    isUnshadowedGlobal(unwrapExpression(callee.expression), 'JSON', checker)
  );
}

function isSingleArgumentStringify(node: Node, checker: CheckerAdapter): node is CallExpression {
  return isGlobalJsonCall(node, 'stringify', checker);
}

function isConstDeclaration(declaration: VariableDeclaration): boolean {
  const list = declaration.parent;
  return ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
}

function hasOtherReference(
  argument: Identifier,
  declaration: VariableDeclaration,
  scope: Node,
  checker: CheckerAdapter,
): boolean {
  function visit(node: Node): boolean | undefined {
    if (ts.isIdentifier(node) && node !== argument && node !== declaration.name && node.text === argument.text) {
      const symbol =
        ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node);
      if (symbol?.declarations?.includes(declaration)) return true;
    }
    return ts.forEachChild(node, visit);
  }
  return visit(scope) === true;
}

function sharesRepeatedExecution(initializer: Expression, parse: CallExpression, checker: CheckerAdapter): boolean {
  const parseOwner = findRepeatOwner(parse, checker);
  if (parseOwner) {
    const stringifyOwner = findRepeatOwner(initializer, checker);
    if (!stringifyOwner) return false;
    for (let owner: typeof parseOwner | undefined = parseOwner; owner; owner = findRepeatOwner(owner, checker)) {
      if (owner === stringifyOwner) return true;
    }
    return false;
  }
  const handler = enclosingRequestHandler(parse);
  if (!handler?.body) return false;
  let executesStringify = false;
  let executesParse = false;
  forEachExecutedNode(handler.body, (node) => {
    if (node === initializer) executesStringify = true;
    if (node === parse) executesParse = true;
  });
  return executesStringify && executesParse;
}

// `const text = JSON.stringify(value); JSON.parse(text)` with `text` read nowhere else, so the string
// exists only to be parsed back.
function twoStepStringify(
  argument: Expression,
  parse: CallExpression,
  checker: CheckerAdapter,
): CallExpression | undefined {
  if (!ts.isIdentifier(argument)) return;
  const declaration = checker.getSymbolAtLocation(argument)?.declarations?.[0];
  if (!declaration || !ts.isVariableDeclaration(declaration) || !ts.isIdentifier(declaration.name)) return;
  if (!isConstDeclaration(declaration) || !declaration.initializer) return;
  const initializer = unwrapExpression(declaration.initializer);
  if (!isSingleArgumentStringify(initializer, checker)) return;
  if (!sharesRepeatedExecution(declaration.initializer, parse, checker)) return;
  const scope = ts.findAncestor(declaration, (node) => ts.isBlock(node) || ts.isSourceFile(node));
  if (scope && !hasOtherReference(argument, declaration, scope, checker)) return initializer;
}

function roundTripInput(node: Node, checker: CheckerAdapter): Expression | undefined {
  if (!isGlobalJsonCall(node, 'parse', checker)) return;
  const inner = unwrapExpression(node.arguments[0]);
  return (isSingleArgumentStringify(inner, checker) ? inner : twoStepStringify(inner, node, checker))?.arguments[0];
}

function hasCallSignature(type: TypeAdapter): boolean {
  return type.isUnion() ? (type.types?.some(hasCallSignature) ?? false) : type.getCallSignatures().length > 0;
}

function hasSerializer(type: TypeAdapter, checker: CheckerAdapter): boolean {
  if (type.isUnion()) return type.types?.some((member) => hasSerializer(member, checker)) ?? false;
  const serializer = type.getProperty('toJSON');
  const declaration = serializer?.valueDeclaration ?? serializer?.declarations?.[0];
  return declaration !== undefined && hasCallSignature(checker.getTypeAtLocation(declaration));
}

function isMongoGroupSerialization(node: Node, value: Expression): boolean {
  const groupId = unwrapExpression(value);
  if (!ts.isPropertyAccessExpression(groupId) || groupId.name.text !== '_id') return false;
  const inAggregationResult = ts.findAncestor(node, (parent) => {
    if (
      !ts.isCallExpression(parent) ||
      !ts.isPropertyAccessExpression(parent.expression) ||
      parent.expression.name.text !== 'then'
    )
      return false;
    const receiver = unwrapExpression(parent.expression.expression);
    return (
      ts.isCallExpression(receiver) &&
      ts.isPropertyAccessExpression(receiver.expression) &&
      receiver.expression.name.text === 'aggregate'
    );
  });
  return (
    Boolean(inAggregationResult) &&
    node
      .getSourceFile()
      .statements.some(
        (statement) =>
          ts.isImportDeclaration(statement) &&
          ts.isStringLiteralLike(statement.moduleSpecifier) &&
          /^(?:bson|mongodb|mongoose)$/.test(statement.moduleSpecifier.text),
      )
  );
}

function hasConversionComment(node: Node): boolean {
  const statement = ts.findAncestor(node, (ancestor) =>
    ts.isFunctionLike(ancestor) ? 'quit' : ts.isStatement(ancestor),
  );
  if (!statement) return false;
  const text = node.getSourceFile().text;
  const conversion =
    /^[ \t]*(?:\/\/|\/\*+|\*)[ \t]*(?:JSON(?:\.parse)?[ \t]+(?:is[ \t]+)?(?:needed|required)|(?:serialize|normalize|convert)[ \t]+(?:the[ \t]+)?(?:BSON|ObjectId))\b/im;
  return (
    ts.getLeadingCommentRanges(text, statement.pos)?.some(({ pos, end }) => conversion.test(text.slice(pos, end))) ??
    false
  );
}

function isOneOffPath(node: Node): boolean {
  const file = workspaceScopedPath(node.getSourceFile().fileName);
  return /(?:^|\/)(?:migrations?|startup|initialize)\//i.test(file);
}

function isModuleInitialization(node: Node, checker: CheckerAdapter): boolean {
  let anchor = node;
  for (let repeated = findRepeatOwner(node, checker); repeated; repeated = findRepeatOwner(repeated, checker)) {
    anchor = repeated;
  }
  return !ts.findAncestor(anchor, ts.isFunctionLike);
}

function check(node: Node, context: PerformanceRuleContext): void {
  const input = roundTripInput(node, context.checker);
  if (!input) return;
  // A one-off clone at startup or in a script is cheap; only per-request or per-item clones add up.
  if (
    !enclosingRequestHandler(node) &&
    (!context.isRepeated(node) || isOneOffPath(node) || isModuleInitialization(node, context.checker))
  )
    return;
  if (
    hasSerializer(context.checker.getTypeAtLocation(input), context.checker) ||
    hasConversionComment(node) ||
    isMongoGroupSerialization(node, input)
  )
    return;
  context.report(node, RULE_ID, MESSAGE);
}

export { check };
