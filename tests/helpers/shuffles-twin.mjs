/**
 * @fileoverview The JavaScript twin of the shuffle kernel
 * (`scripts/wasm-numerics/shuffles.c`): the same export, the same arguments
 * (a pointer is a byte offset into the arena's buffer) and the same bytes
 * written.
 *
 * It is the oracle the binary is compared with, bit for bit, by
 * `tests/numerics-programs.test.mjs`; it is never a run-time path. Its
 * arithmetic is the app's own JavaScript of the same generator
 * (`numerics/numpy-random.js`), which `tests/numerics-numpy-random.test.mjs`
 * holds to numpy.
 *
 * @module tests/helpers/shuffles-twin
 */

import { GENERATOR_WORDS, WORDS, drawShuffle } from '../../assets/js/numerics/numpy-random.js';

/**
 * The kernel over an arena's buffer.
 *
 * @param {ArrayBuffer|SharedArrayBuffer} buffer
 * @returns {{shuffle_pass: Function}} The exports of `shuffles.c`
 */
export function shufflesTwin(buffer) {
  const u32 = new Uint32Array(buffer, 0, buffer.byteLength >>> 2);
  const words = new Int32Array(WORDS);
  return {
    shuffle_pass(n, s, starts) {
      const from = (starts >>> 2) + s * GENERATOR_WORDS;
      u32.copyWithin(from + GENERATOR_WORDS, from, from + GENERATOR_WORDS);
      drawShuffle(u32, from + GENERATOR_WORDS, n, null, words);
    },
  };
}
