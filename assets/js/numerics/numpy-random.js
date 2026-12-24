/**
 * @fileoverview numpy's seeded permutation: what
 * `numpy.random.default_rng(seed).permutation(numpy.arange(n))` answers, and
 * the next ones the same generator gives, integer for integer. A test by
 * shuffled labels that a tool of Python seeds this way (LIANA's) is then the
 * same test here, not another draw of it.
 *
 * Three published algorithms, each as numpy runs it:
 *
 * - **The seed.** `SeedSequence` mixes the seed into a pool of four 32-bit
 *   words and draws the generator's state and increment from it (M. O'Neill,
 *   "Developing a seed_seq alternative", 2015, MIT; numpy's
 *   `bit_generator.pyx`, BSD-3). A seed here is one word: 0 to 2^32 − 1.
 * - **The generator.** PCG64 (XSL-RR 128/64: O'Neill, "PCG: A family of
 *   simple fast space-efficient statistically good algorithms for random
 *   number generation", 2014): a 128-bit state times a constant plus the
 *   increment, its two halves crossed and turned into 64 bits. numpy reads
 *   32 bits at a time, the low half first and the high half kept for the
 *   next read, whichever call makes it.
 * - **The shuffle.** Fisher and Yates' from the last place down: place `i`
 *   changes with a place of `[0, i]`, drawn as 32 bits under the smallest
 *   mask that holds `i`, again until it is no more than `i`.
 *
 * How many numbers a shuffle reads follows the numbers themselves, so where
 * the next one starts is known only once this one is passed over
 * (`programs/shuffle-starts.js`). From a noted start any thread draws the
 * shuffle alone (`drawShuffle`).
 *
 * The state is made of 16-bit pieces, each product of two of them a 32-bit
 * integer (`Math.imul`), and words are made a run at a time (`WORDS`), the
 * loop that makes them apart from the one that reads them.
 *
 * @module numerics/numpy-random
 */

import { ContractError } from '../utils/errors.js';

/**
 * The 32-bit words a generator's state is kept in: the 128-bit state and the
 * increment, four words each from the lowest, then 1 where half of the last
 * 64 bits is kept for the next read, and that half (0 where none is).
 */
export const GENERATOR_WORDS = 10;

/** Where the words after the state are: the increment, the flag, the half. */
const INCREMENT = 4;
const KEPT = 8;
const HALF = 9;

/** The words made at a time, and what a caller's scratch for them holds (`drawShuffle`). */
export const WORDS = 2048;

/** The generator's multiplier in 16-bit pieces, from the lowest. */
const M0 = 0xf645, M1 = 0x9fcc, M2 = 0xdf64, M3 = 0x4385, M4 = 0x5da4, M5 = 0x1fc6, M6 = 0xed05, M7 = 0x2360;

/**
 * The generator `numpy.random.default_rng(seed)` starts as.
 *
 * @param {number} seed - A whole number of 0 to 2^32 − 1
 * @param {Uint32Array} state - Written: `GENERATOR_WORDS` words from `at`
 * @param {number} [at]
 */
export function seedGenerator(seed, state, at = 0) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new ContractError('numpy-random-seed', `A seed is a whole number from 0 to 4294967295, not ${String(seed)}.`);
  }
  // SeedSequence: the seed's one word and three of zero hashed into the pool, each then mixed with every other.
  let hash = 0x43b0d7e5;
  const hashed = word => {
    word ^= hash;
    hash = Math.imul(hash, 0x931e8875);
    word = Math.imul(word, hash);
    return word ^ (word >>> 16);
  };
  const pool = [hashed(seed), hashed(0), hashed(0), hashed(0)];
  for (let from = 0; from < 4; from++) {
    for (let to = 0; to < 4; to++) {
      if (from === to) continue;
      const mixed = Math.imul(0xca01f9dd, pool[to]) - Math.imul(0x4973f715, hashed(pool[from]));
      pool[to] = mixed ^ (mixed >>> 16);
    }
  }
  // Its eight words: the initial state's two 64-bit numbers and the stream's, the high one first, each its low word first.
  hash = 0x8b51f9dd;
  const drawn = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 8; i++) {
    let word = pool[i % 4] ^ hash;
    hash = Math.imul(hash, 0x58f38ded);
    word = Math.imul(word, hash);
    drawn[i] = (word ^ (word >>> 16)) >>> 0;
  }
  const start = [drawn[2], drawn[3], drawn[0], drawn[1]];
  const stream = [drawn[6], drawn[7], drawn[4], drawn[5]];
  // PCG's own seeding: the increment is twice the stream plus one, and the state is stepped from 0 (which leaves the
  // increment), the start added, and stepped again.
  for (let w = 0; w < 4; w++) state[at + INCREMENT + w] = (stream[w] << 1) | (w === 0 ? 1 : stream[w - 1] >>> 31);
  let carry = 0;
  for (let w = 0; w < 4; w++) {
    const sum = state[at + INCREMENT + w] + start[w] + carry;
    state[at + w] = sum;
    carry = sum > 0xffffffff ? 1 : 0;
  }
  state[at + KEPT] = 0;
  state[at + HALF] = 0;
  step(state, at, 1, null);
}

