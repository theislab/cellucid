/**
 * @fileoverview The fast Fourier transform: complex and real transforms of
 * any length whose prime factors are 2, 3 and 5, over one sequence or a
 * block of sequences side by side; and the linear convolution of real
 * fields on a 2D or 3D grid with an even kernel, its transforms over the
 * grid cut into passes whose items any worker may take. FIt-SNE's
 * repulsion (Linderman et al. 2019) convolves its interpolation grid with
 * this every iteration, and the embedding density its binned counts once.
 *
 * **The transform.** Stockham's self-sorting form (Van Loan, "Computational
 * Frameworks for the Fast Fourier Transform", §1.7; the pass as Govindaraju
 * et al. 2008 write it): a pass of radix r reads its input at stride n/r,
 * multiplies by the twiddles, takes the r-point transform and writes in
 * order, so no digit reversal is needed. The power of two of a length is
 * taken in the fewest passes of radix 8 and 4 (radix 2 only for a single
 * factor 2), then a pass of radix 3 or 5 a factor. The passes run between
 * the data and a scratch the caller hands, and an odd count of passes ends
 * with a copy back, so a transform answers in place and makes nothing (the
 * convolution's passes read the answer where the last pass left it and
 * make no copy). Unnormalised both ways: the inverse of the forward is `n`
 * times the input.
 *
 * **The same bits everywhere.** Only `+ − ×`, each output of a pass by one
 * expression in one order. The twiddles are the roots of unity
 * `e^(−2πi m/n)`, each computed alone (never by a recurrence) from the
 * octant `m/n` lies in, an angle of at most π/4 held to about 100 bits and
 * handed to msun's kernels (`det-math.js` `sinOfReduced`, `cosOfReduced`):
 * within one unit in the last place of the true root, and exact or
 * correctly rounded where the value is (1, 0, 1/2 and √3/2 at a twelfth of
 * a turn, √2/2 at an eighth). A sequence of a block
 * (`fftColumns`) is transformed by the same operations as the sequence
 * alone (`fft`), so a grid's lines give the same bits however a gang cuts
 * them.
 *
 * **Tables.** A transform reads a table the caller holds: the length, the
 * radices and the twiddles of each pass (`fftTableLength`, `fftTableInto`;
 * `realFftTableLength`, `realFftTableInto`). A table is made once for its
 * length and read by every transform of it, and lies at an offset of any
 * `Float64Array`, so a program keeps it in a state buffer and remakes it
 * only when its length changes.
 *
 * **Data.** A complex sequence is interleaved, `re, im` a value. A real
 * transform of length n works in place in `2(⌊n/2⌋ + 1)` values (FFTW's
 * layout): n reals in, the `⌊n/2⌋ + 1` complex values of the half spectrum
 * out, and back.
 *
 * **The convolution** (`CONVOLUTION_PASSES`): signal fields of `m` points an
 * axis convolved with a kernel even in each axis and 0 beyond a radius `r`
 * an axis (`r < m`), each output point the sum over the input points of
 * the kernel at their offset. The grid is padded to `n = convolutionLength(m,
 * r)` an axis, so the circular convolution there is the linear one. The
 * kernel's spectrum is real and even, and is kept at half its frequencies
 * an axis but the last, scaled by 1/(the grid's points). Its passes
 * (forward along the last axis, along the middle axis of a 3D grid, along
 * the first axis multiplied by the kernel's spectrum and back, then the
 * middle and the last axis back) each read one buffer and write another in
 * a layout where each item's output is one contiguous range after the
 * previous item's: an item is a row, or a block of `CONVOLUTION_BLOCK`
 * columns. Its lines are padded with zeros as it reads them, and only the
 * `m` points an axis the output needs are kept. Every pass's items are
 * independent; the next pass reads what the previous one wrote.
 *
 * @module numerics/fft
 */

import { formatCountOf } from '../utils/format-units.js';
import { cosOfReduced, exponentOf, sinOfReduced } from './det-math.js';

// ---------------------------------------------------------------------------
// Lengths
// ---------------------------------------------------------------------------

/**
 * Whether `n` is a length the transforms take: an integer of 1 or more
 * whose prime factors are 2, 3 and 5.
 *
 * @param {number} n
 * @returns {boolean}
 */
export function isFftLength(n) {
  if (!Number.isSafeInteger(n) || n < 1) return false;
  let rest = n;
  while (rest % 2 === 0) rest /= 2;
  while (rest % 3 === 0) rest /= 3;
  while (rest % 5 === 0) rest /= 5;
  return rest === 1;
}

/**
 * The least length the transforms take at or above `n` (an integer of 1
 * or more).
 *
 * @param {number} n
 * @returns {number}
 */
export function fftLengthAtLeast(n) {
  if (!Number.isSafeInteger(n) || n < 1) throw Object.assign(new RangeError(`A length is an integer of 1 or more, not ${String(n)}.`), { code: 'fft-length' });
  let length = n;
  while (!isFftLength(length)) length++;
  return length;
}

// ---------------------------------------------------------------------------
// Roots of unity
// ---------------------------------------------------------------------------

/** √3/2, correctly rounded (`Math.sqrt` rounds once, the halving is exact). */
const HALF_SQRT3 = Math.sqrt(3) / 2;
/** π/4 as a head (the double nearest) and a tail. */
const QUARTER_PI_HI = 7.85398163397448278999e-01;
const QUARTER_PI_LO = 3.06161699786838301793e-17;
/** 2^27 + 1: splits a double into two halves of 26 bits whose products are exact (Veltkamp, Dekker). */
const SPLITTER = 134217729;

/** The low part of the product `a · b`: `a · b − fl(a · b)` exactly, by Dekker's product of the halves. */
function productError(a, b, product) {
  let t = SPLITTER * a;
  const aHi = t - (t - a);
  const aLo = a - aHi;
  t = SPLITTER * b;
  const bHi = t - (t - b);
  const bLo = b - bHi;
  return ((aHi * bHi - product) + aHi * bLo + aLo * bHi) + aLo * bLo;
}

/**
 * `e^(−2πi m/n)` into `out[at]` (its real part) and `out[at + 1]` (its
 * imaginary part), for integers `0 ≤ m < n`: the forward transform's
 * twiddle. The angle is brought into [0, π/4] by the octant `8m/n` lies in,
 * in integers, so msun's kernels see an angle of at most π/4 and the
 * symmetries hold exactly (a root and its conjugate, its negative and its
 * swap are the same numbers); the cosine and sine of 0, π/6 and π/4 are
 * written as their exact or correctly rounded values. A zero is +0.
 *
 * @param {number} m
 * @param {number} n
 * @param {Float64Array} out
 * @param {number} at
 */
export function rootOfUnityInto(m, n, out, at) {
  // The angle 2π m/n as π a/(4n), a in [0, 8n).
  let a = 8 * m;
  let sinSign = 1;
  let cosSign = 1;
  let swap = false;
  if (a > 4 * n) {
    a = 8 * n - a;
    sinSign = -1;
  }
  if (a > 2 * n) {
    a = 4 * n - a;
    cosSign = -1;
  }
  if (a > n) {
    a = 2 * n - a;
    swap = true;
  }
  // a in [0, n]: an angle of π a/(4n) in [0, π/4].
  let c;
  let s;
  if (a === 0) {
    c = 1;
    s = 0;
  } else if (a === n) {
    c = Math.SQRT1_2;
    s = Math.SQRT1_2;
  } else if (3 * a === 2 * n) {
    c = HALF_SQRT3;
    s = 0.5;
  } else {
    // The angle (a/n) · π/4 to about 100 bits: a/n as a head and its remainder, times π/4's head and tail, the
    // product of the heads exact, then summed into a head and a tail the kernels take.
    const q = a / n;
    const qn = q * n;
    const qLow = ((a - qn) - productError(q, n, qn)) / n;
    const head = q * QUARTER_PI_HI;
    const tail = productError(q, QUARTER_PI_HI, head) + (q * QUARTER_PI_LO + qLow * QUARTER_PI_HI);
    const angle = head + tail;
    const angleTail = tail - (angle - head);
    c = cosOfReduced(angle, angleTail);
    s = sinOfReduced(angle, angleTail);
  }
  const cosine = cosSign * (swap ? s : c);
  const sine = sinSign * (swap ? c : s);
  out[at] = cosine + 0;
  out[at + 1] = -sine + 0;
}

// ---------------------------------------------------------------------------
// The complex transform
// ---------------------------------------------------------------------------

/** Where a table's twiddles start, after its length, its pass count and its radices. */
const twiddlesAt = (table, at) => at + 2 + (table[at + 1] | 0);

/**
 * The radices of the passes of length `n`, in order, written into
 * `table[at …]` when a table is handed; answers how many there are. The
 * power of two 2^k takes the fewest passes, ⌈k/3⌉, of 8s and then 4s (a
 * lone 2 only for k = 1); then a 3 a factor 3 and a 5 a factor 5. Makes
 * nothing.
 */
function radicesInto(n, table, at) {
  if (!isFftLength(n)) throw Object.assign(new RangeError(`The transform takes a length whose prime factors are 2, 3 and 5, not ${String(n)}.`), { code: 'fft-length-factors' });
  let twos = 0;
  let rest = n;
  while (rest % 2 === 0) {
    twos++;
    rest /= 2;
  }
  const powerPasses = Math.ceil(twos / 3);
  const eights = twos === 1 ? 0 : twos - 2 * powerPasses;
  let count = 0;
  for (let i = 0; i < powerPasses; i++) {
    if (table !== null) table[at + count] = twos === 1 ? 2 : i < eights ? 8 : 4;
    count++;
  }
  while (rest % 3 === 0) {
    if (table !== null) table[at + count] = 3;
    count++;
    rest /= 3;
  }
  while (rest % 5 === 0) {
    if (table !== null) table[at + count] = 5;
    count++;
    rest /= 5;
  }
  return count;
}

/**
 * The values a table of the complex transform of length `n` takes: its
 * length, its pass count, its radices, and `n − 1` twiddles (each pass of
 * radix r after passes whose radices multiply to `s` holds `s · (r − 1)`).
 *
 * @param {number} n
 * @returns {number}
 */
export function fftTableLength(n) {
  return 2 + radicesInto(n, null, 0) + 2 * (n - 1);
}

/**
 * Writes the table of the complex transform of length `n` into
 * `table[at …]` (`fftTableLength(n)` values). Makes nothing.
 *
 * @param {number} n
 * @param {Float64Array} table
 * @param {number} at
 */
