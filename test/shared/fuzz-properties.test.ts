import assert from 'node:assert/strict';
import test from 'node:test';
import fc from 'fast-check';
import { parseConfigFile } from '../../lib/shared/config.js';
import { maskJsonComments } from '../../lib/shared/system/jsonc-config.js';

const runs = { numRuns: 300 };
const filename = 'loadwise.config.jsonc';

const blockComment = fc
  .string()
  .filter((body) => !body.includes('*/'))
  .map((body) => `/*${body}*/`);
const lineComment = fc.string().map((body) => `//${body.replaceAll(/[\r\n]/g, ' ')}\n`);
const comments = fc.array(fc.oneof(blockComment, lineComment, fc.constant(' ')), { minLength: 1, maxLength: 8 });

// Serialises a JSON value with a comment between every pair of tokens.
function renderWithComments(value: unknown, gaps: string[]): string {
  let next = 0;
  const gap = () => gaps[next++ % gaps.length];
  const render = (node: unknown): string => {
    if (Array.isArray(node)) return `[${gap()}${node.map(render).join(`${gap()},${gap()}`)}${gap()}]`;
    if (node !== null && typeof node === 'object') {
      const members = Object.entries(node).map(
        ([key, member]) => `${JSON.stringify(key)}${gap()}:${gap()}${render(member)}`,
      );
      return `{${gap()}${members.join(`${gap()},${gap()}`)}${gap()}}`;
    }
    return JSON.stringify(node);
  };
  return `${gap()}${render(value)}${gap()}`;
}

test('maskJsonComments keeps every JSON value, including strings that look like comments', () => {
  fc.assert(
    fc.property(fc.jsonValue(), comments, (value, gaps) => {
      const masked = maskJsonComments(filename, renderWithComments(value, gaps));
      assert.deepEqual(JSON.parse(masked), JSON.parse(JSON.stringify(value)));
    }),
    runs,
  );
});

test('maskJsonComments preserves offsets and line breaks and is idempotent', () => {
  const source = fc.string({ unit: fc.constantFrom('"', '\\', '/', '*', '\n', '\r', ' ', 'a', '{', '}', ',') });
  fc.assert(
    fc.property(source, (text) => {
      let masked: string;
      try {
        masked = maskJsonComments(filename, text);
      } catch (error) {
        assert.ok(error instanceof Error);
        return;
      }
      assert.equal(masked.length, text.length);
      for (let index = 0; index < text.length; index++) {
        if (text[index] === '\r' || text[index] === '\n') assert.equal(masked[index], text[index]);
      }
      assert.equal(maskJsonComments(filename, masked), masked);
    }),
    runs,
  );
});

test('parseConfigFile only ever rejects arbitrary config text with a plain Error', () => {
  const configText = fc.oneof(
    fc.string(),
    fc.json(),
    fc.jsonValue().map((value) => JSON.stringify({ rules: value, checkers: value, extends: value })),
    fc.string({ unit: fc.constantFrom('{', '}', '[', ']', '"', ':', ',', '/', '*', '\\', ' ', 'a', '1') }),
  );
  fc.assert(
    fc.property(configText, fc.constantFrom('loadwise.config.json', 'loadwise.config.jsonc'), (source, name) => {
      try {
        parseConfigFile(name, source);
      } catch (error) {
        assert.ok(error instanceof Error, 'a rejection must be an Error');
        assert.equal(error.constructor, Error, `unexpected ${error.constructor.name}: ${error.message}`);
      }
    }),
    runs,
  );
});
