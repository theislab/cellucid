/**
 * @fileoverview The numbers of the method `spatial-genes`: Moran's I of
 * each gene over a graph of a tissue, from the matrix read as a stream
 * (`numerics/programs/autocorrelation.js`), with each cell's total over
 * every gene first where the values are normalised from counts
 * (`numerics/programs/matrix-totals.js`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:spatial-genes`): a change here makes every kept result of the
 * method again. Its words are in `../methods/spatial-genes.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`; how the values are read, in `./scores.js`.
 *
 * It writes three columns of the genes, NaN for a gene not read or not
 * scored: the score, by which the genes rank, its p-value and that p-value
 * adjusted over the genes scored.
 *
 * @module app/compute/kernels/spatial-genes
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { AUTOCORRELATION, exampleGraph } from '../../../numerics/programs/autocorrelation.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { totalsStep } from './cell-totals.js';
import { targetSumOf } from './facts/cell-totals.js';
import { scoreValues, storedTotals, summedTotals } from './scores.js';
import { sectionCodes, sectionParams } from './tissue.js';

/**
 * What the genes laid out over the cells may take where the matrix is read
 * by cells: half of the room, the rest being the stream's and what the run
 * holds beside it. No number depends on it.
 */
const genesRoom = room => (room === undefined ? Number.MAX_SAFE_INTEGER : Math.max(1, Math.floor(room / 2)));

/** The columns it writes, by output role: each the program's output of the name. */
const COLUMNS = Object.freeze({ score: 'score', p_value: 'pValue', adjusted: 'adjusted' });

export const SPATIAL_GENES_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, AUTOCORRELATION]),

  // By cells, as many genes are laid out at a time as there is room for.
  takesRoom: true,

  /**
   * @param {{values: string, min_cells: number}} params - The method's options
   * @param {{cells: number, genesSelected: number, expression: {genes: number, holdsCounts: boolean|null}, target_sum?: number,
   *   totals?: {source: string, key?: string}, labelings: {sections: import('./tissue.js').Labeling, within: import('./tissue.js').Labeling}}} shape -
   *   The scope's cells, the genes the selection marks (every gene of the axis when none is read), the reader's facts
   *   of the matrix, the target and the cells' totals source of the Expression values, and the fields of the sections
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    if (shape.genesSelected === 0) throw new KernelRefusal('no-genes');
    return { params: { ...sectionParams(shape), ...scoreValues(params.values, shape), min_cells: params.min_cells }, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, genesSelected: number, expression: {genes: number}, entriesMost?: number|null, labelings: Object, room?: number}} shape -
   *   `entriesMost`: the most entries the graph holds, where it is handed over (a graph an earlier step of the run
   *   makes says its own)
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const n = shape.cells;
    const { params: { codes, withins }, lengths } = sectionCodes(shape);
    const sectioned = shape.labelings.sections !== null;
    const summed = summedTotals(params);
    const steps = [];
    if (summed) steps.push(totalsStep(params.totals));
    const at = steps.length;
    const entries = shape.entriesMost ?? null;
    steps.push({
      program: AUTOCORRELATION,
      params: {
        codes: sectioned ? codes : 0, withins: sectioned ? withins : 1, minCells: params.min_cells, axis: shape.expression.genes, room: genesRoom(shape.room),
        values: params.values, ...(targetSumOf(params) === undefined ? {} : { targetSum: targetSumOf(params) }),
      },
      inputLengths: {
        ...(summed ? {} : { totals: storedTotals(params) ? n : 0 }),
        ...lengths, indptr: n + 1, indices: entries, data: entries, genes: shape.genesSelected,
      },
      links: summed ? { totals: { step: 0, output: 'total' } } : {},
      streams: { X: { matrix: 'matrix', order: 'scopeRow', genes: 'genes' } },
    });
    const take = parts => ({ step: at, parts, optional: {} });
    return {
      steps,
      takes: {
        genes: take({ positions: 'genes' }),
        sections: take({ codes: 'codes' }),
        within: take({ codes: 'within' }),
        graph: take({ indptr: 'indptr', indices: 'indices', data: 'data' }),
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(storedTotals(params) ? { matrix: take({ totals: 'totals' }) } : {}),
      },
      gives: Object.fromEntries(Object.entries(COLUMNS).map(([role, output]) => [role, { step: at, parts: { values: output } }])),
    };
  },

  /**
   * @param {{arrays: Record<string, {values: any}>}} made
   */
  elements({ arrays }) {
    return Object.fromEntries(Object.keys(COLUMNS).map(role => [role, { column: { kind: 'numbers', values: arrays[role].values } }]));
  },

  /**
   * @param {{summaries: Array<Record<string, number>>}} made
   */
  summary({ summaries }) {
    const { cells, sections, edges, across, genes, few, constant, nonFinite, patterned } = summaries[summaries.length - 1];
    return { cells, sections, edges, genes, patterned, few, constant, non_finite: nonFinite, across };
  },

  examples: Object.freeze([
    {
      name: 'log-normalised counts of a selection in sections counted within donors, the totals summed over every gene, a gene in few cells',
      params: { min_cells: 40 },
      run: rng => exampleRun(rng, { rows: 260, genes: 24, codes: 3, withins: 2, selected: gene => gene % 4 !== 1 }),
    },
    {
      name: 'every gene by the stored totals in one section with no field',
      params: { section_key: false, min_cells: 0, values: 'normalized' },
      run: rng => exampleRun(rng, { rows: 120, genes: 16, codes: 0, withins: 1, totals: true }),
    },
    {
      name: 'the values as stored, one gene of a run laid out at a time',
      params: { values: 'stored', min_cells: 1 },
      run: rng => exampleRun(rng, { rows: 150, genes: 70, codes: 2, withins: 1, room: 2 }),
    },
  ]),
});