export function fftTableInto(n, table, at) {
  const passes = radicesInto(n, table, at + 2);
  table[at] = n;
  table[at + 1] = passes;
  let t = at + 2 + passes;
  let span = 1;
  for (let p = 0; p < passes; p++) {
    const r = table[at + 2 + p];
    const step = n / (span * r);
    for (let k = 0; k < span; k++) {
      for (let q = 1; q < r; q++) {
        rootOfUnityInto(q * k * step, n, table, t);
        t += 2;
      }
    }
    span *= r;
  }
}

/**
 * The values the scratch of a transform of `width` sequences of length `n`
 * side by side takes: `2 n width` (the passes' other buffer).
 *
 * @param {number} n
 * @param {number} [width]
 * @returns {number}
 */
export function fftScratchLength(n, width = 1) {
  return 2 * n * width;
}

// cos(2π/3) and the forward sine part −sin(2π/3); cos(2π/5), cos(4π/5) and −sin(2π/5), −sin(4π/5).
const ROOTS = new Float64Array(6);
rootOfUnityInto(1, 3, ROOTS, 0);
rootOfUnityInto(1, 5, ROOTS, 2);
rootOfUnityInto(2, 5, ROOTS, 4);
const SQRT_HALF = Math.SQRT1_2;
const C3 = ROOTS[0];
const S3 = ROOTS[1];
const C5A = ROOTS[2];
const S5A = ROOTS[3];
const C5B = ROOTS[4];
const S5B = ROOTS[5];

// Each pass of radix r reads `src` from `s` and writes `dst` from `d`, for a
// length `n` after passes whose radices multiply to `span`, with its
// twiddles at `tw[t …]` and `sign` 1 forward, −1 inverse (the twiddles and
// the butterfly's sines conjugated). Element j of the input is at
// `s + 2 j`; the butterfly of (b, k) reads elements `b·span + k + q·n/r`
// and writes `b·span·r + k + q·span`. A block's pass (`…Block`) does the
// same for `width` sequences side by side, element j of sequence w at
// `2 (j · width + w)`, with the same expressions in the same order.

function pass2(src, s, dst, d, n, span, tw, t, sign) {
  const stride = (n) | 0;
  const groups = (n / (2 * span)) | 0;
  for (let k = 0; k < span; k++) {
    const w1r = tw[t + 2 * k];
    const w1i = sign * tw[t + 2 * k + 1];
    for (let b = 0; b < groups; b++) {
      const i0 = s + 2 * (b * span + k);
      const i1 = i0 + stride;
      const o0 = d + 2 * (b * span * 2 + k);
      const o1 = o0 + 2 * span;
      const x0r = src[i0];
      const x0i = src[i0 + 1];
      const ar = src[i1];
      const ai = src[i1 + 1];
      const x1r = ar * w1r - ai * w1i;
      const x1i = ar * w1i + ai * w1r;
      dst[o0] = x0r + x1r;
      dst[o0 + 1] = x0i + x1i;
      dst[o1] = x0r - x1r;
      dst[o1 + 1] = x0i - x1i;
    }
  }
}

function pass2Block(src, s, dst, d, n, span, tw, t, sign, width) {
  const stride = (n * width) | 0;
  const groups = (n / (2 * span)) | 0;
  const run = 2 * width;
  for (let k = 0; k < span; k++) {
    const w1r = tw[t + 2 * k];
    const w1i = sign * tw[t + 2 * k + 1];
    for (let b = 0; b < groups; b++) {
      const j0 = s + run * (b * span + k);
      const p0 = d + run * (b * span * 2 + k);
      const p1 = p0 + run * span;
      for (let e = 0; e < run; e += 2) {
        const i0 = j0 + e;
        const i1 = i0 + stride;
        const o0 = p0 + e;
        const o1 = p1 + e;
        const x0r = src[i0];
        const x0i = src[i0 + 1];
        const ar = src[i1];
        const ai = src[i1 + 1];
        const x1r = ar * w1r - ai * w1i;
        const x1i = ar * w1i + ai * w1r;
        dst[o0] = x0r + x1r;
        dst[o0 + 1] = x0i + x1i;
        dst[o1] = x0r - x1r;
        dst[o1 + 1] = x0i - x1i;
      }
    }
  }
}

function pass3(src, s, dst, d, n, span, tw, t, sign) {
  const stride = ((2 * n) / 3) | 0;
  const groups = (n / (3 * span)) | 0;
  const s3 = sign * S3;
  for (let k = 0; k < span; k++) {
    const w = t + 4 * k;
    const w1r = tw[w];
    const w1i = sign * tw[w + 1];
    const w2r = tw[w + 2];
    const w2i = sign * tw[w + 3];
    for (let b = 0; b < groups; b++) {
      const i0 = s + 2 * (b * span + k);
      const i1 = i0 + stride;
      const i2 = i1 + stride;
      const o0 = d + 2 * (b * span * 3 + k);
      const o1 = o0 + 2 * span;
      const o2 = o1 + 2 * span;
      const x0r = src[i0];
      const x0i = src[i0 + 1];
      let ar = src[i1];
      let ai = src[i1 + 1];
      const x1r = ar * w1r - ai * w1i;
      const x1i = ar * w1i + ai * w1r;
      ar = src[i2];
      ai = src[i2 + 1];
      const x2r = ar * w2r - ai * w2i;
      const x2i = ar * w2i + ai * w2r;
      const t1r = x1r + x2r;
      const t1i = x1i + x2i;
      const t2r = x0r + C3 * t1r;
      const t2i = x0i + C3 * t1i;
      const t3r = s3 * (x1r - x2r);
      const t3i = s3 * (x1i - x2i);
      dst[o0] = x0r + t1r;
      dst[o0 + 1] = x0i + t1i;
      dst[o1] = t2r - t3i;
      dst[o1 + 1] = t2i + t3r;
      dst[o2] = t2r + t3i;
      dst[o2 + 1] = t2i - t3r;
    }
  }
}

function pass3Block(src, s, dst, d, n, span, tw, t, sign, width) {
  const stride = (((2 * n) / 3) * width) | 0;
  const groups = (n / (3 * span)) | 0;
  const run = 2 * width;
  const s3 = sign * S3;
  for (let k = 0; k < span; k++) {
    const w = t + 4 * k;
    const w1r = tw[w];
    const w1i = sign * tw[w + 1];
    const w2r = tw[w + 2];
    const w2i = sign * tw[w + 3];
    for (let b = 0; b < groups; b++) {
      const j0 = s + run * (b * span + k);
      const p0 = d + run * (b * span * 3 + k);
      for (let e = 0; e < run; e += 2) {
        const i0 = j0 + e;
        const i1 = i0 + stride;
        const i2 = i1 + stride;
        const o0 = p0 + e;
        const o1 = o0 + run * span;
        const o2 = o1 + run * span;
        const x0r = src[i0];
        const x0i = src[i0 + 1];
        let ar = src[i1];
        let ai = src[i1 + 1];
        const x1r = ar * w1r - ai * w1i;
        const x1i = ar * w1i + ai * w1r;
        ar = src[i2];
        ai = src[i2 + 1];
        const x2r = ar * w2r - ai * w2i;
        const x2i = ar * w2i + ai * w2r;
        const t1r = x1r + x2r;
        const t1i = x1i + x2i;
        const t2r = x0r + C3 * t1r;
        const t2i = x0i + C3 * t1i;
        const t3r = s3 * (x1r - x2r);
        const t3i = s3 * (x1i - x2i);
        dst[o0] = x0r + t1r;
        dst[o0 + 1] = x0i + t1i;
        dst[o1] = t2r - t3i;
        dst[o1 + 1] = t2i + t3r;
        dst[o2] = t2r + t3i;
        dst[o2 + 1] = t2i - t3r;
      }
    }
  }
}

function pass4(src, s, dst, d, n, span, tw, t, sign) {
  const stride = (n / 2) | 0;
  const groups = (n / (4 * span)) | 0;
  for (let k = 0; k < span; k++) {
    const w = t + 6 * k;
    const w1r = tw[w];
    const w1i = sign * tw[w + 1];
    const w2r = tw[w + 2];
    const w2i = sign * tw[w + 3];
    const w3r = tw[w + 4];
    const w3i = sign * tw[w + 5];
    for (let b = 0; b < groups; b++) {
      const i0 = s + 2 * (b * span + k);
      const i1 = i0 + stride;
      const i2 = i1 + stride;
      const i3 = i2 + stride;
      const o0 = d + 2 * (b * span * 4 + k);
      const o1 = o0 + 2 * span;
      const o2 = o1 + 2 * span;
      const o3 = o2 + 2 * span;
      const x0r = src[i0];
      const x0i = src[i0 + 1];
      let ar = src[i1];
      let ai = src[i1 + 1];
      const x1r = ar * w1r - ai * w1i;
      const x1i = ar * w1i + ai * w1r;
      ar = src[i2];
      ai = src[i2 + 1];
      const x2r = ar * w2r - ai * w2i;
      const x2i = ar * w2i + ai * w2r;
      ar = src[i3];
      ai = src[i3 + 1];
      const x3r = ar * w3r - ai * w3i;
      const x3i = ar * w3i + ai * w3r;
      const ar0 = x0r + x2r;
      const ai0 = x0i + x2i;
      const ar1 = x0r - x2r;
      const ai1 = x0i - x2i;
      const br0 = x1r + x3r;
      const bi0 = x1i + x3i;
      // (x1 − x3) times −i forward, +i inverse.
      const br1 = sign * (x1i - x3i);
      const bi1 = sign * (x3r - x1r);
      dst[o0] = ar0 + br0;
      dst[o0 + 1] = ai0 + bi0;
      dst[o1] = ar1 + br1;
      dst[o1 + 1] = ai1 + bi1;
      dst[o2] = ar0 - br0;
      dst[o2 + 1] = ai0 - bi0;
      dst[o3] = ar1 - br1;
      dst[o3 + 1] = ai1 - bi1;
    }
  }
}

