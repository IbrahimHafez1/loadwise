// Property reads that run project code: a getter (`get value() { return input; }`) and a field a
// class constructor assigns (`this.input = input`) on an instance created in view (`new Box(x)`).
import { stripExpression as strip } from '../bindings.js';
import { ts } from '../../performance/engine/compiler.js';
import { isProjectSource, returnedExpressions } from './summaries.js';
import type {
  ClassLikeDeclaration,
  ConstructorDeclaration,
  Expression,
  NewExpression,
  Node,
  PropertyAccessExpression,
} from 'typescript';
import type { CheckerAdapter, TaintInstance } from '../../shared/types.js';

/** An expression that can hold the field's value; with `inConstructor`, read inside that constructor. */
export interface FieldInput {
  expression: Expression;
  inConstructor?: ConstructorDeclaration;
}

/** The project getter an access calls, and the instance its `this` refers to when created in view. */
export interface AccessorRead {
  returned?: readonly Expression[];
  fieldInputs?: readonly FieldInput[];
  instance?: TaintInstance;
}

function classOf(node: Node): ClassLikeDeclaration | undefined {
  return ts.isClassDeclaration(node) || ts.isClassExpression(node) ? node : undefined;
}

// `new Box(x)` or a const bound to it: the instance whose class is `classNode`.
function creationOf(
  receiver: Expression,
  classNode: ClassLikeDeclaration,
  checker: CheckerAdapter,
): NewExpression | undefined {
  let node: Expression | undefined = strip(receiver);
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (!declaration || !ts.isVariableDeclaration(declaration) || !(declaration.parent.flags & ts.NodeFlags.Const))
      return;
    node = strip(declaration.initializer);
  }
  if (!node || !ts.isNewExpression(node) || !node.arguments) return;
  let symbol = checker.getSymbolAtLocation(node.expression);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol?.valueDeclaration;
  return declaration === classNode ? node : undefined;
}

function isThisField(node: Node, name: string): node is PropertyAccessExpression {
  return (
    ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword && node.name.text === name
  );
}

// Every `this.name = value` in the class's own methods; a nested `function` has its own `this`.
function thisWrites(classNode: ClassLikeDeclaration, name: string) {
  const writes: { value: Expression; member: Node; topLevel: boolean }[] = [];
  for (const member of classNode.members) {
    (function visit(node: Node): void {
      if (node !== member && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node))) return;
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        isThisField(strip(node.left), name)
      ) {
        const statement = node.parent;
        const topLevel =
          ts.isExpressionStatement(statement) && ts.isBlock(statement.parent) && statement.parent.parent === member;
        writes.push({ value: node.right, member, topLevel });
      }
      ts.forEachChild(node, visit);
    })(member);
  }
  return writes;
}

// What a constructor stores in `this.name`: a parameter property, a field initializer, or writes
// in the constructor body. A write in any other method can replace it after construction, so the
// field is then left untraced. The last unconditional constructor write wins.
export function instanceFieldInputs(instance: TaintInstance, name: string): readonly FieldInput[] {
  const { classNode } = instance;
  const constructor = classNode.members.find(
    (member): member is ConstructorDeclaration => ts.isConstructorDeclaration(member) && member.body !== undefined,
  );
  const inputs: FieldInput[] = [];
  for (const member of classNode.members) {
    if (ts.isPropertyDeclaration(member) && member.name.getText() === name && member.initializer)
      inputs.push({ expression: member.initializer });
  }
  const parameterIndex =
    constructor?.parameters.findIndex(
      (parameter) =>
        ts.isParameterPropertyDeclaration(parameter, constructor) &&
        ts.isIdentifier(parameter.name) &&
        parameter.name.text === name,
    ) ?? -1;
  const argument = instance.creation.arguments?.[parameterIndex];
  if (argument) inputs.push({ expression: argument });
  const writes = thisWrites(classNode, name);
  if (writes.some((write) => write.member !== constructor)) return [];
  const last = writes.at(-1);
  if (last?.topLevel) return [{ expression: last.value, inConstructor: constructor }];
  for (const write of writes) inputs.push({ expression: write.value, inConstructor: constructor });
  return inputs;
}

// The class that declares a member: a getter or field sits in the class body, a parameter property
// in its constructor, and a JavaScript `this.name = value` field inside one of its methods.
function declaringClass(declaration: Node): ClassLikeDeclaration | undefined {
  if (ts.isParameter(declaration)) return classOf(declaration.parent.parent);
  if (isThisAssignment(declaration)) return enclosingClass(declaration);
  return classOf(declaration.parent);
}

// A JavaScript field declared by `this.name = value`: the binder records the assignment or its
// left side.
function isThisAssignment(declaration: Node): boolean {
  const target = ts.isBinaryExpression(declaration) ? declaration.left : declaration;
  return ts.isPropertyAccessExpression(target) && target.expression.kind === ts.SyntaxKind.ThisKeyword;
}

// The class whose `this` a node sees, past arrows but not past a `function`, which has its own.
function enclosingClass(node: Node): ClassLikeDeclaration | undefined {
  for (let current = node.parent; current; current = current.parent) {
    const classNode = classOf(current);
    if (classNode) return classNode;
    if (ts.isFunctionDeclaration(current) || ts.isFunctionExpression(current)) return;
  }
}

// The project getter or constructor-assigned field that `access` reads, or undefined when the
// property is plain data or declared outside the project.
export function accessorRead(access: PropertyAccessExpression, checker: CheckerAdapter): AccessorRead | undefined {
  const declarations = checker.getSymbolAtLocation(access.name)?.declarations ?? [];
  const getter = declarations.find(ts.isGetAccessorDeclaration);
  const declaration = getter ?? (declarations.length === 1 ? declarations[0] : undefined);
  if (!declaration || !isProjectSource(declaration.getSourceFile())) return;
  const classNode = declaringClass(declaration);
  const creation = classNode && creationOf(access.expression, classNode, checker);
  const instance = classNode && creation ? { classNode, creation } : undefined;
  if (getter) {
    if (!classNode && !ts.isObjectLiteralExpression(getter.parent)) return;
    return { returned: returnedExpressions(getter) ?? [], instance };
  }
  if (!instance) return;
  if (ts.isPropertyDeclaration(declaration) || ts.isParameter(declaration) || isThisAssignment(declaration))
    return { fieldInputs: instanceFieldInputs(instance, access.name.text), instance };
}

// `this.name` inside the class of the instance being read.
export function thisFieldRead(access: PropertyAccessExpression, instance: TaintInstance | undefined) {
  if (!instance || access.expression.kind !== ts.SyntaxKind.ThisKeyword) return;
  return enclosingClass(access) === instance.classNode ? instanceFieldInputs(instance, access.name.text) : undefined;
}
