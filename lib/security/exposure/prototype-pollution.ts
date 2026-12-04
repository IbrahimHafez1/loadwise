// prototype-pollution: request-controlled keys written into an object without filtering.
import { ts } from '../../performance/engine/compiler.js';
import { isGuardedByCondition, isReassigned } from '../taint/guards.js';
import { unwrap } from './literals.js';
import { reportTraced } from './report.js';
import type { BinaryExpression, CallExpression, Expression, ForInStatement, ForOfStatement, Node } from 'typescript';
import type { CheckerAdapter, LibraryCall, SecurityRuleContext, Trace } from '../../shared/types.js';

const ruleId = 'prototype-pollution';
const message =
  'Keys from `<source>` are written into an object without filtering, so `__proto__` or `constructor` can change the prototype of every object. Reject those keys, or copy only known fields.';
const singleKeyReason = 'Sets one own key; pollution needs a nested write.';
const deepMergeFunctions = new Set(['merge', 'mergeWith', 'defaultsDeep']);
const pathWriteFunctions = new Set(['set', 'setWith', 'update', 'updateWith', 'setProperty']);
const libraryMethods = new Set([...deepMergeFunctions, ...pathWriteFunctions]);
const pathLibraries = /^(?:lodash(?:-es)?(?:\/.*)?|object-path|dot-prop)$/;
const parameterPathReason =
  'Contextual: the key path is a function parameter; confirm callers never pass request-controlled keys.';
const prototypeKeys = ['__proto__', 'constructor', 'prototype'];

function reportMessage(traced: Pick<Trace, 'label'>) {
  return message.replace('<source>', traced.label);
}

function isNullPrototypeRoot(expression: Expression, checker: CheckerAdapter) {
  const name = unwrap(expression);
  const declaration = name && ts.isIdentifier(name) ? checker.getSymbolAtLocation(name)?.valueDeclaration : undefined;
  const initializer = declaration && ts.isVariableDeclaration(declaration) && unwrap(declaration.initializer);
  if (!initializer) return false;
  if (ts.isNewExpression(initializer)) return /^(?:Map|WeakMap)$/.test(initializer.expression.getText());
  return (
    ts.isCallExpression(initializer) &&
    initializer.expression.getText() === 'Object.create' &&
    initializer.arguments.length >= 1 &&
    unwrap(initializer.arguments[0]).kind === ts.SyntaxKind.NullKeyword
  );
}

// Every sensitive name must be excluded on the control-flow path that reaches this use.
function hasPrototypeKeyGuard(key: Expression, use: Node, checker: CheckerAdapter) {
  const binding = unwrap(key);
  if (!ts.isIdentifier(binding)) return false;
  const symbol = checker.getSymbolAtLocation(binding);
  const declaration = symbol?.valueDeclaration;
  if (!declaration || !ts.isVariableDeclaration(declaration)) return false;
  const scope = ts.findAncestor(use, ts.isFunctionLike) ?? use.getSourceFile();
  if (!(declaration.parent.flags & ts.NodeFlags.Const) && isReassigned(scope, symbol, checker)) return false;
  return prototypeKeys.every((excluded) =>
    isGuardedByCondition(use, (condition, truth) => {
      if (ts.isCallExpression(condition) && ts.isPropertyAccessExpression(condition.expression)) {
        const method = condition.expression;
        if (
          method.name.text !== 'includes' ||
          condition.arguments.length !== 1 ||
          checker.getSymbolAtLocation(unwrap(condition.arguments[0])) !== symbol
        )
          return false;
        const options = unwrap(method.expression);
        if (!ts.isArrayLiteralExpression(options) || !options.elements.every(ts.isStringLiteralLike)) return false;
        const contains = options.elements.some((option) => ts.isStringLiteralLike(option) && option.text === excluded);
        return truth ? !contains : contains;
      }
      if (!ts.isBinaryExpression(condition)) return false;
      const operator = condition.operatorToken.kind;
      if (operator !== ts.SyntaxKind.EqualsEqualsEqualsToken && operator !== ts.SyntaxKind.ExclamationEqualsEqualsToken)
        return false;
      const equal = truth === (operator === ts.SyntaxKind.EqualsEqualsEqualsToken);
      for (const [subject, literal] of [
        [condition.left, condition.right],
        [condition.right, condition.left],
      ]) {
        const value = unwrap(literal);
        if (!ts.isStringLiteralLike(value) || checker.getSymbolAtLocation(unwrap(subject)) !== symbol) continue;
        return equal ? value.text !== excluded : value.text === excluded;
      }
      return false;
    }),
  );
}

