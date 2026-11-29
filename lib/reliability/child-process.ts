// A child process whose spawn fails (missing binary, no permission, out of memory) emits 'error' on the next tick.
// With no listener the parent process crashes, so every spawned process needs one or must be handed to code that
// has one.
import { ts } from '../performance/engine/compiler.js';
import { walkNodes } from './walk.js';
import { isIgnoredSource } from './source-helpers.js';
import { findingAt, outermostWrapper, referencesTo } from './resource-leaks.js';
import {
  isUnshadowedGlobal,
  resolveImportedBinding,
  staticMemberName,
  unwrapExpression,
} from '../shared/analysis/ast-semantics.js';
import { moduleName } from '../security/bindings.js';
import type { CallExpression, Expression, Node, SourceFile, VariableDeclaration } from 'typescript';
import type { CheckerAdapter, Finding, ModuleBinding } from '../shared/types.js';

// exec and execFile report a failed spawn through their callback, so only the callback-free form is a risk.
const alwaysEmitting = new Set(['spawn', 'fork']);
const callbackAccepting = new Set(['exec', 'execFile']);
const listenerMethods = new Set(['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']);

// `require('child_process')` with the global `require`.
function requiredModule(node: Node, checker: CheckerAdapter): ModuleBinding | undefined {
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) return;
  const [specifier] = node.arguments;
  if (!isUnshadowedGlobal(unwrapExpression(node.expression), 'require', checker) || !ts.isStringLiteralLike(specifier))
    return;
  return { module: moduleName(specifier.text), exported: '*' };
}

// Preserve direct CommonJS bindings declared with var or let. The shared resolver follows immutable aliases.
function requiredBinding(expression: Expression, checker: CheckerAdapter): ModuleBinding | undefined {
  const declaration = checker.getSymbolAtLocation(expression)?.declarations?.[0];
  if (!declaration) return;
  if (ts.isVariableDeclaration(declaration)) {
    const initializer = unwrapExpression(declaration.initializer);
    return initializer && requiredModule(initializer, checker);
  }
  if (!ts.isBindingElement(declaration) || declaration.dotDotDotToken || !ts.isObjectBindingPattern(declaration.parent))
    return;
  const variable = declaration.parent.parent;
  if (!ts.isVariableDeclaration(variable)) return;
  const initializer = unwrapExpression(variable.initializer);
  const member = declaration.propertyName ?? declaration.name;
  const owner = initializer && requiredModule(initializer, checker);
  return owner && ts.isIdentifier(member) ? { module: owner.module, exported: member.text } : undefined;
}

// The module export a callee stands for: `spawn`, `run` (an alias), `cp.spawn`, `cp['spawn']` or
// `require('child_process').spawn`. The default export of `child_process` is the module object.
function moduleExport(expression: Expression, checker: CheckerAdapter): ModuleBinding | undefined {
  const node = unwrapExpression(expression);
  if (ts.isIdentifier(node)) {
    const binding = resolveImportedBinding(node, checker) ?? requiredBinding(node, checker);
    return binding?.exported === 'default' ? { module: binding.module, exported: '*' } : binding;
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const owner = moduleExport(node.expression, checker);
    const member = staticMemberName(node);
    return owner?.exported === '*' && member !== undefined ? { module: owner.module, exported: member } : undefined;
  }
  return requiredModule(node, checker);
}

function spawnedMember(call: CallExpression, checker: CheckerAdapter): string | undefined {
  const origin = moduleExport(call.expression, checker);
  if (origin?.module !== 'child_process' || origin.exported === undefined) return;
  const member = origin.exported;
  if (alwaysEmitting.has(member)) return member;
  // The first argument is the command or file, never the callback; a later identifier or member (`handlers.done`) may be the callback.
  const hasCallback = call.arguments.some((argument, index) => {
    const value = unwrapExpression(argument);
    return (
      ts.isFunctionLike(value) ||
      (index > 0 &&
        (ts.isIdentifier(value) || ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)))
    );
  });
  return callbackAccepting.has(member) && !hasCallback ? member : undefined;
}

// `child.on('error', ...)`, or any listener call whose event name is not a literal, which could be this one.
function registersErrorListener(call: CallExpression): boolean {
  const eventName = unwrapExpression(call.arguments.at(0));
  if (!eventName) return false;
  return !ts.isStringLiteralLike(eventName) || eventName.text === 'error';
}

