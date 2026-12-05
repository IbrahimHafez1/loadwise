import assert from 'node:assert/strict';

/** The full-size input is this many times the small one: linear work grows about 4×, quadratic work about 16×. */
const sizeRatio = 4;
/** Growth at or above this fails. It sits between the linear and the quadratic expectation. */
const maxGrowth = 8;
/** A full-size run this fast cannot hide a quadratic scan of a 100,000-character input, so growth is not checked. */
const fastEnoughMilliseconds = 50;
/** Extra tries keep the fastest time of each size, so one GC pause or busy moment does not fail the test. */
const attempts = 3;

function elapsedMilliseconds(work: () => void): number {
  const started = performance.now();
  work();
  return performance.now() - started;
}

/**
 * Asserts that `scan(scale)` takes time proportional to its input, where `scale` is 1 for the full
 * input and 1/4 for the small one.
 *
 * Comparing the two sizes, instead of one run against a fixed budget, keeps the test stable on slow
 * or busy CI runners, which slow both runs down together, while a quadratic scan still grows about
 * 16× and fails.
 */
export function assertLinearTime(scan: (scale: number) => void, label = 'scan'): void {
  let smallMilliseconds = Infinity;
  let fullMilliseconds = Infinity;
  for (let attempt = 0; attempt < attempts; attempt++) {
    smallMilliseconds = Math.min(
      smallMilliseconds,
      elapsedMilliseconds(() => scan(1 / sizeRatio)),
    );
    fullMilliseconds = Math.min(
      fullMilliseconds,
      elapsedMilliseconds(() => scan(1)),
    );
    if (fullMilliseconds < fastEnoughMilliseconds || fullMilliseconds < smallMilliseconds * maxGrowth) return;
  }
  assert.fail(
    `${label}: ${sizeRatio}× the input took ${(fullMilliseconds / smallMilliseconds).toFixed(1)}× as long ` +
      `(${smallMilliseconds.toFixed(1)} ms to ${fullMilliseconds.toFixed(1)} ms); linear work grows about ${sizeRatio}×`,
  );
}
