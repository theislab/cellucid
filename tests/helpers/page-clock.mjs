/**
 * The page thread's clock (`performance.now`), stood still for a test: it
 * moves only when the test moves it (`advance`), so a span the code under
 * test measures on this thread is exactly what the test moved it by while
 * the span was open. It stands still on a whole millisecond, the first not
 * before the real clock's reading: from a fractional reading, the difference
 * of two readings rounds (2045.0454… + 30 − 2045.0454… is 30.000000000000227),
 * and a span would be exact only for some starting readings. Workers keep
 * their own clocks.
 *
 * @module tests/helpers/page-clock
 */

/**
 * @param {import('node:test').TestContext} t
 * @returns {{advance: (ms: number) => void}}
 */
export function standStillClock(t) {
  let now = Math.ceil(performance.now());
  Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
  t.after(() => {
    delete performance.now;
  });
  return { advance: ms => { now += ms; } };
}
