/**
 * @fileoverview The root of a trajectory: a cell named outright, or the
 * earliest cell of a category of a labeling, found on a diffusion map
 * (`../trajectory-rules.js` holds the rule).
 *
 * What the root is found from, one row a scope row: the labeling's codes
 * (`codes`, −1 for a cell of no category) and the category (`category`, a
 * code); each cell's connected part of the graph (`label`, −1 for a cell
 * with no edge: `graph-order.js`); a diffusion map (`diffmap`, `width`
 * components a row) with its eigenvalues (`evals`). Where a cell is named
 * (`cell`, a scope row; −1 for the earliest), it is the root and nothing
 * is read.
 *
 * The earliest cell, in three calls and a fourth where the rule needs it:
 *
 * 1. `rootSegment` (one unit): the connected part that holds the most cells
 *    of the category (equal counts: the part of the smaller label, the
 *    larger part), and on it the first diffusion component, the first
 *    column whose eigenvalue is no part's own 1
 *    (`isDiffusionEigenvalue`) and whose values differ among the part's
 *    cells. A column of another part's (0 on this one, in a map whose parts
 *    are solved apart) or of a mixed stationary vector is passed over so.
 * 2. `rootExtremes` (row units): over the part's cells with a number in
 *    that column, the category's smallest and largest values with their
 *    rows and their sum and count, and the other cells' sum and count,
 *    merged in unit order (the smaller row on equal values).
 * 3. `rootMedian` (one unit), only when the part holds no other cell: the
 *    category's median on the component.
 * 4. The side (`earliestIsSmallest`) gives the root.
 *
 * Where the category has cells but none with an edge, or the part's map
 * holds no component that varies on it, its first cell (by scope row) is
 * the root: no rule of a component can place it, and the pseudotime from
 * it says how little it reaches.
 *
 * The phases and the calls are this module's, said once: a program that
 * reads the root it finds spreads them into its own (`ROOT_PHASES`,
 * `rootBuffers`, `chooseRoot`), as the diffusion pseudotime does, which
 * reads the same map without a second copy of it. `ROOT_OF_CATEGORY` is the
 * root alone, an output a later step of a chain reads.
 *
 * @module numerics/programs/root-of-category
 */

import { formatCountOf } from '../../utils/format-units.js';
import { medianInPlace } from '../order-stats.js';
import { defineProgram } from '../program.js';
import { earliestIsSmallest, isDiffusionEigenvalue } from '../trajectory-rules.js';

/** Scope rows of a unit of a row call: a scheduling choice and the order of the sums merged, the same on any workers. */
export const ROOT_UNIT = 4096;

/** How the root was found (a summary number). */
export const ROOT_RULES = Object.freeze({ picked: 0, earliest: 1, first: 2 });

/** The numbers `rootExtremes` hands back a unit, and merges to. */
const EXTREMES = 8;

/** The first scope row of unit `u` of a row call. @param {number} u */
const rowFirst = u => u * ROOT_UNIT;

/** Past the last scope row of unit `u` of a row call. @param {{n: number}} S @param {number} u */
const rowEnd = (S, u) => Math.min(S.n, (u + 1) * ROOT_UNIT);

/**
 * The integers of a run that finds a root, checked against the inputs it
 * is handed: `n` cells, `width` components a row of the map, the
 * `category` and the `cell`, and the units of a row call.
 *
 * @param {string} id - The program's, for its refusals
 * @param {{category: number, cell: number, width: number}} params
 * @param {Record<string, number>} lengths
 * @returns {{n: number, width: number, category: number, cell: number, rowUnits: number}}
 */
export function rootShapeOf(id, params, lengths) {
  const refuse = (code, words) => {
    throw Object.assign(new RangeError(`Program '${id}': ${words}`), { code });
  };
  const { category, cell, width } = params;
  if (!Number.isSafeInteger(width) || width < 1) refuse('root-of-category-width', `width is the components a row of the map holds, 1 or more, not ${String(width)}.`);
  const n = lengths.label;
  if (lengths.codes !== n) refuse('root-of-category-codes-length', `the labeling holds ${formatCountOf(lengths.codes, 'code')}, and the graph's parts are of ${formatCountOf(n, 'cell')}.`);
  if (lengths.diffmap !== n * width) refuse('root-of-category-diffmap-length', `the diffusion map holds ${formatCountOf(lengths.diffmap, 'value')}: ${formatCountOf(n, 'row')} of ${width} were expected.`);
  if (lengths.evals !== width) refuse('root-of-category-evals-length', `the eigenvalues are ${lengths.evals}, one a component of the map's ${width}.`);
  if (!Number.isSafeInteger(category) || category < -1) refuse('root-of-category-category', `category is a code of the labeling, or −1 where none is placed yet, not ${String(category)}.`);
  if (!Number.isSafeInteger(cell) || cell < -1 || cell >= Math.max(n, 1)) refuse('root-of-category-cell', `cell is a scope row below ${n}, or −1 for the earliest cell of the category, not ${String(cell)}.`);
  return { n, width, category, cell, rowUnits: Math.max(1, Math.ceil(n / ROOT_UNIT)) };
}

