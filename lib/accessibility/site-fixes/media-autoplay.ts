import { lineStartsOf } from '../../shared/fix/fix-hunks.js';
import type { FixResult, SiteFixBuilder, SiteFixInput } from '../../shared/types.js';
import { attributeNamed, walkElements } from '../markup.js';
import { checkMarkup, controlledAutoplayReview } from '../rules.js';
import { markupDocument } from '../template-file.js';

const htmlFile = /\.html?$/i;
const autoplayAttribute = /^autoplay(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?(?=[\s/>])/i;

function autoplayFix({ finding, text, load }: SiteFixInput): FixResult | undefined {
  if (finding.contextualReason !== controlledAutoplayReview) return;
  const { file, line, column } = finding;
  if (!file || line === undefined || column === undefined || !htmlFile.test(file)) return;
  const source = text ?? load(file)?.text;
  if (source === undefined) return;
  const document = markupDocument(file, source);
  if (!document) return;
  const reviewable = checkMarkup(document).some(
    (match) =>
      match.ruleId === finding.ruleId &&
      match.line === line &&
      match.column === column &&
      match.contextualReason === controlledAutoplayReview,
  );
  if (!reviewable) return;
  const target = Array.from(walkElements(document.roots)).find(
    (element) => element.line === line && element.column === column,
  );
  const autoplay = target && attributeNamed(target, 'autoplay');
  if (!autoplay) return;
  const lineStart = lineStartsOf(source)[autoplay.line - 1];
  if (lineStart === undefined) return;
  const offset = lineStart + autoplay.column - 1;
  const token = autoplayAttribute.exec(source.slice(offset))?.[0];
  if (!token) return;
  const end = offset + token.length;
  if (!token.includes('=') && /^\s*=/.test(source.slice(end))) return;
  let start = offset;
  while (start > lineStart && /[ \t]/.test(source[start - 1])) start--;
  return {
    edits: [{ start, end, text: '' }],
    note: 'Verify users can still start playback using the existing controls.',
    requiresReview: true,
  };
}

const builders: Record<string, SiteFixBuilder> = { 'a11y-media-autoplay': autoplayFix };

export default builders;
