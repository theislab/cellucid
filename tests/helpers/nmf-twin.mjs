/**
 * @fileoverview The JavaScript twin of the factorization kernels
 * (`scripts/wasm-numerics/nmf.c`): the same exports, the same arguments (a
 * pointer is a byte offset into the arena's buffer) and the same bytes
 * written.
 *
 * It is the oracle the binary is compared with, bit for bit, by
 * `tests/numerics-programs.test.mjs` and `tests/numerics-nmf.test.mjs`; it is
 * never a run-time path. It is written to be read beside the C, function for
 * function: a lane is a loop over the four fits, and every operation of a
 * lane is rounded to float32 (`Math.fround`) as the vector's is.
 *
 * @module tests/helpers/nmf-twin
 */

/** Fits side by side, one a lane of a vector. */
const LANES = 4;

/** Rows whose products are summed before they join the sum of the rows before them. */
const PAIR_ROWS = 256;

const { fround } = Math;

/** The larger of a number and 0, as `f32x4.pmax(0, x)` answers it: 0 where `x` is not larger (−0 and NaN among them). */
const atLeastZero = x => (0 < x ? x : 0);

/**
 * The kernels over an arena's buffer.
 *
 * @param {ArrayBuffer|SharedArrayBuffer} buffer
 * @returns {Record<string, Function>} The exports of `nmf.c`
 */
export function nmfTwin(buffer) {
  const f32 = new Float32Array(buffer, 0, buffer.byteLength >>> 2);
  const i32 = new Int32Array(buffer, 0, buffer.byteLength >>> 2);
  const f64 = new Float64Array(buffer, 0, buffer.byteLength >>> 3);

  /** The C's `sweep_row`: `a`, `B`, `inv` and `m` as their first element's index into `f32`; the slope left is added to `f64` from `slope`. */
  function sweepRow(k, a, B, inv, m, slope) {
    const K = k * LANES;
    const left = [0, 0, 0, 0];
    for (let c = 0; c < k; c++) {
      for (let l = 0; l < LANES; l++) {
        let s = 0;
        for (let t = l; t < K; t += LANES) s = fround(s + fround(f32[m + t] * f32[B + c * K + t]));
        const at = c * LANES + l;
        const rise = fround(f32[a + at] - s);
        left[l] = fround(left[l] + Math.abs(f32[m + at] === 0 ? atLeastZero(rise) : rise));
        f32[m + at] = atLeastZero(fround(f32[m + at] + fround(rise * f32[inv + at])));
      }
    }
    for (let l = 0; l < LANES; l++) f64[slope + l] += left[l];
  }

  function addPairs(K, m, pairs) {
    for (let c = 0; c < K; c += LANES) {
      const q = pairs + (c / LANES) * K;
      for (let t = c; t < K; t++) f32[q + t] = fround(f32[q + t] + fround(f32[m + c + (t % LANES)] * f32[m + t]));
    }
  }

  function nmf_cells(cells, genes, k, start, gene, value, H, B, inv, W, segment, most, row, Z, z, a, slope) {
    const K = k * LANES;
    const usages = (W >>> 2) + segment * most * LANES + row * K;
    const sums = (Z >>> 2) + z;
    const pairs = sums + genes * K;
    const products = a >>> 2;
    for (let i = 0; i < cells; i++) {
      const from = i32[(start >>> 2) + i];
      const to = i32[(start >>> 2) + i + 1];
      if (from === to) continue;
      for (let t = 0; t < K; t++) {
        let s = 0;
        for (let e = from; e < to; e++) s = fround(s + fround(f32[(value >>> 2) + e] * f32[(H >>> 2) + i32[(gene >>> 2) + e] * K + t]));
        f32[products + t] = s;
      }
      const w = usages + i * K;
      sweepRow(k, products, B >>> 2, inv >>> 2, w, slope >>> 3);
      for (let e = from; e < to; e++) {
        const at = sums + i32[(gene >>> 2) + e] * K;
        const x = f32[(value >>> 2) + e];
        for (let t = 0; t < K; t++) f32[at + t] = fround(f32[at + t] + fround(x * f32[w + t]));
      }
      addPairs(K, w, pairs);
    }
  }

  function nmf_genes(from, to, k, Z, B, inv, H, a, explained, slope) {
    const K = k * LANES;
    const products = a >>> 2;
    for (let j = from; j < to; j++) {
      const h = (H >>> 2) + j * K;
      for (let t = 0; t < K; t++) f32[products + t] = f64[(Z >>> 3) + j * K + t];
      sweepRow(k, products, B >>> 2, inv >>> 2, h, slope >>> 3);
      for (let l = 0; l < LANES; l++) {
        let off = 0;
        for (let c = 0; c < k; c++) {
          let s = 0;
          for (let t = l; t < K; t += LANES) s = fround(s + fround(f32[h + t] * f32[(B >>> 2) + c * K + t]));
          const own = f32[products + c * LANES + l];
          off = fround(off + fround(f32[h + c * LANES + l] * fround(own + fround(own - s))));
        }
        f64[(explained >>> 3) + l] += off;
      }
    }
  }

  function closePairs(k, sum, inv) {
    for (let c = 0; c < k; c++) {
      for (let l = 0; l < LANES; l++) {
        const own = f32[sum + (c * k + c) * LANES + l];
        f32[inv + c * LANES + l] = own > 0 ? fround(1 / own) : 0;
        for (let d = 0; d < c; d++) f32[sum + (c * k + d) * LANES + l] = f32[sum + (d * k + c) * LANES + l];
      }
    }
  }

  function nmf_pairs(rows, k, M, part, B, inv) {
    const K = k * LANES;
    const size = k * K;
    const sum = B >>> 2;
    const some = part >>> 2;
    f32.fill(0, sum, sum + size);
    for (let from = 0; from < rows; from += PAIR_ROWS) {
      f32.fill(0, some, some + size);
      for (let i = from; i < Math.min(rows, from + PAIR_ROWS); i++) addPairs(K, (M >>> 2) + i * K, some);
      for (let t = 0; t < size; t++) f32[sum + t] = fround(f32[sum + t] + f32[some + t]);
    }
    closePairs(k, sum, inv >>> 2);
  }

  function nmf_pairs_of(k, sum, at, B, inv) {
    for (let t = 0; t < k * k * LANES; t++) f32[(B >>> 2) + t] = f64[(sum >>> 3) + at + t];
    closePairs(k, B >>> 2, inv >>> 2);
  }

  function nmf_add(n, part, at, sum, to) {
    for (let t = 0; t < n; t++) f64[(sum >>> 3) + to + t] += f32[(part >>> 2) + at + t];
  }

  return { nmf_cells, nmf_genes, nmf_pairs, nmf_pairs_of, nmf_add };
}
