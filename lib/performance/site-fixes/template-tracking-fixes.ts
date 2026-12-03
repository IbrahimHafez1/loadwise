import { ancestor, freshName, ts } from './helpers.js';
import { angularTrackingCandidate, vueTrackingPreview } from '../frontend/template-tracking.js';
import { staticPropertyName } from '../../shared/analysis/ast-semantics.js';
import { isRecord } from '../../shared/system/is-record.js';
import type { FixResult, SiteFixInput } from '../../shared/types.js';

const stableIdentity = 'Confirm this item identifier is unique and remains stable when the list is refreshed.';

function vueTrackingFix({ finding, text }: SiteFixInput): FixResult | undefined {
  if (!finding.file || text === undefined || finding.line === undefined || finding.column === undefined) return;
  const preview = vueTrackingPreview(finding.file, text, finding.line, finding.column);
  if (!preview) return;
  return {
    edits: [{ start: preview.end, end: preview.end, text: ` :key="${preview.binding}"` }],
    note: stableIdentity,
    requiresReview: true,
    omitWhyComment: true,
  };
}

function angularTrackingFix({ finding, node, sourceFile }: SiteFixInput): FixResult | undefined {
  const evidence = finding.angularTracking;
  if (!node || !sourceFile || !finding.file || !isRecord(evidence) || typeof evidence.expression !== 'string') return;
  const property = ancestor(node, ts.isPropertyAssignment);
  const component = ancestor(node, ts.isClassDeclaration);
  if (!property || !component || component.heritageClauses?.length) return;
  const literal = property.initializer;
  if (!ts.isStringLiteralLike(literal)) return;
  const inlineStart = literal.getStart(sourceFile) + 1;
  const template = sourceFile.text.slice(inlineStart, literal.end - 1);
  if (template !== literal.text) return;
  const candidate = angularTrackingCandidate(template, evidence.expression);
  if (
    !candidate ||
    candidate.end !== evidence.end ||
    candidate.list !== evidence.list ||
    candidate.property !== evidence.property ||
    candidate.separator !== evidence.separator
  )
    return;
  const listMember = component.members.find(
    (member) => ts.isPropertyDeclaration(member) && ts.isIdentifier(member.name) && member.name.text === candidate.list,
  );
  if (!listMember || !ts.isPropertyDeclaration(listMember) || !listMember.type || listMember.questionToken) return;
  const array =
    ts.isTypeOperatorNode(listMember.type) && listMember.type.operator === ts.SyntaxKind.ReadonlyKeyword
      ? listMember.type.type
      : listMember.type;
  if (!ts.isArrayTypeNode(array) || !ts.isTypeLiteralNode(array.elementType)) return;
  const identity = array.elementType.members.find(
    (member) =>
      ts.isPropertySignature(member) && ts.isIdentifier(member.name) && member.name.text === candidate.property,
  );
  if (
    !identity ||
    !ts.isPropertySignature(identity) ||
    identity.questionToken ||
    (identity.type?.kind !== ts.SyntaxKind.StringKeyword && identity.type?.kind !== ts.SyntaxKind.NumberKeyword)
  )
    return;
  const reserved = new Set(template.match(/[$A-Z_a-z][$\w]*/g));
  for (const member of component.members) {
    const name = staticPropertyName(member.name);
    if (name !== undefined) reserved.add(name);
    else if (member.name && ts.isComputedPropertyName(member.name)) return;
  }
  const method = freshName(sourceFile, 'trackListItem', reserved);
  if (!method) return;
  const valueType = identity.type.kind === ts.SyntaxKind.NumberKeyword ? 'number' : 'string';
  const memberStart = component.end - 1;
  const templateEnd = inlineStart + candidate.end;
  const templateEdit = { start: templateEnd, end: templateEnd, text: `${candidate.separator}trackBy: ${method}` };
  const methodEdit = {
    start: memberStart,
    end: memberStart,
    text: `\n  ${method}(_index: number, item: { readonly ${candidate.property}: ${valueType} }) {\n    return item.${candidate.property};\n  }\n`,
  };
  return {
    edits: [templateEdit, methodEdit],
    note: stableIdentity,
    requiresReview: true,
    omitWhyComment: true,
  };
}

export { angularTrackingFix, vueTrackingFix };
