/**
 * @fileoverview The JavaScript twin of the shortest-path kernels
 * (`scripts/wasm-numerics/shortest-paths.c`): the same exports, the same
 * arguments (a pointer is a byte offset into the arena's buffer) and the
 * same bytes written.
 *
 * It is the oracle the binary is compared with, bit for bit, by
 * `tests/numerics-programs.test.mjs` and `tests/numerics-trajectory.test.mjs`;
 * it is never a run-time path. It is written to be read beside the C,
 * function for function: a distance is a float64 sum of float32 lengths, as
 * in the C, and is written as float32 (`Math.fround`).
 *
 * @module tests/helpers/shortest-paths-twin
 */

/** A vertex's `prev` where it is in no bucket (else its bucket's previous vertex, −1 at its head). */
const QUEUED_NOT = -2;

/** Where a search keeps its place between its steps, in `cursor`. */
const STAGE = 0;
const BUCKET = 1;
const INDEX = 2;
const BATCH = 3;
const LIVE = 4;
const AT = 5;

/** A search's stages. */
const SEARCH = 0;
const WRITE = 1;

/**
 * The kernels over an arena's buffer.
 *
 * @param {ArrayBuffer|SharedArrayBuffer} buffer
 * @returns {{paths_start: Function, paths_step: Function}} The exports of `shortest-paths.c`
 */
export function shortestPathsTwin(buffer) {
  const f32 = new Float32Array(buffer, 0, buffer.byteLength >>> 2);
  const i32 = new Int32Array(buffer, 0, buffer.byteLength >>> 2);
  const f64 = new Float64Array(buffer, 0, buffer.byteLength >>> 3);

  /** The C's `place_of`. The list helpers below take each array as its first element's index into `i32`. */
  function placeOf(d, perWidth, circle, b, k) {
    const at = b + (Math.floor(d * perWidth) - k);
    return at < circle ? at : at - circle;
  }

  function linkVertex(v, b, next, prev, heads, filled) {
    const first = i32[heads + b];
    i32[next + v] = first;
    i32[prev + v] = -1;
    if (first >= 0) i32[prev + first] = v;
    else i32[filled + (b >>> 5)] |= 1 << (b & 31);
    i32[heads + b] = v;
  }

  function unlinkVertex(v, b, next, prev, heads, filled) {
    const before = i32[prev + v];
    const after = i32[next + v];
    if (before >= 0) i32[next + before] = after;
    else {
      i32[heads + b] = after;
      if (after < 0) i32[filled + (b >>> 5)] &= ~(1 << (b & 31));
    }
    if (after >= 0) i32[prev + after] = before;
  }

  function nextFilled(b, circle, filled) {
    let at = b + 1;
    if (at === circle) at = 0;
    let word = at >>> 5;
    let bits = i32[filled + word] & (-1 << (at & 31));
    while (bits === 0) {
      word++;
      if (word << 5 >= circle) word = 0;
      bits = i32[filled + word];
    }
    return (word << 5) + 31 - Math.clz32(bits & -bits);
  }

  function paths_start(n, start, circle, dist, next, prev, heads, filled, cursor) {
    const dq = dist >> 3;
    const nq = next >> 2;
    const pq = prev >> 2;
    const hq = heads >> 2;
    const fq = filled >> 2;
    const cq = cursor >> 3;
    for (let v = 0; v < n; v++) {
      f64[dq + v] = Infinity;
      i32[pq + v] = QUEUED_NOT;
    }
    for (let b = 0; b < circle; b++) i32[hq + b] = -1;
    for (let w = 0; w < (circle + 31) >> 5; w++) i32[fq + w] = 0;
    f64[dq + start] = 0;
    linkVertex(start, 0, nq, pq, hq, fq);
    f64[cq + STAGE] = SEARCH;
    f64[cq + BUCKET] = 0;
    f64[cq + INDEX] = 0;
    f64[cq + BATCH] = -1;
    f64[cq + LIVE] = 1;
    f64[cq + AT] = 0;
  }

  function paths_step(n, u, row, perWidth, circle, budget, rowStart, column, weight, inv, rows, stats, dist, next, prev, heads, filled, cursor) {
    const rq = rowStart >> 2;
    const cq = column >> 2;
    const wq = weight >> 2;
    const dq = dist >> 3;
    const nq = next >> 2;
    const pq = prev >> 2;
    const hq = heads >> 2;
    const fq = filled >> 2;
    const at0 = cursor >> 3;
    if (f64[at0 + STAGE] === SEARCH) {
      let b = f64[at0 + BUCKET] | 0;
      let k = f64[at0 + INDEX];
      let batch = f64[at0 + BATCH] | 0;
      let live = f64[at0 + LIVE] | 0;
      while (budget > 0) {
        if (batch < 0) {
          if (live === 0) break;
          if (i32[hq + b] < 0) {
            const from = b;
            b = nextFilled(b, circle, fq);
            const passed = b > from ? b - from : b + circle - from;
            k += passed;
            budget -= 1 + (passed >> 5);
          }
          batch = i32[hq + b];
          i32[hq + b] = -1;
          i32[fq + (b >>> 5)] &= ~(1 << (b & 31));
        }
        while (batch >= 0 && budget > 0) {
          const v = batch;
          batch = i32[nq + v];
          i32[pq + v] = QUEUED_NOT;
          live--;
          const d = f64[dq + v];
          const first = i32[rq + v];
          const end = i32[rq + v + 1];
          for (let p = first; p < end; p++) {
            const w = i32[cq + p];
            const reached = d + f32[wq + p];
            if (!(reached < f64[dq + w])) continue;
            const to = placeOf(reached, perWidth, circle, b, k);
            if (i32[pq + w] === QUEUED_NOT) {
              linkVertex(w, to, nq, pq, hq, fq);
              live++;
            } else {
              const from = placeOf(f64[dq + w], perWidth, circle, b, k);
              if (from !== to) {
                unlinkVertex(w, from, nq, pq, hq, fq);
                linkVertex(w, to, nq, pq, hq, fq);
              }
            }
            f64[dq + w] = reached;
          }
          budget -= end - first + 1;
        }
      }
      f64[at0 + BUCKET] = b;
      f64[at0 + INDEX] = k;
      f64[at0 + BATCH] = batch;
      f64[at0 + LIVE] = live;
      if (live > 0 || batch >= 0) return 0;
      f64[at0 + STAGE] = WRITE;
      f64[at0 + AT] = 0;
    }
    let at = f64[at0 + AT] | 0;
    const most = budget > 1 ? budget : 1;
    const end = n - at < most ? n : at + most;
    const out = (rows >> 2) + u * n;
    const own = (stats >> 3) + 3 * row;
    const iq = inv >> 2;
    let finite = f64[own];
    let sum = f64[own + 1];
    let squares = f64[own + 2];
    for (; at < end; at++) {
      const value = Math.fround(f64[dq + i32[iq + at]]);
      f32[out + at] = value;
      if (value !== Infinity) {
        finite += 1;
        sum += value;
        squares += value * value;
      }
    }
    f64[own] = finite;
    f64[own + 1] = sum;
    f64[own + 2] = squares;
    f64[at0 + AT] = at;
    return at === n ? 1 : 0;
  }

  // `shortest-paths.c` `warm_paths`: the twin has no code an engine optimises once it has run a while, so nothing to warm.
  function warm_paths() {
    return 1;
  }

  return { paths_start, paths_step, warm_paths };
}
