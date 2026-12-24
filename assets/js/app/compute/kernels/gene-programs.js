/**
 * @fileoverview The numbers of the method `gene-programs`: sets of genes
 * that move together, and how much of each every cell uses, by consensus
 * non-negative matrix factorization (cNMF, Kotliar et al. 2019). A run is:
 *
 * 1. each cell's total over every gene, where the values are normalised and
 *    no total is stored (`matrix-totals`);
 * 2. the selected genes' values laid out cell by cell, each gene over its
 *    standard deviation, of every cell or of a sample (`cell-rows`);
 * 3. the factorization from many random starts (`nmf`);
 * 4. what most starts agree on, and how well they agree
 *    (`program-consensus`);
 * 5. each cell's usage of each program and each gene's score, over every
 *    cell and every gene (`program-usages`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:gene-programs`): a change here makes every kept result of the
 * method again. Its words are in `../methods/gene-programs.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * - **The values.** The programs are found in the values as they are, each
 *   gene over its standard deviation. Only the scores and the last usage
 *   read them normalised to one total a cell (`TARGET_SUM`, cNMF's
 *   transcripts per million), which Automatic does on counts; another
 *   matrix is read as stored.
 * - **A sample.** `learn_from` finds the programs in fewer cells, drawn
 *   evenly from the samples of the sample field where there is one; every
 *   cell is then given its usages. As many cells as there are, or more, is
 *   every cell, and the recipe says so.
 * - **Several numbers of programs** (the method's sweep of `numbers`) are
 *   one chain of the same steps, each number fitted from the starts a run of
 *   it alone draws, so a rung is the very result such a run makes.
 * - **What it writes**: the usages, a table of the cells with a column a
 *   program, 1 in all; the scores, a table of the genes with the same
 *   columns; the record: how well the starts agree, the error, and of each
 *   program its share of the usage, the share of the starts it came back
 *   in, how it follows the cells' totals, and the sample that uses it most.
 *
 * @module app/compute/kernels/gene-programs
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { CELL_ROWS } from '../../../numerics/programs/cell-rows.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { NMF, ROUNDS_MOST } from '../../../numerics/programs/nmf.js';
import { PROGRAM_CONSENSUS } from '../../../numerics/programs/program-consensus.js';
import { PROGRAM_USAGES } from '../../../numerics/programs/program-usages.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { totalsRecipe, totalsStep } from './cell-totals.js';
import { readsClr, targetSumOf } from './facts/cell-totals.js';
import { STORED, storedTotals, summedTotals } from './scores.js';

/** The values a recipe records it reads, as `scores.js` names them. */
const NORMALIZED = 'normalized';

/** What a cell's values add up to once normalised: cNMF's. No number of a result depends on it but by rounding. */
const TARGET_SUM = 1e6;

/** The steps a run always has, in order, after the totals. */
const ROWS = 0;
const FACTORS = 1;
const CONSENSUS = 2;
const USAGES = 3;

/** Where each of those steps stands in a recipe's chain. */
const stepsFrom = params => (summedTotals(params) ? 1 : 0);

/** The samples a run reads: how many, 0 with no sample field. */
const samplesOf = shape => shape.labelings.samples?.categories ?? 0;

/** The columns of a result's tables: its programs, numbered in the order of the usage they carry. */
const programNames = count => Array.from({ length: count }, (_, p) => `Program ${p + 1}`);

/**
 * The steps of a run at `components` (one number of programs, or a
 * ladder's), with what each takes of the run's inputs and hands on.
 *
 * @param {{params: Object, seed: number}} resolved
 * @param {{cells: number, genesSelected: number, labelings: {samples: {categories: number}|null}}} shape
 * @param {number[]} components
 */
