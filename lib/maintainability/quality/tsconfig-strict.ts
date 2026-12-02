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
// Count reads and bytes across config discovery and both preview checks, including repeated reads.
const MAX_PREVIEW_FILES = 1024;
const MAX_PREVIEW_BYTES = 16 * 1024 * 1024;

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

function isSharedConfig(root: string, filename: string, readFile: typeof ts.sys.readFile): boolean {
  const configs = ts.sys.readDirectory(
    root,
    ['.json'],
    ['**/.git', '**/node_modules'],
    ['**/tsconfig*.json', '**/jsconfig.json'],
  );
  return configs.some((config) => {
    if (samePath(config, filename)) return false;
    const { config: contents } = ts.readConfigFile(config, readFile);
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

function withinDirectory(directory: string, filename: string): boolean {
  const relative = path.relative(directory, filename);
  return Boolean(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function previewInputs(root: string) {
  const project = fs.realpathSync(root);
  const libraries = fs.realpathSync(path.dirname(ts.getDefaultLibFilePath({})));
  const compilerManifest = path.join(path.dirname(libraries), 'package.json');
  let filesLeft = MAX_PREVIEW_FILES;
  let bytesLeft = MAX_PREVIEW_BYTES;
  let complete = true;

  function readFile(filename: string): string | undefined {
    if (!complete) return;
    const stat = fs.statSync(filename, { throwIfNoEntry: false });
    if (!stat) return;
    const real = fs.realpathSync(filename);
    const bundledLibrary = path.dirname(real) === libraries && /^lib\..*\.d\.ts$/.test(path.basename(real));
    if (
      !stat.isFile() ||
      (!bundledLibrary && real !== compilerManifest && !withinDirectory(project, real)) ||
      filesLeft < 1 ||
      stat.size > bytesLeft
    ) {
      complete = false;
      return;
    }
    filesLeft--;
    bytesLeft -= stat.size;
    return ts.sys.readFile(real);
  }

  return { readFile, isComplete: () => complete };
}

function typecheckConfig(
  filename: string,
  text: string,
  inputs: ReturnType<typeof previewInputs>,
): ts.Diagnostic[] | undefined {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    filename,
    {},
    {
      ...ts.sys,
      readFile: (file) => (samePath(file, filename) ? text : inputs.readFile(file)),
      onUnRecoverableConfigFileDiagnostic: () => {},
    },
  );
  if (
    !inputs.isComplete() ||
    !parsed ||
    parsed.errors.length ||
    parsed.options.noCheck ||
    parsed.projectReferences?.length ||
    parsed.fileNames.length > MAX_PREVIEW_FILES ||
    !parsed.fileNames.some((file) => /(?<!\.d)\.[cm]?tsx?$/i.test(file))
  )
    return;
  const host = ts.createCompilerHost(parsed.options);
  host.readFile = inputs.readFile;
  const program = ts.createProgram(parsed.fileNames, parsed.options, host);
  if (!inputs.isComplete()) return;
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
  const inputs = previewInputs(root);
  if (isSharedConfig(root, absolute, inputs.readFile) || !inputs.isComplete()) return;

  const start = property.initializer.getStart(sourceFile);
  const end = property.initializer.end;
  const before = typecheckConfig(absolute, text, inputs);
  if (!before) return;
  const after = typecheckConfig(absolute, text.slice(0, start) + 'true' + text.slice(end), inputs);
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
