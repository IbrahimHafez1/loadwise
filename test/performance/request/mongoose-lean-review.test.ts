import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../helpers.js';

const mongooseTypes = {
  'node_modules/mongoose/index.d.ts': `
    export interface Document {
      save(): Promise<void>;
      validate(): Promise<void>;
      displayName(): string;
      toObject(options?: object): Record<string, unknown>;
    }
    export interface Schema {
      methods: Record<string, (...args: never[]) => unknown>;
      virtual(name: string): { get(fn: () => unknown): unknown };
    }
    export interface Query extends PromiseLike<Document | null> {
      lean(options?: boolean): Query;
      select(fields: string): Query;
      setOptions(options: object): Query;
    }
    export interface Model {
      find(filter: object, projection?: unknown): Query;
      findOne(filter: object, projection?: unknown): Query;
    }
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

test('Mongoose repository wrappers may reassign the query and null-check the document before toObject()', () => {
  assert.deepEqual(
    leanWarnings(`declare const enhance: ((query: ReturnType<typeof User.findOne>) => ReturnType<typeof User.findOne>) | undefined;
class BuilderRepository {
  async findOne() {
    let query = User.findOne({}).select('name');
    if (enhance) query = enhance(query);
    const document = await query;
    if (!document) return null;
    return document.toObject();
  }
  read() { return this.findOne(); }
}
class SavingBuilderRepository {
  async findOne() {
    let query = User.findOne({});
    query = query.select('name');
    const document = await query;
    if (!document) return null;
    await document.save();
    return document.toObject();
  }
  read() { return this.findOne(); }
}
class NullCheckOnlyRepository {
  async findOne() {
    const document = await User.findOne({});
    return document === null;
  }
  read() { return this.findOne(); }
}`),
    [12],
  );
});

test('Mongoose lean stays quiet for validate, custom instance methods, and virtual serializers, but flags plain projected reads', () => {
  assert.deepEqual(
    leanWarnings(`async function withValidate() {
  const user = await User.findOne({});
  if (user) await user.validate();
  return user;
}
async function withInstanceMethod() {
  const user = await User.findOne({});
  if (user) user.displayName();
  return user;
}
async function withPlainProjection() {
  return User.find({}, 'name email');
}`),
    [14],
  );

  assert.deepEqual(
    lint(
      `import type { Model, Schema } from 'mongoose';
declare const schema: Schema;
schema.virtual('fullName').get(() => 'name');
declare const UserWithVirtuals: Model;
export async function serializeUser(res: { json(value: unknown): void }) {
  const user = await UserWithVirtuals.findOne({});
  res.json(user);
}`,
      mongooseTypes,
    ).filter(({ ruleId }) => ruleId === 'mongoose-missing-lean'),
    [],
  );

  assert.deepEqual(
    leanWarnings(`async function withAlias() {
  const user = await User.findOne({});
  const alias = user;
  if (alias) await alias.validate();
  return user;
}
async function withArrayCallbackMethod() {
  const users = await User.find({});
  await Promise.all(users.map((user: { validate(): Promise<void> }) => user.validate()));
  return users;
}`),
    [],
  );

  assert.deepEqual(
    lint(
      `import { VirtualUser } from './model.js';
export async function send(res: { json(value: unknown): void }) {
  const user = await VirtualUser.findOne({});
  res.json(user);
}`,
      {
        ...mongooseTypes,
        'schema.ts': `import type { Schema } from 'mongoose';
declare const schema: Schema;
schema.virtual('fullName').get(() => 'name');
export { schema };`,
        'model.ts': `import type { Model } from 'mongoose';
import { schema } from './schema.js';
declare function buildModel(name: string, s: unknown): Model;
export const VirtualUser = buildModel('User', schema);`,
      },
    ).filter(({ ruleId }) => ruleId === 'mongoose-missing-lean'),
    [],
  );

  assert.deepEqual(
    lint(
      `import { model, Schema } from 'mongoose';
const User = model('User', new Schema({ name: String }));
async function withArrayFindMethod() {
  const users = await User.find({});
  await users.find((user: { validate(): Promise<void> } | null) => user != null)?.validate();
  return users;
}`,
      mongooseTypes,
    ).filter(({ ruleId }) => ruleId === 'mongoose-missing-lean'),
    [],
  );

  assert.deepEqual(
    lint(
      `import { model, Schema } from 'mongoose';
const User = model('User', new Schema({ name: String }));
async function withIndexedValidate() {
  const users = await User.find({});
  await users[0]?.validate();
  return users;
}`,
      mongooseTypes,
    ).filter(({ ruleId }) => ruleId === 'mongoose-missing-lean'),
    [],
  );
});