function stepsAt(resolved, shape, components) {
  const { params, seed } = resolved;
  const summed = summedTotals(params);
  const at = stepsFrom(params);
  const samples = samplesOf(shape);
  const sampled = params.learn_from !== null && samples > 0;
  const { restarts } = params;
  const laid = Object.fromEntries(['rowStart', 'gene', 'value', 'geneSum', 'geneSquares'].map(output => [output, { step: at + ROWS, output }]));
  const steps = [
    ...(summed ? [totalsStep(params.totals)] : []),
    {
      program: CELL_ROWS, params: { learn: params.learn_from, groups: sampled ? samples : 0, seed }, inputLengths: { sampleOf: sampled ? shape.cells : 0 }, links: {},
      streams: { X: { matrix: 'matrix', order: 'scopeRow', genes: 'mask' } },
    },
    { program: NMF, params: { components, restarts, rounds: ROUNDS_MOST, seed }, inputLengths: {}, links: laid },
    { program: PROGRAM_CONSENSUS, params: { components, restarts, outlier: params.outlier_cut, seed }, inputLengths: {}, links: { programs: { step: at + FACTORS, output: 'programs' } } },
    {
      program: PROGRAM_USAGES,
      params: { components, samples, values: params.values, ...(targetSumOf(params) === undefined ? {} : { targetSum: targetSumOf(params) }) },
      inputLengths: { selected: shape.genesSelected, sampleOf: samples > 0 ? shape.cells : 0, ...(summed ? {} : { totals: storedTotals(params) ? shape.cells : 0 }) },
      links: {
        consensus: { step: at + CONSENSUS, output: 'consensus' }, deviation: { step: at + ROWS, output: 'deviation' },
        ...(summed ? { totals: { step: 0, output: 'total' } } : {}),
      },
      streams: { X: { matrix: 'matrix', order: 'scopeRow' } },
    },
  ];
  const codes = step => ({ step: at + step, parts: { codes: 'sampleOf' }, optional: {} });
  return {
    steps,
    takes: {
      mask: { step: at + USAGES, parts: { positions: 'selected' }, optional: {} },
      samples: sampled ? [codes(ROWS), codes(USAGES)] : [codes(USAGES)],
      // A stored total is read from the cells' obs field the recipe names, beside the matrix.
      ...(storedTotals(params) ? { matrix: { step: at + USAGES, parts: { totals: 'totals' }, optional: {} } } : {}),
    },
    reads: {
      stability: { step: at + CONSENSUS, output: 'stability' }, cameBack: { step: at + CONSENSUS, output: 'cameBack' }, kept: { step: at + CONSENSUS, output: 'kept' },
      ...Object.fromEntries(['share', 'order', 'depth', 'inSample', 'sampleCells', 'error'].map(output => [output, { step: at + USAGES, output }])),
    },
  };
}

/** The two tables of a run, by role: what each cell uses, what each gene scores. */
const TABLES = Object.freeze({ usages: 'usages', scores: 'scores' });

/**
 * What is said of each program of a result, in the order of its columns:
 * its share of the usage, the share of the starts it came back in, how its
 * usage follows the cells' totals, and, of the sample that uses it most,
 * which it is, its share of the program's usage and of the cells.
 *
 * @param {Record<string, any>} read - The numbers read back, by the names `reads` gives them
 */
function saidOfPrograms({ share, cameBack, order, depth, inSample, sampleCells }) {
  const samples = sampleCells.length;
  const cells = sampleCells.reduce((sum, count) => sum + count, 0);
  return Array.from(share, (carried, p) => {
    const said = { share: carried, cameBack: cameBack[order[p]], depth: Number.isNaN(depth[p]) ? 0 : depth[p] };
    if (samples < 2 || cells === 0) return { ...said, sample: -1, sampleShare: 0, sampleCells: 0 };
    let sample = 0;
    for (let s = 1; s < samples; s++) if (inSample[p * samples + s] > inSample[p * samples + sample]) sample = s;
    return { ...said, sample, sampleShare: inSample[p * samples + sample], sampleCells: sampleCells[sample] / cells };
  });
}