/**
 * The buffers the root's calls read and use: the inputs, and the scratch
 * of the one-unit calls (a count a connected part; the category's values).
 *
 * @param {{n: number, width: number}} S
 */
export function rootBuffers(S) {
  return {
    codes: { type: 'i32', length: S.n, role: 'input' },
    label: { type: 'i32', length: S.n, role: 'input' },
    diffmap: { type: 'f32', length: S.n * S.width, role: 'input', row: S.width },
    evals: { type: 'f64', length: S.width, role: 'input' },
    perSegment: { type: 'i32', length: S.n, role: 'scratch' },
    categoryValues: { type: 'f64', length: S.n, role: 'scratch' },
  };
}

/** A call that writes nothing: it answers its numbers alone. */
const writesNothing = () => {};
const sendsNothing = () => 0;

/** The calls that find the earliest cell (module overview); a program spreads them into its phases. */
export const ROOT_PHASES = Object.freeze({
  rootSegment: {
    units: () => 1,
    scratch: ['perSegment'],
    sends: sendsNothing,
    writes: writesNothing,
    // The part, its component, the category's cells, the root where no rule of a component places one.
    partial: 4,
    run(c) {
      const { n, width, category } = c.S;
      const { codes, label, diffmap, evals, perSegment } = c.v;
      perSegment.fill(0);
      let candidates = 0;
      let firstAny = -1;
      let segment = -1;
      let most = 0;
      for (let i = 0; i < n; i++) {
        if (codes[i] !== category) continue;
        candidates++;
        if (firstAny < 0) firstAny = i;
        const part = label[i];
        if (part < 0) continue;
        const count = ++perSegment[part];
        if (count > most || (count === most && part < segment)) {
          segment = part;
          most = count;
        }
      }
      let first = firstAny;
      let column = -1;
      if (segment >= 0) {
        for (let i = 0; i < n; i++) {
          if (codes[i] === category && label[i] === segment) {
            first = i;
            break;
          }
        }
        for (let j = 0; j < width && column < 0; j++) {
          if (!isDiffusionEigenvalue(evals[j])) continue;
          let seen = NaN;
          for (let i = 0; i < n; i++) {
            if (label[i] !== segment) continue;
            const x = diffmap[i * width + j];
            if (!(x - x === 0)) continue;
            if (seen !== seen) seen = x;
            else if (x !== seen) {
              column = j;
              break;
            }
          }
        }
      }
      c.part[0] = segment;
      c.part[1] = column;
      c.part[2] = candidates;
      c.part[3] = first;
    },
  },

  rootExtremes: {
    units: S => S.rowUnits,
    scratch: [],
    sends: sendsNothing,
    writes: writesNothing,
    partial: EXTREMES,
    merged: EXTREMES,
    // a: the part, the component.
    run(c, u, a) {
      const { width, category } = c.S;
      const { codes, label, diffmap } = c.v;
      const segment = a[0];
      const column = a[1];
      let smallest = 0;
      let smallestAt = -1;
      let largest = 0;
      let largestAt = -1;
      let categorySum = 0;
      let categoryCount = 0;
      let restSum = 0;
      let restCount = 0;
      for (let i = rowFirst(u), end = rowEnd(c.S, u); i < end; i++) {
        if (label[i] !== segment) continue;
        const x = diffmap[i * width + column];
        if (!(x - x === 0)) continue;
        if (codes[i] === category) {
          // In ascending rows, a strict comparison keeps the smaller row of equal values.
          if (categoryCount === 0 || x < smallest) {
            smallest = x;
            smallestAt = i;
          }
          if (categoryCount === 0 || x > largest) {
            largest = x;
            largestAt = i;
          }
          categorySum += x;
          categoryCount++;
        } else {
          restSum += x;
          restCount++;
        }
      }
      c.part[0] = smallest;
      c.part[1] = smallestAt;
      c.part[2] = largest;
      c.part[3] = largestAt;
      c.part[4] = categorySum;
      c.part[5] = categoryCount;
      c.part[6] = restSum;
      c.part[7] = restCount;
    },
    // In unit order, so ascending rows: an equal extreme keeps the earlier unit's (the smaller row); sums in unit order.
    merge(parts, units, out) {
      out[1] = -1;
      out[3] = -1;
      for (let u = 0; u < units; u++) {
        const at = u * EXTREMES;
        if (parts[at + 5] > 0) {
          if (out[5] === 0 || parts[at] < out[0]) {
            out[0] = parts[at];
            out[1] = parts[at + 1];
          }
          if (out[5] === 0 || parts[at + 2] > out[2]) {
            out[2] = parts[at + 2];
            out[3] = parts[at + 3];
          }
          out[4] += parts[at + 4];
          out[5] += parts[at + 5];
        }
        out[6] += parts[at + 6];
        out[7] += parts[at + 7];
      }
    },
  },

  rootMedian: {
    units: () => 1,
    scratch: ['categoryValues'],
    sends: sendsNothing,
    writes: writesNothing,
    partial: 1,
    // a: the part, the component.
    run(c, u, a) {
      const { n, width, category } = c.S;
      const { codes, label, diffmap, categoryValues } = c.v;
      const segment = a[0];
      const column = a[1];
      let count = 0;
      for (let i = 0; i < n; i++) {
        if (codes[i] !== category || label[i] !== segment) continue;
        const x = diffmap[i * width + column];
        if (x - x === 0) categoryValues[count++] = x;
      }
      c.part[0] = medianInPlace(categoryValues, count);
    },
  },
});

