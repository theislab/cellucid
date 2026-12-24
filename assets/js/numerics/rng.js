/**
 * @fileoverview Random numbers a kernel may draw: integer mixing only, so
 * every engine gives the same bits, and no state shared between threads.
 *
 * - **Counter-based draws.** A kernel that runs its units on several threads
 *   draws by position: a key made of the seed and what the draw belongs to
 *   (`key3(seed, vertex, epoch)`), and a counter under it (`draw(key, i)`).
 *   The i-th draw of a vertex in an epoch is then the same number whichever
 *   thread makes it, in whatever order.
 * - **A sequential stream** (`makeStream(seed)`) for a kernel that runs on
 *   one thread and draws in the order of its own work.
 *
 * The mixer is the finalizer of MurmurHash3 (Austin Appleby, public domain):
 * a bijection of the 32-bit integers.
 *
 * @module numerics/rng
 */

const TWO_32 = 4294967296;

/**
 * MurmurHash3's 32-bit finalizer, a bijection on uint32 with full avalanche:
 * every draw and every subsampling rank.
 *
 * @param {number} h - Read as a 32-bit integer
 * @returns {number} An unsigned 32-bit integer
 */
export function fmix32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * The inverse of `fmix32`: a rank turned back into the value it hashes.
 *
 * @param {number} h - uint32
 * @returns {number} uint32
 */
export function unfmix32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x7ed1b41d);
  h ^= (h >>> 13) ^ (h >>> 26);
  h = Math.imul(h, 0xa5cb9243);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * The key of the draws that belong to `(seed, a, b)`: a seed and two
 * integers (a vertex and an epoch, a tree and a node).
 *
 * @param {number} seed
 * @param {number} a
 * @param {number} b
 * @returns {number} An unsigned 32-bit integer
 */
export function key3(seed, a, b) {
  return fmix32((fmix32((fmix32(seed ^ 0x9e3779b9) ^ a) + 0x7f4a7c15) ^ Math.imul(b, 0x165667b1) ^ 0x27d4eb2f));
}

/**
 * The `i`-th draw under `key` (`key3`).
 *
 * @param {number} key
 * @param {number} i - The counter: 0, 1, 2, …
 * @returns {number} An unsigned 32-bit integer
 */
export function draw(key, i) {
  return fmix32((key + Math.imul(i, 0x9e3779b9)) | 0);
}

/**
 * A draw as an integer of `[0, n)`: `floor(u32 · n / 2^32)`, for `n` up to
 * 2^31. Every draw below 2^32 gives an integer below `n`.
 *
 * @param {number} u32 - A draw (`draw`, `fmix32`)
 * @param {number} n
 * @returns {number}
 */
export function below(u32, n) {
  return Math.floor((u32 * n) / TWO_32);
}

/**
 * A draw as a number of `[0, 1)`: an exact multiple of 2^-32.
 *
 * @param {number} u32
 * @returns {number}
 */
export function unit(u32) {
  return u32 / TWO_32;
}

/**
 * A sequential stream for a kernel of one thread: each call advances it.
 *
 * @param {number} seed
 * @returns {{u32: () => number, below: (n: number) => number, unit: () => number}}
 */
export function makeStream(seed) {
  let state = fmix32(seed >>> 0) | 0;
  const next = () => {
    state = (state + 0x9e3779b9) | 0;
    return fmix32(state);
  };
  return {
    u32: next,
    below: n => below(next(), n),
    unit: () => unit(next()),
  };
}