export const GENE_PROGRAMS_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, CELL_ROWS, NMF, PROGRAM_CONSENSUS, PROGRAM_USAGES]),
  // The total its values are normalised to is cNMF's: the scale a person looks at changes no number of a result.
  ownTarget: true,

  /**
   * @param {{n_programs: number, learn_from: number|null, restarts: number, outlier_cut: number, values: string, random_state: number}} params -
   *   The method's options
   * @param {{cells: number, genesSelected: number, totals: {source: string, key?: string}, expression: {holdsCounts: boolean|null},
   *   labelings: {samples: {categories: number}|null}}} shape
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { cells, genesSelected: genes } = shape;
    const { n_programs, restarts, outlier_cut } = params;
    if (genes === 0) throw new KernelRefusal('no-genes');
    const learn_from = params.learn_from !== null && params.learn_from < cells ? params.learn_from : null;
    const learned = learn_from ?? cells;
    if (n_programs > genes || n_programs > learned) throw new KernelRefusal('programs-above-data', { programs: n_programs, cells: learned, genes });
    // Programs add up, so a value is no logarithm; the one normalization of proteins takes it.
    if (params.values === NORMALIZED && readsClr(shape)) throw new KernelRefusal('proteins-logged');
    const values = params.values === 'auto' ? (shape.expression.holdsCounts === true && !readsClr(shape) ? NORMALIZED : STORED) : params.values;
    return {
      params: {
        n_programs, learn_from, restarts, outlier_cut, values,
        ...(values === NORMALIZED ? totalsRecipe({ target_sum: TARGET_SUM, totals: shape.totals }) : {}),
        by_sample: samplesOf(shape) > 1,
      },
      seed: params.random_state,
      columns: {},
    };
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {Object} shape
   */
  chain(resolved, shape) {
    const usages = stepsFrom(resolved.params) + USAGES;
    return {
      ...stepsAt(resolved, shape, [resolved.params.n_programs]),
      gives: Object.fromEntries(Object.entries(TABLES).map(([role, output]) => [role, { step: usages, parts: { values: output } }])),
    };
  },

  /**
   * The chain of a ladder: the chain of one rung's recipe (`resolved`) at
   * each of `values`, its tables read into the page (every rung's, one after
   * another) for `sweepSplit` to share out.
   *
   * @param {{params: Object, seed: number}} resolved
   * @param {Object} shape
   * @param {ReadonlyArray<number>} values - The numbers of programs, ascending
   */
  sweepChain(resolved, shape, values) {
    const { steps, takes, reads } = stepsAt(resolved, shape, [...values]);
    const usages = stepsFrom(resolved.params) + USAGES;
    return { steps, takes, gives: {}, reads: { ...reads, ...Object.fromEntries(Object.entries(TABLES).map(([role, output]) => [role, { step: usages, output }])) } };
  },

  /**
   * What the chain of rung `at` alone would have made, from what the
   * ladder's chain made.
   *
   * @param {{read: Record<string, any>, summaries: Array<Record<string, number>>}} made
   * @param {number} at
   */
  sweepSplit({ read, summaries }, at) {
    const last = summaries[summaries.length - 1];
    let before = 0;
    for (let number = 0; number < at; number++) before += last[`programs${number}`];
    const count = last[`programs${at}`];
    const samples = read.sampleCells.length;
    const rows = (values, width) => values.subarray(width * before, width * (before + count));
    const one = values => values.subarray(at, at + 1);
    return {
      arrays: { usages: { values: rows(read.usages, last.cells) }, scores: { values: rows(read.scores, last.genes) } },
      read: {
        stability: one(read.stability), error: one(read.error), kept: one(read.kept), sampleCells: read.sampleCells, inSample: rows(read.inSample, samples),
        share: rows(read.share, 1), order: rows(read.order, 1), depth: rows(read.depth, 1), cameBack: rows(read.cameBack, 1),
      },
      summaries,
    };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, shape: {cells: number, expression: {genes: number}}, inputs: Record<string, {key: string|null}>,
   *   arrays: Record<string, Record<string, any>>, read: Record<string, any>, filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, inputs, arrays, read, filled }) {
    const { params } = resolved;
    const columns = programNames(params.n_programs);
    const frame = (values, rows) => ({ frame: { values, shape: [rows, columns.length], columns } });
    const programs = saidOfPrograms(read);
    const of = key => Float64Array.from(programs, program => program[key]);
    const names = params.by_sample ? filled.samples.codes.categories : [];
    const record = {
      params: { method: 'cnmf', ...params, random_state: resolved.seed, mask_var: inputs.mask.key, ...(inputs.matrix.key === null ? {} : { layer: inputs.matrix.key }) },
      programs: columns,
      stability: read.stability[0],
      error: read.error[0],
      usage_share: of('share'),
      restarts_found_in: of('cameBack'),
      ...(params.values === NORMALIZED ? { total_correlation: of('depth') } : {}),
      ...(params.by_sample ? {
        sample_key: inputs.samples.key, top_sample: programs.map(({ sample }) => (sample < 0 ? '' : String(names[sample]))), top_sample_share: of('sampleShare'), top_sample_cells: of('sampleCells'),
      } : {}),
    };
    return { usages: frame(arrays.usages.values, shape.cells), scores: frame(arrays.scores.values, shape.expression.genes), record: { value: record } };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, read: Record<string, any>}} made
   */
  summary({ resolved, summaries, read }) {
    const { params } = resolved;
    const at = stepsFrom(params);
    const programs = saidOfPrograms(read);
    const of = key => programs.map(program => program[key]);
    return {
      cells: summaries[at + USAGES].cells - summaries[at + USAGES].unused,
      learned: summaries[at + ROWS].cells,
      genes: summaries[at + ROWS].genes,
      programs: programs.length,
      stability: read.stability[0],
      error: read.error[0],
      outliers: params.restarts * programs.length - read.kept[0],
      unused: summaries[at + USAGES].unused,
      usage_share: of('share'),
      restarts_found_in: of('cameBack'),
      ...(params.values === NORMALIZED ? { total_correlation: of('depth') } : {}),
      ...(params.by_sample ? { top_sample_share: of('sampleShare'), top_sample_cells: of('sampleCells') } : {}),
    };
  },

  examples: Object.freeze([
    {
      name: 'counts over a selection, the totals summed, learned from a sample drawn from three samples, a cell of no value',
      params: { n_programs: 3, restarts: 4, learn_from: 90, outlier_cut: 1.2 },
      run: rng => exampleRun(rng, { cells: 150, selected: gene => gene % 4 !== 1, samples: ['s0', 's1', 's2'] }),
    },
    {
      name: 'values as stored, every gene, no sample field, another seed',
      params: { n_programs: 2, restarts: 3, use_mask: false, values: STORED, outlier_cut: 1.2, random_state: 5 },
      run: rng => exampleRun(rng, { cells: 120 }),
    },
    {
      name: 'counts by the stored totals, every cell, two samples',
      params: { n_programs: 4, restarts: 5, outlier_cut: 1.3 },
      run: rng => exampleRun(rng, { cells: 130, selected: gene => gene % 5 !== 0, samples: ['a', 'b'], totals: true }),
    },
  ]),
});

