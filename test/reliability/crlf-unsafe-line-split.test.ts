import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { checkCrlfLineSplit } from '../../lib/reliability/crlf-line-split.js';
import { withProgram } from '../performance/helpers.js';
import type { Finding } from '../../lib/shared/types.js';

function scan(source: string): Finding[] {
  return withProgram(source, {}, (program, sourceFile) =>
    checkCrlfLineSplit(sourceFile, 'main.ts', program.getTypeChecker()),
  );
}

function reportedFinding(source: string): Finding {
  const findings = scan(source);
  assert.equal(findings.length, 1, source);
  assert.equal(findings[0].ruleId, 'crlf-unsafe-line-split', source);
  assert.ok(findings[0].contextualReason, source);
  return findings[0];
}

function assertReported(sources: readonly string[]): void {
  sources.forEach(reportedFinding);
}

function assertQuiet(sources: readonly string[]): void {
  for (const source of sources) assert.deepEqual(scan(source), [], source);
}

test('CRLF checking resolves repeated aliases near-linearly even when functions reuse names', (context) => {
  const functionCount = 48;
  const source =
    "import { readFileSync } from 'node:fs';\n" +
    Array.from(
      { length: functionCount },
      (_, index) =>
        `export function read${index}(file: string) {
          const text = readFileSync(file, 'utf8');
          const lines = text.split('\\n');
          return lines.includes('ready');
        }`,
    ).join('\n');
  withProgram(source, {}, (program, sourceFile) => {
    const checker = program.getTypeChecker();
    const resolution = context.mock.method(checker, 'getSymbolAtLocation');
    const findings = checkCrlfLineSplit(sourceFile, 'main.ts', checker);
    assert.equal(findings.length, functionCount);
    const aliasLookups = resolution.mock.calls.filter(
      ({ arguments: [node] }) => ts.isIdentifier(node) && (node.text === 'lines' || node.text === 'text'),
    );
    assert.ok(aliasLookups.length < functionCount * 10, `${aliasLookups.length} alias resolutions`);
  });
});

test('crlf-unsafe-line-split reports file lines split on a bare newline and compared exactly', () => {
  assertReported([
    "import fs from 'node:fs';\nconst lines = fs.readFileSync('CHANGELOG.md', 'utf8').split('\\n');\nexport const start = lines.indexOf('## [Unreleased]');",
    "import { readFileSync } from 'fs';\nexport function has(path: string): boolean {\n  for (const line of readFileSync(path, 'utf8').split('\\n')) if (line === 'enabled') return true;\n  return false;\n}",
    "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines.some((line) => line.endsWith(':end'));",
    "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.md', 'utf8').split('\\n');\nexport const index = lines.findIndex((line) => /^---$/.test(line));",
    "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.md', 'utf8').split('\\n');\nexport const titles = lines.filter((line) => line.match(/^# Title$/));",
    "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const kept = lines.filter((line) => line !== '---');",
    "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const first = lines[0] === '---';",
    "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\nlet count = 0;\nfor (let i = 0; i < lines.length; i++) {\n  const line = lines[i];\n  if (line === 'END') count++;\n}\nexport { count };",
  ]);
});

test('crlf-unsafe-line-split resolves fs through aliases, requires, namespaces and fs/promises', () => {
  assertReported([
    "import { readFileSync as read } from 'fs';\nexport const has = read('a.txt', 'utf8').split('\\n').includes('x');",
    "const fs = require('fs');\nconst text = fs.readFileSync('a.txt').toString();\nconst lines = text.split('\\n');\nexport const has = lines.includes('x');",
    "const { readFileSync } = require('node:fs');\nexport const has = readFileSync('a.txt', 'latin1').split('\\n').includes('x');",
    "import * as fs from 'fs';\nexport const has = (fs.readFileSync('a.txt', { encoding: 'utf8' })).split('\\n').includes('x');",
    "import { readFile } from 'node:fs/promises';\nexport async function has(path: string) {\n  const text = await readFile(path, 'utf8');\n  return text.split('\\n').includes('x');\n}",
    "import { promises as fsp } from 'fs';\nexport async function kind(path: string) {\n  for (const line of (await fsp.readFile(path)).toString().split('\\n')) {\n    switch (line) {\n      case 'a':\n        return 1;\n    }\n  }\n}",
    "import fs from 'fs';\nexport async function has(path: string) {\n  return (await fs.promises.readFile(path, 'utf8')).split('\\n').includes('x');\n}",
  ]);
});

