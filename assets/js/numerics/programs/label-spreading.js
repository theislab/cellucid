/**
 * @fileoverview Labels spread over a graph from the cells that have one to
 * the cells that do not: label spreading (Zhou, Bousquet, Lal, Weston &
 * Schölkopf 2004) as scikit-learn's `LabelSpreading` runs it on a graph it
 * is handed, step for step and stop for stop.
 *
 * - **The operator** is `S = D^−½ W D^−½`: `W` the graph's weights (no row
 *   holds itself), `d_i` its row sums, each entry `(w_ij / √d_i) / √d_j` in
 *   float64 (scipy's normalised Laplacian, negated, its diagonal 0); a cell
 *   with no edge has `√d = 1`.
 * - **The steps**: `F⁰ = Y` (a labelled cell's row 1 at its category, every
 *   other value 0), then `F^(t+1) = α·(S·F^t) + (1 − α)·Y`, each row's
 *   product summed over its entries in their stored order, each class a
 *   column of its own.
 * - **The stop** is scikit-learn's: before each step, the run stops where
 *   the change of the step before, `Σ |F^t − F^(t−1)|` over every cell and
 *   class (at the start, `Σ |F⁰|`, the labelled cells), is under `tol`;
 *   at most `maxIter` steps. The change is summed in one order, whoever
 *   runs it: each class over fixed units of rows in unit order, then the
 *   classes in ascending order. So the step the run stops at is the data's
 *   alone, and every result is one result.
 * - **The answer** of a cell is its class of largest `F`, ties to the
 *   smaller class, and its confidence that value over its row's sum,
 *   rounded once to float32 (scikit-learn's `predict_proba`'s largest). A
 *   row of zeros (no labelled cell reaches it) has no label and NaN. With
 *   `distribution`, every row of `F` over its sum as well
 *   (`label_distributions_`, a row of zeros left zeros).
 *
 * **The classes held at once.** Each class's column is computed on its own,
 * so the classes are run in blocks of `S.block` (a scheduling choice: no
 * byte depends on it). Where every class fits in `SNAPSHOTS_BYTES_MOST`
 * (two float64 snapshots of every cell), one block runs the steps once. A
 * labeling with more classes than that holds runs in several, and since
 * the stop needs the change summed over every class, they run twice: every
 * block but the first to `maxIter − 1` steps, writing its classes' changes
 * a step (`classChange`); then the first, stopping where the changes of all
 * the classes say; then the others again, to that step. Each block's
 * values are folded into a cell's best class, best value and sum in
 * ascending class order, whatever the blocks.
 *
 * **Which cells are labelled.** A cell is labelled where its code is a
 * category (`0 … classes − 1`) and it is not among the cells `unlabeled`
 * names: the cells of categories a labeling holds that say no label
 * ("Unknown"), which are filled as cells of no category are
 * (scikit-learn's −1). Such a category is no class a cell can be given: no
 * labelled cell holds it, so its column stays 0.
 *
 * **A labelled cell's own label** (`keep`): its answer is its own class,
 * its confidence its own class's value over its row's sum, where without
 * `keep` it is the class of largest `F` as for every other cell
 * (scikit-learn's `transduction_`, which a labelled cell's neighbours can
 * outweigh). `relabelled` counts the labelled cells whose class of largest
 * `F` is another either way.
 *
 * Inputs: the graph (`graph-input.js`), `codes` (i32, a cell each: its
 * category's code, −1 for none) and `unlabeled` (i32: the cells read as no
 * label whatever their code, ascending, each once; none at all where it is
 * empty: `codes-subset.js`'s cells of some categories). Params: `classes`
 * (the labeling's categories), `alpha` (in (0, 1)), `maxIter` (1 or more),
 * `tol` (0 or more), `distribution` (whether to answer `distribution`), and
 * optional `keep` (false unless said) and `blockClasses` (the classes a
 * block holds). Outputs: `labels`
 * (i32, a cell each: the class, −1 for none), `confidence` (f32, a cell
 * each), `distribution` (f64, `n × classes` row-major, or empty). Summary:
 * `cells`, `labelled`, `steps` (taken), `converged` (1 where the change
 * fell under `tol` before `maxIter` steps), `change` (the change the stop
 * read last: before the step it stopped at, or before the last step),
 * `filled` (cells with no label of their own given one),
 * `unreached` (cells given none), `relabelled` (labelled cells whose class
 * of largest `F` is another).
 *
 * @module numerics/programs/label-spreading
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { exampleGraph, graphByRows, graphShapeOf } from './graph-input.js';

/** Rows one unit reads: a cut of the data, not of the workers, so the changes' sums are the same bits on any gang. */
const ROWS_A_UNIT = 1024;

