/**
 * @fileoverview Do two types lie together more in one condition than in
 * another? Of each sample and pair of types, how many edges were seen and
 * how many chance gives (`./edge-groups.js`); of each pair, a test of the
 * samples of the two conditions, so the replicates are samples and not
 * cells.
 *
 * **A pair is counted once**, whichever of its two types an edge starts at:
 * its edges are the mean of the two directions, which are one number in a
 * graph that joins both ways, and nearly one in a graph of each cell's
 * nearest. The outputs of a pair stand in both its places.
 *
 * **A sample's value** is `log2((edges + ½) / (mean + ½))`: the ratio
 * enrichment gives, with half an edge added to both, so that a pair never
 * seen has a value, and one that says so more the more edges chance gives.
 * A sample in which chance gives fewer than `least` edges has none (NaN): it
 * could not show the pair, whatever the tissue is like.
 *
 * **The test** is limma's, of all pairs together
 * (`../linear-models/limma-robust.js` `testVaryingRows`): a linear model of
 * each pair's values on the condition, the variance a pair has left
 * moderated toward the one the pairs share, and the moderated t of the
 * condition. A pair takes two samples of each condition at the least.
 * `paired`, it is of the differences within the samples of both conditions,
 * three at the least: the numbers of a model with the sample beside the
 * condition (`~ sample + condition`). A pair whose values do not vary has no
 * test (NaN).
 * The p-values are adjusted over the pairs tested (Benjamini and Hochberg).
 *
 * Inputs: `count` (i32) and `mean` (f64), `groups × types × types`; `side`
 * (i32, a group's condition: 0 the reference, 1 the test); `mate` (i32, the
 * group of the same sample in the other condition, −1 for none; empty
 * unpaired). Params: `groups`, `types`, `paired`, `least`. Outputs: `log2`
 * (f64, `groups × types × types`), and of each pair, `types × types`:
 * `reference` and `test` (the mean value of the samples tested in each
 * condition), `difference` (the test's less the reference's, over 0 where
 * the two lie together more in the test), `statistic`, `pvalue`,
 * `adjusted` (f64), `referenceSamples` and `testSamples` (i32, those with a
 * value). Summary: `tested` (pairs), `more` and `less` (those of them with
 * an adjusted p-value under 0.05, by the side they lie on).
 *
 * Refuses `no-pair-tested` (`pairs` with an edge by chance in some sample,
 * `needs`, the samples of each condition a test takes, `least`).
 *
 * @module numerics/programs/pair-changes
 */

import { log2 } from '../det-math.js';
import { limmaWorkLength } from '../linear-models/limma.js';
import { squeezeVarRobustMomentLength, squeezeVarRobustWorkLength, testVaryingRows } from '../linear-models/limma-robust.js';
import { benjaminiHochbergAscending } from '../multiple-testing.js';
import { ascendingOrderScratch } from '../numeric-order.js';
import { sortInPlace } from '../order-stats.js';
import { firstAtOrAfter } from '../pass/blocks.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';

/** What is added to the edges seen and to those chance gives. */
const HALF = 0.5;

/** The fewest samples of each condition a test compares, and the fewest pairs of one. */
const SAMPLES_LEAST = 2;
const PAIRS_LEAST = 3;

/** The adjusted p-value under which a pair is counted as one that changes. */
const CHANGED = 0.05;

/** The model's columns: the reference's mean and the condition; paired, the mean difference alone. The last is tested. */
const COLUMNS = Object.freeze({ apart: 2, paired: 1 });
const TESTED = 1;

/** What a pair's moderation takes, in the samples of its fit. */
const PAIR_SHARE = 10;

