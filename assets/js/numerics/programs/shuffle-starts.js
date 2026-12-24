/**
 * @fileoverview Where each of many seeded shuffles starts: the state of
 * numpy's generator (`../numpy-random.js`) before the first permutation of
 * `n`, before the second, and so on.
 *
 * One generator gives every shuffle, and how many numbers a shuffle reads
 * follows the numbers, so the shuffles look like one long serial line. This
 * program walks that line once and notes the state at each start; the
 * program that needs the shuffles then draws each where it is wanted, on any
 * worker, from its own start (`label-shuffles.js`). It is one worker's work
 * by nature, a WebAssembly kernel (`scripts/wasm-numerics/shuffles.c`)
 * because the generator multiplies numbers of 128 bits.
 *
 * No input. Params: `n` (the places shuffled, 1 or more), `shuffles` (how
 * many, 1 or more), `seed` (0 to 2^32 − 1). Output: `starts` (u32,
 * `GENERATOR_WORDS` a shuffle). Each shuffle is a call, so a run stops
 * between two.
 *
 * @module numerics/programs/shuffle-starts
 */

import { ContractError } from '../../utils/errors.js';
import { GENERATOR_WORDS, seedGenerator } from '../numpy-random.js';
import { defineProgram } from '../program.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'shuffle-starts': ${words}`);
}

export const SHUFFLE_STARTS = defineProgram({
  id: 'shuffle-starts',
  wasm: true,

  shape(params) {
    const { n, shuffles, seed } = params;
    if (!Number.isSafeInteger(n) || n < 1 || n > 0x7fffffff) refuse('shuffle-starts-n', `n is how many places are shuffled, a whole number of 1 or more, not ${String(n)}.`);
    if (!Number.isSafeInteger(shuffles) || shuffles < 1) refuse('shuffle-starts-shuffles', `shuffles is a whole number of 1 or more, not ${String(shuffles)}.`);
    return { n, shuffles, seed };
  },

  buffers: S => ({
    states: { type: 'u32', length: S.shuffles * GENERATOR_WORDS, role: 'state' },
    starts: { type: 'u32', length: S.shuffles * GENERATOR_WORDS, role: 'output', over: 'states' },
  }),

  phases: {
    seed: {
      units: () => 1,
      scratch: [],
      sends: () => GENERATOR_WORDS * Uint32Array.BYTES_PER_ELEMENT,
      writes: (S, a, u, P, into) => into.write('states', 0, GENERATOR_WORDS),
      run(c) {
        seedGenerator(c.S.seed, c.v.states);
      },
    },
    // The start after shuffle a[0], from its own.
    pass: {
      units: () => 1,
      scratch: [],
      sends: () => GENERATOR_WORDS * Uint32Array.BYTES_PER_ELEMENT,
      writes: (S, a, u, P, into) => into.write('states', (a[0] + 1) * GENERATOR_WORDS, (a[0] + 2) * GENERATOR_WORDS),
      run(c, u, a) {
        c.x.shuffle_pass(c.S.n, a[0], c.at.states);
      },
    },
  },

  *plan(S) {
    yield ['seed'];
    for (let s = 0; s + 1 < S.shuffles; s++) yield ['pass', s];
    return { summary: { shuffles: S.shuffles } };
  },

  // A call's one unit reads what the last one wrote.
  workers: () => 1,
  work: S => [
    { phase: 'seed', count: 1, calls: 1 },
    { phase: 'pass', count: S.n * (S.shuffles - 1), calls: S.shuffles - 1 },
  ],
  rates: {
    shared: { seed: 2000, pass: 4 },
    handed: { seed: 2000, pass: 6.5 },
  },

  examples: [
    { name: 'forty shuffles of a few hundred cells', params: { n: 333, shuffles: 40, seed: 1337 }, inputs: () => ({}) },
    { name: 'the largest seed, a power of two and one more', params: { n: 4097, shuffles: 5, seed: 0xffffffff }, inputs: () => ({}) },
    { name: 'two places', params: { n: 2, shuffles: 70, seed: 0 }, inputs: () => ({}) },
    { name: 'one place, which draws nothing', params: { n: 1, shuffles: 3, seed: 5 }, inputs: () => ({}) },
    { name: 'one shuffle', params: { n: 50, shuffles: 1, seed: 7 }, inputs: () => ({}) },
  ],
});
