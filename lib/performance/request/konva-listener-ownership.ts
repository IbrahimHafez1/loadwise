import { syncCallback, unchangedConstant } from '../collections/collection-bindings.js';
import { ts } from '../engine/compiler.js';
import { effectCleanup } from '../frontend/effect-cleanup.js';
import { resolveImportedBinding, unwrapExpression } from '../../shared/analysis/ast-semantics.js';
import { identifiersByName, valueSymbol } from './phase5-ast.js';
import type { Block, CallExpression, Expression, Identifier, Node } from 'typescript';
import type { CheckerAdapter } from '../../shared/types.js';

const circleMethods = new Set(['on', 'addListener', 'x', 'y', 'moveToTop']);

function memberCall(expression: Expression | undefined, method?: string) {
  const call = unwrapExpression(expression);
  if (!call || !ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return;
  if (ts.isOptionalChain(call) || (method !== undefined && call.expression.name.text !== method)) return;
  return { call, receiver: call.expression.expression };
}

function memberStatement(statement: Node, method: string) {
  return ts.isExpressionStatement(statement) ? memberCall(statement.expression, method) : undefined;
}

function constantName(expression: Expression, checker: CheckerAdapter): string | undefined {
  const value = unwrapExpression(expression);
  if (ts.isStringLiteralLike(value)) return value.text;
  if (!ts.isIdentifier(value)) return;
  const binding = unchangedConstant(value, checker)?.binding;
  const initializer = unwrapExpression(binding?.initializer);
  return initializer && ts.isStringLiteralLike(initializer) ? initializer.text : undefined;
}

function circleName(initializer: Expression | undefined, checker: CheckerAdapter): string | undefined {
  const allocation = unwrapExpression(initializer);
  if (!allocation || !ts.isNewExpression(allocation) || !ts.isPropertyAccessExpression(allocation.expression)) return;
  if (allocation.expression.name.text !== 'Circle') return;
  const binding = resolveImportedBinding(allocation.expression.expression, checker);
  if (binding?.module !== 'konva' || (binding.exported !== 'default' && binding.exported !== '*')) return;
  const options = allocation.arguments?.[0];
  if (!options || !ts.isObjectLiteralExpression(options)) return;
  const names = options.properties.filter((property) => {
    return ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === 'name';
  });
  if (
    names.length !== 1 ||
    options.properties.some((property) => !property.name || ts.isComputedPropertyName(property.name))
  )
    return;
  const [name] = names;
  return ts.isPropertyAssignment(name) ? constantName(name.initializer, checker) : undefined;
}

function namesCircle(selector: Expression, name: string, checker: CheckerAdapter): boolean {
  if (ts.isStringLiteralLike(selector)) return selector.text === `.${name}`;
  if (!ts.isTemplateExpression(selector) || selector.head.text !== '.' || selector.templateSpans.length !== 1)
    return false;
  const [span] = selector.templateSpans;
  return span.literal.text === '' && constantName(span.expression, checker) === name;
}

function destroysCircleSelection(
  release: Expression,
  layer: Identifier,
  name: string,
  checker: CheckerAdapter,
): boolean {
  if (!ts.isCallExpression(release) || release.arguments.length || !ts.isIdentifier(release.expression)) return false;
  const helper = unchangedConstant(release.expression, checker)?.binding.initializer;
  const body = syncCallback(helper)?.body;
  if (!body || !ts.isBlock(body) || body.statements.length !== 1) return false;
  const [loop] = body.statements;
  if (!ts.isForOfStatement(loop) || loop.awaitModifier || !ts.isVariableDeclarationList(loop.initializer)) return false;
  const [entry] = loop.initializer.declarations;
  if (!entry || !ts.isIdentifier(entry.name) || loop.initializer.declarations.length !== 1) return false;
  const find = memberCall(loop.expression, 'find');
  const selector = find?.call.arguments[0];
  if (
    !find ||
    find.call.arguments.length !== 1 ||
    !selector ||
    !ts.isIdentifier(find.receiver) ||
    valueSymbol(find.receiver, checker) !== valueSymbol(layer, checker) ||
    !namesCircle(selector, name, checker)
  )
    return false;
  const statement =
    ts.isBlock(loop.statement) && loop.statement.statements.length === 1
      ? loop.statement.statements[0]
      : loop.statement;
  const destroy = memberStatement(statement, 'destroy');
  return (
    !!destroy &&
    destroy.call.arguments.length === 0 &&
    ts.isIdentifier(destroy.receiver) &&
    valueSymbol(destroy.receiver, checker) === valueSymbol(entry.name, checker)
  );
}

function circleStaysInLayer(
  loop: Block,
  receiver: Identifier,
  attachment: CallExpression,
  checker: CheckerAdapter,
): boolean {
  const owner = valueSymbol(receiver, checker);
  const binding = owner?.valueDeclaration;
  if (!binding || !ts.isVariableDeclaration(binding)) return false;
  const references = identifiersByName(loop).get(receiver.text) ?? [];
  return references.every((reference) => {
    if (valueSymbol(reference, checker) !== owner || reference === binding.name) return true;
    const use = reference.parent;
    if (use === attachment) return true;
    return (
      ts.isPropertyAccessExpression(use) &&
      use.expression === reference &&
      circleMethods.has(use.name.text) &&
      ts.isCallExpression(use.parent) &&
      use.parent.expression === use
    );
  });
}

// A temporary Konva circle can be retained by its layer. Require the effect to destroy the
// attached circle by its name before treating the listeners as owned by that effect.
export function isEffectOwnedKonvaCircle(
  receiver: Expression,
  registration: CallExpression,
  hook: Node,
  checker: CheckerAdapter,
): boolean {
  if (!ts.isIdentifier(receiver) || !ts.isExpressionStatement(registration.parent)) return false;
  if (!ts.isArrowFunction(hook) && !ts.isFunctionExpression(hook)) return false;
  const callback = syncCallback(hook);
  const hookCall = hook.parent;
  if (!callback || !ts.isBlock(callback.body) || !ts.isCallExpression(hookCall)) return false;
  const hookBinding = resolveImportedBinding(unwrapExpression(hookCall.expression), checker);
  if (hookBinding?.module !== 'react' || hookBinding.exported !== 'useEffect') return false;
  const loopBody = registration.parent.parent;
  if (!ts.isBlock(loopBody) || !ts.isForOfStatement(loopBody.parent) || loopBody.parent.parent !== callback.body)
    return false;
  const declaration = valueSymbol(receiver, checker)?.valueDeclaration;
  if (!declaration || !ts.isVariableDeclaration(declaration) || !(declaration.parent.flags & ts.NodeFlags.Const))
    return false;
  if (declaration.parent.parent.parent !== loopBody) return false;
  const name = circleName(declaration.initializer, checker);
  if (!name || !/^[A-Za-z0-9_-]+$/.test(name)) return false;
  const statements = loopBody.statements.slice(loopBody.statements.indexOf(registration.parent) + 1);
  const attachment = statements.find((statement) => {
    if (!ts.isExpressionStatement(statement)) return true;
    const add = memberStatement(statement, 'add');
    const arg = add?.call.arguments[0];
    return !!arg && ts.isIdentifier(arg) && valueSymbol(arg, checker) === valueSymbol(receiver, checker);
  });
  const add = attachment && memberStatement(attachment, 'add');
  if (!add || add.call.arguments.length !== 1 || !ts.isIdentifier(add.receiver)) return false;
  const layer = add.receiver;
  const layerBinding = valueSymbol(layer, checker)?.valueDeclaration;
  if (!layerBinding || !ts.isVariableDeclaration(layerBinding) || !(layerBinding.parent.flags & ts.NodeFlags.Const))
    return false;
  if (!circleStaysInLayer(loopBody, receiver, add.call, checker)) return false;
  const cleanup = effectCleanup(callback.body);
  const exits = cleanup.returns.filter((exit) => exit.end > registration.end);
  if (exits.length !== 1 || exits[0] !== callback.body.statements.at(-1)) return false;
  const afterLoop = callback.body.statements.slice(callback.body.statements.indexOf(loopBody.parent) + 1, -1);
  if (
    afterLoop.some((statement) => {
      const redraw = memberStatement(statement, 'batchDraw');
      return (
        !redraw ||
        redraw.call.arguments.length !== 0 ||
        !ts.isIdentifier(redraw.receiver) ||
        valueSymbol(redraw.receiver, checker) !== valueSymbol(layer, checker)
      );
    })
  )
    return false;
  const disposer = syncCallback(exits[0].expression);
  if (!disposer) return false;
  const body = disposer.body;
  const statement = ts.isBlock(body) && body.statements.length === 1 ? body.statements[0] : body;
  const release = ts.isExpressionStatement(statement) ? statement.expression : statement;
  return ts.isCallExpression(release) && destroysCircleSelection(release, layer, name, checker);
}
