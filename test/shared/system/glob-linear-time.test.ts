import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { createGlobMatcher, createIgnoreMatcher, globExpression } from '../../../lib/shared/system/glob.js';

const shortLength = 400;
const longLength = shortLength * 8;
const repetitions = 400;
const attempts = 3;

// The fastest of a few timed batches, so one pause of the machine does not decide the ratio.
function fastestBatch(match: () => void): number {
  let fastest = Infinity;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const start = performance.now();
    for (let repetition = 0; repetition < repetitions; repetition++) match();
    fastest = Math.min(fastest, performance.now() - start);
  }
  return fastest;
}

// A regular expression of eight `*` backtracks through every split of a near-miss path, which grows with the eighth
// power of its length. Linear matching makes a path eight times longer cost about eight times as much.
test('patterns of many wildcards match in time linear in the path', () => {
  const pattern = '*a'.repeat(8) + 'b';
  const expression = globExpression(pattern);
  const ignore = createIgnoreMatcher([pattern, { include: 'kept/*' }]);
  const shortPath = 'a'.repeat(shortLength);
  const longPath = 'a'.repeat(longLength);
  assert.equal(expression.test(longPath), false);
  assert.equal(expression.test(longPath + 'b'), true);
  const shortTime = fastestBatch(() => {
    expression.test(shortPath);
    ignore(shortPath);
  });
  const longTime = fastestBatch(() => {
    expression.test(longPath);
    ignore(longPath);
  });
  // Linear is about 8, quadratic 64.
  assert.ok(longTime / Math.max(shortTime, 0.01) < 24, `short ${shortTime} ms, long ${longTime} ms`);
});

test('the linear matcher keeps the glob dialect', () => {
  assert.equal(globExpression('src/*.ts').test('src/a.ts'), true);
  assert.equal(globExpression('src/*.ts').test('src/a/b.ts'), false);
  assert.equal(globExpression('src/**/*.ts').test('src/a.ts'), true);
  assert.equal(globExpression('src/**/*.ts').test('src/a/b/c.ts'), true);
  assert.equal(globExpression('**').test('a\nb'), false);
  assert.equal(globExpression('*').test('a\nb'), true);
  assert.equal(globExpression('a?c').test('abc'), true);
  assert.equal(globExpression('a?c').test('a/c'), false);
  assert.equal(globExpression('{src,lib}/*.{ts,js}').test('lib/a.js'), true);
  assert.equal(globExpression('{src,lib}/*.{ts,js}').test('test/a.js'), false);
  assert.equal(globExpression('a.b').test('axb'), false);
  assert.equal(globExpression('').test(''), true);
  const matcher = createGlobMatcher(['generated']);
  assert.equal(matcher('generated'), true);
  assert.equal(matcher('generated/a.ts'), true);
  assert.equal(matcher('generated-a.ts'), false);
});

test('long chains of optional groups and very wide brace groups compile and match', () => {
  const optionalChain = globExpression('{,a}'.repeat(5000) + 'b');
  assert.equal(optionalChain.test('a'.repeat(100) + 'b'), true);
  assert.equal(optionalChain.test('a'.repeat(100) + 'c'), false);
  const wide = globExpression('{' + Array.from({ length: 200_000 }, (_, index) => `x${index}`).join(',') + '}');
  assert.equal(wide.test('x199999'), true);
  assert.equal(wide.test('y1'), false);
});