const primitiveTypes =
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Null;

// The `__proto__` setter ignores a primitive, and an own `constructor` key set to one reaches no
// other object.
function isPrimitiveValue(expression: Expression, checker: CheckerAdapter) {
  const type = checker.getTypeAtLocation(expression);
  const members = type.isUnion() && type.types ? type.types : [type];
  return members.every((member) => member.flags & primitiveTypes);
}

function rootExpression(node: Expression) {
  let current = unwrap(node);
  while (current && (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)))
    current = unwrap(current.expression);
  return current;
}

function hasDynamicElementAccess(target: Expression): boolean {
  for (let access: Expression | undefined = target; access; access = unwrap(access.expression)) {
    if (!ts.isElementAccessExpression(access) && !ts.isPropertyAccessExpression(access)) return false;
    if (ts.isElementAccessExpression(access) && !ts.isStringLiteralLike(access.argumentExpression)) return true;
  }
  return false;
}

function isSyntacticPrimitive(expression: Expression): boolean {
  const node = unwrap(expression);
  if (
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(node) && node.text === 'undefined')
  ) {
    return true;
  }
  return (
    ts.isPrefixUnaryExpression(node) &&
    (node.operator === ts.SyntaxKind.PlusToken || node.operator === ts.SyntaxKind.MinusToken) &&
    ts.isNumericLiteral(unwrap(node.operand))
  );
}

// `target[a][b] = value`, `target[a].x = value`: the first dynamic key may name `__proto__`.
function checkAssignment(node: BinaryExpression, context: SecurityRuleContext) {
  if (node.operatorToken.kind !== ts.SyntaxKind.EqualsToken) return;
  const target = unwrap(node.left);
  if (!ts.isElementAccessExpression(target) && !ts.isPropertyAccessExpression(target)) return;
  if (!hasDynamicElementAccess(target)) return;
  if (isNullPrototypeRoot(rootExpression(target), context.checker)) return;
  for (let access = unwrap(target.expression); access; access = unwrap(access.expression)) {
    if (!ts.isElementAccessExpression(access) && !ts.isPropertyAccessExpression(access)) break;
    if (!ts.isElementAccessExpression(access) || ts.isStringLiteralLike(access.argumentExpression)) continue;
    const traced = context.taint.trace(access.argumentExpression, 'proto-key');
    if (traced && hasPrototypeKeyGuard(access.argumentExpression, node, context.checker)) continue;
    if (traced) return reportTraced(context, node, ruleId, reportMessage(traced), traced);
  }
  if (!ts.isElementAccessExpression(target) || ts.isStringLiteralLike(target.argumentExpression)) return;
  if (isSyntacticPrimitive(node.right) || isPrimitiveValue(node.right, context.checker)) return;
  const traced = context.taint.trace(target.argumentExpression, 'proto-key');
  if (!traced) return checkParameterPathWrite(node, context);
  if (!hasPrototypeKeyGuard(target.argumentExpression, node, context.checker))
    context.report(node, ruleId, reportMessage(traced), singleKeyReason, { taint: traced });
}

function isParameterIdentifier(node: Node, checker: CheckerAdapter) {
  if (!ts.isIdentifier(node)) return false;
  const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
  return declarations.some((declaration) => ts.isParameter(declaration));
}

function derivesFromParameter(expression: Expression, checker: CheckerAdapter) {
  let found = false;
  (function visit(node: Node): void {
    if (found) return;
    if (isParameterIdentifier(node, checker)) found = true;
    else ts.forEachChild(node, visit);
  })(expression);
  return found;
}

// `current = current[key]` inside the function that later writes `current[...]`: a nested path
// being walked.
function isWalkedPathVariable(expression: Expression, scope: Node) {
  const name = unwrap(expression);
  if (!name || !ts.isIdentifier(name)) return false;
  let walked = false;
  (function visit(node: Node): void {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      node.left.text === name.text
    ) {
      const walkedFrom = unwrap(node.right);
      walked ||= ts.isElementAccessExpression(walkedFrom) && unwrap(walkedFrom.expression)?.getText() === name.text;
    }
    ts.forEachChild(node, visit);
  })(scope);
  return walked;
}

