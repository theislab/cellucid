/**
 * The order statistics of the numeric library (`assets/js/numerics/order-stats.js`):
 * the median and any quantile selected in place against those of a sorted
 * copy, the middle values of a walk's counted where they lie (`programs/walk-median.js`)
 * against a sort's, the median absolute deviation unscaled and scaled from its definition, the
 * scale constant against the normal distribution, the linear quantile and
 * percentile against numpy's own answers (where numpy's interpolation and R's
 * differ in the last bit), the descending order with NaN last and ties to
 * the smaller position, and the sorts of a range in place, which make
 * nothing: of values against the engine's own sort, of positions by keys
 * against a comparator's sort, by one key or by several a pass a key.
 *
 * `Object.is` throughout where a value is defined exactly.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAD_NORMAL, madOf, medianInPlace, orderByKey, percentileLinear, quantileInPlace, quantileLinear, rankDescending, scaledMadOf, sortInPlace,
} from '../assets/js/numerics/order-stats.js';
import { medianPhases, medianWork, walkMedian } from '../assets/js/numerics/programs/walk-median.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { arraysMade } from './helpers/arrays-made.mjs';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The median of a comparator-sorted copy: the definition. */
function sortedMedian(values, count) {
  const sorted = Array.from(values.subarray(0, count)).sort((a, b) => a - b);
  const middle = Math.floor(count / 2);
  return count % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

test('medianInPlace equals the median of the comparator-sorted sample', () => {
  const random = mulberry32(77);
  for (let trial = 0; trial < 3000; trial++) {
    const count = 1 + Math.floor(random() * 80);
    const values = new Float64Array(count + 5);
    for (let i = 0; i < count; i++) {
      // Few levels, so ties (the case selection must not miscount) dominate.
      values[i] = trial % 3 === 0 ? Math.floor(random() * 4) : (random() - 0.3) * 1e3;
    }
    const expected = sortedMedian(values, count);
    assert.ok(Object.is(medianInPlace(values, count), expected), `trial ${trial}`);
  }
  assert.ok(Number.isNaN(medianInPlace(new Float64Array(3), 0)));
});

test('quantileInPlace is quantileLinear of the sorted sample, of values in no order and with ties', () => {
  const random = mulberry32(78);
  for (const Values of [Float64Array, Float32Array]) {
    for (let trial = 0; trial < 1500; trial++) {
      const count = 1 + Math.floor(random() * 80);
      const values = new Values(count + 5);
      for (let i = 0; i < count; i++) values[i] = trial % 3 === 0 ? Math.floor(random() * 4) : (random() - 0.3) * 1e3;
      const sorted = values.slice(0, count).sort();
      const p = [0, 0.05, 0.5, 0.95, 1, random()][trial % 6];
      assert.ok(Object.is(quantileInPlace(values, count, p), quantileLinear(sorted, count, p)), `${Values.name}, trial ${trial}, p ${p}`);
      assert.deepEqual(values.slice(0, count).sort(), sorted, 'the values are moved, none is lost');
    }
  }
  assert.ok(Number.isNaN(quantileInPlace(new Float64Array(3), 0, 0.5)));
});

test('the two middle values of a walk\'s, counted where they lie, are those of them in one array, in no more calls than its work states', () => {
  const { digits } = medianPhases({ values: 'x', width: () => 3 });
  const rng = makeStream(17);
  const spread = Array.from({ length: 9000 }, () => (1 + rng.unit()) * 2 ** (rng.below(1900) - 950));
  const sets = {
    'of one scale': Array.from({ length: 9000 }, () => rng.unit() * 40),
    'of every scale': spread,
    'whole numbers, many alike': Array.from({ length: 9003 }, () => rng.below(5)),
    'one value': new Array(6000).fill(0.1),
    'two values a bit apart': Array.from({ length: 6000 }, (_, i) => (i % 2 === 0 ? 1 : 1 + 2 ** -52)),
    'the middle ones in unlike digits': [...new Array(3000).fill(1e-300), ...new Array(3000).fill(1e300)],
    'zeros, and one that is not': [...new Array(6000).fill(0), 3, 3, 3],
    'some that are not counted': Array.from({ length: 9000 }, (_, i) => [NaN, Infinity, -1][i % 7] ?? rng.unit()),
    'an even number': [4, 1, 3, 2, NaN, NaN],
    'none': [NaN, NaN, Infinity],
  };
  for (const [name, values] of Object.entries(sets)) {
    const S = { treeRows: values.length / 3 };
    const x = Float64Array.from(values);
    const units = digits.units(S);
    const plan = walkMedian(S.treeRows);
    let calls = 0;
    let step = plan.next();
    for (; !step.done; calls++) {
      const [phase, ...a] = step.value;
      assert.equal(phase, 'digits');
      const parts = new Float64Array(units * digits.partial);
      for (let u = 0; u < units; u++) digits.run({ S, v: { x }, from: { x: 0 }, part: parts.subarray(u * digits.partial, (u + 1) * digits.partial) }, u, a);
      const merged = new Float64Array(digits.merged);
      digits.merge(parts, units, merged);
      step = plan.next(merged);
    }
    const sorted = values.filter(value => value >= 0 && value < Infinity).sort((a, b) => a - b);
    const middle = sorted.length >>> 1;
    const expected = sorted.length === 0 ? { count: 0, lower: NaN, upper: NaN } : { count: sorted.length, lower: sorted[sorted.length % 2 === 0 ? middle - 1 : middle], upper: sorted[middle] };
    assert.deepEqual(step.value, expected, name);
    assert.ok(calls <= medianWork(values.length)[0].calls, `${name}: ${calls} calls`);
  }
});

test('the median absolute deviation, unscaled and scaled, from its definition', () => {
  const values = new Float64Array([1, 2, 3, 4, 100]);
  const scratch = new Float64Array(5);
  assert.equal(madOf(values, 5, 3, scratch), 1);
  assert.deepEqual([...values], [1, 2, 3, 4, 100], 'the values are left as they are');
  assert.ok(Object.is(scaledMadOf(values, 5, 3, scratch), 1 / MAD_NORMAL));

  // More than half the values at the center: a deviation of 0, which flags nothing.
  assert.equal(madOf(new Float64Array([5, 5, 5, 7]), 4, 5, scratch), 0);
  assert.ok(Number.isNaN(madOf(values, 0, 3, scratch)));

  // Each deviation divided before the median (statsmodels' order), on random samples; scratch may be the values.
  const random = mulberry32(5);
  for (let trial = 0; trial < 500; trial++) {
    const count = 1 + Math.floor(random() * 40);
    const sample = Float64Array.from({ length: count }, () => (random() - 0.5) * 50);
    const center = sortedMedian(sample, count);
    const deviations = sample.map(x => Math.abs(x - center));
    const scaled = sample.map(x => Math.abs(x - center) / MAD_NORMAL);
    assert.ok(Object.is(madOf(sample, count, center, new Float64Array(count)), sortedMedian(deviations, count)), `unscaled ${trial}`);
    assert.ok(Object.is(scaledMadOf(sample, count, center, sample), sortedMedian(scaled, count)), `scaled ${trial}`);
  }
});

test('MAD_NORMAL is the third quartile of the standard normal', () => {
  // ∫₀^z φ(t) dt = 1/4 by Simpson's rule, whose error at this step is far under the bar.
  const steps = 2000;
  const h = MAD_NORMAL / steps;
  const density = t => Math.exp(-t * t / 2) / Math.sqrt(2 * Math.PI);
  let sum = density(0) + density(MAD_NORMAL);
  for (let i = 1; i < steps; i++) sum += (i % 2 === 1 ? 4 : 2) * density(i * h);
  assert.ok(Math.abs((sum * h) / 3 - 0.25) < 1e-15, `${(sum * h) / 3}`);
});

test('the linear quantile and percentile are numpy\'s', () => {
  assert.equal(percentileLinear([1, 2, 3, 4], 4, 50), 2.5);
  assert.equal(quantileLinear([0.1, 0.2, 0.7], 3, 0.3), 0.16);
  assert.equal(percentileLinear([10, 20, 30, 40, 50], 5, 75), 40);
  assert.equal(quantileLinear([7], 1, 0.4), 7);
  assert.equal(quantileLinear([1, 2, 9], 3, 1), 9);
  assert.equal(quantileLinear([1, 2, 9], 3, 0), 1);
  assert.equal(percentileLinear([1, 1, 1, 4], 4, 50), 1, 'duplicate order statistics');
  assert.ok(Number.isNaN(quantileLinear([], 0, 0.5)));
  // numpy 2.5's answers where its interpolation from the upper value differs from a + (b − a)·t and from R's (1 − t)·a + t·b.
  const cases = [
    [[-6.394249183138097, -6.067215204557526, -2.0068755773909452, 2.258189838048783, 4.937207712996758, 5.044468367385548], 56.697787445291226, 1.5539822099728202],
    [[-8.134157824971723, -3.039605292834877, -3.0229684569688664, -2.1405911208958206, -0.3846885939483613, 0.9349481589142927, 8.18909159538594, 8.428549240675633], 56.29220648797367, -0.48924476836051883]
  ];
  for (const [sorted, q, expected] of cases) {
    assert.ok(Object.is(percentileLinear(sorted, sorted.length, q), expected), `${q}`);
    assert.ok(Object.is(quantileLinear(sorted, sorted.length, q / 100), expected), `${q} as a probability`);
  }
  // Only the first `count` values are read.
  assert.equal(percentileLinear([1, 3, 100], 2, 50), 2);
});

test('rankDescending orders by key, NaN last, ties to the smaller position', () => {
  const order = new Int32Array(9);
  rankDescending([3, NaN, 5, 3, -0, 0, 5, NaN, -1], 9, order);
  assert.deepEqual([...order], [2, 6, 0, 3, 4, 5, 8, 1, 7]);

  const random = mulberry32(11);
  for (let trial = 0; trial < 200; trial++) {
    const count = Math.floor(random() * 60);
    const keys = Float64Array.from({ length: count }, () => {
      const r = random();
      return r < 0.1 ? NaN : Math.floor(r * 8);
    });
    const expected = Array.from({ length: count }, (_, i) => i).sort((a, b) => {
      const ka = Number.isNaN(keys[a]) ? -Infinity : keys[a];
      const kb = Number.isNaN(keys[b]) ? -Infinity : keys[b];
      return (kb - ka) || (a - b);
    });
    const got = rankDescending(keys, count, new Int32Array(count + 2));
    assert.deepEqual([...got.subarray(0, count)], expected, `trial ${trial}`);
  }
});

/** A key of the kinds a sort meets: NaN, −0 and +0, small integers (ties), and fractions. */
function keyOf(random) {
  const r = random();
  return r < 0.08 ? NaN : r < 0.14 ? -0 : r < 0.2 ? 0 : r < 0.5 ? Math.floor(random() * 5) - 2 : (random() - 0.5) * 100;
}

test('sortInPlace sorts any range of values as the engine sorts a whole array (NaN last, −0 before +0), making nothing', () => {
  const random = mulberry32(5);
  const same = (a, b) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]) || (Number.isNaN(x) && Number.isNaN(b[i])));
  for (let trial = 0; trial < 400; trial++) {
    const count = Math.floor(random() * 300);
    const values = Float64Array.from({ length: count }, () => keyOf(random));
    const from = Math.floor(random() * (count + 1));
    const to = from + Math.floor(random() * (count - from + 1));
    const expected = values.slice();
    expected.subarray(from, to).sort();
    const sorted = values.slice();
    const made = arraysMade(() => 'the sort', () => sortInPlace(sorted, from, to));
    assert.deepEqual(made, {}, `trial ${trial}: arrays made`);
    assert.ok(same([...sorted], [...expected]), `trial ${trial}: [${from}, ${to}) of ${count}`);
  }
  // Past the insertion sort's reach and down to its heapsort: many equal values, and runs already in order or reversed.
  for (const make of [i => i % 3, i => i, i => -i, () => 7]) {
    const values = Float64Array.from({ length: 5000 }, (_, i) => make(i));
    const expected = values.slice(1, 4999).sort();
    sortInPlace(values, 1, 4999);
    assert.ok(same([...values.subarray(1, 4999)], [...expected]));
  }
});

