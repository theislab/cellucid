/**
 * @fileoverview The numbers of the method `combat`: the principal
 * components of the selected genes with each batch's difference in mean and
 * spread taken out of every gene, as scanpy's `pp.combat` followed by its
 * `pp.pca`, without the corrected matrix ever being made.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:combat`): a change here makes every kept result of the method
 * again. Its words are `../methods/combat.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * Within the cells of one batch and one combination of the fields kept (a
 * **stratum**), ComBat's correction of a gene is a straight line, `corrected
 * = scale · value + shift`. The chain (`numerics/programs/`):
 * 1. `matrix-totals`: each cell's total over every gene, where the values
 *    are log-normalised and no total is stored;
 * 2. `combat-moments`: each gene's mean and squared deviations in each
 *    stratum, in one traversal of the matrix;
 * 3. `combat-lines`: ComBat's fit, priors and iteration on those, and the
 *    lines they make;
 * 4. `pca-krylov` with the lines (`lines`): the components of the corrected
 *    values, each made as its entry is read.
 *
 * **Sized by its fields' codes** (`sizedBy`): the strata and the columns of
 * the design, which the codes on the page say before the chain is laid out
 * (`crossedBatches`). What they say it cannot be computed from is refused
 * there: cells of no batch or of no value of a field kept, one batch, a
 * batch of one cell, and a field kept that follows the batches, whose
 * differences and theirs no least squares tells apart.
 *
 * `elements`: the decomposition as PCA's (`pca.js` `decompositionOf`), and
 * the lines as two tables of the genes, `scale` a column a batch and
 * `shift` a column a stratum (float32, NaN for a gene that was not used),
 * from which the corrected matrix is rebuilt.
 *
 * @module app/compute/kernels/combat
 */

import { portableColumnNames } from '../../../data/anndata/write/names.js';
import { designRank, designRankColumnsAt, designRankLength, designRankMatrixAt } from '../../../numerics/linear-models/limma.js';
import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { COMBAT_LINES } from '../../../numerics/programs/combat-lines.js';
import { COMBAT_MOMENTS } from '../../../numerics/programs/combat-moments.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { PCA_KRYLOV, krylovSizes } from '../../../numerics/programs/pca-krylov.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { batchesIn, crossed, requireBatchOfEveryCell, requireBatchSizes, requireTwoBatches } from './batches.js';
import { estimatedOf, notCountsOf } from './counts.js';
import { totalsMade, totalsRecipe, totalsStep } from './cell-totals.js';
import { targetSumOf } from './facts/cell-totals.js';
import { componentNumbers, componentValues, decompositionOf } from './pca.js';

const LOG1P = 'log1p';

/** The fewest cells of a batch: its spread is taken of them. */
const BATCH_LEAST = 2;

/**
 * What sizing takes a cell before this page measured it: the batches' codes counted and placed, and each field kept
 * crossed with them (developer doc 40, ComBat).
 */
const SIZING_CELL_NS = Object.freeze({ batches: 7, field: 40 });

/** The cells a step of the sizing reads before the page draws. */
const SIZING_CELLS = 1 << 18;

/** The batches a chain laid out before its fields' codes are read is priced at: the fewest it corrects. */
const BATCHES_UNSIZED = 2;

/** What joins a batch and the values of the fields kept in the name of a stratum. */
const STRATUM_JOINT = ' & ';

/**
 * What the fields' codes say of the cells before the chain.
 *
 * @typedef {Object} CrossedBatches
 * @property {import('./batches.js').BatchesHeld} held - The batches
 * @property {{at: number, cells: number}|null} unsaid - The first field kept that some cells have no value of, and how many
 * @property {number[]|null} follow - The fields kept that follow the batches: the first that does, after those it does
 *   so with (of one field alone, that one); null where none does
 * @property {Int32Array|null} stratumOf - Each cell's stratum (null where some cells are of none)
 * @property {string[]} strata - Each stratum by its names: the batch's, then each field's value, joined (`STRATUM_JOINT`)
 * @property {Int32Array} columnsOf - By stratum, the columns of the design that are 1 there: its batch's place, then one
 *   a field kept, −1 for none
 * @property {number} columns - The design's
 */