function pass4Block(src, s, dst, d, n, span, tw, t, sign, width) {
  const stride = ((n / 2) * width) | 0;
  const groups = (n / (4 * span)) | 0;
  const run = 2 * width;
  for (let k = 0; k < span; k++) {
    const w = t + 6 * k;
    const w1r = tw[w];
    const w1i = sign * tw[w + 1];
    const w2r = tw[w + 2];
    const w2i = sign * tw[w + 3];
    const w3r = tw[w + 4];
    const w3i = sign * tw[w + 5];
    for (let b = 0; b < groups; b++) {
      const j0 = s + run * (b * span + k);
      const p0 = d + run * (b * span * 4 + k);
      for (let e = 0; e < run; e += 2) {
        const i0 = j0 + e;
        const i1 = i0 + stride;
        const i2 = i1 + stride;
        const i3 = i2 + stride;
        const o0 = p0 + e;
        const o1 = o0 + run * span;
        const o2 = o1 + run * span;
        const o3 = o2 + run * span;
        const x0r = src[i0];
        const x0i = src[i0 + 1];
        let ar = src[i1];
        let ai = src[i1 + 1];
        const x1r = ar * w1r - ai * w1i;
        const x1i = ar * w1i + ai * w1r;
        ar = src[i2];
        ai = src[i2 + 1];
        const x2r = ar * w2r - ai * w2i;
        const x2i = ar * w2i + ai * w2r;
        ar = src[i3];
        ai = src[i3 + 1];
        const x3r = ar * w3r - ai * w3i;
        const x3i = ar * w3i + ai * w3r;
        const ar0 = x0r + x2r;
        const ai0 = x0i + x2i;
        const ar1 = x0r - x2r;
        const ai1 = x0i - x2i;
        const br0 = x1r + x3r;
        const bi0 = x1i + x3i;
        const br1 = sign * (x1i - x3i);
        const bi1 = sign * (x3r - x1r);
        dst[o0] = ar0 + br0;
        dst[o0 + 1] = ai0 + bi0;
        dst[o1] = ar1 + br1;
        dst[o1 + 1] = ai1 + bi1;
        dst[o2] = ar0 - br0;
        dst[o2 + 1] = ai0 - bi0;
        dst[o3] = ar1 - br1;
        dst[o3 + 1] = ai1 - bi1;
      }
    }
  }
}

function pass8(src, s, dst, d, n, span, tw, t, sign) {
  const stride = (n / 4) | 0;
  const groups = (n / (8 * span)) | 0;
  for (let k = 0; k < span; k++) {
    const w = t + 14 * k;
    const w1r = tw[w];
    const w1i = sign * tw[w + 1];
    const w2r = tw[w + 2];
    const w2i = sign * tw[w + 3];
    const w3r = tw[w + 4];
    const w3i = sign * tw[w + 5];
    const w4r = tw[w + 6];
    const w4i = sign * tw[w + 7];
    const w5r = tw[w + 8];
    const w5i = sign * tw[w + 9];
    const w6r = tw[w + 10];
    const w6i = sign * tw[w + 11];
    const w7r = tw[w + 12];
    const w7i = sign * tw[w + 13];
    for (let b = 0; b < groups; b++) {
      const i0 = s + 2 * (b * span + k);
      const i1 = i0 + stride;
      const i2 = i1 + stride;
      const i3 = i2 + stride;
      const i4 = i3 + stride;
      const i5 = i4 + stride;
      const i6 = i5 + stride;
      const i7 = i6 + stride;
      const o0 = d + 2 * (b * span * 8 + k);
      const o1 = o0 + 2 * span;
      const o2 = o1 + 2 * span;
      const o3 = o2 + 2 * span;
      const o4 = o3 + 2 * span;
      const o5 = o4 + 2 * span;
      const o6 = o5 + 2 * span;
      const o7 = o6 + 2 * span;
      const x0r = src[i0];
      const x0i = src[i0 + 1];
      let ar = src[i1];
      let ai = src[i1 + 1];
      const x1r = ar * w1r - ai * w1i;
      const x1i = ar * w1i + ai * w1r;
      ar = src[i2];
      ai = src[i2 + 1];
      const x2r = ar * w2r - ai * w2i;
      const x2i = ar * w2i + ai * w2r;
      ar = src[i3];
      ai = src[i3 + 1];
      const x3r = ar * w3r - ai * w3i;
      const x3i = ar * w3i + ai * w3r;
      ar = src[i4];
      ai = src[i4 + 1];
      const x4r = ar * w4r - ai * w4i;
      const x4i = ar * w4i + ai * w4r;
      ar = src[i5];
      ai = src[i5 + 1];
      const x5r = ar * w5r - ai * w5i;
      const x5i = ar * w5i + ai * w5r;
      ar = src[i6];
      ai = src[i6 + 1];
      const x6r = ar * w6r - ai * w6i;
      const x6i = ar * w6i + ai * w6r;
      ar = src[i7];
      ai = src[i7 + 1];
      const x7r = ar * w7r - ai * w7i;
      const x7i = ar * w7i + ai * w7r;
      // The even inputs' 4-point transform (e) and the odd inputs' (o).
      const a0r = x0r + x4r;
      const a0i = x0i + x4i;
      const a1r = x0r - x4r;
      const a1i = x0i - x4i;
      const a2r = x2r + x6r;
      const a2i = x2i + x6i;
      const a3r = sign * (x2i - x6i);
      const a3i = sign * (x6r - x2r);
      const b0r = x1r + x5r;
      const b0i = x1i + x5i;
      const b1r = x1r - x5r;
      const b1i = x1i - x5i;
      const b2r = x3r + x7r;
      const b2i = x3i + x7i;
      const b3r = sign * (x3i - x7i);
      const b3i = sign * (x7r - x3r);
      const e0r = a0r + a2r;
      const e0i = a0i + a2i;
      const e2r = a0r - a2r;
      const e2i = a0i - a2i;
      const e1r = a1r + a3r;
      const e1i = a1i + a3i;
      const e3r = a1r - a3r;
      const e3i = a1i - a3i;
      const o0r = b0r + b2r;
      const o0i = b0i + b2i;
      const p2r = b0r - b2r;
      const p2i = b0i - b2i;
      const p1r = b1r + b3r;
      const p1i = b1i + b3i;
      const p3r = b1r - b3r;
      const p3i = b1i - b3i;
      // The odd part times e^(∓πi k/4): (1 ∓ i)/√2, ∓i, (−1 ∓ i)/√2.
      const o1r = (p1r + sign * p1i) * SQRT_HALF;
      const o1i = (p1i - sign * p1r) * SQRT_HALF;
      const o2r = sign * p2i;
      const o2i = -sign * p2r;
      const o3r = (sign * p3i - p3r) * SQRT_HALF;
      const o3i = (-p3i - sign * p3r) * SQRT_HALF;
      dst[o0] = e0r + o0r;
      dst[o0 + 1] = e0i + o0i;
      dst[o4] = e0r - o0r;
      dst[o4 + 1] = e0i - o0i;
      dst[o1] = e1r + o1r;
      dst[o1 + 1] = e1i + o1i;
      dst[o5] = e1r - o1r;
      dst[o5 + 1] = e1i - o1i;
      dst[o2] = e2r + o2r;
      dst[o2 + 1] = e2i + o2i;
      dst[o6] = e2r - o2r;
      dst[o6 + 1] = e2i - o2i;
      dst[o3] = e3r + o3r;
      dst[o3 + 1] = e3i + o3i;
      dst[o7] = e3r - o3r;
      dst[o7 + 1] = e3i - o3i;
    }
  }
}

function pass8Block(src, s, dst, d, n, span, tw, t, sign, width) {
  const stride = ((n / 4) * width) | 0;
  const groups = (n / (8 * span)) | 0;
  const run = 2 * width;
  for (let k = 0; k < span; k++) {
    const w = t + 14 * k;
    const w1r = tw[w];
    const w1i = sign * tw[w + 1];
    const w2r = tw[w + 2];
    const w2i = sign * tw[w + 3];
    const w3r = tw[w + 4];
    const w3i = sign * tw[w + 5];
    const w4r = tw[w + 6];
    const w4i = sign * tw[w + 7];
    const w5r = tw[w + 8];
    const w5i = sign * tw[w + 9];
    const w6r = tw[w + 10];
    const w6i = sign * tw[w + 11];
    const w7r = tw[w + 12];
    const w7i = sign * tw[w + 13];
    for (let b = 0; b < groups; b++) {
      const j0 = s + run * (b * span + k);
      const p0 = d + run * (b * span * 8 + k);
      for (let e = 0; e < run; e += 2) {
        const i0 = j0 + e;
        const i1 = i0 + stride;
        const i2 = i1 + stride;
        const i3 = i2 + stride;
        const i4 = i3 + stride;
        const i5 = i4 + stride;
        const i6 = i5 + stride;
        const i7 = i6 + stride;
        const o0 = p0 + e;
        const o1 = o0 + run * span;
        const o2 = o1 + run * span;
        const o3 = o2 + run * span;
        const o4 = o3 + run * span;
        const o5 = o4 + run * span;
        const o6 = o5 + run * span;
        const o7 = o6 + run * span;
        const x0r = src[i0];
        const x0i = src[i0 + 1];
        let ar = src[i1];
        let ai = src[i1 + 1];
        const x1r = ar * w1r - ai * w1i;
        const x1i = ar * w1i + ai * w1r;
        ar = src[i2];
        ai = src[i2 + 1];
        const x2r = ar * w2r - ai * w2i;
        const x2i = ar * w2i + ai * w2r;
        ar = src[i3];
        ai = src[i3 + 1];
        const x3r = ar * w3r - ai * w3i;
        const x3i = ar * w3i + ai * w3r;
        ar = src[i4];
        ai = src[i4 + 1];
        const x4r = ar * w4r - ai * w4i;
        const x4i = ar * w4i + ai * w4r;
        ar = src[i5];
        ai = src[i5 + 1];
        const x5r = ar * w5r - ai * w5i;
        const x5i = ar * w5i + ai * w5r;
        ar = src[i6];
        ai = src[i6 + 1];
        const x6r = ar * w6r - ai * w6i;
        const x6i = ar * w6i + ai * w6r;
        ar = src[i7];
        ai = src[i7 + 1];
        const x7r = ar * w7r - ai * w7i;
        const x7i = ar * w7i + ai * w7r;
        // The even inputs' 4-point transform (e) and the odd inputs' (o).
        const a0r = x0r + x4r;
        const a0i = x0i + x4i;
        const a1r = x0r - x4r;
        const a1i = x0i - x4i;
        const a2r = x2r + x6r;
        const a2i = x2i + x6i;
        const a3r = sign * (x2i - x6i);
        const a3i = sign * (x6r - x2r);
        const b0r = x1r + x5r;
        const b0i = x1i + x5i;
        const b1r = x1r - x5r;
        const b1i = x1i - x5i;
        const b2r = x3r + x7r;
        const b2i = x3i + x7i;
        const b3r = sign * (x3i - x7i);
        const b3i = sign * (x7r - x3r);
        const e0r = a0r + a2r;
        const e0i = a0i + a2i;
        const e2r = a0r - a2r;
        const e2i = a0i - a2i;
        const e1r = a1r + a3r;
        const e1i = a1i + a3i;
        const e3r = a1r - a3r;
        const e3i = a1i - a3i;
        const o0r = b0r + b2r;
        const o0i = b0i + b2i;
        const p2r = b0r - b2r;
        const p2i = b0i - b2i;
        const p1r = b1r + b3r;
        const p1i = b1i + b3i;
        const p3r = b1r - b3r;
        const p3i = b1i - b3i;
        // The odd part times e^(∓πi k/4): (1 ∓ i)/√2, ∓i, (−1 ∓ i)/√2.
        const o1r = (p1r + sign * p1i) * SQRT_HALF;
        const o1i = (p1i - sign * p1r) * SQRT_HALF;
        const o2r = sign * p2i;
        const o2i = -sign * p2r;
        const o3r = (sign * p3i - p3r) * SQRT_HALF;
        const o3i = (-p3i - sign * p3r) * SQRT_HALF;
        dst[o0] = e0r + o0r;
        dst[o0 + 1] = e0i + o0i;
        dst[o4] = e0r - o0r;
        dst[o4 + 1] = e0i - o0i;
        dst[o1] = e1r + o1r;
        dst[o1 + 1] = e1i + o1i;
        dst[o5] = e1r - o1r;
        dst[o5 + 1] = e1i - o1i;
        dst[o2] = e2r + o2r;
        dst[o2 + 1] = e2i + o2i;
        dst[o6] = e2r - o2r;
        dst[o6 + 1] = e2i - o2i;
        dst[o3] = e3r + o3r;
        dst[o3 + 1] = e3i + o3i;
        dst[o7] = e3r - o3r;
        dst[o7 + 1] = e3i - o3i;
      }
    }
  }
}

