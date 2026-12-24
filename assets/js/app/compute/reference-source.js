/**
 * @fileoverview The reference as a source a run reads beside the dataset
 * open (`methods/define-method.js` `INPUT_SOURCES`): what `resolve.js`
 * plans its inputs against and `run.js` fills them from.
 *
 * A reference is never shown, so it has no `DataState`: its state here is
 * the little a plan reads of one, over the lease's own adapter
 * (`reference.js`): its fields (each categorical one's codes read when a
 * plan names it, as the page loads a field), its data mapping (the
 * reference's launch defaults: no one maps it), its open cells (a share
 * the lease opened with `reference_cells`), and the values the page shows
 * the expression in (a reference is read in the query's transform). It
 * holds no view, no highlight page and no filter: its cells are its open
 * cells, every one.
 *
 * Results a run makes on the reference (a basis it lacks: inner plans with
 * no step) are kept in the reference's computed store by their recipes
 * and mounted on its adapter for the run's later reads
 * (`referenceComputedOf`): one list a reader, as its mounts are, so every
 * lease of an opening plans against what any run mounted there; the store
 * keeps them while the holder `mapped:<query id>` names them
 * (`referenceHolder`).
 *
 * @module app/compute/reference-source
 */

import { createCellIdentity } from '../../data/cell-identity.js';
import { modalityNames } from '../../data/data-mapping-candidates.js';
import { vectorFieldKeys } from '../../data/data-mapping.js';
import { librarySizeFields } from '../utils/field-roles.js';
import { EMPTY_COMPUTED, codeOfStored, indexOf, mountRequestsOf, withResult } from './computed-value.js';

/**
 * The cells a reference opened: every cell of its file, or the share the
 * lease asked for (`client.cellSubset`: ascending original positions, in the
 * order its file stores them).
 *
 * @param {{client?: {cellSubset?: {nObs: number, kept?: Uint32Array|null, openOrder?: Uint32Array|null, orderProven?: boolean}|null, nObs?: number}|null, description: {nObs: number}}} lease
 */
function identityOf(lease) {
  const subset = lease.client?.cellSubset ?? null;
  if (subset === null || subset.kept === undefined || subset.kept === null) return createCellIdentity({ nObs: lease.description.nObs });
  return createCellIdentity({ nObs: subset.nObs, kept: subset.kept, openOrder: subset.openOrder ?? null, orderProven: subset.orderProven === true });
}

/**
 * The state a plan reads of a reference (module overview).
 *
 * @param {{adapter: Object, description: Object, client?: Object|null}} lease
 * @param {{getExpressionTransform: () => Object}} page - The page's state: the transform the values are read in
 * @returns {Object}
 */
export function referenceStateOf(lease, page) {
  const { adapter } = lease;
  const candidates = adapter.getMappingCandidates();
  const mapping = candidates?.defaults ?? null;
  const fields = adapter.getObsFields().fields.map(field => ({ ...field, loaded: false }));
  const identity = identityOf(lease);
  /** Each field's read under way, by its position. */
  const loading = new Map();

  async function ensureFieldLoaded(index, { signal = null } = {}) {
    const field = fields[index];
    if (field === undefined) throw new Error(`Obs field ${index} is not available.`);
    if (field.loaded) return field;
    let read = loading.get(index);
    if (read === undefined) {
      read = adapter.getObsFieldData(field.key, { signal }).then(data => {
        if (data.kind === 'category') Object.assign(field, { codes: codesOf(data), categories: [...data.categories], loaded: true });
        else Object.assign(field, { values: data.dtype === 'float64' ? new Float64Array(data.data) : new Float32Array(data.data), loaded: true });
        return field;
      }).finally(() => loading.delete(index));
      loading.set(index, read);
    }
    return read;
  }

  return Object.freeze({
    pointCount: identity.n,
    cellIdentity: identity,
    categoryTransparency: null,
    obsData: Object.freeze({ fields }),
    getFields: () => fields,
    getVarFields: () => [],
    ensureFieldLoaded,
    ensureVarFieldLoaded: async () => {
      throw new Error('A reference\'s genes are read as a matrix, not as fields.');
    },
    getMappingCandidates: () => candidates,
    getVectorFieldKeys: () => vectorFieldKeys((candidates?.obsm ?? []).map(item => item.key)),
    getDataMapping: () => mapping,
    // Its matrices are read as its file says: a person speaks of the open dataset's.
    getLog1pSaid: () => ({}),
    getMappingGroupChoices: () => null,
    // No view shows it, so none hides a cell of it.
    getFilteredCount: () => ({ shown: identity.n, total: identity.n }),
    getActiveViewId: () => null,
    getViewEmbeddingRef: () => null,
    // A reference's values are read as the query's are shown: one transform for both sides.
    getExpressionTransform: () => page.getExpressionTransform(),
    whenMappingCompleted: async () => {},
    mappingCompletionFailure: () => null,
    storedCellTotals: () => adapter.getFileMetadata().totalCounts?.get(mapping?.modality ?? null) ?? null,
    /** The obs columns that may be the cells' totals of `modality`: the file's continuous columns of obs, by their keys (`libraryTotalCandidates`). */
    libraryTotalCandidates(modality) {
      const positions = new Map();
      fields.forEach((field, index) => {
        if (field.kind === 'continuous' && (field.obsm ?? null) === null) positions.set(field.key, index);
      });
      return { positions, candidates: librarySizeFields([...positions.keys()].map(key => ({ key })), { modality, modalities: candidates === null ? null : modalityNames(candidates) }) };
    },
    isComputedArray: () => false,
  });
}

