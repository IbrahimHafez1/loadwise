import { attributeNamed, staticAttributeText, walkElements } from './markup.js';
import type { MarkupDocument, MarkupElement } from './markup.js';

export interface FormContext {
  formsById: ReadonlyMap<string, MarkupElement | undefined>;
  /** The enclosing elements, outermost first. */
  ancestors: readonly MarkupElement[];
  /** Static ids that a label's `for` points at. */
  labelledIds: ReadonlySet<string>;
  /** A label with a computed `for` may point at any control. */
  hasDynamicLabelFor: boolean;
}

function isLabelLike(element: MarkupElement): boolean {
  return element.tagName === 'label' || !element.isIntrinsic;
}

// Labels of components count too: a `<Label htmlFor="x">` names the control with that id just as a `<label>` does.
function formAndLabelTargets(document: MarkupDocument) {
  const formsById = new Map<string, MarkupElement | undefined>();
  const labelledIds = new Set<string>();
  let hasDynamicLabelFor = false;
  for (const element of walkElements(document.roots)) {
    if (element.isIntrinsic && element.tagName === 'form') {
      const id = staticAttributeText(element, 'id');
      if (id) formsById.set(id, formsById.has(id) ? undefined : element);
    }
    const target = isLabelLike(element) ? attributeNamed(element, 'for') : undefined;
    if (target?.value.kind === 'static') labelledIds.add(target.value.text);
    else if (target) hasDynamicLabelFor = true;
  }
  return { labelledIds, hasDynamicLabelFor, formsById };
}

function formMayDisableAutocomplete(element: MarkupElement, { ancestors, formsById }: FormContext): boolean {
  const form = attributeNamed(element, 'form');
  if (form?.value.kind === 'dynamic') return true;
  const owner =
    form?.value.kind === 'static'
      ? formsById.get(form.value.text)
      : ancestors.findLast((ancestor) => ancestor.isIntrinsic && ancestor.tagName === 'form');
  if (!owner) return !!form;
  const policy = attributeNamed(owner, 'autocomplete');
  return (
    owner.hasSpreadAttributes || policy?.value.kind === 'dynamic' || policy?.value.text.trim().toLowerCase() === 'off'
  );
}

export { formAndLabelTargets, formMayDisableAutocomplete };