/**
 * The calls that find a run's root, for a program's plan to delegate to
 * (`yield* chooseRoot(S)`): the root's scope row, how it was found
 * (`ROOT_RULES`), the component it was found on (−1: none read) and the
 * category's cells (−1: not counted, for a cell named outright).
 *
 * @param {{n: number, category: number, cell: number}} S
 * @returns {Generator<Array<string|number>, {root: number, rule: number, column: number, candidates: number}, Float64Array>}
 */
export function* chooseRoot(S) {
  if (S.cell >= 0) return { root: S.cell, rule: ROOT_RULES.picked, column: -1, candidates: -1 };
  const found = yield ['rootSegment'];
  const segment = found[0];
  const column = found[1];
  const candidates = found[2];
  const first = found[3];
  if (candidates === 0) throw Object.assign(new RangeError(`No cell of the category (code ${S.category}) is among the ${formatCountOf(S.n, 'cell')} the root is found on.`), { code: 'root-of-category-no-cell' });
  if (segment < 0 || column < 0) return { root: first, rule: ROOT_RULES.first, column, candidates };
  const extremes = yield ['rootExtremes', segment, column];
  const smallest = extremes[0];
  const smallestAt = extremes[1];
  const largest = extremes[2];
  const largestAt = extremes[3];
  const categorySum = extremes[4];
  const categoryCount = extremes[5];
  const restSum = extremes[6];
  const restCount = extremes[7];
  if (categoryCount === 0) return { root: first, rule: ROOT_RULES.first, column, candidates };
  let median = NaN;
  if (restCount === 0) {
    const middle = yield ['rootMedian', segment, column];
    median = middle[0];
  }
  const root = earliestIsSmallest(categorySum, categoryCount, restSum, restCount, smallest, largest, median) ? smallestAt : largestAt;
  return { root, rule: ROOT_RULES.earliest, column, candidates };
}

/** What the root's calls cost, in the counts their rates are of: a pass over the cells each, the part's scan a column. */
export function rootWork(S) {
  // A root a person picked is found by none of them.
  const found = S.cell >= 0 ? 0 : 1;
  return [
    { phase: 'rootSegment', count: found * 2 * S.n, calls: found },
    { phase: 'rootExtremes', count: found * S.n, calls: found },
    { phase: 'rootMedian', count: found * S.n, calls: found },
  ];

}

/**
 * One worker's nanoseconds for one count of each of the root's calls, as
 * one of a gang of every worker the pool runs takes it, for a price before
 * this machine has run them: measured in one thread on Pancreas and Suo
 * (developer doc 40, the trajectory's numerics). Its calls read the same
 * arrays on either transport.
 */
