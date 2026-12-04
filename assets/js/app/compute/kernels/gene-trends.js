/**
 * @fileoverview The numbers of the method `gene-trends`: each selected
 * gene's trend along a pseudotime, in every lineage, from the matrix read
 * as a stream (`numerics/programs/gene-trends-pass.js`), with each cell's
 * total over every gene first where the values are normalised from counts
 * (`numerics/programs/matrix-totals.js`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:gene-trends`): a change here makes every kept result of the
 * method again. Its words are in `../methods/gene-trends.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * - **The values** are the analyses': counts normalised to the Expression
 *   values target and log1p taken (by the cells' totals its one rule
 *   finds), or, from a matrix that holds no counts, the values as stored.
 * - **The pseudotime** is a numeric obs field the plan names
 *   (`shape.pseudotime`), read at the scope's rows; a cell with no value
 *   in it is in no bin.
 * - **The lineages** are the pseudotime's (`shape.pseudotime.lineages`, the
 *   fates frame's columns of the result whose pseudotime it is), each cell
 *   weighed by its row of that frame, read beside the pseudotime (its part
 *   `weights`); else one, `all`, which weighs every cell 1. The recipe holds them, and an
 *   output is written for each (`each: {list: 'lineages'}`), under a key a
 *   store can hold (`keysAt`: a stored frame's column `a:b` is `gene_trends_a_b`).
 * - **The genes** are the stream's: the selection the plan read (every
 *   gene of the axis where none is).
 * - **What it writes**, for each lineage: `varm['gene_trends_<lineage>']`,
 *   a data frame of a row a gene of the axis and a column a bin of the
 *   lineage's grid, named by the bin's centre as Python prints the float
 *   (Palantir's `df.columns.astype(str)`; a centre printed as the one
 *   before it, of a grid narrower than the floats tell apart, is a column
 *   of its own, `_2`: `portableColumnNames`), and `var['gene_trend_strength_<lineage>']`
 *   and `var['gene_trend_peak_<lineage>']`; a gene not selected holds NaN.
 *   Each is a view of the program's outputs, each lineage's apart.
 *
 * @module app/compute/kernels/gene-trends
 */

import { pythonFloatText } from '../../../utils/format-units.js';
import { portableColumnNames } from '../../../data/anndata/write/names.js';
import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { GENE_TRENDS_PASS } from '../../../numerics/programs/gene-trends-pass.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { notCountsOf } from './counts.js';
import { KernelRefusal } from '../../../numerics/refusal.js';

/** The values a recipe computes from, by the choice it records. */
const LOGNORM = 'lognorm';
const STORED = 'stored';

/** The one lineage of a pseudotime with no fates: every cell, weighed 1. */
export const ONE_LINEAGE = 'all';

/** Whether a recipe's lineages weigh the cells (a pseudotime's fates), not one lineage of every cell. */
const weighed = params => !(params.lineages.length === 1 && params.lineages[0] === ONE_LINEAGE);

/** Whether a recipe's values are of each cell's total summed over every gene (a step before the pass). */
const summed = params => params.values === LOGNORM && params.totals.source === 'summed';

