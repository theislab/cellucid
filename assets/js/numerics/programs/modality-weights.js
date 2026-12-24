/**
 * @fileoverview Weighted nearest neighbors: which of two modalities says
 * more about each cell, and the neighbors of each cell in the two together
 * (Hao et al. 2021, "Integrated analysis of multimodal single-cell data",
 * the method Seurat's `FindMultiModalNeighbors` computes; written from the
 * paper and that function's documentation).
 *
 * Every distance is between rows of length 1 (`unit-rows.js`), and a cell's
 * distance in a modality is counted from the one to its nearest cell there:
 * `d′ = max(0, d − d₁)`. With `k` neighbors, the cell itself among them:
 *
 * 1. **The width of a cell's surroundings** in a modality, `σ`: the mean
 *    `d′` to `k` cells that share few of its neighbors. Of the cells that
 *    share at least one of their `k` with its own (their Jaccard index is
 *    not 0), those that share fewest, and where more than the last place of
 *    `k` share as few, the farthest of all of them. `θ(d′) = exp(−d′ / σ)`.
 * 2. **How well each modality foretells the cell.** Its row in modality `r`
 *    is foretold by the mean of its neighbors' rows in `r`, once by its
 *    neighbors found in `r` and once by those found in the other: `s_r = θ_r
 *    (own) / (θ_r(other) + 10⁻⁴)`, at most 200. The cell's weights are the
 *    softmax of its two `s`.
 * 3. **Its neighbors.** Of the cells listed for it in either modality
 *    (`range` in each), the `k` others of largest `Σ_r w_r θ_r(d′)`, the
 *    larger first and the smaller row first among equals. That sum is a
 *    likeness from 0 to 1, and the distance is `√((1 − likeness) / 2)`.
 *
 * A width of 0 (the cells a cell is measured against are all as near as its
 * nearest, copies of it) makes `θ` 1 at `d′ = 0` and 0 past it.
 *
 * Inputs: `firstRows`, `secondRows` (f64, `n` rows of `firstWidth` and of
 * `secondWidth`, at length 1) and each modality's lists, `firstLists` and
 * `secondLists` (i32, `n` rows of `range` others, nearest first, −1 past the
 * last), as a neighbor search writes its `knnIndices`. Outputs: `weight`
 * (f64, `n`: the first modality's; NaN for a cell with no neighbors) and the
 * lists of the two together as a search writes them, `knnIndices` and
 * `knnDistances` (`n` rows of `k`, the distances squared, −1 and Infinity
 * past the last). Summary: `cells` (those weighed), `first_leads` and
 * `second_leads` (the cells whose weight of it is over one half), and
 * `first_mean`, the mean of the first's weights.
 *
 * @module numerics/programs/modality-weights
 */

import { exp, expOfNonPositive } from '../det-math.js';
import { AGAIN, defineProgram } from '../program.js';
import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { exampleLatent } from './neighbor-exact.js';
import { ROW_RANGES, gatherIncoming, incomingPhases, incomingWork, rangeFirst, targetsOfRange } from './neighbor-weights.js';

/** The most a modality's score is: the two `θ` of a cell the other modality foretells not at all would divide by nearly 0. */
const SCORE_MOST = 200;
/** What is added to the likeness a score divides by. */
const SCORE_FLOOR = 1e-4;
/** Rows a unit makes between two checkpoints. */
const ROWS_A_STEP = 256;
/** The two modalities, as a call names one. */
const MODALITIES = Object.freeze([0, 1]);

/** The distance between rows `i` and `j` of `rows`, `d` columns each. */
function distance(rows, d, i, j) {
  let sum = 0;
  for (let k = 0, a = i * d, b = j * d; k < d; k++, a++, b++) {
    const difference = rows[a] - rows[b];
    sum += difference * difference;
  }
  return Math.sqrt(sum);
}

/** `θ` of a distance past the nearest cell's, at the width `sigma`. */
const likeness = (past, sigma) => (past <= 0 ? 1 : sigma > 0 ? expOfNonPositive(-past / sigma) : 0);

