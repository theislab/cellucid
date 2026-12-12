/**
 * @fileoverview The exact neighbour search: for every cell of a latent
 * space, its k nearest other cells by Euclidean distance, by comparing it
 * with every other cell.
 *
 * It answers what `neighbor-search.js` approximates, with the same distance
 * arithmetic, the same ties (equal distances to the smaller position) and
 * the same outputs, and is cheaper than it for a small latent
 * (`neighborProgramFor` in `neighbor-search.js` says where). Its kernel,
 * `exact_rows` of `scripts/wasm-numerics/neighbors.c`, is also the one the approximate
 * search measures its own recall with.
 *
 * With `queries` (the latent's last rows) it searches each of them against
 * the rows before them, the reference, as the approximate search's query
 * phase does, with the same outputs: a query row's `k` nearest reference
 * cells.
 *
 * A row with a value that is not finite is no cell of the search: it has no
 * neighbours and is no one's neighbour, and the summary counts such rows.
 *
 * @module numerics/programs/neighbor-exact
 */

import { formatCountOf } from '../../utils/format-units.js';
import { AGAIN, defineProgram } from '../program.js';

/** The most rows of a unit; a smaller latent has smaller units, so it still has many. */
const ROW_UNIT_MOST = 2 ** 14;
const ROW_UNIT_LEAST = 2 ** 8;
/** Units a latent is cut into at least, where it has the rows. */
const ROW_UNITS_WANTED = 64;
/** Rows of the exact search's block (`neighbors.c` `EXACT_BLOCK`): the head scratch holds one block. */
export const EXACT_BLOCK = 256;
/** Distances one kernel call of the exact search covers, about: a checkpoint follows each call. */
export const EXACT_CALL_DISTANCES = 2 ** 22;

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'neighbor-exact': ${words}`);
}

/**
 * Rows of a unit, for a latent of `n` rows: a power of two between
 * `ROW_UNIT_LEAST` and `ROW_UNIT_MOST` that cuts the latent into about
 * `ROW_UNITS_WANTED` units.
 *
 * @param {number} n
 * @returns {number}
 */
export function rowUnitOf(n) {
  let rows = ROW_UNIT_LEAST;
  while (rows < ROW_UNIT_MOST && rows * ROW_UNITS_WANTED < n) rows *= 2;
  return rows;
}

/** The first row of row unit `u` (`rowUnitOf`). @param {{rowUnit: number}} S @param {number} u */
export const unitRowFirst = (S, u) => u * S.rowUnit;

/** Past the last row of row unit `u` (`unitRowFirst`). @param {{n: number, rowUnit: number}} S @param {number} u */
export const unitRowEnd = (S, u) => Math.min(S.n, (u + 1) * S.rowUnit);

/** The null pointer of a 64-bit memory, whose pointers are BigInts: one, made with the module. */
const NONE_WIDE = 0n;

/**
 * No buffer: the kernels' null pointer, of the type of `pointer`, any pointer of the run (`c.at.<buffer>`): a number
 * in a 32-bit memory, a BigInt in a 64-bit one (a constant: a unit makes none).
 */
export const nonePointer = pointer => (typeof pointer === 'bigint' ? NONE_WIDE : 0);

/**
 * A small latent for an example: `n` cells of `d` dimensions around a few
 * centres, from the stream an example is handed.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {number} n
 * @param {number} d
 * @returns {Float32Array}
 */
export function exampleLatent(rng, n, d) {
  const centres = Float32Array.from({ length: 5 * d }, () => rng.unit() * 12);
  const latent = new Float32Array(n * d);
  for (let i = 0; i < n; i++) {
    const centre = rng.below(5) * d;
    for (let t = 0; t < d; t++) latent[i * d + t] = centres[centre + t] + rng.unit() + rng.unit() - 1;
  }
  return latent;
}

/**
 * A small latent of `references` rows and `queries` rows after them, for an
 * example of a search with queries: the rows around a few centres
 * (`exampleLatent`), every fifth query row a copy of a reference row (a query
 * equal to a cell, whose nearest is that cell at no distance), the first
 * reference row and the second query row not finite.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {number} references
 * @param {number} queries
 * @param {number} d
 * @returns {Float32Array}
 */
export function exampleQueries(rng, references, queries, d) {
  const latent = exampleLatent(rng, references + queries, d);
  if (references > 0) latent[0] = NaN;
  if (references > 1) {
    for (let q = 0; q < queries; q += 5) {
      const from = (1 + rng.below(references - 1)) * d;
      latent.copyWithin((references + q) * d, from, from + d);
    }
  }
  if (queries > 1) latent[(references + 1) * d] = Infinity;
  return latent;
}

/**
 * The phase that flags the rows whose values are all finite; a call answers
 * how many there are. The approximate search starts with it too.
 */
export const FINITE_PHASE = Object.freeze({
  units: S => S.rowUnits,
  scratch: [],
  writes: (S, a, u, P, into) => into.write('finite', unitRowFirst(S, u), unitRowEnd(S, u)),
  sends: (S, b) => b.finite,
  partial: 1,
  run(c, u) {
    c.part[0] = c.x.finite_rows(c.at.latent, c.S.d, unitRowFirst(c.S, u), unitRowEnd(c.S, u), c.at.finite);
  },
});

/** The first row unit `u` of the search searches, counted from its first searched row. @param {{searchUnit: number}} S @param {number} u */
const searchRowFirst = (S, u) => u * S.searchUnit;

/** Past the last row unit `u` of the search searches (`searchRowFirst`). @param {{searched: number, searchUnit: number}} S @param {number} u */
const searchRowEnd = (S, u) => Math.min(S.searched, (u + 1) * S.searchUnit);

export const NEIGHBOR_EXACT = defineProgram({
  id: 'neighbor-exact',
  wasm: true,

  shape(params, lengths) {
    const { d, k } = params;
    for (const [name, value] of /** @type {const} */ ([['d', d], ['k', k]])) {
      if (!Number.isSafeInteger(value) || value < 1) refuse(`${name} is ${String(value)}, not a whole number of 1 or more.`);
    }
    if (lengths.latent % d !== 0) refuse(`the latent holds ${formatCountOf(lengths.latent, 'value')}, which is no whole number of rows of ${d}.`);
    const n = lengths.latent / d;
    const { queries = 0 } = params;
    if (!Number.isSafeInteger(queries) || queries < 0 || queries > n) refuse(`queries is ${String(queries)}, not a whole number of the latent's rows (${n}).`);
    const rowUnit = rowUnitOf(n);
    // The rows searched (every row, or the queries) and the rows they are searched among (every row, or the reference).
    const searched = queries > 0 ? queries : n;
    const searchUnit = rowUnitOf(searched);
    return { n, d, k, rowUnit, rowUnits: Math.ceil(n / rowUnit), queries, q0: n - queries, searched, searchUnit, searchUnits: Math.ceil(searched / searchUnit) };
  },

  buffers: S => ({
    latent: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
    finite: { type: 'u8', length: S.n, role: 'state' },
    knnIndices: { type: 'i32', length: S.searched * S.k, role: 'output', row: S.k },
    knnDistances: { type: 'f32', length: S.searched * S.k, role: 'output', row: S.k },
    // A unit's rows as they fill: an output is written once, never read.
    rowsI: { type: 'i32', length: S.searchUnit * S.k, role: 'scratch' },
    rowsD: { type: 'f32', length: S.searchUnit * S.k, role: 'scratch' },
    count: { type: 'i32', length: S.searchUnit, role: 'scratch' },
    head: { type: 'f32', length: EXACT_BLOCK, role: 'scratch' },
  }),

  phases: {
    finite: FINITE_PHASE,

    // The rows of a unit (of every row, or of the queries) against every row (or the reference), a stretch of rows a
    // kernel call. Answers the finite query rows, where there are queries.
    search: {
      units: S => S.searchUnits,
      scratch: ['count', 'head', 'rowsD', 'rowsI'],
      sends: (S, b) => b.knnIndices + b.knnDistances,
      weight: (S, a, u) => searchRowEnd(S, u) - searchRowFirst(S, u),
      writes: (S, a, u, P, into) => {
        into.write('knnIndices', searchRowFirst(S, u) * S.k, searchRowEnd(S, u) * S.k);
        into.write('knnDistances', searchRowFirst(S, u) * S.k, searchRowEnd(S, u) * S.k);
      },
      partial: 1,
      // A stretch of rows a step (a kernel call), and the unit's rows to the outputs after the last.
      run(c, u) {
        const { d, k } = c.S;
        const { count, rowsI, rowsD, knnIndices, knnDistances, finite } = c.v;
        const from = searchRowFirst(c.S, u);
        const queries = searchRowEnd(c.S, u) - from;
        // The latent's row of the unit's first, and the end of the rows it is searched among.
        const row = c.S.queries > 0 ? c.S.q0 + from : from;
        const among = c.S.queries > 0 ? c.S.q0 : c.S.n;
        if (c.step === 0) count.fill(0, 0, queries);
        const stretch = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / queries / EXACT_BLOCK) * EXACT_BLOCK);
        const none = nonePointer(c.at.latent);
        const j0 = c.step * stretch;
        c.x.exact_rows(
          c.at.latent, d, k, none, c.at.finite, none, row, queries, j0, Math.min(among, j0 + stretch),
          none, c.at.rowsI, c.at.rowsD, 0, c.at.count, c.at.head
        );
        if (j0 + stretch < among) return AGAIN;
        if (c.S.queries > 0) for (let t = 0; t < queries; t++) c.part[0] += finite[row + t];
        for (let t = 0; t < queries; t++) {
          const held = count[t];
          const out = (from + t) * k;
          // Entry by entry: a view of each row would be made a row.
          for (let e = 0; e < held; e++) {
            knnIndices[out + e] = rowsI[t * k + e];
            knnDistances[out + e] = rowsD[t * k + e];
          }
          knnIndices.fill(-1, out + held, out + k);
          knnDistances.fill(Infinity, out + held, out + k);
        }
        return undefined;
      },
    },
  },

  *plan(S) {
    const m = (yield ['finite'])[0];
    const queriesFinite = (yield ['search'])[0];
    if (S.queries > 0) {
      const references = m - queriesFinite;
      return {
        summary: {
          cells: queriesFinite, nonFinite: S.queries - queriesFinite, references, referencesNonFinite: S.q0 - references, rounds: 0,
          evaluations: queriesFinite * references, recallMean: 1, recallP1: 1, recallSampled: 0, distanceRatioMean: 1, distanceRatioMost: 1,
        },
      };
    }
    // Exact by construction: its recall and its distance ratio are 1 and no cell needs sampling.
    return {
      summary: {
        cells: m, nonFinite: S.n - m, rounds: 0, evaluations: m * Math.max(0, m - 1),
        recallMean: 1, recallP1: 1, recallSampled: 0, distanceRatioMean: 1, distanceRatioMost: 1,
      },
    };
  },

  work: S => [{ phase: 'finite', count: S.n * S.d, calls: 1 }, { phase: 'search', count: S.searched * (S.queries > 0 ? S.q0 : S.n) * S.d, calls: 1 }],


  // One worker's nanoseconds for one count, as the slowest engine ran it (measured: developer doc 40, the neighbor search); the few
  // cells it searches cross threads in no time on either transport.
  rates: {
    shared: { finite: 3.3, search: 0.29 },
    handed: { finite: 4.2, search: 0.29 },
  },

  examples: [
    {
      name: 'clusters, duplicate cells, rows that are not finite',
      params: { d: 13, k: 6 },
      inputs: rng => {
        const latent = exampleLatent(rng, 600, 13);
        for (let copy = 0; copy < 12; copy++) latent.copyWithin((30 + 40 * copy) * 13, 0, 13);
        latent[77 * 13 + 12] = NaN;
        latent[599 * 13] = -Infinity;
        return { latent };
      },
    },
    {
      name: 'two dimensions',
      params: { d: 2, k: 4 },
      inputs: rng => ({ latent: exampleLatent(rng, 260, 2) }),
    },
    {
      name: 'fewer cells than neighbours',
      params: { d: 3, k: 8 },
      inputs: rng => ({ latent: exampleLatent(rng, 5, 3) }),
    },
    {
      name: 'queries against a reference: copies of its cells, rows that are not finite',
      params: { d: 13, k: 6, queries: 230 },
      inputs: rng => ({ latent: exampleQueries(rng, 370, 230, 13) }),
    },
    {
      name: 'queries against fewer reference cells than neighbours',
      params: { d: 3, k: 8, queries: 12 },
      inputs: rng => ({ latent: exampleQueries(rng, 5, 12, 3) }),
    },
    {
      name: 'queries and no reference cell',
      params: { d: 4, k: 3, queries: 6 },
      inputs: rng => ({ latent: exampleQueries(rng, 0, 6, 4) }),
    },
    {
      name: 'one cell',
      params: { d: 4, k: 3 },
      inputs: rng => ({ latent: exampleLatent(rng, 1, 4) }),
    },
    {
      name: 'no cell',
      params: { d: 4, k: 3 },
      inputs: () => ({ latent: new Float32Array(0) }),
    },
  ],
});