test('crlf-unsafe-line-split follows direct array bindings into exact comparisons', () => {
  const read = "import { readFileSync } from 'node:fs';\n";
  const sources = [
    `${read}const [header] = readFileSync('a.csv', 'utf8').split('\\n');\nexport const matched = header === 'id,name';`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nlines[0] = lines[0].trimEnd();\nconst [, second] = lines;\nexport const matched = second === 'END';`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nconst [first] = lines;\nlines.fill('END');\nexport const matched = first === 'END';`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\n{\n  const [first] = lines;\n  const matched = first === 'END';\n}\nlines.fill('END');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nif (process.env.NORMALIZE) { lines.fill('END'); }\n{\n  const [first] = lines;\n  const matched = first === 'END';\n}`,
  ];
  assert.deepEqual(
    sources.map((source) => {
      const { line, column } = reportedFinding(source);
      return [line, column];
    }),
    [
      [2, 18],
      [2, 15],
      [2, 15],
      [2, 15],
      [2, 15],
    ],
  );
});

test('crlf-unsafe-line-split excludes normalized and absent destructured lines', () => {
  const read = "import { readFileSync } from 'node:fs';\n";
  assertQuiet([
    `${read}const [first] = readFileSync('a.txt', 'utf8').split(/\\r?\\n/);\nexport const matched = first === 'END';`,
    `${read}const [first] = readFileSync('a.txt', 'utf8').split('\\n');\nexport const matched = first.trimEnd() === 'END';`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nlines[1] = lines[1].trimEnd();\nconst [, second] = lines;\nexport const matched = second === 'END';`,
    `${read}const [, second] = readFileSync('a.txt', 'utf8').split('\\n', 1);\nexport const matched = second === 'END';`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nlines.fill('END');\n{\n  const [first] = lines;\n  const matched = first === 'END';\n}`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n', 1);\nlines[0] = 'END';\n{\n  const [first] = lines;\n  const matched = first === 'END';\n}`,
  ]);
});

test('crlf-unsafe-line-split preserves overwrite order across if branches', () => {
  const read = "import { readFileSync } from 'node:fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\n";
  assertQuiet([
    `${read}lines.fill('END');\nif (process.env.CHECK) {\n  const [first] = lines;\n  const matched = first === 'END';\n}`,
    `${read}if (process.env.CHECK) {\n  lines.fill('END');\n  { const [first] = lines; const matched = first === 'END'; }\n}`,
  ]);
  for (const source of [
    `${read}if (process.env.CHECK) { lines.fill('END'); }\nelse { const [first] = lines; const matched = first === 'END'; }`,
    `${read}if (process.env.CHECK) lines.fill('END');\nelse lines[0] === 'END';`,
    `${read}if (process.env.NORMALIZE) { lines.fill('END'); }\nif (process.env.CHECK) { const [first] = lines; const matched = first === 'END'; }`,
    `${read}if (process.env.CHECK) { const [first] = lines; lines.fill('END'); const matched = first === 'END'; }`,
  ]) {
    const { line, column } = reportedFinding(source);
    assert.deepEqual([line, column], [2, 15], source);
  }
});

test('crlf-unsafe-line-split preserves overwrite order into try bodies', () => {
  const read = "import { readFileSync } from 'node:fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\n";
  assertQuiet([
    `${read}lines.fill('END');\ntry { const [first] = lines; const matched = first === 'END'; } catch {}`,
    `${read}lines.fill('END');\ntry { try { const [first] = lines; const matched = first === 'END'; } finally {} } catch {}`,
  ]);
  assertReported([
    `${read}try { const [first] = lines; lines.fill('END'); const matched = first === 'END'; } catch {}`,
    `${read}try { lines.fill('END'); } catch { const [first] = lines; const matched = first === 'END'; }`,
  ]);
});

