/**
 * @fileoverview The arrays of the open dataset a computation can read, and
 * the one it reads when it is told none: said once, for the run that
 * resolves an input (`resolve.js`) and for the form that offers the choice
 * (`ui/family-row.js`), so the form's "Automatic: …" is what a run reads.
 * Stored and computed arrays are listed alike: the data mapping's
 * candidates hold both, and the computed ones are found in the `computed`
 * value.
 *
 * - **latent**, **graph**: the obsm (its vector fields aside, a direction a
 *   cell: `getVectorFieldKeys`) and obsp arrays; automatic, the mapped one (for an input that reads which cells of a tissue lie together, its
 *   own: `automaticTissueGraph`), and for a latent space the best by its name; for an input that
 *   reads an uncorrected one (`uncorrected`), never one an integration made;
 *   for one of what a modality measured (`measures`), the best of those;
 *   for one compared with another (`against`), what that one was corrected
 *   from, or none.
 * - **embedding**: the dense obsm arrays of 2 or 3 columns, its vector
 *   fields aside; automatic, the one the view in focus shows, else the data mapping's first enabled one
 *   of them, else the first (never one made first: which layout is the
 *   person's choice); or, for an option that says so, the layout of the
 *   same basis in the other dimension of an embedding another option reads
 *   (`otherDimensionEmbedding`), or only a tissue (`tissue`).
 * - **expression**: the matrices of the mapped modality, each with whether
 *   it holds counts, then those of every other, each behind its modality's
 *   name (`prot:X`); automatic, the counts by the ranked rule, else the
 *   mapped matrix read as stored, with its counts (`matrixRead`).
 * - **labeling**: the categorical obs fields of the file, of computations
 *   and of the person's own (made from pages, merged, pushed), each saying
 *   whether it is one of their own (`own`); automatic, the sample field,
 *   a clustering or a tissue's sections by its name where the option says
 *   so, whoever made it.
 * - **categories**: some of one labeling's; automatic, where the option
 *   says so, those named like a control in the best field named like a
 *   perturbation (`automaticControl`), else none.
 * - **pseudotime**: the continuous obs fields, the person's own among them;
 *   automatic, the newest computed one named like a pseudotime, else the
 *   other named best like one (never one made first: a pseudotime needs a
 *   root).
 * - **genes**: the true/false var columns of a gene axis, stored and
 *   computed; automatic, the newest computed gene selection, else the data
 *   mapping's highly variable genes on that axis.
 * - **result**: the results of a method holding what a run reads;
 *   automatic, the newest of them, else the file's own set of its keys,
 *   each in its group and of its structure's shape.
 *
 * A field of the cells is known to a computation by one name (`fieldNames`),
 * which a step's params, the form and the resolver share: the key the dataset
 * gives a column, the name a field of the person's own is shown under. What a
 * person reads calls it as the page does (`shown`, `nameShown`).
 *
 * A column of obs or a field of their own the person deleted is none of these
 * until they restore it (`columnDeletion`): not a labeling, not a pseudotime,
 * not an element of a result.
 *
 * @module app/compute/candidates
 */

import { expressionMatrixName } from '../../data/data-mapping.js';
import { latentCandidateReason, modalityNames, obsmWidth } from '../../data/data-mapping-candidates.js';
import { ELEMENT_SLOTS, matrixName, matrixRef, matrixValue, namedMatrix, ownRef, presentedRef, slotOnGeneAxis, varAxisOf } from '../../data/anndata/element-slots.js';
import { countsAntibodies, modalityRole } from '../../data/modality-roles.js';
import { sectionsOf } from '../../data/tissue.js';
import { captureField, clusterField, controlCategories, countsMatrix, firstColoringCandidates, identityField, isIntegratedLatent, isJointLatent, isProteinLatent, latentRepresentation, perturbationFields, pseudotimeFields, sectionField, sectionsWithinField, splicingLayers } from '../utils/field-roles.js';
import { listNames } from '../actions/targets/names.js';
import { categoriesOfValue, choosesCategories, renamedValue } from '../analysis/options/option-schema.js';
import { cellsTaken } from '../analysis/shared/cells-taken.js';
import { upperFirst } from '../../utils/text-case.js';
import { datasetKeyOf, isDatasetField } from '../utils/field-identity.js';
import { indexOf, pageKey } from './computed-value.js';
import { calledNow, showsGroupsRead } from './clusters-read.js';
import { STRUCTURES, partsRecordOf } from './structures.js';
import { INPUT_KINDS, groupingInputOf, inputOfRole, keysAt, outputsOf } from './methods/define-method.js';
import { methodOf, replacesMapped, resultGroups } from './methods/index.js';

/** @typedef {import('./computed-value.js').ComputedValue} ComputedValue */

/**
 * The latent spaces a computation can read, each with its width.
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @returns {Array<{key: string, width: number}>}
 */
export function latentCandidates(state) {
  const vectors = state.getVectorFieldKeys();
  return (state.getMappingCandidates()?.obsm ?? [])
    .filter(item => latentCandidateReason(item) === null && !vectors.has(item.key))
    .map(item => ({ key: item.key, width: /** @type {number} */ (obsmWidth(item)) }));
}

/**
 * The latent space a method reads when it is told none: the one the data
 * mapping names, else the best by its name; null when there is none.
 *
 * `uncorrected`: for an input that starts from a latent space no
 * integration made (`define-method.js`), the one the mapped one was
 * corrected from (`uncorrectedLatentKey`), so a correction run again reads
 * what it read before.
 *
 * `measures`: for an input that reads a latent space of the genes or of the
 * proteins alone (`define-method.js`), the mapped one where it is of them,
 * else the best by its name of those that are (`latentMeasures`).
 *
 * @param {any} state - The page's state (`getMappingCandidates`, `getDataMapping`)
 * @param {{uncorrected?: boolean, measures?: 'genes'|'proteins'|null, computed?: ComputedValue|null}} [of] - `computed`:
 *   the `computed` value, whose results say what corrected a latent space (`uncorrected` alone reads it)
 * @returns {string|null}
 */
export function automaticLatentKey(state, { uncorrected = false, measures = null, computed = null } = {}) {
  const mapped = state.getDataMapping()?.latent ?? null;
  if (uncorrected) return uncorrectedLatentKey(state, mapped, computed);
  const candidates = latentCandidates(state);
  if (measures === null) return mapped ?? bestLatent(state, candidates);
  const of = candidates.filter(({ key }) => latentMeasures(state, key) === measures);
  if (of.some(({ key }) => key === mapped)) return mapped;
  return (latentRepresentation(of) || of.find(({ key }) => isProteinLatent(key))?.key) ?? null;
}

