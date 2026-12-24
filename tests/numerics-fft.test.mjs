/**
 * The fast Fourier transform (`assets/js/numerics/fft.js`): what FIt-SNE's
 * repulsion and the embedding density convolve their grids with.
 *
 * - Its lengths: every length whose prime factors are 2, 3 and 5, and the
 *   least such at or above any length.
 * - Its twiddles: within one unit in the last place of the true roots of
 *   unity (computed in integers, `helpers/exact-functions.mjs`), exact where
 *   the value is (1, 0, 1/2, √2/2 and √3/2 correctly rounded), and
 *   symmetric bit for bit.
 * - The complex transform against a direct sum at every length up to 1000
 *   and its own inverse and Parseval's sum at lengths up to 2^20; exact
 *   small cases.
 * - The real transform against the complex one, at even and odd lengths,
 *   and back.
 * - A block of sequences: each the bits of its transform alone, at every
 *   width.
 * - The convolution on 2D and 3D grids against the direct sum, with a
 *   whole kernel and a narrow one, several fields, one point an axis; the
 *   same bits however its items are cut; geometries that are refused.
 * - Nothing is made by a transform, a table or a pass.
 *
 * The same bits on gangs, transports and engines: the program
 * `grid-convolution`'s examples (`numerics-programs.test.mjs` and the
 * determinism specs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CONVOLUTION_BLOCK, CONVOLUTION_PASSES, GEOMETRY, convolutionGeometry, convolutionItemStart, convolutionItems, convolutionLength,
  convolutionLengths, convolutionRun, convolutionTableInto, fft, fftColumns, fftLengthAtLeast, fftScratchLength, fftTableInto,
  fftTableLength, isFftLength, realFft, realFftDataLength, realFftInverse, realFftScratchLength, realFftTableInto, realFftTableLength,
  rootOfUnityInto,
} from '../assets/js/numerics/fft.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { arraysMade } from './helpers/arrays-made.mjs';
import { EXACT_HALF_PI, exactCos, exactSin, ulpsFrom } from './helpers/exact-functions.mjs';

const EPSILON = 2 ** -52;

/** The lengths up to `top` the transforms take. */
const lengthsUpTo = top => Array.from({ length: top }, (_, i) => i + 1).filter(isFftLength);

/** A table of the complex transform of length `n`. */
function tableOf(n) {
  const table = new Float64Array(fftTableLength(n));
  fftTableInto(n, table, 0);
  return table;
}

/** A table of the real transform of length `n`. */
function realTableOf(n) {
  const table = new Float64Array(realFftTableLength(n));
  realFftTableInto(n, table, 0);
  return table;
}

/** The forward transform of a complex sequence by its definition, with the twiddles the transform uses. */
function directTransform(x, n) {
  const root = new Float64Array(2 * n);
  for (let m = 0; m < n; m++) rootOfUnityInto(m, n, root, 2 * m);
  const out = new Float64Array(2 * n);
  for (let k = 0; k < n; k++) {
    let re = 0;
    let im = 0;
    for (let j = 0; j < n; j++) {
      const m = (j * k) % n;
      re += x[2 * j] * root[2 * m] - x[2 * j + 1] * root[2 * m + 1];
      im += x[2 * j] * root[2 * m + 1] + x[2 * j + 1] * root[2 * m];
    }
    out[2 * k] = re;
    out[2 * k + 1] = im;
  }
  return out;
}

/** The sum of the squares of `values`, compensated (Neumaier's sum). */
function compensatedSumOfSquares(values) {
  let sum = 0;
  let lost = 0;
  for (const value of values) {
    const term = value * value;
    const next = sum + term;
    lost += Math.abs(sum) >= term ? (sum - next) + term : (term - next) + sum;
    sum = next;
  }
  return sum + lost;
}

/** The largest magnitude among `values`. */
const largest = values => values.reduce((most, value) => Math.max(most, Math.abs(value)), 0);

/** The largest difference between two arrays over their first `count` values. */
function largestDifference(a, b, count = a.length) {
  let most = 0;
  for (let i = 0; i < count; i++) most = Math.max(most, Math.abs(a[i] - b[i]));
  return most;
}