export const PAIR_CHANGES = defineProgram({
  id: 'pair-changes',
  wasm: false,

  shape({ groups, types, paired, least }, lengths) {
    const refuse = (code, words) => {
      throw Object.assign(new RangeError(`Program 'pair-changes': ${words}`), { code });
    };
    for (const [name, value] of Object.entries({ groups, types })) {
      if (!Number.isSafeInteger(value) || value < 1) refuse('pair-changes-categories', `${name} is ${String(value)}, not a whole number of 1 or more.`);
    }
    if (typeof paired !== 'boolean') refuse('pair-changes-paired', `paired is ${String(paired)}, not true or false.`);
    if (!(least >= 0)) refuse('pair-changes-least', `least is ${String(least)}, not a number of 0 or more.`);
    const places = types * types;
    for (const [name, length] of Object.entries({ count: groups * places, mean: groups * places, side: groups, mate: paired ? groups : 0 })) {
      if (lengths[name] !== length) refuse('pair-changes-length', `${name} is of length ${String(lengths[name])}, not ${length}.`);
    }
    const pairs = (types * (types + 1)) / 2;
    const columns = paired ? COLUMNS.paired : COLUMNS.apart;
    return {
      groups, types, places, pairs, columns, paired: paired ? 1 : 0, needs: paired ? PAIRS_LEAST : SAMPLES_LEAST,
      work: limmaWorkLength(pairs, groups, columns), robust: squeezeVarRobustWorkLength(pairs), moment: squeezeVarRobustMomentLength(pairs), ...ascendingOrderScratch(pairs),
    };
  },

  buffers: S => ({
    count: { type: 'i32', length: S.groups * S.places, role: 'input' },
    mean: { type: 'f64', length: S.groups * S.places, role: 'input' },
    side: { type: 'i32', length: S.groups, role: 'input' },
    mate: { type: 'i32', length: S.paired * S.groups, role: 'input' },
    values: { type: 'f64', length: S.groups * S.places, role: 'state' },
    // The pairs with enough samples, a row each: where it stands, the values the model is fit to, and its test.
    placeOf: { type: 'i32', length: S.pairs, role: 'scratch' },
    rows: { type: 'f64', length: S.pairs * S.groups, role: 'scratch' },
    design: { type: 'f64', length: S.groups * S.columns, role: 'scratch' },
    varies: { type: 'u8', length: S.pairs, role: 'scratch' },
    t: { type: 'f64', length: S.pairs, role: 'scratch' },
    p: { type: 'f64', length: S.pairs, role: 'scratch' },
    change: { type: 'f64', length: S.pairs, role: 'scratch' },
    // The fit's own, as `testVaryingRows` takes them.
    work: { type: 'f64', length: S.work, role: 'scratch' },
    robust: { type: 'f64', length: S.robust, role: 'scratch' },
    moment: { type: 'f64', length: S.moment, role: 'scratch' },
    order: { type: 'u32', length: S.order, role: 'scratch' },
    keys: { type: 'u32', length: S.keys, role: 'scratch' },
    ascending: { type: 'f64', length: S.pairs, role: 'scratch' },
    stepped: { type: 'f64', length: S.pairs, role: 'scratch' },
    log2: { type: 'f64', length: S.groups * S.places, role: 'output' },
    reference: { type: 'f64', length: S.places, role: 'output' },
    test: { type: 'f64', length: S.places, role: 'output' },
    difference: { type: 'f64', length: S.places, role: 'output' },
    statistic: { type: 'f64', length: S.places, role: 'output' },
    pvalue: { type: 'f64', length: S.places, role: 'output' },
    adjusted: { type: 'f64', length: S.places, role: 'output' },
    referenceSamples: { type: 'i32', length: S.places, role: 'output' },
    testSamples: { type: 'i32', length: S.places, role: 'output' },
  }),

  phases: {
    value: {
      units: S => S.groups,
      scratch: [],
      sends: (S, b) => b.values + b.log2,
      writes(S, a, u, P, into) {
        into.write('values', u * S.places, (u + 1) * S.places);
        into.write('log2', u * S.places, (u + 1) * S.places);
      },
      run(c, u) {
        const { S, params, v } = c;
        const { count, mean, values, log2: ratio } = v;
        const from = u * S.places;
        for (let a = 0; a < S.types; a++) {
          for (let b = 0; b < S.types; b++) {
            const at = from + a * S.types + b;
            const back = from + b * S.types + a;
            const edges = (count[at] + count[back]) / 2;
            const chance = (mean[at] + mean[back]) / 2;
            const value = chance > 0 && chance >= params.least ? log2((edges + HALF) / (chance + HALF)) : NaN;
            values[at] = value;
            ratio[at] = value;
          }
        }
      },
    },

    // Every pair, tested as one family: the variance they share is of all of them. Answers those with an edge by chance in
    // some sample, those tested, and those that change, by their side.
    compare: {
      units: () => 1,
      scratch: ['placeOf', 'rows', 'design', 'varies', 't', 'p', 'change', 'work', 'robust', 'moment', 'order', 'keys', 'ascending', 'stepped'],
      sends: (S, b) => b.reference + b.test + b.difference + b.statistic + b.pvalue + b.adjusted + b.referenceSamples + b.testSamples,
      writes(S, a, u, P, into) {
        into.write('reference', 0, S.places);
        into.write('test', 0, S.places);
        into.write('difference', 0, S.places);
        into.write('statistic', 0, S.places);
        into.write('pvalue', 0, S.places);
        into.write('adjusted', 0, S.places);
        into.write('referenceSamples', 0, S.places);
        into.write('testSamples', 0, S.places);
      },
      partial: 4,
      run(c) {
        const { S, v, part } = c;
        const { mean, side, mate, values, placeOf, rows, design, varies, t, p, change, ascending, stepped } = v;
        const { groups, types, places, columns } = S;
        const both = (a, b, write) => {
          write(a * types + b);
          if (a !== b) write(b * types + a);
        };
        let taken = 0;
        for (let a = 0; a < types; a++) {
          for (let b = a; b < types; b++) {
            const pair = a * types + b;
            // The samples of each condition that have a value (paired, in both), and their mean.
            let some = 0;
            let n0 = 0;
            let n1 = 0;
            let m0 = 0;
            let m1 = 0;
            for (let g = 0; g < groups; g++) {
              const value = values[g * places + pair];
              if (mean[g * places + pair] > 0) some = 1;
              const other = S.paired === 0 ? value : mate[g] >= 0 ? values[mate[g] * places + pair] : NaN;
              const told = value === value && other === other;
              // Paired, the difference stands at the test's sample.
              rows[taken * groups + g] = !told || (S.paired === 1 && side[g] === 0) ? NaN : S.paired === 1 ? value - other : value;
              if (!told) continue;
              if (side[g] === 1) {
                n1++;
                m1 += value;
              } else {
                n0++;
                m0 += value;
              }
            }
            part[0] += some;
            both(a, b, at => {
              v.reference[at] = m0 / n0;
              v.test[at] = m1 / n1;
              v.difference[at] = m1 / n1 - m0 / n0;
              v.statistic[at] = NaN;
              v.pvalue[at] = NaN;
              v.adjusted[at] = NaN;
              v.referenceSamples[at] = n0;
              v.testSamples[at] = n1;
            });
            if (n0 >= S.needs && n1 >= S.needs) placeOf[taken++] = pair;
          }
        }
        if (taken === 0) return;
        for (let g = 0; g < groups; g++) {
          design[g * columns] = 1;
          if (S.paired === 0) design[g * columns + 1] = side[g];
        }
        testVaryingRows(rows, taken, groups, design, columns, TESTED, { varies, statistic: t, pValue: p, coefficient: change },
          { work: v.work, taken: rows, robust: v.robust, moment: v.moment, order: v.order, keys: v.keys });
        let tested = 0;
        for (let row = 0; row < taken; row++) if (p[row] === p[row]) ascending[tested++] = p[row];
        sortInPlace(ascending, 0, tested);
        benjaminiHochbergAscending(ascending, tested, stepped);
        part[1] = tested;
        for (let row = 0; row < taken; row++) {
          if (p[row] !== p[row]) continue;
          const adjusted = stepped[firstAtOrAfter(ascending, 0, tested, p[row])];
          both(Math.floor(placeOf[row] / types), placeOf[row] % types, at => {
            v.statistic[at] = t[row];
            v.pvalue[at] = p[row];
            v.adjusted[at] = adjusted;
          });
          if (adjusted < CHANGED) part[change[row] > 0 ? 2 : 3]++;
        }
      },
    },
  },

  *plan(S, params) {
    yield ['value'];
    const [pairs, tested, more, less] = yield ['compare'];
    if (tested === 0) throw new KernelRefusal('no-pair-tested', { pairs, needs: S.needs, least: params.least });
    return { summary: { tested, more, less } };
  },

  work: S => [
    { phase: 'value', count: S.groups * S.places, calls: 1 },
    // Each pair's fit follows its samples, and its part of the shared variance is a cost of its own.
    { phase: 'compare', count: (S.groups + PAIR_SHARE) * S.pairs, calls: 1 },
  ],

  rates: {
    shared: { value: 30, compare: 400 },
    handed: { value: 30, compare: 400 },
  },

  examples: [
    {
      name: 'nine samples of two conditions, pairs few samples can show, a change planted',
      params: { groups: 9, types: 7, paired: false, least: 5 },
      inputs: rng => exampleChanges(rng, { groups: 9, types: 7, paired: false }),
    },
    {
      name: 'the samples of both conditions compared within each, others left out',
      params: { groups: 11, types: 5, paired: true, least: 5 },
      inputs: rng => exampleChanges(rng, { groups: 11, types: 5, paired: true }),
    },
    {
      name: 'two types, every sample shows every pair',
      params: { groups: 4, types: 2, paired: false, least: 0 },
      inputs: rng => exampleChanges(rng, { groups: 4, types: 2, paired: false }),
    },
  ],
});

