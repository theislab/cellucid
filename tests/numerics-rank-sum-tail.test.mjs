/**
 * The far tail of a sum of ranks (`assets/js/numerics/rank-sum-tail.js`),
 * against the choices counted one by one: within 0.05 of the natural
 * logarithm from two standard deviations to the last ten sums there are, and
 * within 0.25 to the very last, at every split of up to 360 cells; there, at
 * a million cells, against the one choice in C(m + rest, m).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { rankSumLogSurvival } from '../assets/js/numerics/rank-sum-tail.js';
import { gammaLn } from '../assets/js/numerics/special.js';

/** How many choices of m of m + rest cells have each rank sum, from the least: whole numbers, in doubles past 2^53. */
function choicesBySum(m, rest) {
  const rows = Array.from({ length: m + 1 }, () => new Float64Array(m * rest + 1));
  rows[0][0] = 1;
  for (let cell = 0; cell < m + rest; cell++) {
    for (let a = Math.min(cell + 1, m); a >= 1; a--) {
      const shift = cell - (a - 1);
      for (let at = 0; at + shift <= m * rest; at++) rows[a][at + shift] += rows[a - 1][at];
    }
  }
  return rows[m];
}

test('the choices counted, from two standard deviations to the last sum', () => {
  for (const [m, rest] of [[3, 96], [3, 300], [5, 95], [20, 20], [30, 200], [49, 50], [60, 300]]) {
    const row = choicesBySum(m, rest);
    const all = row.reduce((sum, count) => sum + count, 0);
    const deviation = Math.sqrt((m * rest * (m + rest + 1)) / 12);
    let above = 0;
    let last = -Infinity;
    for (let at = m * rest; at - (m * rest) / 2 > 2 * deviation; at--) {
      above += row[at];
      const tail = rankSumLogSurvival(m, rest, at - (m * rest) / 2);
      const error = Math.abs(tail - Math.log(above / all));
      assert.ok(error <= (at > m * rest - 10 ? 0.25 : 0.05), `${m} of ${m + rest}, ${m * rest - at} below the last sum: ${error}`);
      assert.ok(tail > last, `${m} of ${m + rest}: the tail falls toward the last sum`);
      last = tail;
      // The other cells' ranks are what is left: one distribution, whichever side is summed.
      assert.ok(Math.abs(rankSumLogSurvival(rest, m, at - (m * rest) / 2) - tail) <= 1e-9 * Math.abs(tail));
    }
  }
});

test('the last sum of a million cells is one choice of all there are', () => {
  for (const m of [3, 40, 1000, 100_000, 500_000]) {
    const rest = 1_000_000 - m;
    const choices = gammaLn(1_000_001) - gammaLn(m + 1) - gammaLn(rest + 1);
    const tail = rankSumLogSurvival(m, rest, (m * rest) / 2);
    assert.ok(Math.abs(tail + choices) <= 0.25, `${m} of a million: ${tail}, one in e^${choices}`);
  }
});