test('the lengths are those whose prime factors are 2, 3 and 5, and the least at or above any length', () => {
  const smooth = n => {
    let rest = n;
    for (const p of [2, 3, 5]) while (rest % p === 0) rest /= p;
    return rest === 1;
  };
  for (let n = 1; n <= 5000; n++) assert.equal(isFftLength(n), smooth(n), `${n}`);
  for (const n of [0, -4, 2.5, NaN, Infinity, 2 ** 60]) assert.equal(isFftLength(n), false, `${n}`);
  let next = 1;
  for (let n = 1; n <= 3000; n++) {
    while (!smooth(next) || next < n) next++;
    assert.equal(fftLengthAtLeast(n), next, `the least length at or above ${n}`);
  }
  assert.throws(() => fftLengthAtLeast(0), RangeError);
  // The convolution's padded length: even, at or above m + r, and the least such.
  for (let m = 1; m <= 300; m += 7) {
    for (const r of [0, 1, Math.floor(m / 3), m - 1]) {
      const length = convolutionLength(m, r);
      assert.ok(isFftLength(length) && length % 2 === 0 && length >= m + r, `${m}, ${r}: ${length}`);
      for (let shorter = m + r; shorter < length; shorter++) assert.ok(!isFftLength(shorter) || shorter % 2 === 1, `${m}, ${r}: ${shorter} would do`);
    }
  }
});

test('the twiddles are the roots of unity within one unit in the last place, exact where the value is, and symmetric bit for bit', () => {
  const root = new Float64Array(2);
  const other = new Float64Array(2);
  const at = (m, n) => {
    rootOfUnityInto(m, n, root, 0);
    return [root[0], root[1]];
  };
  let worst = 0;
  for (const n of [1, 2, 3, 4, 5, 6, 8, 12, 15, 16, 24, 25, 27, 30, 64, 100, 125, 240, 243, 360, 1000, 1024, 3125, 4096]) {
    for (let m = 0; m < n; m++) {
      const [re, im] = at(m, n);
      // The angle 2π m/n in fixed point: π/2 · 4m/n.
      const angle = (4n * EXACT_HALF_PI * BigInt(m)) / BigInt(n);
      if (re !== 0) worst = Math.max(worst, ulpsFrom(re, exactCos(angle)));
      if (im !== 0) worst = Math.max(worst, ulpsFrom(im, -exactSin(angle)));
      // A zero is +0; the conjugate, the negative and the swap are the same numbers.
      assert.ok(!Object.is(re, -0) && !Object.is(im, -0), `e^(-2πi ${m}/${n}) has no -0`);
      if (m > 0) {
        rootOfUnityInto(n - m, n, other, 0);
        assert.ok(Object.is(other[0], re) && Object.is(other[1], -im + 0), `the root of ${n - m}/${n} is the conjugate of ${m}/${n}'s`);
      }
      if (n % 2 === 0) {
        rootOfUnityInto((m + n / 2) % n, n, other, 0);
        assert.ok(Object.is(other[0], -re + 0) && Object.is(other[1], -im + 0), `half a turn on from ${m}/${n} is its negative`);
      }
      if (n % 4 === 0) {
        rootOfUnityInto((m + n / 4) % n, n, other, 0);
        assert.ok(Object.is(other[0], im) && Object.is(other[1], -re + 0), `a quarter turn on from ${m}/${n} is it times -i`);
      }
    }
  }
  assert.ok(worst < 1, `at most ${worst} units in the last place from the true roots`);
  assert.deepEqual(at(0, 7), [1, 0]);
  assert.deepEqual(at(1, 4), [0, -1]);
  assert.deepEqual(at(1, 2), [-1, 0]);
  assert.deepEqual(at(3, 4), [0, 1]);
  assert.deepEqual(at(1, 8), [Math.SQRT1_2, -Math.SQRT1_2]);
  assert.deepEqual(at(1, 6), [0.5, -Math.sqrt(3) / 2]);
  assert.deepEqual(at(1, 3), [-0.5, -Math.sqrt(3) / 2]);
  assert.deepEqual(at(1, 12), [Math.sqrt(3) / 2, -0.5]);
  assert.deepEqual(at(5, 12), [-Math.sqrt(3) / 2, -0.5]);
});