/** The steps of a run, by whether the cells' totals are summed first. */
const stepsOf = ({ params: { totals } }) => {
  const summed = totalsMade(totals);
  const first = summed ? 1 : 0;
  return { summed, moments: first, lines: first + 1, pca: first + 2 };
};

/** The runs of the sizing's steps over `n` cells, the page drawing between them. */
function* cellRuns(n) {
  for (let from = 0; from < n; from += SIZING_CELLS) {
    if (from > 0) yield null;
    yield /** @type {[number, number]} */ ([from, Math.min(n, from + SIZING_CELLS)]);
  }
}

/**
 * The strata of the cells: the batches, then each field's values crossed
 * with what was crossed before it, in the order of the batches and of each
 * field's categories.
 *
 * @param {Int32Array} batch - Codes, each of a category that holds a cell
 * @param {Int32Array[]} fields - Codes, none missing
 * @param {number[]} levels - Each field's categories
 * @param {ReadonlyArray<{code: number}>} batches
 * @param {number} categories - The batch field's
 * @returns {Generator<undefined, {stratumOf: Int32Array, places: number[][]}, void>} `places`: by stratum, its batch's
 *   place, then each field's code
 */
function* strataOf(batch, fields, levels, batches, categories) {
  const placeOf = new Int32Array(categories);
  batches.forEach(({ code }, place) => { placeOf[code] = place; });
  const stratumOf = new Int32Array(batch.length);
  for (const run of cellRuns(batch.length)) {
    if (run === null) yield;
    else for (let cell = run[0]; cell < run[1]; cell++) stratumOf[cell] = placeOf[batch[cell]];
  }
  let places = batches.map((_, place) => [place]);
  for (let f = 0; f < fields.length; f++) {
    const met = yield* crossed(stratumOf, fields[f], levels[f]);
    const before = places;
    places = met.map(pair => [...before[Math.floor(pair / levels[f])], pair % levels[f]]);
  }
  if (fields.length === 0) return { stratumOf, places };
  const before = (a, b) => {
    const at = a.findIndex((value, i) => value !== b[i]);
    return a[at] - b[at];
  };
  yield;
  const order = Array.from(places.keys()).sort((a, b) => before(places[a], places[b]));
  yield;
  const rank = new Int32Array(order.length);
  order.forEach((stratum, at) => { rank[stratum] = at; });
  for (const run of cellRuns(batch.length)) {
    if (run === null) yield;
    else for (let cell = run[0]; cell < run[1]; cell++) stratumOf[cell] = rank[stratumOf[cell]];
  }
  return { stratumOf, places: order.map(stratum => places[stratum]) };
}

/**
 * Whether the batches are tied to each other by the values of one field:
 * from any batch to any other by batches that share a value. Where they
 * are not, a shift of the batches on one side and of the field's values
 * there cancel, and the fit has no single solution; where they are, it has.
 *
 * @param {number[][]} places - `strataOf`'s
 * @param {number} f - The field's place among those kept
 * @param {number} batches
 */
function tiesBatches(places, f, batches) {
  const parent = Array.from({ length: batches }, (_, batch) => batch);
  const root = batch => {
    let at = batch;
    while (parent[at] !== at) at = parent[at];
    parent[batch] = at;
    return at;
  };
  const batchOf = new Map();
  let parts = batches;
  for (const place of places) {
    const [batch] = place;
    const value = place[1 + f];
    if (!batchOf.has(value)) batchOf.set(value, batch);
    const [a, b] = [root(batchOf.get(value)), root(batch)];
    if (a !== b) {
      parent[a] = b;
      parts--;
    }
  }
  return parts === 1;
}

/**
 * The design of the strata: a column a batch, then a column for each value
 * but the first of each field kept that is no combination of those before
 * it (a field nested in another adds only what it says beside it), which
 * leaves the fit the same; or the fields that follow the batches.
 *
 * @param {number[][]} places - `strataOf`'s
 * @param {number} batches
 * @param {number} fields
 * @returns {{follow: number[]|null, columnsOf: Int32Array, columns: number}}
 */
