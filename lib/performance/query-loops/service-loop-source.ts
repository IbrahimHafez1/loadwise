import { ts } from '../engine/compiler.js';
import { packageSchemaDelegates } from '../schema/prisma-owners.js';
import { declaredTypeNode, unchangedConstant } from '../collections/collection-bindings.js';
import { consumesPrismaQuery, isGeneratedPrismaFile } from '../orm/prisma.js';
import { resolveImportedBinding } from '../../shared/analysis/ast-semantics.js';
import type { CallExpression, Expression, Identifier, PropertyAccessExpression, SourceFile } from 'typescript';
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

function importedClientFile(name: Identifier, checker: CheckerAdapter): SourceFile | undefined {
  const imported = checker.getSymbolAtLocation(name)?.declarations;
  if (imported?.length !== 1 || !ts.isImportSpecifier(imported[0])) return;
  const declaration = imported[0].parent.parent.parent;
  const target = checker.getSymbolAtLocation(declaration.moduleSpecifier)?.declarations;
  return target?.length === 1 && ts.isSourceFile(target[0]) ? target[0] : undefined;
}

function isGeneratedClientForwarder(file: SourceFile, checker: CheckerAdapter): boolean {
  if (isGeneratedPrismaFile(file)) return true;
  const [statement] = file.statements;
  if (
    file.statements.length !== 1 ||
    !ts.isExportDeclaration(statement) ||
    statement.isTypeOnly ||
    statement.exportClause ||
    !statement.moduleSpecifier ||
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    !forwardedClient.test(statement.moduleSpecifier.text)
  ) {
    return false;
  }
  const target = checker.getSymbolAtLocation(statement.moduleSpecifier)?.declarations;
  return target?.length === 1 && ts.isSourceFile(target[0]) ? isGeneratedPrismaFile(target[0]) : true;
}

function declaredPrismaClient(expression: Expression, checker: CheckerAdapter): SourceFile | undefined {
  const receiver = immutableReceiver(expression, checker);
  const name = ts.isPropertyAccessExpression(receiver) ? receiver.name : receiver;
  if (!ts.isIdentifier(name)) return;
  const type = declaredTypeNode(checker.getSymbolAtLocation(name)?.valueDeclaration);
  if (!type || !ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return;
  const imported = resolveImportedBinding(type.typeName, checker);
  if (imported?.exported !== 'PrismaClient') return;
  const clientFile = importedClientFile(type.typeName, checker);
  if (!clientFile) return;
  return imported.module === '@prisma/client' || isGeneratedClientForwarder(clientFile, checker)
    ? clientFile
    : undefined;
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
  if (!ts.isPropertyAccessExpression(delegate)) return false;
  const clientFile = declaredPrismaClient(delegate.expression, checker);
  return (
    !!clientFile &&
    !checker.getSymbolAtLocation(delegate.name) &&
    packageSchemaDelegates(clientFile.fileName).has(delegate.name.text)
  );
}

export { provenSourcePrismaRead };