/** An example's shape and inputs: small counts, a selection of the genes, the samples and the stored totals where it has them. */
function exampleRun(rng, { cells, selected = undefined, samples = undefined, totals = false }) {
  const matrix = exampleCounts(rng, { rows: cells, genes: 28, density: 0.4, dropRows: [40], dropGenes: [6] });
  const positions = selected === undefined ? Int32Array.from({ length: matrix.genes }, (_, gene) => gene) : Int32Array.from({ length: matrix.genes }, (_, gene) => gene).filter(selected);
  const stored = totals ? { totals: Float64Array.from({ length: cells }, (_, cell) => 20 + (cell % 11)) } : {};
  return {
    shape: {
      cells, genesSelected: positions.length, totals: totals ? { source: 'stored', key: 'total_counts' } : { source: 'summed' },
      labelings: { samples: samples === undefined ? null : { categories: samples.length } },
      expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    },
    inputs: {
      matrix: { key: null, parts: { matrix, ...stored } },
      mask: { key: selected === undefined ? null : 'highly_variable', parts: { positions } },
      samples: samples === undefined
        ? { key: null, parts: { codes: new Int32Array(0) } }
        : { key: 'sample', parts: { codes: Int32Array.from({ length: cells }, (_, cell) => (cell % 17 === 3 ? -1 : Math.floor((cell * samples.length) / cells))) }, answers: { codes: { categories: [...samples] } } },
    },
  };
}
