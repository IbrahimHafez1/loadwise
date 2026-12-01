import path from 'node:path';
import type { Expression, Node, SourceFile } from 'typescript';
import { ts } from '../performance/engine/compiler.js';
import { importedFrom } from '../security/bindings.js';
import type { CheckerAdapter, Finding, ProgramAdapter } from '../shared/types.js';
import { walkNodes } from '../reliability/walk.js';

const viewportRule = 'a11y-viewport-zoom-disabled';
function isFrameModule(module: string, sourceFile: SourceFile, program: ProgramAdapter): boolean {
  if (module === 'react-frame-component') return true;
  if (!module.startsWith('.')) return false;
  const target = path.resolve(path.dirname(sourceFile.fileName), module).replace(/\.[cm]?[jt]sx?$/, '');
  const implementation = program
    .getSourceFiles?.()
    .find((candidate) => path.normalize(candidate.fileName).replace(/\.[cm]?[jt]sx?$/, '') === target);
  if (!implementation || !implementation.text.includes('iframe')) return false;
  let hasIframe = false;
  let rendersHead = false;
  walkNodes(implementation, (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName) &&
      node.tagName.text === 'iframe'
    )
      hasIframe = true;
    if (!ts.isCallExpression(node) || node.arguments.length < 2) return;
    const [head, container] = node.arguments;
    if (
      !ts.isIdentifier(head) ||
      head.text !== 'head' ||
      !ts.isPropertyAccessExpression(container) ||
      !/^(?:head|iframeHead)$/.test(container.name.text)
    )
      return;
    const render = importedFrom(node.expression, program.getTypeChecker());
    if (
      (render?.module === 'react-dom' && render.exported === 'createPortal') ||
      (render?.module === 'preact' && render.exported === 'render')
    )
      rendersHead = true;
  });
  return hasIframe && rendersHead;
}

// Common head slots contain a JSX literal, a local fragment variable, or a local method/component result.
function headSource(value: Expression, checker: CheckerAdapter, sourceFile: SourceFile): Node | undefined {
  const expression = ts.skipOuterExpressions(value);
  const reference = ts.isCallExpression(expression)
    ? expression.expression
    : ts.isJsxSelfClosingElement(expression)
      ? expression.tagName
      : expression;
  const name = ts.isPropertyAccessExpression(reference) ? reference.name : reference;
  if (!ts.isIdentifier(name)) return expression;
  const declaration = checker.getSymbolAtLocation(name)?.declarations?.[0];
  if (!declaration || declaration.getSourceFile() !== sourceFile) return;
  // A value also consumed by ordinary page code is not exclusively a frame head.
  let shared = false;
  walkNodes(sourceFile, (use) => {
    if (shared || use === name || use.parent === declaration || !ts.isIdentifier(use) || use.text !== name.text) return;
    if (checker.getSymbolAtLocation(use)?.declarations?.includes(declaration)) shared = true;
  });
  if (shared) return;
  if (ts.isVariableDeclaration(declaration) && declaration.parent.flags & ts.NodeFlags.Const)
    return declaration.initializer;
  if (ts.isMethodDeclaration(declaration) || ts.isFunctionDeclaration(declaration)) return declaration.body;
}

function contextualizeFrameViewports(findings: Finding[], sourceFile: SourceFile, program: ProgramAdapter): void {
  const viewports = findings.filter((finding) => finding.ruleId === viewportRule);
  if (!viewports.length || !sourceFile.text.includes('head')) return;
  const checker = program.getTypeChecker();
  const headSources: Node[] = [];
  walkNodes(sourceFile, (node) => {
    if (!ts.isJsxAttribute(node) || node.name.getText(sourceFile) !== 'head') return;
    const owner = node.parent.parent.tagName;
    const binding = importedFrom(owner, checker);
    if (binding?.exported !== 'default' || !isFrameModule(binding.module, sourceFile, program)) return;
    const value = node.initializer;
    if (!value || !ts.isJsxExpression(value) || !value.expression) return;
    const head = headSource(value.expression, checker, sourceFile);
    if (head) headSources.push(head);
  });
  for (const finding of viewports) {
    if (!finding.line || !finding.column) continue;
    const position = sourceFile.getPositionOfLineAndCharacter(finding.line - 1, finding.column - 1);
    if (!headSources.some((head) => head.pos <= position && position < head.end)) continue;
    finding.contextualReason = 'This viewport declaration is supplied to a frame component’s head.';
    finding.message +=
      ' This head is passed to a frame component. Check the embedded document independently of its host page.';
  }
}

export { contextualizeFrameViewports };