test('crlf-unsafe-line-split keeps finally captures when a try overwrite may fail', () => {
  const read = "import { readFileSync } from 'node:fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\n";
  const overwrite = "try { lines.fill('END'); } finally { const [first] = lines; const matched = first === 'END'; }";
  const freeze = 'Object.freeze(lines);\n';
  for (const setup of ['', freeze]) {
    const { line, column } = reportedFinding(read + setup + overwrite);
    assert.deepEqual([line, column], [2, 15]);
  }
});

test('crlf-unsafe-line-split reads quoting, parentheses, trims before the split and nested callbacks', () => {
  assertReported([
    "import { readFileSync } from 'fs';\nexport const has = readFileSync('a.txt', 'utf8').split(\"\\n\").includes('x');",
    "import { readFileSync } from 'fs';\nexport const has = readFileSync('a.txt', 'utf8').split(`\\n`).includes('x');",
    "import { readFileSync } from 'fs';\nconst NL = '\\n';\nexport const has = ((readFileSync('a.txt', 'utf8') as string)).trim().split(NL).includes('x');",
    "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\nconst seen: string[] = [];\nlines.forEach((line) => {\n  [1, 2].forEach(() => {\n    if (line === 'x') seen.push(line);\n  });\n});\nexport { seen };",
    "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\nconst isMarker = (line: string) => line === '<!-- end -->';\nexport const found = lines.some(isMarker);",
  ]);
});

test('crlf-unsafe-line-split follows the text and lines through functions in the same file', () => {
  assertReported([
    "import { readFileSync } from 'fs';\nfunction parse(text: string) {\n  return text.split('\\n').find((line) => line === 'x');\n}\nexport const found = parse(readFileSync('a.txt', 'utf8'));",
    "import { readFileSync } from 'fs';\nfunction readLines(path: string): string[] {\n  return readFileSync(path, 'utf8').split('\\n');\n}\nexport const has = readLines('a.txt').includes('x');",
  ]);
});

test('CRLF comparisons follow deferred file promises and typed fs callbacks', () => {
  const fixtures = [
    {
      lines: [
        "import { readFile } from 'node:fs/promises';",
        'export async function check(file: string) {',
        "  const pending = readFile(file, 'utf8');",
        '  const text = await pending;',
        "  return text.split('\\n').includes('ready');",
        '}',
      ],
      position: [5, 10],
    },
    {
      lines: [
        "import { readFile } from 'node:fs';",
        'export function check(file: string, report: (value: boolean) => void) {',
        "  readFile(file, { encoding: 'utf8' }, (error: Error | null, text: string) => {",
        '    if (error) return;',
        "    report(text.split('\\n').includes('ready'));",
        '  });',
        '}',
      ],
      position: [5, 12],
    },
    {
      lines: [
        "import * as fs from 'node:fs';",
        'function onRead(error: Error | null, text: string) {',
        '  if (error) return;',
        "  console.log(text.split('\\n').includes('ready'));",
        '}',
        "fs.readFile('fixture.txt', 'utf8', onRead);",
      ],
      position: [4, 15],
    },
  ];
  for (const { lines, position } of fixtures) {
    const source = lines.join('\n');
    const { line, column } = reportedFinding(source);
    assert.deepEqual([line, column], position, source);
  }
  assertQuiet([
    "import { readFile } from 'node:fs/promises'; export async function check(file: string) { const pending = readFile(file, 'utf8'); const text = await pending; return text.split(/\\r?\\n/).includes('ready'); }",
    "import { readFile } from 'node:fs'; export function check(file: string) { readFile(file, (error: Error | null, buffer: Buffer) => { if (!error) console.log(buffer.includes('ready')); }); }",
    "import { readFile } from 'node:fs'; export function check(readFile: Function, file: string) { readFile(file, 'utf8', (error: Error | null, text: string) => { if (!error) console.log(text.split('\\n').includes('ready')); }); }",
    "import { readFile } from 'node:fs'; readFile('fixture.txt', 'utf8', (error, text) => { if (error) return; text = 'ready'; console.log(text.split('\\n').includes('ready')); });",
    "import { execFile } from 'node:child_process'; execFile('helper', { encoding: 'utf8' }, (error, text) => { if (!error) console.log(text.split('\\n').includes('ready')); });",
  ]);
});