/**
 * An example's shape and inputs: counts over a graph of sections, a
 * selection of the genes `selected` keeps (every gene when none), the cells'
 * totals stored when asked (else summed).
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, codes: number, withins: number, selected?: (gene: number) => boolean, totals?: boolean, room?: number}} of
 */
function exampleRun(rng, { rows, genes, codes, withins, selected, totals = false, room = undefined }) {
  const matrix = exampleCounts(rng, { rows, genes, density: 0.35, dropRows: [9], dropGenes: [6] });
  const { codes: code, within, indptr, indices, data } = exampleGraph(rng, { n: rows, codes, withins });
  const positions = selected === undefined ? null : Int32Array.from({ length: genes }, (_, gene) => gene).filter(selected);
  const field = (key, letter, count, values) => ({
    labeling: count > 1 ? { key, categories: count } : null,
    input: count > 1 ? { key, parts: { codes: values }, answers: { codes: { categories: Array.from({ length: count }, (_, at) => `${letter}${at + 1}`) } } } : { key: null, parts: { codes: new Int32Array(0) } },
  });
  const sections = field('section', 's', codes, code);
  const donors = field('donor', 'd', withins, within);
  return {
    shape: {
      cells: rows, genesSelected: positions?.length ?? genes, entriesMost: indices.length, target_sum: 1e4,
      totals: totals ? { source: 'stored', key: 'total_counts' } : { source: 'summed' }, transform: { normalize: true, log1p: true },
      expression: { genes, selected: genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
      labelings: { sections: sections.labeling, within: donors.labeling },
      ...(room === undefined ? {} : { room }),
    },
    inputs: {
      matrix: { key: null, parts: totals ? { matrix, totals: Float64Array.from({ length: rows }, (_, row) => 5 + 2 * row) } : { matrix } },
      genes: positions === null ? { key: null, parts: {} } : { key: 'highly_variable', parts: { positions } },
      sections: sections.input,
      within: donors.input,
      graph: { key: 'spatial_connectivities', parts: { indptr, indices, data } },
    },
  };
}