function pass5(src, s, dst, d, n, span, tw, t, sign) {
  const stride = ((2 * n) / 5) | 0;
  const groups = (n / (5 * span)) | 0;
  const s5a = sign * S5A;
  const s5b = sign * S5B;
  for (let k = 0; k < span; k++) {
    const w = t + 8 * k;
    const w1r = tw[w];
    const w1i = sign * tw[w + 1];
    const w2r = tw[w + 2];
    const w2i = sign * tw[w + 3];
    const w3r = tw[w + 4];
    const w3i = sign * tw[w + 5];
    const w4r = tw[w + 6];
    const w4i = sign * tw[w + 7];
    for (let b = 0; b < groups; b++) {
      const i0 = s + 2 * (b * span + k);
      const i1 = i0 + stride;
      const i2 = i1 + stride;
      const i3 = i2 + stride;
      const i4 = i3 + stride;
      const o0 = d + 2 * (b * span * 5 + k);
      const o1 = o0 + 2 * span;
      const o2 = o1 + 2 * span;
      const o3 = o2 + 2 * span;
      const o4 = o3 + 2 * span;
      const x0r = src[i0];
      const x0i = src[i0 + 1];
      let ar = src[i1];
      let ai = src[i1 + 1];
      const x1r = ar * w1r - ai * w1i;
      const x1i = ar * w1i + ai * w1r;
      ar = src[i2];
      ai = src[i2 + 1];
      const x2r = ar * w2r - ai * w2i;
      const x2i = ar * w2i + ai * w2r;
      ar = src[i3];
      ai = src[i3 + 1];
      const x3r = ar * w3r - ai * w3i;
      const x3i = ar * w3i + ai * w3r;
      ar = src[i4];
      ai = src[i4 + 1];
      const x4r = ar * w4r - ai * w4i;
      const x4i = ar * w4i + ai * w4r;
      const t1r = x1r + x4r;
      const t1i = x1i + x4i;
      const t2r = x2r + x3r;
      const t2i = x2i + x3i;
      const t3r = x1r - x4r;
      const t3i = x1i - x4i;
      const t4r = x2r - x3r;
      const t4i = x2i - x3i;
      const a1r = x0r + C5A * t1r + C5B * t2r;
      const a1i = x0i + C5A * t1i + C5B * t2i;
      const a2r = x0r + C5B * t1r + C5A * t2r;
      const a2i = x0i + C5B * t1i + C5A * t2i;
      const b1r = s5a * t3r + s5b * t4r;
      const b1i = s5a * t3i + s5b * t4i;
      const b2r = s5b * t3r - s5a * t4r;
      const b2i = s5b * t3i - s5a * t4i;
      dst[o0] = x0r + t1r + t2r;
      dst[o0 + 1] = x0i + t1i + t2i;
      dst[o1] = a1r - b1i;
      dst[o1 + 1] = a1i + b1r;
      dst[o4] = a1r + b1i;
      dst[o4 + 1] = a1i - b1r;
      dst[o2] = a2r - b2i;
      dst[o2 + 1] = a2i + b2r;
      dst[o3] = a2r + b2i;
      dst[o3 + 1] = a2i - b2r;
    }
  }
}

function pass5Block(src, s, dst, d, n, span, tw, t, sign, width) {
  const stride = (((2 * n) / 5) * width) | 0;
  const groups = (n / (5 * span)) | 0;
  const run = 2 * width;
  const s5a = sign * S5A;
  const s5b = sign * S5B;
  for (let k = 0; k < span; k++) {
    const w = t + 8 * k;
    const w1r = tw[w];
    const w1i = sign * tw[w + 1];
    const w2r = tw[w + 2];
    const w2i = sign * tw[w + 3];
    const w3r = tw[w + 4];
    const w3i = sign * tw[w + 5];
    const w4r = tw[w + 6];
    const w4i = sign * tw[w + 7];
    for (let b = 0; b < groups; b++) {
      const j0 = s + run * (b * span + k);
      const p0 = d + run * (b * span * 5 + k);
      for (let e = 0; e < run; e += 2) {
        const i0 = j0 + e;
        const i1 = i0 + stride;
        const i2 = i1 + stride;
        const i3 = i2 + stride;
        const i4 = i3 + stride;
        const o0 = p0 + e;
        const o1 = o0 + run * span;
        const o2 = o1 + run * span;
        const o3 = o2 + run * span;
        const o4 = o3 + run * span;
        const x0r = src[i0];
        const x0i = src[i0 + 1];
        let ar = src[i1];
        let ai = src[i1 + 1];
        const x1r = ar * w1r - ai * w1i;
        const x1i = ar * w1i + ai * w1r;
        ar = src[i2];
        ai = src[i2 + 1];
        const x2r = ar * w2r - ai * w2i;
        const x2i = ar * w2i + ai * w2r;
        ar = src[i3];
        ai = src[i3 + 1];
        const x3r = ar * w3r - ai * w3i;
        const x3i = ar * w3i + ai * w3r;
        ar = src[i4];
        ai = src[i4 + 1];
        const x4r = ar * w4r - ai * w4i;
        const x4i = ar * w4i + ai * w4r;
        const t1r = x1r + x4r;
        const t1i = x1i + x4i;
        const t2r = x2r + x3r;
        const t2i = x2i + x3i;
        const t3r = x1r - x4r;
        const t3i = x1i - x4i;
        const t4r = x2r - x3r;
        const t4i = x2i - x3i;
        const a1r = x0r + C5A * t1r + C5B * t2r;
        const a1i = x0i + C5A * t1i + C5B * t2i;
        const a2r = x0r + C5B * t1r + C5A * t2r;
        const a2i = x0i + C5B * t1i + C5A * t2i;
        const b1r = s5a * t3r + s5b * t4r;
        const b1i = s5a * t3i + s5b * t4i;
        const b2r = s5b * t3r - s5a * t4r;
        const b2i = s5b * t3i - s5a * t4i;
        dst[o0] = x0r + t1r + t2r;
        dst[o0 + 1] = x0i + t1i + t2i;
        dst[o1] = a1r - b1i;
        dst[o1 + 1] = a1i + b1r;
        dst[o4] = a1r + b1i;
        dst[o4 + 1] = a1i - b1r;
        dst[o2] = a2r - b2i;
        dst[o2 + 1] = a2i + b2r;
        dst[o3] = a2r + b2i;
        dst[o3 + 1] = a2i - b2r;
      }
    }
  }
}

/** Where `transform` left its answer: in the data, or in the scratch (an odd count of passes). */
const IN_DATA = 0;
const IN_SCRATCH = 1;

/**
 * The passes of the table at `table[at]` over `width` sequences side by
 * side at `data[dAt …]` (one sequence where `width` is 1), between the data
 * and `scratch[sAt …]`. With `settle`, the answer ends in the data;
 * without, it is left where the last pass wrote it, and the answer says
 * where (`IN_DATA`, `IN_SCRATCH`), for a caller that reads it from either
 * and spares the copy.
 */
function transform(table, at, data, dAt, scratch, sAt, width, sign, settle) {
  // Integers as the engine keeps them, so every index below is one.
  const n = table[at] | 0;
  const passes = table[at + 1] | 0;
  let t = twiddlesAt(table, at);
  let span = 1;
  let src = data;
  let s = dAt;
  let dst = scratch;
  let d = sAt;
  for (let p = 0; p < passes; p++) {
    const r = table[at + 2 + p] | 0;
    if (width === 1) {
      if (r === 8) pass8(src, s, dst, d, n, span, table, t, sign);
      else if (r === 4) pass4(src, s, dst, d, n, span, table, t, sign);
      else if (r === 2) pass2(src, s, dst, d, n, span, table, t, sign);
      else if (r === 3) pass3(src, s, dst, d, n, span, table, t, sign);
      else pass5(src, s, dst, d, n, span, table, t, sign);
    } else if (r === 8) {
      pass8Block(src, s, dst, d, n, span, table, t, sign, width);
    } else if (r === 4) {
      pass4Block(src, s, dst, d, n, span, table, t, sign, width);
    } else if (r === 2) {
      pass2Block(src, s, dst, d, n, span, table, t, sign, width);
    } else if (r === 3) {
      pass3Block(src, s, dst, d, n, span, table, t, sign, width);
    } else {
      pass5Block(src, s, dst, d, n, span, table, t, sign, width);
    }
    t += 2 * span * (r - 1);
    span *= r;
    const from = src;
    const fromAt = s;
    src = dst;
    s = d;
    dst = from;
    d = fromAt;
  }
  if (passes % 2 === 0) return IN_DATA;
  if (!settle) return IN_SCRATCH;
  const values = 2 * n * width;
  for (let i = 0; i < values; i++) data[dAt + i] = src[s + i];
  return IN_DATA;
}