/**
 * The generator at `state[at …]` moved on by `steps` steps, each step's two
 * words written to `words` (the low one first) unless it is null.
 *
 * @param {Uint32Array} state
 * @param {number} at
 * @param {number} steps
 * @param {Int32Array|null} words
 */
function step(state, at, steps, words) {
  let a0 = state[at] & 0xffff, a1 = state[at] >>> 16, a2 = state[at + 1] & 0xffff, a3 = state[at + 1] >>> 16;
  let a4 = state[at + 2] & 0xffff, a5 = state[at + 2] >>> 16, a6 = state[at + 3] & 0xffff, a7 = state[at + 3] >>> 16;
  const c0 = state[at + 4] & 0xffff, c1 = state[at + 4] >>> 16, c2 = state[at + 5] & 0xffff, c3 = state[at + 5] >>> 16;
  const c4 = state[at + 6] & 0xffff, c5 = state[at + 6] >>> 16, c6 = state[at + 7] & 0xffff, c7 = state[at + 7] >>> 16;
  for (let s = 0; s < steps; s++) {
    // state × multiplier + increment, piece by piece from the lowest: `low` adds a piece's products' low halves and what
    // the piece below carries, `high` their high halves, which the next piece takes. Eight of each stay under 2^20.
    let p = Math.imul(a0, M0);
    let low = c0 + (p & 0xffff);
    let high = p >>> 16;
    const r0 = low & 0xffff;
    p = Math.imul(a0, M1); low = c1 + high + (low >>> 16) + (p & 0xffff); high = p >>> 16;
    p = Math.imul(a1, M0); low += p & 0xffff; high += p >>> 16;
    const r1 = low & 0xffff;
    p = Math.imul(a0, M2); low = c2 + high + (low >>> 16) + (p & 0xffff); high = p >>> 16;
    p = Math.imul(a1, M1); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a2, M0); low += p & 0xffff; high += p >>> 16;
    const r2 = low & 0xffff;
    p = Math.imul(a0, M3); low = c3 + high + (low >>> 16) + (p & 0xffff); high = p >>> 16;
    p = Math.imul(a1, M2); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a2, M1); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a3, M0); low += p & 0xffff; high += p >>> 16;
    const r3 = low & 0xffff;
    p = Math.imul(a0, M4); low = c4 + high + (low >>> 16) + (p & 0xffff); high = p >>> 16;
    p = Math.imul(a1, M3); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a2, M2); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a3, M1); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a4, M0); low += p & 0xffff; high += p >>> 16;
    const r4 = low & 0xffff;
    p = Math.imul(a0, M5); low = c5 + high + (low >>> 16) + (p & 0xffff); high = p >>> 16;
    p = Math.imul(a1, M4); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a2, M3); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a3, M2); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a4, M1); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a5, M0); low += p & 0xffff; high += p >>> 16;
    const r5 = low & 0xffff;
    p = Math.imul(a0, M6); low = c6 + high + (low >>> 16) + (p & 0xffff); high = p >>> 16;
    p = Math.imul(a1, M5); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a2, M4); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a3, M3); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a4, M2); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a5, M1); low += p & 0xffff; high += p >>> 16;
    p = Math.imul(a6, M0); low += p & 0xffff; high += p >>> 16;
    const r6 = low & 0xffff;
    a7 = (c7 + high + (low >>> 16) + Math.imul(a0, M7) + Math.imul(a1, M6) + Math.imul(a2, M5) + Math.imul(a3, M4)
      + Math.imul(a4, M3) + Math.imul(a5, M2) + Math.imul(a6, M1) + Math.imul(a7, M0)) & 0xffff;
    a0 = r0; a1 = r1; a2 = r2; a3 = r3; a4 = r4; a5 = r5; a6 = r6;
    if (words === null) continue;
    // The state's halves crossed, turned right by its highest six bits: the sixth changes the two words' places.
    const x = (a0 ^ a4) | ((a1 ^ a5) << 16);
    const y = (a2 ^ a6) | ((a3 ^ a7) << 16);
    const changed = (x ^ y) & -(a7 >>> 15);
    const under = x ^ changed;
    const over = y ^ changed;
    const turn = (a7 >>> 10) & 31;
    words[2 * s] = (under >>> turn) | ((over << 1) << (31 - turn));
    words[2 * s + 1] = (over >>> turn) | ((under << 1) << (31 - turn));
  }
  state[at] = a0 | (a1 << 16);
  state[at + 1] = a2 | (a3 << 16);
  state[at + 2] = a4 | (a5 << 16);
  state[at + 3] = a6 | (a7 << 16);
}