test('CRLF file callback data stays within the originating invocation', () => {
  const read = "import { readFile } from 'node:fs';\n";
  const registration = "\nreadFile('fixture.txt', 'utf8', onRead);";
  const callback = 'function onRead(error: Error | null, text: string) {';
  assertQuiet([
    read + callback + ' return text; }' + registration + "\nonRead(null, 'ready').split('\\n').includes('ready');",
    read + callback + " return text.split('\\n'); }" + registration + "\nonRead(null, 'ready').includes('ready');",
  ]);
  assertReported([
    read +
      'function passthrough(text: string) { return text; }\n' +
      callback +
      " if (!error) console.log(passthrough(text).split('\\n').includes('ready')); }" +
      registration,
  ]);
});

test('crlf-unsafe-line-split reports the pre-fix changelog fold, where the heading lookup sits in another function', () => {
  const source = [
    "import fs from 'node:fs';",
    "const UNRELEASED_HEADING = '## [Unreleased]';",
    'function addToUnreleased(lines: string[], entry: string): void {',
    '  const start = lines.indexOf(UNRELEASED_HEADING);',
    '  if (start === -1) throw new Error(`no heading`);',
    "  let end = lines.findIndex((line, index) => index > start && line.startsWith('## '));",
    '  if (end === -1) end = lines.length;',
    "  while (lines[end - 1].trim() === '') end--;",
    '  lines.splice(end, 0, entry);',
    '}',
    'export function fold(changelogPath: string, entries: string[]): void {',
    "  const lines = fs.readFileSync(changelogPath, 'utf8').split('\\n');",
    '  for (const entry of entries) addToUnreleased(lines, entry);',
    "  fs.writeFileSync(changelogPath, lines.join('\\n'));",
    '}',
  ].join('\n');
  const findings = scan(source);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 12);
  assert.match(findings[0].message, /comparison on line 4 /);
  assertQuiet([source.replace("split('\\n')", 'split(/\\r?\\n/)')]);
});

test('crlf-unsafe-line-split stays quiet when line endings are handled or the comparison is not exact', () => {
  const read = "import { readFileSync } from 'fs';\n";
  assertQuiet([
    `${read}export const has = readFileSync('a.txt', 'utf8').split(/\\r?\\n/).includes('x');`,
    `${read}export const has = readFileSync('a.txt', 'utf8').replaceAll('\\r\\n', '\\n').split('\\n').includes('x');`,
    `${read}export const has = readFileSync('a.txt', 'utf8').replace(/\\r\\n/g, '\\n').split('\\n').includes('x');`,
    `${read}const text = readFileSync('a.txt', 'utf8').replace(/\\r/g, '');\nexport const has = text.split('\\n').includes('x');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines.some((line) => line.trim() === 'x');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines.some((line) => line.trimEnd() === 'x');`,
    `${read}export const has = readFileSync('a.txt', 'utf8').split('\\n').map((line) => line.trimEnd()).includes('x');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines.filter((line) => line.startsWith('## '));`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines.some((line) => line.replace(/\\r$/, '') === 'x');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const trailing = lines.at(-1) === '' || lines[lines.length - 1] === '';`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const kept = Number(lines.includes('')) + lines.indexOf('');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nfor (let i = 0; i < lines.length; i++) lines[i] = lines[i].trimEnd();\nexport const has = lines.includes('x');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines.some((line) => /^---$/m.test(line) || /^end\\s*$/.test(line));`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines.some((line) => line.endsWith('\\r'));`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const out = lines.join('\\n');`,
  ]);
});

