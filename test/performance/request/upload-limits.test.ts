import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { applyFixes } from '../../../lib/performance/cli/fix-cli.js';
import { scanWithFixes, dedent } from '../site-fix-helpers.js';
import type { Finding } from '../../../lib/shared/types.js';
import { noteOf, fileOf, fixOf } from '../../types/finding-fix.js';

// The fix adds the size constant after the imports and then edits the call, as two hunks.
function callChange(finding: Finding) {
  assert.equal(fixOf(finding).changes.length, 2);
  const [declaration, call] = fixOf(finding).changes;
  assert.ok(declaration.after.includes('const MAX_UPLOAD_FILE_SIZE_BYTES = 10 * 1024 * 1024;'));
  return { before: dedent(call.before), after: dedent(call.after) };
}

const files = {
  'node_modules/@nestjs/platform-express/index.d.ts': `
    export declare function FileInterceptor(field: string, options?: any): any;
    export declare function FilesInterceptor(field: string, max?: number, options?: any): any;
    export declare function AnyFilesInterceptor(options?: any): any;
  `,
  'node_modules/multer/index.d.ts': `declare function multer(options?: any): any;\nexport default multer;`,
  'node_modules/other/index.d.ts': `export declare function FileInterceptor(field: string): any;`,
};

function scan(context: TestContext, source: string) {
  return scanWithFixes(context, { ...files, 'src/app.ts': source }).findings.filter(
    (finding) => finding.ruleId === 'upload-without-size-limit',
  );
}

test('previews the upload size policy and leaves the endpoint unchanged under --fix --yes', async (context) => {
  const source = `import { FileInterceptor } from '@nestjs/platform-express';\nexport const a = FileInterceptor('file');\n`;
  const findings = scan(context, source);
  assert.equal(findings.length, 1);
  assert.equal(
    callChange(findings[0]).after,
    `export const a = FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_FILE_SIZE_BYTES } });`,
  );
  assert.equal(fixOf(findings[0]).requiresReview, true);
  assert.match(noteOf(findings[0]), /placeholder.*real upload/);
  await applyFixes(findings, { all: true });
  assert.equal(fs.readFileSync(fileOf(findings[0]), 'utf8'), source);
});

test('adds limits to a literal without them, and fileSize to limits without it', (context) => {
  const findings = scan(
    context,
    `import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
export const a = FileInterceptor('file', { dest: 'x' });
export const b = FilesInterceptor('files', 3, { limits: { files: 3 } });
`,
  );
  assert.equal(findings.length, 2);
  assert.ok(findings.every((finding) => fixOf(finding).requiresReview));
  assert.match(callChange(findings[0]).after, /\{ dest: 'x', limits: \{ fileSize: MAX_UPLOAD_FILE_SIZE_BYTES \} \}/);
  assert.match(callChange(findings[1]).after, /\{ limits: \{ files: 3, fileSize: MAX_UPLOAD_FILE_SIZE_BYTES \} \}/);
});

test('adds the property on its own line in a multi-line literal', (context) => {
  const findings = scan(
    context,
    `import { FileInterceptor } from '@nestjs/platform-express';
export const a = FileInterceptor('file', {
  dest: 'x',
});
`,
  );
  assert.match(callChange(findings[0]).after, /dest: 'x',\nlimits: \{ fileSize: MAX_UPLOAD_FILE_SIZE_BYTES \},/);
});

test('reports multer() without limits', (context) => {
  const findings = scan(context, `import multer from 'multer';\nexport const upload = multer();\n`);
  assert.equal(findings.length, 1);
});

test('skips fileSize, spreads, non-literal options and unrelated packages', (context) => {
  const findings = scan(
    context,
    `import { FileInterceptor, AnyFilesInterceptor } from '@nestjs/platform-express';
import { FileInterceptor as Other } from 'other';
const shared = {};
export const a = FileInterceptor('file', { limits: { fileSize: 5 } });
export const b = FileInterceptor('file', { ...shared });
export const c = FileInterceptor('file', shared);
export const d = Other('file');
export const e = AnyFilesInterceptor({ limits: shared });
`,
  );
  assert.equal(findings.length, 0);
});

// Every line marked `// reported`, and only those, has a finding.
function assertMarkedLines(
  context: TestContext,
  source: string,
  { file = 'src/app.ts', overrides = {} }: { file?: string; overrides?: Record<string, string> } = {},
) {
  const expected = source.split('\n').flatMap((line, index) => (line.includes('// reported') ? [index + 1] : []));
  const findings = scanWithFixes(context, { ...files, ...overrides, [file]: source }).findings.filter(
    (finding) => finding.ruleId === 'upload-without-size-limit',
  );
  assert.deepEqual(
    findings.map((finding) => finding.line).sort((a = 0, b = 0) => a - b),
    expected,
  );
}

test('reads quoted keys, shorthand limits and a typed multer member like before', (context) => {
  assertMarkedLines(
    context,
    `import { FileInterceptor } from '@nestjs/platform-express';
declare const lib: { multer: typeof import('multer').default };
const limits = { fileSize: 5 };
export const a = FileInterceptor('file', { 'limits': { 'fileSize': 5 } });
export const b = FileInterceptor('file', { 'limits': { files: 3 } }); // reported
export const c = FileInterceptor('file', { limits });
export const d = lib.multer(); // reported
export const e = lib.multer({ limits: { fileSize: 5 } });
`,
  );
});

