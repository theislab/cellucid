/**
 * @fileoverview What a matrix of logged values was logged from: each cell's
 * total of `e^value − 1` over the genes the stream holds, as the least and
 * the most of the cells that have one, with how many entries cannot be such
 * values. It tells a matrix normalised to one total and logged (every
 * total the same) from one some genes were left out of afterwards (totals
 * that differ), and from one that is not logged at all.
 *
 * A cell's total is one float64 sum in ascending gene from +0, a value that
 * is not finite left out, so the matrix read by cells and read by genes
 * gives the same bits. A total past the largest number is infinite.
 *
 * Inputs: `scopeRow` (`../pass/stream.js`). Params: `most`, the value above
 * which entries are counted. Output: `facts` (f64, `LOGGED_FACTS`: the cells
 * with a total above 0, the least and the most of their totals, 0 of none,
 * and the entries not finite, below 0 and above `most`). Summary: `cells`,
 * `entries`.
 *
 * @module numerics/programs/logged-totals
 */

import { ContractError } from '../../utils/errors.js';
import { expm1 } from '../det-math.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { grainEnd, grainFirst, rowUnitEnd, rowUnitFirst } from '../pass/grain.js';
import { blockOf, grainOf, grainReads, rowUnitReads, streamBuffers, streamShape } from '../pass/stream.js';
import { defineProgram } from '../program.js';

/** What the output `facts` holds, in order. */
export const LOGGED_FACTS = Object.freeze(['cells', 'least', 'most', 'nonFinite', 'negative', 'above']);

/** The counters of the entries that cannot be logged values, in the order of a unit's partials: the end of `LOGGED_FACTS`. */
const KINDS = LOGGED_FACTS.length - LOGGED_FACTS.indexOf('nonFinite');

