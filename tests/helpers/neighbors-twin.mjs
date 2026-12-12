/**
 * @fileoverview The JavaScript twin of the neighbour kernels (`scripts/wasm-numerics/neighbors.c`):
 * the same exports, the same arguments (a pointer is a byte offset into the
 * arena's buffer, 0 for none) and the same bytes written.
 *
 * It is the oracle the binary is compared with, bit for bit, by
 * `tests/numerics-programs.test.mjs` (as part of the module's twin,
 * `numerics-twin.mjs`); it is never a run-time path. It is
 * written to be read beside the C, function for function: float32
 * arithmetic is `Math.fround` after every operation (exact, because a
 * float64 holds the sum, the difference and the product of two float32
 * numbers closely enough that rounding twice equals rounding once), and a
 * squared distance is summed in the kernels' lane order.
 *
 * @module tests/helpers/neighbors-twin
 */

import { below, draw } from '../../assets/js/numerics/rng.js';

const { fround } = Math;

/** The sign bit of a tree's entry: the entry is the first of its leaf. */
const LEAF_START = -0x80000000;
const CELL = 0x7fffffff;
const EXACT_BLOCK = 256;
const HEAD = 8;

/**
 * The kernels over an arena's buffer.
 *
 * @param {ArrayBuffer|SharedArrayBuffer} buffer
 * @returns {Record<string, Function>} The exports of `neighbors.c`
 */