test('the complex transform is the direct sum at every length up to 1000, forward and back', () => {
  const rng = makeStream(21);
  for (const n of lengthsUpTo(1000)) {
    const table = tableOf(n);
    const scratch = new Float64Array(fftScratchLength(n));
    const x = Float64Array.from({ length: 2 * n }, () => rng.unit() * 2 - 1);
    const X = x.slice();
    fft(table, 0, X, 0, scratch, 0);
    const direct = directTransform(x, n);
    // The direct sum's error grows as √n, the transform's as log n.
    const bound = 4 * EPSILON * (Math.log2(n) + 1) * Math.sqrt(n) * largest(direct);
    assert.ok(largestDifference(X, direct) <= bound, `length ${n}: ${largestDifference(X, direct)} from the direct sum (bound ${bound})`);
    // The inverse, unnormalised, against the direct sum of the conjugates.
    const conjugate = Float64Array.from(x, (value, i) => (i % 2 === 1 ? -value : value));
    const back = x.slice();
    fft(table, 0, back, 0, scratch, 0, true);
    const directBack = directTransform(conjugate, n).map((value, i) => (i % 2 === 1 ? -value : value));
    assert.ok(largestDifference(back, directBack) <= bound, `length ${n}, inverse`);
  }
});

test('the inverse of the forward is n times the input, and Parseval\'s sum holds, at long lengths', () => {
  const rng = makeStream(22);
  for (const n of [2048, 2187, 3125, 6000, 30000, 65536, 2 ** 20]) {
    const table = tableOf(n);
    const scratch = new Float64Array(fftScratchLength(n));
    const x = Float64Array.from({ length: 2 * n }, () => rng.unit() * 2 - 1);
    const X = x.slice();
    fft(table, 0, X, 0, scratch, 0);
    // Each sum of squares compensated (Neumaier), so what is measured is the transform's error, not the sum's.
    const energy = compensatedSumOfSquares(x);
    const spectrumEnergy = compensatedSumOfSquares(X);
    assert.ok(Math.abs(spectrumEnergy / (n * energy) - 1) <= 4 * EPSILON * Math.log2(n), `length ${n}: Parseval's sum off by ${Math.abs(spectrumEnergy / (n * energy) - 1)}`);
    fft(table, 0, X, 0, scratch, 0, true);
    let most = 0;
    for (let i = 0; i < 2 * n; i++) most = Math.max(most, Math.abs(X[i] / n - x[i]));
    assert.ok(most <= 4 * EPSILON * Math.log2(n), `length ${n}: back off by ${most}`);
  }
});

test('exact small cases: one value, an impulse, a constant\'s first term, four values', () => {
  const one = Float64Array.of(3, -2);
  fft(tableOf(1), 0, one, 0, new Float64Array(2), 0);
  assert.deepEqual([...one], [3, -2]);
  for (const n of [2, 3, 4, 5, 6, 8, 9, 10, 12, 15, 16, 25, 60, 64, 81, 120, 125]) {
    const impulse = new Float64Array(2 * n);
    impulse[0] = 1;
    fft(tableOf(n), 0, impulse, 0, new Float64Array(fftScratchLength(n)), 0);
    for (let k = 0; k < n; k++) assert.ok(impulse[2 * k] === 1 && impulse[2 * k + 1] === 0, `the impulse's spectrum at ${k} of ${n}`);
    const constant = new Float64Array(2 * n);
    for (let j = 0; j < n; j++) constant[2 * j] = 1;
    fft(tableOf(n), 0, constant, 0, new Float64Array(fftScratchLength(n)), 0);
    assert.equal(constant[0], n, `a constant's first term at ${n}`);
  }
  const four = Float64Array.of(1, 0, 2, 0, 3, 0, 4, 0);
  fft(tableOf(4), 0, four, 0, new Float64Array(8), 0);
  assert.deepEqual([...four], [10, 0, -2, 2, -2, 0, -2, -2]);
});

test('the real transform is the complex transform of the reals, at even and odd lengths, and back', () => {
  const rng = makeStream(23);
  for (const n of [...lengthsUpTo(400), 1000, 1024, 1215, 4096, 6250]) {
    const table = realTableOf(n);
    const data = new Float64Array(realFftDataLength(n));
    const scratch = new Float64Array(realFftScratchLength(n));
    const x = Float64Array.from({ length: n }, () => rng.unit() * 2 - 1);
    data.set(x);
    realFft(table, 0, data, 0, scratch, 0);
    const complex = new Float64Array(2 * n);
    for (let j = 0; j < n; j++) complex[2 * j] = x[j];
    fft(tableOf(n), 0, complex, 0, new Float64Array(fftScratchLength(n)), 0);
    const bound = 4 * EPSILON * (Math.log2(n) + 2) * largest(complex);
    assert.ok(largestDifference(data, complex, realFftDataLength(n)) <= bound, `length ${n}: ${largestDifference(data, complex, realFftDataLength(n))}`);
    // X_0 (and X_n/2) are real.
    assert.equal(data[1], 0);
    if (n % 2 === 0) assert.equal(data[n + 1], 0);
    realFftInverse(table, 0, data, 0, scratch, 0);
    let most = 0;
    for (let j = 0; j < n; j++) most = Math.max(most, Math.abs(data[j] / n - x[j]));
    assert.ok(most <= 4 * EPSILON * (Math.log2(n) + 2), `length ${n}: back off by ${most}`);
  }
});

