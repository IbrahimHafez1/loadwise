// Property reads that run project code: a getter (`get value() { return input; }`) and a field a
// class constructor assigns (`this.input = input`) on an instance created in view (`new Box(x)`).
import { stripExpression as strip } from '../bindings.js';
import { ts } from '../../performance/engine/compiler.js';
import { isProjectSource, returnedExpressions } from './summaries.js';
import { declarationOf } from './trace-nodes.js';
import type {
  ClassLikeDeclaration,
  ConstructorDeclaration,
  Expression,
  Identifier,
  NewExpression,
  Node,
  PropertyAccessExpression,
  VariableDeclaration,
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
    if (!onlyReadsMembers(declaration, checker)) return;
    node = strip(declaration.initializer);
  }
  if (!node || !ts.isNewExpression(node) || !node.arguments) return;
  let symbol = checker.getSymbolAtLocation(node.expression);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol?.valueDeclaration;
  return declaration === classNode ? node : undefined;
}

const membersOnlyRead = new WeakMap<VariableDeclaration, boolean>();

// Whether every use of the instance variable reads or calls one of its members. A write such as
// `box.value = 'ls'`, or passing `box` where other code can write it, would replace what the
// constructor stored, so such an instance, or an exported one, is not treated as created in view.
function onlyReadsMembers(declaration: VariableDeclaration, checker: CheckerAdapter): boolean {
  const cached = membersOnlyRead.get(declaration);
  if (cached !== undefined) return cached;
  const name = declaration.name;
  const scope = ts.findAncestor(declaration.parent, (node: Node) => ts.isFunctionLike(node) || ts.isSourceFile(node));
  const exported = ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export;
  let readsOnly = ts.isIdentifier(name) && scope !== undefined && !exported;
  if (readsOnly && scope && ts.isIdentifier(name)) {
    (function visit(node: Node): void {
      if (!readsOnly) return;
      if (
        ts.isIdentifier(node) &&
        node !== name &&
        node.text === name.text &&
        declarationOf(node, checker) === declaration
      )
        readsOnly = isMemberRead(node);
      ts.forEachChild(node, visit);
    })(scope);
  }
  membersOnlyRead.set(declaration, readsOnly);
  return readsOnly;
}

function isMemberRead(identifier: Identifier): boolean {
  const access = identifier.parent;
  if (!ts.isPropertyAccessExpression(access) || access.expression !== identifier) return false;
  const user = access.parent;
  if (ts.isBinaryExpression(user)) return user.left !== access || !ts.isAssignmentOperator(user.operatorToken.kind);
  if (ts.isPrefixUnaryExpression(user) || ts.isPostfixUnaryExpression(user))
    return user.operator !== ts.SyntaxKind.PlusPlusToken && user.operator !== ts.SyntaxKind.MinusMinusToken;
  return !ts.isDeleteExpression(user) && !isDestructuringTarget(access);
}

// `[box.value] = values`, `({ name: box.value } = record)` or `for (box.value of values)`.
function isDestructuringTarget(node: Node): boolean {
  let target = node;
  while (
    ts.isArrayLiteralExpression(target.parent) ||
    ts.isObjectLiteralExpression(target.parent) ||
    ts.isSpreadElement(target.parent) ||
    (ts.isPropertyAssignment(target.parent) && target.parent.initializer === target)
  )
    target = target.parent;
  const user = target.parent;
  if (ts.isForOfStatement(user) || ts.isForInStatement(user)) return user.initializer === target;
  return (
    target !== node &&
    ts.isBinaryExpression(user) &&
    user.left === target &&
    user.operatorToken.kind === ts.SyntaxKind.EqualsToken
  );
}

function isThisField(node: Node, name: string): node is PropertyAccessExpression {
  return (
    ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword && node.name.text === name
  );
}

// A write to `this.name`: a plain assignment stores `value`; a compound assignment (`this.name
// &&= 'ls'`) or an update (`this.name++`) stores something other than its operand, so it has none.
function thisFieldWrite(node: Node, name: string): { value?: Expression } | undefined {
  if (
    ts.isBinaryExpression(node) &&
    ts.isAssignmentOperator(node.operatorToken.kind) &&
    isThisField(strip(node.left), name)
  )
    return { value: node.operatorToken.kind === ts.SyntaxKind.EqualsToken ? node.right : undefined };
  const updated =
    (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken) &&
    isThisField(strip(node.operand), name);
  return updated ? {} : undefined;
}

// Every write to `this.name` in the class's own methods. A nested class or non-arrow function has
// its own `this`; a write inside an arrow is `deferred`, as it runs only if the arrow is called.
function thisWrites(classNode: ClassLikeDeclaration, name: string) {
  const writes: { value?: Expression; member: Node; topLevel: boolean; deferred: boolean }[] = [];
  for (const member of classNode.members) {
    (function visit(node: Node, deferred: boolean): void {
      if (node !== member && (classOf(node) || (ts.isFunctionLike(node) && !ts.isArrowFunction(node)))) return;
      const inArrow = deferred || ts.isArrowFunction(node);
      const write = thisFieldWrite(node, name);
      if (write) {
        const statement = node.parent;
        const topLevel =
          ts.isExpressionStatement(statement) && ts.isBlock(statement.parent) && statement.parent.parent === member;
        writes.push({ value: write.value, member, topLevel, deferred: inArrow });
      }
      ts.forEachChild(node, (child) => visit(child, inArrow));
    })(member, false);
  }
  return writes;
}

// What a constructor stores in `this.name`: a parameter property, a field initializer, or writes
// in the constructor body. A write in any other method can replace it after construction, so the
// field is then left untraced, as it is when an arrow that may run later writes it, or when a
// compound assignment or update writes it. The last unconditional constructor write replaces
// everything stored before it.
export function instanceFieldInputs(instance: TaintInstance, name: string): readonly FieldInput[] {
  const { classNode } = instance;
  const constructor = classNode.members.find(
    (member): member is ConstructorDeclaration => ts.isConstructorDeclaration(member) && member.body !== undefined,
  );
  const writes = thisWrites(classNode, name);
  if (writes.some((write) => write.member !== constructor || write.deferred || !write.value)) return [];
  const constructorInputs = (from: number) =>
    writes
      .slice(from)
      .flatMap((write): FieldInput[] => (write.value ? [{ expression: write.value, inConstructor: constructor }] : []));
  const lastUnconditional = writes.findLastIndex((write) => write.topLevel);
  if (lastUnconditional !== -1) return constructorInputs(lastUnconditional);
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
  return [...inputs, ...constructorInputs(0)];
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
