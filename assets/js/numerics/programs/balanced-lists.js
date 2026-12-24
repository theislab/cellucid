/**
 * @fileoverview Each cell's nearest cells of every batch as one list: the
 * balanced neighbours of BBKNN (Polański et al. 2020, "BBKNN: fast batch
 * alignment of single cell transcriptomes"). A cell gets the same number of
 * neighbours from every batch, its own among them, so a graph made of the
 * lists joins the batches where their cells are nearest.
 *
 * Inputs: `indices` (i32) and `distances` (f32), what `set-search.js`
 * answers with the batches as its sets and every cell a query (a cell's
 * `within` nearest others of each batch, batch after batch, −1 and infinity
 * past a batch's last), and `batch` (i32, the batch each cell is of, by its
 * place among them). Params: `within` and `batches`.
 *
 * A cell counts as one of its own batch's `within`, as bbknn's search counts
 * it, so it keeps `within − 1` others of its own batch and `within` of every
 * other. Outputs: `knnIndices` and `knnDistances`, what a neighbour search
 * answers (rows of `within × batches − 1`, nearest first, at one distance
 * the smaller cell, squared distances, −1 and infinity past a row's last),
 * which `neighbor-weights.js` reads. Summary: `cells`, `entries`, and
 * `without`, the cells with no list.
 *
 * @module numerics/programs/balanced-lists
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { orderByKey } from '../order-stats.js';
import { defineProgram } from '../program.js';
import { rowUnitOf } from './neighbor-exact.js';

/** The first cell of unit `u`. @param {{rowUnit: number}} S @param {number} u */
const cellFirst = (S, u) => u * S.rowUnit;

/** Past the last cell of unit `u` (`cellFirst`). @param {{n: number, rowUnit: number}} S @param {number} u */
const cellEnd = (S, u) => Math.min(S.n, (u + 1) * S.rowUnit);

export const BALANCED_LISTS = defineProgram({
  id: 'balanced-lists',
  wasm: false,

  shape(params, lengths) {
    /** @returns {never} */
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'balanced-lists': ${message}`);
    };
    const { within, batches } = params;
    for (const [name, value] of /** @type {const} */ ([['within', within], ['batches', batches]])) {
      if (!Number.isSafeInteger(value) || value < 1) refuse('balanced-lists-count', `${name} is ${String(value)}, not a whole number of 1 or more.`);
    }
    const n = lengths.batch;
    const row = within * batches;
    if (row < 2) refuse('balanced-lists-none', 'one neighbour in one batch is the cell itself: there is nothing to list.');
    if (lengths.indices !== n * row || lengths.distances !== n * row) {
      refuse('balanced-lists-lengths', `indices and distances hold ${formatCountOf(lengths.indices, 'entry', 'entries')} and ${lengths.distances}, not ${within} of each of ${formatCountOf(batches, 'batch', 'batches')} a cell (${n}).`);
    }
    const rowUnit = rowUnitOf(n);
    return { n, within, batches, row, k: row - 1, rowUnit, rowUnits: Math.ceil(n / rowUnit) };
  },

  buffers: S => ({
    indices: { type: 'i32', length: S.n * S.row, role: 'input', row: S.row },
    distances: { type: 'f32', length: S.n * S.row, role: 'input', row: S.row },
    batch: { type: 'i32', length: S.n, role: 'input' },
    knnIndices: { type: 'i32', length: S.n * S.k, role: 'output', row: S.k },
    knnDistances: { type: 'f32', length: S.n * S.k, role: 'output', row: S.k },
    // A cell's entries, one after another, and their places in the order they are written in.
    entry: { type: 'i32', length: S.row, role: 'scratch' },
    entryDistance: { type: 'f32', length: S.row, role: 'scratch' },
    place: { type: 'i32', length: S.row, role: 'scratch' },
  }),

  phases: {
    // The lists of a unit's cells. Answers the entries written and the cells with none.
    join: {
      units: S => S.rowUnits,
      scratch: ['entry', 'entryDistance', 'place'],
      sends: (S, b) => b.knnIndices + b.knnDistances,
      writes: (S, a, u, P, into) => {
        into.write('knnIndices', cellFirst(S, u) * S.k, cellEnd(S, u) * S.k);
        into.write('knnDistances', cellFirst(S, u) * S.k, cellEnd(S, u) * S.k);
      },
      partial: 2,
      run(c, u) {
        const { within, batches, row, k } = c.S;
        const { indices, distances, batch, knnIndices, knnDistances, entry, entryDistance, place } = c.v;
        const end = cellEnd(c.S, u);
        for (let cell = cellFirst(c.S, u); cell < end; cell++) {
          let held = 0;
          for (let b = 0; b < batches; b++) {
            const from = cell * row + b * within;
            const to = from + (b === batch[cell] ? within - 1 : within);
            for (let e = from; e < to && indices[e] >= 0; e++) {
              entry[held] = indices[e];
              entryDistance[held] = distances[e];
              place[held] = held;
              held++;
            }
          }
          orderByKey(place, 0, held, entryDistance, false, entry);
          const out = cell * k;
          for (let e = 0; e < held; e++) {
            knnIndices[out + e] = entry[place[e]];
            knnDistances[out + e] = entryDistance[place[e]];
          }
          knnIndices.fill(-1, out + held, out + k);
          knnDistances.fill(Infinity, out + held, out + k);
          c.part[0] += held;
          if (held === 0) c.part[1]++;
        }
      },
    },
  },

  *plan(S) {
    const [entries, without] = yield ['join'];
    return { summary: { cells: S.n, entries, without } };
  },

  work: S => [{ phase: 'join', count: S.n * S.k, calls: 1 }],

  // One worker's nanoseconds for one entry, for a price before this machine has run the program.
  rates: {
    shared: { join: 60 },
    handed: { join: 68 },
  },

  examples: [
    {
      name: 'batches with fewer cells than asked for, cells at one distance, a cell with no list',
      params: { within: 4, batches: 3 },
      inputs: rng => exampleLists(rng, { cells: 700, within: 4, batches: 3 }),
    },
    {
      name: 'one neighbour in each batch',
      params: { within: 1, batches: 2 },
      inputs: rng => exampleLists(rng, { cells: 90, within: 1, batches: 2 }),
    },
    {
      name: 'no cell',
      params: { within: 3, batches: 2 },
      inputs: () => ({ indices: new Int32Array(0), distances: new Float32Array(0), batch: new Int32Array(0) }),
    },
  ],
});

/** An example's lists: distances of few values, so many are equal, the last batch short by one entry, one cell with none. */
function exampleLists(rng, { cells, within, batches }) {
  const row = within * batches;
  const indices = new Int32Array(cells * row).fill(-1);
  const distances = new Float32Array(cells * row).fill(Infinity);
  for (let cell = 0; cell < cells; cell++) {
    if (cell === 41) continue;
    for (let b = 0; b < batches; b++) {
      const held = b === batches - 1 && within > 1 ? within - 1 : within;
      let distance = 0;
      for (let e = 0; e < held; e++) {
        distance += rng.below(3);
        indices[cell * row + b * within + e] = (cell + 1 + rng.below(cells - 1)) % cells;
        distances[cell * row + b * within + e] = distance;
      }
    }
  }
  return { indices, distances, batch: Int32Array.from({ length: cells }, () => rng.below(batches)) };
}