// `child.on`, `child['on']` or `child[key]` with `node` as the receiver; undefined otherwise.
function memberAccessOn(node: Node): Expression | undefined {
  const access = node.parent;
  if ((ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access)) && access.expression === node)
    return access;
}

// The ways a spawned process is used without being given an error listener or passed on. Any other use of the
// value (argument, return, property assignment, destructuring) hands it to code this rule cannot see.
type Use = 'plain' | 'listener' | 'escapes';

function useOf(reference: Node): Use {
  const node = outermostWrapper(reference);
  const access = memberAccessOn(node);
  if (!access) return 'escapes';
  const method = staticMemberName(access);
  if (method === undefined) return 'escapes';
  const call = outermostWrapper(access).parent;
  if (!listenerMethods.has(method)) return 'plain';
  if (!ts.isCallExpression(call) || call.expression !== outermostWrapper(access)) return 'plain';
  if (registersErrorListener(call)) return 'listener';
  // Listener methods return the emitter, so `child.on('close', f).on('error', g)` still registers one.
  const chained = outermostWrapper(call).parent;
  if (ts.isPropertyAccessExpression(chained) || ts.isElementAccessExpression(chained)) return useOf(call);
  // The chain's value is the process itself: passed to a call, returned or stored in an alias, it has been handed on.
  return ts.isCallExpression(chained) ||
    ts.isNewExpression(chained) ||
    ts.isReturnStatement(chained) ||
    ts.isVariableDeclaration(chained) ||
    ts.isBinaryExpression(chained)
    ? 'escapes'
    : 'plain';
}

function declarationLacksErrorListener(declaration: VariableDeclaration, checker: CheckerAdapter): boolean {
  const statement = declaration.parent.parent;
  if (!ts.isVariableStatement(statement) || !ts.isIdentifier(declaration.name)) return false;
  return referencesTo(declaration, statement.parent, checker).every((reference) => useOf(reference) === 'plain');
}

// `spawn(...)` on its own, or `spawn(...).unref()`: nothing can have attached a listener.
function resultIsUnheld(call: CallExpression): boolean {
  const node = outermostWrapper(call);
  const parent = node.parent;
  if (ts.isExpressionStatement(parent) || (ts.isVoidExpression(parent) && ts.isExpressionStatement(parent.parent)))
    return true;
  const access = memberAccessOn(node);
  const method = access && staticMemberName(access);
  if (!access || method === undefined) return false;
  const outer = outermostWrapper(access).parent;
  if (!ts.isCallExpression(outer) || outer.expression !== outermostWrapper(access)) return false;
  if (listenerMethods.has(method)) return !registersErrorListener(outer) && resultIsUnheld(outer);
  return method === 'unref' && isStatement(outer);
}

function isStatement(call: CallExpression): boolean {
  return ts.isExpressionStatement(call.parent);
}

function lacksErrorListener(call: CallExpression, checker: CheckerAdapter): boolean {
  const parent = outermostWrapper(call).parent;
  if (ts.isVariableDeclaration(parent) && parent.initializer === outermostWrapper(call))
    return declarationLacksErrorListener(parent, checker);
  return resultIsUnheld(call);
}

// exec and execFile keep an internal 'error' listener, so a failed spawn goes unnoticed instead of crashing.
function failureMessage(member: string): string {
  if (callbackAccepting.has(member))
    return `This ${member}() call has no callback and no 'error' listener, so a failed spawn (a missing binary, no permission) goes unnoticed. Pass a callback or add child.on('error', ...).`;
  return `This ${member}() child process has no 'error' listener. If the spawn fails (a missing binary, no permission), Node emits 'error' and, with no listener, the parent process crashes. Add child.on('error', ...) or wait with events.once(child, 'exit').`;
}

function checkChildProcesses(sourceFile: SourceFile, file: string, checker: CheckerAdapter): Finding[] {
  if (!sourceFile.text.includes('child_process') || isIgnoredSource(sourceFile, file)) return [];
  const findings: Finding[] = [];
  walkNodes(sourceFile, (node: Node) => {
    if (!ts.isCallExpression(node)) return;
    const member = spawnedMember(node, checker);
    if (!member || !lacksErrorListener(node, checker)) return;
    findings.push(findingAt(sourceFile, file, node, 'child-process-without-error-listener', failureMessage(member)));
  });
  return findings;
}

export { checkChildProcesses };
