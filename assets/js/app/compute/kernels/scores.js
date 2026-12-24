/**
 * @fileoverview What the kernels of the score methods (`score-genes.js`,
 * `score-genes-cell-cycle.js`) say alike, said once: a gene list as a
 * recipe holds it, the values a score reads, and the engine step that
 * scores a list (`numerics/programs/gene-score.js`), with each cell's total
 * first where the values are normalised from counts summed over the matrix
 * (`numerics/programs/matrix-totals.js`).
 *
 * - **A gene list** is placed by the plan (`resolve.js`: `shape.geneLists`,
 *   by input role, the genes the matrix holds in the list's order, by the
 *   one name rule, those it does not, and the entries the found genes hold
 *   over the scope). The recipe holds it under its option, as the option's
 *   value: `{name, genes}`, its genes those found; and the genes it named
 *   that the matrix does not hold under `<option>_missing`. A shape that
 *   places no list (a stated shape, the method's reference) takes the list
 *   as asked and the recipe's own record of what was missing.
 * - **The values** are counts normalised and logged (`auto`, whatever is
 *   shown; any other matrix as stored), or the ones named: as stored,
 *   normalised to the Expression values target (by the cells'
 *   totals its one rule finds), log1p, or both. Normalising needs counts.
 *   UCell ranks a cell's values, which neither transform reorders: it reads
 *   them as stored.
 * - **The stream** of a score holds every gene of the matrix where the
 *   score reads it (a module score's controls are drawn from every gene;
 *   UCell ranks among every gene), else the list's genes alone, ascending
 *   (the list's input `positions`, which cut the stream). The program is
 *   told the list as positions in the stream's genes, in the list's order:
 *   the list's `listed` (var positions) for a stream of every gene, its
 *   `order` (each gene's place among its ascending positions) else.
 *
 * Numbers only: each kernel imports this, so it is part of their kept code.
 *
 * @module app/compute/kernels/scores
 */

import { GENE_SCORE } from '../../../numerics/programs/gene-score.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { totalsMade, totalsRecipe } from './cell-totals.js';
import { readsClr, targetSumOf } from './facts/cell-totals.js';

/** The values a score reads, as a recipe records them and the program takes them. */
export const STORED = 'stored';
export const NORMALIZED = 'normalized';
export const LOG1P = 'log1p';
export const NORMALIZED_LOG1P = 'normalized_log1p';
/** The choice of the values the analyses that test genes read. */
const AUTOMATIC_VALUES = 'auto';

/** The values of a recipe that are normalised by each cell's total. */
const normalised = values => values === NORMALIZED || values === NORMALIZED_LOG1P;

/** The flavours whose stream holds every gene of the matrix. */
const WIDE_FLAVORS = Object.freeze(['module', 'ucell']);

/** Whether a score of `flavor` reads every gene of the matrix (else the list's genes alone). */
const readsEveryGene = flavor => WIDE_FLAVORS.includes(flavor);

/** The key a recipe records a list's genes the matrix does not hold under. */
export const missingKey = option => `${option}_missing`;

/** The key a recipe records those of a list's names under that several genes of the matrix have, where there are any. */
const sharedKey = option => `${option}_shared`;

/**
 * A gene list as a recipe holds it: under its option `{name, genes}`, its
 * genes those the plan found, in the list's order; beside it the genes it
 * named that the matrix does not hold, and its names that several genes
 * have, the first of them scored (`noted`: each under its key). Where the shape places no list (a stated
 * shape), the list as asked, and what the asked params record as missing
 * (a recipe's own params, asked again). A list left to Automatic (null) is
 * the set its option reads then (`automatic`).
 *
 * @param {Object} params - The options asked (or a recipe's params)
 * @param {string} option - The list's option
 * @param {{genes: string[], missing: string[], shared?: string[]}|undefined} placed - `shape.geneLists[role]`
 * @param {{name: string, genes: ReadonlyArray<string>}|null} [automatic] - The set the option's null reads
 * @returns {{list: {name: string, genes: string[]}|null, noted: Record<string, string[]>}}
 */
export function listRecipe(params, option, placed, automatic = null) {
  const asked = params[option] ?? automatic;
  const noted = (missing = [], shared = []) => ({
    [missingKey(option)]: [...missing],
    ...(shared.length === 0 ? {} : { [sharedKey(option)]: [...shared] }),
  });
  if (asked === null) return { list: null, noted: noted() };
  if (placed === undefined) return { list: { name: asked.name, genes: [...asked.genes] }, noted: noted(params[missingKey(option)], params[sharedKey(option)]) };
  return { list: { name: asked.name, genes: [...placed.genes] }, noted: noted(placed.missing, placed.shared) };
}

/**
 * The values a score reads, and what normalising them takes: the target and
 * where the cells' totals come from (`shape.totals`).
 *
 * @param {string} asked - The `values` option
 * @param {{expression: {holdsCounts: boolean|null}, target_sum?: number,
 *   totals?: {source: string, key?: string}}} shape
 * @returns {{values: string, target_sum?: number, totals?: {source: string, key?: string}}}
 */