/**
 * The complex transform of the sequence at `data[dAt …]` (`n` values,
 * interleaved) in place, `n` the table's length: forward
 * (`X_k = Σ x_j e^(−2πi jk/n)`), or the inverse unnormalised (`e^(+…)`,
 * so the inverse of the forward is `n` times the input). `scratch[sAt …]`
 * holds `fftScratchLength(n)` values for its passes. Makes nothing.
 *
 * @param {Float64Array} table - `fftTableInto`'s
 * @param {number} tAt
 * @param {Float64Array} data
 * @param {number} dAt
 * @param {Float64Array} scratch
 * @param {number} sAt
 * @param {boolean} [inverse]
 */
export function fft(table, tAt, data, dAt, scratch, sAt, inverse = false) {
  transform(table, tAt, data, dAt, scratch, sAt, 1, inverse ? -1 : 1, true);
}

/**
 * The complex transform of `width` sequences side by side, in place: a
 * block of `n` rows of `width` complex values at `data[dAt …]`, each
 * column a sequence (row-major: value j of column w at `2 (j·width + w)`).
 * Each column answers the same bits as `fft` of it alone. `scratch[sAt …]`
 * holds `fftScratchLength(n, width)` values. Makes nothing.
 *
 * @param {Float64Array} table - `fftTableInto`'s
 * @param {number} tAt
 * @param {Float64Array} data
 * @param {number} dAt
 * @param {number} width
 * @param {Float64Array} scratch
 * @param {number} sAt
 * @param {boolean} [inverse]
 */
export function fftColumns(table, tAt, data, dAt, width, scratch, sAt, inverse = false) {
  transform(table, tAt, data, dAt, scratch, sAt, width, inverse ? -1 : 1, true);
}

// ---------------------------------------------------------------------------
// The real transform
// ---------------------------------------------------------------------------

/** Where a real transform's table holds its complex transform's: after its length and where its twiddles are. */
const REAL_HEAD = 2;

/**
 * The values a table of the real transform of length `n` takes: the
 * length and where the twiddles of its last pass start, then for an even
 * `n` the complex transform's of `n/2` and the twiddles `e^(−2πi k/n)` for
 * `k ≤ n/4`, for an odd `n` the complex transform's of `n`.
 *
 * @param {number} n
 * @returns {number}
 */
export function realFftTableLength(n) {
  if (n % 2 === 1) return REAL_HEAD + fftTableLength(n);
  return REAL_HEAD + fftTableLength(n / 2) + 2 * (Math.floor(n / 4) + 1);
}

/**
 * Writes the table of the real transform of length `n` into
 * `table[at …]` (`realFftTableLength(n)` values).
 *
 * @param {number} n
 * @param {Float64Array} table
 * @param {number} at
 */
export function realFftTableInto(n, table, at) {
  table[at] = n;
  if (n % 2 === 1) {
    table[at + 1] = 0;
    fftTableInto(n, table, at + REAL_HEAD);
    return;
  }
  const half = n / 2;
  fftTableInto(half, table, at + REAL_HEAD);
  const t = REAL_HEAD + fftTableLength(half);
  table[at + 1] = t;
  for (let k = 0; k <= Math.floor(n / 4); k++) rootOfUnityInto(k, n, table, at + t + 2 * k);
}

/**
 * The values a real transform of length `n` takes: `2 (⌊n/2⌋ + 1)` (the
 * half spectrum, the reals it is made from at its start).
 *
 * @param {number} n
 * @returns {number}
 */
export function realFftDataLength(n) {
  return 2 * (Math.floor(n / 2) + 1);
}

/**
 * The values the scratch of a real transform of length `n` takes: `n` for
 * an even length, `4 n` for an odd one (made complex, then transformed).
 *
 * @param {number} n
 * @returns {number}
 */
export function realFftScratchLength(n) {
  return n % 2 === 0 ? n : 4 * n;
}

/**
 * The transform of the `n` reals at `data[dAt …]` in place, `n` the
 * table's length: the half spectrum `X_0 … X_⌊n/2⌋` (`X_k = Σ x_j
 * e^(−2πi jk/n)`, the rest its conjugates), interleaved in
 * `realFftDataLength(n)` values. An even length is a complex transform of
 * `n/2` (the reals paired as complex values) and a pass that splits it.
 * `scratch[sAt …]` holds `realFftScratchLength(n)` values. Makes nothing.
 *
 * @param {Float64Array} table - `realFftTableInto`'s
 * @param {number} tAt
 * @param {Float64Array} data
 * @param {number} dAt
 * @param {Float64Array} scratch
 * @param {number} sAt
 */
export function realFft(table, tAt, data, dAt, scratch, sAt) {
  const n = table[tAt] | 0;
  if (n % 2 === 1) {
    // Made complex in the scratch, transformed there, the half spectrum copied out.
    for (let j = 0; j < n; j++) {
      scratch[sAt + 2 * j] = data[dAt + j];
      scratch[sAt + 2 * j + 1] = 0;
    }
    fft(table, tAt + REAL_HEAD, scratch, sAt, scratch, sAt + 2 * n);
    const values = realFftDataLength(n);
    for (let i = 0; i < values; i++) data[dAt + i] = scratch[sAt + i];
    return;
  }
  const half = n >> 1;
  // Z = the transform of z_j = x_2j + i x_2j+1, read where its passes left it; X written over the data.
  const inData = transform(table, tAt + REAL_HEAD, data, dAt, scratch, sAt, 1, 1, false) === IN_DATA;
  const z = inData ? data : scratch;
  const zAt = inData ? dAt : sAt;
  const tw = tAt + (table[tAt + 1] | 0);
  // X_0 and X_half from Z_0.
  const z0r = z[zAt];
  const z0i = z[zAt + 1];
  data[dAt] = z0r + z0i;
  data[dAt + 1] = 0;
  data[dAt + 2 * half] = z0r - z0i;
  data[dAt + 2 * half + 1] = 0;
  // Each pair k, half − k: E = (Z_k + conj Z_half−k)/2, O = −i (Z_k − conj Z_half−k)/2,
  // T = W^k O; X_k = E + T, X_half−k = conj(E − T).
  for (let k = 1; 2 * k <= half; k++) {
    const a = dAt + 2 * k;
    const b = dAt + 2 * (half - k);
    const ar = z[zAt + 2 * k];
    const ai = z[zAt + 2 * k + 1];
    const br = z[zAt + 2 * (half - k)];
    const bi = -z[zAt + 2 * (half - k) + 1];
    const er = 0.5 * (ar + br);
    const ei = 0.5 * (ai + bi);
    const or = 0.5 * (ai - bi);
    const oi = 0.5 * (br - ar);
    const wr = table[tw + 2 * k];
    const wi = table[tw + 2 * k + 1];
    const tr = wr * or - wi * oi;
    const ti = wr * oi + wi * or;
    data[a] = er + tr;
    data[a + 1] = ei + ti;
    data[b] = er - tr;
    data[b + 1] = ti - ei;
  }
}

/**
 * The inverse of `realFft`, unnormalised: the half spectrum at
 * `data[dAt …]` (`realFftDataLength(n)` values, the imaginary parts of
 * `X_0` and, for an even `n`, `X_n/2` read as 0) back to `n` times the
 * reals it is the spectrum of, in its first `n` values. `scratch[sAt …]`
 * holds `realFftScratchLength(n)` values. Makes nothing.
 *
 * @param {Float64Array} table - `realFftTableInto`'s
 * @param {number} tAt
 * @param {Float64Array} data
 * @param {number} dAt
 * @param {Float64Array} scratch
 * @param {number} sAt
 */
export function realFftInverse(table, tAt, data, dAt, scratch, sAt) {
  const n = table[tAt] | 0;
  if (n % 2 === 1) {
    // The whole spectrum, its upper half the conjugates of its lower, transformed back in the scratch.
    const top = (n - 1) / 2;
    scratch[sAt] = data[dAt];
    scratch[sAt + 1] = 0;
    for (let k = 1; k <= top; k++) {
      const re = data[dAt + 2 * k];
      const im = data[dAt + 2 * k + 1];
      scratch[sAt + 2 * k] = re;
      scratch[sAt + 2 * k + 1] = im;
      scratch[sAt + 2 * (n - k)] = re;
      scratch[sAt + 2 * (n - k) + 1] = -im;
    }
    fft(table, tAt + REAL_HEAD, scratch, sAt, scratch, sAt + 2 * n, true);
    for (let j = 0; j < n; j++) data[dAt + j] = scratch[sAt + 2 * j];
    return;
  }
  const half = n >> 1;
  const tw = tAt + (table[tAt + 1] | 0);
  // Z'_0 = (X_0 + X_half) + i (X_0 − X_half); each pair k, half − k: P = X_k + conj X_half−k,
  // Q = X_k − conj X_half−k, U = i conj(W^k) Q; Z'_k = P + U, Z'_half−k = conj(P − U).
  const x0 = data[dAt];
  const xh = data[dAt + 2 * half];
  data[dAt] = x0 + xh;
  data[dAt + 1] = x0 - xh;
  for (let k = 1; 2 * k <= half; k++) {
    const a = dAt + 2 * k;
    const b = dAt + 2 * (half - k);
    const ar = data[a];
    const ai = data[a + 1];
    const br = data[b];
    const bi = -data[b + 1];
    const pr = ar + br;
    const pi = ai + bi;
    const qr = ar - br;
    const qi = ai - bi;
    const wr = table[tw + 2 * k];
    const wi = -table[tw + 2 * k + 1];
    // conj(W^k) Q, then times i.
    const vr = wr * qr - wi * qi;
    const vi = wr * qi + wi * qr;
    const ur = -vi;
    const ui = vr;
    data[a] = pr + ur;
    data[a + 1] = pi + ui;
    data[b] = pr - ur;
    data[b + 1] = ui - pi;
  }
  fft(table, tAt + REAL_HEAD, data, dAt, scratch, sAt, true);
}

// ---------------------------------------------------------------------------
// The convolution on a grid
// ---------------------------------------------------------------------------

