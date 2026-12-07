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
 * - **embedding**: the dense obsm arrays of 2 or 3 columns; automatic, the
 *   one the view in focus shows, else the data mapping's first enabled one
 *   of them, else the first (never one made first: which layout is the
 *   person's choice); or, for an option that says so, the layout of the
 *   same basis in the other dimension of an embedding another option reads
 *   (`otherDimensionEmbedding`).
 * - **expression**: the matrices of the mapped modality, each with whether
 *   it holds counts; automatic, the counts by the ranked rule, else the
 *   mapped matrix read as stored, with its counts (`matrixRead`).
 * - **labeling**: the categorical obs fields of the file and of
 *   computations (a person's own field is no data to compute from);
 *   automatic, the sample field by its name where the option says so.
 * - **pseudotime**: the continuous obs fields of the file and of
 *   computations; automatic, the newest computed one named like a
 *   pseudotime, else the stored one named best like one (never one made
 *   first: a pseudotime needs a root).
 * - **genes**: the true/false var columns of a gene axis, stored and
 *   computed; automatic, the newest computed gene selection, else the data
 *   mapping's highly variable genes on that axis.
 * - **result**: the results of a method holding what a run reads;
 *   automatic, the newest of them, else the file's own set of its keys,
 *   each in its group and of its structure's shape.
 *
 * @module app/compute/candidates
 */

import { latentCandidateReason, obsmWidth } from '../../data/data-mapping-candidates.js';
import { ELEMENT_SLOTS, matrixRef, presentedRef, slotOnGeneAxis, varAxisOf } from '../../data/anndata/element-slots.js';
import { clusterField, countsMatrix, firstColoringCandidates, latentRepresentation, pseudotimeFields, sampleField } from '../utils/field-roles.js';
import { indexOf } from './computed-value.js';
import { STRUCTURES } from './structures.js';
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

/** The columns an embedding a density is of has: its 2 or 3 dimensions. */
const EMBEDDING_WIDTHS = Object.freeze([2, 3]);

/**
 * The embeddings a computation can read: every dense obsm array of 2 or 3
 * columns, stored or computed, each with its width.
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @returns {Array<{key: string, width: number}>}
 */
export function embeddingCandidates(state) {
  return (state.getMappingCandidates()?.obsm ?? [])
    .filter(item => latentCandidateReason(item) === null && item.storage === 'dense' && EMBEDDING_WIDTHS.includes(/** @type {number} */ (obsmWidth(item))))
    .map(item => ({ key: item.key, width: /** @type {number} */ (obsmWidth(item)) }));
}

/**
 * The embedding a method reads when it is told none, with where it was
 * found: the one the view in focus shows (`view`) where that is a whole
 * candidate (every column of it), else the data mapping's first enabled
 * embedding that is one (`mapping`), else the first candidate (`first`);
 * null when the dataset has none.
 *
 * @param {any} state - The page's state (`getMappingCandidates`, `getDataMapping`, `getActiveViewId`, `getViewEmbeddingRef`)
 * @returns {{key: string, width: number, from: 'view'|'mapping'|'first'}|null}
 */
export function automaticEmbedding(state) {
  const candidates = embeddingCandidates(state);
  const whole = ref => (ref === null || ref === undefined ? undefined : candidates.find(candidate => candidate.key === ref.key && ref.columns.length === candidate.width
    && ref.columns.every((column, at) => column === at)));
  const shown = whole(state.getViewEmbeddingRef(state.getActiveViewId()));
  if (shown !== undefined) return { ...shown, from: 'view' };
  for (const ref of state.getDataMapping()?.embeddings.enabled ?? []) {
    const enabled = whole(ref);
    if (enabled !== undefined) return { ...enabled, from: 'mapping' };
  }
  return candidates.length === 0 ? null : { ...candidates[0], from: 'first' };
}

/**
 * The token a key of an embedding ends in that says its dimensions
 * (`X_umap_3d`, `X_umap_2d`): the key without it is its basis, which the
 * layouts of one basis in 2 and in 3 dimensions share (`X_umap` and
 * `X_umap_3d`, as `sc.tl.umap` and Cellucid's UMAP name them).
 */
const DIMENSIONS_TOKEN = /_[123]d$/i;

/** The basis an embedding's key names: the key without its dimensions' token. */
const basisOfKey = key => key.replace(DIMENSIONS_TOKEN, '');

/**
 * The layout of the same basis as the embedding `key` in its other
 * dimension (of 2 and 3): the first candidate, in the file's order, whose
 * key names the same basis and whose columns are not as many; null where
 * there is none, or `key` is no candidate.
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @param {string} key
 * @returns {{key: string, width: number}|null}
 */
export function otherDimensionEmbedding(state, key) {
  const candidates = embeddingCandidates(state);
  const of = candidates.find(candidate => candidate.key === key);
  if (of === undefined) return null;
  const basis = basisOfKey(key);
  return candidates.find(candidate => candidate.width !== of.width && basisOfKey(candidate.key) === basis) ?? null;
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
 * whether it holds counts: the matrix named; left to Automatic (null), what
 * the option's `automatic` says: the counts by the ranked rule
 * (`'counts'`, the default: `utils/field-roles.js` `countsMatrix`, a layer
 * named as counts, then `raw`, then `X`, each when it holds whole numbers),
 * else the mapped matrix, read as stored; or the mapped matrix (`'mapped'`,
 * a method that computes from the values a person looks at). Null when the
 * dataset has none.
 *
 * The one answer to what Automatic reads: the run's plan reads the matrix it
 * names (`resolve.js`), the form rules out the choices that need counts by
 * its counts (`methods/shared.js` `ruledOutWithoutCounts`), and the form's
 * "Automatic: …" says it. A matrix this dataset does not list holds counts
 * as far as nothing says (null); the run refuses it.
 *
 * @param {any} state
 * @param {string|null} named - `X`, `raw`, `layer:<name>`, or null for Automatic
 * @param {'counts'|'mapped'} [automatic] - The option's (`option-schema.js` `MATRIX_AUTOMATIC`)
 * @returns {{key: string, counts: boolean|null}|null}
 */
export function matrixRead(state, named, automatic = 'counts') {
  const matrices = matrixCandidates(state);
  const mapped = state.getDataMapping()?.expression ?? null;
  const key = named ?? (automatic === 'mapped' ? mapped : (countsMatrix(matrices) || mapped));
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
 * a computation reads the dataset and its results; so is a categorical
 * column of an `obsm` data frame, since a computation groups the cells by
 * a column of `obs` (`resolve.js` `labelingNamed`).
 *
 * @param {any} state - The page's state (`obsData`)
 * @returns {Array<{key: string, field: Object, categories: number|null}>}
 */
export function labelingCandidates(state) {
  return (state.obsData?.fields ?? [])
    .filter(field => field?.kind === 'category' && field._isUserDefined !== true && (field.obsm ?? null) === null)
    .map(field => ({ key: field._originalKey ?? field.key, field, categories: Array.isArray(field.categories) ? field.categories.length : field.categoryCount ?? null }));
}

/**
 * The labeling an option reads when it is told none, by the option's
 * `automatic`: the sample field by its name (`'sample'`, `field-roles.js`
 * `sampleField`); a clustering by its name, else the first categorical
 * field in the ranked order (`'cluster'`, `clusterField`,
 * `firstColoringCandidates`), else the first in the file's order; none
 * (`'none'`, every cell together; and an option that has no Automatic, a
 * `required` one, whose field a person names). Null when it finds none.
 *
 * @param {any} state
 * @param {'sample'|'cluster'|'none'|undefined} automatic - The option's
 * @returns {string|null}
 */
export function automaticLabelingKey(state, automatic) {
  if (automatic === 'none' || automatic === undefined) return null;
  const fields = labelingCandidates(state).map(({ key, categories }) => ({ key, categoryCount: categories }));
  if (automatic === 'sample') return sampleField(fields) || null;
  // Any categorical field before none: with none at all, a method that reads one makes clusters.
  return clusterField(fields) || firstColoringCandidates(fields)[0]?.key || fields[0]?.key || null;
}

/**
 * The numeric fields of the cells a pseudotime may be read from: every
 * continuous obs field of the file and of computations (a person's own is
 * no data to compute from), a column of an `obsm` element among them
 * (`X_diffmap[1]`), in the dataset's order, each with the result that
 * computed it (its element's, for an obsm column; null for a stored one)
 * and the obsm element it is a column of (null for a column of `obs`).
 *
 * @param {any} state - The page's state (`obsData`)
 * @param {import('./computed-value.js').ComputedValue} value - The `computed` value
 * @returns {Array<{key: string, result: string|null, obsm: string|null}>}
 */
export function pseudotimeCandidates(state, value) {
  const { byKey } = indexOf(value);
  return (state.obsData?.fields ?? [])
    .filter(field => field?.kind === 'continuous' && field._isUserDefined !== true)
    .map(field => {
      const key = field._originalKey ?? field.key;
      const obsm = field.obsm?.key ?? null;
      return { key, result: byKey.get(obsm === null ? `obs/${key}` : `obsm/${obsm}`)?.result.id ?? null, obsm };
    });
}

/**
 * The pseudotime a method reads when it is told none: of the columns of
 * `obs` named like a pseudotime (`field-roles.js` `pseudotimeFields`), the
 * one the newest computation made (what the person just computed is what
 * they meant), else the best named of the file's; null when no field is
 * named so. An obsm column (`X_diffmap[1]`) is read when named, never
 * taken by itself, as a pseudotime is an `obs` column. A pseudotime is
 * never made first: it needs a root.
 *
 * @param {any} state
 * @param {import('./computed-value.js').ComputedValue} value - The `computed` value
 * @returns {string|null}
 */
export function automaticPseudotimeKey(state, value) {
  const candidates = pseudotimeCandidates(state, value).filter(candidate => candidate.obsm === null);
  for (const result of [...value.results].reverse()) {
    const [made] = pseudotimeFields(candidates.filter(candidate => candidate.result === result.id));
    if (made !== undefined) return made;
  }
  return pseudotimeFields(candidates.filter(candidate => candidate.result === null))[0] ?? null;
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
 * What a run reads of the file it is planned on to find a result the file
 * stores: the keys each group holds, the dataset's own or a modality's
 * (`adapter.storedKeys`), whether an element it stores is the shape a
 * structure is (`adapter.storedElementFits`), each of the store as stored,
 * without a computed element, and the file's modalities (null: one feature
 * space).
 *
 * @typedef {{
 *   keys: (slot: string, modality: string|null) => Promise<ReadonlyArray<string>>,
 *   fits: (ref: {slot: string, key: string, modality: string|null}, structure: Object) => Promise<{fits: boolean, why: string|null}>,
 *   modalities: ReadonlyArray<string>|null
 * }} StoredFile
 */

/**
 * The file's own set of the keys a `result` input reads: every element
 * read under the method's usual keys, all at one number (`total_counts`, or
 * `total_counts_2` and the rest at 2; `X_diffmap` with `diffmap_evals`),
 * each in the group its output is written in (`obs`, `obsm`, `uns` and the
 * rest) and of the shape its structure is (a diffusion map of two
 * components at least, a data frame of fates, a graph of groups drawn by
 * its column's categories: `adapter.storedElementFits`); null when the file
 * holds no such set. A set stored in part (a diffusion map without its
 * eigenvalues) is none: the run makes its own. A set stored whole under the
 * usual keys whose element is not its structure's shape (a graph of groups
 * whose column has other categories now) is no set either, and is said:
 * `keys` null, with the first such element and why (`refused`), where no
 * other set is found.
 *
 * A set is the dataset's own, or one modality's whole, as scanpy writes a
 * result computed on a modality (`sc.tl.diffmap(mdata['rna'])`: its
 * `X_diffmap` and `diffmap_evals` in `mod['rna']`): the dataset's groups
 * are looked in first, then each modality's in the file's order. Each key
 * is the element as the page names it (`presentedRef`: `obsm['rna:X_diffmap']`,
 * a modality's `uns['diffmap_evals']`), with the modality the set is of.
 *
 * @param {StoredFile} file
 * @param {ReturnType<typeof methodOf>} of - The method the input reads (`methodOf(input.of)`)
 * @param {{reads: Function}} input
 * @param {Object} params - The reading method's params (its `key_added` is passed on)
 * @returns {Promise<{keys: Record<string, {slot: string, key: string, modality: string|null}>, modality: string|null}|
 *   {keys: null, modality: string|null, refused: {ref: {slot: string, key: string, modality: string|null}, why: string}}|null>}
 */
export async function storedResultKeys(file, of, input, params) {
  const { required, optional } = input.reads(params);
  const roles = [...required, ...optional];
  const declared = new Map(of.superset.map(output => [output.role, output]));
  const slotOf = role => declared.get(role).slot;
  const slots = [...new Set(roles.map(slotOf))];
  const defaults = { ...of.options.defaults(), ...Object.fromEntries(Object.entries(params).filter(([key]) => key === 'key_added')) };
  // A modality holds a set only where each of its groups is one a modality has of its own.
  const owners = [null, ...(slots.every(slot => ELEMENT_SLOTS[slot].modality) ? file.modalities ?? [] : [])];
  /** The first set stored whole that is not its structures' shape: its modality, the element and why. */
  let refused = null;
  for (const modality of owners) {
    /** @type {Map<string, Set<string>>} */
    const stored = new Map();
    await Promise.all(slots.map(async slot => { stored.set(slot, new Set(await file.keys(slot, modality))); }));
    for (let number = 1; ; number++) {
      const { superset } = keysAt(of, { params: defaults, number });
      const present = roles.filter(role => stored.get(slotOf(role)).has(superset[role]));
      if (present.length === 0) break;
      if (!required.every(role => present.includes(role))) continue;
      const fit = await Promise.all(present.map(async role => {
        const ref = { slot: slotOf(role), key: superset[role], modality };
        const { fits, why } = await file.fits(ref, STRUCTURES[declared.get(role).structure]);
        return { role, ref, fits, why };
      }));
      const keys = Object.fromEntries(fit.filter(each => each.fits).map(each => [each.role, presentedRef(each.ref)]));
      if (required.every(role => Object.hasOwn(keys, role))) return { keys, modality };
      const unfit = fit.find(each => !each.fits && required.includes(each.role));
      refused ??= { modality, refused: { ref: unfit.ref, why: unfit.why ?? '' } };
    }
  }
  return refused === null ? null : { keys: null, ...refused };
}

/**
 * The words of a set the file stores under the usual keys and that cannot be
 * read (`storedResultKeys`' `refused`), the end of a sentence: the element,
 * and why.
 *
 * @param {{ref: {slot: string, key: string, modality: string|null}, why: string}} refused
 */
export function storedRefusalWords({ ref, why }) {
  const where = `${ref.modality === null ? '' : `mod['${ref.modality}'].`}${ref.slot}['${ref.key}']`;
  const words = `the file's ${where} cannot be read${why === '' ? '' : `: ${why}`}`;
  return /[.!?]$/.test(words) ? words : `${words}.`;
}