test('a block of sequences gives each the bits of its transform alone, at every width, forward and back', () => {
  const rng = makeStream(24);
  for (const n of [1, 2, 3, 4, 5, 6, 8, 9, 12, 16, 20, 27, 32, 45, 64, 75, 128, 150, 256, 375, 512, 600]) {
    const table = tableOf(n);
    for (const width of [1, 2, 3, 7, 16, 17]) {
      for (const inverse of [false, true]) {
        const block = Float64Array.from({ length: 2 * n * width }, () => rng.unit() * 2 - 1);
        const columns = Array.from({ length: width }, (_, w) => {
          const column = new Float64Array(2 * n);
          for (let j = 0; j < n; j++) {
            column[2 * j] = block[2 * (j * width + w)];
            column[2 * j + 1] = block[2 * (j * width + w) + 1];
          }
          fft(table, 0, column, 0, new Float64Array(fftScratchLength(n)), 0, inverse);
          return column;
        });
        fftColumns(table, 0, block, 0, width, new Float64Array(fftScratchLength(n, width)), 0, inverse);
        for (let w = 0; w < width; w++) {
          for (let j = 0; j < 2 * n; j++) {
            const value = block[2 * (Math.floor(j / 2) * width + w) + (j % 2)];
            assert.ok(Object.is(value, columns[w][j]), `length ${n}, width ${width}, column ${w}, value ${j}${inverse ? ', inverse' : ''}`);
          }
        }
      }
    }
  }
});

/** The buffers of a convolution of geometry `g`, its tables written. */
function convolutionBuffersOf(g) {
  const lengths = convolutionLengths(g);
  const buffers = Object.fromEntries(Object.entries(lengths).map(([name, length]) => [name, new Float64Array(length)]));
  convolutionTableInto(g, buffers.table, 0);
  return buffers;
}

/** Runs the passes of `g` (the kernel's, then the signal's) on `buffers`, each pass's items cut as `cut(items)` says. */
function convolveWith(g, buffers, cut = items => [[0, items]]) {
  for (const pass of CONVOLUTION_PASSES) {
    if (!pass.dims.includes(g[GEOMETRY.dims])) continue;
    for (const [from, to] of cut(convolutionItems(pass.name, g))) {
      convolutionRun(pass.name, g, buffers.table, 0, buffers.kernel, buffers.signal, buffers.first, buffers.second, buffers.spectrum, buffers.scratch, from, to);
    }
  }
}

/**
 * A convolution of random fields with a kernel falling with the offset, run whole, against the direct sum: the
 * largest difference over the sum of the magnitudes it is made of.
 */
function convolutionAgainstDirect(dims, fields, m, r, rng) {
  const g = convolutionGeometry(dims, fields, m, r);
  const buffers = convolutionBuffersOf(g);
  const M = [m[0], m[1], dims === 3 ? m[2] : 1];
  const R = [r[0], r[1], dims === 3 ? r[2] : 0];
  const kernelAt = (a, b, c) => 1 / (1 + 0.3 * a * a + 0.2 * b * b + 0.4 * c * c) ** 2;
  for (let a = 0; a <= R[0]; a++) {
    for (let b = 0; b <= R[1]; b++) for (let c = 0; c <= R[2]; c++) buffers.kernel[(a * (R[1] + 1) + b) * (R[2] + 1) + c] = kernelAt(a, b, c);
  }
  for (let i = 0; i < buffers.signal.length; i++) buffers.signal[i] = rng.unit() < 0.1 ? 0 : rng.unit() * 4 - 1;
  const x = buffers.signal.slice();
  convolveWith(g, buffers);
  const points = M[0] * M[1] * M[2];
  let worst = 0;
  for (let f = 0; f < fields; f++) {
    for (let i = 0; i < M[0]; i++) {
      for (let j = 0; j < M[1]; j++) {
        for (let k = 0; k < M[2]; k++) {
          let sum = 0;
          let magnitude = 0;
          for (let a = Math.max(0, i - R[0]); a <= Math.min(M[0] - 1, i + R[0]); a++) {
            for (let b = Math.max(0, j - R[1]); b <= Math.min(M[1] - 1, j + R[1]); b++) {
              for (let c = Math.max(0, k - R[2]); c <= Math.min(M[2] - 1, k + R[2]); c++) {
                const term = kernelAt(Math.abs(i - a), Math.abs(j - b), Math.abs(k - c)) * x[f * points + (a * M[1] + b) * M[2] + c];
                sum += term;
                magnitude += Math.abs(term);
              }
            }
          }
          const value = buffers.signal[f * points + (i * M[1] + j) * M[2] + k];
          if (magnitude > 0) worst = Math.max(worst, Math.abs(value - sum) / magnitude);
        }
      }
    }
  }
  return { worst, g };
}