/**
 * The best of `latents` by its name (`latentRepresentation`) for what the
 * mapped modality measures: one of its own before another's, and never one
 * of the proteins where the proteins are not what is mapped; null where none
 * is named as one.
 *
 * @param {any} state - The page's state (`getMappingCandidates`, `getDataMapping`)
 * @param {Array<{key: string, width: number}>} latents
 * @returns {string|null}
 */
function bestLatent(state, latents) {
  const modality = state.getDataMapping()?.modality ?? null;
  const offered = modality === null || countsAntibodies(modality) ? latents : latents.filter(({ key }) => latentMeasures(state, key) !== 'proteins');
  return latentRepresentation(offered, { modality }) || null;
}

/**
 * What the latent space `key` was made from: the genes or the proteins, by
 * the modality that holds it, else by its name (`isProteinLatent`); null for
 * one of several modalities together (`isJointLatent`) and for one of
 * another (the peaks of ATAC).
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @param {string} key - As the page names it (`prot:X_pca`)
 * @returns {'genes'|'proteins'|null}
 */
function latentMeasures(state, key) {
  const { modality } = ownRef({ slot: 'obsm', key }, modalityNames(state.getMappingCandidates()));
  if (isJointLatent(key)) return null;
  if (modality === null) return isProteinLatent(key) ? 'proteins' : 'genes';
  const role = modalityRole(modality);
  return role === 'hashtags' ? null : role;
}

/**
 * The modality of the dataset that measures the genes, the proteins or the
 * hashtags: the mapped one where it does, else the first; null where none
 * does. Hashtags with no modality of their own are among the proteins, read
 * by antibodies as those are.
 *
 * @param {any} state - The page's state (`getMappingCandidates`, `getDataMapping`)
 * @param {'genes'|'proteins'|'hashtags'} measures
 * @returns {string|null}
 */
export function modalityMeasuring(state, measures) {
  const mapped = state.getDataMapping()?.modality ?? null;
  if (mapped !== null && modalityRole(mapped) === measures) return mapped;
  const own = (modalityNames(state.getMappingCandidates()) ?? []).find(modality => modalityRole(modality) === measures) ?? null;
  return own === null && measures === 'hashtags' ? modalityMeasuring(state, 'proteins') : own;
}

/**
 * Whether this dataset holds the matrix of the genes, the proteins or the
 * hashtags: a modality that measures them (`modalityMeasuring`), or, of a
 * dataset of one feature space, its genes.
 *
 * @param {any} state - The page's state (`getMappingCandidates`, `getDataMapping`)
 * @param {'genes'|'proteins'|'hashtags'} measures
 * @returns {boolean}
 */
export function holdsMeasured(state, measures) {
  return modalityMeasuring(state, measures) !== null || (measures === 'genes' && (modalityNames(state.getMappingCandidates()) ?? []).length === 0);
}

/**
 * What a form calls the latent space `key` it reads when told none: its own
 * key where the modality that holds it goes without saying, the mapped one or
 * the one an option is of (`measures`), else as the page names it
 * (`Antibody Capture:X_pca`).
 *
 * @param {any} state - The page's state (`getMappingCandidates`, `getDataMapping`)
 * @param {string} key - As the page names it
 * @param {'genes'|'proteins'|null} measures - What the option's latent space is made from, where it is of one alone
 * @returns {string}
 */
export function latentSaid(state, key, measures) {
  const own = ownRef({ slot: 'obsm', key }, modalityNames(state.getMappingCandidates()));
  const known = own.modality !== null && (own.modality === (state.getDataMapping()?.modality ?? null) || own.modality === (measures === null ? null : modalityMeasuring(state, measures)));
  return known ? own.key : key;
}

/** The result here that corrected the latent space `key` (`replacesMapped`), or undefined. */
function correctionOf(key, computed) {
  const held = computed === null ? undefined : indexOf(computed).byKey.get(pageKey({ slot: 'obsm', key }));
  return held !== undefined && replacesMapped(held.result, held.element) ? held.result : undefined;
}

/**
 * The latent space no integration made that `key` stands for: itself where
 * none made it, or, where a computation here made it by correcting another,
 * the one that read (back to the first of several); where that one is named
 * as integrated, or a correction read no latent space, the best by its name
 * of the others. Null when there is none.
 *
 * @param {any} state
 * @param {string|null} key - Null: the best by its name of those no integration made
 * @param {ComputedValue|null} computed
 * @returns {string|null}
 */
function uncorrectedLatentKey(state, key, computed) {
  const uncorrectedOnes = latentCandidates(state).filter(each => correctionOf(each.key, computed) === undefined && !isIntegratedLatent(each.key));
  // Back through what each correction read; a correction made from the array it replaced ends it.
  const passed = new Set();
  let from = key;
  while (from !== null && !passed.has(from)) {
    passed.add(from);
    const correction = correctionOf(from, computed);
    from = correction?.recipe.inputs.find(({ role }) => inputOfRole(methodOf(correction.method), role)?.kind === 'latent')?.key ?? from;
  }
  if (from !== null && uncorrectedOnes.some(each => each.key === from)) return from;
  return bestLatent(state, uncorrectedOnes);
}

/**
 * The latent space a measure of the latent space `key` is compared with
 * when it is told none (an input `against` another, `define-method.js`):
 * where an integration made `key`, by its name or by a computation here, the
 * one it stands for without it (`uncorrectedLatentKey`); null where none
 * made it, since there is no before.
 *
 * @param {any} state
 * @param {string|null} key - The latent space measured; null where the run makes it first
 * @param {ComputedValue|null} computed
 * @returns {string|null}
 */
export function comparedLatentKey(state, key, computed) {
  if (key === null || (correctionOf(key, computed) === undefined && !isIntegratedLatent(key))) return null;
  return uncorrectedLatentKey(state, key, computed);
}

/** Whether `obsm[key]` holds a tissue's places, by its name or as the person said. @param {any} state @param {string} key @returns {boolean} */
export const isTissueArray = (state, key) => state.getTissueArray(key)?.tissue === true;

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
  const vectors = state.getVectorFieldKeys();
  return (state.getMappingCandidates()?.obsm ?? [])
    .filter(item => latentCandidateReason(item) === null && !vectors.has(item.key) && item.storage === 'dense' && EMBEDDING_WIDTHS.includes(/** @type {number} */ (obsmWidth(item))))
    .map(item => ({ key: item.key, width: /** @type {number} */ (obsmWidth(item)) }));
}

