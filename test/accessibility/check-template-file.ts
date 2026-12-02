import type { Finding } from '../../lib/shared/types.js';
import { analyzeTemplateFile } from '../../lib/accessibility/template-file.js';

function checkTemplateFile(file: string, text: string): Finding[] {
  return analyzeTemplateFile(file, text).findings;
}

export { checkTemplateFile };