// A guarded path array must be the one used at every step of the walk. Decline aliases,
// mutations and uses outside element reads, length checks and the membership tests themselves.
function protectedPathArray(index: Expression, scope: Node, checker: CheckerAdapter) {
  const entry = unwrap(index);
  if (!ts.isElementAccessExpression(entry) || !ts.isIdentifier(entry.expression)) return false;
  const symbol = checker.getSymbolAtLocation(entry.expression);
  const parameter = symbol?.valueDeclaration;
  if (
    !parameter ||
    !ts.isParameter(parameter) ||
    !parameter.type ||
    !ts.isArrayTypeNode(parameter.type) ||
    isReassigned(scope, symbol, checker, true)
  )
    return false;
  const declaredName = parameter.name;
  function unchecked(node: Node): boolean | undefined {
    if (ts.isIdentifier(node) && node !== declaredName && checker.getSymbolAtLocation(node) === symbol) {
      const access = node.parent;
      if (
        ts.isPropertyAccessExpression(access) &&
        access.expression === node &&
        (access.name.text === 'length' ||
          (access.name.text === 'includes' &&
            ts.isCallExpression(access.parent) &&
            access.parent.expression === access))
      )
        return false;
      if (
        ts.isPropertyAccessExpression(access) &&
        access.expression === node &&
        access.name.text === 'push' &&
        ts.isCallExpression(access.parent) &&
        access.parent.expression === access &&
        access.parent.arguments.every(
          (argument) => ts.isStringLiteralLike(argument) && !prototypeKeys.includes(argument.text),
        )
      )
        return false;
      if (!ts.isElementAccessExpression(access) || access.expression !== node) return true;
      return !prototypeKeys.every((key) =>
        isGuardedByCondition(access, (test, truth) => {
          if (
            truth ||
            !ts.isCallExpression(test) ||
            test.arguments.length !== 1 ||
            !ts.isPropertyAccessExpression(test.expression)
          )
            return false;
          const arg = test.arguments[0];
          return (
            test.expression.name.text === 'includes' &&
            checker.getSymbolAtLocation(test.expression.expression) === symbol &&
            ts.isStringLiteralLike(arg) &&
            arg.text === key
          );
        }),
      );
    }
    return ts.forEachChild(node, (child) => unchecked(child) || undefined);
  }
  return !unchecked(scope);
}

// minimist's setKey: a key path handed in by the caller is walked and written with no `__proto__`
// check. Whether the path is attacker-controlled depends on the callers, so this stays contextual.
function checkParameterPathWrite(node: BinaryExpression, context: SecurityRuleContext) {
  const target = unwrap(node.left);
  if (!ts.isElementAccessExpression(target) || ts.isStringLiteralLike(target.argumentExpression)) return;
  const scope = ts.findAncestor(node, ts.isFunctionLike);
  if (!scope) return;
  if (!derivesFromParameter(target.argumentExpression, context.checker)) return;
  if (
    !isWalkedPathVariable(target.expression, scope) ||
    protectedPathArray(target.argumentExpression, scope, context.checker)
  )
    return;
  context.report(node, ruleId, reportMessage({ label: 'the key path argument' }), parameterPathReason);
}

function functionName(info: LibraryCall): string | undefined {
  if (info.method) return info.method;
  if (info.exported !== 'default') return info.exported;
  return info.module?.split('/').at(-1);
}

function sourceArguments(call: CallExpression, name: string) {
  if (name === 'mergeWith') return call.arguments.slice(1, -1);
  return call.arguments.slice(1);
}

function wholeRequest(expression: Expression, context: SecurityRuleContext) {
  const traced = context.taint.trace(expression, 'proto-key');
  return traced?.whole ? traced : undefined;
}

