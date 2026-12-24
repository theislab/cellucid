/**
 * @fileoverview The numbers of the method `score-genes-cell-cycle`: each
 * cell's S and G2/M scores and its phase, as scanpy's
 * `tl.score_genes_cell_cycle`: two module scores
 * (`numerics/programs/gene-score.js`), one a list, each drawing its controls
 * from every gene with the same seed and `ctrl_size = min(len(s_genes),
 * len(g2m_genes))` of the lists as given, then each cell's phase by
 * scanpy's rule (`numerics/programs/cell-phase.js`), with each cell's total
 * first where the values are normalised by totals summed over the matrix
 * (`numerics/programs/matrix-totals.js`). What the two score kernels say
 * alike is `./scores.js`.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:score-genes-cell-cycle`): a change here makes every kept result
 * of the method again. Its words are in `../methods/score-genes-cell-cycle.js`.
 * What `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * - **The lists** left to Automatic are Tirosh et al. 2016's
 *   (`data/gene-sets/cell-cycle.js`, the options' `automatic`).
 * - **The recipe** holds each list as found (`s_genes`, `g2m_genes`), the
 *   genes each named that the matrix does not (`s_genes_missing`,
 *   `g2m_genes_missing`), the control size, the bins and the values read.
 *   A run where either list has no gene in the matrix is refused, saying
 *   the genes found of each.
 * - **How sure a phase is.** The controls are drawn `PHASE_DRAWS` times in
 *   the one read, by the seed and by each of the seeds after it. The scores
 *   and the phase are the seed's own; `obs['phase_agreement']` is the share
 *   of the draws that give the cell its phase, so a run by any of those
 *   seeds gives the phases it counts.
 * - **What it writes**: `obs['S_score']`, `obs['G2M_score']` (float32),
 *   `obs['phase']` (`G1`, `G2M`, `S`; none where a cell has no score),
 *   `obs['phase_agreement']` (float32) and `uns['cell_cycle']`, its record: the parameters and, of each list, the
 *   genes scored, the control genes, the genes missing, by name.
 *
 * @module app/compute/kernels/score-genes-cell-cycle
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { G2M_PHASE_SET, S_PHASE_SET } from '../../../data/gene-sets/cell-cycle.js';
import { CELL_PHASE, PHASES } from '../../../numerics/programs/cell-phase.js';
import { GENE_SCORE } from '../../../numerics/programs/gene-score.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { totalsStep } from './cell-totals.js';
import {
  heldEntriesOf, listPart, listRecipe, listRecord, missingKey, recordParams, scoreStep, scoreValues, storedTotals, summedTotals,
} from './scores.js';
import { PHASE_DRAWS } from './facts/score-genes-cell-cycle.js';

/** The two lists, each by its option and the input that reads it, in the order they are scored. */
const LISTS = Object.freeze([
  Object.freeze({ option: 's_genes', role: 's', automatic: S_PHASE_SET }),
  Object.freeze({ option: 'g2m_genes', role: 'g2m', automatic: G2M_PHASE_SET }),
]);

/** The genes of a list a refusal names, the first ones found. */
const NAMED = 8;

/** The flavour of both scores: scanpy's module score. */
const FLAVOR = 'module';

/** The genes a list was given with: those found and those missing (the lists as given, scanpy's `len`). */
const givenLength = (params, option) => params[option].genes.length + params[missingKey(option)].length;

