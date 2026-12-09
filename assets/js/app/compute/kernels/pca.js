/**
 * @fileoverview The numbers of the method `pca`: the principal components
 * of the selected genes, by randomized block Krylov iteration over the
 * matrix read as a stream (`numerics/programs/pca-krylov.js`), with each
 * cell's total over every gene first where the values need it
 * (`numerics/programs/matrix-totals.js`).
 *
 * Everything that decides a value a result of this method keeps is here or
 * in the programs it imports: this module and what it imports are the
 * method's code fingerprint (kind `compute:pca`). Its words are
 * `../methods/pca.js`.
 *
 * - `resolve(params, shape)`: the values read (`auto` resolved: log1p on
 *   counts, else as stored), the components the data hold (`krylovSizes`:
 *   one fewer than the cells and than the genes), the Krylov sizes, the
 *   target and the cells' totals source of log1p values, Pearson's clip.
 * - `chain(resolved, shape)`: a `matrix-totals` step over every gene when
 *   the totals are summed (log1p from a matrix with no stored total, and
 *   always for Pearson residuals, whose step also sums the selected genes),
 *   then `pca-krylov` over the selected genes. The selection's var
 *   positions are the `mask` input's (`positions`: every gene's when no
 *   selection is read); a stored total is the matrix input's `totals`.
 * - `elements`: the scores as `X_pca`, the loadings on every gene of the
 *   axis read as float32 (0 outside the selection, scanpy's `PCs`), the
 *   record scanpy writes (`uns['pca']`), with what scanpy's leaves out and
 *   a projection onto the components reads: each gene's mean the values
 *   were centred by (`mean`, when centred) and the divisor they were scaled
 *   by (`std`, when scaled), float32 on every gene of the axis, NaN outside
 *   the selection.
 * - `summary`: the components, the rank, the variance explained, the elbow.
 * - `ended`: a matrix read as counts that held a value that is not one,
 *   or one read as stored that held a value that is not finite.
 *
 * @module app/compute/kernels/pca
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { PCA_KRYLOV, krylovSizes } from '../../../numerics/programs/pca-krylov.js';
import { notCountsOf } from './counts.js';
import { KernelRefusal } from '../../../numerics/refusal.js';

/** The values PCA computes from, by the choice a recipe records. */
const LOG1P = 'log1p';
const PEARSON = 'pearson_residuals';
const STORED = 'stored';

/** The steps of a run, by whether the cells' totals are summed first. */
const stepsOf = resolved => {
  const { values, totals } = resolved.params;
  const summed = values === PEARSON || (values === LOG1P && totals.source === 'summed');
  return { summed, pca: summed ? 1 : 0 };
};

/**
 * The elbow of a scree: the points `(j, r_j)` put on [0, 1] on both axes,
 * the component furthest below the chord from the first point to the
 * last (ties to the earlier one); with fewer than three, the last.
 *
 * @param {ArrayLike<number>} ratio
 * @returns {number} A component, from 1
 */
export function elbowOf(ratio) {
  const k = ratio.length;
  if (k < 3) return k;
  let low = Infinity;
  let high = -Infinity;
  for (let j = 0; j < k; j++) {
    low = Math.min(low, ratio[j]);
    high = Math.max(high, ratio[j]);
  }
  const span = high > low ? high - low : 1;
  const first = (ratio[0] - low) / span;
  const last = (ratio[k - 1] - low) / span;
  let best = 0;
  let below = -Infinity;
  for (let j = 0; j < k; j++) {
    const x = j / (k - 1);
    const distance = first + (last - first) * x - (ratio[j] - low) / span;
    if (distance > below) {
      below = distance;
      best = j;
    }
  }
  return best + 1;
}

