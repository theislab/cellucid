/**
 * @fileoverview Which types lie beside which: the edges of a graph counted
 * by the types of the two cells they join, against what chance makes of
 * them when the types of each section are dealt out again among its cells
 * (squidpy's `gr.nhood_enrichment`, whose shuffles this replaces by the
 * mean and the variance over all of them).
 *
 * The graph is directed (`indptr`, `indices`; its weights are not read): an
 * entry `i → j` is one edge from `i`'s type to `j`'s. An edge counts where
 * both its cells have a type and are in the same section, so a section is a
 * world of its own: its edges, its cells of each type.
 *
 * Over every way of dealing the types of a section's `n` cells out again,
 * the number of edges from `a` to `b` has the mean and the second moment of
 * a join count (Moran 1948). With `n_a` and `n_b` of the types, `S0` the
 * edges, `B` those that are returned (`j → i` is one too), the pairs of
 * edges that share a start `C1 = Σ out² − S0`, an end `C2 = Σ in² − S0`, or
 * the end of one with the start of the other `D = 2(Σ out·in − B)`, and the
 * pairs of edges that share no cell `R = S0² − (S0 + B + C1 + C2 + D)`,
 * each a probability: that two, three or four cells drawn have the types
 * asked. Two sections are dealt out apart, so their means and their
 * variances add.
 *
 * Every sum but the last ones is of whole numbers, and those are taken in
 * the order of the sections, so any number of workers gives the same bytes.
 *
 * Inputs: `labels` (i32, a cell's type, −1 for none), `codes` and `within`
 * (its section, as `./section-grid.js` numbers one; both empty for one
 * section, `codes` 0), and the graph's pattern. Params: `types`, `codes`,
 * `withins`. Outputs, `types × types` in rows of the type an edge starts
 * from: `count`, `mean`, `sd`, `zscore` (`(count − mean)/sd`; NaN where
 * chance leaves no choice) and `log2` (`log2(count/mean)`; −Infinity where
 * no edge was seen and some was expected, NaN where none was expected); and
 * `cells`, those of each type that are counted. Summary: `labeled` (cells),
 * `edges` (counted), `across` (edges between sections, left out),
 * `sections` and `present` (those and the types with a cell).
 *
 * Refuses, with the facts a sentence needs (`../refusal.js`): `one-type`
 * (`cells` counted, their `types`: one or none) and `no-typed-edge`
 * (`cells`, their `sections`, the edges `across` them).
 *
 * @module numerics/programs/edge-types
 */

import { formatCountOf } from '../../utils/format-units.js';
import { log2 } from '../det-math.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { entryAt, patternBuffers, patternShapeOf } from './graph-input.js';
import { sectionOf } from './section-grid.js';

/** The most ranges of rows whose counts are kept apart, and how many counts they hold together at most a cell: a cut of the data, not of the workers. */
const TALLIES = 64;
const COUNTS_A_CELL = 4;

/** The ranges of columns the edges into each cell are counted by, each in a walk of every edge. */
const COLUMN_UNITS = 8;

/** The numbers of a section: its cells, its edges, those returned, and the sums of out², in² and out·in over its cells. */
const SUMS = 6;

/** The share of a second moment below which a variance is what rounding leaves of none. */
const NO_VARIANCE = 2 ** -40;

/** The first row of tally `u`. */
const tallyFirst = (S, u) => Math.min(S.n, u * S.rowsATally);

/** The first cell of column range `u`. */
const columnFirst = (S, u) => Math.floor((u * S.n) / COLUMN_UNITS);

/** A product of counts over one of draws without replacement; none where there are fewer cells than are drawn. */
const chance = (ways, draws) => (draws > 0 ? ways / draws : 0);

