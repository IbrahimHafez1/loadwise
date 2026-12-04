import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { tempDirectory } from '../../shared/temp-project.js';
import { scan } from '../../../lib/maintainability/scan.js';
import { attachVerifiedPrivateTypes } from '../../../lib/maintainability/unused/verified-private-types.js';
import { defaultLimits } from '../../../lib/maintainability/quality/limits.js';
import type { MaintainabilityPolicy } from '../../../lib/maintainability/types/policy.js';

const policy: MaintainabilityPolicy = { exclude: [], boundaries: [], placement: [], limits: defaultLimits };

async function application(context: TestContext, extra = {}) {
  const directory = tempDirectory(context, 'loadwise-type-proof-');
  const source = [
    'export interface ResponseData { value: string }',
    'export function read(): ResponseData { return { value: "ok" }; }',
    'export type Options = { mode: string };',
    'export function consume(options: Options): string { return options.mode; }',
  ].join('\n');
  for (const [name, text] of Object.entries({
    'package.json': '{"private":true}',
    'tsconfig.json': '{"compilerOptions":{"target":"es2022","skipLibCheck":true,"types":[]},"include":["src"]}',
    'src/store.ts': source,
    'src/index.ts':
      'import {read, consume} from "./store"; export class Api { result() { return read(); } } consume({mode:"safe"});',
    ...extra,
  })) {
    fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
    fs.writeFileSync(path.join(directory, name), text);
  }
  const { findings } = await scan(directory, policy);
  return { directory, source, findings };
}

test('verifies a batch of private type edits in memory and excludes unnameable declaration returns', async (context) => {
  const { directory, source, findings } = await application(context);
  const candidates = findings.filter((finding) => finding.suggestedRecipe === 'verified-private-types');
  assert.deepEqual(candidates.map((finding) => finding.exportName).sort(), ['Options', 'ResponseData']);
  assert.ok(candidates.every((finding) => !finding.fix));
  attachVerifiedPrivateTypes(findings, directory);
  const responseData = candidates.find((f) => f.exportName === 'ResponseData');
  assert.ok(responseData);
  assert.equal(responseData.fix, undefined);
  const options = candidates.find((f) => f.exportName === 'Options');
  assert.ok(options);
  const fix = options.fix;
  assert.ok(fix);
  assert.equal(fix.requiresReview, true);
  assert.equal(fix.changes[0].after, 'type Options = { mode: string };');
  assert.equal(fs.readFileSync(path.join(directory, 'src/store.ts'), 'utf8'), source);
});

test('a private package.json saved with a byte order mark still allows compiler-backed fixes', async (context) => {
  const { findings, directory } = await application(context, { 'package.json': '\uFEFF{"private":true}' });
  attachVerifiedPrivateTypes(findings, directory);
  assert.ok(findings.some((finding) => finding.exportName === 'Options' && finding.fix));
});

test('an invalid baseline or published package prevents compiler-backed fixes', async (context) => {
  for (const extra of [
    { 'src/broken.ts': 'export const failure: string = 3;' },
    { 'package.json': '{"private":true,"exports":"./src/index.ts"}' },
  ]) {
    const { findings, directory } = await application(context, extra);
    attachVerifiedPrivateTypes(findings, directory);
    assert.ok(!findings.some((finding) => finding.fix));
  }
});