/**
 * The embedding a method reads when it is told none, with where it was
 * found: the one the view in focus shows (`view`) where that is a whole
 * candidate (every column of it), else the data mapping's default layout in
 * 2 dimensions, else in 3, else its first enabled embedding that is one
 * (`mapping`), else the first candidate (`first`); null when the dataset has
 * none. The defaults come first because the enabled ones are listed by name:
 * a reference, which no view shows, would be read by its `X_pca` or
 * `X_tsne` before its UMAP.
 *
 * `beforeSections`: where that one holds sections laid side by side
 * (`sectionsOf`), the embedding they are of, so sections laid again are laid
 * from the same places.
 *
 * `tissue`: of the tissues alone (`state.getTissueArray`), found the same
 * way and before their sections were laid side by side; null when there is
 * none, whatever other embeddings there are.
 *
 * @param {any} state - The page's state (`getMappingCandidates`, `getDataMapping`, `getActiveViewId`, `getViewEmbeddingRef`)
 * @param {{beforeSections?: boolean, tissue?: boolean}} [of] - What the option says of its null (`automatic`)
 * @returns {{key: string, width: number, from: 'view'|'mapping'|'first'}|null}
 */
export function automaticEmbedding(state, { beforeSections = false, tissue = false } = {}) {
  const candidates = embeddingCandidates(state).filter(({ key }) => !tissue || isTissueArray(state, key));
  const read = (candidate, from) => {
    const source = beforeSections || tissue ? candidates.find(({ key }) => key === sectionsOf(candidate.key)) : undefined;
    return { ...(source ?? candidate), from };
  };
  const whole = ref => (ref === null || ref === undefined ? undefined : candidates.find(candidate => candidate.key === ref.key && ref.columns.length === candidate.width
    && ref.columns.every((column, at) => column === at)));
  const shown = whole(state.getViewEmbeddingRef(state.getActiveViewId()));
  if (shown !== undefined) return read(shown, 'view');
  const mapped = state.getDataMapping()?.embeddings;
  for (const ref of mapped === undefined ? [] : [mapped.defaults['2d'], mapped.defaults['3d'], ...mapped.enabled]) {
    const found = whole(ref);
    if (found !== undefined) return read(found, 'mapping');
  }
  return candidates.length === 0 ? null : read(candidates[0], 'first');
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

/** What squidpy names its graph of a tissue, and Compute's method of the same id its own. */
const TISSUE_GRAPH_KEY = 'spatial_connectivities';
const TISSUE_GRAPH_METHOD = 'tissue-neighbors';

/**
 * The graph of a tissue a method reads when it is told none: which cells
 * lie beside which, never which are alike (the data mapping's). The newest
 * computed here of the cells and the sections the method is asked of (Cells
 * left to Automatic is what a run would take now), so what it counts and
 * what it counts over are of one tissue; else the file's of squidpy's name;
 * null when there is none (it is made first).
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @param {ComputedValue} value - The `computed` value
 * @param {Record<string, any>} params - The method's options: its `cells`, and what names the sections
 * @returns {string|null}
 */
export function automaticTissueGraph(state, value, params) {
  const held = new Set(graphCandidates(state).map(({ key }) => key));
  const { byKey } = indexOf(value);
  const read = (option, automatic) => (params[option] === false ? null : params[option] ?? automaticLabelingKey(state, automatic, { computed: value, record: params }));
  const asked = JSON.stringify([read('section_key', 'section'), read('within_key', { withinSectionsOf: 'section_key' }), cellsTaken(params.cells, state)]);
  for (const result of [...value.results].reverse()) {
    if (result.method !== TISSUE_GRAPH_METHOD || !held.has(result.recipe.keys.connectivities)) continue;
    const { section_key: sections, within_key: within } = recipeNow(state, result).params;
    if (JSON.stringify([sections || null, within ?? null, askedNow(state, result).cells]) === asked) return result.recipe.keys.connectivities;
  }
  return held.has(TISSUE_GRAPH_KEY) && !byKey.has(`obsp/${TISSUE_GRAPH_KEY}`) ? TISSUE_GRAPH_KEY : null;
}

/**
 * The expression matrices of the mapped modality a computation can read,
 * each with whether it holds counts (the data mapping's fact of its stored
 * values, `reader/mapping-probe.js` `matrixValueFacts`, which a run's plan
 * reads too; null while it is not known: the catalog has not read the
 * values yet, or the dataset says nothing of its matrices) and whether
 * those are without their ambient RNA, in the Data mapping's order.
 *
 * @param {any} state - The page's state (`getMappingGroupChoices`, `getDataMapping`)
 * @returns {Array<{key: string, counts: boolean|null, corrected: boolean, estimated: boolean, mixed: boolean}>} `estimated`: counts that are not all whole numbers;
 *   `mixed`: its samples' values are not of one kind
 */
export function matrixCandidates(state) {
  const choices = state.getMappingGroupChoices?.('expression') ?? null;
  const mapped = state.getDataMapping()?.expression ?? null;
  if (choices === null) return mapped === null ? [] : [{ key: mapped, counts: null, corrected: false, estimated: false, mixed: false }];
  return choices.filter(choice => choice.value !== null && choice.usable).map(choice => ({ key: choice.value, counts: choice.counts, corrected: choice.corrected === true, estimated: choice.estimated === true, mixed: (choice.mixed ?? null) !== null }));
}

/**
 * The matrices of the modality `modality` as `matrixCandidates` lists the
 * mapped one's, each by the name an option knows it by (`matrixName`: behind
 * its modality's name where that is not the mapped one).
 *
 * @param {any} state - The page's state (`withMappingModality`, `getMappingGroupChoices`, `getDataMapping`)
 * @param {string|null} modality
 * @returns {Array<{key: string, counts: boolean|null, corrected: boolean, estimated: boolean, mixed: boolean}>}
 */
function matricesOf(state, modality) {
  const mapped = state.getDataMapping()?.modality ?? null;
  if (modality === mapped) return matrixCandidates(state);
  return state.withMappingModality(modality, () => state.getMappingGroupChoices('expression') ?? [])
    .filter(choice => choice.value !== null && choice.usable)
    .map(choice => ({ key: matrixName(matrixRef(choice.value, modality), mapped), counts: choice.counts, corrected: choice.corrected === true, estimated: choice.estimated === true, mixed: (choice.mixed ?? null) !== null }));
}

/**
 * The matrices of every modality but the mapped one, in the dataset's order.
 *
 * @param {any} state
 * @returns {Array<{key: string, counts: boolean|null, corrected: boolean, estimated: boolean, mixed: boolean, modality: string}>}
 */
export function otherMatrices(state) {
  const mapped = state.getDataMapping()?.modality ?? null;
  return (modalityNames(state.getMappingCandidates()) ?? []).filter(modality => modality !== mapped)
    .flatMap(modality => matricesOf(state, modality).map(matrix => ({ ...matrix, modality })));
}

/**
 * The matrix of the modality `modality` a method reads for its counts when
 * it is told none, by the name an option knows it by: the counts by the
 * ranked rule, else the one the dataset would open that modality with
 * (`defaultModalityGroups`); null where it holds none.
 *
 * @param {any} state
 * @param {string} modality
 * @returns {string|null}
 */
export function countsMatrixOf(state, modality) {
  const mapped = state.getDataMapping()?.modality ?? null;
  const own = matricesOf(state, modality).map(matrix => ({ ...matrix, key: matrixValue(namedMatrix(matrix.key, mapped)) }));
  const key = countsMatrix(own) || state.defaultModalityGroups(modality).expression;
  return key === null ? null : matrixName(matrixRef(key, modality), mapped);
}

/**
 * The matrix a method reads for an `expression` option set to `named`, with
 * whether it holds counts: the matrix named; left to Automatic (null), what
 * the option's `automatic` says: the counts by the ranked rule
 * (`'counts'`, the default: `utils/field-roles.js` `countsMatrix`, a layer
 * named as counts, then `raw`, then `X`, each when it holds counts;
 * never a corrected matrix, which a person names),
 * else the mapped matrix, read as stored; the mapped matrix (`'mapped'`,
 * a method that computes from the values a person looks at); or one of the
 * two layers of spliced and unspliced counts (`'spliced'`, `'unspliced'`:
 * `utils/field-roles.js` `splicingLayers`). Null when the dataset has none.
 *
 * `measures`: of a method that reads the proteins, or the genes, alone
 * (`define-method.js`), Automatic is the counts of the modality that
 * measures them, mapped or not (`countsMatrixOf`); null where none does.
 *
 * The one answer to what Automatic reads: the run's plan reads the matrix it
 * names (`resolve.js`), the form rules out the choices that need counts by
 * its counts (`methods/shared.js` `ruledOutWithoutCounts`), and the form's
 * "Automatic: …" says it. A matrix this dataset does not list holds counts
 * as far as nothing says (null); the run refuses it.
 *
 * @param {any} state
 * @param {string|null} named - `X`, `raw`, `layer:<name>`, one of another modality (`prot:X`), or null for Automatic
 * @param {'counts'|'mapped'|'spliced'|'unspliced'} [automatic] - The option's (`option-schema.js` `MATRIX_AUTOMATIC`)
 * @param {'genes'|'proteins'|'hashtags'|null} [measures] - What the method's matrix is of, where it is of one modality alone
 * @returns {{key: string, counts: boolean|null, corrected: boolean, estimated: boolean}|null}
 */
export function matrixRead(state, named, automatic = 'counts', measures = null) {
  const matrices = matrixCandidates(state);
  const mapped = state.getDataMapping()?.expression ?? null;
  const found = {
    counts: () => countsMatrix(matrices) || mapped,
    mapped: () => mapped,
    spliced: () => splicingLayers(matrices)?.spliced ?? null,
    unspliced: () => splicingLayers(matrices)?.unspliced ?? null,
  };
  const own = measures === null ? null : modalityMeasuring(state, measures);
  if (named === null && measures !== null && !holdsMeasured(state, measures)) return null;
  const key = named ?? (own === null ? found[automatic]() : countsMatrixOf(state, own));
  if (key === null) return null;
  const listed = matrices.find(matrix => matrix.key === key) ?? (named === null && own === null ? undefined : otherMatrices(state).find(matrix => matrix.key === key));
  return { key, counts: listed?.counts ?? null, corrected: listed?.corrected ?? false, estimated: listed?.estimated ?? false };
}

/**
 * What to know before `method` takes the ambient RNA out of the counts of a
 * dataset whose file holds counts without it already (`corrected-layers.js`):
 * those are there to be read, and no method corrects them again. Null for
 * any other method, and where none is stored; one made here is its result's,
 * which a run again replaces or stands beside.
 *
 * @param {any} state
 * @param {{outputs: ReadonlyArray<{structure: string}>}} method
 * @param {ComputedValue|null} computed
 * @returns {string|null}
 */
export function correctedBeforeSentence(state, method, computed) {
  if (!method.outputs.some(output => output.structure === 'layers.corrected')) return null;
  const modality = state.getDataMapping()?.modality ?? null;
  const made = indexOf(computed).byKey;
  const stored = matrixCandidates(state).filter(matrix => matrix.corrected && !made.has(pageKey(matrixRef(matrix.key, modality)))).map(matrix => expressionMatrixName(matrix.key));
  if (stored.length === 0) return null;
  return `This dataset holds counts without their ambient RNA already, in ${stored.join(' and ')}: the next steps can read them as they are. A run estimates it again, from the counts as they were measured.`;
}

/**
 * Why a method that reads spliced and unspliced counts cannot be left to
 * Automatic: null where the two layers are found, or where the dataset lists
 * no matrix. Its run is refused with this and its form's Run is off with it.
 *
 * @param {{title: string, options: {entries: ReadonlyArray<{label: string, automatic?: any}>}}} method
 * @param {string|null} automatic - The matrix option's (`MATRIX_AUTOMATIC`)
 * @param {ReadonlyArray<{key: string}>} matrices - The dataset's
 * @returns {string|null}
 */
export function splicingNeeded(method, automatic, matrices) {
  if (!SPLICING.includes(automatic) || matrices.length === 0 || splicingLayers(matrices) !== null) return null;
  const labels = method.options.entries.filter(entry => SPLICING.includes(entry.automatic)).map(entry => entry.label);
  return `${upperFirst(method.title)} needs spliced and unspliced counts, as two layers velocyto, STARsolo or kb-python write (spliced and unspliced, or mature and nascent), and this dataset has none of those names; its matrices are ${listNames(matrices.map(matrix => matrix.key))}. If two of them are these counts, name them (${labels.join(', ')}).`;
}

/** The two layers of splicing, as a matrix option's Automatic names them. */
const SPLICING = Object.freeze(['spliced', 'unspliced']);

/**
 * The gene axis a matrix is on (`var`, or `raw` for `raw.X`), with its
 * modality.
 *
 * @param {any} state
 * @param {string} matrix - As an option names it (`namedMatrix`)
 * @returns {{axis: 'var'|'raw', modality: string|null}}
 */
export function geneAxisOfMatrix(state, matrix) {
  const ref = namedMatrix(matrix, state.getDataMapping()?.modality ?? null);
  return { axis: varAxisOf(ref), modality: ref.modality };
}

/**
 * The var column whose values name the genes of one gene axis of a
 * modality: the gene names column the data mapping names, on the axis it
 * maps and on the modality's other one (`raw.var` beside `var`) where that
 * has the column too, as the analyses name the genes of another matrix
 * (`DataState.openExpressionMatrix`); null where the axis's index names
 * them. The names a run's gene families and gene lists are matched against,
 * a result's genes are shown by, and a form's family counts.
 *
 * @param {any} state
 * @param {{modality: string|null, axis: 'var'|'raw'}} at
 * @returns {string|null}
 */
export function geneNamesColumn(state, at) {
  const mapping = state.getDataMapping();
  if (mapping?.expression === null || mapping?.expression === undefined) return null;
  const mapped = geneAxisOfMatrix(state, mapping.expression);
  if (mapped.modality !== at.modality) return null;
  if (typeof mapping.geneNames !== 'string' || !mapping.geneNames.startsWith('column:')) return null;
  const key = mapping.geneNames.slice('column:'.length);
  return mapped.axis === at.axis || geneAxisColumns(state, at).columns.some(column => column.key === key && column.usable === true) ? key : null;
}

/** The column of `obs` the dataset gives the key `key`, where the page shows it, whatever other field is shown under that name. */
export const columnOf = (state, key) => (state.obsData?.fields ?? []).find(field => field && isDatasetField(field) && field._isDeleted !== true && datasetKeyOf(field) === key);

/**
 * The name a computation knows each shown field of the cells by, as a
 * function of the field: a column of the dataset by the key the dataset gives
 * it, so a step reads the same column however it is shown; a field of the
 * person's own by the name it is shown under. A column whose key is the name
 * another field is shown under now is known by its own shown name, so a name
 * is one field, and the one the History finds under it
 * (`state/domains/fields.js` `fieldNamedIn`).
 *
 * @param {any} state - The page's state (`obsData`)
 * @returns {(field: any) => string}
 */
export function fieldNames(state) {
  const shown = new Set((state.obsData?.fields ?? [])
    .filter(field => field && field._isDeleted !== true && (!isDatasetField(field) || datasetKeyOf(field) !== field.key)).map(field => field.key));
  return field => {
    const key = isDatasetField(field) ? datasetKeyOf(field) : field.key;
    return key !== field.key && shown.has(key) ? field.key : key;
  };
}

/**
 * The shown field of the cells `name` names: the one a computation knows by
 * it (`fieldNames`), else the one shown under it, which is what a person or
 * an agent reads on the page; undefined for none.
 *
 * @param {any} state
 * @param {string} name
 * @returns {any}
 */
export function fieldNamed(state, name) {
  const shown = (state.obsData?.fields ?? []).filter(field => field && field._isDeleted !== true);
  const nameOf = fieldNames(state);
  return shown.find(field => nameOf(field) === name) ?? shown.find(field => field.key === name);
}

/**
 * What the page calls the field a computation knows by `name` (`fieldNamed`), which is what every list, line and
 * refusal says; `name` itself where it names none.
 *
 * @param {any} state
 * @param {string} name
 * @returns {string}
 */
export const nameShown = (state, name) => fieldNamed(state, name)?.key ?? name;

/**
 * The field of the person's own of an id (`MountedResult.own` notes it),
 * where the page shows it; undefined where they deleted it.
 *
 * @param {any} state
 * @param {string|null} id
 * @returns {any}
 */
export const ownFieldOf = (state, id) => (id === null ? undefined
  : (state.obsData?.fields ?? []).find(field => field?._userDefinedId === id && field._isDeleted !== true));

/**
 * What each category a result noted (`was`, by its code) is called now, by
 * its name then (of a number, or yes or no, its text says it too). It is known
 * while the field's categories are the run's, one for one, some of them
 * renamed: with one merged or deleted since, a code says another group, so a
 * name stays what the run named (and is refused where the field has none of
 * it, never taken for another).
 *
 * @template {string|number|boolean} Name
 * @param {ReadonlyArray<Name>} was
 * @param {ReadonlyArray<Name>} now
 * @returns {(name: Name) => Name}
 */
function categoryNamesNow(was, now) {
  const [ran, called] = [new Set(was), new Set(now)];
  const renamed = was.length === now.length && was.every((name, code) => name === now[code] || (!called.has(name) && !ran.has(now[code])));
  const names = new Map(renamed ? was.map((name, code) => [String(name), now[code]]) : []);
  return name => names.get(String(name)) ?? name;
}

/**
 * By input role, each field of the person's own a mounted result notes
 * (`MountedResult.own`): what its recipe names it (`was`), what it is called
 * now (`now`), and what a category of it is (`category`); all as at the run
 * where the field is not shown.
 *
 * @param {any} state
 * @param {import('./computed-value.js').MountedResult} result
 * @returns {Array<{role: string, was: string, now: string, category: (name: string) => string}>}
 */
function ownNames(state, { recipe, own = {} }) {
  return Object.entries(own).map(([role, { field, categories }]) => {
    const was = recipe.inputs.find(input => input.role === role).key;
    const shown = ownFieldOf(state, field);
    return { role, was, now: shown?.key ?? was, category: categoryNamesNow(categories ?? [], shown?.categories ?? []) };
  });
}

/**
 * `params` of a mounted result's method, each option that names a field of
 * the person's own the result notes, and categories of it (a root's, terminal
 * states', a restriction's), naming them as they are called now.
 */
function paramsNow(state, result, params) {
  const out = { ...params };
  for (const { role, was, now, category } of ownNames(state, result)) {
    const { kind, option, order } = inputOfRole(methodOf(result.method), role);
    const { key } = INPUT_KINDS[kind];
    if (order !== null && out[order]?.field === was) out[order] = renamedValue(out[order], now, category);
    if (key === undefined && out[option] === was) out[option] = now;
    else if (key !== undefined && out[option]?.[key] === was) out[option] = renamedValue(out[option], now, category, key);
  }
  return out;
}

/**
 * What a mounted result's step asked of its method, for what asks it again
 * (Run again, a result made anew because it is out of date): an option that
 * named a field of the person's own names it as it is called now, and one
 * that named categories of a field (a root, terminal states, a restriction,
 * the cells it was computed on) names that field and them so, whoever's the
 * field is. A field not shown keeps the names the run gave, and clusters whose
 * column shows others now the names they had last: asking again for those is
 * refused by who asks (`clustersReplaced`). A category is named by its text,
 * as an action takes it, also where the recipe holds it as the number, or the
 * yes or no, that its column does. A matrix of the modality the data
 * mapping named then is named behind it where another is mapped now (`rna:X`),
 * so what is computed again is of the same modality.
 *
 * @param {any} state - The page's state (`obsData`)
 * @param {import('./computed-value.js').MountedResult} result
 * @returns {Record<string, any>}
 */
export function askedNow(state, result) {
  const params = paramsNow(state, result, result.asked.params);
  const { cellsBy, recipe, own = {} } = result;
  if (cellsBy !== undefined) {
    const shown = cellsBy.field === null ? columnOf(state, cellsBy.key) : ownFieldOf(state, cellsBy.field);
    // By its codes, where the page has read them and they are of the same categories; else by the names they had.
    const read = Array.isArray(shown?.categories) && (cellsBy.field !== null || showsGroupsRead(shown, cellsBy.clusters));
    if (cellsBy.field === null) params.cells = renamedValue(params.cells, shown?.key ?? params.cells.field, read ? categoryNamesNow(cellsBy.categories, shown.categories) : calledNow(state, shown, cellsBy.clusters));
    else if (shown !== undefined) params.cells = renamedValue(params.cells, shown.key, categoryNamesNow(cellsBy.categories, shown.categories ?? []));
  }
  const nameOf = fieldNames(state);
  for (const { role, key, slot } of recipe.inputs) {
    const input = inputOfRole(methodOf(result.method), role);
    // A gene's values are no column.
    if (input === undefined || own[role] !== undefined || (input.kind === 'value' && slot !== 'obs')) continue;
    const option = INPUT_KINDS[input.kind].key === undefined ? input.order : input.option;
    // Of a column of the dataset the recipe holds the stored categories.
    const by = INPUT_KINDS[input.kind].key ?? 'field';
    const [asked, stored, column] = [params[option], recipe.params[option], columnOf(state, key)];
    if (!asked || !stored) continue;
    params[option] = { ...renamedValue(stored, column === undefined ? asked[by] : nameOf(column), calledNow(state, column, result.clusters?.[role]), by), ...(asked.cell === undefined ? {} : { cell: asked.cell }) };
  }
  const mapped = state.getDataMapping()?.modality ?? null;
  for (const { role, slot, key, modality = null } of recipe.inputs) {
    const input = inputOfRole(methodOf(result.method), role);
    if (input?.kind === 'expression' && input.option !== null && modality !== mapped) params[input.option] = matrixName({ slot: /** @type {'X'|'raw'|'layers'} */ (slot), key, modality }, mapped);
  }
  return Object.fromEntries(Object.entries(params).map(([option, value]) => [option, choosesCategories(value) ? renamedValue(value, value.field, String) : value]));
}

/**
 * The `cells` option of a mounted result as a line of code compares them: by
 * what the column holds. The step names them as the page calls them, by their
 * text; a column of the dataset has them by its own names, in its own type
 * (`1`, `true`), under its own key; a field of the person's own, by those it
 * has now.
 *
 * @param {any} state - The page's state (`obsData`)
 * @param {import('./computed-value.js').MountedResult} result
 * @returns {any}
 */
export function cellsHeld(state, { asked, cellsBy }) {
  const { cells } = asked.params;
  if (cellsBy === undefined) return cells;
  const { field, key, categories, stored = categories } = cellsBy;
  const own = field === null ? undefined : ownFieldOf(state, field);
  const held = field === null ? stored : categories.map(categoryNamesNow(categories, own?.categories ?? []));
  const heldAs = new Map(categories.map((name, code) => [String(name), held[code]]));
  return renamedValue(cells, field === null ? key : own?.key ?? key, name => heldAs.get(name) ?? name);
}

/**
 * The columns a mounted result read its groups of, or its cells were named by,
 * that show others now (`clusters-read.js`), each as the page calls it. The
 * column it wrote itself is none of them: a refinement in place shows its own.
 *
 * @param {any} state
 * @param {import('./computed-value.js').MountedResult} result
 * @returns {string[]}
 */
export function columnsReplaced(state, { recipe, own = {}, clusters = {}, cellsBy, elements }) {
  const written = new Set(elements.filter(({ slot }) => slot === 'obs').map(({ key }) => key));
  const read = [
    ...recipe.inputs.filter(({ role, slot, key }) => slot === 'obs' && typeof key === 'string' && own[role] === undefined).map(({ role, key }) => ({ key, note: clusters[role] })),
    ...(cellsBy === undefined || cellsBy.field !== null ? [] : [{ key: cellsBy.key, note: cellsBy.clusters }]),
  ];
  const replaced = read.filter(({ key }) => !written.has(key)).map(({ key, note }) => ({ column: columnOf(state, key), note })).filter(({ column, note }) => column !== undefined && !showsGroupsRead(column, note));
  return [...new Set(replaced.map(({ column }) => column.key))];
}

/**
 * The clusters a mounted result's step named (a root's, terminal states', a
 * restriction's, those its cells are of) that their column shows no more:
 * another run's are under its key, so asking the step again would run it on
 * those. Each with the option that names them and the field, by the names of
 * `askedNow`.
 *
 * @param {any} state
 * @param {import('./computed-value.js').MountedResult} result
 * @returns {Array<{option: string, field: string, names: string[]}>}
 */
export function clustersReplaced(state, result) {
  const params = askedNow(state, result);
  const { cellsBy, recipe, own = {}, clusters = {} } = result;
  const of = (option, key, note) => {
    const [column, value] = [columnOf(state, key), params[option]];
    if (!value || column === undefined || showsGroupsRead(column, note)) return [];
    return [{ option, field: nameShown(state, value.field), names: categoriesOfValue(value).map(String) }];
  };
  return [
    ...(cellsBy === undefined || cellsBy.field !== null ? [] : of('cells', cellsBy.key, cellsBy.clusters)),
    ...recipe.inputs.flatMap(({ role, key }) => {
      const input = inputOfRole(methodOf(result.method), role);
      return input === undefined || INPUT_KINDS[input.kind].key === undefined || own[role] !== undefined ? [] : of(input.option, key, clusters[role]);
    }),
  ];
}

/**
 * The fields and pages a mounted result's cells and groups were named by
 * (`methods/index.js` `resultGroups`), each field as it is called now.
 *
 * @param {any} state
 * @param {import('./computed-value.js').MountedResult} result
 * @returns {{fields: string[], pages: string[]}}
 */
export const groupsNamedNow = (state, result) => resultGroups({ ...result, recipe: recipeNow(state, result), asked: result.asked && { ...result.asked, params: askedNow(state, result) } });

/**
 * A mounted result's recipe as its details say it: each field of the
 * person's own it read, and its categories, by the names they have now. Its
 * id stays the hash of the recipe it ran by.
 *
 * @param {any} state
 * @param {import('./computed-value.js').MountedResult} result
 * @returns {any}
 */
export function recipeNow(state, result) {
  if (result.own === undefined) return result.recipe;
  const names = new Map(ownNames(state, result).map(({ role, now }) => [role, now]));
  return {
    ...result.recipe,
    params: paramsNow(state, result, result.recipe.params),
    inputs: result.recipe.inputs.map(input => (names.has(input.role) ? { ...input, key: names.get(input.role) } : input)),
  };
}

/**
 * The categorical obs fields a computation can group the cells by: the
 * file's, the computations' and the person's own (`own`), each by its name
 * (`fieldNames`) and as the page calls it (`shown`), with its categories where they are known. A field they
 * deleted is left out until they restore it; so is a categorical column of
 * an `obsm` data frame, since a computation groups the cells by a column of
 * `obs` or a field of their own (`resolve.js` `labelingNamed`).
 *
 * @param {any} state - The page's state (`obsData`)
 * @returns {Array<{key: string, shown: string, field: Object, categories: number|null, own: boolean}>}
 */
export function labelingCandidates(state) {
  const nameOf = fieldNames(state);
  return (state.obsData?.fields ?? [])
    .filter(field => field?.kind === 'category' && field._isDeleted !== true && (field.obsm ?? null) === null)
    .map(field => ({ key: nameOf(field), shown: field.key, field, categories: Array.isArray(field.categories) ? field.categories.length : field.categoryCount ?? null, own: !isDatasetField(field) }));
}

/** The numeric fields of the cells the page shows: the file's, the computations' and the person's own. */
const numericFields = state => (state.obsData?.fields ?? []).filter(field => field?.kind === 'continuous' && field._isDeleted !== true);

/**
 * The numeric obs fields a list of labelings takes beside the categorical
 * ones (`numbers: true`): as `labelingCandidates` lists those, but for the
 * categories.
 *
 * @param {any} state - The page's state (`obsData`)
 * @returns {Array<{key: string, shown: string, field: Object, own: boolean}>}
 */
export function numberCandidates(state) {
  const nameOf = fieldNames(state);
  return numericFields(state).filter(field => (field.obsm ?? null) === null).map(field => ({ key: nameOf(field), shown: field.key, field, own: !isDatasetField(field) }));
}

/**
 * The labeling an option reads when it is told none, by the option's
 * `automatic`: the sample the cells were captured in, by its name
 * (`'sample'`, `field-roles.js` `captureField`); a clustering by its name, else the first categorical
 * field in the ranked order (`'cluster'`, `clusterField`,
 * `firstColoringCandidates`), else the first in the file's order; the cells'
 * identity, cell types before any other annotation and those before clusters
 * (`'identity'`, `identityField`, what a dot plot groups by); the section of
 * a tissue each cell is of (`'section'`, `sectionsRead`), or what those of
 * another option are counted within (`{withinSectionsOf}`); none
 * (`'none'`, every cell together; `'own'`, one made for the method itself,
 * which the plan finds or makes, `resolve.js` `ownClustersOf`; and an option
 * that has no Automatic, a `required` one, whose field a person names).
 * Null when it finds none.
 *
 * @param {any} state
 * @param {'sample'|'cluster'|'identity'|'section'|{withinSectionsOf: string}|'none'|'own'|undefined} automatic - The option's
 * @param {{computed?: ComputedValue|null, record?: Record<string, unknown>}} [of] - What a tissue's sections are found by:
 *   the `computed` value, and the options they are named by
 * @returns {string|null}
 */
export function automaticLabelingKey(state, automatic, { computed = null, record = {} } = {}) {
  if (automatic === 'none' || automatic === 'own' || automatic === undefined) return null;
  const fields = labelingCandidates(state).map(({ key, categories }) => ({ key, categoryCount: categories }));
  if (automatic === 'section') return sectionsRead(state, fields, computed).sections;
  if (typeof automatic === 'object') {
    const named = /** @type {string|false|null} */ (record[automatic.withinSectionsOf] ?? null);
    if (named === false) return null;
    const read = sectionsRead(state, fields, computed);
    return named === null || named === read.sections ? read.within : sectionsWithinField(fields, named) || null;
  }
  if (automatic === 'sample') return captureField(fields) || null;
  if (automatic === 'identity') return identityField(fields) || null;
  // Any categorical field before none: with none at all, a method that reads one makes clusters.
  return clusterField(fields) || firstColoringCandidates(fields)[0]?.key || fields[0]?.key || null;
}

/**
 * The fields that name a tissue's sections when nothing says which: those
 * the newest result here that has sections was made of (its recipe's
 * `section_key` and `within_key`; none where its step chose one section), so
 * a tissue has the same sections in every method; else by their names (`field-roles.js` `sectionField`,
 * `sectionsWithinField`). Each null where there is none.
 *
 * @param {any} state
 * @param {Array<{key: string, categoryCount: number|null}>} fields
 * @param {ComputedValue|null} computed
 * @returns {{sections: string|null, within: string|null}}
 */
function sectionsRead(state, fields, computed) {
  const known = key => key === null || fields.some(field => field.key === key);
  for (const result of [...(computed?.results ?? [])].reverse()) {
    if (result.asked?.params.section_key === false) return { sections: null, within: null };
    if (typeof result.recipe.params?.section_key !== 'string') continue;
    const { section_key: sections, within_key: within } = paramsNow(state, result, { section_key: result.recipe.params.section_key, within_key: result.recipe.params.within_key ?? null });
    if (known(sections) && known(within)) return { sections, within };
  }
  const sections = sectionField(fields) || null;
  return { sections, within: sections === null ? null : sectionsWithinField(fields, sections) || null };
}

/**
 * The control of a perturbation screen an option reads when it is told
 * none (`automatic: 'control'`): of the fields named like one that says what
 * was done to each cell, best first (`field-roles.js` `perturbationFields`),
 * the first that holds categories named like a control and others beside
 * them, with those categories. `reading` where the categories of a field in
 * that order are not known yet; null where no field holds one, and a person
 * names it.
 *
 * @param {any} state
 * @param {(key: string) => ReadonlyArray<string>|null} categoriesOf - A field's categories as the page shows them, by
 *   the name `labelingCandidates` gives it; null while they are read
 * @returns {{field: string, categories: string[]}|{reading: string}|null}
 */
export function automaticControl(state, categoriesOf) {
  for (const field of perturbationFields(labelingCandidates(state))) {
    const names = categoriesOf(field);
    if (names === null) return { reading: field };
    const categories = controlCategories(names);
    if (categories.length > 0 && categories.length < names.length) return { field, categories };
  }
  return null;
}

/**
 * The numeric fields of the cells a pseudotime may be read from: every
 * continuous obs field of the file, of computations and of the person's own
 * (`own`), but one they deleted until they restore it,
 * a column of an `obsm` element among them
 * (`X_diffmap[1]`), in the page's order, each by its name (`fieldNames`) and
 * as the page calls it (`shown`), with the result that computed it (its element's, for an obsm column; null
 * for a stored one and one of their own) and the obsm element it is a column
 * of (null for any other).
 *
 * @param {any} state - The page's state (`obsData`)
 * @param {import('./computed-value.js').ComputedValue} value - The `computed` value
 * @returns {Array<{key: string, shown: string, result: string|null, obsm: string|null, own: boolean}>}
 */
export function pseudotimeCandidates(state, value) {
  const { byKey } = indexOf(value);
  const nameOf = fieldNames(state);
  return numericFields(state)
    .map(field => {
      const own = !isDatasetField(field);
      const obsm = field.obsm?.key ?? null;
      const at = obsm === null ? `obs/${datasetKeyOf(field)}` : `obsm/${obsm}`;
      return { key: nameOf(field), shown: field.key, result: own ? null : byKey.get(at)?.result.id ?? null, obsm, own };
    });
}

/**
 * The pseudotime a method reads when it is told none: of the columns of
 * `obs` named like a pseudotime (`field-roles.js` `pseudotimeFields`), the
 * one the newest computation made (what the person just computed is what
 * they meant), else the best named of the file's and of the person's own;
 * null when no field is named so. An obsm column (`X_diffmap[1]`) is read
 * when named, never taken by itself. A pseudotime is never made first: it
 * needs a root.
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
 * data mapping's catalog; `usable`: whether it can name or annotate the
 * genes), with the axis's gene count.
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @param {{modality: string|null, axis: 'var'|'raw'}} at
 * @returns {{columns: Array<{key: string, dtype?: string, usable?: boolean}>, genes: number|null}}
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
 * Whether the person took the obs column `key` away (the key the dataset
 * gives it, as the page names it), or, with `own`, the field of their own of
 * that name: `'deleted'` (Deleted fields holds it to restore), `'purged'`
 * (deleted for good), or null. No computation reads one taken away: it would
 * answer from a field its own page shows no more.
 *
 * @param {any} state - The page's state (`obsData`)
 * @param {string} key
 * @param {{own?: boolean}} [options]
 * @returns {'deleted'|'purged'|null}
 */
export function columnDeletion(state, key, { own = false } = {}) {
  const named = (state.obsData?.fields ?? []).filter(field => field && (own || isDatasetField(field)) && datasetKeyOf(field) === key);
  if (named.length === 0 || named.some(field => field._isDeleted !== true)) return null;
  return named.every(field => field._isPurged === true) ? 'purged' : 'deleted';
}

/**
 * The name of the field a run reads for the element `ref` (of role `role`) of
 * a mounted result of the method `of`, where the person took it away: the
 * element itself, or for a graph of groups the field its groups are of (its
 * maker's labeling: a column of obs, or the field of the person's own the
 * result notes, `MountedResult.own`); null where it is here, or for an
 * element that reads none.
 */
function fieldTakenFrom(state, of, result, role, ref) {
  const taken = key => (columnDeletion(state, key) === null ? null : key);
  if (ref.slot === 'obs') return taken(ref.key);
  if (partsRecordOf(of.superset.find(output => output.role === role)?.structure) === null) return null;
  const labeling = groupingInputOf(of)?.role;
  const noted = result.own?.[labeling];
  if (noted !== undefined) {
    const field = (state.obsData?.fields ?? []).find(each => each?._userDefinedId === noted.field);
    return field?._isDeleted === true ? field.key : null;
  }
  const from = result.recipe.inputs.find(input => input.role === labeling);
  return typeof from?.key === 'string' ? taken(presentedRef({ slot: 'obs', key: from.key, modality: from.modality ?? null }).key) : null;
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
 * role (`keys`), or null when it holds not every one required: it was
 * computed with other options (`missing` names them), or the person deleted
 * a field one is read from (`deleted` names the first; an optional
 * element so read is left out).
 *
 * @param {any} state - The page's state (`obsData`)
 * @param {{results: ReadonlyArray<any>}} value - The `computed` value
 * @param {{of: string, reads: (params: Object) => {required: string[], optional: string[]}}} input
 * @param {Object} params
 * @returns {Array<{result: Object, keys: Record<string, {slot: string, key: string, modality: string|null}>|null, missing: string[], deleted: string|null}>}
 */
export function resultCandidates(state, value, input, params) {
  const of = methodOf(input.of);
  const { required, optional } = input.reads(params);
  return value.results.filter(result => result.method === of.id).map(result => {
    const elements = elementsByRole(of, result);
    const missing = required.filter(role => elements[role] === undefined);
    if (missing.length > 0) return { result, keys: null, missing, deleted: null };
    const deletedFor = role => fieldTakenFrom(state, of, result, role, elements[role]);
    const deleted = required.map(deletedFor).find(column => column !== null) ?? null;
    if (deleted !== null) return { result, keys: null, missing, deleted };
    const read = [...required, ...optional.filter(role => elements[role] !== undefined && deletedFor(role) === null)];
    return { result, keys: Object.fromEntries(read.map(role => [role, elements[role]])), missing, deleted };
  });
}

/**
 * What a run reads of the file it is planned on to find a result the file
 * stores: the keys each group holds, the dataset's own or a modality's
 * (`adapter.storedKeys`; of obs, but the columns the person deleted),
 * whether an element it stores is the shape a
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
