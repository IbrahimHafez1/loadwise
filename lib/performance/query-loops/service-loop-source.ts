import path from 'node:path';
import { ts } from '../engine/compiler.js';
import { schemaDelegates } from '../schema/prisma-owners.js';
import { declaredTypeNode, unchangedConstant } from '../collections/collection-bindings.js';
import { consumesPrismaQuery, isGeneratedPrismaFile } from '../orm/prisma.js';
import { resolveImportedBinding } from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, Expression, Identifier, PropertyAccessExpression } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

const prismaReads = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count']);
const forwardedClient = /^(?:\.\.?\/)+generated\/prisma\/client(?:\.[cm]?[jt]s)?$/;
const maximumAliasDepth = 3;

function immutableReceiver(expression: Expression, checker: CheckerAdapter): Expression {
  let value = ts.skipOuterExpressions(expression);
  for (let depth = 0; depth < maximumAliasDepth && ts.isIdentifier(value); depth++) {
    const constant = unchangedConstant(value, checker);
    if (!constant) break;
    value = ts.skipOuterExpressions(constant.binding.initializer);
  }
  return value;
}

function generatedClientForwarder(name: Identifier, checker: CheckerAdapter): boolean {
  const imported = checker.getSymbolAtLocation(name)?.declarations;
  if (imported?.length !== 1 || !ts.isImportSpecifier(imported[0])) return false;
  const declaration = imported[0].parent.parent.parent;
  const target = checker.getSymbolAtLocation(declaration.moduleSpecifier)?.declarations;
  if (target?.length !== 1 || !ts.isSourceFile(target[0])) return false;
  const file = target[0];
  if (isGeneratedPrismaFile(file)) return true;
  const [statement] = file.statements;
  return (
    file.statements.length === 1 &&
    ts.isExportDeclaration(statement) &&
    !statement.isTypeOnly &&
    !statement.exportClause &&
    !!statement.moduleSpecifier &&
    ts.isStringLiteral(statement.moduleSpecifier) &&
    forwardedClient.test(statement.moduleSpecifier.text)
  );
}

function declaredPrismaClient(expression: Expression, checker: CheckerAdapter): boolean {
  const receiver = immutableReceiver(expression, checker);
  const name = ts.isPropertyAccessExpression(receiver) ? receiver.name : receiver;
  if (!ts.isIdentifier(name)) return false;
  const type = declaredTypeNode(checker.getSymbolAtLocation(name)?.valueDeclaration);
  if (!type || !ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return false;
  const imported = resolveImportedBinding(type.typeName, checker);
  return (
    imported?.exported === 'PrismaClient' &&
    (imported.module === '@prisma/client' || generatedClientForwarder(type.typeName, checker))
  );
}

// In a source-only checkout a project wrapper can be resolved even when its generated Prisma
// types are absent. Identify the imported client and the declared schema delegate before
// counting an executed read from the helper.
function provenSourcePrismaRead(
  call: CallExpression,
  access: PropertyAccessExpression,
  checker: CheckerAdapter,
): boolean {
  if (!prismaReads.has(access.name.text) || !consumesPrismaQuery(call, checker)) return false;
  const delegate = immutableReceiver(access.expression, checker);
  return (
    ts.isPropertyAccessExpression(delegate) &&
    declaredPrismaClient(delegate.expression, checker) &&
    !checker.getSymbolAtLocation(delegate.name) &&
    schemaDelegates(path.dirname(delegate.getSourceFile().fileName)).has(delegate.name.text)
  );
}

export { provenSourcePrismaRead };