export const EDGE_TYPES = defineProgram({
  id: 'edge-types',
  wasm: false,

  shape(params, lengths) {
    const refuse = (code, words) => {
      throw Object.assign(new RangeError(`Program 'edge-types': ${words}`), { code });
    };
    const { types, codes, withins } = params;
    for (const [name, value, least] of /** @type {Array<[string, number, number]>} */ ([['types', types, 0], ['codes', codes, 0], ['withins', withins, 1]])) {
      if (!Number.isSafeInteger(value) || value < least) refuse('edge-types-categories', `${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    const { n, entriesMost } = patternShapeOf('edge-types', lengths);
    const counted = lengths.within > 0 ? 1 : 0;
    for (const [name, length] of /** @type {Array<[string, number]>} */ ([['labels', n], ['codes', codes > 0 ? n : 0], ['within', counted * n]])) {
      if (lengths[name] !== length) refuse('edge-types-length', `${name} holds ${formatCountOf(lengths[name], 'code')}, not ${length}.`);
    }
    const pairs = types * types;
    const tallies = Math.max(1, Math.min(TALLIES, Math.floor((COUNTS_A_CELL * n) / Math.max(1, pairs))));
    return {
      n, entriesMost, types, pairs, codes, withins, counted,
      sectioned: codes > 0 ? 1 : 0,
      sections: codes > 0 ? codes * withins : 1,
      tallies,
      rowsATally: Math.max(1, Math.ceil(n / tallies)),
    };
  },

  buffers: S => ({
    labels: { type: 'i32', length: S.n, role: 'input' },
    codes: { type: 'i32', length: S.sectioned * S.n, role: 'input' },
    within: { type: 'i32', length: S.counted * S.n, role: 'input' },
    ...patternBuffers(S),
    // The section of each cell that has a type and one, −1 of any other.
    section: { type: 'i32', length: S.n, role: 'state' },
    // Each cell's edges out, those of them returned, and its edges in.
    out: { type: 'i32', length: S.n, role: 'state' },
    returned: { type: 'i32', length: S.n, role: 'state' },
    into: { type: 'i32', length: S.n, role: 'state' },
    tally: { type: 'f64', length: S.tallies * S.pairs, role: 'state' },
    // By section: `SUMS`, and its cells of each type.
    sums: { type: 'f64', length: S.sections * SUMS, role: 'state' },
    sized: { type: 'f64', length: S.sections * S.types, role: 'state' },
    counts: { type: 'f64', length: S.pairs, role: 'state' },
    count: { type: 'i32', length: S.pairs, role: 'output' },
    mean: { type: 'f64', length: S.pairs, role: 'output' },
    sd: { type: 'f64', length: S.pairs, role: 'output' },
    zscore: { type: 'f64', length: S.pairs, role: 'output' },
    log2: { type: 'f64', length: S.pairs, role: 'output' },
    cells: { type: 'i32', length: S.types, role: 'output' },
  }),

  phases: {
    place: {
      units: S => S.tallies,
      scratch: [],
      sends: (S, b) => b.section,
      writes: (S, a, u, P, into) => into.write('section', tallyFirst(S, u), tallyFirst(S, u + 1)),
      run(c, u) {
        const { S, v } = c;
        const { labels, codes, within, section } = v;
        for (let i = tallyFirst(S, u), end = tallyFirst(S, u + 1); i < end; i++) {
          const label = labels[i];
          section[i] = label < 0 || label >= S.types ? -1 : S.sectioned === 0 ? 0 : sectionOf(S, codes, within, i);
        }
      },
    },

    // The edges out of a range of cells, by the types they join. Answers those between sections.
    tally: {
      units: S => S.tallies,
      scratch: [],
      sends: (S, b) => b.tally + b.out + b.returned,
      writes(S, a, u, P, into) {
        into.write('tally', u * S.pairs, (u + 1) * S.pairs);
        into.write('out', tallyFirst(S, u), tallyFirst(S, u + 1));
        into.write('returned', tallyFirst(S, u), tallyFirst(S, u + 1));
      },
      partial: 1,
      run(c, u) {
        const { S, v, part } = c;
        const { labels, section, indptr, indices, tally, out, returned } = v;
        const { types } = S;
        const from = u * S.pairs;
        tally.fill(0, from, from + S.pairs);
        for (let i = tallyFirst(S, u), end = tallyFirst(S, u + 1); i < end; i++) {
          const s = section[i];
          let edges = 0;
          let back = 0;
          if (s >= 0) {
            const row = from + labels[i] * types;
            for (let e = indptr[i], last = indptr[i + 1]; e < last; e++) {
              const j = indices[e];
              if (j === i || section[j] < 0) continue;
              if (section[j] !== s) {
                part[0]++;
                continue;
              }
              tally[row + labels[j]]++;
              edges++;
              if (entryAt(indptr, indices, j, i) >= 0) back++;
            }
          }
          out[i] = edges;
          returned[i] = back;
        }
      },
    },

    // The edges into each cell of a range, in a walk of every edge.
    arrive: {
      units: () => COLUMN_UNITS,
      scratch: [],
      sends: (S, b) => b.into,
      writes: (S, a, u, P, into) => into.write('into', columnFirst(S, u), columnFirst(S, u + 1)),
      run(c, u) {
        const { S, v } = c;
        const { section, indptr, indices, into } = v;
        const first = columnFirst(S, u);
        const last = columnFirst(S, u + 1);
        into.fill(0, first, last);
        for (let i = 0; i < S.n; i++) {
          const s = section[i];
          if (s < 0) continue;
          for (let e = indptr[i], end = indptr[i + 1]; e < end; e++) {
            const j = indices[e];
            if (j >= first && j < last && section[j] === s && j !== i) into[j]++;
          }
        }
      },
    },

    // The counts of every range together, and each section's sums. Answers the cells, the edges, and the sections and the types with a cell.
    together: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.counts + b.sums + b.sized + b.cells,
      writes(S, a, u, P, into) {
        into.write('counts', 0, S.pairs);
        into.write('sums', 0, S.sections * SUMS);
        into.write('sized', 0, S.sections * S.types);
        into.write('cells', 0, S.types);
      },
      partial: 4,
      run(c) {
        const { S, v, part } = c;
        const { labels, section, out, returned, into, tally, sums, sized, counts, cells } = v;
        counts.fill(0);
        for (let u = 0, at = 0; u < S.tallies; u++) for (let pair = 0; pair < S.pairs; pair++, at++) counts[pair] += tally[at];
        sums.fill(0);
        sized.fill(0);
        cells.fill(0);
        for (let i = 0; i < S.n; i++) {
          const s = section[i];
          if (s < 0) continue;
          const at = s * SUMS;
          sums[at]++;
          sums[at + 1] += out[i];
          sums[at + 2] += returned[i];
          sums[at + 3] += out[i] * out[i];
          sums[at + 4] += into[i] * into[i];
          sums[at + 5] += out[i] * into[i];
          sized[s * S.types + labels[i]]++;
          cells[labels[i]]++;
        }
        for (let s = 0; s < S.sections; s++) {
          part[0] += sums[s * SUMS];
          part[1] += sums[s * SUMS + 1];
          if (sums[s * SUMS] > 0) part[2]++;
        }
        for (let type = 0; type < S.types; type++) if (cells[type] > 0) part[3]++;
      },
    },

    // Each pair of types against chance, a type's row a unit.
    compare: {
      units: S => S.types,
      scratch: [],
      sends: (S, b) => b.count + b.mean + b.sd + b.zscore + b.log2,
      writes(S, a, u, P, into) {
        const from = u * S.types;
        const to = from + S.types;
        into.write('count', from, to);
        into.write('mean', from, to);
        into.write('sd', from, to);
        into.write('zscore', from, to);
        into.write('log2', from, to);
      },
      run(c, a) {
        const { S, v } = c;
        const { sums, sized, counts, count, mean, sd, zscore, log2: ratio } = v;
        const { types } = S;
        for (let b = 0; b < types; b++) {
          let means = 0;
          let variances = 0;
          for (let s = 0; s < S.sections; s++) {
            const ofA = sized[s * types + a];
            const ofB = sized[s * types + b];
            const at = s * SUMS;
            const edges = sums[at + 1];
            if (ofA === 0 || ofB === 0 || edges === 0) continue;
            const cells = sums[at];
            const back = sums[at + 2];
            const starts = sums[at + 3] - edges;
            const ends = sums[at + 4] - edges;
            const chained = 2 * (sums[at + 5] - back);
            const apart = edges * edges - (edges + back + starts + ends + chained);
            const two = cells * (cells - 1);
            const three = two * (cells - 2);
            const four = three * (cells - 3);
            let one;
            let second;
            if (a === b) {
              const pair = ofA * (ofA - 1);
              const triple = pair * (ofA - 2);
              one = edges * chance(pair, two);
              second = (edges + back) * chance(pair, two) + (starts + ends + chained) * chance(triple, three) + apart * chance(triple * (ofA - 3), four);
            } else {
              const pair = ofA * ofB;
              one = edges * chance(pair, two);
              second = edges * chance(pair, two) + starts * chance(pair * (ofB - 1), three) + ends * chance(pair * (ofA - 1), three)
                + apart * chance(pair * (ofA - 1) * (ofB - 1), four);
            }
            const variance = second - one * one;
            means += one;
            if (variance > NO_VARIANCE * second) variances += variance;
          }
          const at = a * types + b;
          const deviation = Math.sqrt(variances);
          count[at] = counts[at];
          mean[at] = means;
          sd[at] = deviation;
          zscore[at] = deviation > 0 ? (counts[at] - means) / deviation : NaN;
          ratio[at] = means > 0 ? (counts[at] > 0 ? log2(counts[at] / means) : -Infinity) : NaN;
        }
      },
    },
  },

  *plan() {
    yield ['place'];
    const [across] = yield ['tally'];
    yield ['arrive'];
    const [labeled, edges, sections, present] = yield ['together'];
    if (present < 2) throw new KernelRefusal('one-type', { cells: labeled, types: present });
    if (edges === 0) throw new KernelRefusal('no-typed-edge', { cells: labeled, sections, across });
    yield ['compare'];
    return { summary: { labeled, edges, across, sections, present } };
  },

  work: S => [
    { phase: 'place', count: S.n, calls: 1 },
    { phase: 'tally', count: S.n + S.entriesMost + S.tallies * S.pairs, calls: 1 },
    { phase: 'arrive', count: COLUMN_UNITS * (S.n + S.entriesMost), calls: 1 },
    { phase: 'together', count: S.n + S.tallies * S.pairs + S.sections * (SUMS + S.types), calls: 1 },
    { phase: 'compare', count: S.pairs * S.sections, calls: 1 },
  ],

  rates: {
    shared: { place: 4, tally: 30, arrive: 1.5, together: 10, compare: 15 },
    handed: { place: 6, tally: 30, arrive: 1.5, together: 10, compare: 15 },
  },

  examples: [
    {
      name: 'six types in sections of three donors, cells of no type and of no section, an edge between sections',
      params: { types: 6, codes: 3, withins: 3 },
      inputs: rng => exampleEdges(rng, { n: 900, types: 6, codes: 3, withins: 3, degree: 5, spare: 7 }),
    },
    {
      name: 'one section, more types than cells',
      params: { types: 60, codes: 0, withins: 1 },
      inputs: rng => exampleEdges(rng, { n: 40, types: 60, codes: 0, withins: 1, degree: 3 }),
    },
    {
      name: 'types and sections with no cell, sections of a cell or two',
      params: { types: 9, codes: 90, withins: 1 },
      inputs: rng => exampleEdges(rng, { n: 160, types: 7, codes: 80, withins: 1, degree: 4 }),
    },
  ],
});

/**
 * Cells of planted types in sections and a directed graph over them, for an
 * example: each cell joined to up to `degree` others, most of its own
 * section, columns ascending; every 17th cell of no type, every 19th of no
 * section; `spare` more elements after the entries, holding what no graph
 * has.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{n: number, types: number, codes: number, withins: number, degree: number, spare?: number}} of
 */
export function exampleEdges(rng, { n, types, codes, withins, degree, spare = 0 }) {
  const labels = Int32Array.from({ length: n }, (_, cell) => (cell % 17 === 16 ? -1 : rng.below(types)));
  const code = Int32Array.from({ length: codes > 0 ? n : 0 }, (_, cell) => (cell % 19 === 18 ? -1 : rng.below(codes)));
  const within = Int32Array.from({ length: codes > 0 && withins > 1 ? n : 0 }, () => rng.below(withins));
  const S = { codes, withins, counted: withins > 1 ? 1 : 0 };
  const sectionAt = cell => (codes === 0 ? 0 : sectionOf(S, code, within, cell));
  const mates = new Map();
  for (let cell = 0; cell < n; cell++) {
    const of = sectionAt(cell);
    if (!mates.has(of)) mates.set(of, []);
    mates.get(of).push(cell);
  }
  const indptr = new Int32Array(n + 1);
  const columns = [];
  for (let cell = 0; cell < n; cell++) {
    const own = mates.get(sectionAt(cell));
    const row = new Set();
    for (let edge = 0; edge < degree; edge++) {
      const j = rng.below(25) === 0 ? rng.below(n) : own[rng.below(own.length)];
      if (j !== cell) row.add(j);
    }
    columns.push(...[...row].sort((a, b) => a - b));
    indptr[cell + 1] = columns.length;
  }
  const indices = Int32Array.from({ length: columns.length + spare }, (_, at) => columns[at] ?? n + 5);
  return { labels, codes: code, within, indptr, indices };
}
