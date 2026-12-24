/**
 * @fileoverview The local inverse Simpson index (LISI; Korsunsky et al.
 * 2019, "Fast, sensitive and accurate integration of single-cell data with
 * Harmony"): for each cell, how many categories of a labeling its
 * neighbourhood holds, each weighed by how near its cells are. Over a batch
 * field it says how well batches mix (iLISI: up to the batches' count),
 * over cell types how well they stay apart (cLISI: 1 where a cell's
 * neighbourhood is one type). One run computes both from one search.
 *
 * The arithmetic is scib's `compute_simpson` (`scib/metrics/lisi.py`, MIT,
 * read for it), which harmonypy's `compute_lisi` (GPL, run only as a black
 * box) computes as well on a cell's nearest neighbours:
 *
 * - **The weights.** A cell's neighbours `j` at distance `d_j` (not
 *   squared) are weighed `p_j = exp(−β d_j) / Σ exp(−β d_k)`, the precision
 *   `β` searched so that the entropy of `p` is `log(perplexity)` by
 *   harmony's search (`../perplexity.js`, `PERPLEXITY_SEARCHES.harmony`: from
 *   1, doubled or halved until bracketed, then bisected, to 1e-5 of the
 *   target or 51 evaluations; `p` that of the last `β`). Each row is read in
 *   ascending column order, so a cell's weights are those of its neighbours
 *   however its row is stored.
 * - **The index.** For each labeling, a category's mass is `Σ p_j` over the
 *   neighbours of that category, and the cell's Simpson index is `Σ mass²`
 *   over the categories (ascending); LISI is its inverse. A neighbour of no
 *   category (code −1) weighs in none, and the masses are then renormalised
 *   over the neighbours that have one (each divided by their weights' sum),
 *   so the index stays between 1 and the categories' count; where every
 *   neighbour has a category the masses are used as they are, scib's
 *   arithmetic bit for bit (scib's and harmony's labelings have no missing
 *   value to leave out).
 * - **No entropy.** A cell whose weights have an entropy of exactly 0 (all
 *   of it on one neighbour: a row of one) gets −1, scib's mark for it
 *   (its Simpson index is set to −1 and LISI is its inverse).
 * - A cell with no neighbour has no LISI (NaN), and nor has a cell none of
 *   whose weighed neighbours is of a category of the labeling.
 *
 * Inputs: a graph of distances as `neighbor-weights.js` reads one
 * (`neighborsIndptr`, `neighborsIndices`, `neighborsDistances`: a row a
 * cell, its neighbours with their distances, float32, not squared, in any
 * order, no cell twice and not the cell itself; its entries are those before
 * the last row pointer); `batch` (i32, a cell's code of the batch field, −1
 * for none) and `labels` (i32, the same of a labeling of cell types; empty
 * where the run has none). Params: `perplexity` (over 0), `batchClasses`
 * and `labelClasses` (each labeling's categories; `labelClasses` null where
 * there are no labels). Outputs: `batchLisi` and `labelLisi` (f32, a cell
 * each; `labelLisi` empty where there are no labels). Summary: `cells`,
 * `weighed` (cells with a neighbour), `entries` (read), `perplexitySteps`
 * (evaluations of the entropy, summed), `cellsFewNeighbors` and
 * `cellsTiedNearest` (cells whose search ran out under and over the target:
 * `../perplexity.js`), `cellsNoEntropy` (cells given −1), `batchValued` and
 * `labelValued` (cells with a LISI of each, −1 included). A run of two cells
 * or more in which no cell has a LISI of a labeling that has a category (no
 * cell has a weighed neighbour of one) is refused (`KernelRefusal`
 * `lisi-none`, `{labeling: 'batch'|'labels', cells}`): a median of no cell
 * says nothing.
 *
 * @module numerics/programs/lisi
 */

import { formatCountOf } from '../../utils/format-units.js';
import { expOfNonPositive, log } from '../det-math.js';
import { PERPLEXITY_FOUND, PERPLEXITY_FOUND_LENGTH, PERPLEXITY_SEARCHES, PERPLEXITY_SIDE, perplexityPrecision, sortByColumn } from '../perplexity.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { exampleGraph } from './neighbor-weights.js';

/** Rows one unit reads: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 1024;

/**
 * Evaluations of a cell's entropy a run is priced at: what harmony's search
 * takes at a perplexity of 30 on Pancreas and Suo, about (developer doc 40,
 * batch mixing). Each cell's count is the data's; over many cells it is
 * close to this.
 */
