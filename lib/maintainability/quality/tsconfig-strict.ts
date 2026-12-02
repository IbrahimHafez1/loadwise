import { testPathKind, testPathKindInProject } from '../../shared/analysis/execution-context.js';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { isVendoredOrSamplePath } from '../analysis/source-exclusions.js';
import type { Finding, FixResult, LoadedFile } from '../../shared/types.js';

const TSCONFIG_FILE = /(?:^|\/)tsconfig(?:\.[\w-]+)*\.json$/i;
// Configs that exist to compile tests, tooling or sample projects are allowed to be looser.
const NON_PRODUCTION_CONFIG =
  /(?:^|[./_-])(?:test|tests|spec|e2e|jest|vitest|cypress|playwright|storybook)(?:[./_-]|$)/i;
const NON_PRODUCTION_FOLDER = /(?:^|\/)(?:templates?|boilerplates?|starters?)\//i;
const LOOSENED_CHECKS = ['strictNullChecks', 'noImplicitAny'];
const GENERATED_HEADER =
  /(?:\/\/|\/\*|^\s*\*)\s*(?:@generated\b|(?:(?:this file (?:is|was)|automatically|auto[- ]?)\s*)?generated\b|do not edit\b)/im;
const CONFIG_HEADER_LENGTH = 2048;

function objectProperties(object: ts.ObjectLiteralExpression, name: string): ts.PropertyAssignment[] {
  return object.properties
    .filter(ts.isPropertyAssignment)
    .filter(
      (property) =>
        (ts.isStringLiteral(property.name) || ts.isIdentifier(property.name)) && property.name.text === name,
    );
}

function objectProperty(object: ts.ObjectLiteralExpression, name: string): ts.PropertyAssignment | undefined {
  return objectProperties(object, name)[0];
}

function isFalse(property: ts.PropertyAssignment | undefined): property is ts.PropertyAssignment {
  return property?.initializer.kind === ts.SyntaxKind.FalseKeyword;
}

function compilerOptionsOf(
  sourceFile: ts.JsonSourceFile,
  requireUnique = false,
): ts.ObjectLiteralExpression | undefined {
  const [statement] = sourceFile.statements;
  const root = statement?.expression;
  if (!root || !ts.isObjectLiteralExpression(root)) return;
  const properties = objectProperties(root, 'compilerOptions');
  if (requireUnique && properties.length !== 1) return;
  const initializer = properties[0]?.initializer;
  return initializer && ts.isObjectLiteralExpression(initializer) ? initializer : undefined;
}

function strictnessProblem(options: ts.ObjectLiteralExpression): ts.PropertyAssignment | undefined {
  const strict = objectProperty(options, 'strict');
  if (isFalse(strict)) return strict;
  // An explicit opt-out of the two checks that matter most is the same decision, with or without `strict: true`.
  return LOOSENED_CHECKS.map((name) => objectProperty(options, name)).find(isFalse);
}

function checkTsconfig(root: string, file: string): Finding[] {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const sourceFile = ts.parseJsonText(file, text);
  const options = compilerOptionsOf(sourceFile);
  const problem = options && strictnessProblem(options);
  if (!problem) return [];
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(problem.getStart(sourceFile));
  const endLine = sourceFile.getLineAndCharacterOfPosition(problem.getEnd()).line;
  return [
    {
      file,
      line: line + 1,
      column: character + 1,
      ...(endLine > line ? { rangeEndLine: endLine + 1 } : {}),
      ruleId: 'tsconfig-strict-disabled',
      message:
        'This tsconfig turns off strict type checking, so null and undefined values and implicit `any` types pass the compiler and fail at runtime. Enable `"strict": true`, or turn it on in steps by fixing the errors per flag.',
    },
  ];
}

function isProductionTsconfig(root: string, file: string): boolean {
  const normalized = file.replaceAll('\\', '/');
  return (
    TSCONFIG_FILE.test(normalized) &&
    !isVendoredOrSamplePath(normalized) &&
    !testPathKind(normalized) &&
    !NON_PRODUCTION_FOLDER.test(normalized) &&
    !NON_PRODUCTION_CONFIG.test(path.posix.basename(normalized)) &&
    !testPathKindInProject(path.resolve(root, file))
  );
}