test('orderByKey orders positions by their key (NaN last, equal keys by their ties, then position), and by several keys a pass a key, making nothing', () => {
  const random = mulberry32(17);
  /** The comparator's order of positions by the keys `columns` holds in turn, each `[keys, descending]`, then position. */
  const byColumns = (positions, columns) => positions.sort((a, b) => {
    for (const [keys, descending] of columns) {
      const x = keys[a];
      const y = keys[b];
      if (x === y || (Number.isNaN(x) && Number.isNaN(y))) continue;
      if (Number.isNaN(x)) return 1;
      if (Number.isNaN(y)) return -1;
      return descending ? (x > y ? -1 : 1) : (x < y ? -1 : 1);
    }
    return a - b;
  });
  for (let trial = 0; trial < 300; trial++) {
    const count = 1 + Math.floor(random() * 200);
    const columns = Array.from({ length: 1 + Math.floor(random() * 3) }, () => [Float64Array.from({ length: count }, () => keyOf(random)), random() < 0.5]);
    const order = Int32Array.from({ length: count }, (_, i) => i);
    const ties = new Float64Array(count);
    const made = arraysMade(() => 'the order', () => {
      for (let k = columns.length - 1; k >= 0; k--) {
        for (let i = 0; i < count; i++) ties[order[i]] = i;
        orderByKey(order, 0, count, columns[k][0], columns[k][1], ties);
      }
    });
    assert.deepEqual(made, {}, `trial ${trial}: arrays made`);
    assert.deepEqual([...order], byColumns(Array.from({ length: count }, (_, i) => i), columns), `trial ${trial}: ${columns.length} keys`);
    // One key and no ties: by key, then position, over a range of the positions alone.
    const from = Math.floor(random() * count);
    const range = Int32Array.from({ length: count }, (_, i) => count - 1 - i);
    orderByKey(range, from, count, columns[0][0], columns[0][1]);
    assert.deepEqual([...range.subarray(from)], byColumns([...range.subarray(from)], [columns[0]]), `trial ${trial}: a range`);
  }
});
