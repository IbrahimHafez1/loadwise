import assert from 'node:assert/strict';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

/** The full-size input is this many times the small one: linear work grows about 4×, quadratic work about 16×. */
const sizeRatio = 4;
/** Growth at or above this fails. It sits between the linear and the quadratic expectation. */
const maxGrowth = 8;
/**
 * Each measurement repeats the scan until its small input has run this long. On busy CI runners one GC pause or
 * descheduled moment made a single 30 ms run of linear code grow 11×; here such a pause is a small part of the total.
 */
const minimumSmallMilliseconds = 100;
/** Repetitions stop here, so a scan too fast for the timer to measure still finishes quickly. */
const maximumRepetitions = 1000;
/**
 * With this many repetitions or fewer, each run is slow enough to leave much garbage, which would otherwise be
 * collected during the other size's next run and charged to it, so garbage is collected before every run. Faster
 * scans leave little garbage, and collecting before each of their runs would take longer than the scans.
 */
const collectBeforeEachRunUpTo = 20;
/** Each round takes this many measurements of both sizes and keeps the fastest total of each. */
const measurementsPerRound = 3;
/** A round over the bound is measured again, up to this many rounds. Quadratic work fails every round; noise rarely does. */
const rounds = 3;

/**
 * Node defines `gc` only with --expose-gc. The flag can also be set while running, and a context created afterwards
 * sees the function, as Jest does to detect leaks; the flag is cleared again so later contexts are unaffected.
 */
function garbageCollector(): () => void {
  if (globalThis.gc) return globalThis.gc;
  setFlagsFromString('--expose-gc');
  const collect: unknown = runInNewContext('gc');
  setFlagsFromString('--no-expose-gc');
  if (typeof collect !== 'function') throw new Error('V8 did not expose gc to a new context.');
  return () => collect();
}

const collectGarbage = garbageCollector();

function elapsedMilliseconds(scan: () => void): number {
  const started = performance.now();
  scan();
  return performance.now() - started;
}

/** How many repetitions make the small input run for `minimumSmallMilliseconds`, up to `maximumRepetitions`. */
function calibratedRepetitions(small: () => void): number {
  // The count grows until the runs reach the target. A scanner runs slower until the JIT has optimized it, so the count
  // is not chosen from those first runs alone, which would leave a fast scan with too few repetitions.
  let repetitions = 1;
  for (;;) {
    let totalMilliseconds = 0;
    for (let repetition = 0; repetition < repetitions; repetition++) totalMilliseconds += elapsedMilliseconds(small);
    if (totalMilliseconds >= minimumSmallMilliseconds || repetitions >= maximumRepetitions) return repetitions;
    const needed = Math.ceil((repetitions * minimumSmallMilliseconds) / totalMilliseconds);
    repetitions = Math.min(maximumRepetitions, Math.max(2 * repetitions, needed));
  }
}

/**
 * Times `repetitions` runs of each size, alternating one small and one full run, so a busy spell on the runner slows
 * both totals alike. Repeating the scan, instead of growing the input, keeps the input sizes the test chose: a larger
 * input can cross a stack or memory limit and measure that instead of the scanner's growth.
 */
function interleavedTimes(small: () => void, full: () => void, repetitions: number) {
  // Garbage from earlier measurements and other tests is collected here, outside the timed spans.
  collectGarbage();
  const collectEachRun = repetitions <= collectBeforeEachRunUpTo;
  let smallMilliseconds = 0;
  let fullMilliseconds = 0;
  for (let repetition = 0; repetition < repetitions; repetition++) {
    smallMilliseconds += elapsedMilliseconds(small);
    if (collectEachRun) collectGarbage();
    fullMilliseconds += elapsedMilliseconds(full);
    if (collectEachRun) collectGarbage();
  }
  return { smallMilliseconds, fullMilliseconds };
}

function fastestTimes(small: () => void, full: () => void, repetitions: number) {
  let smallMilliseconds = Infinity;
  let fullMilliseconds = Infinity;
  for (let measurement = 0; measurement < measurementsPerRound; measurement++) {
    const times = interleavedTimes(small, full, repetitions);
    smallMilliseconds = Math.min(smallMilliseconds, times.smallMilliseconds);
    fullMilliseconds = Math.min(fullMilliseconds, times.fullMilliseconds);
  }
  return { smallMilliseconds, fullMilliseconds };
}

/**
 * Asserts that `scan(scale)` takes time proportional to its input, where `scale` is 1 for the full input and 1/4 for
 * the small one.
 *
 * Comparing the two sizes, instead of one run against a fixed budget, keeps the test stable on slow or busy CI
 * runners, which slow both runs down together, while a quadratic scan still grows about 16× and fails.
 */
export function assertLinearTime(scan: (scale: number) => void, label = 'scan'): void {
  const small = () => scan(1 / sizeRatio);
  const full = () => scan(1);
  const repetitions = calibratedRepetitions(small);
  let times = { smallMilliseconds: 0, fullMilliseconds: 0 };
  for (let round = 0; round < rounds; round++) {
    times = fastestTimes(small, full, repetitions);
    if (times.fullMilliseconds < times.smallMilliseconds * maxGrowth) return;
  }
  const { smallMilliseconds, fullMilliseconds } = times;
  assert.fail(
    `${label}: ${sizeRatio}× the input took ${(fullMilliseconds / smallMilliseconds).toFixed(1)}× as long ` +
      `(${smallMilliseconds.toFixed(1)} ms to ${fullMilliseconds.toFixed(1)} ms over ${repetitions} runs) in each of ` +
      `${rounds} rounds; linear work grows about ${sizeRatio}×`,
  );
}
