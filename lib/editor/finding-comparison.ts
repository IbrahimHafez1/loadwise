import { controlFlowComparison } from './control-flow-comparison.js';
import { sourceExampleFor } from './source-example.js';
import type { Comparison, FindingDiagnostic } from './types/comparison.js';
import type { FixExample } from './types/fix-example.js';
import type { SourceDocument } from './types/source-document.js';

const maxExcerptLength = 220;
const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

function cleanLine(text: unknown): string {
  return typeof text === 'string' ? text.replaceAll(controls, ' ').trim() : '';
}

function findingReview(suggestion: unknown, example: FixExample | undefined): string {
  return cleanLine(suggestion) || cleanLine(example?.review);
}

function flaggedLine(text: string, column: number) {
  if (text.trim().length <= maxExcerptLength) return text.trim();
  // Center long lines on the reported token, including when a generated file occupies a single
  // line.
  const start = Math.max(0, Math.min(column - Math.floor(maxExcerptLength / 2), text.length - maxExcerptLength));
  const end = start + maxExcerptLength;
  return (start ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
}

function getFindingComparison(
  document: SourceDocument,
  diagnostic: FindingDiagnostic,
  example: FixExample | undefined,
): Comparison | undefined {
  const position = diagnostic.range.start;
  if (document.isDirty || position.line < 0 || position.line >= document.lineCount) return;
  const text = document.lineAt(position.line).text;
  if (position.character < 0 || position.character > text.length || !text.trim()) return;
  const rewrite = controlFlowComparison(document, diagnostic) ?? sourceExampleFor(document, diagnostic);
  if (rewrite) {
    return {
      kind: 'source',
      before: rewrite.before ?? text.trim(),
      after: rewrite.code,
      language: rewrite.language,
      note: rewrite.note,
      inline: rewrite.inline,
    };
  }
  const suggestion = findingReview(diagnostic.suggestion, example);
  if (suggestion) return { kind: 'review', before: flaggedLine(text, position.character), inline: suggestion };
  if (!example) return;
  return {
    kind: 'illustration',
    before: flaggedLine(text, position.character),
    after: example.code,
    language: example.language,
    note: example.note,
    message: diagnostic.message,
    inline: example.inline,
  };
}

export { findingReview, getFindingComparison };