export const ROOT_RATES = Object.freeze({ rootSegment: 4, rootExtremes: 4, rootMedian: 12 });

/**
 * A planted diffusion map for an example: `n` cells on a line in one
 * connected part (its first component the place on the line, with noise),
 * `apart` cells in a second part and `alone` with no edge (no coordinates);
 * the labeling's codes by place on the line (`groups` categories, a cell
 * of every seventh none unless `uncategorised` is false), so category 0 is
 * the line's start.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, width: number, groups: number, apart?: number, alone?: number, uncategorised?: boolean}} of
 * @returns {{codes: Int32Array, label: Int32Array, diffmap: Float32Array, evals: Float64Array}}
 */
export function exampleDiffusion(rng, { n, width, groups, apart = 0, alone = 0, uncategorised = true }) {
  const total = n + apart + alone;
  const codes = new Int32Array(total);
  const label = new Int32Array(total);
  const diffmap = new Float32Array(total * width);
  const evals = Float64Array.from({ length: width }, (_, j) => (j === 0 ? 1 : 1 - 0.01 * j * j));
  // The cells' rows dealt out, so no part lies in a range of its own.
  const at = Int32Array.from({ length: total }, (_, i) => i);
  for (let i = total - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [at[i], at[j]] = [at[j], at[i]];
  }
  for (let k = 0; k < total; k++) {
    const cell = at[k];
    if (k < n) {
      const place = k / Math.max(1, n - 1);
      label[cell] = 0;
      codes[cell] = uncategorised && k % 7 === 6 ? -1 : Math.min(groups - 1, Math.floor(place * groups));
      diffmap[cell * width] = 0.02 + 0.001 * rng.unit();
      for (let j = 1; j < width; j++) diffmap[cell * width + j] = j === 1 ? place - 0.5 + 0.02 * rng.unit() : rng.unit() - 0.5;
    } else if (k < n + apart) {
      label[cell] = 1;
      codes[cell] = rng.below(groups);
      for (let j = 0; j < width; j++) diffmap[cell * width + j] = j === 0 ? 0.05 : 0;
    } else {
      label[cell] = -1;
      codes[cell] = 0;
      diffmap.fill(NaN, cell * width, (cell + 1) * width);
    }
  }
  return { codes, label, diffmap, evals };
}

export const ROOT_OF_CATEGORY = defineProgram({
  id: 'root-of-category',
  wasm: false,
  shape: (params, lengths) => rootShapeOf('root-of-category', params, lengths),
  buffers: S => ({
    ...rootBuffers(S),
    root: { type: 'i32', length: 1, role: 'output' },
  }),
  phases: {
    ...ROOT_PHASES,
    place: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.root,
      writes: (S, a, u, P, into) => into.write('root', 0, 1),
      // a: the root.
      run(c, u, a) {
        c.v.root[0] = a[0];
      },
    },
  },
  *plan(S) {
    const { root, rule, column, candidates } = yield* chooseRoot(S);
    yield ['place', root];
    return { summary: { cells: S.n, root, rule, column, candidates } };
  },
  work: S => [...rootWork(S), { phase: 'place', count: 1, calls: 1 }],

  rates: {
    shared: { ...ROOT_RATES, place: 1000 },
    handed: { ...ROOT_RATES, place: 1000 },
  },
  examples: [
    {
      name: 'the start of a line, its other side, a second part and cells with no edge',
      params: { category: 0, cell: -1, width: 5 },
      inputs: rng => exampleDiffusion(rng, { n: 5000, width: 5, groups: 4, apart: 40, alone: 3 }),
    },
    {
      name: 'every cell of the part in the category: the end farther from its median',
      params: { category: 0, cell: -1, width: 3 },
      inputs: rng => exampleDiffusion(rng, { n: 300, width: 3, groups: 1, apart: 5, uncategorised: false }),
    },
    {
      name: 'equal values: the smaller row',
      params: { category: 0, cell: -1, width: 2 },
      inputs: () => ({
        codes: Int32Array.of(1, 0, 0, 1, 0, 1),
        label: Int32Array.of(0, 0, 0, 0, 0, 0),
        diffmap: Float32Array.of(0.1, 0.9, 0.1, 0.2, 0.1, 0.2, 0.1, 0.8, 0.1, 0.5, 0.1, 0.7),
        evals: Float64Array.of(1, 0.9),
      }),
    },
  ],
});
