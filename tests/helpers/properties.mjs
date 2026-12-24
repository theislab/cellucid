/**
 * Properties of a computation that need no reference: draw a small case by a
 * seed, change it in a way that must change nothing, or something known, and
 * compare. A case that fails is made smaller while it still fails, and the
 * smallest is what the test says, with the seed that draws it.
 *
 * Every run of the suite tries a few seeds, always the same. A wide run by
 * hand tries as many as asked:
 * `CELLUCID_PROPERTY_SEEDS=2000 node --test tests/analysis-properties.test.mjs`.
 */
import assert from 'node:assert/strict';

import { makeStream } from '../../assets/js/numerics/rng.js';

/** The seeds a wide run asks for; null in the suite's own run. */
export const WIDE_SEEDS = process.env.CELLUCID_PROPERTY_SEEDS === undefined ? null : Number(process.env.CELLUCID_PROPERTY_SEEDS);

/** The stream of a seed (`numerics/rng.js`), with standard normal numbers beside its own. */
export function drawing(seed) {
  const stream = makeStream(seed);
  return { ...stream, normal: () => Math.sqrt(-2 * Math.log(1 - stream.unit())) * Math.cos(2 * Math.PI * stream.unit()) };
}

/**
 * Hold a property for every seed. The failure thrown has its `seed`, what `fails` says of it (`reason`) and the
 * `smallest` case found that fails.
 *
 * @template T
 * @param {string} says - What is held, for the message
 * @param {Object} property
 * @param {number} property.seeds - The seeds the suite tries (a wide run: `CELLUCID_PROPERTY_SEEDS`)
 * @param {(rng: Object) => T} property.draw
 * @param {(drawn: T) => string|null} property.fails - What does not hold of it; null when all does
 * @param {(drawn: T) => Iterable<T>} [property.smaller] - Cases a step smaller, the smallest first
 * @param {(drawn: T) => string} [property.show]
 */
export function holds(says, { seeds, draw, fails, smaller = () => [], show = drawn => JSON.stringify(drawn) }) {
  const count = WIDE_SEEDS ?? seeds;
  assert.ok(Number.isSafeInteger(count) && count > 0, 'CELLUCID_PROPERTY_SEEDS is a number of seeds');
  for (let seed = 1; seed <= count; seed++) {
    let drawn = draw(drawing(seed));
    let failure = failureOf(fails, drawn);
    if (failure === null) continue;
    for (let shrunk = true; shrunk;) {
      shrunk = false;
      for (const candidate of smaller(drawn)) {
        const still = failureOf(fails, candidate);
        // A smaller case may be one the computation refuses: another failure than the one being made smaller.
        if (still === null || still.thrown !== failure.thrown) continue;
        [drawn, failure, shrunk] = [candidate, still, true];
        break;
      }
    }
    throw Object.assign(
      new assert.AssertionError({ message: `${says}: seed ${seed}\n${failure.says}\n${show(drawn)}` }),
      { seed, reason: failure.says, smallest: drawn },
    );
  }
}

/** What does not hold of a case, or what it threw; null when all holds. */
function failureOf(fails, drawn) {
  try {
    const says = fails(drawn);
    return says === null ? null : { says, thrown: null };
  } catch (error) {
    return { says: `it throws: ${error.stack}`, thrown: error.message };
  }
}

/** The places 0 … n − 1 in another order. */
export function shuffled(rng, n) {
  const order = Int32Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Where each place went: `inverse(order)[order[i]] === i`. */
export function inverse(order) {
  const at = new Int32Array(order.length);
  order.forEach((from, to) => { at[from] = to; });
  return at;
}

/** Ways to leave out part of `n` things: halves first, then smaller parts, down to one. */
export function* without(n) {
  for (let size = Math.ceil(n / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let from = 0; from < n; from += size) {
      yield Array.from({ length: n }, (_, i) => i).filter(i => i < from || i >= from + size);
    }
  }
}

/** Whether two numbers are one: the same (NaN too), or within `tolerance` of the larger. */
export function same(a, b, tolerance = 0) {
  if (Object.is(a, b) || a === b) return true;
  return Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b));
}
