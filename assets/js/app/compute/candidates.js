/**
 * @fileoverview The arrays of the open dataset a computation can read, and
 * the one it reads when it is told none: said once, for the run that
 * resolves an input (`resolve.js`) and for the form that offers the choice
 * (`ui/family-row.js`), so the form's "Automatic: …" is what a run reads.
 * Stored and computed arrays are listed alike: the data mapping's
 * candidates hold both, and the computed ones are found in the `computed`
 * value.
 *
 * - **latent**, **graph**: the obsm and obsp arrays; automatic, the mapped
 *   one, and for a latent space the best by its name.
 * - **expression**: the matrices of the mapped modality, each with whether
 *   it holds counts; automatic, the counts by the ranked rule, else the
 *   mapped matrix read as stored, with its counts (`matrixRead`).
 * - **labeling**: the categorical obs fields of the file and of
 *   computations (a person's own field is no data to compute from);
 *   automatic, the sample field by its name where the option says so.
 * - **genes**: the true/false var columns of a gene axis, stored and
 *   computed; automatic, the newest computed gene selection, else the data
 *   mapping's highly variable genes on that axis.
 * - **result**: the results of a method holding what a run reads;
 *   automatic, the newest of them, else the file's own set of its keys.
 *
 * @module app/compute/candidates
 */

import { latentCandidateReason, obsmWidth } from '../../data/data-mapping-candidates.js';
import { matrixRef, presentedRef, slotOnGeneAxis, varAxisOf } from '../../data/anndata/element-slots.js';
import { countsMatrix, latentRepresentation, sampleField } from '../utils/field-roles.js';
import { indexOf } from './computed-value.js';
import { keysAt, outputsOf } from './methods/define-method.js';
import { methodOf } from './methods/index.js';

/**
 * The latent spaces a computation can read, each with its width.
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @returns {Array<{key: string, width: number}>}
 */
export function latentCandidates(state) {
  return (state.getMappingCandidates()?.obsm ?? [])
    .filter(item => latentCandidateReason(item) === null)
    .map(item => ({ key: item.key, width: /** @type {number} */ (obsmWidth(item)) }));
}

/**
 * The latent space a method reads when it is told none: the one the data
 * mapping names, else the best by its name; null when there is none.
 *
 * @param {any} state - The page's state (`getMappingCandidates`, `getDataMapping`)
 * @returns {string|null}
 */
export function automaticLatentKey(state) {
  const mapped = state.getDataMapping()?.latent ?? null;
  if (mapped !== null) return mapped;
  const ranked = latentRepresentation(latentCandidates(state));
  return ranked === '' ? null : ranked;
}

/**
 * The graphs of the dataset, each with the entries it stores (null where
 * the file does not say).
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @returns {Array<{key: string, entries: number|null}>}
 */
export function graphCandidates(state) {
  return (state.getMappingCandidates()?.obsp ?? []).filter(item => item.usable !== false).map(item => ({ key: item.key, entries: item.nnz ?? null }));
}

/**
 * The graph a method reads when it is told none: the one the data mapping
 * names; null when it names none (neighbors are then computed first).
 *
 * @param {any} state - The page's state (`getDataMapping`)
 * @returns {string|null}
 */
export function automaticGraphKey(state) {
  return state.getDataMapping()?.knn ?? null;
}

/**
 * The expression matrices of the mapped modality a computation can read,
 * each with whether it holds counts (the data mapping's fact of its stored
 * values, `reader/mapping-probe.js` `matrixValueFacts`, which a run's plan
 * reads too; null while it is not known: the catalog has not read the
 * values yet, or the dataset says nothing of its matrices), in the Data
 * mapping's order.
 *
 * @param {any} state - The page's state (`getMappingGroupChoices`, `getDataMapping`)
 * @returns {Array<{key: string, counts: boolean|null}>}
 */
export function matrixCandidates(state) {
  const choices = state.getMappingGroupChoices?.('expression') ?? null;
  const mapped = state.getDataMapping()?.expression ?? null;
  if (choices === null) return mapped === null ? [] : [{ key: mapped, counts: null }];
  return choices.filter(choice => choice.value !== null && choice.usable).map(choice => ({ key: choice.value, counts: choice.counts }));
}

/**
 * The matrix a method reads for an `expression` option set to `named`, with
 * whether it holds counts: the matrix named; left to Automatic (null), the
 * counts by the ranked rule (`utils/field-roles.js` `countsMatrix`: a layer
 * named as counts, then `raw`, then `X`, each when it holds whole numbers),
 * else the mapped matrix, read as stored. Null when the dataset has none.
 *
 * The one answer to what Automatic reads: the run's plan reads the matrix it
 * names (`resolve.js`), the form rules out the choices that need counts by
 * its counts (`methods/shared.js` `ruledOutWithoutCounts`), and the form's
 * "Automatic: …" says it. A matrix this dataset does not list holds counts
 * as far as nothing says (null); the run refuses it.
 *
 * @param {any} state
 * @param {string|null} named - `X`, `raw`, `layer:<name>`, or null for Automatic
 * @returns {{key: string, counts: boolean|null}|null}
 */