/** A categorical column's codes as the page holds them: in the integer type its read names. */
function codesOf(data) {
  const Type = { int8: Int8Array, int16: Int16Array, int32: Int32Array, uint8: Uint8Array, uint16: Uint16Array }[data.dtype] ?? Int32Array;
  return new Type(data.data);
}

/**
 * What runs have made on a reference's reader, by the reader (`referenceComputedOf`).
 * @type {WeakMap<Object, ReturnType<typeof createReferenceComputed>>}
 */
const computedByReader = new WeakMap();

/**
 * What runs have made on a reference, as the `computed` value of a page
 * holds results: those mounted on the reference's reader, each made (its
 * values are in the reference's store), so a plan reads them as results,
 * never as columns of the file, and a later plan finds them made. One a
 * reader: its mounts outlive the lease of the run that made them, and a
 * later lease of the same opening reads the same mounts.
 *
 * @param {Object} adapter - The lease's reader (`lease.adapter`)
 */
export function referenceComputedOf(adapter) {
  let made = computedByReader.get(adapter);
  if (made === undefined) {
    made = createReferenceComputed(adapter);
    computedByReader.set(adapter, made);
  }
  return made;
}

/** @param {{mount: Function, getFileMetadata: () => {computed: ReadonlyArray<{code: string, keys: ReadonlyArray<string>}>}}} adapter */
function createReferenceComputed(adapter) {
  let value = EMPTY_COMPUTED;
  return Object.freeze({
    value: () => value,
    mounted: () => value,
    /** The results that hold keys on the reference (`computed-data.js` `holders`): those mounted there. */
    holders: () => value.results,
    /** As the page's (`computed-data.js` `statusOf`), of what a plan asks: whether a result is there, and the code behind its values. */
    statusOf(id) {
      const result = indexOf(value).byId.get(id);
      return result === undefined ? null : { made: true, code: result.code };
    },
    /** The code behind an element of the reference's file, as it is read now (`computed-value.js` `codeOfStored`). */
    codeInFile: ref => codeOfStored(adapter, ref),
    /** Mount `result` (`MountedResult`, kept in the reference's store) beside the reference's own arrays. */
    async mount(result, { signal = null } = {}) {
      const next = withResult(value, result);
      await adapter.mount(mountRequestsOf(next), { signal });
      value = next;
    },
    /** The ids of every result mounted. */
    ids: () => value.results.map(result => result.id),
  });
}

/**
 * The holder of what a query keeps made on a reference
 * (`computedRefer(holder, ids, scopes)`): the query's dataset by its id,
 * held as a history holds its results, so the reference's store keeps them
 * for a later mapping of any dataset whose history names them.
 *
 * @param {string} queryId - What names the dataset open in a recipe (`datasetKey()`)
 * @returns {{kind: 'history', id: string}}
 */
export const referenceHolder = queryId => Object.freeze({ kind: 'history', id: `mapped:${queryId}` });