export function neighborsTwin(buffer) {
  const f32 = new Float32Array(buffer, 0, buffer.byteLength >>> 2);
  const i32 = new Int32Array(buffer, 0, buffer.byteLength >>> 2);
  const f64 = new Float64Array(buffer, 0, buffer.byteLength >>> 3);
  const u8 = new Uint8Array(buffer);

  /** The squared distance of the rows that start at elements `a` and `b` of `f32`. */
  function squaredDistance(a, b, d) {
    let l0 = 0;
    let l1 = 0;
    let l2 = 0;
    let l3 = 0;
    let t = 0;
    for (; t + 4 <= d; t += 4) {
      const u0 = fround(f32[a + t] - f32[b + t]);
      const u1 = fround(f32[a + t + 1] - f32[b + t + 1]);
      const u2 = fround(f32[a + t + 2] - f32[b + t + 2]);
      const u3 = fround(f32[a + t + 3] - f32[b + t + 3]);
      l0 = fround(l0 + fround(u0 * u0));
      l1 = fround(l1 + fround(u1 * u1));
      l2 = fround(l2 + fround(u2 * u2));
      l3 = fround(l3 + fround(u3 * u3));
    }
    let sum = fround(fround(fround(l0 + l1) + l2) + l3);
    for (; t < d; t++) {
      const u = fround(f32[a + t] - f32[b + t]);
      sum = fround(sum + fround(u * u));
    }
    return sum;
  }

  /** The squared distance over the first `HEAD` dimensions. */
  function headDistance(a, b) {
    return squaredDistance(a, b, HEAD);
  }

  /** Whether (da, a) comes before (db, b): the nearer, then the smaller original position. */
  function before(da, a, db, b, pi) {
    if (da !== db) return da < db;
    return pi !== 0 ? i32[(pi >> 2) + a] < i32[(pi >> 2) + b] : a < b;
  }

  function finite_rows(x, d, a, b, finite) {
    let count = 0;
    for (let i = a; i < b; i++) {
      const row = (x >> 2) + i * d;
      let ok = 1;
      for (let t = 0; t < d; t++) {
        if (!Number.isFinite(f32[row + t])) ok = 0;
      }
      u8[finite + i] = ok;
      count += ok;
    }
    return count;
  }

  function tree_child_key(key, side) {
    return draw(key, 2 + side);
  }

  /** `xa`, `xb`: elements of `f32` where the two rows start; `normal`: a byte offset. */
  function planeOf(xa, xb, d, normal) {
    const nq = normal >> 2;
    let offset = 0;
    for (let t = 0; t < d; t++) {
      const nt = fround(f32[xa + t] - f32[xb + t]);
      f32[nq + t] = nt;
      offset = fround(offset + fround(nt * fround(fround(f32[xa + t] + f32[xb + t]) * 0.5)));
    }
    return offset;
  }

  /** `xp`: the element of `f32` where the row starts; `normal`: a byte offset. */
  function marginOf(xp, d, normal, offset) {
    const nq = normal >> 2;
    let l0 = 0;
    let l1 = 0;
    let l2 = 0;
    let l3 = 0;
    let t = 0;
    for (; t + 4 <= d; t += 4) {
      l0 = fround(l0 + fround(f32[nq + t] * f32[xp + t]));
      l1 = fround(l1 + fround(f32[nq + t + 1] * f32[xp + t + 1]));
      l2 = fround(l2 + fround(f32[nq + t + 2] * f32[xp + t + 2]));
      l3 = fround(l3 + fround(f32[nq + t + 3] * f32[xp + t + 3]));
    }
    let margin = fround(fround(fround(l0 + l1) + l2) + l3);
    for (; t < d; t++) margin = fround(margin + fround(f32[nq + t] * f32[xp + t]));
    return fround(margin - offset);
  }

  function sideOf(x, d, normal, offset, tieKey, cell) {
    const margin = marginOf((x >> 2) + cell * d, d, normal, offset);
    return margin > 0 ? 1 : margin < 0 ? 0 : draw(tieKey, cell) & 1;
  }

  /** `splits`: a byte offset, 0 for none. */
  function recordSplit(splits, lo, hi, side, mid, cellA, cellB) {
    const sq = splits >> 2;
    i32[sq + 4 * mid] = cellA;
    i32[sq + 4 * mid + 1] = cellB;
    i32[sq + 4 * (side ? lo : hi) + 2 + side] = mid;
  }

  /** `perm`: the element of `i32` where the tree's entries start. */
  function splitNode(x, d, perm, lo, hi, key, normal, splits, side) {
    const size = hi - lo;
    const pa = lo + below(draw(key, 0), size);
    let pb = lo + below(draw(key, 1), size - 1);
    if (pb >= pa) pb++;
    const cellA = i32[perm + pa];
    const cellB = i32[perm + pb];
    const offset = planeOf((x >> 2) + cellA * d, (x >> 2) + cellB * d, d, normal);
    const tieKey = draw(key, 4);
    let i = lo;
    let j = hi - 1;
    for (;;) {
      while (i <= j && !sideOf(x, d, normal, offset, tieKey, i32[perm + i])) i++;
      while (i <= j && sideOf(x, d, normal, offset, tieKey, i32[perm + j])) j--;
      if (i >= j) break;
      const swap = i32[perm + i];
      i32[perm + i] = i32[perm + j];
      i32[perm + j] = swap;
      i++;
      j--;
    }
    let under = i - lo;
    if (under === 0 || under === size) under = size >> 1;
    if (splits !== 0) recordSplit(splits, lo, hi, side, lo + under, cellA, cellB);
    return under;
  }

  function tree_split(x, d, perm, tree, n, lo, hi, key, normal, splits, side) {
    return splitNode(x, d, (perm >> 2) + tree * n, lo, hi, key, normal, splits, side);
  }

  function tree_identity(perm, tree, n, m) {
    const p = (perm >> 2) + tree * n;
    for (let i = 0; i < m; i++) i32[p + i] = i;
  }

  function tree_build(x, d, perm, leafOf, tree, n, lo, hi, key, leafSize, normal, stack, splits, side) {
    const p = (perm >> 2) + tree * n;
    const leaf = leafOf !== 0 ? (leafOf >> 2) + tree * n : -1;
    const waitingAt = stack >> 2;
    let waiting = 0;
    for (;;) {
      while (hi - lo > leafSize) {
        const mid = lo + splitNode(x, d, p, lo, hi, key, normal, splits, side);
        const keyUnder = draw(key, 2);
        const keyOver = draw(key, 3);
        if (mid - lo <= hi - mid) {
          i32[waitingAt + waiting++] = mid;
          i32[waitingAt + waiting++] = hi;
          i32[waitingAt + waiting++] = keyOver;
          i32[waitingAt + waiting++] = 1;
          hi = mid;
          key = keyUnder;
          side = 0;
        } else {
          i32[waitingAt + waiting++] = lo;
          i32[waitingAt + waiting++] = mid;
          i32[waitingAt + waiting++] = keyUnder;
          i32[waitingAt + waiting++] = 0;
          lo = mid;
          key = keyOver;
          side = 1;
        }
      }
      if (leaf >= 0 && hi > lo) {
        for (let q = lo; q < hi; q++) i32[leaf + i32[p + q]] = lo;
        i32[p + lo] |= LEAF_START;
      }
      if (waiting === 0) break;
      side = i32[waitingAt + --waiting];
      key = i32[waitingAt + --waiting];
      hi = i32[waitingAt + --waiting];
      lo = i32[waitingAt + --waiting];
    }
  }

  function permute_rows(x, n, d, pi, row) {
    // Rows move as their bits: a float32 read of a NaN need not give its bits back.
    const xq = x >> 2;
    const pq = pi >> 2;
    const rq = row >> 2;
    for (let start = 0; start < n; start++) {
      if (i32[pq + start] < 0) continue;
      i32.copyWithin(rq, xq + start * d, xq + (start + 1) * d);
      let p = start;
      for (;;) {
        const q = i32[pq + p];
        i32[pq + p] = q | LEAF_START;
        if (q === start) {
          i32.copyWithin(xq + p * d, rq, rq + d);
          break;
        }
        i32.copyWithin(xq + p * d, xq + q * d, xq + (q + 1) * d);
        p = q;
      }
    }
    for (let i = 0; i < n; i++) i32[pq + i] &= CELL;
  }

  /** `rowD`, `rowI`: elements of `f32`, `i32`; `rowF`: a byte offset, 0 for none. */
  function insert(rowD, rowI, rowF, count, cap, dd, j, flag, pi) {
    let p;
    if (count === cap) {
      if (!before(dd, j, f32[rowD + cap - 1], i32[rowI + cap - 1], pi)) return count;
      p = cap - 1;
    } else {
      p = count++;
    }
    while (p > 0 && before(dd, j, f32[rowD + p - 1], i32[rowI + p - 1], pi)) {
      f32[rowD + p] = f32[rowD + p - 1];
      i32[rowI + p] = i32[rowI + p - 1];
      if (rowF !== 0) u8[rowF + p] = u8[rowF + p - 1];
      p--;
    }
    f32[rowD + p] = dd;
    i32[rowI + p] = j;
    if (rowF !== 0) u8[rowF + p] = flag;
    return count;
  }

  function writeRow(i, cap, count, rowD, rowI, rowF, sI, sD, sF) {
    const o = i * cap;
    let fresh = 0;
    for (let c = 0; c < cap; c++) {
      if (c < count) {
        i32[sI + o + c] = i32[rowI + c];
        f32[sD + o + c] = f32[rowD + c];
        u8[sF + o + c] = u8[rowF + c];
        fresh += u8[rowF + c];
      } else {
        i32[sI + o + c] = -1;
        f32[sD + o + c] = Infinity;
        u8[sF + o + c] = 0;
      }
    }
    return fresh;
  }

  /** `set`: the element of `i32` where the set's entries start: a cell, then the mark of the row that met it. */
  function met(set, slots, mark, j) {
    let s = (j ^ (j >>> 12)) & (slots - 1);
    for (;;) {
      const entry = set + 2 * s;
      if (i32[entry + 1] !== mark) {
        i32[entry] = j;
        i32[entry + 1] = mark;
        return 0;
      }
      if (i32[entry] === j) return 1;
      s = (s + 1) & (slots - 1);
    }
  }

  function init_range(x, d, cap, pi, perm, leafOf, n, m, trees, later, a, b, sI, sD, sF, set, slots, rowD, rowI, rowF) {
    const xq = x >> 2;
    const setAt = set >> 2;
    const dq = rowD >> 2;
    const iq = rowI >> 2;
    const sIq = sI >> 2;
    const sDq = sD >> 2;
    let evaluations = 0;
    i32.fill(0, setAt, setAt + 2 * slots);
    for (let i = a; i < b; i++) {
      const mark = i - a + 1;
      let count = 0;
      met(setAt, slots, mark, i);
      if (later) {
        const o = i * cap;
        for (let c = 0; c < cap; c++) {
          const j = i32[sIq + o + c];
          if (j < 0) break;
          f32[dq + count] = f32[sDq + o + c];
          i32[iq + count] = j;
          u8[rowF + count] = 1;
          count++;
          met(setAt, slots, mark, j);
        }
      }
      for (let t = 0; t < trees; t++) {
        const tree = (perm >> 2) + t * n;
        const start = i32[(leafOf >> 2) + t * n + i];
        for (let p = start; p < m; p++) {
          const entry = i32[tree + p];
          if (entry < 0 && p > start) break;
          const j = entry & CELL;
          if (met(setAt, slots, mark, j)) continue;
          evaluations++;
          count = insert(dq, iq, rowF, count, cap, squaredDistance(xq + i * d, xq + j * d, d), j, 1, pi);
        }
      }
      writeRow(i, cap, count, dq, iq, rowF, sIq, sDq, sF);
    }
    return evaluations;
  }

  function reverse_scan(cap, reverse, pi, sI, sD, sF, s0, s1, a, b, rI, rF, count, rD) {
    const rows = b - a;
    const sIq = sI >> 2;
    const sDq = sD >> 2;
    const rIq = rI >> 2;
    const rDq = rD >> 2;
    const cq = count >> 2;
    for (let s = s0; s < s1; s++) {
      const o = s * cap;
      for (let c = 0; c < cap; c++) {
        const j = i32[sIq + o + c];
        if (((j - a) >>> 0) >= rows) continue;
        const dd = f32[sDq + o + c];
        const q = j - a;
        const scratch = rDq + q * reverse;
        const row = j * reverse;
        const held = i32[cq + q];
        let p;
        if (held === reverse) {
          if (!before(dd, s, f32[scratch + reverse - 1], i32[rIq + row + reverse - 1], pi)) continue;
          p = reverse - 1;
        } else {
          p = held;
          i32[cq + q] = held + 1;
        }
        while (p > 0 && before(dd, s, f32[scratch + p - 1], i32[rIq + row + p - 1], pi)) {
          f32[scratch + p] = f32[scratch + p - 1];
          i32[rIq + row + p] = i32[rIq + row + p - 1];
          u8[rF + row + p] = u8[rF + row + p - 1];
          p--;
        }
        f32[scratch + p] = dd;
        i32[rIq + row + p] = s;
        u8[rF + row + p] = u8[sF + o + c];
      }
    }
  }

  function reverse_end(reverse, a, b, rI, rF, count) {
    const rIq = rI >> 2;
    const cq = count >> 2;
    for (let q = 0; q < b - a; q++) {
      const row = (a + q) * reverse;
      for (let c = i32[cq + q]; c < reverse; c++) {
        i32[rIq + row + c] = -1;
        u8[rF + row + c] = 0;
      }
    }
  }

  function join_range(x, d, cap, join, pi, sI, sD, sF, rI, rF, a, b, tI, tD, tF, set, slots, rowD, rowI, rowF, general, generalF, result) {
    const xq = x >> 2;
    const setAt = set >> 2;
    const dq = rowD >> 2;
    const iq = rowI >> 2;
    const sIq = sI >> 2;
    const sDq = sD >> 2;
    const rIq = rI >> 2;
    const gq = general >> 2;
    let updates = 0;
    let evaluations = 0;
    i32.fill(0, setAt, setAt + 2 * slots);
    for (let i = a; i < b; i++) {
      const mark = i - a + 1;
      const o = i * cap;
      const ro = i * join;
      let count = 0;
      let generals = 0;
      met(setAt, slots, mark, i);
      for (let c = 0; c < cap; c++) {
        const u = i32[sIq + o + c];
        if (u < 0) break;
        f32[dq + count] = f32[sDq + o + c];
        i32[iq + count] = u;
        u8[rowF + count] = 0;
        count++;
        met(setAt, slots, mark, u);
        if (c >= join) continue;
        i32[gq + generals] = u;
        u8[generalF + generals] = u8[sF + o + c];
        generals++;
      }
      for (let c = 0; c < join; c++) {
        const u = i32[rIq + ro + c];
        if (u < 0) break;
        i32[gq + generals] = u;
        u8[generalF + generals] = u8[rF + ro + c];
        generals++;
      }
      for (let g = 0; g < generals; g++) {
        const u = i32[gq + g];
        const all = u8[generalF + g];
        const uo = u * cap;
        const ur = u * join;
        for (let c = 0; c < join; c++) {
          const v = i32[sIq + uo + c];
          if (v < 0) break;
          if (!all && !u8[sF + uo + c]) continue;
          if (met(setAt, slots, mark, v)) continue;
          evaluations++;
          count = insert(dq, iq, rowF, count, cap, squaredDistance(xq + i * d, xq + v * d, d), v, 1, pi);
        }
        for (let c = 0; c < join; c++) {
          const v = i32[rIq + ur + c];
          if (v < 0) break;
          if (!all && !u8[rF + ur + c]) continue;
          if (met(setAt, slots, mark, v)) continue;
          evaluations++;
          count = insert(dq, iq, rowF, count, cap, squaredDistance(xq + i * d, xq + v * d, d), v, 1, pi);
        }
      }
      updates += writeRow(i, cap, count, dq, iq, rowF, tI >> 2, tD >> 2, tF);
    }
    f64[result >> 3] = updates;
    f64[(result >> 3) + 1] = evaluations;
  }

  function exact_rows(x, d, k, pi, finite, queryList, q0, queries, j0, j1, limit, oI, oD, o0, count, head) {
    const xq = x >> 2;
    const hq = head >> 2;
    const cq = count >> 2;
    for (let b0 = j0; b0 < j1; b0 += EXACT_BLOCK) {
      const rows = Math.min(j1 - b0, EXACT_BLOCK);
      const block = xq + b0 * d;
      for (let t = 0; t < queries; t++) {
        const i = queryList !== 0 ? i32[(queryList >> 2) + t] : q0 + t;
        if (finite !== 0 && !u8[finite + i]) continue;
        const xi = xq + i * d;
        const rowI = (oI >> 2) + (o0 + t) * k;
        const rowD = (oD >> 2) + (o0 + t) * k;
        let held = i32[cq + t];
        let bound = limit !== 0 ? f32[(limit >> 2) + t] : Infinity;
        if (held === k && f32[rowD + k - 1] < bound) bound = f32[rowD + k - 1];
        for (let r = 0; r < rows; r++) f32[hq + r] = d >= HEAD ? headDistance(xi, block + r * d) : 0;
        for (let r = 0; r < rows; r++) {
          if (!(f32[hq + r] <= bound)) continue;
          const j = b0 + r;
          if (j === i || (finite !== 0 && !u8[finite + j])) continue;
          const dd = squaredDistance(xi, block + r * d, d);
          if (!(dd <= bound)) continue;
          held = insert(rowD, rowI, 0, held, k, dd, j, 0, pi);
          if (held === k && f32[rowD + k - 1] < bound) bound = f32[rowD + k - 1];
        }
        i32[cq + t] = held;
      }
    }
  }

  /** The walk's frontier (`heap_push`): `hD`, `hI` elements of `f32`, `i32`. */
  function heapPush(hD, hI, size, dd, p, pi) {
    let at = size;
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (!before(dd, p, f32[hD + up], i32[hI + up], pi)) break;
      f32[hD + at] = f32[hD + up];
      i32[hI + at] = i32[hI + up];
      at = up;
    }
    f32[hD + at] = dd;
    i32[hI + at] = p;
  }

  function heapPop(hD, hI, size, pi) {
    const last = size - 1;
    const dd = f32[hD + last];
    const p = i32[hI + last];
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= last) break;
      if (child + 1 < last && before(f32[hD + child + 1], i32[hI + child + 1], f32[hD + child], i32[hI + child], pi)) child++;
      if (!before(f32[hD + child], i32[hI + child], dd, p, pi)) break;
      f32[hD + at] = f32[hD + child];
      i32[hI + at] = i32[hI + child];
      at = child;
    }
    if (last > 0) {
      f32[hD + at] = dd;
      i32[hI + at] = p;
    }
  }

  function query_leaves(x, d, m, leafSize, inverse, splits, a, b, q0, leaves, normal) {
    const xq = x >> 2;
    const sq = splits >> 2;
    const vq = inverse >> 2;
    const out = leaves >> 2;
    let finite = 0;
    for (let i = a; i < b; i++) {
      const xi = xq + i * d;
      let ok = 1;
      for (let t = 0; t < d; t++) {
        if (!Number.isFinite(f32[xi + t])) ok = 0;
      }
      finite += ok;
      let lo = -1;
      let hi = -1;
      if (ok && m > 0) {
        let mid = i32[sq + 3];
        lo = 0;
        hi = m;
        while (hi - lo > leafSize) {
          const record = sq + 4 * mid;
          const offset = planeOf(xq + i32[vq + i32[record]] * d, xq + i32[vq + i32[record + 1]] * d, d, normal);
          if (marginOf(xi, d, normal, offset) > 0) {
            lo = mid;
            mid = i32[record + 3];
          } else {
            hi = mid;
            mid = i32[record + 2];
          }
        }
      }
      i32[out + 2 * (i - q0)] = lo;
      i32[out + 2 * (i - q0) + 1] = hi;
    }
    return finite;
  }

  function query_walk(x, d, pi, order, leaves, lists, cap, kg, k, kappa, scale, a, b, q0, oI, oD, stamp, heapD, heapI, rowD, rowI) {
    const xq = x >> 2;
    const lq = lists >> 2;
    const tq = stamp >> 2;
    const hD = heapD >> 2;
    const hI = heapI >> 2;
    const dq = rowD >> 2;
    const iq = rowI >> 2;
    const limitScale = fround(scale);
    let evaluations = 0;
    for (let p = a; p < b; p++) {
      const query = i32[(order >> 2) + p];
      const xi = xq + (q0 + query) * d;
      const lo = i32[(leaves >> 2) + 2 * query];
      const hi = i32[(leaves >> 2) + 2 * query + 1];
      let count = 0;
      if (lo >= 0) {
        const mark = p + 1;
        let size = 0;
        for (let c = lo; c < hi; c++) {
          i32[tq + c] = mark;
          const dd = squaredDistance(xi, xq + c * d, d);
          evaluations++;
          count = insert(dq, iq, 0, count, kappa, dd, c, 0, pi);
          heapPush(hD, hI, size++, dd, c, pi);
        }
        while (size > 0) {
          const dc = f32[hD];
          const c = i32[hI];
          heapPop(hD, hI, size--, pi);
          if (count === kappa && dc > fround(f32[dq + kappa - 1] * limitScale)) break;
          const list = lq + c * cap;
          for (let e = 0; e < kg; e++) {
            const j = i32[list + e];
            if (j < 0) break;
            if (i32[tq + j] === mark) continue;
            i32[tq + j] = mark;
            const dd = squaredDistance(xi, xq + j * d, d);
            evaluations++;
            if (count === kappa && !(dd < fround(f32[dq + kappa - 1] * limitScale))) continue;
            heapPush(hD, hI, size++, dd, j, pi);
            count = insert(dq, iq, 0, count, kappa, dd, j, 0, pi);
          }
        }
      }
      const outI = (oI >> 2) + p * k;
      const outD = (oD >> 2) + p * k;
      for (let e = 0; e < k; e++) {
        i32[outI + e] = e < count ? i32[(pi >> 2) + i32[iq + e]] : -1;
        f32[outD + e] = e < count ? f32[dq + e] : Infinity;
      }
    }
    return evaluations;
  }

  return { finite_rows, tree_child_key, tree_split, tree_identity, tree_build, permute_rows, init_range, reverse_scan, reverse_end, join_range, exact_rows, query_leaves, query_walk };
}
