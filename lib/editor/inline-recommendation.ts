import { findingReview } from './finding-comparison.js';
import type { Comparison } from './types/comparison.js';
import type { FixExample } from './types/fix-example.js';

const replacementSourceLimit = 1_024;

function singleLineReplacement(comparison: Comparison | undefined): string | undefined {
  if (
    comparison?.kind !== 'source' ||
    comparison.before.includes('\n') ||
    comparison.after.length > replacementSourceLimit
  )
    return;
  // Generated explanation comments are useful in the full preview. Only show the replacement code inline.
  const lines = comparison.after.trim().split(/\r?\n/u);
  while (lines[0]?.trimStart().startsWith('//')) lines.shift();
  const [replacement] = lines;
  if (lines.length === 1 && replacement?.trim()) return replacement.trim();
}

function recommendationText(
  anchor: { suggestion: unknown; message: string },
  comparison: Comparison | undefined,
  example: FixExample | undefined,
  currentLine: string | undefined,
): string {
  const replacement = comparison?.before.trim() === currentLine?.trim() ? singleLineReplacement(comparison) : undefined;
  if (replacement && replacement !== currentLine?.trim()) return replacement;
  return findingReview(anchor.suggestion, example) || comparison?.inline || example?.inline || anchor.message;
}

function recommendationLabel(status: string, text: string, additional: number): string {
  const suffix = additional > 0 ? ' +' + additional : '';
  // Inlay labels stay on one logical line. The editor can soft-wrap them to fit its viewport.
  return status + ' · ' + findingReview(text, undefined) + suffix;
}

export { recommendationText, recommendationLabel };