export function matrixRead(state, named) {
  const matrices = matrixCandidates(state);
  const key = named ?? (countsMatrix(matrices) || (state.getDataMapping()?.expression ?? null));
  if (key === null) return null;
  return { key, counts: matrices.find(matrix => matrix.key === key)?.counts ?? null };
}

/**
 * The gene axis a matrix of the mapped modality is on (`var`, or `raw` for
 * `raw.X`), with that modality.
 *
 * @param {any} state
 * @param {string} matrix - `X`, `raw` or `layer:<name>`
 * @returns {{axis: 'var'|'raw', modality: string|null}}
 */
export function geneAxisOfMatrix(state, matrix) {
  const modality = state.getDataMapping()?.modality ?? null;
  return { axis: varAxisOf(matrixRef(matrix, modality)), modality };
}

/**
 * The var column whose values name the genes of one gene axis of a
 * modality: the gene names column the data mapping names, where it maps
 * that axis; null where the axis's index names them. The names a run's
 * gene families are matched against, and a form's family counts.
 *
 * @param {any} state
 * @param {{modality: string|null, axis: 'var'|'raw'}} at
 * @returns {string|null}
 */
export function geneNamesColumn(state, at) {
  const mapping = state.getDataMapping();
  if (mapping?.expression === null || mapping?.expression === undefined) return null;
  const mapped = geneAxisOfMatrix(state, mapping.expression);
  if (mapped.axis !== at.axis || mapped.modality !== at.modality) return null;
  return typeof mapping.geneNames === 'string' && mapping.geneNames.startsWith('column:') ? mapping.geneNames.slice('column:'.length) : null;
}

/**
 * The categorical obs fields a computation can group the cells by: the
 * file's and the computations', each by the key the dataset gives it, with
 * its categories where they are known. A person's own field is left out:
 * a computation reads the dataset and its results.
 *
 * @param {any} state - The page's state (`obsData`)
 * @returns {Array<{key: string, field: Object, categories: number|null}>}
 */
export function labelingCandidates(state) {
  return (state.obsData?.fields ?? [])
    .filter(field => field?.kind === 'category' && field._isUserDefined !== true)
    .map(field => ({ key: field._originalKey ?? field.key, field, categories: Array.isArray(field.categories) ? field.categories.length : field.categoryCount ?? null }));
}

/**
 * The labeling an option reads when it is told none: the sample field by
 * its name where the option is `automatic: 'sample'` (`field-roles.js`
 * `sampleField`), else none (every cell together).
 *
 * @param {any} state
 * @param {'sample'|'none'} automatic - The option's
 * @returns {string|null}
 */
export function automaticLabelingKey(state, automatic) {
  if (automatic !== 'sample') return null;
  const ranked = sampleField(labelingCandidates(state).map(({ key }) => ({ key })));
  return ranked === '' ? null : ranked;
}

/**
 * The var columns the file stores on one gene axis of a modality (the
 * data mapping's catalog), with the axis's gene count.
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @param {{modality: string|null, axis: 'var'|'raw'}} at
 * @returns {{columns: Array<{key: string, dtype?: string}>, genes: number|null}}
 */
export function geneAxisColumns(state, { modality, axis }) {
  const candidates = state.getMappingCandidates();
  const scope = modality === null ? candidates : (candidates?.modalities ?? []).find(entry => entry.name === modality) ?? null;
  const frame = axis === 'raw' ? scope?.raw ?? null : scope;
  return { columns: frame?.var?.columns ?? [], genes: axis === 'raw' ? frame?.n_vars ?? null : frame?.var?.n_vars ?? null };
}

/** Whether a stored var column marks genes (a true/false column). */
const marksGenes = column => column.dtype === 'bool' || column.dtype === 'boolean';

/**
 * The computed gene selections mounted on one gene axis of a modality,
 * oldest first: each `{result, element}`.
 *
 * @param {{results: ReadonlyArray<any>}} value - The `computed` value
 * @param {{modality: string|null, axis: 'var'|'raw'}} at
 */
function computedSelections(value, { modality, axis }) {
  const slot = slotOnGeneAxis('var', axis);
  const out = [];
  for (const result of value.results) {
    for (const element of result.elements) {
      if (element.structure === 'var.selection' && element.slot === slot && (element.modality ?? null) === modality) out.push({ result, element });
    }
  }
  return out;
}

/**
 * The true/false var columns of a gene axis a method can read as a gene
 * selection: the file's, then the computed ones, oldest first. A computed
 * one names its result.
 *
 * @param {any} state
 * @param {{results: ReadonlyArray<any>}} value - The `computed` value
 * @param {{modality: string|null, axis: 'var'|'raw'}} at
 * @returns {Array<{key: string, result: string|null}>}
 */