/**
 * The columns of a block an item of a column pass transforms side by side:
 * long enough that a pass's inner loop runs over contiguous values, short
 * enough that a block of a long axis stays in a core's cache. A layout
 * choice, not a result's: a column answers the same bits in any block.
 */
export const CONVOLUTION_BLOCK = 16;

/**
 * The padded length of an axis of `m` points convolved with a kernel of
 * radius `r` (`0 ≤ r < m`): the least even length whose prime factors are
 * 2, 3 and 5 at or above `m + r`, so the circular convolution there is the
 * linear one (no output point within `m` reaches past `m + r − 1` around)
 * and the last axis's real transform is of an even length.
 *
 * @param {number} m
 * @param {number} r
 * @returns {number}
 */
export function convolutionLength(m, r) {
  let length = fftLengthAtLeast(m + r);
  while (length % 2 === 1) length = fftLengthAtLeast(length + 1);
  return length;
}

/**
 * Where each number of a convolution's geometry lies: `dims`, `fields`,
 * the signal's points `m` an axis, the kernel's radius `r` an axis, the
 * padded lengths `n` an axis (axes 0 … dims − 1; a 2D grid's third axis is
 * 1 point, radius 0), the complex values of the last axis's half spectrum
 * `half`, its blocks of `CONVOLUTION_BLOCK` columns `blocks`, and where its
 * table holds the last axis's real transform, axis 0's and axis 1's
 * complex ones (3D), and how long the table is.
 */
export const GEOMETRY = Object.freeze({
  dims: 0, fields: 1, m: 2, r: 5, n: 8, half: 11, blocks: 12, lastTable: 13, axis0Table: 14, axis1Table: 15, table: 16, length: 17,
});

/** The values of `table` the fewest passes of a length at most `n` may take: `fftTableLength` of any length up to `n` is at most this. */
function fftTableLengthAtMost(n) {
  return 2 + exponentOf(n) + 2 * (n - 1);
}

/**
 * The geometry of a convolution (`GEOMETRY`): `fields` signal fields of
 * `signal[i]` points an axis, convolved with a kernel even in each axis and
 * 0 past `radius[i]` (each below its axis's points), on a 2D or 3D grid.
 * An array of numbers, what a program passes as a call's arguments. With
 * `atMost` true the table's length is one any geometry of no more points
 * and radius can use (a buffer's, made for the largest call).
 *
 * @param {number} dims - 2 or 3
 * @param {number} fields
 * @param {ArrayLike<number>} signal
 * @param {ArrayLike<number>} radius
 * @param {boolean} [atMost]
 * @returns {number[]}
 */
export function convolutionGeometry(dims, fields, signal, radius, atMost = false) {
  if (dims !== 2 && dims !== 3) throw Object.assign(new RangeError(`A convolution's grid is 2D or 3D, not ${String(dims)}D.`), { code: 'convolution-dimensions' });
  if (!Number.isSafeInteger(fields) || fields < 1) throw Object.assign(new RangeError(`A convolution convolves 1 or more fields, not ${String(fields)}.`), { code: 'convolution-fields' });
  const g = new Array(GEOMETRY.length).fill(0);
  g[GEOMETRY.dims] = dims;
  g[GEOMETRY.fields] = fields;
  for (let axis = 0; axis < 3; axis++) {
    const m = axis < dims ? signal[axis] : 1;
    const r = axis < dims ? radius[axis] : 0;
    if (!Number.isSafeInteger(m) || m < 1) throw Object.assign(new RangeError(`Axis ${axis} of the signal holds 1 or more points, not ${String(m)}.`), { code: 'convolution-axis-points' });
    if (!Number.isSafeInteger(r) || r < 0 || r >= m) throw Object.assign(new RangeError(`Axis ${axis}'s kernel radius is from 0 to one less than its ${formatCountOf(m, 'point')}, not ${String(r)}.`), { code: 'convolution-kernel-radius' });
    g[GEOMETRY.m + axis] = m;
    g[GEOMETRY.r + axis] = r;
    g[GEOMETRY.n + axis] = axis < dims ? convolutionLength(m, r) : 1;
  }
  const last = g[GEOMETRY.n + dims - 1];
  const half = last / 2 + 1;
  g[GEOMETRY.half] = half;
  g[GEOMETRY.blocks] = Math.ceil(half / CONVOLUTION_BLOCK);
  const complexLength = atMost ? fftTableLengthAtMost : fftTableLength;
  let at = 0;
  g[GEOMETRY.lastTable] = at;
  at += atMost ? REAL_HEAD + fftTableLengthAtMost(last / 2) + 2 * (Math.floor(last / 4) + 1) : realFftTableLength(last);
  g[GEOMETRY.axis0Table] = at;
  at += complexLength(g[GEOMETRY.n]);
  g[GEOMETRY.axis1Table] = at;
  if (dims === 3) at += complexLength(g[GEOMETRY.n + 1]);
  g[GEOMETRY.table] = at;
  return g;
}

/**
 * The values each buffer of a convolution of geometry `g` takes, the
 * largest a call of it uses (`signal`, `kernel`, `first`, `second`,
 * `spectrum`, `scratch` and `table`, as `CONVOLUTION_PASSES` names them). A
 * geometry of fewer points or a smaller radius takes no more.
 *
 * @param {ArrayLike<number>} g
 * @returns {{signal: number, kernel: number, first: number, second: number, spectrum: number, scratch: number, table: number}}
 */
export function convolutionLengths(g) {
  const dims = g[GEOMETRY.dims];
  const fields = g[GEOMETRY.fields];
  const [m0, m1, m2] = [g[GEOMETRY.m], g[GEOMETRY.m + 1], g[GEOMETRY.m + 2]];
  const [r0, r1, r2] = [g[GEOMETRY.r], g[GEOMETRY.r + 1], g[GEOMETRY.r + 2]];
  const [n0, n1] = [g[GEOMETRY.n], g[GEOMETRY.n + 1]];
  const half = g[GEOMETRY.half];
  const last = g[GEOMETRY.n + dims - 1];
  const intermediate = dims === 2 ? fields * m0 * half : fields * m0 * n1 * half;
  const longest = dims === 2 ? n0 : Math.max(n0, n1);
  return {
    signal: fields * m0 * m1 * m2,
    kernel: (r0 + 1) * (r1 + 1) * (r2 + 1),
    first: 2 * intermediate,
    second: 2 * intermediate,
    spectrum: dims === 2 ? (n0 / 2 + 1) * half : (n0 / 2 + 1) * (n1 / 2 + 1) * half,
    // A row and its transform's scratch; a block of columns and its transform's.
    scratch: Math.max(realFftDataLength(last) + realFftScratchLength(last), 2 * fftScratchLength(longest, CONVOLUTION_BLOCK)),
    table: g[GEOMETRY.table],
  };
}

/**
 * Writes the tables of a convolution of geometry `g` (made with `atMost`
 * false) into `table[at …]`: the last axis's real transform, axis 0's and
 * (3D) axis 1's complex ones, where `g` says.
 *
 * @param {ArrayLike<number>} g
 * @param {Float64Array} table
 * @param {number} at
 */
export function convolutionTableInto(g, table, at) {
  const dims = g[GEOMETRY.dims];
  realFftTableInto(g[GEOMETRY.n + dims - 1], table, at + g[GEOMETRY.lastTable]);
  fftTableInto(g[GEOMETRY.n], table, at + g[GEOMETRY.axis0Table]);
  if (dims === 3) fftTableInto(g[GEOMETRY.n + 1], table, at + g[GEOMETRY.axis1Table]);
}

/**
 * A convolution's passes, in the order they run: the kernel's (its
 * spectrum, from its values in the kernel's first orthant), then the
 * signal's (the fields convolved in place). Each reads the buffer `reads`
 * and writes `writes`; the 2D grid has no middle axis, and its first-axis
 * passes read and write as `reads2`, `writes2` say.
 */
export const CONVOLUTION_PASSES = Object.freeze([
  { name: 'kernelRows', kernel: true, dims: [2, 3], reads: 'kernel', writes: 'first' },
  { name: 'kernelAxis1', kernel: true, dims: [3], reads: 'first', writes: 'second' },
  { name: 'kernelAxis0', kernel: true, dims: [2, 3], reads: 'second', writes: 'spectrum', reads2: 'first' },
  { name: 'rows', kernel: false, dims: [2, 3], reads: 'signal', writes: 'first' },
  { name: 'axis1', kernel: false, dims: [3], reads: 'first', writes: 'second' },
  { name: 'axis0', kernel: false, dims: [2, 3], reads: 'second', writes: 'first', reads2: 'first', writes2: 'second' },
  { name: 'axis1Back', kernel: false, dims: [3], reads: 'first', writes: 'second' },
  { name: 'rowsBack', kernel: false, dims: [2, 3], reads: 'second', writes: 'signal' },
].map(pass => Object.freeze(pass)));

/** The pass named `name`, and the buffer it writes on a grid of `dims`. */
export function convolutionPassOf(name, dims) {
  const pass = CONVOLUTION_PASSES.find(each => each.name === name);
  if (pass === undefined) throw Object.assign(new RangeError(`No convolution pass is named '${name}'.`), { code: 'convolution-pass-unknown' });
  return { ...pass, reads: dims === 2 && pass.reads2 ? pass.reads2 : pass.reads, writes: dims === 2 && pass.writes2 ? pass.writes2 : pass.writes };
}

/** The width of block `b` of a last axis of `half` complex values. */
const blockWidth = (half, b) => Math.min(CONVOLUTION_BLOCK, half - b * CONVOLUTION_BLOCK);

/**
 * The block of rows of `w` values at `scratch[at …]` transformed along its
 * columns (forward for `sign` 1, back for −1) with the table at
 * `table[t]`, between it and `scratch[other …]`; answers where the answer
 * lies, so no pass copies it back.
 */
function columnsAt(table, t, scratch, at, other, w, sign) {
  return transform(table, t, scratch, at, scratch, other, w, sign, false) === IN_DATA ? at : other;
}

/** Where index j of a padded axis of n points finds the kernel: its offset when within the radius r either way, else −1. */
const offsetOf = (j, r, n) => (j <= r ? j : j >= n - r ? n - j : -1);

/**
 * How many items the pass `name` has for geometry `g`: rows (`kernelRows`,
 * `rows`, `rowsBack`), or blocks of columns of a plane or a line.
 *
 * @param {string} name
 * @param {ArrayLike<number>} g
 * @returns {number}
 */
