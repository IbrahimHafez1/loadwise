import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../helpers.js';

const mongooseTypes = {
  'node_modules/mongoose/index.d.ts': `
    export interface Document {
      save(): Promise<void>;
      toObject(): Record<string, unknown>;
    }
    export interface Query extends PromiseLike<Document | null> {
      lean(options?: boolean): Query;
      setOptions(options: object): Query;
    }
    export interface Model { findOne(filter: object): Query; }
  `,
};

function leanWarnings(source: string) {
  return lint(
    `import type { Model } from 'mongoose';
declare const User: Model;
${source}`,
    mongooseTypes,
  )
    .filter(({ ruleId }) => ruleId === 'mongoose-missing-lean')
    .map(({ line }) => line);
}

test('Mongoose lean distinguishes immutable boolean aliases and options that override lean', () => {
  assert.deepEqual(
    leanWarnings(`const enabled = true;
const useLean = enabled;
const disabled = false;
function immutable() { return User.findOne({}).lean(useLean); }
function falseAlias() { return User.findOne({}).lean(disabled); }
function unrelatedGetter() { return User.findOne({}).lean().setOptions({ get comment() { return 'trace'; } }); }
function leanGetter() { return User.findOne({}).lean().setOptions({ get lean() { return false; } }); }
function falseOption() { return User.findOne({}).lean().setOptions({ lean: false }); }`),
    [7, 9, 10],
  );
});

test('Mongoose repository wrappers must only convert the hydrated document', () => {
  assert.deepEqual(
    leanWarnings(`class ReadRepository {
  async findOne() {
    const document = await User.findOne({});
    return document?.toObject();
  }
  read() { return this.findOne(); }
}
class SaveRepository {
  async findOne() {
    const document = await User.findOne({});
    await document?.['save']();
    return document?.toObject();
  }
  read() { return this.findOne(); }
}`),
    [8],
  );
});
