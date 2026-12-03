import type { LoadedFile, SiteFixBuilder } from '../../shared/types.js';
import { serverTemplateMarker, walkElements } from '../markup.js';
import type { MarkupElement } from '../markup.js';
import { templateDocument } from '../template-elements.js';
import { isAngularTemplate, openingTagEnd } from '../template-file.js';

const quotedContent = /content[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)')/diy;
const directive = /^([\t\n\f\r ]*)([a-z][a-z0-9-]*)[\t\n\f\r ]*=[\t\n\f\r ]*([a-z0-9.+-]+)([\t\n\f\r ]*)$/i;

type Span = [start: number, end: number];
type ViewportEdit = { offset: number; edit: Span };
const viewportEdits = new WeakMap<LoadedFile, ViewportEdit | undefined>();

function uniqueViewport(roots: readonly MarkupElement[]): MarkupElement | undefined {
  let viewport: MarkupElement | undefined;
  for (const element of walkElements(roots)) {
    if (element.tagName !== 'meta') continue;
    const names = element.attributes.filter(({ name }) => name === 'name');
    if (
      names.some(({ value }) => value.kind === 'dynamic' || value.text.includes('&')) ||
      element.hasSpreadAttributes
    ) {
      return;
    }
    if (!names.some(({ value }) => value.kind === 'static' && value.text.trim().toLowerCase() === 'viewport')) continue;
    if (viewport || names.length !== 1) return;
    viewport = element;
  }
  return viewport;
}

function removalSpan(content: string, start: number): Span | undefined {
  const parts = content.split(',');
  if (parts.length < 2) return;
  const names = new Set<string>();
  let offset = start;
  let removal: Span | undefined;
  for (const part of parts) {
    const match = directive.exec(part);
    if (!match) return;
    const [, before, name, value, after] = match;
    const normalizedName = name.toLowerCase();
    if (names.has(normalizedName) || normalizedName === 'maximum-scale') return;
    names.add(normalizedName);
    if (normalizedName !== 'user-scalable') {
      offset += part.length + 1;
      continue;
    }
    if (value.toLowerCase() !== 'no' && value !== '0') return;
    if (offset === start) {
      const following = directive.exec(parts[1]);
      if (!following) return;
      removal = [start + before.length, start + part.length + 1 + following[1].length];
    } else {
      const end = offset + part.length;
      removal = [offset - 1, end === start + content.length ? end - after.length : end];
    }
    offset += part.length + 1;
  }
  return removal;
}

function inDocumentHead(viewport: MarkupElement, roots: readonly MarkupElement[]): boolean {
  const documentElements = roots.find(({ tagName }) => tagName === 'html')?.children ?? roots;
  return (
    documentElements.includes(viewport) ||
    documentElements.some(({ tagName, children }) => tagName === 'head' && children.includes(viewport))
  );
}

function indexViewportEdit(entry: LoadedFile): ViewportEdit | undefined {
  if (isAngularTemplate(entry.absolute) || serverTemplateMarker.test(entry.text)) return;
  const { roots } = templateDocument(entry.filename, entry.text, 'html');
  const viewport = uniqueViewport(roots);
  if (!viewport || !inDocumentHead(viewport, roots)) return;
  const contents = viewport.attributes.filter(({ name }) => name === 'content');
  if (contents.length !== 1 || contents[0].value.kind !== 'static') return;
  const offset = entry.lineStarts[viewport.line - 1] + viewport.column - 1;
  const tagEnd = openingTagEnd(entry.text, offset);
  if (tagEnd === -1) return;
  const { line, column } = contents[0];
  quotedContent.lastIndex = entry.lineStarts[line - 1] + column - 1;
  const { indices } = quotedContent.exec(entry.text) ?? {};
  const span = indices?.[1] ?? indices?.[2];
  if (!span || span[1] >= tagEnd) return;
  const edit = removalSpan(entry.text.slice(...span), span[0]);
  return edit ? { offset, edit } : undefined;
}

const viewportZoom: SiteFixBuilder = ({ finding, load }) => {
  const { file, line, column } = finding;
  if (!file || !line || !column || !/\.html?$/i.test(file)) return;
  const entry = load(file);
  if (!entry) return;
  if (!viewportEdits.has(entry)) viewportEdits.set(entry, indexViewportEdit(entry));
  const match = viewportEdits.get(entry);
  if (!match || match.offset !== entry.lineStarts[line - 1] + column - 1) return;
  return {
    edits: [{ start: match.edit[0], end: match.edit[1], text: '' }],
    note: 'Review zoom behavior on mobile after removing the viewport restriction.',
    requiresReview: true,
  };
};

export default { 'a11y-viewport-zoom-disabled': viewportZoom };
