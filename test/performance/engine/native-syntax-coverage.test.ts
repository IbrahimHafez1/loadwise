// Rules read the compiler through the live `ts` binding, which is the native adapter under
// `--engine native`. A `ts.*` member the adapter lacks throws for every file the rule visits, and
// the checker then skips the whole file, so each member a rule reads must exist on the adapter.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { executable } from '../../../lib/performance/engine/native-runtime.js';
import { packageRoot } from '../../../lib/shared/package-root.js';

const [major, minor] = process.versions.node.split('.').map(Number);
let skip: string | false = major < 22 || (major === 22 && minor < 13) ? 'native requires Node 22.13+' : false;
try {
  if (!skip) executable();
} catch {
  skip = 'optional native compiler is absent';
}

// Site fixes run inside `withSyntax(bundled, ...)`, and the contracts command never selects the
// native compiler, so their members come from the bundled module.
const bundledOnly = [/^lib\/(performance|reliability|security)\/site-fixes\//, /^lib\/performance\/contracts\//];
const usesLiveBinding = /import \{[^}]*\bts\b[^}]*\} from '[./]+(performance\/)?engine\/compiler\.js'/;

function sourceFiles(folder: string): string[] {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : sourceFiles(file);
    return /\.c?ts$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [file] : [];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

// The members `sourceFile` reads that `adapter` cannot supply, each with its line.
function missingMembers(sourceFile: ts.SourceFile, adapter: object): { line: number; member: string }[] {
  const missing: { line: number; member: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'ts') {
      const member = node.name.text;
      const parent = node.parent;
      const nested = ts.isPropertyAccessExpression(parent) && parent.expression === node ? parent : undefined;
      const optionalCall = ts.isCallExpression(parent) && parent.expression === node ? parent : undefined;
      const value: unknown = Reflect.get(adapter, member);
      // `ts.Enum?.Member ?? fallback` and `ts.helper?.()` already tolerate a missing member.
      const tolerated = (nested ?? optionalCall)?.questionDotToken !== undefined;
      let absent: string | undefined;
      if (value === undefined && !tolerated) absent = member;
      else if (nested && !tolerated && isRecord(value) && !(nested.name.text in value))
        absent = `${member}.${nested.name.text}`;
      if (absent) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        missing.push({ line, member: `ts.${absent}` });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return missing;
}

test('a missing member is tolerated behind an optional call, not a direct one', () => {
  const source = 'ts.createProgram?.([], {});\nts.createProgram([], {});';
  const sourceFile = ts.createSourceFile('sample.ts', source, ts.ScriptTarget.Latest, true);
  assert.deepEqual(missingMembers(sourceFile, {}), [{ line: 2, member: 'ts.createProgram' }]);
});

test('an absent enum member is tolerated behind `?.`, not a plain access', () => {
  const source = 'ts.SyntaxKind?.Missing ?? 0;\nts.SyntaxKind.Missing;';
  const sourceFile = ts.createSourceFile('sample.ts', source, ts.ScriptTarget.Latest, true);
  assert.deepEqual(missingMembers(sourceFile, { SyntaxKind: {} }), [{ line: 2, member: 'ts.SyntaxKind.Missing' }]);
});

test('every ts member a rule reads exists on the native syntax adapter', { skip }, async () => {
  const { default: nativeSyntax } = await import('../../../lib/performance/engine/native-syntax.js');
  const missing: string[] = [];
  for (const file of sourceFiles(path.join(packageRoot, 'lib'))) {
    const relative = path.relative(packageRoot, file).replaceAll('\\', '/');
    const text = fs.readFileSync(file, 'utf8');
    if (!usesLiveBinding.test(text) || bundledOnly.some((pattern) => pattern.test(relative))) continue;
    const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    for (const { line, member } of missingMembers(sourceFile, nativeSyntax))
      missing.push(`${relative}:${line} ${member}`);
  }
  assert.deepEqual(missing, []);
});

test('findAncestor treats false, true and quit as TypeScript does', { skip }, async () => {
  const { default: nativeSyntax } = await import('../../../lib/performance/engine/native-syntax.js');
  const sourceFile = ts.createSourceFile('sample.ts', 'value;', ts.ScriptTarget.Latest, true);
  const [statement] = sourceFile.statements;
  assert.ok(statement && ts.isExpressionStatement(statement));
  for (const verdict of [false, true, 'quit'] as const) {
    const walk = (findAncestor: typeof ts.findAncestor): { match: ts.Node | undefined; visited: ts.Node[] } => {
      const visited: ts.Node[] = [];
      const match: ts.Node | undefined = findAncestor(statement.expression, (node): boolean | 'quit' => {
        visited.push(node);
        return node === statement ? verdict : false;
      });
      return { match, visited };
    };
    assert.deepEqual(walk(nativeSyntax.findAncestor), walk(ts.findAncestor), `verdict ${verdict}`);
  }
});