export const SCORE_GENES_CELL_CYCLE_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, GENE_SCORE, CELL_PHASE]),

  /**
   * @param {{s_genes: {name: string, genes: string[]}, g2m_genes: {name: string, genes: string[]}, n_bins: number,
   *   values: string, random_state: number}} params - The method's options
   * @param {{cells: number, expression: {genes: number, entries: number, holdsCounts: boolean|null},
   *   target_sum?: number, totals?: {source: string, key?: string}, geneLists?: Record<string, {genes: string[], missing: string[], entries: number}>}} shape
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const said = {};
    for (const { option, role, automatic } of LISTS) {
      // Left to Automatic, Tirosh et al. 2016's list of the phase (the option's `automatic`).
      const { list, noted } = listRecipe(params, option, shape.geneLists?.[role], automatic);
      said[option] = /** @type {{name: string, genes: string[]}} */ (list);
      Object.assign(said, noted);
    }
    // Each list must find a gene: scanpy fails on an empty one. The refusal says what each list found: how many of how
    // many given, and the first of them by name.
    if (LISTS.some(({ option }) => said[option].genes.length === 0)) {
      throw new KernelRefusal('no-cycle-genes', Object.fromEntries(LISTS.flatMap(({ option, role }) => {
        const found = said[option].genes;
        return [[`${role}_found`, found.length], [`${role}_given`, givenLength(said, option)], [`${role}_names`, `${found.slice(0, NAMED).join(', ')}${found.length > NAMED ? ', …' : ''}`]];
      })));
    }
    // scanpy's control size: the shorter list as given.
    said.ctrl_size = Math.min(...LISTS.map(({ option }) => givenLength(said, option)));
    said.n_bins = params.n_bins;
    Object.assign(said, scoreValues(params.values, shape));
    return { params: said, seed: params.random_state, columns: {} };
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, expression: {entries: number}, geneLists?: Record<string, {entries: number, of?: number}>}} shape
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const steps = [];
    if (summedTotals(params)) steps.push(totalsStep(params.totals));
    const totals = steps.length === 0 ? null : { step: 0, output: 'total' };
    const takes = {};
    const scored = {};
    for (const { option, role } of LISTS) {
      scored[role] = steps.length;
      const list = { role, genes: params[option].genes.length, entries: heldEntriesOf(shape, role) };
      steps.push(scoreStep(params, { flavor: FLAVOR, ctrlSize: params.ctrl_size, nBins: params.n_bins, seed: resolved.seed, draws: PHASE_DRAWS }, list, { cells: shape.cells, totals }));
      takes[role] = { step: scored[role], parts: { [listPart(FLAVOR)]: 'setGenes' }, optional: {} };
    }
    // A stored total is read from the cells' obs field the recipe names, beside the matrix, by each score.
    if (storedTotals(params)) takes.matrix = LISTS.map(({ role }) => ({ step: scored[role], parts: { totals: 'totals' }, optional: {} }));
    const phase = steps.length;
    steps.push({
      program: CELL_PHASE, params: { draws: PHASE_DRAWS }, inputLengths: {},
      links: {
        s: { step: scored.s, output: 'score' }, g2m: { step: scored.g2m, output: 'score' },
        sDraws: { step: scored.s, output: 'drawScore' }, g2mDraws: { step: scored.g2m, output: 'drawScore' },
      },
    });
    return {
      steps,
      takes,
      gives: {
        s_score: { step: scored.s, parts: { values: 'score' } },
        g2m_score: { step: scored.g2m, parts: { values: 'score' } },
        phase: { step: phase, parts: { codes: 'phase' } },
        agreement: { step: phase, parts: { values: 'agreement' } },
      },
      reads: {
        s_controls: { step: scored.s, output: 'controls' }, s_constant: { step: scored.s, output: 'constant' },
        g2m_controls: { step: scored.g2m, output: 'controls' }, g2m_constant: { step: scored.g2m, output: 'constant' },
      },
    };
  },

  /**
   * The two scores, the phase, and the record of each list, its controls named by the gene names its fill answered.
   *
   * @param {{resolved: {params: Object, seed: number}, arrays: Record<string, Record<string, any>>, read: Record<string, any>,
   *   filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, arrays, read, filled }) {
    const { params } = resolved;
    const record = { params: { ...recordParams(params, resolved.seed), phase_draws: PHASE_DRAWS } };
    for (const { option, role } of LISTS) {
      record[option] = listRecord(params[option], params[missingKey(option)], { controls: read[`${role}_controls`], constant: read[`${role}_constant`] },
        filled[role]?.listed?.names ?? null);
    }
    return {
      s_score: { column: { kind: 'numbers', values: arrays.s_score.values } },
      g2m_score: { column: { kind: 'numbers', values: arrays.g2m_score.values } },
      phase: { column: { kind: 'categorical', codes: arrays.phase.codes, categories: [...PHASES], ordered: false } },
      agreement: { column: { kind: 'numbers', values: arrays.agreement.values } },
      record: { value: record },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, summaries }) {
    const { params } = resolved;
    const phases = summaries[summaries.length - 1];
    const [s, g2m] = summaries.slice(-3, -1);
    return {
      cells: s.cells,
      s_genes: s.genes,
      g2m_genes: g2m.genes,
      missing: params[missingKey('s_genes')].length + params[missingKey('g2m_genes')].length,
      ctrl_size: params.ctrl_size,
      s_controls: s.controls,
      g2m_controls: g2m.controls,
      g1: phases.g1,
      s: phases.s,
      g2m: phases.g2m,
      s_least: phases.s_least,
      s_most: phases.s_most,
      g2m_least: phases.g2m_least,
      g2m_most: phases.g2m_most,
      unsure: phases.unsure,
      unscored: phases.none,
    };
  },

  examples: Object.freeze([
    {
      name: 'two lists out of var order, one with a gene missing, log-normalised by totals summed from the matrix',
      params: { s_genes: exampleList([21, 4, 30, 9], ['NOPE1']), g2m_genes: exampleList([2, 17, 26]), n_bins: 4, random_state: 3, values: 'normalized_log1p' },
      run: rng => exampleRun(rng, { rows: 160, genes: 36, density: 0.3, lists: { s: [21, 4, 30, 9], g2m: [2, 17, 26] }, missing: { s: ['NOPE1'] } }),
    },
    {
      name: 'two lists normalised by stored totals, another bin count',
      params: { s_genes: exampleList([1, 11]), g2m_genes: exampleList([5, 13, 7, 19]), n_bins: 5, values: 'normalized' },
      run: rng => exampleRun(rng, { rows: 110, genes: 24, density: 0.4, lists: { s: [1, 11], g2m: [5, 13, 7, 19] }, totals: true }),
    },
  ]),
});

/** An example's gene names: `G<var position>`. */
function exampleName(gene) {
  return `G${gene}`;
}

