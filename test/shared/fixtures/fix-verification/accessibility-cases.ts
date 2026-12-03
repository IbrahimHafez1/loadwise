// One minimal sample per accessibility fix builder.
import type { FixVerificationCase } from '../../../types/fix-verification.js';

const buttonInForm = [
  'export function SaveForm() {',
  '  return (',
  '    <form>',
  '      <button onClick={() => undefined}>Save draft</button>',
  '    </form>',
  '  );',
  '}',
  '',
].join('\n');

const viewportHtml = '<head><meta name="viewport" content="width=device-width, user-scalable=no"></head>\n';

const accessibilityCases: FixVerificationCase[] = [
  {
    ruleId: 'a11y-button-missing-type',
    files: { 'package.json': JSON.stringify({ private: true, type: 'module' }), 'SaveForm.tsx': buttonInForm },
  },
  {
    ruleId: 'a11y-viewport-zoom-disabled',
    files: { 'index.html': viewportHtml },
  },
];

export { accessibilityCases };