function designOf(places, batches, fields) {
  const kept = Array.from({ length: fields }, (_, f) => f);
  const width = 1 + fields;
  const columnsOf = new Int32Array(places.length * width).fill(-1);
  places.forEach(([batch], stratum) => { columnsOf[stratum * width] = batch; });
  const alone = kept.find(f => !tiesBatches(places, f, batches));
  if (alone !== undefined) return { follow: [alone], columnsOf, columns: batches };
  // Each field's values among the cells, but its first: the reference the others are measured from.
  let columns = kept.flatMap(f => {
    const codes = new Set();
    for (const place of places) codes.add(place[1 + f]);
    return [...codes].sort((a, b) => a - b).slice(1).map(code => ({ f, code }));
  });
  if (fields > 1) {
    const all = independentOf(places, columns, batches, fields);
    if (all.batches < batches - 1) {
      // The first field that, with those before it, follows the batches: every field alone does not.
      const last = kept.slice(1).find(f => independentOf(places, columns.filter(column => column.f <= f), batches, fields).batches < batches - 1);
      return { follow: kept.slice(0, last + 1), columnsOf, columns: batches };
    }
    columns = all.columns;
  }
  const columnAt = columnsByCode(columns, fields);
  places.forEach((place, stratum) => {
    for (let f = 0; f < fields; f++) {
      const at = columnAt[f].get(place[1 + f]);
      if (at !== undefined) columnsOf[stratum * width + 1 + f] = batches + at;
    }
  });
  return { follow: null, columnsOf, columns: batches + columns.length };
}

/** By field: the place of each of its codes that has a column among `columns`. */
function columnsByCode(columns, fields) {
  const byCode = Array.from({ length: fields }, () => new Map());
  columns.forEach(({ f, code }, at) => byCode[f].set(code, at));
  return byCode;
}

/**
 * The columns of the fields kept that are no combination of the intercept
 * and those before them, and how many of the batches' but the first are no
 * combination of all of those, by the one rule a design's rank is told by
 * (`limma.js` `designRank`). It reads the columns' products with each other
 * (whole numbers: the strata two columns are both 1 in), whose columns
 * combine as the design's own do, so its work after one pass over the
 * strata is by the columns, however many strata there are.
 */
function independentOf(places, columns, batches, fields) {
  const width = 1 + columns.length + batches - 1;
  const work = new Float64Array(designRankLength(width, width));
  const products = work.subarray(designRankMatrixAt(0, width), designRankMatrixAt(0, width) + width * width);
  const columnAt = columnsByCode(columns, fields);
  const ones = new Int32Array(2 + fields);
  for (const place of places) {
    // The columns that are 1 in this stratum: the intercept, its fields' values', its batch's.
    let held = 1;
    for (let f = 0; f < fields; f++) {
      const at = columnAt[f].get(place[1 + f]);
      if (at !== undefined) ones[held++] = 1 + at;
    }
    if (place[0] > 0) ones[held++] = columns.length + place[0];
    for (let a = 0; a < held; a++) for (let b = 0; b < held; b++) products[ones[a] * width + ones[b]]++;
  }
  const rank = designRank(work, 0, width, width);
  const independent = Array.from(work.subarray(designRankColumnsAt(0), designRankColumnsAt(0) + rank));
  return {
    columns: independent.filter(at => at > 0 && at <= columns.length).map(at => columns[at - 1]),
    batches: independent.filter(at => at > columns.length).length,
  };
}

/**
 * The batches and the fields kept, crossed (`CrossedBatches`), in steps a
 * page draws between.
 *
 * @param {{batch: Int32Array, covariates: Int32Array[]}} read - In the scope's order, −1 for none
 * @param {{batch: string[], covariates: string[][]}} names - Each field's categories
 * @returns {Generator<undefined, CrossedBatches, void>}
 */
function* crossedBatches({ batch, covariates }, names) {
  const held = yield* batchesIn(batch, names.batch);
  const none = { held, unsaid: null, follow: null, stratumOf: null, strata: [], columnsOf: new Int32Array(0), columns: 0 };
  if (held.without > 0) return none;
  for (let f = 0; f < covariates.length; f++) {
    let cells = 0;
    for (const run of cellRuns(batch.length)) {
      if (run === null) yield;
      else for (let cell = run[0]; cell < run[1]; cell++) if (covariates[f][cell] < 0) cells++;
    }
    if (cells > 0) return { ...none, unsaid: { at: f, cells } };
  }
  const { stratumOf, places } = yield* strataOf(batch, covariates, names.covariates.map(categories => categories.length), held.batches, names.batch.length);
  yield;
  const strata = places.map(([place, ...codes]) => [held.batches[place].name, ...codes.map((code, f) => names.covariates[f][code])].join(STRATUM_JOINT));
  yield;
  return { ...none, stratumOf, strata, ...designOf(places, held.batches.length, covariates.length) };
}