export function convolutionItems(name, g) {
  const dims = g[GEOMETRY.dims];
  const fields = g[GEOMETRY.fields];
  const m0 = g[GEOMETRY.m];
  const m1 = g[GEOMETRY.m + 1];
  const blocks = g[GEOMETRY.blocks];
  const n1half = g[GEOMETRY.n + 1] / 2 + 1;
  switch (name) {
    case 'kernelRows': return dims === 2 ? g[GEOMETRY.r] + 1 : (g[GEOMETRY.r] + 1) * (g[GEOMETRY.r + 1] + 1);
    case 'kernelAxis1': return (g[GEOMETRY.r] + 1) * blocks;
    case 'kernelAxis0': return dims === 2 ? blocks : blocks * n1half;
    case 'rows':
    case 'rowsBack': return dims === 2 ? fields * m0 : fields * m0 * m1;
    case 'axis1':
    case 'axis1Back': return fields * m0 * blocks;
    case 'axis0': return dims === 2 ? fields * blocks : fields * blocks * g[GEOMETRY.n + 1];
    default: throw Object.assign(new RangeError(`No convolution pass is named '${name}'.`), { code: 'convolution-pass-unknown' });
  }
}

/**
 * Where item `item` of the pass `name` starts writing in the buffer the
 * pass writes (in its values): each item writes one contiguous range, which
 * ends where the next item's starts, so items `[from, to)` write
 * `[start(from), start(to))`.
 *
 * @param {string} name
 * @param {ArrayLike<number>} g
 * @param {number} item - From 0 to `convolutionItems(name, g)`, the end included
 * @returns {number}
 */
export function convolutionItemStart(name, g, item) {
  const dims = g[GEOMETRY.dims];
  const m0 = g[GEOMETRY.m];
  const m1 = g[GEOMETRY.m + 1];
  const n1 = g[GEOMETRY.n + 1];
  const half = g[GEOMETRY.half];
  const blocks = g[GEOMETRY.blocks];
  const block = CONVOLUTION_BLOCK;
  const n0half = g[GEOMETRY.n] / 2 + 1;
  const n1half = n1 / 2 + 1;
  switch (name) {
    case 'kernelRows':
    case 'rows': return 2 * half * item;
    case 'kernelAxis1': {
      const o0 = Math.floor(item / blocks);
      const b = item - o0 * blocks;
      return 2 * (o0 * n1half * half + n1half * b * block);
    }
    case 'kernelAxis0': {
      // The end: the whole spectrum (the last block may be narrower than the others).
      if (item >= (dims === 2 ? blocks : blocks * n1half)) return dims === 2 ? n0half * half : n0half * n1half * half;
      if (dims === 2) return n0half * block * item;
      const b = Math.floor(item / n1half);
      const k1 = item - b * n1half;
      return n1half * n0half * b * block + k1 * n0half * blockWidth(half, b);
    }
    case 'axis0': {
      if (dims === 2) {
        const f = Math.floor(item / blocks);
        const b = item - f * blocks;
        return 2 * (f * m0 * half + m0 * b * block);
      }
      const perField = blocks * n1;
      const f = Math.floor(item / perField);
      const rest = item - f * perField;
      const b = Math.floor(rest / n1);
      const k1 = rest - b * n1;
      return 2 * (f * m0 * n1 * half + m0 * n1 * b * block + k1 * m0 * blockWidth(half, b));
    }
    case 'axis1': {
      const line = Math.floor(item / blocks);
      const b = item - line * blocks;
      return 2 * (line * n1 * half + n1 * b * block);
    }
    case 'axis1Back': {
      const line = Math.floor(item / blocks);
      const b = item - line * blocks;
      return 2 * (line * m1 * half + m1 * b * block);
    }
    case 'rowsBack': return item * g[GEOMETRY.m + dims - 1];
    default: throw Object.assign(new RangeError(`No convolution pass is named '${name}'.`), { code: 'convolution-pass-unknown' });
  }
}

/**
 * Runs items `[from, to)` of the pass `name` of a convolution of geometry
 * `g`, with its tables at `table[tAt …]` (`convolutionTableInto`) and its
 * buffers (`convolutionLengths`, each from its start): `kernel`, the
 * kernel's values over its first orthant (axis by axis, row-major, `r + 1`
 * an axis, an offset of 0 first); `signal`, the fields (field after field,
 * each row-major at `m` an axis), which `rowsBack` overwrites with the
 * convolution; `first`, `second`, the passes' intermediate grids;
 * `spectrum`, the kernel's; `scratch`, this worker's own. Every item reads
 * what earlier passes wrote and writes its own range of the buffer its pass
 * writes (`convolutionItemStart`). Makes nothing.
 *
 * @param {string} name
 * @param {ArrayLike<number>} g
 * @param {Float64Array} table
 * @param {number} tAt
 * @param {Float64Array} kernel
 * @param {Float64Array} signal
 * @param {Float64Array} first
 * @param {Float64Array} second
 * @param {Float64Array} spectrum
 * @param {Float64Array} scratch
 * @param {number} from
 * @param {number} to
 */
export function convolutionRun(name, g, table, tAt, kernel, signal, first, second, spectrum, scratch, from, to) {
  const dims = g[GEOMETRY.dims];
  switch (name) {
    case 'kernelRows': kernelRows(g, table, tAt, kernel, first, scratch, from, to); break;
    case 'kernelAxis1': kernelAxis1(g, table, tAt, first, second, scratch, from, to); break;
    case 'kernelAxis0': kernelAxis0(g, table, tAt, dims === 2 ? first : second, spectrum, scratch, from, to); break;
    case 'rows': signalRows(g, table, tAt, signal, first, scratch, from, to); break;
    case 'axis1': signalAxis1(g, table, tAt, first, second, scratch, from, to); break;
    case 'axis0':
      if (dims === 2) signalAxis0Of2(g, table, tAt, first, second, spectrum, scratch, from, to);
      else signalAxis0Of3(g, table, tAt, second, first, spectrum, scratch, from, to);
      break;
    case 'axis1Back': signalAxis1Back(g, table, tAt, first, second, scratch, from, to); break;
    case 'rowsBack': signalRowsBack(g, table, tAt, second, signal, scratch, from, to); break;
    default: throw Object.assign(new RangeError(`No convolution pass is named '${name}'.`), { code: 'convolution-pass-unknown' });
  }
}

/** The kernel's rows along the last axis, each mirrored onto the padded axis and transformed: one an offset of the axes before it. */
function kernelRows(g, table, tAt, kernel, first, scratch, from, to) {
  const dims = g[GEOMETRY.dims] | 0;
  const r = g[GEOMETRY.r + dims - 1] | 0;
  const n = g[GEOMETRY.n + dims - 1] | 0;
  const half = g[GEOMETRY.half] | 0;
  const t = tAt + (g[GEOMETRY.lastTable] | 0);
  for (let item = from; item < to; item++) {
    const row = item * (r + 1);
    const at = 2 * half * item;
    for (let j = 0; j < n; j++) {
      const o = offsetOf(j, r, n);
      first[at + j] = o < 0 ? 0 : kernel[row + o];
    }
    first[at + n] = 0;
    first[at + n + 1] = 0;
    realFft(table, t, first, at, scratch, 0);
  }
}

/** A 3D kernel's middle axis: per offset of axis 0 and block, its lines mirrored, transformed, half their frequencies kept. */
function kernelAxis1(g, table, tAt, first, second, scratch, from, to) {
  const r1 = g[GEOMETRY.r + 1] | 0;
  const n1 = g[GEOMETRY.n + 1] | 0;
  const half = g[GEOMETRY.half] | 0;
  const blocks = g[GEOMETRY.blocks] | 0;
  const n1half = (n1 >> 1) + 1;
  const t = tAt + (g[GEOMETRY.axis1Table] | 0);
  const work = 2 * n1 * CONVOLUTION_BLOCK;
  for (let item = from; item < to; item++) {
    const o0 = Math.floor(item / blocks);
    const b = item - o0 * blocks;
    const w = blockWidth(half, b);
    const column = 2 * b * CONVOLUTION_BLOCK;
    for (let j = 0; j < n1; j++) {
      const o1 = offsetOf(j, r1, n1);
      const x = 2 * j * w;
      if (o1 < 0) {
        for (let e = 0; e < 2 * w; e++) scratch[x + e] = 0;
      } else {
        const at = 2 * (o0 * (r1 + 1) + o1) * half + column;
        for (let e = 0; e < 2 * w; e++) scratch[x + e] = first[at + e];
      }
    }
    fftColumns(table, t, scratch, 0, w, scratch, work);
    const out = 2 * (o0 * n1half * half + n1half * b * CONVOLUTION_BLOCK);
    const values = 2 * n1half * w;
    for (let e = 0; e < values; e++) second[out + e] = scratch[e];
  }
}

/**
 * The kernel's first axis: its lines mirrored and transformed, the real
 * part of half their frequencies kept, scaled by 1/(the grid's points): the
 * spectrum. 2D: an item a block of the last axis's columns; 3D: a block at
 * one frequency of the middle axis.
 */
function kernelAxis0(g, table, tAt, from_, spectrum, scratch, from, to) {
  const dims = g[GEOMETRY.dims] | 0;
  const r0 = g[GEOMETRY.r] | 0;
  const n0 = g[GEOMETRY.n] | 0;
  const n1 = g[GEOMETRY.n + 1] | 0;
  const half = g[GEOMETRY.half] | 0;
  const n0half = (n0 >> 1) + 1;
  const n1half = (n1 >> 1) + 1;
  const t = tAt + (g[GEOMETRY.axis0Table] | 0);
  const scale = 1 / (n0 * n1 * g[GEOMETRY.n + 2]);
  const work = 2 * n0 * CONVOLUTION_BLOCK;
  for (let item = from; item < to; item++) {
    const b = dims === 2 ? item : Math.floor(item / n1half);
    const k1 = dims === 2 ? 0 : item - b * n1half;
    const w = blockWidth(half, b);
    // Where offset o0's line starts in what the pass reads, and the step from one offset to the next.
    const base = dims === 2 ? 2 * b * CONVOLUTION_BLOCK : 2 * (n1half * b * CONVOLUTION_BLOCK + k1 * w);
    const step = dims === 2 ? 2 * half : 2 * n1half * half;
    for (let j = 0; j < n0; j++) {
      const o0 = offsetOf(j, r0, n0);
      const x = 2 * j * w;
      if (o0 < 0) {
        for (let e = 0; e < 2 * w; e++) scratch[x + e] = 0;
      } else {
        const at = base + o0 * step;
        for (let e = 0; e < 2 * w; e++) scratch[x + e] = from_[at + e];
      }
    }
    fftColumns(table, t, scratch, 0, w, scratch, work);
    const out = dims === 2 ? n0half * b * CONVOLUTION_BLOCK : n1half * n0half * b * CONVOLUTION_BLOCK + k1 * n0half * w;
    for (let k0 = 0; k0 < n0half; k0++) {
      for (let c = 0; c < w; c++) spectrum[out + k0 * w + c] = scratch[2 * (k0 * w + c)] * scale;
    }
  }
}