export function geneColumnCandidates(state, value, at) {
  const computedKeys = new Set(computedSelections(value, at).map(({ element }) => element.key));
  return [
    ...geneAxisColumns(state, at).columns.filter(column => marksGenes(column) && !computedKeys.has(column.key)).map(column => ({ key: column.key, result: null })),
    ...computedSelections(value, at).map(({ result, element }) => ({ key: element.key, result: result.id })),
  ];
}

/**
 * The gene selection a method reads when it is told none, on one gene axis
 * of a modality: the newest computed one (what the person just computed is
 * what they meant), else the highly variable genes the data mapping names
 * when it maps that axis; null when there is neither (one is made first,
 * or every gene is read).
 *
 * @param {any} state
 * @param {{results: ReadonlyArray<any>}} value - The `computed` value
 * @param {{modality: string|null, axis: 'var'|'raw'}} at
 * @returns {{key: string, from: 'computed'|'mapping'}|null}
 */
export function automaticGeneColumn(state, value, at) {
  const newest = computedSelections(value, at).at(-1);
  if (newest !== undefined) return { key: newest.element.key, from: 'computed' };
  const mapping = state.getDataMapping();
  if (!mapping?.highlyVariable || mapping.expression === null || mapping.expression === undefined) return null;
  const mapped = geneAxisOfMatrix(state, mapping.expression);
  return mapped.axis === at.axis && mapped.modality === at.modality ? { key: mapping.highlyVariable, from: 'mapping' } : null;
}

/**
 * The elements of a mounted result of the method `of` by its outputs'
 * roles, as the page names them.
 */
function elementsByRole(of, result) {
  const out = {};
  for (const output of outputsOf(of, result.recipe.params)) {
    const key = result.recipe.keys[output.role];
    const element = result.elements.find(each => each.slot === output.slot && each.key === key);
    if (element !== undefined) out[output.role] = presentedRef(element);
  }
  return out;
}

/**
 * The mounted results of the method a `result` input reads (`input.of`),
 * oldest first, each with the elements a run with `params` reads of it by
 * role (`keys`), or null when it holds not every one required (it was
 * computed with other options: `missing` names them).
 *
 * @param {{results: ReadonlyArray<any>}} value - The `computed` value
 * @param {{of: string, reads: (params: Object) => {required: string[], optional: string[]}}} input
 * @param {Object} params
 * @returns {Array<{result: Object, keys: Record<string, {slot: string, key: string, modality: string|null}>|null, missing: string[]}>}
 */
export function resultCandidates(value, input, params) {
  const of = methodOf(input.of);
  const { required, optional } = input.reads(params);
  return value.results.filter(result => result.method === of.id).map(result => {
    const elements = elementsByRole(of, result);
    const missing = required.filter(role => elements[role] === undefined);
    if (missing.length > 0) return { result, keys: null, missing };
    return { result, keys: Object.fromEntries([...required, ...optional].filter(role => elements[role] !== undefined).map(role => [role, elements[role]])), missing };
  });
}

/**
 * The file's own set of the keys a `result` input reads: every element
 * read under the method's usual keys, all at one number (`total_counts`,
 * or `total_counts_2` and the rest at 2), among the obs fields the file
 * stores (not a computed one, not a person's own); null when the file holds
 * no such set.
 *
 * @param {any} state - The page's state (`obsData`)
 * @param {import('./computed-value.js').ComputedValue} value - The `computed` value
 * @param {{of: string, reads: Function}} input
 * @param {Object} params - The reading method's params (its `key_added` is passed on)
 * @returns {Record<string, {slot: 'obs', key: string, modality: null}>|null}
 */
export function storedResultKeys(state, value, input, params) {
  const of = methodOf(input.of);
  const { required, optional } = input.reads(params);
  const computedKeys = indexOf(value).byKey;
  const stored = new Set((state.obsData?.fields ?? [])
    .filter(field => field !== null && field._isUserDefined !== true && !computedKeys.has(`obs/${field._originalKey ?? field.key}`))
    .map(field => field._originalKey ?? field.key));
  const defaults = { ...of.options.defaults(), ...Object.fromEntries(Object.entries(params).filter(([key]) => key === 'key_added')) };
  for (let number = 1; ; number++) {
    const { superset } = keysAt(of, { params: defaults, number });
    const at = role => superset[role];
    if ([...required, ...optional].every(role => at(role) === undefined || !stored.has(at(role)))) return null;
    if (required.every(role => stored.has(at(role)))) {
      return Object.fromEntries([...required, ...optional].filter(role => stored.has(at(role))).map(role => [role, { slot: /** @type {'obs'} */ ('obs'), key: at(role), modality: null }]));
    }
  }
}
