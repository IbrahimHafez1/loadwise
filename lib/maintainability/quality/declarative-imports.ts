import ts from 'typescript';
import type { SourceFile } from 'typescript';
import type { DeclarativeImportRule } from '../../shared/declarative-rule-packs.js';
import type { Finding } from '../../shared/types.js';

export function checkDeclarativeImports(
  sourceFile: SourceFile,
  file: string,
  rules: readonly DeclarativeImportRule[] | undefined,
): Finding[] {
  if (!rules?.length) return [];
  const findings: Finding[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const module = statement.moduleSpecifier;
    for (const { module: prohibited, ruleId, message, level } of rules) {
      if (module.text !== prohibited) continue;
      const { line, character } = sourceFile.getLineAndCharacterOfPosition(module.getStart(sourceFile));
      findings.push({ file, line: line + 1, column: character + 1, ruleId, message, level, impactLevel: 'low' });
    }
  }
  return findings;
}
