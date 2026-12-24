/**
 * @fileoverview The random numbers of preranked GSEA: the Mersenne Twister
 * (`mt19937`, Matsumoto & Nishimura 1998, C++'s `std::mt19937`), an unbiased
 * integer below a bound, and a random set of places in a random order, each
 * drawn as fgsea draws them, so a seed gives fgsea's own sets.
 *
 * This is the generator of the enrichment alone, because its numbers are
 * held to fgsea's one for one. Every other draw of the app is `../rng.js`'s.
 *
 * A port of the draws of fgsea 1.40.0's compiled core (MIT, Copyright (c)
 * 2016-2019 Alexey Sergushichev; the whole notice is in
 * `multilevel.js`). Integers only, so every engine gives the same bits.
 *
 * @module numerics/enrichment/mt19937
 */

const STATE = 624;
const SHIFT = 397;
const TWO_32 = 4294967296;

/** The Mersenne Twister of 32-bit integers, started from one seed as C++'s `std::mt19937` starts. */
export class MersenneTwister {
  /** @param {number} seed - Read as an unsigned 32-bit integer */
  constructor(seed) {
    const state = new Int32Array(STATE);
    state[0] = seed | 0;
    for (let i = 1; i < STATE; i++) {
      const before = state[i - 1] ^ (state[i - 1] >>> 30);
      state[i] = Math.imul(1812433253, before) + i;
    }
    this.state = state;
    /** The numbers of the current state, tempered: made a state at a time, read one a call. */
    this.numbers = new Uint32Array(STATE);
    this.read = STATE;
  }

  /** @returns {number} The next number, an unsigned 32-bit integer */
  next() {
    if (this.read === STATE) this.refill();
    return this.numbers[this.read++];
  }

  refill() {
    const { state, numbers } = this;
    for (let i = 0; i < STATE; i++) {
      const pair = (state[i] & 0x80000000) | (state[i + 1 < STATE ? i + 1 : 0] & 0x7fffffff);
      state[i] = state[i + SHIFT < STATE ? i + SHIFT : i + SHIFT - STATE] ^ (pair >>> 1) ^ (-(pair & 1) & 0x9908b0df);
    }
    for (let i = 0; i < STATE; i++) {
      let y = state[i];
      y ^= y >>> 11;
      y ^= (y << 7) & 0x9d2c5680;
      y ^= (y << 15) & 0xefc60000;
      numbers[i] = y ^ (y >>> 18);
    }
    this.read = 0;
  }
}

/**
 * The first number a draw below `n` takes again: the largest multiple of `n`
 * that 2^32 − 1 holds. A number under it is as likely to leave any remainder.
 *
 * @param {number} n - From 1 to 2^32 − 1
 * @returns {number}
 */
export const redrawFrom = n => TWO_32 - 1 - ((TWO_32 - 1) % n);

/**
 * An integer of `[0, n)`, each as likely: the remainder of the first number
 * under `redrawFrom(n)`.
 *
 * @param {MersenneTwister} generator
 * @param {number} n
 * @param {number} from - `redrawFrom(n)`, which a caller that draws often keeps
 * @returns {number}
 */
export function drawBelow(generator, n, from) {
  let number = generator.next();
  while (number >= from) number = generator.next();
  return number % n;
}

/**
 * `k` distinct places of `[0, n)`, every ordered choice as likely, so the
 * first places of it are a random set too. A set of under half the places is
 * drawn place by place, one already taken drawn again; a larger one by
 * Floyd's method, then shuffled.
 *
 * @param {MersenneTwister} generator
 * @param {number} n
 * @param {number} k - At most `n`
 * @param {Uint8Array} taken - `n` zeros, and zeros again when it returns
 * @param {Int32Array} places - Receives the `k` places
 */
export function drawPlaces(generator, n, k, taken, places) {
  if (k < n / 2) {
    const from = redrawFrom(n);
    for (let i = 0; i < k; i++) {
      let place = drawBelow(generator, n, from);
      while (taken[place] === 1) place = drawBelow(generator, n, from);
      taken[place] = 1;
      places[i] = place;
    }
  } else {
    for (let i = 0, last = n - k; i < k; i++, last++) {
      const drawn = drawBelow(generator, last + 1, redrawFrom(last + 1));
      const place = taken[drawn] === 1 ? last : drawn;
      taken[place] = 1;
      places[i] = place;
    }
    for (let i = k - 1; i > 0; i--) {
      const other = drawBelow(generator, i + 1, redrawFrom(i + 1));
      const held = places[i];
      places[i] = places[other];
      places[other] = held;
    }
  }
  for (let i = 0; i < k; i++) taken[places[i]] = 0;
}