/**
 * Edges of samples of two conditions, for an example: the reference's and
 * the test's by turns, each sample of another size, some pairs with next to
 * no edge by chance, the two directions of a pair a little apart; the first
 * type beside the second four times as often in the test. Paired, groups
 * `2s` and `2s + 1` are a sample's, and the last three have no mate.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{groups: number, types: number, paired: boolean}} of
 */
export function exampleChanges(rng, { groups, types, paired }) {
  const places = types * types;
  const mean = new Float64Array(groups * places);
  const count = new Int32Array(groups * places);
  for (let g = 0; g < groups; g++) {
    const size = 20 * (1 + rng.below(9));
    for (let a = 0; a < types; a++) {
      for (let b = a; b < types; b++) {
        const pair = a * types + b;
        const [at, back] = [g * places + pair, g * places + b * types + a];
        mean[at] = pair % 11 === 7 ? 6 * rng.unit() : size * (0.2 + rng.unit());
        mean[back] = mean[at];
        const more = pair === 1 && g % 2 === 1 ? 4 : 1;
        count[at] = Math.floor(more * mean[at] * (0.7 + 0.6 * rng.unit()));
        if (a !== b) count[back] = count[at] + rng.below(3);
      }
    }
  }
  const alone = g => g >= groups - 3;
  return {
    count, mean,
    side: Int32Array.from({ length: groups }, (_, g) => g % 2),
    mate: Int32Array.from({ length: paired ? groups : 0 }, (_, g) => (alone(g) || alone(g ^ 1) ? -1 : g ^ 1)),
  };
}