function checkLibraryCall(call: CallExpression, context: SecurityRuleContext) {
  if (call.arguments.length < 2) return;
  const callee = unwrap(call.expression);
  if (ts.isPropertyAccessExpression(callee) && !libraryMethods.has(callee.name.text)) return;
  const info = context.libraryCall(call);
  if (!info?.module || !pathLibraries.test(info.module) || info.tier === 'name') return;
  const name = functionName(info);
  if (name === undefined) return;
  if (deepMergeFunctions.has(name)) {
    for (const argument of sourceArguments(call, name)) {
      const traced = wholeRequest(argument, context);
      if (traced) return reportTraced(context, argument, ruleId, reportMessage(traced), traced);
    }
  } else if (pathWriteFunctions.has(name) && call.arguments.length >= 3) {
    if (isNullPrototypeRoot(call.arguments[0], context.checker)) return;
    const traced = context.taint.trace(call.arguments[1], 'proto-key');
    if (traced) reportTraced(context, call.arguments[1], ruleId, reportMessage(traced), traced);
  }
}

interface LocalFunction {
  name: string;
  body: Node;
}

function localFunctionOf(call: CallExpression, checker: CheckerAdapter): LocalFunction | undefined {
  const callee = unwrap(call.expression);
  if (!ts.isIdentifier(callee)) return;
  let symbol = checker.getSymbolAtLocation(callee);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol?.valueDeclaration;
  if (!declaration || declaration.getSourceFile().isDeclarationFile) return;
  if (ts.isFunctionDeclaration(declaration)) return { name: callee.text, body: declaration };
  const initializer = ts.isVariableDeclaration(declaration) && unwrap(declaration.initializer);
  if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)))
    return { name: callee.text, body: initializer };
}

function hasUnguardedMergeStep(loop: Node, key: Expression, name: string, checker: CheckerAdapter) {
  const symbol = checker.getSymbolAtLocation(key);
  if (!symbol) return false;
  let writesKey = false;
  let callsMerge = false;
  let unguarded = false;
  (function visit(node: Node): void {
    if (ts.isFunctionLike(node)) return;
    const writes =
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isElementAccessExpression(node.left) &&
      checker.getSymbolAtLocation(node.left.argumentExpression) === symbol;
    const recurses = ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name;
    writesKey ||= writes;
    callsMerge ||= recurses;
    if (writes || recurses) unguarded ||= !hasPrototypeKeyGuard(key, node, checker);
    ts.forEachChild(node, visit);
  })(loop);
  return writesKey && callsMerge && unguarded;
}

function loopKey(loop: ForInStatement | ForOfStatement) {
  const declaration = loop.initializer;
  if (!ts.isVariableDeclarationList(declaration) || declaration.declarations.length !== 1) return;
  const [variable] = declaration.declarations;
  return ts.isIdentifier(variable.name) ? variable.name : undefined;
}

// A project-local recursive merge: a key loop that assigns `target[key]` and calls the function
// again.
function isUnguardedRecursiveMerge({ name, body }: LocalFunction, checker: CheckerAdapter) {
  let merges = false;
  (function visit(node: Node): void {
    if ((ts.isForInStatement(node) || ts.isForOfStatement(node)) && !merges) {
      const key = loopKey(node);
      merges = key !== undefined && hasUnguardedMergeStep(node, key, name, checker);
    }
    ts.forEachChild(node, visit);
  })(body);
  return merges;
}

const localMergeCache = new WeakMap<Node, Map<string, boolean>>();

function isCachedUnguardedRecursiveMerge(local: LocalFunction, checker: CheckerAdapter): boolean {
  let byName = localMergeCache.get(local.body);
  if (byName) {
    const cached = byName.get(local.name);
    if (cached !== undefined) return cached;
  } else {
    byName = new Map();
    localMergeCache.set(local.body, byName);
  }
  const result = isUnguardedRecursiveMerge(local, checker);
  byName.set(local.name, result);
  return result;
}

function checkLocalMerge(call: CallExpression, context: SecurityRuleContext) {
  if (call.arguments.length < 2) return;
  const local = localFunctionOf(call, context.checker);
  if (!local || !isCachedUnguardedRecursiveMerge(local, context.checker)) return;
  for (const argument of call.arguments.slice(1)) {
    const traced = wholeRequest(argument, context);
    if (traced) return reportTraced(context, argument, ruleId, reportMessage(traced), traced);
  }
}

function checkCall(call: CallExpression, context: SecurityRuleContext) {
  checkLibraryCall(call, context);
  checkLocalMerge(call, context);
}

export { checkAssignment, checkCall };