/** Refuse what the fields' codes say ComBat cannot correct (module overview). */
function requireCorrectable({ batch_key: field, covariates }, { held, unsaid, follow }) {
  requireBatchOfEveryCell(field, held);
  requireTwoBatches([{ field, held }]);
  requireBatchSizes(field, held, BATCH_LEAST);
  if (unsaid !== null) throw new KernelRefusal('cells-without-covariate', { field: covariates[unsaid.at], cells: unsaid.cells });
  if (follow !== null) throw new KernelRefusal('covariate-follows-batches', { batch: field, fields: follow.map(f => covariates[f]) });
}

export const COMBAT_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, COMBAT_MOMENTS, COMBAT_LINES, PCA_KRYLOV]),

  /**
   * @param {{batch_key: string|null, covariates: string[]|null, n_comps: number, values: string, random_state: number}} params -
   *   The method's options
   * @param {{cells: number, genesSelected: number, target_sum: number, totals: {source: string, key?: string},
   *   expression: {genes: number, holdsCounts: boolean|null}}} shape - As `pca.js` `resolve` reads it
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const values = componentValues(params.values, shape);
    const covariates = params.covariates ?? null;
    // A batch field a plan names none of is refused at the chain, so the docs' recipe of the defaults resolves.
    if (covariates !== null && covariates.includes(params.batch_key)) throw new KernelRefusal('batch-kept', { field: params.batch_key });
    const { k, l, q } = krylovSizes({ components: params.n_comps, cells: shape.cells, genes: shape.genesSelected });
    return {
      params: { batch_key: params.batch_key ?? null, covariates, values, n_comps: k, krylov: q, block: l, ...(values === LOG1P ? { ...totalsRecipe(shape), ...estimatedOf(shape.expression) } : {}) },
      seed: params.random_state, columns: {},
    };
  },

  /** The strata of the cells and the design, read of the batches' and the kept fields' codes on the page in steps a task. */
  sizedBy: Object.freeze({
    roles: Object.freeze(['batch', 'covariates']),
    *sizes(shape, read, names) {
      return yield* crossedBatches(read, names);
    },
    /** A series a number of fields kept: each is crossed in a pass of its own. */
    measured: ({ labelings }) => {
      const kept = Object.keys(labelings ?? {}).filter(role => role.startsWith('covariates.')).length;
      return { series: `${kept} kept`, cellNs: SIZING_CELL_NS.batches + kept * SIZING_CELL_NS.field };
    },
  }),

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, genesSelected: number, sized?: CrossedBatches|null}} shape
   */
  chain(resolved, shape) {
    const { batch_key, covariates, values, n_comps: k, block: l, krylov: q } = resolved.params;
    const { summed, moments, lines, pca } = stepsOf(resolved);
    if (batch_key === null) throw new KernelRefusal('needs-batch');
    const sized = shape.sized ?? null;
    if (sized !== null) requireCorrectable(resolved.params, sized);
    const n = shape.cells;
    const G = shape.genesSelected;
    const fields = covariates?.length ?? 0;
    const batches = sized?.held.batches.length ?? BATCHES_UNSIZED;
    const strata = sized?.strata.length ?? BATCHES_UNSIZED;
    const columns = sized?.columns ?? BATCHES_UNSIZED;
    const read = { values, ...(values === LOG1P ? { targetSum: targetSumOf(resolved.params), estimated: resolved.params.estimated === true } : {}) };
    const matrix = { X: { matrix: 'matrix', order: 'scopeRow', genes: 'mask' } };
    const totalsLink = summed ? { totals: { step: 0, output: 'total' } } : {};
    const totalsLength = summed ? {} : { totals: values === LOG1P ? n : 0 };
    const positions = { parts: { positions: 'genes' }, optional: {} };
    const totals = { parts: { totals: 'totals' }, optional: {} };
    return {
      steps: [
        ...(summed ? [totalsStep(resolved.params.totals)] : []),
        { program: COMBAT_MOMENTS, params: { ...read, strata }, inputLengths: { ...totalsLength, stratumOf: n }, links: totalsLink, streams: matrix },
        {
          program: COMBAT_LINES, params: { batches, columns, strata, fields }, inputLengths: { columnsOf: strata * (1 + fields) },
          links: { mean: { step: moments, output: 'mean' }, square: { step: moments, output: 'square' }, cells: { step: moments, output: 'cells' } },
        },
        {
          program: PCA_KRYLOV, params: { ...read, k, l, q, seed: resolved.seed, zeroCenter: true, scale: false, lines: strata },
          inputLengths: { ...totalsLength, genes: G, geneTotal: 0, stratumOf: n },
          links: {
            ...totalsLink, lineScale: { step: lines, output: 'scale' }, lineShift: { step: lines, output: 'shift' },
            lineMean: { step: lines, output: 'center' }, lineVariance: { step: lines, output: 'spread' },
          },
          streams: matrix,
        },
      ],
      // Laid out before the codes are read (a price): each stratum a batch of its own.
      given: [
        ...[moments, pca].map(step => ({ step, input: 'stratumOf', ofCells: sized?.stratumOf ?? null })),
        { step: lines, input: 'columnsOf', values: sized?.columnsOf ?? Int32Array.from({ length: strata * (1 + fields) }, (_, at) => (at % (1 + fields) === 0 ? at / (1 + fields) : -1)) },
      ],
      takes: {
        mask: { step: pca, ...positions },
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(values === LOG1P && !summed ? { matrix: [{ step: moments, ...totals }, { step: pca, ...totals }] } : {}),
      },
      gives: { latent: { step: pca, parts: { values: 'scores' } } },
      reads: {
        loadings: { step: pca, output: 'loadings' }, variance: { step: pca, output: 'variance' }, ratio: { step: pca, output: 'ratio' }, means: { step: pca, output: 'means' },
        scale: { step: lines, output: 'scale' }, shift: { step: lines, output: 'shift' }, passes: { step: lines, output: 'passes' },
      },
    };
  },

  /**
   * The columns of the scores and the loadings, before they are made.
   *
   * @param {{params: {n_comps: number}}} resolved
   * @returns {{latent: number, loadings: number}}
   */
  widths(resolved) {
    return { latent: resolved.params.n_comps, loadings: resolved.params.n_comps };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number, expression: {genes: number}, sized: CrossedBatches}, inputs: Record<string, {key: string|null}>,
   *   arrays: Record<string, Record<string, any>>, read: Record<string, any>, filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, inputs, arrays, read, filled }) {
    const { params } = resolved;
    const { held, strata, columnsOf } = shape.sized;
    const { batches } = held;
    const C = strata.length;
    const width = 1 + (params.covariates?.length ?? 0);
    const positions = /** @type {Int32Array} */ (filled.mask.positions);
    const { latent, loadings, record } = decompositionOf({
      k: params.n_comps, shape, scores: arrays.latent.values, positions, read, inputs, params: { zero_center: true },
    });
    const genes = shape.expression.genes;
    /** A table of the axis's genes: column c the number `from` holds of the stratum `strataAt[c]`, float32, NaN for a gene not used. */
    const table = (from, strataAt, names) => {
      const B = strataAt.length;
      const out = new Float32Array(genes * B).fill(NaN);
      for (let g = 0; g < positions.length; g++) for (let c = 0; c < B; c++) out[positions[g] * B + c] = from[g * C + strataAt[c]];
      return { frame: { values: out, shape: [genes, B], columns: portableColumnNames(names) } };
    };
    /** The first stratum of each batch: the scale is the batch's. */
    const firsts = batches.map((_, batch) => strata.findIndex((__, stratum) => columnsOf[stratum * width] === batch));
    return {
      latent, loadings,
      record: {
        value: {
          ...record,
          // What was taken out: the columns of the two tables by their names, which a store may have had to change.
          combat: {
            batch_key: params.batch_key, covariates: params.covariates ?? [], batches: batches.map(({ name }) => name), batch_cells: Int32Array.from(batches, ({ cells }) => cells),
            strata, iterations: Int32Array.from(read.passes),
          },
        },
      },
      scale: table(read.scale, firsts, batches.map(({ name }) => name)),
      shift: table(read.shift, strata.map((_, stratum) => stratum), strata),
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {sized: CrossedBatches}, summaries: Array<Record<string, number>>, read: Record<string, any>}} made
   */
  summary({ shape, summaries, read }) {
    const [lines, pca] = summaries.slice(-2);
    return {
      ...componentNumbers(pca, read.ratio),
      batches: shape.sized.held.batches.length,
      unvarying: lines.genes - lines.vary,
      iterations: Array.from(read.passes).reduce((most, passes) => Math.max(most, passes), 0),
    };
  },

  /**
   * The values it read that it cannot compute from (`counts.js`), or null.
   *
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  ended({ resolved, summaries, filled }) {
    return notCountsOf(summaries[stepsOf(resolved).moments], filled.matrix?.['matrix@mask'], resolved.params.values === LOG1P, resolved.params.estimated);
  },

  examples: Object.freeze([
    {
      name: 'log1p of counts on a selection in three batches, the totals summed, a gene of no count',
      params: { batch_key: 'batch', n_comps: 5 },
      run: rng => exampleRun(rng, exampleCounts(rng, { rows: 150, genes: 32, density: 0.35, dropRows: [21], dropGenes: [6] }), { batches: 3, selected: gene => gene % 5 !== 2 }),
    },
    {
      name: 'log1p of counts by the stored totals, every gene, two fields kept, one nested in the other',
      params: { batch_key: 'batch', covariates: ['type', 'fine'], n_comps: 4, random_state: 2 },
      run: rng => {
        const matrix = exampleCounts(rng, { rows: 160, genes: 22, density: 0.4 });
        return exampleRun(rng, matrix, { batches: 2, levels: [2, 4], totals: Float64Array.from({ length: matrix.rows }, (_, row) => 5 + 2 * row) });
      },
    },
    {
      name: 'values as stored in two batches, a field kept',
      params: { batch_key: 'batch', covariates: ['type'], values: 'stored', n_comps: 4 },
      run: rng => exampleRun(rng, exampleCounts(rng, { rows: 120, genes: 20, density: 0.5, real: true }), { batches: 2, levels: [3] }),
    },
  ]),
});

/**
 * An example's shape and inputs on `matrix`: the cells in `batches` batches
 * and, for each of `levels`, a field kept of that many values (drawn; each
 * the coarser of the one after it, so a second is nested in no batch and in
 * the first), a selection of the genes `selected` keeps (every gene when
 * none), and the cells' totals stored when given (else summed); sized as a
 * plan sizes them.
 *
 * @param {{below: (n: number) => number}} rng
 * @param {import('../../../numerics/pass/blocks.js').InMemoryMatrix} matrix
 * @param {{batches: number, levels?: number[], selected?: (gene: number) => boolean, totals?: Float64Array}} of
 */