/** The signal's rows along the last axis, padded with zeros and transformed. */
function signalRows(g, table, tAt, signal, first, scratch, from, to) {
  const dims = g[GEOMETRY.dims] | 0;
  const m = g[GEOMETRY.m + dims - 1] | 0;
  const n = g[GEOMETRY.n + dims - 1] | 0;
  const half = g[GEOMETRY.half] | 0;
  const t = tAt + (g[GEOMETRY.lastTable] | 0);
  for (let item = from; item < to; item++) {
    const row = item * m;
    const at = 2 * half * item;
    for (let j = 0; j < m; j++) first[at + j] = signal[row + j];
    for (let j = m; j < n + 2; j++) first[at + j] = 0;
    realFft(table, t, first, at, scratch, 0);
  }
}

/** A 3D signal's middle axis: per field, point of axis 0 and block, its lines padded with zeros and transformed. */
function signalAxis1(g, table, tAt, first, second, scratch, from, to) {
  const m1 = g[GEOMETRY.m + 1] | 0;
  const n1 = g[GEOMETRY.n + 1] | 0;
  const half = g[GEOMETRY.half] | 0;
  const blocks = g[GEOMETRY.blocks] | 0;
  const t = tAt + (g[GEOMETRY.axis1Table] | 0);
  const work = 2 * n1 * CONVOLUTION_BLOCK;
  for (let item = from; item < to; item++) {
    const line = Math.floor(item / blocks);
    const b = item - line * blocks;
    const w = blockWidth(half, b);
    const at = 2 * (line * m1 * half + b * CONVOLUTION_BLOCK);
    for (let i1 = 0; i1 < m1; i1++) {
      const x = 2 * i1 * w;
      const y = at + 2 * i1 * half;
      for (let e = 0; e < 2 * w; e++) scratch[x + e] = first[y + e];
    }
    for (let e = 2 * m1 * w; e < 2 * n1 * w; e++) scratch[e] = 0;
    const done = columnsAt(table, t, scratch, 0, work, w, 1);
    const out = 2 * (line * n1 * half + n1 * b * CONVOLUTION_BLOCK);
    const values = 2 * n1 * w;
    for (let e = 0; e < values; e++) second[out + e] = scratch[done + e];
  }
}

/** Multiplies the block of `n0` rows of `w` values at `scratch[from …]` by the spectrum's rows at `at` (half the frequencies, mirrored). */
function multiplyBySpectrum(scratch, from, n0, w, spectrum, at) {
  for (let k0 = 0; k0 < n0; k0++) {
    const s = at + (2 * k0 <= n0 ? k0 : n0 - k0) * w;
    const x = from + 2 * k0 * w;
    for (let c = 0; c < w; c++) {
      const factor = spectrum[s + c];
      scratch[x + 2 * c] *= factor;
      scratch[x + 2 * c + 1] *= factor;
    }
  }
}

/** A 2D signal's first axis, an item a field's block of columns: padded, transformed, multiplied by the spectrum, transformed back, its m0 rows kept. */
function signalAxis0Of2(g, table, tAt, first, second, spectrum, scratch, from, to) {
  const m0 = g[GEOMETRY.m] | 0;
  const n0 = g[GEOMETRY.n] | 0;
  const half = g[GEOMETRY.half] | 0;
  const blocks = g[GEOMETRY.blocks] | 0;
  const n0half = (n0 >> 1) + 1;
  const t = tAt + (g[GEOMETRY.axis0Table] | 0);
  const work = 2 * n0 * CONVOLUTION_BLOCK;
  for (let item = from; item < to; item++) {
    const f = Math.floor(item / blocks);
    const b = item - f * blocks;
    const w = blockWidth(half, b);
    const at = 2 * (f * m0 * half + b * CONVOLUTION_BLOCK);
    for (let i0 = 0; i0 < m0; i0++) {
      const x = 2 * i0 * w;
      const y = at + 2 * i0 * half;
      for (let e = 0; e < 2 * w; e++) scratch[x + e] = first[y + e];
    }
    for (let e = 2 * m0 * w; e < 2 * n0 * w; e++) scratch[e] = 0;
    const done = columnsAt(table, t, scratch, 0, work, w, 1);
    multiplyBySpectrum(scratch, done, n0, w, spectrum, n0half * b * CONVOLUTION_BLOCK);
    const back = columnsAt(table, t, scratch, done, done === 0 ? work : 0, w, -1);
    const out = 2 * (f * m0 * half + m0 * b * CONVOLUTION_BLOCK);
    const values = 2 * m0 * w;
    for (let e = 0; e < values; e++) second[out + e] = scratch[back + e];
  }
}

/** A 3D signal's first axis, an item a field's block at one frequency of the middle axis: as in 2D, the spectrum's frequency of axis 1 mirrored too. */
function signalAxis0Of3(g, table, tAt, second, first, spectrum, scratch, from, to) {
  const m0 = g[GEOMETRY.m] | 0;
  const n0 = g[GEOMETRY.n] | 0;
  const n1 = g[GEOMETRY.n + 1] | 0;
  const half = g[GEOMETRY.half] | 0;
  const blocks = g[GEOMETRY.blocks] | 0;
  const n0half = (n0 >> 1) + 1;
  const n1half = (n1 >> 1) + 1;
  const t = tAt + (g[GEOMETRY.axis0Table] | 0);
  const work = 2 * n0 * CONVOLUTION_BLOCK;
  const perField = blocks * n1;
  for (let item = from; item < to; item++) {
    const f = Math.floor(item / perField);
    const rest = item - f * perField;
    const b = Math.floor(rest / n1);
    const k1 = rest - b * n1;
    const w = blockWidth(half, b);
    // Point i0 of the line: field f's plane i0 in `second`, block b, frequency k1.
    const at = 2 * (f * m0 * n1 * half + n1 * b * CONVOLUTION_BLOCK + k1 * w);
    for (let i0 = 0; i0 < m0; i0++) {
      const x = 2 * i0 * w;
      const y = at + 2 * i0 * n1 * half;
      for (let e = 0; e < 2 * w; e++) scratch[x + e] = second[y + e];
    }
    for (let e = 2 * m0 * w; e < 2 * n0 * w; e++) scratch[e] = 0;
    const done = columnsAt(table, t, scratch, 0, work, w, 1);
    const mirrored = 2 * k1 <= n1 ? k1 : n1 - k1;
    multiplyBySpectrum(scratch, done, n0, w, spectrum, n1half * n0half * b * CONVOLUTION_BLOCK + mirrored * n0half * w);
    const back = columnsAt(table, t, scratch, done, done === 0 ? work : 0, w, -1);
    const out = 2 * (f * m0 * n1 * half + m0 * n1 * b * CONVOLUTION_BLOCK + k1 * m0 * w);
    const values = 2 * m0 * w;
    for (let e = 0; e < values; e++) first[out + e] = scratch[back + e];
  }
}

/** A 3D signal's middle axis back: per field, point of axis 0 and block, its lines transformed back, their m1 points kept. */
function signalAxis1Back(g, table, tAt, first, second, scratch, from, to) {
  const m0 = g[GEOMETRY.m] | 0;
  const m1 = g[GEOMETRY.m + 1] | 0;
  const n1 = g[GEOMETRY.n + 1] | 0;
  const half = g[GEOMETRY.half] | 0;
  const blocks = g[GEOMETRY.blocks] | 0;
  const t = tAt + (g[GEOMETRY.axis1Table] | 0);
  const work = 2 * n1 * CONVOLUTION_BLOCK;
  for (let item = from; item < to; item++) {
    const line = Math.floor(item / blocks);
    const b = item - line * blocks;
    const f = Math.floor(line / m0);
    const i0 = line - f * m0;
    const w = blockWidth(half, b);
    // Frequency k1 of point i0: block b's run k1 in field f's part of `first`.
    const at = 2 * (f * m0 * n1 * half + m0 * n1 * b * CONVOLUTION_BLOCK + i0 * w);
    for (let k1 = 0; k1 < n1; k1++) {
      const x = 2 * k1 * w;
      const y = at + 2 * k1 * m0 * w;
      for (let e = 0; e < 2 * w; e++) scratch[x + e] = first[y + e];
    }
    const done = columnsAt(table, t, scratch, 0, work, w, -1);
    const out = 2 * (line * m1 * half + m1 * b * CONVOLUTION_BLOCK);
    const values = 2 * m1 * w;
    for (let e = 0; e < values; e++) second[out + e] = scratch[done + e];
  }
}

/** The signal's rows back along the last axis: gathered from their blocks, transformed back, their points written over the field. */
function signalRowsBack(g, table, tAt, second, signal, scratch, from, to) {
  const dims = g[GEOMETRY.dims] | 0;
  const m = g[GEOMETRY.m + dims - 1] | 0;
  const half = g[GEOMETRY.half] | 0;
  const blocks = g[GEOMETRY.blocks] | 0;
  // The rows of one block: a 2D field's m0, a 3D plane's m1.
  const rows = g[GEOMETRY.m + dims - 2] | 0;
  const t = tAt + (g[GEOMETRY.lastTable] | 0);
  const rowAt = 2 * half;
  for (let item = from; item < to; item++) {
    const plane = Math.floor(item / rows);
    const i = item - plane * rows;
    const base = 2 * plane * rows * half;
    for (let b = 0; b < blocks; b++) {
      const w = blockWidth(half, b);
      const y = base + 2 * (rows * b * CONVOLUTION_BLOCK + i * w);
      const x = 2 * b * CONVOLUTION_BLOCK;
      for (let e = 0; e < 2 * w; e++) scratch[x + e] = second[y + e];
    }
    realFftInverse(table, t, scratch, 0, scratch, rowAt);
    const out = item * m;
    for (let j = 0; j < m; j++) signal[out + j] = scratch[j];
  }
}