export const PCA_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, PCA_KRYLOV]),

  /**
   * @param {{n_comps: number, use_mask: boolean, values: string, zero_center: boolean, scale: boolean,
   *   theta: number, clip: number|null, random_state: number}} params - The method's options
   * @param {{cells: number, genesSelected: number, target_sum: number, totals: {source: string, key?: string},
   *   expression: {genes: number, holdsCounts: boolean|null}}} shape - The scope's cells, the genes the selection
   *   marks (every gene of the axis when none is read), the target and the cells' totals source of the
   *   Expression values, and the reader's facts of the matrix
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { holdsCounts } = shape.expression;
    const values = params.values === 'auto' ? (holdsCounts === true ? LOG1P : STORED) : params.values;
    if (values !== STORED && holdsCounts === false) throw new KernelRefusal('needs-counts', { values });
    if (shape.genesSelected === 0) throw new KernelRefusal('no-genes');
    // A component is of at least two cells and two genes (`krylovSizes` takes one fewer than each).
    if (shape.cells < 2 || shape.genesSelected < 2) throw new KernelRefusal('too-small', { cells: shape.cells, genes: shape.genesSelected });
    const { k, l, q } = krylovSizes({ components: params.n_comps, cells: shape.cells, genes: shape.genesSelected });
    const said = { values, n_comps: k, zero_center: params.zero_center, scale: params.scale, krylov: q, block: l };
    if (values === LOG1P) {
      const { source } = shape.totals;
      Object.assign(said, { target_sum: shape.target_sum, totals: source === 'stored' ? { source, key: shape.totals.key } : { source } });
    }
    // Pearson residuals are of each cell's total over every gene, always summed, clipped at √n unless told.
    if (values === PEARSON) Object.assign(said, { totals: { source: 'summed' }, theta: params.theta, clip: params.clip ?? Math.sqrt(shape.cells) });
    return { params: said, seed: params.random_state, columns: {} };
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, genesSelected: number}} shape
   */
  chain(resolved, shape) {
    const { values, n_comps: k, block: l, krylov: q, zero_center, scale } = resolved.params;
    const { summed, pca } = stepsOf(resolved);
    const n = shape.cells;
    const G = shape.genesSelected;
    const pearson = values === PEARSON;
    const steps = [];
    if (summed) {
      steps.push({ program: MATRIX_TOTALS, params: {}, inputLengths: { genes: pearson ? G : 0 }, links: {}, streams: { X: { matrix: 'matrix', order: 'scopeRow' } } });
    }
    const params = { values, k, l, q, seed: resolved.seed, zeroCenter: zero_center, scale };
    if (values === LOG1P) params.targetSum = resolved.params.target_sum;
    if (pearson) Object.assign(params, { theta: resolved.params.theta, clip: resolved.params.clip });
    const links = {};
    const inputLengths = { genes: G };
    if (summed) links.totals = { step: 0, output: 'total' };
    else inputLengths.totals = values === LOG1P ? n : 0;
    if (pearson) links.geneTotal = { step: 0, output: 'geneTotal' };
    else inputLengths.geneTotal = 0;
    steps.push({ program: PCA_KRYLOV, params, inputLengths, links, streams: { X: { matrix: 'matrix', order: 'scopeRow', genes: 'mask' } } });
    const positions = [{ step: pca, parts: { positions: 'genes' }, optional: {} }];
    if (pearson) positions.push({ step: 0, parts: { positions: 'genes' }, optional: {} });
    return {
      steps,
      takes: {
        mask: positions,
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(values === LOG1P && !summed ? { matrix: { step: pca, parts: { totals: 'totals' }, optional: {} } } : {}),
      },
      gives: { latent: { step: pca, parts: { values: 'scores' } } },
      reads: {
        loadings: { step: pca, output: 'loadings' }, variance: { step: pca, output: 'variance' }, ratio: { step: pca, output: 'ratio' },
        // The centre and the scale the record keeps, where the components are of them.
        ...(zero_center ? { means: { step: pca, output: 'means' } } : {}),
        ...(scale ? { stds: { step: pca, output: 'stds' } } : {}),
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
   * @param {{resolved: {params: Object}, shape: {cells: number, expression: {genes: number}}, inputs: Record<string, {key: string|null}>,
   *   arrays: Record<string, Record<string, any>>, read: Record<string, Float64Array>, filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, inputs, arrays, read, filled }) {
    const k = resolved.params.n_comps;
    const genes = shape.expression.genes;
    const positions = /** @type {Int32Array} */ (filled.mask.positions);
    // Each selected gene's loadings at its var position, rounded to float32 once; a gene outside the selection is 0.
    const loadings = new Float32Array(genes * k);
    for (let g = 0; g < positions.length; g++) loadings.set(read.loadings.subarray(g * k, (g + 1) * k), positions[g] * k);
    const mask = inputs.mask.key;
    const params = { zero_center: resolved.params.zero_center, use_highly_variable: mask === 'highly_variable', mask_var: mask };
    // scanpy records the layer it read; a matrix of the dataset's own (X, raw.X) names none.
    if (inputs.matrix.key !== null) params.layer = inputs.matrix.key;
    const record = { params, variance: Float32Array.from(read.variance), variance_ratio: Float32Array.from(read.ratio) };
    // Each selected gene's centre and divisor at its var position, rounded to float32 once; a gene outside the selection
    // has none (NaN).
    const onAxis = values => {
      const out = new Float32Array(genes).fill(NaN);
      for (let g = 0; g < positions.length; g++) out[positions[g]] = values[g];
      return out;
    };
    if (read.means !== undefined) record.mean = onAxis(read.means);
    if (read.stds !== undefined) record.std = onAxis(read.stds);
    return {
      latent: { array: { values: arrays.latent.values, shape: [shape.cells, k] } },
      loadings: { array: { values: loadings, shape: [genes, k] } },
      record: { value: record },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, read: Record<string, Float64Array>}} made
   */
  summary({ summaries, read }) {
    const pca = summaries[summaries.length - 1];
    const ratio = Array.from(read.ratio);
    let explained = 0;
    for (const share of ratio) explained += share;
    return {
      cells: pca.cells - pca.noTotal,
      genes: pca.genes,
      components: pca.components,
      rank: pca.rank,
      explained,
      first: ratio[0],
      elbow: elbowOf(ratio),
      left_out: pca.noTotal,
      variance_ratio: ratio,
    };
  },

  /**
   * The values it read that it cannot compute from (`counts.js`), or null.
   *
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  ended({ resolved, summaries, filled }) {
    const { nonFinite, negative, nonInteger } = summaries[summaries.length - 1];
    return notCountsOf({ nonFinite, negative, nonInteger }, filled.matrix?.['matrix@mask'], resolved.params.values !== STORED);
  },

  examples: Object.freeze([
    {
      name: 'log1p of counts on a selection, the totals summed over every gene',
      params: { n_comps: 6 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 140, genes: 36, density: 0.3, dropRows: [17], dropGenes: [4] }), { selected: gene => gene % 3 !== 1 }),
    },
    {
      name: 'log1p of counts by the stored totals, every gene, another seed',
      params: { n_comps: 4, random_state: 1 },
      run: rng => {
        const matrix = exampleCounts(rng, { rows: 110, genes: 24, density: 0.35 });
        const totals = Float64Array.from({ length: matrix.rows }, (_, row) => 1 + 3 * row);
        return exampleRun(matrix, { totals });
      },
    },
    {
      name: 'Pearson residuals on a selection, clipped, not centred',
      params: { n_comps: 5, values: PEARSON, zero_center: false },
      run: rng => exampleRun(exampleCounts(rng, { rows: 120, genes: 30, density: 0.3, dropGenes: [2] }), { selected: gene => gene % 4 !== 3 }),
    },
  ]),
});

/**
 * An example's shape and inputs on `matrix`: a selection of the genes
 * `selected` keeps (every gene when none), and the cells' totals stored when
 * given (else summed).
 *
 * @param {import('../../../numerics/pass/blocks.js').InMemoryMatrix} matrix
 * @param {{selected?: (gene: number) => boolean, totals?: Float64Array}} [of]
 */
function exampleRun(matrix, { selected, totals } = {}) {
  const positions = selected === undefined ? null : Int32Array.from({ length: matrix.genes }, (_, gene) => gene).filter(selected);
  return {
    shape: {
      cells: matrix.rows, genesSelected: positions?.length ?? matrix.genes, target_sum: 1e4,
      totals: totals === undefined ? { source: 'summed' } : { source: 'stored', key: 'total_counts' },
      expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    },
    inputs: {
      matrix: { key: null, parts: totals === undefined ? { matrix } : { matrix, totals } },
      mask: positions === null ? { key: null, parts: {} } : { key: 'highly_variable', parts: { positions } },
    },
  };
}