test('resolves aliased Nest imports and namespace members', (context) => {
  assertMarkedLines(
    context,
    `import { FileInterceptor as Upload, FilesInterceptor as multer } from '@nestjs/platform-express';
import * as nest from '@nestjs/platform-express';
export const a = Upload('file'); // reported
export const b = Upload('file', { limits: { fileSize: 5 } });
export const c = multer('files', 2); // reported
export const d = multer('files', 2, { limits: { fileSize: 5 } });
export const e = nest.FileInterceptor('file'); // reported
export const f = nest['FilesInterceptor']('files', 2); // reported
export const g = nest.AnyFilesInterceptor({ limits: { fileSize: 5 } });
`,
  );
});

test('resolves a parenthesized callee', (context) => {
  assertMarkedLines(
    context,
    `import { FileInterceptor } from '@nestjs/platform-express';
export const a = (FileInterceptor)('file'); // reported
export const b = (FileInterceptor)('file', { limits: { fileSize: 5 } });
`,
  );
});

test('resolves multer and Nest helpers bound by CommonJS require in a script', (context) => {
  assertMarkedLines(
    context,
    `const upload = require('multer');
const { FileInterceptor: Intercept } = require('@nestjs/platform-express');
exports.a = upload(); // reported
exports.b = upload({ limits: { fileSize: 5 } });
exports.c = Intercept('file'); // reported
exports.d = Intercept('file', { limits: { fileSize: 5 } });
`,
    {
      file: 'src/app.cjs',
      overrides: { 'node_modules/multer/index.d.ts': `declare function multer(options?: any): any;\nexport = multer;` },
    },
  );
});

test('reads static computed keys and stays quiet behind dynamic ones', (context) => {
  assertMarkedLines(
    context,
    `import { FileInterceptor } from '@nestjs/platform-express';
declare const key: string;
export const a = FileInterceptor('file', { ['limits']: { files: 3 } }); // reported
export const b = FileInterceptor('file', { ['limits']: { [\`fileSize\`]: 5 } });
export const c = FileInterceptor('file', { limits: { files: 3 }, [key]: 1 });
export const d = FileInterceptor('file', { limits: { files: 3, [key]: 1 } });
`,
  );
});

test('treats an unset limits or fileSize value as missing, and 0 as a limit', (context) => {
  assertMarkedLines(
    context,
    `import { FileInterceptor } from '@nestjs/platform-express';
export const a = FileInterceptor('file', { limits: { fileSize: undefined } }); // reported
export const b = FileInterceptor('file', { limits: { fileSize: null } }); // reported
export const c = FileInterceptor('file', { limits: { fileSize: void 0 } }); // reported
export const d = FileInterceptor('file', { limits: undefined }); // reported
export const e = FileInterceptor('file', { limits: null }); // reported
export const f = FileInterceptor('file', { limits: { fileSize: 0 } });
export const negativeZero = FileInterceptor('file', { limits: { fileSize: -0 } });
export const positiveZero = FileInterceptor('file', { limits: { fileSize: +0 } });
export function g() {
  const undefined = 5;
  return FileInterceptor('file', { limits: { fileSize: undefined } });
}
`,
  );
});

test('lets the last write of limits and fileSize decide', (context) => {
  assertMarkedLines(
    context,
    `import { FileInterceptor } from '@nestjs/platform-express';
declare const shared: object;
export const a = FileInterceptor('file', { limits: { fileSize: 5 }, ...{ limits: { files: 1 } } }); // reported
export const b = FileInterceptor('file', { limits: { fileSize: 5, ...{ fileSize: undefined } } }); // reported
export const c = FileInterceptor('file', { ...shared, limits: { files: 3 } }); // reported
export const d = FileInterceptor('file', { ...{ limits: {} }, limits: { fileSize: 5 } });
export const e = FileInterceptor('file', { ...shared, limits: { fileSize: 5 } });
export const f = FileInterceptor('file', { limits: { files: 1 }, ...shared });
export const g = FileInterceptor('file', { limits: { fileSize: undefined, ...shared } });
`,
  );
});

test('stays quiet on inherited limits and fileSize', (context) => {
  assertMarkedLines(
    context,
    `import multer from 'multer';
const inheritedLimit = { fileSize: 5 };
const inheritedOptions = { limits: inheritedLimit };
export const outerInherited = multer({ __proto__: inheritedOptions, ...{} });
export const innerInherited = multer({ limits: { __proto__: inheritedLimit, ...{} } });
export const ownLimit = multer({ __proto__: inheritedOptions, limits: { fileSize: 5 } });
export const ownUnset = multer({ __proto__: inheritedOptions, limits: undefined }); // reported
export const nullPrototype = multer({ __proto__: null, ...{} }); // reported
export const computedPrototypeKey = multer({ ['__proto__']: inheritedOptions }); // reported
export const unspreadPrototype = multer({ ...{ __proto__: inheritedOptions } }); // reported
`,
  );
});

test('keeps accessor-backed spread values unknown', (context) => {
  assertMarkedLines(
    context,
    `import multer from 'multer';
export const directGetter = multer({ get limits() { return { fileSize: 5 }; } });
export const nestedGetter = multer({ limits: { get fileSize() { return 5; } } });
export const spreadGetter = multer({ limits: { ...{
  get files() { this.fileSize = 5; return 1; },
  fileSize: undefined,
} } });
export const nestedSpreadGetter = multer({ ...{
  ...{ get storage() { this.limits = { fileSize: 5 }; return undefined; }, limits: undefined },
} });
export const unrelatedGetter = multer({ get storage() { return undefined; } }); // reported
`,
  );
});