/** An example's list: its genes by var position, in its order, and names the matrix does not hold after them. */
function exampleList(list, missing = []) {
  return { name: 'Example phase', genes: [...list.map(exampleName), ...missing] };
}

/**
 * An example's shape and inputs: a matrix of counts, the two lists by var
 * position (`exampleList`), and the cells' stored totals where asked. Each
 * list's input hands its `listed` (a module score streams every gene), and
 * answers the axis's names beside it.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, density: number, lists: {s: number[], g2m: number[]}, missing?: {s?: string[], g2m?: string[]},
 *   totals?: boolean}} of
 */
function exampleRun(rng, { rows, genes, density, lists, missing = {}, totals = false }) {
  const matrix = exampleCounts(rng, { rows, genes, density });
  const names = Array.from({ length: genes }, (_, gene) => exampleName(gene));
  const stored = Float64Array.from({ length: rows }, (_, row) => 1 + matrix.byRows.indptr[row + 1] - matrix.byRows.indptr[row]);
  const entriesOf = list => matrix.byRows.indices.filter(gene => list.includes(gene)).length;
  const geneLists = {};
  const inputs = { matrix: { key: null, parts: totals ? { matrix, totals: stored } : { matrix } } };
  for (const role of ['s', 'g2m']) {
    geneLists[role] = { genes: lists[role].map(exampleName), missing: missing[role] ?? [], entries: entriesOf(lists[role]) };
    inputs[role] = { key: null, parts: { listed: Int32Array.from(lists[role]) }, answers: { listed: { names } } };
  }
  return {
    shape: {
      cells: rows, target_sum: 1e4, totals: totals ? { source: 'stored', key: 'total_counts' } : { source: 'summed' },
      expression: { genes, selected: genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
      geneLists,
    },
    inputs,
  };
}