export const GENE_TRENDS_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, GENE_TRENDS_PASS]),

  /**
   * @param {{pseudotime: string|null, n_bins: number, span: number}} params - The method's options
   * @param {{cells: number, genesSelected: number, target_sum: number, totals: {source: string, key?: string},
   *   expression: {genes: number, holdsCounts: boolean|null}, pseudotime?: {key: string, lineages: string[]|null}}} shape -
   *   The scope's cells, the genes the selection marks (every gene of the axis when none is read), the target and the
   *   cells' totals source of the Expression values, the reader's facts of the matrix, and the pseudotime read with its
   *   lineages (null: one)
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { holdsCounts } = shape.expression;
    if (shape.genesSelected === 0) throw new KernelRefusal('no-genes');
    const values = holdsCounts === true ? LOGNORM : STORED;
    const lineages = shape.pseudotime?.lineages ?? [ONE_LINEAGE];
    // The pseudotime as the plan found it (Automatic's choice), and its lineages.
    const said = { pseudotime: shape.pseudotime?.key ?? params.pseudotime ?? null, values, n_bins: params.n_bins, span: params.span, lineages: [...lineages] };
    if (values === LOGNORM) {
      // Normalised to the Expression values target, by the cells' totals its one rule finds.
      const { source } = shape.totals;
      Object.assign(said, { target_sum: shape.target_sum, totals: source === 'stored' ? { source, key: shape.totals.key } : { source } });
    }
    return { params: said, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, genesSelected: number, expression: {genes: number}}} shape
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const n = shape.cells;
    const L = params.lineages.length;
    const steps = [];
    const totalsSummed = summed(params);
    if (totalsSummed) steps.push({ program: MATRIX_TOTALS, params: {}, inputLengths: { genes: 0 }, links: {}, streams: { X: { matrix: 'matrix', order: 'scopeRow' } } });
    const pass = steps.length;
    const stored = params.values === LOGNORM && !totalsSummed;
    steps.push({
      program: GENE_TRENDS_PASS,
      params: {
        values: params.values, targetSum: params.target_sum ?? null, bins: params.n_bins, span: params.span, lineages: L, axis: shape.expression.genes,
      },
      inputLengths: {
        ...(totalsSummed ? {} : { totals: stored ? n : 0 }),
        pseudotime: n,
        // One lineage weighs every cell 1: no weight is handed over.
        weights: weighed(params) ? n * L : 0,
        genes: shape.genesSelected,
      },
      links: totalsSummed ? { totals: { step: 0, output: 'total' } } : {},
      streams: { X: { matrix: 'matrix', order: 'scopeRow', genes: 'genes' } },
    });
    return {
      steps,
      takes: {
        genes: { step: pass, parts: { positions: 'genes' }, optional: {} },
        // Each cell's weight in each lineage, beside its pseudotime: the fates frame the pseudotime names (`resolve.js`).
        pseudotime: { step: pass, parts: { values: 'pseudotime', ...(weighed(params) ? { weights: 'weights' } : {}) }, optional: {} },
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(stored ? { matrix: { step: pass, parts: { totals: 'totals' }, optional: {} } } : {}),
      },
      gives: {},
      reads: {
        trends: { step: pass, output: 'trends' }, strength: { step: pass, output: 'strength' }, peak: { step: pass, output: 'peak' },
        grid: { step: pass, output: 'grid' },
      },
    };
  },

  /**
   * Each lineage's trends, strengths and peaks: views of the outputs read, a lineage apart.
   *
   * @param {{resolved: {params: Object}, shape: {expression: {genes: number}}, read: Record<string, any>}} made
   */
  elements({ resolved, shape, read }) {
    const { lineages, n_bins: B } = resolved.params;
    const A = shape.expression.genes;
    const out = {};
    lineages.forEach((lineage, l) => {
      // Each lineage's grid ends where its own cells do: its columns are its own, each a name a store holds once
      // (two centres a grid's width cannot tell apart print alike).
      const columns = portableColumnNames(Array.from(read.grid.subarray(l * B, (l + 1) * B), pythonFloatText));
      out[`trends.${l}`] = { frame: { values: read.trends.subarray(l * A * B, (l + 1) * A * B), shape: [A, B], columns } };
      out[`strength.${l}`] = { column: { kind: 'numbers', values: read.strength.subarray(l * A, (l + 1) * A) } };
      out[`peak.${l}`] = { column: { kind: 'numbers', values: read.peak.subarray(l * A, (l + 1) * A) } };
    });
    return out;
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, summaries }) {
    const pass = summaries[summaries.length - 1];
    return {
      cells: pass.cells,
      genes: pass.genes,
      lineages: resolved.params.lineages.length,
      bins: pass.bins,
      binned: pass.binned,
      weighted: pass.weighed,
      non_finite: pass.nonFinite,
    };
  },

  /**
   * The values it read as counts that are not counts (`counts.js`), or null.
   *
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  ended({ resolved, summaries, filled }) {
    const { nonFinite, negative, nonInteger } = summaries[summaries.length - 1];
    // Read as stored, a value that is not finite is left out of its gene's sums and counted (the summary's non_finite).
    return resolved.params.values === LOGNORM ? notCountsOf({ nonFinite, negative, nonInteger }, filled.matrix?.['matrix@genes'], true) : null;
  },

  examples: Object.freeze([
    {
      name: 'log-normalised counts of a selection along a pseudotime of some cells, the totals summed over every gene',
      params: { n_bins: 16, span: 0.3 },
      run: rng => exampleRun(rng, exampleCounts(rng, { rows: 160, genes: 30, density: 0.3, dropRows: [11], dropGenes: [6] }), { selected: gene => gene % 4 !== 1 }),
    },
    {
      name: 'every gene by the stored totals, a pseudotime of every cell',
      params: { n_bins: 8, span: 0.5 },
      run: rng => {
        const matrix = exampleCounts(rng, { rows: 120, genes: 18, density: 0.35 });
        return exampleRun(rng, matrix, { totals: Float64Array.from({ length: matrix.rows }, (_, row) => 5 + 2 * row), missing: 0 });
      },
    },
    {
      name: 'three lineages, a Palantir pseudotime\'s fates, a cell of no fate',
      params: { pseudotime: 'palantir_pseudotime', n_bins: 10, span: 0.4 },
      run: rng => exampleRun(rng, exampleCounts(rng, { rows: 150, genes: 20, density: 0.3 }), { selected: gene => gene % 3 !== 0, lineages: ['Alpha', 'Beta', 'Delta'] }),
    },
  ]),
});

/**
 * An example's shape and inputs on `matrix`: a selection of the genes
 * `selected` keeps (every gene when none), the cells' totals stored when
 * given (else summed), a pseudotime drawn for the cells, every `missing`-th
 * cell without one, and (`lineages`) the cells' fates, which weigh each into
 * each lineage: shares that sum to 1, the first cell with none.
 *
 * @param {{unit: () => number}} rng
 * @param {import('../../../numerics/pass/blocks.js').InMemoryMatrix} matrix
 * @param {{selected?: (gene: number) => boolean, totals?: Float64Array, missing?: number, lineages?: string[]|null}} [of]
 */