test('crlf-unsafe-line-split stays quiet for text that is not read from a file or split on another separator', () => {
  assertQuiet([
    "const text = 'a\\nb';\nexport const has = text.split('\\n').includes('a');",
    "export async function has(url: string) {\n  const text = await (await fetch(url)).text();\n  return text.split('\\n').includes('x');\n}",
    "import { readFileSync } from 'fs';\nexport const has = readFileSync('a.csv', 'utf8').split(',').includes('x');",
    "import { readFileSync } from 'fs';\nexport const has = String(readFileSync('a.txt')).length > 0 && readFileSync('a.txt').includes('x');",
    "function readFileSync(path: string, encoding: string): string {\n  return path + encoding;\n}\nexport const has = readFileSync('a.txt', 'utf8').split('\\n').includes('x');",
    "import { readFileSync } from './local-fs.js';\nexport const has = readFileSync('a.txt', 'utf8').split('\\n').includes('x');",
    "import { readFile } from 'fs/promises';\nexport function has(path: string) {\n  return readFile(path, 'utf8').then(String);\n}",
  ]);
});

test('crlf-unsafe-line-split skips test sources', () => {
  const source =
    "import { readFileSync } from 'fs';\nexport const has = readFileSync('a.txt', 'utf8').split('\\n').includes('x');";
  const findings = withProgram(source, {}, (program, sourceFile) =>
    checkCrlfLineSplit(sourceFile, 'test/fixtures.test.ts', program.getTypeChecker()),
  );
  assert.deepEqual(findings, []);
});

