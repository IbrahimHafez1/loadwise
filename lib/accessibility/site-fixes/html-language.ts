import type { FixResult, SiteFixBuilder, SiteFixInput } from '../../shared/types.js';
import { wellFormedLanguageTag } from '../language-tags.js';
import { attributeNamed, serverTemplateMarker } from '../markup.js';
import { templateDocument } from '../template-elements.js';
import { isAngularTemplate } from '../template-file.js';
import { offsetOf } from './source-position.js';

const plainHtmlFile = /\.html?$/i;
const htmlTag = /^<html(?=[\s>])/i;
const literalXmlLang = /^xml:lang\s*=\s*(?:(['"])([\s\S]*?)\1|([a-z0-9-]+)(?=[\s>]))/i;

function languageFix({ finding, text, load }: SiteFixInput): FixResult | undefined {
  const { file, line, column } = finding;
  if (!file || line === undefined || column === undefined || !plainHtmlFile.test(file) || isAngularTemplate(file))
    return;
  const source = text ?? load(file)?.text;
  if (source === undefined || serverTemplateMarker.test(source)) return;
  const { roots } = templateDocument(file, source, 'html');
  if (roots.length !== 1) return;
  const [html] = roots;
  if (
    html.tagName !== 'html' ||
    html.line !== line ||
    html.column !== column ||
    html.hasSpreadAttributes ||
    attributeNamed(html, 'lang')
  )
    return;

  const xmlLang = html.attributes.filter(({ name }) => name === 'xml:lang');
  if (xmlLang.length !== 1 || xmlLang[0].value.kind !== 'static') return;
  const attributeOffset = offsetOf(source, xmlLang[0].line, xmlLang[0].column);
  if (attributeOffset === undefined) return;
  const match = literalXmlLang.exec(source.slice(attributeOffset));
  const value = match?.[2] ?? match?.[3];
  if (value === undefined || value !== xmlLang[0].value.text || !wellFormedLanguageTag(value)) return;
  const quote = match?.[1] ?? '';

  const openingOffset = offsetOf(source, line, column);
  if (openingOffset === undefined || !htmlTag.test(source.slice(openingOffset))) return;
  const at = openingOffset + '<html'.length;
  return {
    edits: [{ start: at, end: at, text: ` lang=${quote}${value}${quote}` }],
    note: 'Verify the existing XML language declaration also names the primary language of this HTML document.',
    requiresReview: true,
  };
}

const builders: Record<string, SiteFixBuilder> = { 'a11y-html-missing-lang': languageFix };

export default builders;