function checkTsconfigStrictness(root: string, inventory: readonly string[]): Finding[] {
  return inventory
    .filter((file) => isProductionTsconfig(root, file))
    .flatMap((file) => {
      try {
        return checkTsconfig(root, file);
      } catch {
        // An unreadable config is not this rule's finding.
        return [];
      }
    });
}

function samePath(left: string, right: string): boolean {
  const resolved = path.resolve(left);
  return ts.sys.useCaseSensitiveFileNames ? resolved === right : resolved.toLowerCase() === right.toLowerCase();
}

function isSharedConfig(root: string, filename: string): boolean {
  const configs = ts.sys.readDirectory(
    root,
    ['.json'],
    ['**/.git', '**/node_modules'],
    ['**/tsconfig*.json', '**/jsconfig.json'],
  );
  return configs.some((config) => {
    if (samePath(config, filename)) return false;
    const { config: contents } = ts.readConfigFile(config, ts.sys.readFile);
    const parents: unknown = contents?.extends;
    return (Array.isArray(parents) ? parents : [parents]).some((parent: unknown) => {
      if (typeof parent !== 'string') return false;
      // TypeScript normalizes separators in extends before resolving the config, including on POSIX.
      const normalized = parent.replaceAll('\\', '/');
      if (!normalized.startsWith('.') && !path.isAbsolute(normalized)) return false;
      const target = path.resolve(path.dirname(config), normalized);
      return samePath(target, filename) || samePath(target + '.json', filename);
    });
  });
}

function typecheckConfig(filename: string, text: string): ts.Diagnostic[] | undefined {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    filename,
    {},
    {
      ...ts.sys,
      readFile: (file) => (samePath(file, filename) ? text : ts.sys.readFile(file)),
      onUnRecoverableConfigFileDiagnostic: () => {},
    },
  );
  if (
    !parsed ||
    parsed.errors.length ||
    parsed.options.noCheck ||
    !parsed.fileNames.some((file) => /(?<!\.d)\.[cm]?tsx?$/i.test(file))
  )
    return;
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
    projectReferences: parsed.projectReferences,
  });
  // A plain compiler program provides diagnostics without loading plugins or running emit.
  return ts.getPreEmitDiagnostics(program).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
}

function strictnessPreview(finding: Finding, root: string, entry: LoadedFile): FixResult | undefined {
  const { absolute, text } = entry;
  if (!isProductionTsconfig(root, 'tsconfig.json') || GENERATED_HEADER.test(text.slice(0, CONFIG_HEADER_LENGTH)))
    return;
  const sourceFile = ts.parseJsonText(absolute, text);
  const options = compilerOptionsOf(sourceFile, true);
  const strict = options ? objectProperties(options, 'strict') : [];
  const [property] = strict;
  if (strict.length !== 1 || !isFalse(property)) return;
  const location = sourceFile.getLineAndCharacterOfPosition(property.getStart(sourceFile));
  if (finding.line !== location.line + 1 || finding.column !== location.character + 1) return;
  if (isSharedConfig(root, absolute)) return;

  const start = property.initializer.getStart(sourceFile);
  const end = property.initializer.end;
  const before = typecheckConfig(absolute, text);
  if (!before) return;
  const after = typecheckConfig(absolute, text.slice(0, start) + 'true' + text.slice(end));
  if (!after) return;
  // Compiler messages can include local paths or source values from outside the scan inventory.
  const codes = after.slice(0, 3).map(({ code }) => `TS${code}`);
  const note = `Typecheck with TypeScript ${ts.version} (no files emitted): ${before.length} before, ${after.length} after.`;
  return {
    edits: [{ start, end, text: 'true' }],
    requiresReview: true,
    note: codes.length ? `${note}\nExample diagnostic codes include ${codes.join(', ')}.` : note,
  };
}

export { checkTsconfigStrictness, strictnessPreview };