test('crlf-unsafe-line-split stays quiet for positioned suffixes, rewritten loop bindings and unrelated calls', () => {
  const read = "import { readFileSync } from 'fs';\n";
  assertQuiet([
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines.some((line) => line.endsWith('A', 1));`,
    `${read}export function has(path: string) {\n  for (let line of readFileSync(path, 'utf8').split('\\n')) {\n    line = line.trimEnd();\n    if (line === 'A') return true;\n  }\n  return false;\n}`,
    `${read}function identity(text: string) { return text; }\nexport const raw = identity(readFileSync('a.txt', 'utf8'));\nexport const found = identity('A\\nB').split('\\n').includes('A');`,
    `${read}function split(text: string) { return text.split('\\n'); }\nexport const raw = split(readFileSync('a.txt', 'utf8'));\nexport const found = split('A\\nB').includes('A');`,
  ]);
});

test('crlf-unsafe-line-split stays quiet for optional regex suffixes and byte encodings', () => {
  const read = "import { readFileSync } from 'fs';\n";
  assertQuiet([
    `${read}export const found = readFileSync('a.txt', 'utf8').split('\\n').some((line) => /$/.test(line));`,
    `${read}export const found = readFileSync('a.txt', 'utf8').split('\\n').some((line) => /.*$/.test(line));`,
    `${read}export const found = readFileSync('a.txt', 'utf8').split('\\n').some((line) => /END?$/.test(line));`,
    `${read}export const found = readFileSync('a.txt', 'utf8').split('\\n').some((line) => /END|STOP$/.test(line));`,
    `${read}export const found = readFileSync('a.txt', 'hex').split('\\n').includes('AB');`,
    `${read}export const found = readFileSync('a.txt', { encoding: 'base64' }).split('\\n').includes('QQ');`,
    `${read}export const found = readFileSync('a.txt').toString('base64url').split('\\n').includes('QQ');`,
    `${read}export const found = readFileSync('a.txt', 'hex').toString().split('\\n').includes('AB');`,
    `${read}export function has(encoding: BufferEncoding) { return readFileSync('a.txt', { encoding }).split('\\n').includes('AB'); }`,
  ]);
});

test('crlf-unsafe-line-split follows known text encodings and literal regex suffixes', () => {
  const read = "import { readFileSync } from 'fs';\n";
  assertReported([
    `${read}const encoding = 'UTF-8';\nexport const found = readFileSync('a.txt', { encoding }).split('\\n').some((line) => /STOP$/.test(line));`,
    `${read}export const found = readFileSync('a.txt', { encoding: null }).toString('utf16le').split('\\n').some((line) => /^STOP$/.test(line));`,
    `${read}export const found = readFileSync('a.txt').toString().split('\\n').includes('STOP');`,
    `${read}export const found = readFileSync('a.txt', { flag: 'r' }).toString(undefined).split('\\n').includes('STOP');`,
  ]);
});

test('crlf-unsafe-line-split reports individual blank lines, partially edited arrays, decoded conversions and unrelated CR mentions', () => {
  const read = "import { readFileSync } from 'fs';\n";
  assertReported([
    `${read}export const content = readFileSync('a.txt', 'utf8').split('\\n').filter((line) => line !== '');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nlines[0] = lines[0].trimEnd();\nexport const found = lines.includes('END');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nlines[0] = lines[0].trimEnd();\nexport const found = lines[1] === 'END';`,
    `${read}export const found = readFileSync('a.txt', 'utf8').toString().split('\\n').includes('END');`,
    `${read}// Some input includes \\r.\nexport const found = readFileSync('a.txt', 'utf8').split('\\n').includes('END');`,
    `${read}export const other = /\\r?\\n/;\nexport const found = readFileSync('a.txt', 'utf8').split('\\n').includes('END');`,
  ]);
  assertQuiet([
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nlines[0] = lines[0].trimEnd();\nexport const found = lines[0] === 'END' || lines.at(0) === 'END';`,
  ]);
});

test('crlf-unsafe-line-split excludes truncated conversions, non-line access and replacement values', () => {
  const read = "import { readFileSync } from 'fs';\n";
  assertQuiet([
    `${read}export const found = readFileSync('a.txt').toString('utf8', 0, 1).split('\\n').includes('A');`,
    `${read}for (let line of readFileSync('a.txt', 'utf8').split('\\n')) { [line] = ['A']; if (line === 'A') break; }`,
    `${read}for (let line of readFileSync('a.txt', 'utf8').split('\\n')) { ({ line } = { line: 'A' }); if (line === 'A') break; }`,
    `${read}function has(first: string, text: string, last: string) { return text.split('\\n').includes('A'); }\nconst prefix = ['first', 'A'] as const;\nexport const found = has(...prefix, readFileSync('a.txt', 'utf8'));`,
    `${read}export const found = readFileSync('a.txt', 'utf8').split('\\n', 0).includes('A');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nconst key = 'length';\nexport const found = lines[key] == '2';`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nconst alias = lines;\nalias.fill('A');\nexport const found = lines.includes('A') || lines.some((line) => line === 'A');`,
  ]);
  assertReported([
    `${read}export const found = readFileSync('a.txt', 'utf8').split('\\n', 2).includes('A');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines.includes('A');\nlines.fill('A');`,
    `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = lines[0] === 'A';\nlines[0] = 'A';`,
  ]);
});

test('crlf-unsafe-line-split skips searches when an earlier write replaces every possible split line', () => {
  const read = "import { readFileSync } from 'fs';\n";
  const limitOne = `${read}const lines = readFileSync('a.txt', 'utf8').split('\\n', 1);\nlines[0] = lines[0].trimEnd();\nexport const found = lines.includes('A');`;
  assertQuiet([limitOne]);
  assertReported([limitOne.replace("split('\\n', 1)", "split('\\n', 2)")]);
});

test('crlf-unsafe-line-split skips includes when the immediately preceding write guarantees a match', () => {
  const source =
    "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\nlines[0] = 'END';\nexport const found = lines.includes('END');";
  assertQuiet([source]);
  assertReported([
    source.replace("lines[0] = 'END';", 'lines[0] = lines[0].trimEnd();'),
    source.replace("includes('END')", "includes('END', 1)"),
    source.replace("lines[0] = 'END';", "lines[0] = 'END';\nlines[0] = 'START';"),
    source.replace("lines[0] = 'END';", "if (process.argv.length) lines[0] = 'END';"),
  ]);
});