/** What a row unit answers of its cells: how many have a total, the least and the most. */
const EXTREMES = 3;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'logged-totals': ${words}`);
}

/** Add value `value` to the total at `at`, and count it in a unit's partials where it cannot be a logged one. */
function addLogged(c, at, value) {
  if (value - value !== 0) {
    c.part[0]++;
    return;
  }
  if (value < 0) c.part[1]++;
  else if (value > c.params.most) c.part[2]++;
  if (value !== 0) c.v.cellTotal[at] += expm1(value);
}

export const LOGGED_TOTALS = defineProgram({
  id: 'logged-totals',
  wasm: false,
  streams: { X: { traversals: () => 1 } },

  shape({ most }, lengths, { X }) {
    if (!(most > 0 && Number.isFinite(most))) refuse('logged-totals-most', `most is the value above which entries are counted, above 0, not ${String(most)}.`);
    return streamShape(X, lengths, refuse);
  },

  buffers: S => ({
    ...streamBuffers(S, 'X'),
    // By pass row. By genes each row unit owns its part; by cells a grain's unit writes its rows once.
    cellTotal: { type: 'f64', length: S.rowUnits * S.rowUnit, role: 'state', ...(S.orientation === BY_GENES ? { owned: { by: S.rowUnits, row: S.rowUnit } } : {}) },
    extremes: { type: 'f64', length: S.rowUnits * EXTREMES, role: 'state' },
    facts: { type: 'f64', length: LOGGED_FACTS.length, role: 'output' },
  }),

  phases: {
    // By cells: unit u sums the rows of the block's u-th grain.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      partial: KINDS,
      sends: S => Float64Array.BYTES_PER_ELEMENT * Math.min(S.n, S.blockMajors),
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write('cellTotal', grainFirst(S, grain), grainEnd(S, grain));
      },
      run(c, u, a) {
        const { S, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { head, ptr, val } = v;
        const to = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < to; row++) {
          for (let e = ptr[row - head[0]]; e < ptr[row - head[0] + 1]; e++) addLogged(c, row, val[e]);
        }
      },
    },
    // By genes: row unit u walks the block's genes in order and adds each one's entries in its rows.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['cellTotal'],
      units: S => S.rowUnits,
      scratch: [],
      partial: KINDS,
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('cellTotal', rowUnitFirst(S, u), rowUnitEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val } = v;
        const from = rowUnitFirst(S, u);
        const to = rowUnitEnd(S, u);
        for (let gene = 0; gene < head[1] - head[0]; gene++) {
          const past = ptr[gene + 1];
          for (let e = firstAtOrAfter(minor, ptr[gene], past, from); e < past && minor[e] < to; e++) addLogged(c, minor[e] - c.from.cellTotal, val[e]);
        }
      },
    },
    // Unit u: the least and the most total of its rows.
    extremes: {
      owns: ['cellTotal'],
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.extremes,
      writes: (S, a, u, P, into) => into.write('extremes', u * EXTREMES, (u + 1) * EXTREMES),
      run(c, u) {
        const { cellTotal, extremes } = c.v;
        let cells = 0;
        let least = 0;
        let most = 0;
        for (let row = rowUnitFirst(c.S, u); row < rowUnitEnd(c.S, u); row++) {
          const total = cellTotal[row - c.from.cellTotal];
          if (!(total > 0)) continue;
          least = cells === 0 ? total : Math.min(least, total);
          most = Math.max(most, total);
          cells++;
        }
        extremes[u * EXTREMES] = cells;
        extremes[u * EXTREMES + 1] = least;
        extremes[u * EXTREMES + 2] = most;
      },
    },
    // Every row unit's, as one; the call's arguments are the entries that cannot be logged values, by kind.
    say: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.facts,
      writes: (S, a, u, P, into) => into.write('facts', 0, LOGGED_FACTS.length),
      run(c, u, a) {
        const { extremes, facts } = c.v;
        for (let unit = 0; unit < c.S.rowUnits; unit++) {
          const at = unit * EXTREMES;
          if (extremes[at] === 0) continue;
          facts[1] = facts[0] === 0 ? extremes[at + 1] : Math.min(facts[1], extremes[at + 1]);
          facts[2] = Math.max(facts[2], extremes[at + 2]);
          facts[0] += extremes[at];
        }
        for (let kind = 0; kind < KINDS; kind++) facts[LOGGED_FACTS.length - KINDS + kind] = a[kind];
      },
    },
  },

  *plan(S) {
    const counted = [0, 0, 0];
    for (let j = 0; j < S.blocks; j++) {
      const kinds = yield [S.orientation === BY_CELLS ? 'rows' : 'cells', j];
      for (let kind = 0; kind < KINDS; kind++) counted[kind] += kinds[kind];
    }
    yield ['extremes'];
    yield ['say', ...counted];
    return { summary: { cells: S.n, entries: S.entries } };
  },

  work: S => [
    { phase: S.orientation === BY_CELLS ? 'rows' : 'cells', count: S.entries, calls: S.blocks },
    { phase: 'extremes', count: S.n, calls: 1 },
    { phase: 'say', count: S.rowUnits, calls: 1 },
  ],
  rates: {
    shared: { rows: 64, cells: 85, extremes: 10, say: 10 },
    handed: { rows: 85, cells: 105, extremes: 15, say: 10 },
  },

  examples: [
    {
      name: 'logged values of cells normalised to one total, a shuffled scope, a cell of no value',
      params: { most: 9 },
      inputs: rng => {
        const scope = Int32Array.from({ length: 150 }, (_, row) => (row * 37) % 150);
        return {
          X: streamOfMatrix(exampleCounts(rng, { rows: 150, genes: 23, density: 0.3, real: true, dropRows: [9] }), { scope, slotEntries: 160, unitEntries: 24 }),
          scopeRow: passOrderOf(scope).scopeRow,
        };
      },
    },
    {
      name: 'values that cannot be logged ones, a total past the largest number',
      params: { most: 5 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 90, genes: 14, density: 0.5, values: { 2: -3, 5: 0.5, 8: NaN, 11: Infinity, 13: 7.25, 19: 800 } }), { slotEntries: 70, unitEntries: 12 }),
        scopeRow: new Uint32Array(0),
      }),
    },
    {
      name: 'no cell',
      params: { most: 1 },
      inputs: rng => ({ X: streamOfMatrix(exampleCounts(rng, { rows: 0, genes: 5, density: 0.5 })), scopeRow: new Uint32Array(0) }),
    },
  ],
});
