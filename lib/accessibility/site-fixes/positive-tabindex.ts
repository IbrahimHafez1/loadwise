import type { LoadedFile, SiteFixBuilder } from '../../shared/types.js';
import { serverTemplateMarker, staticAttributeText, walkElements } from '../markup.js';
import type { MarkupElement } from '../markup.js';
import { isKnownTabStop, mayPreventTabFocus, tabbableControls } from '../rules.js';
import { templateDocument, voidElements } from '../template-elements.js';
import { isAngularTemplate, openingTagEnd } from '../template-file.js';

const htmlFile = /\.html?$/i;
const tabIndexLiteral =
  /tabindex[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[\t\n\f\r ]*(\+?\d+)[\t\n\f\r ]*"|'[\t\n\f\r ]*(\+?\d+)[\t\n\f\r ]*'|(\+?\d+)(?=[\t\n\f\r >]))/diy;
const stylesheet = /(?:^|[\t\n\f\r ])stylesheet(?=$|[\t\n\f\r ])/i;
const uncertainContainers = new Set(['audio', 'math', 'noscript', 'object', 'svg', 'video']);
const managedAttributes = new Set(['role', 'aria-hidden', 'aria-activedescendant', 'contenteditable']);
const maxPreviewCharacters = 4096;

type Span = [start: number, end: number];
const indexedEdits = new WeakMap<LoadedFile, ReadonlyMap<number, Span>>();

function hasUncertainPageState(roots: readonly MarkupElement[], { text, lineStarts }: LoadedFile): boolean {
  const checkClosingSlash = text.includes('/>');
  for (const element of walkElements(roots)) {
    if (element.tagName === 'script' || element.tagName === 'style') return true;
    if (element.attributes.some(({ name }) => name.startsWith('on'))) return true;
    if (element.tagName === 'link') {
      const relation = staticAttributeText(element, 'rel');
      if (relation && (relation.includes('&') || stylesheet.test(relation))) return true;
    }
    if (checkClosingSlash && !voidElements.has(element.tagName)) {
      const offset = lineStarts[element.line - 1] + element.column - 1;
      const end = openingTagEnd(text, offset);
      if (end === -1 || text[end - 2] === '/') return true;
    }
  }
  return false;
}

function focusMayBeManaged(element: MarkupElement): boolean {
  return (
    mayPreventTabFocus(element) ||
    element.isConditional === true ||
    uncertainContainers.has(element.tagName) ||
    element.attributes.some(({ name, value }) => value.kind === 'dynamic' || managedAttributes.has(name))
  );
}

function findTabIndexEdit(element: MarkupElement, entry: LoadedFile): [number, Span] | undefined {
  const attributes = element.attributes.filter(({ name }) => name === 'tabindex');
  if (
    attributes.length !== 1 ||
    !tabbableControls.has(element.tagName) ||
    !isKnownTabStop(element) ||
    staticAttributeText(element, 'type')?.includes('&')
  ) {
    return undefined;
  }
  const [{ line, column }] = attributes;
  const lineStart = entry.lineStarts[line - 1];
  const lineEnd = entry.lineStarts[line] ?? entry.text.length;
  if (lineEnd - lineStart > maxPreviewCharacters) return undefined;
  const offset = lineStart + column - 1;
  tabIndexLiteral.lastIndex = offset;
  const { indices } = tabIndexLiteral.exec(entry.text) ?? {};
  const span = indices?.[1] ?? indices?.[2] ?? indices?.[3];
  if (!span || span[1] > lineEnd) return undefined;
  const value = Number(entry.text.slice(...span));
  return Number.isSafeInteger(value) && value > 0 ? [offset, span] : undefined;
}

function indexTabIndexEdits(entry: LoadedFile): ReadonlyMap<number, Span> {
  const edits = new Map<number, Span>();
  if (isAngularTemplate(entry.absolute) || serverTemplateMarker.test(entry.text)) return edits;
  const { roots } = templateDocument(entry.filename, entry.text, 'html');
  if (hasUncertainPageState(roots, entry)) return edits;

  function visit(element: MarkupElement): void {
    if (focusMayBeManaged(element)) return;
    const edit = findTabIndexEdit(element, entry);
    if (edit) edits.set(edit[0], edit[1]);
    for (const child of element.children) visit(child);
  }

  for (const root of roots) visit(root);
  return edits;
}

const positiveTabIndex: SiteFixBuilder = ({ finding, load }) => {
  const { file, line, column } = finding;
  if (!file || !line || !column || !htmlFile.test(file)) return;
  const entry = load(file);
  if (!entry) return;
  let edits = indexedEdits.get(entry);
  if (!edits) {
    edits = indexTabIndexEdits(entry);
    indexedEdits.set(entry, edits);
  }
  const span = edits.get(entry.lineStarts[line - 1] + column - 1);
  if (!span) return;
  return {
    edits: [{ start: span[0], end: span[1], text: '0' }],
    note: 'Review the new Tab order after moving this native control back to document order.',
    requiresReview: true,
  };
};

export default { 'a11y-positive-tabindex': positiveTabIndex };
