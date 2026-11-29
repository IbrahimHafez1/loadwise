import { ts } from '../performance/engine/compiler.js';
import { REACT_EFFECTS, REACT_MODULES } from '../performance/frontend/frontend-helpers.js';
import { resolveImportedBinding, staticMemberName, unwrapExpression } from '../shared/analysis/ast-semantics.js';
import { isAccess } from './source-helpers.js';
import type { CallExpression, Expression, Node } from 'typescript';
import type { CheckerAdapter } from '../shared/types.js';

const maxEffectAliasDepth = 8;

// Shared module binding treats a default export as a value, not a namespace. React's default
// value also exposes its hooks as members.
function defaultReactMemberAlias(callee: Expression, checker: CheckerAdapter): string | undefined {
  let value: Expression | undefined = callee;
  const seen = new Set<Node>();
  while (value && ts.isIdentifier(value) && seen.size < maxEffectAliasDepth) {
    const declaration: Node | undefined = checker.getSymbolAtLocation(value)?.declarations?.[0];
    if (!declaration || seen.has(declaration) || !ts.isVariableDeclaration(declaration)) return;
    if (!ts.isVariableDeclarationList(declaration.parent)) return;
    if ((declaration.parent.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) return;
    seen.add(declaration);
    value = unwrapExpression(declaration.initializer);
    if (!value || !isAccess(value)) continue;
    const binding = resolveImportedBinding(unwrapExpression(value.expression), checker);
    if (binding?.exported === 'default' && REACT_MODULES.includes(binding.module)) return staticMemberName(value);
    return;
  }
}

function reactEffectName(callee: Expression, checker: CheckerAdapter): string | undefined {
  const member = isAccess(callee) ? callee : undefined;
  const binding = resolveImportedBinding(member ? unwrapExpression(member.expression) : callee, checker);
  if (!binding) return defaultReactMemberAlias(callee, checker);
  if (!REACT_MODULES.includes(binding.module)) return;
  if (member && binding.exported !== '*' && binding.exported !== 'default') return;
  return member ? staticMemberName(member) : binding.exported;
}

function reactEffectCall(node: Node, checker: CheckerAdapter): CallExpression | undefined {
  if (!ts.isCallExpression(node)) return;
  const hook = reactEffectName(unwrapExpression(node.expression), checker);
  return hook && REACT_EFFECTS.has(hook) ? node : undefined;
}

// A variable initializer is evidence for the callback only while its binding remains unchanged.
function stableEffectCallback(expression: Expression | undefined, checker: CheckerAdapter): Expression | undefined {
  const callback = unwrapExpression(expression);
  if (!callback || !ts.isIdentifier(callback)) return callback;
  const symbol = checker.getSymbolAtLocation(callback);
  const declaration = symbol?.declarations?.[0];
  if (!declaration || !ts.isVariableDeclaration(declaration) || !ts.isVariableDeclarationList(declaration.parent))
    return callback;
  if ((declaration.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const) return callback;

  function hasWrite(node: Node): boolean {
    if (
      ts.isIdentifier(node) &&
      node.text === callbackName &&
      ts.isAssignmentTarget(node) &&
      checker.getSymbolAtLocation(node) === symbol
    )
      return true;
    return ts.forEachChild(node, hasWrite) ?? false;
  }

  const callbackName = callback.text;
  const scope = ts.findAncestor(declaration, ts.isFunctionLike) ?? declaration.getSourceFile();
  return hasWrite(scope) ? undefined : callback;
}

export { reactEffectCall, stableEffectCallback };
