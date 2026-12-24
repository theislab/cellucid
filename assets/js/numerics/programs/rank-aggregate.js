/**
 * @fileoverview The combined ranks of a table's rows, each made of several
 * of its columns (`../rank-aggregate.js`: robust rank aggregation): one unit
 * ranks a column, then units of rows combine what the columns say.
 *
 * Inputs: `scores` (f64, a column of every row after another), `counts`
 * (i32, the columns of whole numbers after those, as `label-shuffles.js`
 * counts one; none: no element), `largest` (i32, one a column of both: 1
 * where the largest ranks first, 0 where the smallest does), `rankOf` (i32,
 * one a column: which combined rank it counts in). Params: `ranks` (how many
 * combined ranks). Output: `combined` (f64, a
 * rank of every row after another). A combined rank no column counts in is
 * refused.
 *
 * @module numerics/programs/rank-aggregate
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { ascendingOrderScratch } from '../numeric-order.js';
import { defineProgram } from '../program.js';
import { rankPlacesInto, robustRank } from '../rank-aggregate.js';

/** Rows a unit combines. */
const ROWS_A_UNIT = 4096;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'rank-aggregate': ${words}`);
}

export const RANK_AGGREGATE = defineProgram({
  id: 'rank-aggregate',
  wasm: false,

  shape({ ranks }, lengths) {
    if (!Number.isSafeInteger(ranks) || ranks < 1) refuse('rank-aggregate-ranks', `ranks is how many combined ranks are made, 1 or more, not ${String(ranks)}.`);
    const columns = lengths.largest;
    if (columns < 1 || lengths.rankOf !== columns) refuse('rank-aggregate-columns', `largest and rankOf hold a value a column, of one column or more, not ${columns} and ${lengths.rankOf}.`);
    const rows = (lengths.scores + lengths.counts) / columns;
    if (!Number.isInteger(rows) || (rows > 0 && lengths.scores % rows !== 0)) {
      refuse('rank-aggregate-scores-length', `scores holds ${formatCountOf(lengths.scores, 'value')} and counts ${lengths.counts}, which ${formatCountOf(columns, 'column')} of equal length cannot.`);
    }
    return { ranks, columns, rows, ofScores: rows === 0 ? 0 : lengths.scores / rows, units: Math.max(1, Math.ceil(rows / ROWS_A_UNIT)) };
  },

  buffers: S => ({
    scores: { type: 'f64', length: S.ofScores * S.rows, role: 'input' },
    counts: { type: 'i32', length: (S.columns - S.ofScores) * S.rows, role: 'input' },
    largest: { type: 'i32', length: S.columns, role: 'input' },
    rankOf: { type: 'i32', length: S.columns, role: 'input' },
    // What a later step reads comes before what this one works in: it lies low, and what is given back leaves no hole under it.
    made: { type: 'f64', length: S.ranks * S.rows, role: 'state' },
    // Each row's place in each column's ranking.
    places: { type: 'f64', length: S.columns * S.rows, role: 'state' },
    values: { type: 'f64', length: S.rows, role: 'scratch' },
    order: { type: 'u32', length: ascendingOrderScratch(S.rows).order, role: 'scratch' },
    keys: { type: 'u32', length: ascendingOrderScratch(S.rows).keys, role: 'scratch' },
    own: { type: 'f64', length: S.columns, role: 'scratch' },
    combined: { type: 'f64', length: S.ranks * S.rows, role: 'output', over: 'made' },
  }),

  phases: {
    // Unit u ranks column u.
    columns: {
      units: S => S.columns,
      scratch: ['values', 'order', 'keys'],
      sends: (S, b) => b.places,
      writes: (S, a, u, P, into) => into.write('places', u * S.rows, (u + 1) * S.rows),
      run(c, u) {
        const { S, v } = c;
        const counted = u >= S.ofScores;
        rankPlacesInto(counted ? v.counts : v.scores, (counted ? u - S.ofScores : u) * S.rows, S.rows, v.largest[u] === 1, v.places, u * S.rows, v);
      },
    },
    // Unit u combines its rows. Answers the combined ranks no column counts in.
    combine: {
      units: S => S.units,
      scratch: ['own'],
      partial: 1,
      sends: (S, b) => b.made,
      writes: (S, a, u, P, into) => {
        const to = Math.min(S.rows, (u + 1) * ROWS_A_UNIT);
        for (let rank = 0; rank < S.ranks; rank++) into.write('made', rank * S.rows + u * ROWS_A_UNIT, rank * S.rows + to);
      },
      run(c, u) {
        const { S, v } = c;
        const { rankOf, places, made, own } = v;
        const to = Math.min(S.rows, (u + 1) * ROWS_A_UNIT);
        for (let rank = 0; rank < S.ranks; rank++) {
          let k = 0;
          for (let column = 0; column < S.columns; column++) if (rankOf[column] === rank) k++;
          if (k === 0) {
            c.part[0]++;
            continue;
          }
          for (let row = u * ROWS_A_UNIT; row < to; row++) {
            let held = 0;
            for (let column = 0; column < S.columns; column++) if (rankOf[column] === rank) own[held++] = places[column * S.rows + row];
            made[rank * S.rows + row] = robustRank(own, k);
          }
        }
      },
    },
  },

  *plan(S) {
    yield ['columns'];
    const [none] = yield ['combine'];
    if (none > 0) refuse('rank-aggregate-rank-of', `rankOf gives each of the ${S.ranks} combined ranks a column or more.`);
    return { summary: { rows: S.rows } };
  },

  work: S => [
    { phase: 'columns', count: S.columns * S.rows, calls: 1 },
    { phase: 'combine', count: S.columns * S.rows, calls: 1 },
  ],
  rates: {
    shared: { columns: 150, combine: 520 },
    handed: { columns: 230, combine: 620 },
  },

  examples: [
    {
      name: 'seven columns in two ranks, the last of counts, ties, rows with no score',
      params: { ranks: 2 },
      inputs: rng => ({
        scores: Float64Array.from({ length: 6 * 5000 }, (_, at) => (at % 97 === 5 && at < 10000 ? NaN : at < 5000 ? rng.below(40) : rng.unit())),
        counts: Int32Array.from({ length: 5000 }, () => rng.below(200)),
        largest: Int32Array.of(1, 1, 1, 1, 1, 1, 0),
        rankOf: Int32Array.of(0, 0, 0, 1, 1, 1, 1),
      }),
    },
    {
      name: 'one row, one column with no score at all',
      params: { ranks: 1 },
      inputs: () => ({ scores: Float64Array.of(3, NaN), counts: new Int32Array(0), largest: Int32Array.of(0, 1), rankOf: Int32Array.of(0, 0) }),
    },
    {
      name: 'no row',
      params: { ranks: 1 },
      inputs: () => ({ scores: new Float64Array(0), counts: new Int32Array(0), largest: Int32Array.of(1), rankOf: Int32Array.of(0) }),
    },
  ],
});