/**
 * One shuffle of `n` places drawn by the generator at `state[at …]`, which
 * is left where the next one starts: `draws[i]`, for `i` from `n − 1` down
 * to 1, is the place that place `i` changes with; `draws[0]` is not
 * written. With `draws` null the shuffle is only passed over.
 *
 * @param {Uint32Array} state
 * @param {number} at
 * @param {number} n
 * @param {Int32Array|null} draws - `n` elements
 * @param {Int32Array} words - Scratch of `WORDS`
 */
export function drawShuffle(state, at, n, draws, words) {
  // The words in hand are `words[next … made)`, a run of steps from `s0 … s3`. A kept half is the second word of a step
  // already taken.
  let next = state[at + KEPT] === 1 ? 1 : 0;
  let made = 2 * next;
  let ran = false;
  words[1] = state[at + HALF];
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  let i = n - 1;
  while (i > 0) {
    // The places of one power of two share a mask.
    const mask = 0xffffffff >>> Math.clz32(i);
    const under = mask >>> 1;
    while (i > under) {
      if (next === made) {
        s0 = state[at];
        s1 = state[at + 1];
        s2 = state[at + 2];
        s3 = state[at + 3];
        // A step's two words draw one place at least on average, so no more steps than places are left.
        const steps = Math.min(WORDS / 2, i);
        step(state, at, steps, words);
        ran = true;
        made = 2 * steps;
        next = 0;
      }
      // Every word in hand, or as many as places are left under this mask. A place goes down where its word is taken.
      const end = Math.min(made, next + i - under);
      if (draws === null) {
        for (; next < end; next++) i -= (words[next] & mask) >>> 0 <= i ? 1 : 0;
      } else {
        for (; next < end; next++) {
          const place = (words[next] & mask) >>> 0;
          draws[i] = place;
          i -= place <= i ? 1 : 0;
        }
      }
    }
  }
  if (ran) {
    // The generator goes back to the run's start and takes the steps whose words were read, one of two or both.
    state[at] = s0;
    state[at + 1] = s1;
    state[at + 2] = s2;
    state[at + 3] = s3;
    step(state, at, (next + 1) >> 1, null);
  }
  const kept = next < made ? next & 1 : 0;
  state[at + KEPT] = kept;
  state[at + HALF] = kept === 1 ? words[next] : 0;
}

/**
 * Labels shuffled as numpy's permutation shuffles them: with
 * `p = permutation(arange(n))` made of the same draws, the label at place
 * `j` goes to place `p[j]` (`shuffled[p] = labels`, a tool's labels put on
 * the cells its shuffled rows came from). The permutation's changes of
 * places, taken from the first to the last instead of from the last to the
 * first, do this to the labels themselves, so no permutation is made.
 *
 * @param {Uint8Array|Int32Array} labels - Shuffled in place, `n` from `from`
 * @param {number} from
 * @param {number} n
 * @param {Int32Array} draws - `drawShuffle`'s
 */
export function shuffleLabels(labels, from, n, draws) {
  for (let i = 1; i < n; i++) {
    const other = from + draws[i];
    const label = labels[from + i];
    labels[from + i] = labels[other];
    labels[other] = label;
  }
}
