import { ts } from '../engine/compiler.js';
import { awaitedResult, consumesLazyQuery, outsideWrappers } from '../query-loops/query-results.js';
import { searchClientOwner } from './search-clients.js';
import { supabaseRead, supabaseReadSteps } from './supabase.js';
import type { CallExpression, Node, PropertyAccessExpression } from 'typescript';
import type { PerformanceRuleContext } from '../../shared/types.js';

const dynamoPointReads = [
  { packages: ['@aws-sdk/client-dynamodb'], client: 'DynamoDBClient', command: 'GetItemCommand' },
  { packages: ['@aws-sdk/lib-dynamodb'], client: 'DynamoDBDocumentClient', command: 'GetCommand' },
];

function datastoreReadOwner(call: CallExpression, access: PropertyAccessExpression, context: PerformanceRuleContext) {
  if (access.name.text === 'get' || access.name.text === 'search') return searchClientOwner(access, context);
  if (supabaseReadSteps.has(access.name.text) && consumesLazyQuery(call, context.checker)) {
    if (supabaseRead(call, context)) return 'Supabase';
  }
  const first = call.arguments[0] && ts.skipOuterExpressions(call.arguments[0]);
  if (access.name.text !== 'send' || !first || !ts.isNewExpression(first)) return;
  if (
    dynamoPointReads.some(
      ({ packages, client, command }) =>
        context.isPackageType(access.expression, packages, [client]) &&
        context.isPackageType(first, packages, [command]),
    )
  )
    return 'DynamoDB';
}

function reusesAssignedDatastoreResult(call: CallExpression): boolean {
  const awaited = awaitedResult(call);
  if (!awaited) return false;
  let result = outsideWrappers(awaited);
  while (
    (ts.isPropertyAccessExpression(result.parent) || ts.isElementAccessExpression(result.parent)) &&
    result.parent.expression === result
  )
    result = outsideWrappers(result.parent);
  const assignment = result.parent;
  if (
    !ts.isBinaryExpression(assignment) ||
    assignment.right !== result ||
    assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
    !ts.isIdentifier(assignment.left)
  )
    return false;
  const cursor = assignment.left.text;
  const readsCursor = (node: Node): boolean => {
    if (ts.isFunctionLike(node)) return false;
    if (ts.isIdentifier(node) && node.text === cursor) {
      return !(
        (ts.isPropertyAssignment(node.parent) || ts.isPropertyAccessExpression(node.parent)) &&
        node.parent.name === node
      );
    }
    return Boolean(ts.forEachChild(node, (child) => readsCursor(child) || undefined));
  };
  return call.arguments.some(readsCursor);
}

export { datastoreReadOwner, reusesAssignedDatastoreResult };