test('the convolution on a 2D and a 3D grid is the direct sum: a whole kernel, a narrow one, several fields, one point an axis', () => {
  const rng = makeStream(25);
  const cases = [
    [2, 1, [5, 7], [4, 6]],
    [2, 4, [30, 17], [29, 16]],
    [2, 2, [40, 33], [3, 5]],
    [2, 1, [1, 1], [0, 0]],
    [2, 1, [1, 9], [0, 8]],
    [2, 1, [9, 1], [8, 0]],
    [2, 4, [64, 64], [63, 63]],
    [2, 1, [100, 3], [0, 2]],
    [3, 1, [5, 6, 7], [4, 5, 6]],
    [3, 2, [9, 12, 20], [2, 3, 19]],
    [3, 1, [12, 9, 40], [11, 8, 39]],
    [3, 1, [1, 1, 3], [0, 0, 2]],
    [3, 1, [3, 1, 1], [2, 0, 0]],
    [3, 1, [16, 16, 16], [3, 3, 3]],
  ];
  for (const [dims, fields, m, r] of cases) {
    const { worst, g } = convolutionAgainstDirect(dims, fields, m, r, rng);
    const total = g[GEOMETRY.n] * g[GEOMETRY.n + 1] * g[GEOMETRY.n + 2];
    // Rounding over the passes: a few units an axis's transform, forward and back.
    assert.ok(worst <= 16 * EPSILON * Math.log2(2 * total), `${dims}D, ${fields} fields, ${m.join(' × ')}, radius ${r.join(', ')}: ${worst} of the sum's magnitude`);
  }
});

test('the convolution answers the same bits however its passes\' items are cut, and each item writes the range it says', () => {
  const rng = makeStream(26);
  for (const [dims, fields, m, r] of [[2, 3, [21, 34], [20, 5]], [3, 2, [6, 7, 18], [5, 2, 17]]]) {
    const g = convolutionGeometry(dims, fields, m, r);
    const whole = convolutionBuffersOf(g);
    for (let i = 0; i < whole.kernel.length; i++) whole.kernel[i] = 1 / (1 + i);
    for (let i = 0; i < whole.signal.length; i++) whole.signal[i] = rng.unit() - 0.5;
    const one = convolutionBuffersOf(g);
    one.kernel.set(whole.kernel);
    one.signal.set(whole.signal);
    convolveWith(g, whole);
    // Item by item, last to first, each checked to write within its range and nothing else.
    const lengths = convolutionLengths(g);
    for (const pass of CONVOLUTION_PASSES) {
      if (!pass.dims.includes(dims)) continue;
      const target = convolutionPassOfTarget(pass, dims);
      const items = convolutionItems(pass.name, g);
      assert.equal(convolutionItemStart(pass.name, g, 0), 0, `${pass.name} starts at 0`);
      assert.ok(convolutionItemStart(pass.name, g, items) <= lengths[target], `${pass.name} ends within its buffer`);
      for (let item = items - 1; item >= 0; item--) {
        const before = Object.fromEntries(Object.entries(one).map(([name, buffer]) => [name, buffer.slice()]));
        convolutionRun(pass.name, g, one.table, 0, one.kernel, one.signal, one.first, one.second, one.spectrum, one.scratch, item, item + 1);
        const from = convolutionItemStart(pass.name, g, item);
        const to = convolutionItemStart(pass.name, g, item + 1);
        assert.ok(from < to, `${pass.name}, item ${item} writes something`);
        for (const [name, buffer] of Object.entries(one)) {
          if (name === 'scratch') continue;
          for (let i = 0; i < buffer.length; i++) {
            if (Object.is(buffer[i], before[name][i])) continue;
            assert.ok(name === target && i >= from && i < to, `${dims}D ${pass.name}, item ${item}: ${name}[${i}] is outside [${from}, ${to}) of ${target}`);
          }
        }
      }
    }
    for (let i = 0; i < whole.signal.length; i++) assert.ok(Object.is(one.signal[i], whole.signal[i]), `${dims}D: value ${i}`);
  }
});