function exampleRun(rng, matrix, { selected, totals, missing = 9, lineages = null } = {}) {
  const positions = selected === undefined ? null : Int32Array.from({ length: matrix.genes }, (_, gene) => gene).filter(selected);
  const pseudotime = Float64Array.from({ length: matrix.rows }, (_, cell) => (missing > 0 && cell % missing === 0 ? NaN : rng.unit()));
  const key = lineages === null ? 'dpt_pseudotime' : 'palantir_pseudotime';
  return {
    shape: {
      cells: matrix.rows, genesSelected: positions?.length ?? matrix.genes, target_sum: 1e4,
      totals: totals === undefined ? { source: 'summed' } : { source: 'stored', key: 'total_counts' },
      expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
      pseudotime: { key, lineages },
    },
    inputs: {
      matrix: { key: null, parts: totals === undefined ? { matrix } : { matrix, totals } },
      genes: positions === null ? { key: null, parts: {} } : { key: 'highly_variable', parts: { positions } },
      pseudotime: { key, parts: { values: pseudotime, ...(lineages === null ? {} : { weights: exampleFates(rng, matrix.rows, lineages.length) }) } },
    },
  };
}

/**
 * A fates frame's values for an example: each cell's share of each of
 * `lineages`, the first cell with none (NaN). A share is a draw cubed by
 * multiplication, which IEEE 754 rounds exactly, so the input is the same
 * bits in every engine (`**` is not).
 */
function exampleFates(rng, cells, lineages) {
  const fates = new Float32Array(cells * lineages);
  for (let cell = 0; cell < cells; cell++) {
    const drawn = Array.from({ length: lineages }, () => {
      const draw = rng.unit();
      return draw * draw * draw;
    });
    const sum = drawn.reduce((total, share) => total + share, 0);
    for (let l = 0; l < lineages; l++) fates[cell * lineages + l] = cell === 0 ? NaN : drawn[l] / sum;
  }
  return fates;
}