test('crlf-unsafe-line-split keeps includes when a different invocation supplied the written array', () => {
  assertReported([
    "import { readFileSync } from 'fs';\nfunction check(a: string[], b: string[]) {\n  a[0] = 'END';\n  const found = b.includes('END');\n  return found;\n}\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\nexport const found = process.argv.includes('--write') ? check(lines, ['FIXED']) : check(['FIXED'], lines);",
  ]);
});

test('crlf-unsafe-line-split accepts a direct immutable alias for a guaranteed includes match', () => {
  const read = "import { readFileSync } from 'fs';\nconst lines = readFileSync('a.txt', 'utf8').split('\\n');\n";
  assertQuiet([`${read}const alias = lines;\nalias[0] = 'END';\nexport const found = lines.includes('END');`]);
  assertReported([
    `${read}let alias = lines;\nalias = ['OTHER'];\nalias[0] = 'END';\nexport const found = lines.includes('END');`,
    `${read}const alias = lines.slice();\nalias[0] = 'END';\nexport const found = lines.includes('END');`,
  ]);
});

test('crlf-unsafe-line-split skips explicit this, reassigned/generator callbacks, finally-overridden returns, and respects outer overwrites before catch/finally', () => {
  const cbRead = "import { readFile } from 'node:fs';\n";
  const promiseRead = "import { readFile } from 'node:fs/promises';\n";
  const syncRead = "import { readFileSync } from 'node:fs';\n";
  assertQuiet([
    `${cbRead}readFile('fixture.txt', 'utf8', function (this: void, error: Error | null, text: string) { if (error) console.log(String(error).split('\\n').includes('ready')); });`,
    `${cbRead}function onRead(error: Error | null, text: string) { console.log(text.split('\\n').includes('ready')); }\nonRead = () => {};\nreadFile('fixture.txt', 'utf8', onRead);`,
    `${cbRead}readFile('fixture.txt', 'utf8', function* (error: Error | null, text: string) { if (!error) console.log(text.split('\\n').includes('ready')); });`,
    `${cbRead}readFile('fixture.txt', 'utf8', (error: Error | null, text: string = 'ready') => { if (error) console.log(text.split('\\n').includes('ready')); });`,
    `${promiseRead}function* load() { return readFile('fixture.txt', 'utf8'); }\nexport async function check() { const value = await load(); return value.toString().split('\\n').includes('[object Generator]'); }`,
    `${syncRead}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nlines.fill('END');\ntry {} finally { const [first] = lines; console.log(first === 'END'); }`,
    `${syncRead}const lines = readFileSync('a.txt', 'utf8').split('\\n');\nlines.fill('END');\ntry {} catch { const [first] = lines; console.log(first === 'END'); }`,
    `${promiseRead}async function load() { try { return readFile('fixture.txt', 'utf8'); } finally { return 'ready'; } }\nexport async function check() { const text = await load(); return text.split('\\n').includes('ready'); }`,
  ]);
  assertReported([
    `${cbRead}readFile('fixture.txt', 'utf8', function (this: void, error: Error | null, text: string) { if (!error) console.log(text.split('\\n').includes('ready')); });`,
    `${cbRead}function onRead(error: Error | null, text: string) { console.log(text.split('\\n').includes('ready')); }\nreadFile('fixture.txt', 'utf8', onRead);`,
    `${cbRead}readFile('fixture.txt', 'utf8', function (error: Error | null, text: string) { if (!error) console.log(text.split('\\n').includes('ready')); });`,
    `${syncRead}const lines = readFileSync('a.txt', 'utf8').split('\\n');\ntry { lines.fill('END'); } finally { const [first] = lines; console.log(first === 'END'); }`,
    `${syncRead}const lines = readFileSync('a.txt', 'utf8').split('\\n');\ntry { lines.fill('END'); } catch { const [first] = lines; console.log(first === 'END'); }`,
    `${promiseRead}async function load() { try { return readFile('fixture.txt', 'utf8'); } finally { console.log('done'); } }\nexport async function check() { const text = await load(); return text.split('\\n').includes('ready'); }`,
  ]);
});
