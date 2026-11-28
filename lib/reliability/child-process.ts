// A child process whose spawn fails (missing binary, no permission, out of memory) emits 'error' on the next tick.
// With no listener the parent process crashes, so every spawned process needs one or must be handed to code that
// has one.
import { ts } from '../performance/engine/compiler.js';
import { walkNodes } from './walk.js';
import { isIgnoredSource } from './source-helpers.js';
import { findingAt, importedReference, outermostWrapper, referencesTo } from './resource-leaks.js';
import type { CallExpression, Node, SourceFile, VariableDeclaration } from 'typescript';
import type { CheckerAdapter, Finding } from '../shared/types.js';

// exec and execFile report a failed spawn through their callback, so only the callback-free form is a risk.
const alwaysEmitting = new Set(['spawn', 'fork']);
const callbackAccepting = new Set(['exec', 'execFile']);
const listenerMethods = new Set(['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']);

function spawnedMember(call: CallExpression, checker: CheckerAdapter): string | undefined {
  const origin = importedReference(call.expression, checker);
  if (origin?.moduleName !== 'child_process' || origin.members.length !== 1) return;
  const [member] = origin.members;
  if (alwaysEmitting.has(member)) return member;
  // The first argument is the command or file, never the callback; a later identifier or property (`handlers.done`) may be the callback.
  const hasCallback = call.arguments.some(
    (argument, index) =>
      ts.isFunctionLike(argument) ||
      (index > 0 && (ts.isIdentifier(argument) || ts.isPropertyAccessExpression(argument))),
  );
  return callbackAccepting.has(member) && !hasCallback ? member : undefined;
}

// `child.on('error', ...)`, or any listener call whose event name is not a literal, which could be this one.
function registersErrorListener(call: CallExpression): boolean {
  const [eventName] = call.arguments;
  if (!eventName) return false;
  return !ts.isStringLiteralLike(eventName) || eventName.text === 'error';
}

// The ways a spawned process is used without being given an error listener or passed on. Any other use of the
// value (argument, return, property assignment, destructuring) hands it to code this rule cannot see.
type Use = 'plain' | 'listener' | 'escapes';

function useOf(reference: Node): Use {
  const node = outermostWrapper(reference);
  const access = node.parent;
  if (!ts.isPropertyAccessExpression(access) || access.expression !== node) return 'escapes';
  const call = access.parent;
  if (!listenerMethods.has(access.name.text)) return 'plain';
  if (!ts.isCallExpression(call) || call.expression !== access) return 'plain';
  if (registersErrorListener(call)) return 'listener';
  // Listener methods return the emitter, so `child.on('close', f).on('error', g)` still registers one.
  const chained = outermostWrapper(call).parent;
  if (ts.isPropertyAccessExpression(chained)) return useOf(call);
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
  if (!ts.isPropertyAccessExpression(parent) || parent.expression !== node) return false;
  const outer = parent.parent;
  if (!ts.isCallExpression(outer) || outer.expression !== parent) return false;
  if (listenerMethods.has(parent.name.text)) return !registersErrorListener(outer) && resultIsUnheld(outer);
  return parent.name.text === 'unref' && isStatement(outer);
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