/** The row a step of unit `u` starts at, and past its last: `ROWS_A_STEP` of the unit's rows. */
const stepFirst = (S, u, step) => rangeFirst(S.n, ROW_RANGES, u) + step * ROWS_A_STEP;
const stepEnd = (S, u, step) => Math.min(rangeFirst(S.n, ROW_RANGES, u + 1), stepFirst(S, u, step) + ROWS_A_STEP);

/** Whether the unit has rows past this step's. */
const more = (c, u) => (stepEnd(c.S, u, c.step) < rangeFirst(c.S.n, ROW_RANGES, u + 1) ? AGAIN : undefined);

/** Tell `into` a unit writes its range of rows of `name`, `width` a row, from element `base`. */
function writeRows(into, S, u, name, width, base = 0) {
  into.write(name, base + rangeFirst(S.n, ROW_RANGES, u) * width, base + rangeFirst(S.n, ROW_RANGES, u + 1) * width);
}

/** The distance from row `i` of `rows` to the mean of the rows of the first `others` cells that `lists` lists for it. */
function toMean(rows, d, i, lists, range, others, mean) {
  mean.fill(0, 0, d);
  let count = 0;
  for (; count < others && lists[i * range + count] >= 0; count++) {
    for (let k = 0, b = lists[i * range + count] * d; k < d; k++, b++) mean[k] += rows[b];
  }
  let sum = 0;
  for (let k = 0, a = i * d; k < d; k++, a++) {
    const difference = rows[a] - mean[k] / count;
    sum += difference * difference;
  }
  return Math.sqrt(sum);
}

/**
 * Put `value` of `cell` among the `held` largest values so far, `most` at
 * the most: the larger first, the smaller cell first among equals. Answers
 * how many are held then.
 */
function placeLargest(values, cells, held, most, value, cell) {
  if (held === most && !(value > values[most - 1] || (value === values[most - 1] && cell < cells[most - 1]))) return held;
  let at = held < most ? held : most - 1;
  for (; at > 0 && (value > values[at - 1] || (value === values[at - 1] && cell < cells[at - 1])); at--) {
    values[at] = values[at - 1];
    cells[at] = cells[at - 1];
  }
  values[at] = value;
  cells[at] = cell;
  return held < most ? held + 1 : held;
}

