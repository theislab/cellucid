/**
 * @fileoverview Options and words several methods declare the same way,
 * each written once: the seed of a method that draws random numbers, the
 * graph a method reads, the expression matrix a method reads, whether that
 * matrix holds counts as a form sees it (and the choices that need counts
 * ruled out by it), the refusal of a run whose values were not what it read
 * them as, and what a run says of the values it left out.
 *
 * @module app/compute/methods/shared
 */

import { countNoun, formatCountOf } from '../../../utils/format-units.js';

/** The largest seed: the kernels mix a seed as 32 bits. */
const SEED_MOST = 0xffffffff;

/** The seed of a method's random draws (scanpy's `random_state`). */
export const SEED_OPTION = Object.freeze({
  key: 'random_state', kind: 'number', integer: true, min: 0, max: SEED_MOST, label: 'Seed', default: 0, advanced: true, scanpy: 'random_state',
  help: 'The seed of its random draws. The same seed gives the same result in every browser and on any number of cores; another seed gives another result of the same kind.',
});

/**
 * The expression matrix a method reads, of the modality the data mapping
 * names: left to Automatic, the counts by the ranked rule
 * (`app/utils/field-roles.js` `countsMatrix`), else the mapped matrix as
 * stored. One option for every method that reads the matrix, so they read
 * the same one and say so the same way.
 */
export const MATRIX_OPTION = Object.freeze({
  key: 'matrix', kind: 'expression', label: 'Matrix', default: null, advanced: true, scanpy: 'layer',
  defaultText: 'The counts, else the mapped matrix',
  means: 'X, raw or layer:<name> (null: the counts, else the mapped matrix).',
  help: 'The matrix it reads. Left to Automatic, the counts: a layer named counts, else raw, else X, when they hold whole numbers; with no counts, the matrix the data mapping shows, read as stored.',
});

/**
 * Whether the matrix a form's record reads holds counts, as the form's
 * context says (`matrixRead`: the matrix named, else the one Automatic
 * reads, with whether it holds counts; `candidates.js` `matrixRead`, the
 * answer a run's plan takes too). Null when the context does not say (a
 * form drawn before the data is known, a step checked without one): a run's
 * own plan decides then.
 *
 * @param {Object|undefined} context - A form's (`render-options-form.js`)
 * @param {{matrix?: string|null}} record
 * @returns {boolean|null}
 */
export function formReadsCounts(context, record) {
  const read = context?.matrixRead?.(record.matrix ?? null) ?? null;
  return typeof read?.counts === 'boolean' ? read.counts : null;
}

/**
 * Why a choice that models counts is ruled out (`unusable`) on the matrix a
 * form's record reads: it holds none. Null where it holds counts, or where
 * the form does not know.
 *
 * @param {Object|undefined} context
 * @param {{matrix?: string|null}} record
 * @returns {string|null}
 */
export function ruledOutWithoutCounts(context, record) {
  return formReadsCounts(context, record) === false ? 'needs counts' : null;
}

/**
 * The refusal of a run whose matrix held values it cannot compute from
 * (`kernels/counts.js` `notCountsOf`): read as counts, values that are not
 * whole numbers of 0 or more; read as stored by a method that refuses what
 * is not finite (PCA), values that are not finite. No result lands.
 *
 * @param {string} matrix - The matrix in words (`layers['counts']`)
 * @param {import('../kernels/counts.js').NotCounts} counted
 */
export function notCountsSentence(matrix, counted) {
  if (!counted.asCounts) {
    return `${matrix} holds ${formatCountOf(counted.nonFinite, 'value')} that ${countNoun(counted.nonFinite, 'is', 'are')} not finite, and a missing value is no number to compute with: choose another matrix.`;
  }
  const count = counted.nonFinite + counted.negative + counted.nonInteger + counted.rounded;
  return `${matrix} holds ${formatCountOf(count, 'value')} that ${countNoun(count, 'is', 'are')} not counts (whole numbers of 0 or more): choose a matrix of counts, or a choice that reads this one as stored.`;
}

/**
 * What a run that reads the matrix as stored says of the values it left out
 * of its numbers because they are not finite (`non_finite` of its summary):
 * one sentence for every method that leaves them out.
 *
 * @param {number} count
 * @returns {string}
 */
export function nonFiniteSentence(count) {
  return `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} not a number and left out of every sum.`;
}

/** The neighbor graph a method is computed from; `scanpy` is the argument that names one in its scanpy function. */
export const graphOption = scanpy => Object.freeze({
  key: 'graph', kind: 'graph', label: 'Neighbor graph', default: null, advanced: true, scanpy,
  defaultText: 'The mapped neighbor graph',
  means: 'The obsp graph (null: the mapped one).',
  help: 'The obsp matrix of connectivities it is computed from. Left to Automatic, it is the neighbor graph the data mapping names; when the dataset has none, neighbors are computed first with their defaults.',
});

/** What makes the graph a method reads when the dataset has none: neighbors of the same cells. */
export const GRAPH_INPUT = Object.freeze({
  role: 'graph', kind: 'graph', option: 'graph', makes: { method: 'neighbors', output: 'connectivities', pass: ['cells'] },
});

/** scanpy's suffix of a neighbor result's connectivities when the result has a name of its own. */
const CONNECTIVITIES_SUFFIX = '_connectivities';

/**
 * The name of the neighbors result a graph is of, when its key says one
 * (`K_connectivities` is the result `K`'s); null for any other key.
 *
 * @param {string} graph - An obsp key
 * @returns {string|null}
 */
export function neighborsNameOf(graph) {
  return graph.endsWith(CONNECTIVITIES_SUFFIX) && graph.length > CONNECTIVITIES_SUFFIX.length ? graph.slice(0, -CONNECTIVITIES_SUFFIX.length) : null;
}