const STEPS_EXPECTED = 20;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'lisi': ${words}`), { code });
}

const unitFirst = u => u * ROWS_A_UNIT;
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

export const LISI = defineProgram({
  id: 'lisi',
  wasm: false,

  shape(params, lengths) {
    const { perplexity, batchClasses, labelClasses = null } = params;
    if (!(Number.isFinite(perplexity) && perplexity > 0)) refuse('lisi-perplexity', `perplexity is ${String(perplexity)}, not a number over 0.`);
    if (!Number.isSafeInteger(batchClasses) || batchClasses < 0) refuse('lisi-batch-classes', `batchClasses is how many categories the batch field has, a whole number of 0 or more, not ${String(batchClasses)}.`);
    if (labelClasses !== null && (!Number.isSafeInteger(labelClasses) || labelClasses < 0)) {
      refuse('lisi-label-classes', `labelClasses is how many categories the labels have, a whole number of 0 or more (null for no labels), not ${String(labelClasses)}.`);
    }
    if (!(lengths.neighborsIndptr >= 1)) refuse('lisi-graph-indptr', `the graph has ${formatCountOf(lengths.neighborsIndptr ?? 0, 'row pointer')}; a graph of n cells has n + 1.`);
    if (lengths.neighborsIndices !== lengths.neighborsDistances) {
      refuse('lisi-graph-entries', `the graph holds ${formatCountOf(lengths.neighborsIndices ?? 0, 'column')} and ${formatCountOf(lengths.neighborsDistances ?? 0, 'distance')}, not one of each an entry.`);
    }
    const n = lengths.neighborsIndptr - 1;
    const labelings = labelClasses === null ? 1 : 2;
    if ((lengths.batch ?? 0) !== n) refuse('lisi-batch-length', `batch holds ${formatCountOf(lengths.batch ?? 0, 'code')}, not one for each of the graph's ${formatCountOf(n, 'cell')}.`);
    if ((lengths.labels ?? 0) !== (labelings - 1) * n) {
      refuse('lisi-labels-length', labelings === 1
        ? `labels holds ${formatCountOf(lengths.labels ?? 0, 'code')}, and labelClasses is null: there are no labels.`
        : `labels holds ${formatCountOf(lengths.labels ?? 0, 'code')}, not one for each of the graph's ${formatCountOf(n, 'cell')}.`);
    }
    return {
      n, entriesMost: lengths.neighborsIndices, labelings, batchClasses, labelClasses: labelClasses ?? 0, classesMost: Math.max(batchClasses, labelClasses ?? 0),
      units: Math.ceil(n / ROWS_A_UNIT),
    };
  },

  buffers: S => ({
    neighborsIndptr: { type: 'i32', length: S.n + 1, role: 'input' },
    neighborsIndices: { type: 'i32', length: S.entriesMost, role: 'input' },
    neighborsDistances: { type: 'f32', length: S.entriesMost, role: 'input' },
    batch: { type: 'i32', length: S.n, role: 'input' },
    labels: { type: 'i32', length: (S.labelings - 1) * S.n, role: 'input' },
    batchLisi: { type: 'f32', length: S.n, role: 'output' },
    labelLisi: { type: 'f32', length: (S.labelings - 1) * S.n, role: 'output' },
    // A row in ascending column order, its distances, and each neighbour's weight: a row lists each other cell once
    // at most, so `n` holds any.
    column: { type: 'i32', length: S.n, role: 'scratch' },
    cost: { type: 'f32', length: S.n, role: 'scratch' },
    weight: { type: 'f64', length: S.n, role: 'scratch' },
    // What the search of a row found beside its precision (`../perplexity.js`).
    found: { type: 'f64', length: PERPLEXITY_FOUND_LENGTH, role: 'scratch' },
    // A labeling's mass by category, whether a category holds some, and those that do; cleared by the row that set them.
    mass: { type: 'f64', length: S.classesMost, role: 'scratch' },
    listed: { type: 'u8', length: S.classesMost, role: 'scratch' },
    touched: { type: 'i32', length: S.classesMost, role: 'scratch' },
  }),

  phases: {
    // A range of rows: each cell's precision, its weights, and its index over each labeling. Answers the entries read,
    // the search's steps and how its cells ended, the cells weighed, the codes past their labeling's categories and the
    // rows that list more neighbours than there are other cells.
    lisi: {
      units: S => S.units,
      scratch: ['column', 'cost', 'weight', 'found', 'mass', 'listed', 'touched'],
      partial: 10,
      sends: (S, b) => b.batchLisi + b.labelLisi,
      writes: (S, a, u, P, into) => {
        into.write('batchLisi', unitFirst(u), unitEnd(S, u));
        if (S.labelings === 2) into.write('labelLisi', unitFirst(u), unitEnd(S, u));
      },
      run(c, u) {
        const { n, labelings } = c.S;
        const { perplexity, batchClasses, labelClasses } = c.params;
        const { neighborsIndptr, neighborsIndices, neighborsDistances, batch, labels, batchLisi, labelLisi, column, cost, weight, found, mass, listed, touched } = c.v;
        const target = log(perplexity);
        let entries = 0;
        let steps = 0;
        let fewNeighbors = 0;
        let tiedNearest = 0;
        let noEntropy = 0;
        let weighed = 0;
        let batchValued = 0;
        let labelValued = 0;
        let outside = 0;
        let overlong = 0;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          for (let l = 0; l < labelings; l++) {
            (l === 0 ? batchLisi : labelLisi)[i] = NaN;
            if ((l === 0 ? batch : labels)[i] >= (l === 0 ? batchClasses : labelClasses)) outside++;
          }
          const first = neighborsIndptr[i];
          const count = neighborsIndptr[i + 1] - first;
          if (count === 0) continue;
          if (count > n - 1) {
            overlong++;
            continue;
          }
          entries += count;
          weighed++;
          for (let e = 0; e < count; e++) {
            column[e] = neighborsIndices[first + e];
            cost[e] = neighborsDistances[first + e];
          }
          sortByColumn(column, cost, 0, count);
          const beta = perplexityPrecision(cost, 0, count, false, target, PERPLEXITY_SEARCHES.harmony, found);
          steps += found[PERPLEXITY_FOUND.steps];
          const side = found[PERPLEXITY_FOUND.side];
          if (side === PERPLEXITY_SIDE.below) fewNeighbors++;
          else if (side === PERPLEXITY_SIDE.above) tiedNearest++;
          if (found[PERPLEXITY_FOUND.entropy] === 0) {
            for (let l = 0; l < labelings; l++) (l === 0 ? batchLisi : labelLisi)[i] = -1;
            batchValued++;
            if (labelings === 2) labelValued++;
            noEntropy++;
            continue;
          }
          const nearest = found[PERPLEXITY_FOUND.nearest];
          const sum = found[PERPLEXITY_FOUND.sum];
          for (let e = 0; e < count; e++) weight[e] = expOfNonPositive(-(beta * (cost[e] - nearest))) / sum;
          for (let l = 0; l < labelings; l++) {
            const codes = l === 0 ? batch : labels;
            const categories = l === 0 ? batchClasses : labelClasses;
            let held = 0;
            // The weight of the neighbours that have a category, summed in the row's order: what the masses are
            // renormalised by where some neighbour has none.
            let labelled = 0;
            let unlabelled = false;
            for (let e = 0; e < count; e++) {
              const code = codes[column[e]];
              if (code < 0 || code >= categories) {
                unlabelled = true;
                continue;
              }
              labelled += weight[e];
              if (listed[code] === 0) {
                listed[code] = 1;
                // Kept ascending as they come, so the squares are summed in the categories' order.
                let place = held++;
                for (; place > 0 && touched[place - 1] > code; place--) touched[place] = touched[place - 1];
                touched[place] = code;
              }
              mass[code] += weight[e];
            }
            let simpson = 0;
            for (let t = 0; t < held; t++) {
              const code = touched[t];
              const share = unlabelled ? mass[code] / labelled : mass[code];
              simpson += share * share;
              mass[code] = 0;
              listed[code] = 0;
            }
            if (simpson > 0) {
              (l === 0 ? batchLisi : labelLisi)[i] = Math.fround(1 / simpson);
              if (l === 0) batchValued++;
              else labelValued++;
            }
          }
        }
        c.part[0] = entries;
        c.part[1] = steps;
        c.part[2] = fewNeighbors;
        c.part[3] = tiedNearest;
        c.part[4] = noEntropy;
        c.part[5] = weighed;
        c.part[6] = outside;
        c.part[7] = overlong;
        c.part[8] = batchValued;
        c.part[9] = labelValued;
      },
    },
  },

  *plan(S) {
    if (S.n === 0) {
      return { summary: { cells: 0, weighed: 0, entries: 0, perplexitySteps: 0, cellsFewNeighbors: 0, cellsTiedNearest: 0, cellsNoEntropy: 0, batchValued: 0, labelValued: 0 } };
    }
    const [entries, steps, fewNeighbors, tiedNearest, noEntropy, weighed, outside, overlong, batchValued, labelValued] = yield ['lisi'];
    if (overlong > 0) refuse('lisi-row-too-long', `${formatCountOf(overlong, 'row')} of the graph list more neighbours than the ${formatCountOf(S.n - 1, 'other cell')} there are.`);
    if (outside > 0) refuse('lisi-code-outside', `${formatCountOf(outside, 'code')} of the codes name no category of their labeling.`);
    // A labeling of some category of which no cell of two or more has a LISI: no cell has a neighbour of a category.
    if (S.n >= 2 && batchValued === 0 && S.batchClasses > 0) throw new KernelRefusal('lisi-none', { labeling: 'batch', cells: S.n });
    if (S.n >= 2 && S.labelings === 2 && labelValued === 0 && S.labelClasses > 0) throw new KernelRefusal('lisi-none', { labeling: 'labels', cells: S.n });
    return {
      summary: {
        cells: S.n, weighed, entries, perplexitySteps: steps, cellsFewNeighbors: fewNeighbors, cellsTiedNearest: tiedNearest, cellsNoEntropy: noEntropy,
        batchValued, labelValued,
      },
    };
  },

  // In the graph's entries: the search's evaluations of each row, its weights, and each labeling's pass over them.
  work: S => [{ phase: 'lisi', count: S.entriesMost * (STEPS_EXPECTED + 1 + S.labelings), calls: S.n === 0 ? 0 : 1 }],

  // One worker's nanoseconds for one count of the work, for a price before this machine has run the program: Suo's
  // 90 nearest cells and two labelings in Node, its inputs handed over ports as the page hands them, on 10 workers
  // sharing memory and 4 handed over (developer doc 40, batch mixing). The first run's own rates take their place.
  rates: {
    shared: { lisi: 17.5 },
    handed: { lisi: 14.5 },
  },

  examples: [
    {
      name: 'batches and labels: rows in any order, copies of a cell, short rows, cells with no neighbour, codes of none, room past the graph',
      params: { perplexity: 5, batchClasses: 3, labelClasses: 6 },
      inputs: rng => exampleInputs(rng, { n: 1400, d: 6, k: 16, duplicates: 12, fewer: 9, empty: 3, spare: 11 }, 3, 6),
    },
    {
      name: 'a perplexity over what a row holds, one batch, no labels',
      params: { perplexity: 9, batchClasses: 1, labelClasses: null },
      inputs: rng => exampleInputs(rng, { n: 60, d: 3, k: 8, fewer: 4 }, 1, null),
    },
    {
      name: 'fewer cells than a unit, every cell a copy of one',
      params: { perplexity: 2, batchClasses: 2, labelClasses: null },
      inputs: rng => exampleInputs(rng, { n: 9, d: 2, k: 3, duplicates: 8 }, 2, null),
    },
    {
      name: 'rows of one neighbour, labels of no category',
      params: { perplexity: 1, batchClasses: 4, labelClasses: 0 },
      inputs: rng => exampleInputs(rng, { n: 30, d: 2, k: 1 }, 4, 0),
    },
    {
      name: 'one cell',
      params: { perplexity: 30, batchClasses: 2, labelClasses: null },
      inputs: rng => exampleInputs(rng, { n: 1, d: 2, k: 2 }, 2, null),
    },
    {
      name: 'no cell',
      params: { perplexity: 30, batchClasses: 2, labelClasses: 2 },
      inputs: () => ({ neighborsIndptr: new Int32Array(1), neighborsIndices: new Int32Array(0), neighborsDistances: new Float32Array(0), batch: new Int32Array(0), labels: new Int32Array(0) }),
    },
  ],
});

/**
 * An example's inputs: `neighbor-weights.js`' example graph of distances, its
 * batches and, unless `labelClasses` is null, its labels: codes drawn, every
 * 13th cell of none, the last category held by no cell where there are
 * several.
 */
function exampleInputs(rng, of, batchClasses, labelClasses) {
  const graph = exampleGraph(rng, of);
  const codesOf = categories => Int32Array.from({ length: of.n }, (_, i) => (categories === 0 || i % 13 === 0 ? -1 : rng.below(Math.max(1, categories - 1))));
  return { ...graph, batch: codesOf(batchClasses), labels: labelClasses === null ? new Int32Array(0) : codesOf(labelClasses) };
}