export function scoreValues(asked, shape) {
  const counts = shape.expression.holdsCounts;
  if (normalised(asked) && counts === false) throw new KernelRefusal('needs-counts', { values: asked });
  const values = asked !== AUTOMATIC_VALUES ? asked : counts === true ? NORMALIZED_LOG1P : STORED;
  if (!normalised(values)) return { values };
  // The centered log ratio of proteins is of logged values: without the logarithm it is no one's normalization.
  if (values === NORMALIZED && shape.totals.source === 'clr') throw new KernelRefusal('proteins-logged');
  return { values, ...totalsRecipe(shape) };
}

/** Whether a recipe's values are normalised by each cell's total made over every gene (a step before the scores). */
export const summedTotals = params => totalsMade(params.totals);

/** Whether a recipe's values are normalised by each cell's total read from an obs field (a part of the matrix's fill). */
export const storedTotals = params => normalised(params.values) && params.totals.source === 'stored';

/**
 * The engine step that scores one list.
 *
 * @param {{values: string, target_sum?: number}} params - The recipe's values
 * @param {{flavor: string, ctrlSize?: number, nBins?: number, seed?: number, draws?: number, maxRank?: number}} score - `draws`:
 *   how many times a module score draws its controls, by `seed` and the seeds after it (one unless it is said)
 * @param {{role: string, genes: number, entries: number}} list - The list's input role, its genes found and the entries
 *   they hold over the scope (what a module score of a stream of every gene, read by genes, holds of the list)
 * @param {{cells: number, totals: {step: number, output: string}|null}} at - The scope's cells, and the step whose totals
 *   it normalises by (null: none, or read from an obs field)
 */
export function scoreStep(params, score, list, at) {
  const wide = readsEveryGene(score.flavor);
  const normalize = normalised(params.values);
  return {
    program: GENE_SCORE,
    params: {
      flavor: score.flavor, values: params.values, ...(normalize ? { targetSum: targetSumOf(params) } : {}),
      ...(score.flavor === 'module' ? { ctrlSize: score.ctrlSize, nBins: score.nBins, seed: score.seed, draws: score.draws ?? 1, heldEntries: list.entries } : {}),
      ...(score.flavor === 'ucell' ? { maxRank: score.maxRank } : {}),
    },
    inputLengths: { ...(at.totals === null ? { totals: normalize ? at.cells : 0 } : {}), setGenes: list.genes },
    links: at.totals === null ? {} : { totals: at.totals },
    streams: { X: { matrix: 'matrix', order: 'scopeRow', ...(wide ? {} : { genes: list.role }) } },
  };
}

/**
 * The most entries the genes of the list `role` hold over the scope's cells, as a
 * score of a stream of every gene holds them (`heldEntries`): as the plan
 * counted them, or, for a price of another share of the cells
 * (`shape.expression.entries` scaled from the plan's, `of`), the same share
 * of the matrix's; none where the shape places no list (a stated shape).
 *
 * @param {{expression: {entries: number}, geneLists?: Record<string, {entries: number, of?: number}>}} shape
 * @param {string} role
 */
export function heldEntriesOf(shape, role) {
  const list = shape.geneLists?.[role];
  if (list === undefined) return 0;
  const all = shape.expression.entries;
  return list.of === undefined || list.of === all || !(list.of > 0) ? list.entries : Math.ceil(list.entries * (all / list.of));
}

/** The part of a list's input a score step takes as its genes: var positions for a stream of every gene, else places. */
export const listPart = flavor => (readsEveryGene(flavor) ? 'listed' : 'order');

/**
 * What a score's `uns` record says of the list it scored, by name: the set,
 * the genes scored (those of the list the matrix holds, but a constant one a
 * mean z-score leaves out), the control genes (a module score's), the genes
 * the matrix does not hold, and the constant ones.
 *
 * @param {{name: string, genes: string[]}} list - As the recipe holds it
 * @param {string[]} missing
 * @param {{controls: Int32Array, constant: Uint8Array}} read - The score step's outputs read into the page
 * @param {ReadonlyArray<string>|null} names - The gene names of the matrix's axis, where a module score's controls are
 *   positions among them (its list's fill answers them beside `listed`)
 */
export function listRecord(list, missing, read, names) {
  if (read.controls.length > 0 && names === null) {
    throw new TypeError('A module score\'s controls are named by the gene names of the matrix\'s axis, which its list\'s fill answers.');
  }
  return {
    gene_set: list.name,
    genes: list.genes.filter((gene, slot) => read.constant[slot] !== 1),
    control_genes: Array.from(read.controls, position => /** @type {ReadonlyArray<string>} */ (names)[position]),
    missing_genes: [...missing],
    constant_genes: list.genes.filter((gene, slot) => read.constant[slot] === 1),
  };
}

/** The parameters a score's record keeps, scanpy's way (`uns['leiden']['params']`): what it read and, of a module score, its draw. */
export function recordParams(params, seed) {
  const recorded = { flavor: params.flavor ?? 'module', values: params.values };
  if (params.target_sum !== undefined) recorded.target_sum = params.target_sum;
  if (readsClr(params)) recorded.normalization = 'clr';
  if (params.ctrl_size !== undefined) Object.assign(recorded, { ctrl_size: params.ctrl_size, n_bins: params.n_bins, random_state: seed });
  if (params.max_rank !== undefined) recorded.max_rank = params.max_rank;
  return recorded;
}