/** The buffer a pass writes, by its role's name in `convolutionLengths`. */
function convolutionPassOfTarget(pass, dims) {
  return dims === 2 && pass.writes2 ? pass.writes2 : pass.writes;
}

test('a convolution\'s geometry refuses what has no convolution', () => {
  assert.throws(() => convolutionGeometry(1, 1, [4], [1]), { code: 'convolution-dimensions' });
  assert.throws(() => convolutionGeometry(4, 1, [4, 4, 4, 4], [1, 1, 1, 1]), { code: 'convolution-dimensions' });
  assert.throws(() => convolutionGeometry(2, 0, [4, 4], [1, 1]), { code: 'convolution-fields' });
  assert.throws(() => convolutionGeometry(2, 1, [0, 4], [0, 1]), { code: 'convolution-axis-points' });
  assert.throws(() => convolutionGeometry(2, 1, [4, 4], [4, 1]), { code: 'convolution-kernel-radius' });
  assert.throws(() => convolutionGeometry(2, 1, [4, 4], [-1, 1]), { code: 'convolution-kernel-radius' });
  assert.throws(() => convolutionGeometry(3, 1, [4, 4, 2.5], [1, 1, 1]), { code: 'convolution-axis-points' });
  // A geometry of fewer points or a smaller radius takes no more of any buffer than the largest one.
  const most = convolutionLengths(convolutionGeometry(3, 2, [20, 17, 31], [19, 4, 30], true));
  for (const [m, r] of [[[20, 17, 31], [19, 4, 30]], [[19, 17, 30], [10, 4, 29]], [[1, 1, 1], [0, 0, 0]], [[7, 16, 25], [6, 0, 3]]]) {
    const lengths = convolutionLengths(convolutionGeometry(3, 2, m, r));
    for (const [name, length] of Object.entries(lengths)) assert.ok(length <= most[name], `${m.join(' × ')}, ${r.join(', ')}: ${name}`);
  }
  assert.equal(CONVOLUTION_BLOCK, 16);
});

test('no transform, table or pass makes an array', () => {
  const n = 360;
  const table = new Float64Array(fftTableLength(n));
  const realTable = new Float64Array(realFftTableLength(n));
  const data = new Float64Array(2 * n * 5);
  const scratch = new Float64Array(fftScratchLength(n, 5));
  const odd = 375;
  const oddTable = new Float64Array(realFftTableLength(odd));
  const oddData = new Float64Array(realFftDataLength(odd));
  const oddScratch = new Float64Array(realFftScratchLength(odd));
  const root = new Float64Array(2);
  assert.deepEqual(arraysMade(() => 'the transforms', () => {
    fftTableInto(n, table, 0);
    realFftTableInto(n, realTable, 0);
    realFftTableInto(odd, oddTable, 0);
    rootOfUnityInto(7, n, root, 0);
    fft(table, 0, data, 0, scratch, 0);
    fft(table, 0, data, 0, scratch, 0, true);
    fftColumns(table, 0, data, 0, 5, scratch, 0);
    realFft(realTable, 0, data, 0, scratch, 0);
    realFftInverse(realTable, 0, data, 0, scratch, 0);
    realFft(oddTable, 0, oddData, 0, oddScratch, 0);
    realFftInverse(oddTable, 0, oddData, 0, oddScratch, 0);
  }), {});
  for (const [dims, m, r] of [[2, [20, 30], [19, 4]], [3, [5, 6, 20], [4, 2, 19]]]) {
    const g = convolutionGeometry(dims, 2, m, r);
    const buffers = convolutionBuffersOf(g);
    assert.deepEqual(arraysMade(() => `the ${dims}D convolution`, () => {
      convolutionTableInto(g, buffers.table, 0);
      for (const pass of CONVOLUTION_PASSES) {
        if (!pass.dims.includes(dims)) continue;
        const items = convolutionItems(pass.name, g);
        convolutionItemStart(pass.name, g, items);
        convolutionRun(pass.name, g, buffers.table, 0, buffers.kernel, buffers.signal, buffers.first, buffers.second, buffers.spectrum, buffers.scratch, 0, items);
      }
    }), {});
  }
});