export const MODALITY_WEIGHTS = defineProgram({
  id: 'modality-weights',
  wasm: false,

  shape(params, lengths) {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'modality-weights': ${message}`);
    };
    const { k, range, firstWidth, secondWidth } = params;
    for (const [name, value, least] of /** @type {const} */ ([['k', k, 2], ['range', range, 1], ['firstWidth', firstWidth, 1], ['secondWidth', secondWidth, 1]])) {
      if (!Number.isSafeInteger(value) || value < least) refuse('modality-weights-count', `${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (range < k - 1) refuse('modality-weights-range', `range (${range}) is the others listed for a cell, and ${formatCountOf(k, 'neighbor')} read ${k - 1} of them.`);
    const n = lengths.firstRows / firstWidth;
    for (const [name, length] of /** @type {const} */ ([['firstRows', n * firstWidth], ['secondRows', n * secondWidth], ['firstLists', n * range], ['secondLists', n * range]])) {
      if (!Number.isSafeInteger(n) || lengths[name] !== length) refuse('modality-weights-length', `${name} holds ${formatCountOf(lengths[name], 'value')}, not ${length}: the two modalities are not of the same cells.`);
    }
    if (n * k > 2 ** 31 - 1) refuse('modality-weights-pointer-range', `${formatCountOf(n, 'cell')} with ${formatCountOf(k, 'neighbor')} each are more entries than a 32-bit pointer counts.`);
    return { n, k, range, d1: firstWidth, d2: secondWidth, width: Math.max(firstWidth, secondWidth), targets: targetsOfRange(n) };
  },

  buffers: S => ({
    firstRows: { type: 'f64', length: S.n * S.d1, role: 'input', row: S.d1 },
    secondRows: { type: 'f64', length: S.n * S.d2, role: 'input', row: S.d2 },
    firstLists: { type: 'i32', length: S.n * S.range, role: 'input', row: S.range },
    secondLists: { type: 'i32', length: S.n * S.range, role: 'input', row: S.range },
    // The k neighbors of each cell in the modality of the call, itself first.
    near: { type: 'i32', length: S.n * S.k, role: 'state' },
    inStart: { type: 'i32', length: S.n + 1, role: 'state' },
    inEntry: { type: 'i32', length: S.n * S.k, role: 'state' },
    // The first modality's cells, then the second's.
    nearest: { type: 'f64', length: 2 * S.n, role: 'state' },
    sigma: { type: 'f64', length: 2 * S.n, role: 'state' },
    weight: { type: 'f64', length: S.n, role: 'output' },
    knnIndices: { type: 'i32', length: S.n * S.k, role: 'output', row: S.k, over: 'inEntry' },
    knnDistances: { type: 'f32', length: S.n * S.k, role: 'output', row: S.k },
    cursor: { type: 'i32', length: S.targets, role: 'scratch' },
    // How many neighbors a cell shares, or whether it was met: 0 between rows.
    shared: { type: 'i32', length: S.n, role: 'scratch' },
    met: { type: 'i32', length: S.n, role: 'scratch' },
    alike: { type: 'i32', length: S.k + 1, role: 'scratch' },
    values: { type: 'f64', length: S.k, role: 'scratch' },
    cells: { type: 'i32', length: S.k, role: 'scratch' },
    mean: { type: 'f64', length: S.width, role: 'scratch' },
  }),

  phases: {
    // A modality's lists of k with the cell itself, and the distance to its nearest.
    near: {
      units: () => ROW_RANGES,
      scratch: [],
      sends: (S, b) => b.near + b.nearest / 2,
      writes(S, a, u, P, into) {
        writeRows(into, S, u, 'near', S.k);
        writeRows(into, S, u, 'nearest', 1, a[0] * S.n);
      },
      run(c, u, a) {
        const modality = a[0];
        const { n, k, range, d1, d2 } = c.S;
        const { near, nearest } = c.v;
        const rows = modality === 0 ? c.v.firstRows : c.v.secondRows;
        const lists = modality === 0 ? c.v.firstLists : c.v.secondLists;
        const d = modality === 0 ? d1 : d2;
        for (let i = rangeFirst(n, ROW_RANGES, u), end = rangeFirst(n, ROW_RANGES, u + 1); i < end; i++) {
          const first = lists[i * range];
          nearest[modality * n + i] = first < 0 ? NaN : distance(rows, d, i, first);
          near[i * k] = first < 0 ? -1 : i;
          for (let at = 1; at < k; at++) near[i * k + at] = first < 0 ? -1 : lists[i * range + at - 1];
        }
      },
    },

    ...incomingPhases('near'),

    // The width of each cell's surroundings in a modality.
    width: {
      units: () => ROW_RANGES,
      scratch: ['shared', 'met', 'alike', 'values', 'cells'],
      sends: (S, b) => b.sigma / 2,
      writes: (S, a, u, P, into) => writeRows(into, S, u, 'sigma', 1, a[0] * S.n),
      run(c, u, a) {
        const modality = a[0];
        const { n, k, d1, d2 } = c.S;
        const { near, inStart, inEntry, nearest, sigma, shared, met, alike, values, cells } = c.v;
        const rows = modality === 0 ? c.v.firstRows : c.v.secondRows;
        const d = modality === 0 ? d1 : d2;
        if (c.step === 0) shared.fill(0);
        for (let i = stepFirst(c.S, u, c.step), end = stepEnd(c.S, u, c.step); i < end; i++) {
          if (near[i * k] < 0) {
            sigma[modality * n + i] = NaN;
            continue;
          }
          let count = 0;
          for (let at = i * k; at < (i + 1) * k && near[at] >= 0; at++) {
            for (let p = inStart[near[at]], last = inStart[near[at] + 1]; p < last; p++) {
              const other = (inEntry[p] / k) | 0;
              if (shared[other]++ === 0) met[count++] = other;
            }
          }
          // The most neighbors shared by the k cells that share fewest: of all that share no more, the farthest k.
          const wanted = Math.min(k, count);
          alike.fill(0);
          for (let at = 0; at < count; at++) alike[shared[met[at]]]++;
          let most = 0;
          for (let reached = 0; reached < wanted;) reached += alike[++most];
          let held = 0;
          for (let at = 0; at < count; at++) {
            const other = met[at];
            if (shared[other] <= most) held = placeLargest(values, cells, held, wanted, Math.max(0, distance(rows, d, i, other) - nearest[modality * n + i]), other);
            shared[other] = 0;
          }
          let sum = 0;
          for (let at = 0; at < held; at++) sum += values[at];
          sigma[modality * n + i] = sum / held;
        }
        return more(c, u);
      },
    },

    // Each cell's weight of the first modality.
    weigh: {
      units: () => ROW_RANGES,
      scratch: ['mean'],
      sends: (S, b) => b.weight,
      writes: (S, a, u, P, into) => writeRows(into, S, u, 'weight', 1),
      partial: 4,
      run(c, u) {
        const { n, k, range, d1, d2 } = c.S;
        const { firstRows, secondRows, firstLists, secondLists, nearest, sigma, weight, mean } = c.v;
        const others = k - 1;
        for (let i = rangeFirst(n, ROW_RANGES, u), end = rangeFirst(n, ROW_RANGES, u + 1); i < end; i++) {
          if (firstLists[i * range] < 0 || secondLists[i * range] < 0) {
            weight[i] = NaN;
            continue;
          }
          const first = Math.min(SCORE_MOST, likeness(toMean(firstRows, d1, i, firstLists, range, others, mean) - nearest[i], sigma[i])
            / (likeness(toMean(firstRows, d1, i, secondLists, range, others, mean) - nearest[i], sigma[i]) + SCORE_FLOOR));
          const second = Math.min(SCORE_MOST, likeness(toMean(secondRows, d2, i, secondLists, range, others, mean) - nearest[n + i], sigma[n + i])
            / (likeness(toMean(secondRows, d2, i, firstLists, range, others, mean) - nearest[n + i], sigma[n + i]) + SCORE_FLOOR));
          const value = 1 / (1 + exp(second - first));
          weight[i] = value;
          c.part[0]++;
          if (value > 0.5) c.part[1]++;
          if (value < 0.5) c.part[2]++;
          c.part[3] += value;
        }
      },
    },

    // Each cell's neighbors in the two together.
    choose: {
      units: () => ROW_RANGES,
      scratch: ['shared', 'values', 'cells'],
      sends: (S, b) => b.knnIndices + b.knnDistances,
      writes(S, a, u, P, into) {
        writeRows(into, S, u, 'knnIndices', S.k);
        writeRows(into, S, u, 'knnDistances', S.k);
      },
      run(c, u) {
        const { n, k, range, d1, d2 } = c.S;
        const { firstRows, secondRows, firstLists, secondLists, nearest, sigma, weight, knnIndices, knnDistances, shared, values, cells } = c.v;
        if (c.step === 0) shared.fill(0);
        for (let i = stepFirst(c.S, u, c.step), end = stepEnd(c.S, u, c.step); i < end; i++) {
          let held = 0;
          if (weight[i] === weight[i]) {
            for (let from = 0; from < 2; from++) {
              const lists = from === 0 ? firstLists : secondLists;
              for (let at = i * range; at < (i + 1) * range && lists[at] >= 0; at++) {
                const other = lists[at];
                if (shared[other] !== 0) continue;
                shared[other] = 1;
                const alike = weight[i] * likeness(distance(firstRows, d1, i, other) - nearest[i], sigma[i])
                  + (1 - weight[i]) * likeness(distance(secondRows, d2, i, other) - nearest[n + i], sigma[n + i]);
                held = placeLargest(values, cells, held, k, alike, other);
              }
            }
            for (let at = i * range; at < (i + 1) * range; at++) {
              if (firstLists[at] >= 0) shared[firstLists[at]] = 0;
              if (secondLists[at] >= 0) shared[secondLists[at]] = 0;
            }
          }
          for (let at = 0; at < k; at++) {
            knnIndices[i * k + at] = at < held ? cells[at] : -1;
            knnDistances[i * k + at] = at < held ? Math.fround(Math.max(0, (1 - values[at]) / 2)) : Infinity;
          }
        }
        return more(c, u);
      },
    },
  },

  *plan(S) {
    for (const modality of MODALITIES) {
      yield ['near', modality];
      yield* gatherIncoming(S.n * S.k);
      yield ['width', modality];
    }
    const [cells, firstLeads, secondLeads, sum] = yield ['weigh'];
    yield ['choose'];
    return { summary: { cells, first_leads: firstLeads, second_leads: secondLeads, first_mean: cells === 0 ? 0 : sum / cells } };
  },

  // The coordinates each phase reads: a cell's k neighbors are each listed by about k cells, half of them another
  // neighbor's too.
  work: S => {
    const read = S.d1 + S.d2;
    return [
      { phase: 'near', count: S.n * S.k * 2, calls: 2 },
      ...incomingWork(S.n * S.k, 2),
      { phase: 'width', count: S.n * S.k * S.k * 2, calls: 2 },
      { phase: 'weigh', count: S.n * S.k * 2 * read, calls: 1 },
      { phase: 'choose', count: S.n * 2 * S.range * read, calls: 1 },
    ];
  },

  // One worker's nanoseconds for one count of each phase's work (developer doc 40, surface proteins). A count of 'width'
  // is one of the k × k cells listed by a cell's neighbors, each met anywhere in memory and measured.
  rates: {
    shared: { near: 25, inCount: 5, inFill: 5, width: 180, weigh: 4.5, choose: 5 },
    handed: { near: 15, inCount: 2.7, inFill: 3.1, width: 200, weigh: 3.7, choose: 4.4 },
  },

  examples: [
    {
      name: 'two spaces of 330 cells, cells without a place, copies of a cell',
      params: { k: 7, range: 24, firstWidth: 6, secondWidth: 4 },
      inputs: rng => exampleModalities(rng, { n: 330, d1: 6, d2: 4, range: 24, unplaced: 5, copies: 9 }),
    },
    {
      name: 'fewer cells than row ranges and than a list',
      params: { k: 5, range: 30, firstWidth: 3, secondWidth: 2 },
      inputs: rng => exampleModalities(rng, { n: 21, d1: 3, d2: 2, range: 30 }),
    },
  ],
});

/**
 * Two modalities of the same `n` cells for an example: rows of length 1 with
 * their lists of `range` others, `unplaced` cells without a row and `copies`
 * of the first cell.
 */
function exampleModalities(rng, { n, d1, d2, range, unplaced = 0, copies = 0 }) {
  const gone = new Set(Array.from({ length: unplaced }, () => 1 + copies + rng.below(n - copies - 1)));
  const made = [d1, d2].map(d => {
    const rows = Float64Array.from(exampleLatent(rng, n, d));
    for (let copy = 1; copy <= copies; copy++) rows.copyWithin(copy * d, 0, d);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = 0; k < d; k++) sum += rows[i * d + k] ** 2;
      for (let k = 0; k < d; k++) rows[i * d + k] = gone.has(i) ? NaN : rows[i * d + k] / Math.sqrt(sum);
    }
    const lists = new Int32Array(n * range).fill(-1);
    for (let i = 0; i < n; i++) {
      if (gone.has(i)) continue;
      const others = Array.from({ length: n }, (_, j) => j).filter(j => j !== i && !gone.has(j)).map(j => [distance(rows, d, i, j), j]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      others.slice(0, range).forEach(([, j], at) => { lists[i * range + at] = j; });
    }
    return { rows, lists };
  });
  return { firstRows: made[0].rows, secondRows: made[1].rows, firstLists: made[0].lists, secondLists: made[1].lists };
}