function exampleRun(rng, matrix, { batches, levels = [], selected, totals }) {
  const positions = selected === undefined ? null : Int32Array.from({ length: matrix.genes }, (_, gene) => gene).filter(selected);
  const batch = Int32Array.from({ length: matrix.rows }, () => rng.below(batches));
  const finest = Int32Array.from({ length: matrix.rows }, () => rng.below(levels.at(-1) ?? 1));
  const covariates = levels.map(count => finest.map(code => Math.floor((code * count) / levels.at(-1))));
  const categories = (stem, count) => Array.from({ length: count }, (_, at) => `${stem}${at}`);
  const names = { batch: categories('b', batches), covariates: levels.map((count, f) => categories(`v${f}_`, count)) };
  const shape = {
    cells: matrix.rows, genesSelected: positions?.length ?? matrix.genes, target_sum: 1e4,
    totals: totals === undefined ? { source: 'summed' } : { source: 'stored', key: 'total_counts' },
    expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  };
  const sizes = crossedBatches({ batch, covariates }, names);
  let step;
  do step = sizes.next(); while (step.done !== true);
  const labeling = (key, codes, all) => ({ key, parts: { codes }, answers: { codes: { categories: all } } });
  return {
    shape: { ...shape, sized: step.value },
    inputs: {
      matrix: { key: null, parts: totals === undefined ? { matrix } : { matrix, totals } },
      mask: positions === null ? { key: null, parts: {} } : { key: 'highly_variable', parts: { positions } },
      batch: labeling('batch', batch, names.batch),
      ...Object.fromEntries(covariates.map((codes, f) => [`covariates.${f}`, labeling(['type', 'fine'][f], codes, names.covariates[f])])),
    },
  };
}
