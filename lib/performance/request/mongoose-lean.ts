import { ts } from '../engine/compiler.js';
import { declaredInPackage } from '../schema/ts-helpers.js';
import type { CallExpression, Node, PropertyAccessExpression, SourceFile } from 'typescript';
import type { PerformanceRuleContext } from '../../shared/types.js';

const MONGOOSE_PACKAGES = ['mongoose'];
const MONGOOSE_FIND_METHODS = new Set(['find', 'findOne', 'findById']);
const MONGOOSE_QUERY_MODIFIERS = new Set([
  'select',
  'sort',
  'limit',
  'skip',
  'where',
  'populate',
  'session',
  'exec',
  'lean',
  'collation',
  'hint',
  'maxTimeMS',
  'read',
  'batchSize',
]);
const MONGOOSE_MUTATION_METHODS = new Set(['save', 'markModified', 'remove', 'deleteOne']);
const SERIALIZATION_METHODS = new Set(['json', 'send', 'jsonp']);
const RESPONSE_RECEIVERS = /^(?:res|response|reply|ctx|c|NextResponse|Response)$/;

function hasMongooseImport(sourceFile: SourceFile): boolean {
  return sourceFile.statements.some(
    (stmt) =>
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.moduleSpecifier.text === 'mongoose',
  );
}

function isMongooseReadCall(
  call: CallExpression,
  callee: PropertyAccessExpression,
  sourceFile: SourceFile,
  context: PerformanceRuleContext,
): boolean {
  if (!MONGOOSE_FIND_METHODS.has(callee.name.text)) return false;
  if (declaredInPackage(callee, context.checker, MONGOOSE_PACKAGES)) return true;
  if (!hasMongooseImport(sourceFile)) return false;
  const firstArg = call.arguments[0];
  if (firstArg && (ts.isArrowFunction(firstArg) || ts.isFunctionExpression(firstArg))) return false;
  return true;
}

function unwrapQueryChain(call: CallExpression): { outer: Node; hasLean: boolean } {
  let current: Node = call;
  let hasLean = false;
  while (current.parent) {
    if (!ts.isPropertyAccessExpression(current.parent) || current.parent.expression !== current) break;
    const nextCall = current.parent.parent;
    if (!nextCall || !ts.isCallExpression(nextCall) || nextCall.expression !== current.parent) break;
    const method = current.parent.name.text;
    if (method === 'lean') hasLean = true;
    if (!MONGOOSE_QUERY_MODIFIERS.has(method)) break;
    current = nextCall;
  }
  let outer: Node = current;
  while (outer.parent && (ts.isAwaitExpression(outer.parent) || ts.isParenthesizedExpression(outer.parent))) {
    outer = outer.parent;
  }
  return { outer, hasLean };
}

function isJsonSerializationCall(node: Node, argNode: Node): boolean {
  if (!ts.isCallExpression(node) || !node.arguments.some((arg) => arg === argNode)) return false;
  const callee = ts.skipOuterExpressions(node.expression);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  if (ts.isIdentifier(callee.expression) && callee.expression.text === 'JSON' && callee.name.text === 'stringify') {
    return true;
  }
  return (
    SERIALIZATION_METHODS.has(callee.name.text) &&
    ts.isIdentifier(callee.expression) &&
    RESPONSE_RECEIVERS.test(callee.expression.text)
  );
}

function isDirectReadReturnOrSerialize(outer: Node): boolean {
  const parent = outer.parent;
  if (!parent) return false;
  if (ts.isReturnStatement(parent) && parent.expression === outer) return true;
  if (ts.isArrowFunction(parent) && parent.body === outer) return true;
  if (ts.isExpression(outer) && isJsonSerializationCall(parent, outer)) return true;
  return false;
}

function isVariableReturnedOrSerialized(varName: string, scope: Node): boolean {
  let mutated = false;
  let returnedOrSerialized = false;
  function visit(node: Node): void {
    if (mutated) return;
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === varName &&
      MONGOOSE_MUTATION_METHODS.has(node.expression.name.text)
    ) {
      mutated = true;
      return;
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      ts.isIdentifier(node.left.expression) &&
      node.left.expression.text === varName
    ) {
      mutated = true;
      return;
    }
    if (
      ts.isReturnStatement(node) &&
      node.expression &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === varName
    ) {
      returnedOrSerialized = true;
    }
    if (ts.isCallExpression(node)) {
      for (const arg of node.arguments) {
        if (ts.isIdentifier(arg) && arg.text === varName && isJsonSerializationCall(node, arg)) {
          returnedOrSerialized = true;
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(scope);
  return !mutated && returnedOrSerialized;
}

function checkMongooseMissingLean(call: CallExpression, sourceFile: SourceFile, context: PerformanceRuleContext): void {
  const callee = ts.skipOuterExpressions(call.expression);
  if (!ts.isPropertyAccessExpression(callee)) return;
  if (!isMongooseReadCall(call, callee, sourceFile, context)) return;
  const { outer, hasLean } = unwrapQueryChain(call);
  if (hasLean) return;
  if (isDirectReadReturnOrSerialize(outer)) {
    context.report(
      call,
      'mongoose-missing-lean',
      'Mongoose read query is returned or serialized without .lean(), paying full Document hydration overhead.',
    );
    return;
  }
  const decl = outer.parent;
  if (decl && ts.isVariableDeclaration(decl) && decl.initializer === outer && ts.isIdentifier(decl.name)) {
    const scope = ts.findAncestor(decl, ts.isFunctionLike) ?? sourceFile;
    if (isVariableReturnedOrSerialized(decl.name.text, scope)) {
      context.report(
        call,
        'mongoose-missing-lean',
        'Mongoose read query is returned or serialized without .lean(), paying full Document hydration overhead.',
      );
    }
  }
}

export { checkMongooseMissingLean };
