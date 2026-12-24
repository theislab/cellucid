/**
 * @fileoverview The JavaScript twin of RNA velocity's kernels
 * (`scripts/wasm-numerics/velocity.c`): the same exports, the same arguments
 * (a pointer is a byte offset into the arena's buffer), the same numbers
 * answered and the same bytes written.
 *
 * It is the oracle the binary is compared with, bit for bit, by
 * `tests/numerics-programs.test.mjs`; it is never a run-time path.
 *
 * @module tests/helpers/velocity-twin
 */

const { abs, fround, sqrt } = Math;

/** The eight lanes of a sum folded in lane order. */
const folded = lanes => {
  let sum = lanes[0];
  for (let lane = 1; lane < lanes.length; lane++) sum = fround(sum + lanes[lane]);
  return sum;
};

/**
 * The kernels over an arena's buffer.
 *
 * @param {ArrayBuffer|SharedArrayBuffer} buffer
 * @returns {{velocity_moments: Function, velocity_cosine: Function, velocity_dot: Function}} The exports of `velocity.c`
 */
export function velocityTwin(buffer) {
  const f32 = new Float32Array(buffer, 0, buffer.byteLength >>> 2);
  const i32 = new Int32Array(buffer, 0, buffer.byteLength >>> 2);
  const u16 = new Uint16Array(buffer, 0, buffer.byteLength >>> 1);
  const f64 = new Float64Array(buffer, 0, buffer.byteLength >>> 3);
  const sums = new Float32Array(8);
  const dots = new Float32Array(8);
  const squares = new Float32Array(8);
  return {
    velocity_moments(from, count, gene, wide, value, place, rowStart, column, cell, places, out) {
      const at = out >>> 2;
      f32.fill(0, at, at + places);
      const add = row => {
        const first = f64[(from >>> 3) + row];
        for (let e = first; e < first + i32[(count >>> 2) + row]; e++) f32[at + i32[(place >>> 2) + (wide ? i32[(gene >>> 2) + e] : u16[(gene >>> 1) + e])]] += f32[(value >>> 2) + e];
      };
      add(cell);
      const start = i32[(rowStart >>> 2) + cell];
      const end = i32[(rowStart >>> 2) + cell + 1];
      for (let e = start; e < end; e++) add(i32[(column >>> 2) + e]);
      for (let t = 0; t < places; t++) f32[at + t] /= end - start + 1;
    },
    velocity_cosine(y, x, v, m, root) {
      sums.fill(0);
      dots.fill(0);
      squares.fill(0);
      const whole = m - (m % 8);
      let sum = 0;
      let dot = 0;
      let square = 0;
      const fold = () => {
        sum = folded(sums);
        dot = folded(dots);
        square = folded(squares);
      };
      for (let t = 0; t < m; t++) {
        if (t === whole) fold();
        const d = fround(f32[(y >>> 2) + t] - f32[(x >>> 2) + t]);
        const size = root ? abs(d) : fround(d * d);
        const step = root ? (d < 0 ? -fround(sqrt(abs(d))) : fround(sqrt(d))) : d;
        const along = fround(step * f32[(v >>> 2) + t]);
        if (t < whole) {
          sums[t % 8] += step;
          dots[t % 8] += along;
          squares[t % 8] += size;
        } else {
          sum = fround(sum + step);
          dot = fround(dot + along);
          square = fround(square + size);
        }
      }
      if (whole === m) fold();
      const about = square - (sum * sum) / m;
      return about > 0 ? dot / sqrt(about) : 0;
    },
    velocity_dot(a, b, m) {
      dots.fill(0);
      const whole = m - (m % 8);
      for (let t = 0; t < whole; t++) dots[t % 8] += fround(f32[(a >>> 2) + t] * f32[(b >>> 2) + t]);
      let dot = folded(dots);
      for (let t = whole; t < m; t++) dot = fround(dot + fround(f32[(a >>> 2) + t] * f32[(b >>> 2) + t]));
      return dot;
    },
  };
}