/**
 * The most bytes the two snapshots of one block hold (every cell, the
 * block's classes, float64): where every class fits, the steps run once.
 * A scheduling bound only: a labeling past it runs in blocks, the same
 * bytes out.
 */
export const SNAPSHOTS_BYTES_MOST = 2 ** 30;

/**
 * What finding a neighbor's row of `F` takes, in values of a row: the
 * neighbors lie anywhere, and every row was written by a worker in the step
 * before, so a step waits for the row whatever the classes it then reads.
 */
const FOUND_ROW = 60;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'label-spreading': ${words}`), { code });
}

const unitFirst = u => u * ROWS_A_UNIT;
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

/** The first place of the ascending `rows` that holds `row` or a later one (a binary search). */
function firstAtLeast(rows, row) {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle] < row) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The classes of block `block`: its first, and how many. */
const blockFirst = (S, block) => block * S.block;
const blockWidth = (S, block) => Math.min(S.block, S.classes - block * S.block);

/** The classes a block holds, from the parameters and the cells. */
function blockOf(params, n, classes) {
  if (classes === 0) return 1;
  const fits = Math.max(1, Math.floor(SNAPSHOTS_BYTES_MOST / (2 * 8 * Math.max(1, n))));
  return Math.min(classes, params.blockClasses ?? fits);
}

export const LABEL_SPREADING = defineProgram({
  id: 'label-spreading',
  wasm: false,

  shape(params, lengths) {
    const { classes, alpha, maxIter, tol, distribution, blockClasses, keep = false } = params;
    if (!Number.isSafeInteger(classes) || classes < 0) refuse('label-spreading-classes', `classes is how many categories the labeling has, a whole number of 0 or more, not ${String(classes)}.`);
    if (typeof alpha !== 'number' || !(alpha > 0 && alpha < 1)) refuse('label-spreading-alpha', `alpha is a share between 0 and 1, both left out, not ${String(alpha)}.`);
    if (!Number.isSafeInteger(maxIter) || maxIter < 1) refuse('label-spreading-max-iter', `maxIter is the most steps, a whole number of 1 or more, not ${String(maxIter)}.`);
    if (typeof tol !== 'number' || !(tol >= 0 && tol < Infinity)) refuse('label-spreading-tol', `tol is a change of 0 or more, not ${String(tol)}.`);
    if (typeof distribution !== 'boolean') refuse('label-spreading-distribution', `distribution is ${String(distribution)}, not true or false.`);
    if (blockClasses !== undefined && (!Number.isSafeInteger(blockClasses) || blockClasses < 1)) refuse('label-spreading-block-classes', `blockClasses is the classes a block holds, a whole number of 1 or more, not ${String(blockClasses)}.`);
    if (typeof keep !== 'boolean') refuse('label-spreading-keep', `keep is ${String(keep)}, not true or false.`);
    const { n, entriesMost } = graphShapeOf('label-spreading', lengths);
    if (lengths.codes !== n) refuse('label-spreading-codes-length', `the labeling holds ${formatCountOf(lengths.codes ?? 0, 'code')}, not one for each of the graph's ${formatCountOf(n, 'cell')}.`);
    const unlabeled = lengths.unlabeled ?? 0;
    if (!(unlabeled >= 0 && unlabeled <= n)) refuse('label-spreading-unlabeled-count', `the cells read as no label are ${formatCountOf(unlabeled, 'cell')}, more than the graph's ${formatCountOf(n, 'cell')}.`);
    const block = blockOf(params, n, classes);
    return {
      n, entriesMost, classes, maxIter, block,
      blocks: Math.ceil(classes / block),
      units: Math.ceil(n / ROWS_A_UNIT),
      dist: distribution ? 1 : 0,
      own: keep ? 1 : 0,
      unlabeled,
    };
  },

  buffers: S => ({
    // The graph, read by rows: on handed-over buffers each worker holds its own rows' entries.
    ...graphByRows(S),
    codes: { type: 'i32', length: S.n, role: 'input' },
    unlabeled: { type: 'i32', length: S.unlabeled, role: 'input' },
    // Each cell's class where it is labelled, else −1: its code, a code read as no label made −1.
    seed: { type: 'i32', length: S.n, role: 'state' },
    // Each cell's √d, 1 for a cell with no edge.
    scale: { type: 'f64', length: S.n, role: 'state' },
    // The two snapshots of a block's F, a cell's classes together; a step reads one and writes the other, a unit's rows
    // a part (on handed-over buffers a worker holds the one written last and its own rows of the other).
    F0: { type: 'f64', length: S.n * S.block, role: 'state', pair: { with: 'F1', part: ROWS_A_UNIT * S.block } },
    F1: { type: 'f64', length: S.n * S.block, role: 'state', pair: { with: 'F0', part: ROWS_A_UNIT * S.block } },
    // Each unit's change of each of the block's classes in the last step: `changes[u × block + class]`.
    changes: { type: 'f64', length: S.units * S.block, role: 'state' },
    // Each class's change after each step, summed over the units in their order: `classChange[t × classes + class]`.
    classChange: { type: 'f64', length: (S.maxIter + 1) * S.classes, role: 'state' },
    best: { type: 'f64', length: S.n, role: 'state' },
    bestClass: { type: 'i32', length: S.n, role: 'state' },
    rowSum: { type: 'f64', length: S.n, role: 'state' },
    // With `keep`, each labelled cell's value at its own class, folded with the rest.
    ownValue: { type: 'f64', length: S.own * S.n, role: 'state' },
    spread: { type: 'f64', length: S.dist * S.n * S.classes, role: 'state' },
    labels: { type: 'i32', length: S.n, role: 'output' },
    confidence: { type: 'f32', length: S.n, role: 'output' },
    distribution: { type: 'f64', length: S.dist * S.n * S.classes, role: 'output', over: 'spread' },
    // A row's products with the block's classes.
    acc: { type: 'f64', length: S.block, role: 'scratch' },
  }),

  phases: {
    // A range of rows: each cell's class where it is labelled; the labelled cells, the codes past the labeling's
    // categories, and the largest class of a labelled cell and of its number from the last (0 of either: none).
    census: {
      units: S => S.units,
      scratch: [],
      partial: 4,
      merged: 4,
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) {
          for (let t = 0; t < 2; t++) out[t] += parts[u * 4 + t];
          for (let t = 2; t < 4; t++) out[t] = Math.max(out[t], parts[u * 4 + t]);
        }
      },
      sends: (S, b) => b.seed,
      writes: (S, a, u, P, into) => into.write('seed', unitFirst(u), unitEnd(S, u)),
      run(c, u) {
        const { codes, unlabeled, seed } = c.v;
        const { classes } = c.S;
        const first = unitFirst(u);
        const end = unitEnd(c.S, u);
        // The cells read as no label ascend: those of this range start where the first at or past it is.
        let next = firstAtLeast(unlabeled, first);
        for (let i = first; i < end; i++) {
          const code = codes[i];
          seed[i] = -1;
          const told = next < unlabeled.length && unlabeled[next] === i;
          if (told) next++;
          if (code >= classes) c.part[1]++;
          else if (code >= 0 && !told) {
            seed[i] = code;
            c.part[0]++;
            c.part[2] = Math.max(c.part[2], code + 1);
            c.part[3] = Math.max(c.part[3], classes - code);
          }
        }
      },
    },

    // A range of rows: each cell's √d, its weights summed in their stored order; the cells with an edge.
    degrees: {
      units: S => S.units,
      rows: (S, u) => [unitFirst(u), unitEnd(S, u)],
      scratch: [],
      partial: 1,
      sends: (S, b) => b.scale,
      writes: (S, a, u, P, into) => into.write('scale', unitFirst(u), unitEnd(S, u)),
      run(c, u) {
        const { indptr, indices, data, scale } = c.v;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          let degree = 0;
          for (let e = indptr[i] - c.from.indices, to = indptr[i + 1] - c.from.indices; e < to; e++) if (indices[e] !== i) degree += data[e];
          scale[i] = degree > 0 ? Math.sqrt(degree) : 1;
          if (degree > 0) c.part[0]++;
        }
      },
    },

    // A range of rows of block a[0]: F⁰ = Y into the first snapshot.
    start: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.F0,
      writes: (S, a, u, P, into) => into.write('F0', unitFirst(u) * S.block, unitEnd(S, u) * S.block),
      run(c, u, a) {
        const { seed, F0 } = c.v;
        const { block: B } = c.S;
        const first = blockFirst(c.S, a[0] | 0);
        const base = c.from.F0 | 0;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          const own = seed[i] - first;
          const row = i * B - base;
          for (let k = 0; k < B; k++) F0[row + k] = k === own ? 1 : 0;
        }
      },
    },

    // A range of rows, step a[0] of block a[1]: the next snapshot from the one before, and each class's change.
    step: {
      units: S => S.units,
      rows: (S, u) => [unitFirst(u), unitEnd(S, u)],
      scratch: ['acc'],
      sends: (S, b) => b.F0 + b.changes,
      writes(S, a, u, P, into) {
        into.write(a[0] % 2 === 0 ? 'F1' : 'F0', unitFirst(u) * S.block, unitEnd(S, u) * S.block);
        into.write('changes', u * S.block, (u + 1) * S.block);
      },
      run(c, u, a) {
        const { indptr, indices, data, seed, scale, F0, F1, changes, acc } = c.v;
        const { block: B } = c.S;
        const t = a[0] | 0;
        const block = a[1] | 0;
        const from = t % 2 === 0 ? F0 : F1;
        const into = t % 2 === 0 ? F1 : F0;
        // Where each view starts (`c.from`): the one read is whole, the one written this worker's rows of it.
        const fromBase = (t % 2 === 0 ? c.from.F0 : c.from.F1) | 0;
        const intoBase = (t % 2 === 0 ? c.from.F1 : c.from.F0) | 0;
        const first = blockFirst(c.S, block);
        const width = blockWidth(c.S, block);
        const { alpha } = c.params;
        // (1 − α)·Y at a labelled cell's class, as scikit-learn's y_static holds it.
        const held = 1 - alpha;
        const changed = u * B;
        for (let k = 0; k < B; k++) changes[changed + k] = 0;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          for (let k = 0; k < width; k++) acc[k] = 0;
          const own = scale[i];
          for (let e = indptr[i] - c.from.indices, to = indptr[i + 1] - c.from.indices; e < to; e++) {
            const j = indices[e];
            if (j === i) continue;
            const s = data[e] / own / scale[j];
            const at = j * B - fromBase;
            for (let k = 0; k < width; k++) acc[k] += s * from[at + k];
          }
          const labelled = seed[i] - first;
          const row = i * B - fromBase;
          const written = i * B - intoBase;
          for (let k = 0; k < width; k++) {
            let value = alpha * acc[k];
            if (k === labelled) value += held;
            changes[changed + k] += Math.abs(value - from[row + k]);
            into[written + k] = value;
          }
        }
      },
    },

    // Block a[1]'s classes' change after step a[0] (each summed over the units in order) into `classChange`; answers
    // the change of every class after that step, the classes in ascending order (whole once every block has written
    // that step).
    tally: {
      units: () => 1,
      scratch: [],
      partial: 1,
      sends: (S, b) => b.classChange,
      writes: (S, a, u, P, into) => into.write('classChange', (a[0] | 0) * S.classes + blockFirst(S, a[1] | 0), (a[0] | 0) * S.classes + blockFirst(S, a[1] | 0) + blockWidth(S, a[1] | 0)),
      run(c, u, a) {
        const { changes, classChange } = c.v;
        const { units, classes, block: B } = c.S;
        const row = (a[0] | 0) * classes;
        const first = blockFirst(c.S, a[1] | 0);
        const width = blockWidth(c.S, a[1] | 0);
        for (let k = 0; k < width; k++) {
          let sum = 0;
          for (let unit = 0; unit < units; unit++) sum += changes[unit * B + k];
          classChange[row + first + k] = sum;
        }
        let total = 0;
        for (let k = 0; k < classes; k++) total += classChange[row + k];
        c.part[0] = total;
      },
    },

    // A range of rows, snapshot a[0] of block a[1]: each value into the cell's best class, best value and sum, the
    // classes in ascending order; with the distribution, the values as well.
    fold: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.best + b.bestClass + b.rowSum + b.ownValue + S.dist * S.n * S.block * 8,
      writes(S, a, u, P, into) {
        const from = unitFirst(u);
        const end = unitEnd(S, u);
        into.write('best', from, end);
        into.write('bestClass', from, end);
        into.write('rowSum', from, end);
        if (S.own === 1) into.write('ownValue', from, end);
        if (S.dist === 0) return;
        if (S.blocks === 1) {
          into.write('spread', from * S.classes, end * S.classes);
          return;
        }
        const first = blockFirst(S, a[1] | 0);
        const width = blockWidth(S, a[1] | 0);
        for (let i = from; i < end; i++) into.write('spread', i * S.classes + first, i * S.classes + first + width);
      },
      run(c, u, a) {
        const { F0, F1, seed, best, bestClass, rowSum, ownValue, spread } = c.v;
        const { block: B, classes, dist, own } = c.S;
        const snapshot = (a[0] | 0) % 2 === 0 ? F0 : F1;
        const base = ((a[0] | 0) % 2 === 0 ? c.from.F0 : c.from.F1) | 0;
        const block = a[1] | 0;
        const first = blockFirst(c.S, block);
        const width = blockWidth(c.S, block);
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          // The first block starts a cell's fold: no class yet, nothing summed.
          let top = block === 0 ? 0 : best[i];
          let topClass = block === 0 ? -1 : bestClass[i];
          let sum = block === 0 ? 0 : rowSum[i];
          const row = i * B - base;
          for (let k = 0; k < width; k++) {
            const value = snapshot[row + k];
            sum += value;
            if (value > top) {
              top = value;
              topClass = first + k;
            }
            if (dist === 1) spread[i * classes + first + k] = value;
          }
          best[i] = top;
          bestClass[i] = topClass;
          rowSum[i] = sum;
          // A labelled cell's own class is in exactly one block: its value is taken there.
          const at = seed[i] - first;
          if (own === 1 && at >= 0 && at < width) ownValue[i] = snapshot[row + at];
        }
      },
    },

    // A range of rows: each cell's label and confidence, and its row of F over its sum. Answers the cells filled,
    // those unreached and the labelled cells relabelled.
    finish: {
      units: S => S.units,
      scratch: [],
      partial: 3,
      sends: (S, b) => b.labels + b.confidence + b.spread,
      writes(S, a, u, P, into) {
        const from = unitFirst(u);
        const end = unitEnd(S, u);
        into.write('labels', from, end);
        into.write('confidence', from, end);
        if (S.dist === 1) into.write('spread', from * S.classes, end * S.classes);
      },
      run(c, u) {
        const { seed, best, bestClass, rowSum, ownValue, spread, labels, confidence } = c.v;
        const { classes, dist } = c.S;
        const kept = c.S.own === 1;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          const sum = rowSum[i];
          const own = seed[i];
          if (!(sum > 0)) {
            labels[i] = -1;
            confidence[i] = NaN;
            c.part[1]++;
            continue;
          }
          const keeps = kept && own >= 0;
          labels[i] = keeps ? own : bestClass[i];
          confidence[i] = Math.fround((keeps ? ownValue[i] : best[i]) / sum);
          if (own < 0) c.part[0]++;
          else if (bestClass[i] !== own) c.part[2]++;
          if (dist === 1) for (let k = i * classes, to = (i + 1) * classes; k < to; k++) spread[k] /= sum;
        }
      },
    },
  },

  *plan(S, params) {
    const summary = (labelled, steps, converged, change, [filled, unreached, relabelled]) => ({ cells: S.n, labelled, steps, converged, change, filled, unreached, relabelled });
    const [labelled, outside, last, first] = yield ['census'];
    if (outside > 0) refuse('label-spreading-code-outside', `${formatCountOf(outside, 'cell')} hold a code past the labeling's ${formatCountOf(S.classes, 'category', 'categories')}.`);
    const { maxIter, tol } = params;
    if (labelled === 0) throw new KernelRefusal('no-labeled-cell', { cells: S.n });
    // Of one class alone every cell reached is of it, whatever the graph.
    if (last - 1 === S.classes - first) throw new KernelRefusal('one-group', { cells: labelled });
    const [joined] = yield ['degrees'];
    if (joined === 0) throw new KernelRefusal('no-neighbors', { cells: S.n });
    // Every block but the first, to the last step whose change the stop can read.
    for (let block = S.blocks - 1; block > 0; block--) {
      yield ['start', block];
      for (let t = 0; t + 1 < maxIter; t++) {
        yield ['round', t + 1];
        yield ['step', t, block];
        yield ['tally', t + 1, block];
      }
    }
    // The first block, to the step the change of every class stops at.
    yield ['start', 0];
    let change = labelled;
    let read = change;
    let steps = 0;
    let converged = 0;
    while (steps < maxIter) {
      read = change;
      if (read < tol) {
        converged = 1;
        break;
      }
      yield ['round', steps + 1];
      yield ['step', steps, 0];
      // The change of the last step is never read: scikit-learn stops at maxIter without it.
      if (steps + 1 < maxIter) [change] = yield ['tally', steps + 1, 0];
      steps++;
    }
    yield ['fold', steps, 0];
    // The others again, to that step, folded in ascending class order.
    for (let block = 1; block < S.blocks; block++) {
      yield ['start', block];
      for (let t = 0; t < steps; t++) {
        yield ['round', t + 1];
        yield ['step', t, block];
      }
      yield ['fold', steps, block];
    }
    return { summary: summary(labelled, steps, converged, read, yield ['finish']) };
  },

  // The most a run does (`maxIter` steps): every block but the first twice over, the first once, each step a product
  // of the graph's entries with a block's classes, each entry's row found first (`FOUND_ROW`). The steps the data
  // decide (the stop), so the steps' work is the most (`atMost`); handed a run's summary (`done`), the work of the
  // steps it took.
  work(S, params, done) {
    const taken = done === undefined ? params.maxIter : done.steps;
    const { blocks } = S;
    const again = blocks - 1;
    // The other blocks run to the last step the stop can read whatever it stops at, then again to the steps taken.
    const steps = again * (params.maxIter - 1) + again * taken + taken;
    const tallies = again * (params.maxIter - 1) + Math.max(0, Math.min(taken, params.maxIter - 1));
    const starts = 2 * blocks - 1;
    const decided = done === undefined ? { atMost: true } : {};
    return [
      { phase: 'census', count: S.n + S.unlabeled, calls: 1 },
      { phase: 'degrees', count: S.n + S.entriesMost, calls: 1 },
      { phase: 'start', count: starts * S.n * S.block, calls: starts },
      { phase: 'step', count: steps * (S.entriesMost + S.n) * (FOUND_ROW + S.block), calls: steps, ...decided },
      { phase: 'tally', count: tallies * (S.units + 1) * S.block + tallies * S.classes, calls: tallies, ...decided },
      { phase: 'fold', count: S.n * S.classes, calls: blocks },
      { phase: 'finish', count: S.n * (1 + S.dist * S.classes), calls: 1 },
    ];
  },

  // One worker's nanoseconds for one count of each phase, for a price before this machine has run the program:
  // measured at Suo with a tenth of its cells labelled in its 69 cell types, in Node, on 10 workers sharing memory and
  // 4 handed over; the steps' in the page, in the middle of five datasets of 20 to 128 classes (developer doc 40,
  // label tools: label propagation). The steps' and the tallies' are of a run of the most steps, so a price, which is
  // of the most steps, holds against one; a run that stops sooner takes the share of it its steps are. The first
  // run's own rates take their place, each run measured at the steps it took.
  rates: {
    shared: { census: 25, degrees: 5.3, start: 7.7, step: 2.2, tally: 3.6, fold: 3.1, finish: 18 },
    handed: { census: 80, degrees: 3.7, start: 4.4, step: 3.8, tally: 57, fold: 2.2, finish: 13 },
  },

  rounds: { word: 'step', most: (S, params) => params.maxIter, atMost: true },

  examples: [
    {
      name: 'a tenth of the cells labelled in five classes, a class no cell holds, cells with no edge, the distribution',
      params: { classes: 6, alpha: 0.2, maxIter: 30, tol: 1e-3, distribution: true },
      inputs: rng => exampleInputs(rng, { n: 1500, classes: 6, used: 5, share: 10, alone: 3 }),
    },
    {
      name: 'the classes in blocks of two, every step to the last (tol 0)',
      params: { classes: 5, alpha: 0.5, maxIter: 6, tol: 0, distribution: true, blockClasses: 2 },
      inputs: rng => exampleInputs(rng, { n: 700, classes: 5, used: 5, share: 4, alone: 2, spare: 5 }),
    },
    {
      name: 'blocks of three classes that stop before the last step, no distribution',
      params: { classes: 7, alpha: 0.2, maxIter: 30, tol: 1e-3, distribution: false, blockClasses: 3 },
      inputs: rng => exampleInputs(rng, { n: 900, classes: 7, used: 7, share: 6 }),
    },
    {
      name: 'the cells of two categories read as no label, a labelled cell keeps its own class, blocks of two',
      params: { classes: 6, alpha: 0.2, maxIter: 30, tol: 1e-3, distribution: false, keep: true, blockClasses: 2 },
      inputs: rng => {
        const made = exampleInputs(rng, { n: 800, classes: 6, used: 6, share: 3 });
        made.unlabeled = Int32Array.from(Array.from(made.codes).flatMap((code, i) => (code === 1 || code === 4 ? [i] : [])));
        return made;
      },
    },
  ],
});

/**
 * An example's inputs: the example graph of `n` cells in `used` groups, and
 * a labeling of `classes` categories in which one cell in `share` is
 * labelled with its group's category, now and then another's.
 */
function exampleInputs(rng, { n, classes, used, share, alone = 0, spare = 0 }) {
  const graph = exampleGraph(rng, { n, groups: used, degree: 6, alone, spare });
  const codes = Int32Array.from({ length: n }, (_, i) => (rng.below(share) !== 0 ? -1 : rng.below(9) === 0 ? rng.below(used) : i % used));
  return { ...graph, codes, unlabeled: new Int32Array(0) };
}
