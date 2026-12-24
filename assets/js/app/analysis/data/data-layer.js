/**
 * Data Abstraction Layer for Page Analysis
 *
 * Provides a unified interface for accessing any variable from pages:
 * - Categorical obs fields (cell type, cluster, patient ID, etc.)
 * - Continuous obs fields (pseudotime, QC metrics, age)
 * - Gene expression values
 *
 * Features (configurable via options):
 * - LRU caching for fetched data
 * - Request deduplication (prevents duplicate fetches)
 * - Prefetching for likely next selections
 * - Whole gene columns for computations (sparse entries or a loaded field)
 * - Page version tracking for cache correctness
 * - Worker integration for heavy computations
 * - Notification center integration for user feedback
 *
 * Data loading coverage (large dataset support):
 * This layer delegates all actual I/O to the core dataset loaders in
 * `cellucid/assets/js/data/data-loaders.js`, which cover:
 * - Points: `loadPointsBinary`
 * - Field lists and graph summary: `loadObsFields`, `loadGeneList`, `loadConnectivitySummary`
 * - Fields: `loadObsFieldData`, `loadVarFieldData`
 * - Graph edges: `loadEdges`
 * - Dataset identity: `loadDatasetIdentity` (+ embeddings metadata helpers)
 *
 * The Genes Panel feature relies specifically on:
 * - `ensureObsFieldLoaded()` → categorical obs codes/categories (grouping)
 * - `readGeneColumn()` → one gene's sparse entries, or a loaded field's values (streamed)
 * - `deliverGeneColumns()` / `deliverGeneCellSubset()` → genes read at the
 *   source and delivered to the analysis workers over a gene route
 *   (`data/gene-delivery.js`): their values never cross this thread
 *
 * @module data/data-layer
 */

import { isContinuousValues } from '../../../data/continuous-values.js';
import { LRUCache } from '../shared/lru-cache.js';
import { notices } from '../../../utils/notices.js';
import { abortReason, isCancellation, throwIfAborted, SharedWork, cancel, onAbort, requireSignalOrNull } from '../../../utils/abort.js';
import {
  isRestOfPageId,
  getBasePageIdFromRestOf,
  getRestOfPageName
} from '../shared/page-derivation-utils.js';
import { inputsNow } from '../shared/held-cells.js';
import { priorityPrefix } from '../../../data/cell-priority.js';
import { fmix32 } from '../../../numerics/rng.js';
import { setOwnDataProperty } from '../../../utils/exact-record.js';
import { categoryLookOf, fieldCategoryCss } from '../../utils/category-state.js';
import { fieldIdentity } from '../../utils/field-identity.js';
import { categoryOrderName, categoryOrderOf, placesByField } from '../../utils/category-order.js';
import { fieldsSamplesMayShare, referenceAmong } from '../../utils/field-roles.js';
import { categoryTotals } from '../../state/managers/field/summary.js';
import { matrixRead } from '../../compute/candidates.js';
import { categoryDisplayName } from '../../actions/targets/names.js';
import { categoryKeyOfField } from '../shared/field-category-key.js';
import { donorsOfGroups } from '../stats/replicate-checks.js';
import { foldChangeChosen } from '../operations/gene-statistics.js';
import {
  isCategoricalCodes,
  missingCategoryCode
} from '../../../data/categorical-storage-contract.js';
import { debugWarn } from '../shared/debug-utils.js';
import { categoryCounts } from '../shared/category-counts.js';
import { createGeneIndex, geneIdentities, matrixIdentities, namesGiven } from '../shared/gene-sets.js';
import { EMPTY_CELLS, cellsGivenBy, cellsReadFor, restOfCells, unionOfCells } from '../shared/run-cells.js';
import { featureValues, geneChoices, mayBeFeature, modalityOfMatrix } from './named-gene.js';
import { gatherCodes, gatherGene, gatherListed, gatherValues } from './page-values.js';
import {
  createSlicedYield,
  waitForAvailableSlot
} from '../shared/concurrency-utils.js';
import { formatDuration, formatCountOf } from '../../../utils/format-units.js';
import { cellsSteady } from '../../../data/open-cells-work.js';
import { countedSharedNames } from '../../../data/gene-names.js';
import { registerResidentHolder, residencyBudgetBytes } from '../../../data/memory-budget.js';
import { ContractError, failureDetails, failureSentence } from '../../../utils/errors.js';
import { dispatchFromControl } from '../../actions/control-dispatch.js';
import { cellLibrarySizes, factorsOf, totalsOfObsField, totalsSourceOf } from '../../../data/library-sizes.js';
import { countsAntibodies } from '../../../data/modality-roles.js';
import { expressionMatrixLabel, expressionMatrixName } from '../../../data/data-mapping.js';
import { correctedTotalsKey } from '../../../data/anndata/corrected-layers.js';
import { matrixRef } from '../../../data/anndata/element-slots.js';
import { DSB_VALUES, RAW_VALUES, STORED_SETTING, effectiveTransform, factorsOfCells, isRawValues, testTransform, transformBlock, transformColumn, transformKey, valuesRecord } from '../../../data/expression-transform.js';

// =============================================================================
// PARALLEL LOADING
// =============================================================================
//
// The fields a single analysis needs are independent of one another, and the
// AnnData reader reads those asked for together as one batch. Awaiting each
// one before asking for the next makes the wall clock the *sum* of the round
// trips on a remote file instead of the deepest one. Every field a request
// needs is asked for at once: the reader's fetch scheduler holds the reads to
// what the link carries (`backgroundConcurrency`, measured), which no number
// here could know.

/**
 * The mapped matrix as an analysis names it (`Mapped (X · counts)`,
 * `expressionMatrixLabel`): a result says beside it the values it computed
 * from (the expression transform, `data/expression-transform.js`).
 */
const mappedName = (mapped, holds) => (mapped === null ? 'Mapped' : `Mapped (${expressionMatrixLabel(mapped, holds)})`);

/** @typedef {import('../operations/task-values.js').RunValues} RunValues */
/**
 * The key of a plot colored by a field's categories (`categoryKeyOf`), each
 * category in the legend's order: `value` its label as text, `null` for the
 * cells without a category (the legend's Missing row, last); `name` as the
 * legend names it; `color` as CSS. What the plots draw it with:
 * `plots/category-key.js`.
 *
 * @typedef {Array<{value: string|null, name: string, color: string}>} CategoryKey
 */

/** The values as stored, as a run's values. */
const RAW_RUN_VALUES = Object.freeze({ transform: RAW_VALUES, sizes: null, factors: null, key: transformKey(RAW_VALUES), record: null });

/** The run values of a matrix of proteins normalized by dsb: as stored, and said to be so. @type {RunValues} */
const DSB_RUN_VALUES = Object.freeze({ transform: DSB_VALUES, sizes: null, factors: null, key: transformKey(DSB_VALUES), record: Object.freeze(valuesRecord(DSB_VALUES, null)) });

/** A gene read from the source in a run's values (null: as stored). */
function transformedBy(column, values) {
  if (values === null || isRawValues(values.transform)) return column;
  return transformColumn(column, values.factors, values.transform.log1p);
}

/** What the expression menu says of `matrix`: whether it holds counts, and corrected ones, and what its samples hold where that is not of one kind (`mixed`). */
function holdsIn(menu, matrix) {
  const choice = menu?.find(each => each.value === matrix);
  const mixed = choice?.mixed ?? null;
  return { counts: choice?.counts === true, corrected: choice?.corrected === true, ...(mixed === null ? {} : { mixed }) };
}

/**
 * A gene an expression matrix does not have, refused by name: `code`
 * `analysis-gene-not-found`, `gene` the key.
 *
 * @param {string} gene
 * @param {string} label - The matrix as its choice names it
 * @returns {RangeError}
 */
function geneNotInMatrixError(gene, label) {
  return Object.assign(new RangeError(`${gene} is not a gene of ${label}`), { code: 'analysis-gene-not-found', gene });
}

/**
 * The categorical codes of an observation field, exactly as the field holds
 * them.
 *
 * Analysis reads codes at their own width (Uint8Array, Uint16Array or
 * Uint32Array) and asks each array for its missing code
 * (`missingCategoryCode`), so no field is copied to another width: a copy into
 * Uint16Array truncated every code above 65,535 of a uint32 field to another
 * category, and widened a uint8 field for nothing.
 *
 * @param {unknown} codes
 * @param {string} fieldKey
 * @returns {Uint8Array|Uint16Array|Uint32Array}
 */
function requireAnalysisCategoryCodes(codes, fieldKey) {
  if (!isCategoricalCodes(codes)) {
    throw new ContractError('analysis-field-codes',
      `Categorical observation field "${fieldKey}" must hold Uint8Array, ` +
      'Uint16Array or Uint32Array codes'
    );
  }
  return codes;
}

/**
 * Byte budget of the page-data cache: the device's `analysisPages` residency
 * share (`data/memory-budget.js`; 256 MiB of an 8 GiB device), read at every
 * write so a refused allocation elsewhere lowers it. Entry count alone does
 * not bound it: one entry holds a variable's values for every page it was
 * read for, which is 8 MB for a two-million-cell page of Float32 expression.
 * The page cell lists the data layer made (`_heldPageCellBytes`) count
 * against the same budget.
 *
 * @returns {number}
 */
function pageDataCacheBytes() {
  return residencyBudgetBytes('analysisPages');
}

/**
 * Bytes of per-cell values one cached `getDataForPages` result holds. Cell
 * lists are not counted here: they are the page memberships every result for
 * the same page shares, counted once beside the entries
 * (`DataLayer._heldPageCellBytes`). A plain array is counted at 8 bytes a
 * slot, and a record without values at none.
 *
 * @param {Array<{values: ArrayLike<unknown>}>} pageData
 * @returns {number}
 */
function pageDataValueBytes(pageData) {
  let bytes = 0;
  for (const page of pageData) {
    if (page?.values) bytes += arrayLikeBytes(page.values);
  }
  return bytes;
}

/**
 * Storage bytes of a per-cell array: a typed array's own byte length, or
 * 8 bytes a slot for a plain array.
 * @param {ArrayLike<unknown>} values
 * @returns {number}
 */
function arrayLikeBytes(values) {
  return ArrayBuffer.isView(values) ? values.byteLength : values.length * 8;
}

/**
 * Register a task with the slot gate without making the gate a second owner of
 * its rejection.
 *
 * `waitForAvailableSlot` races the set, so a rejected member would reject the
 * race *and* stay unhandled if the caller had already stopped waiting. The
 * guarded copy settles for the gate; the caller keeps and awaits the original.
 *
 * @param {Set<Promise<unknown>>} inFlight
 * @param {Promise<unknown>} task
 */
function trackSettlement(inFlight, task) {
  const guarded = task.then(() => {}, () => {});
  inFlight.add(guarded);
  void guarded.then(() => inFlight.delete(guarded));
}

// =============================================================================
// PAGE MEMBERSHIP DIGEST
// =============================================================================
//
// A page's cache identity is the *set* of its cell indices — never its
// cardinality and never a fixed-size sample of it. Two pages that differ by a
// single cell must produce different digests, so every index is folded in.
//
// The digest is emitted as 32 lowercase hex characters (four 32-bit lanes).
// Hex keeps the digest free of ':', ',', '|' and '@', which are the separators
// used by the cache key formats and by `invalidatePages()`.

/**
 * Create the four independent digest lanes with distinct offset bases.
 * @returns {Uint32Array}
 */
function createDigestLanes() {
  return new Uint32Array([0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35]);
}

/**
 * Fold one 32-bit word into every lane.
 *
 * The lanes use different constructions (FNV-1a, a position-weighted
 * polynomial, an avalanche mix, and a shifted multiply) so that a collision
 * would have to occur in all four simultaneously.
 *
 * @param {Uint32Array} lanes
 * @param {number} word
 */
function foldDigestWord(lanes, word) {
  const w = word >>> 0;
  lanes[0] = Math.imul(lanes[0] ^ w, 0x01000193);
  lanes[1] = Math.imul(lanes[1], 0x27220a95) + w + 1;
  lanes[2] = fmix32(lanes[2] ^ Math.imul(w + 0x9e3779b9, 0x85ebca6b));
  lanes[3] = Math.imul(lanes[3] ^ w, 0x1b873593) + (lanes[3] >>> 7);
}

/**
 * Fold an exact non-negative safe integer (both halves, so nothing is lost).
 * @param {Uint32Array} lanes
 * @param {number} value
 */
function foldDigestNumber(lanes, value) {
  foldDigestWord(lanes, value >>> 0);
  foldDigestWord(lanes, Math.floor(value / 0x100000000) >>> 0);
}

/**
 * Fold arbitrary text followed by a field separator.
 * @param {Uint32Array} lanes
 * @param {string} text
 */
function foldDigestText(lanes, text) {
  for (let i = 0; i < text.length; i++) {
    foldDigestWord(lanes, text.charCodeAt(i));
  }
  foldDigestWord(lanes, 0xffffffff);
}

/**
 * Fold the exact cell index set, then its cardinality as a separate field.
 * @param {Uint32Array} lanes
 * @param {ArrayLike<number>} cellIndices - Deduplicated, ascending index set.
 */
function foldDigestIndexSet(lanes, cellIndices) {
  const count = cellIndices.length;
  foldDigestNumber(lanes, count);
  for (let i = 0; i < count; i++) {
    foldDigestNumber(lanes, cellIndices[i]);
  }
}

/**
 * Emit the finalized digest.
 * @param {Uint32Array} lanes
 * @returns {string} 32 lowercase hex characters
 */
function finalizeDigest(lanes) {
  let out = '';
  for (let i = 0; i < lanes.length; i++) {
    out += fmix32(lanes[i]).toString(16).padStart(8, '0');
  }
  return out;
}

/**
 * @typedef {Object} PageMembershipRecord
 * @property {Object} page - The page object the record was derived from
 * @property {Object[]} groups - Its group list, by identity
 * @property {number} groupCount
 * @property {Array} structure - Per group: the group, its contributing
 *   `cellIndices` array (null when disabled or absent), and that array's length
 * @property {number} count - How many cells the union holds
 * @property {ArrayLike<number>} cells - The union as stored, for walking only
 * @property {Uint32Array} indices - The exact, deduplicated, ascending union
 *   (a cell list), built on first read; shared, never written
 * @property {Uint32Array|null} built - `indices` once read, else null
 * @property {string|null} digestName - Page name the digest was folded with
 * @property {string|null} digest - `pageId:digest`, or null until computed
 */

/**
 * Digest the exact per-cell category-code assignment a grouped analysis was
 * computed over.
 *
 * Grouped analyses — marker discovery is the one that caches — are addressed by
 * observation-field key, but a field's codes can be rewritten in place while the
 * key stays the same: merging two categories and moving one to "Unassigned" both
 * do exactly that to a user-defined field. The key therefore does not identify
 * the grouping, and a cache keyed on it alone would serve results computed for a
 * different partition of the same cells — a plausible answer to a question
 * nobody asked.
 *
 * Every code is folded, so two groupings differing in a single cell produce
 * different digests. Cardinality is folded as its own field, so a grouping is
 * never identified by how many cells it covers. The output is 32 lowercase hex
 * characters, which keeps it free of the separators the cache key formats use.
 *
 * The codes are read at their own width. The missing code of each width is
 * folded as 0xffffffff, a value no real code of any width takes (the largest
 * real uint32 code is 4,294,967,294), so one partition of the cells has one
 * digest whatever width its field is stored at.
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} codes - Per-cell category codes
 * @returns {string} 32 lowercase hex characters
 */
export function computeCategoryGroupingDigest(codes) {
  if (!isCategoricalCodes(codes) || codes.length === 0) {
    throw new ContractError('analysis-grouping-codes',
      'Category grouping digest requires non-empty per-cell categorical codes'
    );
  }
  const missing = missingCategoryCode(codes);
  const lanes = createDigestLanes();
  foldDigestNumber(lanes, codes.length);
  for (let index = 0; index < codes.length; index++) {
    const code = codes[index];
    foldDigestWord(lanes, code === missing ? 0xffffffff : code);
  }
  return finalizeDigest(lanes);
}

// =============================================================================
// TYPE DEFINITIONS
// =============================================================================

/**
 * @typedef {'categorical_obs' | 'continuous_obs' | 'gene_expression'} DataType
 */

/**
 * @typedef {Object} VariableInfo
 * @property {string} key - Variable identifier
 * @property {string} name - Display name
 * @property {'category' | 'continuous'} kind - Data kind
 * @property {string[]} [categories] - Category names for categorical variables
 * @property {number} [categoryCount] - Number of categories
 * @property {number} [min] - Minimum value for continuous variables
 * @property {number} [max] - Maximum value for continuous variables
 * @property {number} [mean] - Mean value for continuous variables
 * @property {boolean} loaded - Whether data is fully loaded
 * @property {{key: string, column: number|string}|null} [obsm] - An obs
 *   variable's `obsm` column (`X_pca[3]`), null for a column of `obs`: a
 *   default an analysis chooses by itself takes `obs` columns alone, as a
 *   dataset's launch defaults name them; an obsm column is chosen by hand
 * @property {number} [_fieldIndex] - Internal field index
 * @property {boolean} [_isGene] - Whether this is a gene expression variable
 */

/**
 * @typedef {Object} PageData
 * @property {string} pageId - Page identifier
 * @property {string} pageName - Human-readable page name
 * @property {VariableInfo} variableInfo - Information about the variable
 * @property {(string|number)[]} values - Decoded values for each cell
 * @property {Uint32Array} cellIndices - The page's open cell positions, ascending (shared: read only)
 * @property {number} cellCount - Total number of cells in this page data
 */

/**
 * @typedef {Object} FetchOptions
 * @property {DataType} type - Type of data to fetch
 * @property {string} variableKey - Variable key/name to fetch
 * @property {string[]} [pageIds] - Array of page IDs to include
 * @property {{key: string, groups: import('./cell-groups.js').CellGroup[]}} [cellGroups] - The groups to include in
 *   place of pages (`cell-groups.js`): each comes back as a page of its own `id` and name
 * @property {boolean} [noCache=false] - If true, bypass DataLayer caches for this call
 */

/**
 * @typedef {Object} DataLayerOptions
 * @property {boolean} [enableCache=true] - Enable LRU caching
 * @property {number|(() => number)} [cacheMaxBytes] - Page-data cache budget for
 *   the bytes of cached per-cell values and page cell lists, its one bound
 *   (no entry count, no age); by default the `analysisPages` share of the
 *   memory model (`residencyBudgetBytes`), read whenever the cache is trimmed
 * @property {boolean} [enableDedup=true] - Enable request deduplication
 * @property {boolean} [enablePrefetch=false] - Enable prefetching
 * @property {boolean} [enableVersionTracking=true] - Track page versions for cache correctness
 * @property {boolean} [enableNotifications=true] - Show notifications for long operations
 */

/**
 * @typedef {Object} BasicStats
 * @property {number} count - Number of valid values
 * @property {number|null} min - Minimum value
 * @property {number|null} max - Maximum value
 * @property {number|null} mean - Mean value
 * @property {number|null} median - Median value
 * @property {number|null} std - Standard deviation
 * @property {number} [q1] - First quartile
 * @property {number} [q3] - Third quartile
 */

/**
 * @typedef {Object} CategoryAggregation
 * @property {string[]} categories - Category names sorted by count
 * @property {number[]} counts - Counts for each category
 * @property {number[]} [percentages] - Percentages if normalized
 * @property {number} total - Total count
 */

/**
 * @typedef {Object} CacheStats
 * @property {Object} dataCache - Data cache statistics
 * @property {number} pendingRequests - Number of pending requests
 * @property {number} prefetchQueue - Size of prefetch queue
 */

// =============================================================================
// DATALAYER CLASS
// =============================================================================

/**
 * Unified Data Layer for Page Analysis
 *
 * Provides a complete interface for accessing cell data with optional
 * caching, deduplication, prefetching, and bulk loading capabilities.
 *
 * @example
 * // Basic usage
 * const dataLayer = new DataLayer(state);
 * const pageData = await dataLayer.getDataForPages({
 *   type: 'gene_expression',
 *   variableKey: 'BRCA1',
 *   pageIds: ['page1', 'page2']
 * });
 *
 * @example
 * // With custom options
 * const dataLayer = new DataLayer(state, {
 *   enableCache: true,
 *   enablePrefetch: true
 * });
 */
/** Whether `field` is an obs field the page shows: not one the person deleted (Deleted fields holds it to restore). */
function isShownObsField(field) {
  return field !== null && field !== undefined && field._isDeleted !== true;
}

/** The variable record of an obs field where it is of the kind `type` asks for, else null. */
function obsVariableInfo(type, field, index) {
  if (type === 'categorical_obs') return field.kind === 'category' ? categoricalVariableInfo(field, index) : null;
  return field.kind === 'continuous' ? continuousVariableInfo(field, index) : null;
}

/**
 * What an analysis reads of an obs field that is loaded (`DataLayer.ensureObsFieldLoaded`): the field itself, or a run's
 * copy of it (`DataLayer.holdInputs`).
 */
function obsFieldData(field, fieldIndex) {
  if (field.kind !== 'category') return { fieldIndex, field, kind: 'continuous', values: field.values };
  return {
    fieldIndex,
    field,
    kind: 'category',
    codes: requireAnalysisCategoryCodes(field.codes, field.key),
    categories: field.categories || [],
    // The order they are listed in, as indices (`utils/category-order.js`).
    order: categoryOrderOf(field),
    // The color each category is drawn in, read when asked
    // (`fieldCategoryCss`): a group's swatch or bar matches the view's.
    categoryCss: index => fieldCategoryCss(field, index)
  };
}

/**
 * The variable record of one categorical obs field.
 *
 * @param {Object} field
 * @param {number} index - The field's position in `obsData.fields`
 */
function categoricalVariableInfo(field, index) {
  return {
    key: field.key,
    name: field.key,
    kind: 'category',
    // Null until loaded for a column whose categories are found when
    // it is first read (a direct AnnData string or boolean column).
    categories: field.categories ?? null,
    categoryCount: field.categories === null ? null : (field.categories || []).length,
    obsm: field.obsm ?? null,
    loaded: field.loaded || false,
    _fieldIndex: index
  };
}

function continuousVariableInfo(field, index) {
  const stats = field._continuousStats || {};
  return {
    key: field.key,
    name: field.key,
    kind: 'continuous',
    min: stats.min ?? null,
    max: stats.max ?? null,
    mean: stats.mean ?? null,
    obsm: field.obsm ?? null,
    loaded: field.loaded || false,
    _fieldIndex: index
  };
}

function geneVariableInfo(field, index) {
  const stats = field._continuousStats || {};
  return {
    key: field.key,
    name: field.key,
    kind: 'continuous',
    min: stats.min ?? 0,
    max: stats.max ?? null,
    mean: stats.mean ?? null,
    loaded: field.loaded || false,
    _fieldIndex: index,
    _isGene: true
  };
}

export class DataLayer {
  /**
   * Create a new DataLayer instance
   *
   * @param {Object} state - Reference to DataState instance
   * @param {DataLayerOptions} [options={}] - Configuration options
   */
  constructor(state, options = {}) {
    const {
      enableCache = true,
      cacheMaxBytes = pageDataCacheBytes,
      enableDedup = true,
      enablePrefetch = false,
      enableVersionTracking = true,
      enableNotifications = true
    } = options;

    /** @type {Object} Reference to DataState */
    this.state = state;

    /** @type {DataLayerOptions} Configuration options */
    this._options = {
      enableCache,
      cacheMaxBytes,
      enableDedup,
      enablePrefetch,
      enableVersionTracking,
      enableNotifications
    };

    // Fast key->fieldIndex lookups (critical for streaming loaders).
    // Built lazily and treated as immutable for the lifetime of this DataLayer
    // instance (a new DataLayer is created per dataset/state).
    /** @type {Map<string, number>|null} */
    this._geneFieldIndexByKey = null;
    /** @type {Map<string, number>|null} */
    this._obsFieldIndexByKey = null;

    // LRU cache for page data (if enabled), bounded by the bytes of the
    // per-cell values it holds and the page cell lists made for them alone.
    this._dataCache = enableCache
      ? new LRUCache({
        maxBytes: cacheMaxBytes,
        sizeOf: pageDataValueBytes,
        heldBytes: () => this._heldPageCellBytes()
      })
      : null;

    // Pending requests for deduplication
    this._pendingRequests = enableDedup ? new Map() : null;
    // Dataset identity invalidates returned data; cache identity invalidates only
    // publication. Keeping these generations separate lets an explicit cache
    // cleanup avoid corrupting or rejecting otherwise valid in-flight work.
    this._datasetGeneration = 0;
    this._cacheGeneration = 0;
    this._fieldLoadLifecycle = new AbortController();
    /**
     * The expression matrices other than the mapped one an analysis has read
     * this generation (`_openMatrix`), by matrix and gene-name source.
     * @type {Map<string, Promise<{handle: Object, label: string, keys: string[], placeOf: (gene: string) => number|undefined}>>}
     */
    this._matrixHandles = new Map();
    /** The genes of each of those a gene list was matched with (`geneIndexOf`). @type {Map<string, ReturnType<typeof createGeneIndex>>} */
    this._geneIndexes = new Map();
    /** The cells genes of a matrix are read for, by its name, as it last answered (`geneCellsNow`). */
    this._geneCellsKnown = new Map();
    this._destroyed = false;
    // Genes read for more of the open cells (`gene-sample.js`, Genes read
    // for): every gene's values changed, so what was computed from them is
    // of another load, as when the mapping changes; work under way on the
    // earlier cells is let go at its next check.
    // Genes read again on the same cells (`readGenesAgain`) are too.
    this._geneSampleCells = state?.getGeneSample?.()?.cells ?? null;
    this._onGeneValues = () => {
      if (!this._destroyed) this._forgetGeneValues();
    };
    this._onGeneSample = ({ sample } = {}) => {
      const cells = sample?.cells ?? null;
      if (cells === this._geneSampleCells) return;
      this._geneSampleCells = cells;
      this._onGeneValues();
    };
    state?.on?.('gene-sample:changed', this._onGeneSample);
    state?.on?.('gene-values:changed', this._onGeneValues);
    // So for a computed matrix that left, or is another one under its name.
    state?.on?.('matrix:changed', this._onGeneValues);
    this._destroyPromise = null;

    // Prefetch queue
    this._prefetchQueue = [];
    this._prefetchTimeout = null;

    // Page version tracking for cache correctness
    this._pageVersions = enableVersionTracking ? new Map() : null;

    // The exact index set each recorded page version was computed from.
    //
    // Computing a page version is already a full pass over that page's cell
    // indices, and the fetch that follows needs the very same set. Keeping the
    // set beside its digest means the pass happens once instead of twice, and
    // — more importantly — it makes the values a cache entry holds provably
    // the values its key describes: built by separate traversals with an
    // `await` between them, a membership change in that window would be cached
    // under the version it no longer matched.
    /** @type {Map<string, {hash: string, indices?: Uint32Array, membership?: PageMembershipRecord}>} */
    this._pageIndexSnapshots = new Map();

    // Each page's exact membership and digest, recorded with the structure
    // they were derived from. See `_getPageMembership`.
    /** @type {Map<string, PageMembershipRecord>} */
    this._pageMemberships = new Map();

    // Notification center reference
    this._notifications = enableNotifications ? notices : null;

    // The memory model counts the page values and page cell lists kept
    // (the `analysisPages` share) and trims them, oldest first, when the
    // share shrinks or the page is hidden (`data/memory-budget.js`).
    this._stopCounting = registerResidentHolder('analysisPages', {
      label: 'analysis page values',
      bytes: () => this._keptPageBytes(),
      trim: budget => this._trimKeptPages(budget),
    });

    // Initialize page version tracking
    if (enableVersionTracking) {
      this._initPageVersionTracking();
    }
  }

  // ===========================================================================
  // FAST FIELD INDEX LOOKUPS (PERFORMANCE-CRITICAL)
  // ===========================================================================

  /**
   * A key -> field index lookup over `fields`, kept until a lookup finds it
   * out of date: an answer is checked against the field it names, and a key
   * that is absent or names another field (a field added, renamed or
   * replaced since) rebuilds the index once before answering. Only the
   * fields `admits` are indexed, and one it no longer admits (deleted since)
   * is out of date too. A name the page shows a field under is that field's,
   * whatever deleted one had it.
   *
   * @param {() => Array<{key?: string}>} fieldsOf
   * @param {(field: any) => boolean} [admits]
   * @returns {{get: (key: string) => number|undefined}}
   * @private
   */
  _createFieldIndexLookup(fieldsOf, admits = () => true) {
    let map = null;
    let indexedFields = null;
    const build = fields => {
      map = new Map();
      for (let i = 0; i < fields.length; i++) {
        const key = fields[i]?.key;
        if (typeof key !== 'string' || key.length === 0 || !admits(fields[i])) continue;
        const held = fields[map.get(key)];
        if (held === undefined || held._isDeleted === true) map.set(key, i);
      }
      indexedFields = fields;
    };
    return {
      get(key) {
        const fields = fieldsOf() || [];
        if (map === null || indexedFields !== fields) build(fields);
        let index = map.get(key);
        if (index === undefined || fields[index]?.key !== key || !admits(fields[index])) {
          build(fields);
          index = map.get(key);
        }
        return index;
      }
    };
  }

  /**
   * The geneKey -> var fieldIndex lookup, of every gene of the list: those of
   * the mapped matrix, and the features of other modalities opened beside
   * them (`_placeOfGene` opens one). A gene renamed since a result was made
   * is found by the name the result has of it.
   * @private
   */
  _getGeneFieldIndexMap() {
    if (!this._geneFieldIndexByKey) {
      const shown = this._createFieldIndexLookup(() => this.state?.varData?.fields);
      this._geneFieldIndexByKey = {
        get: key => {
          const index = shown.get(key);
          const name = index === undefined ? geneIdentities(this.state?.varData).aliases.get(key) : undefined;
          return name === undefined ? index : shown.get(name);
        },
      };
    }
    return this._geneFieldIndexByKey;
  }

  /**
   * Where the gene `geneKey` names is in the gene list; a feature of another
   * modality (`prot:CD3`) is made a field of it the first time it is read, as
   * coloring by it does (`DataState.openFeatures`). Undefined for a name of
   * no gene.
   *
   * @param {string} geneKey
   * @param {AbortSignal|null} signal
   * @returns {number|undefined|Promise<number|undefined>} At once for a gene of the list
   * @private
   */
  _placeOfGene(geneKey, signal) {
    const place = this._getGeneFieldIndexMap().get(geneKey);
    if (place !== undefined || typeof this.state.openFeatures !== 'function') return place;
    return this.state.openFeatures([geneKey], { signal }).then(() => this._getGeneFieldIndexMap().get(geneKey));
  }

  /**
   * The obsKey -> obs fieldIndex lookup, of the fields shown: a field the
   * person deleted is neither listed nor read until they restore it.
   * @private
   */
  _getObsFieldIndexMap() {
    this._obsFieldIndexByKey ??= this._createFieldIndexLookup(() => this.state?.obsData?.fields, isShownObsField);
    return this._obsFieldIndexByKey;
  }

  /**
   * What the page values and page cell lists kept hold, in bytes.
   * @returns {number}
   * @private
   */
  _keptPageBytes() {
    return (this._dataCache?.getStats().bytes ?? 0) + this._heldPageCellBytes();
  }

  /**
   * Let kept page values go, least recently used first, until they and the
   * page cell lists hold no more than `budget` bytes; at 0 the page
   * memberships and their index sets go too (made again by the next read).
   * Reads in flight finish and are delivered.
   *
   * @param {number} budget
   * @returns {string|null} What was let go, in words
   * @private
   */
  _trimKeptPages(budget) {
    let released = 0;
    if (this._dataCache) {
      for (const key of [...this._dataCache.keys()]) {
        if (this._keptPageBytes() <= budget) break;
        this._dataCache.delete(key);
        released++;
      }
    }
    if (budget === 0 && (this._pageIndexSnapshots.size > 0 || this._pageMemberships.size > 0)) {
      this._cacheGeneration += 1;
      this._pageIndexSnapshots.clear();
      this._pageMemberships.clear();
      released++;
    }
    return released === 0 ? null : 'values read for analysis pages';
  }

  // ===========================================================================
  // VARIABLE LISTING
  // ===========================================================================

  /**
   * The key of the categorical obs field the cells are colored by, or null:
   * the default field of the analyses that group the cells
   * (`options/composition-options.js` `defaultCellTypeField`).
   *
   * @returns {string|null}
   */
  getColoringCategoricalField() {
    const state = this.state;
    const active = state?.activeFieldSource === 'obs' && state.activeFieldIndex >= 0
      ? state.obsData?.fields?.[state.activeFieldIndex]
      : null;
    return active?.kind === 'category' ? active.key : null;
  }

  /**
   * Get list of available variables by type
   *
   * @param {DataType} type - Type of variables to list
   * @returns {VariableInfo[]} Array of variable information objects
   *
   * @example
   * const genes = dataLayer.getAvailableVariables('gene_expression');
   * console.log(`Found ${genes.length} genes`);
   */
  getAvailableVariables(type) {
    switch (type) {
      case 'categorical_obs':
        return this._getCategoricalObsVariables();
      case 'continuous_obs':
        return this._getContinuousObsVariables();
      case 'gene_expression':
        return this._getGeneExpressionVariables();
      default:
        throw new ContractError('analysis-variable-type', `Unknown variable type: ${String(type)}`);
    }
  }

  /**
   * The categorical obs fields shown: one the person deleted is no field to
   * analyse until they restore it.
   * @returns {VariableInfo[]}
   * @private
   */
  _getCategoricalObsVariables() {
    const obsData = this.state.obsData;
    if (!obsData || !obsData.fields) return [];

    const results = [];
    for (let i = 0; i < obsData.fields.length; i++) {
      const field = obsData.fields[i];
      if (isShownObsField(field) && field.kind === 'category') results.push(categoricalVariableInfo(field, i));
    }
    return results;
  }

  /**
   * The continuous obs fields shown (a deleted one is none).
   * @returns {VariableInfo[]}
   * @private
   */
  _getContinuousObsVariables() {
    const obsData = this.state.obsData;
    if (!obsData || !obsData.fields) return [];

    const results = [];
    for (let i = 0; i < obsData.fields.length; i++) {
      const field = obsData.fields[i];
      if (isShownObsField(field) && field.kind === 'continuous') results.push(continuousVariableInfo(field, i));
    }
    return results;
  }

  /**
   * The genes of the mapped matrix, what an analysis over a list of genes
   * reads; one gene is chosen from `geneChoices`.
   * @returns {VariableInfo[]}
   * @private
   */
  _getGeneExpressionVariables() {
    const results = [];
    (this.state.varData?.fields ?? []).forEach((field, index) => {
      if (this._isMappedGene(field)) results.push(geneVariableInfo(field, index));
    });
    return results;
  }

  /**
   * Whether a field of the gene list is a gene of the mapped matrix, or a
   * copy of one. A feature of another modality shown beside them
   * (`prot:CD3`, `managers/modality-features.js`) is read wherever one gene
   * is named (`getVariableInfo`); a run over a list of genes reads them from
   * one matrix, in one kind of values, and takes it once its modality is
   * mapped.
   * @param {Object|null} field
   * @returns {boolean}
   * @private
   */
  _isMappedGene(field) {
    return field != null && (field._isUserDefined !== true || (this.state.featureOf?.(field) ?? null) === null);
  }

  /**
   * Whether `key` names a gene of this dataset, told without a read: true
   * too of a feature of another modality no one opened yet (`prot:CD3`), and
   * while the names that would say are not read.
   *
   * @param {string} key
   * @returns {boolean}
   */
  holdsGene(key) {
    return this.getVariableInfo('gene_expression', key) !== null || mayBeFeature(this.state, key);
  }

  /**
   * The genes of the mapped matrix indexed for matching a list
   * (`shared/gene-sets.js` `resolveGenes`), made once a gene list.
   * @returns {ReturnType<typeof createGeneIndex>}
   */
  mappedGeneIndex() {
    const variables = this._getGeneExpressionVariables();
    if (this._mappedGeneIndex?.of !== variables) {
      this._mappedGeneIndex = { of: variables, index: createGeneIndex(variables.map(({ key }) => key), geneIdentities(this.state?.varData)) };
    }
    return this._mappedGeneIndex.index;
  }

  /**
   * The genes of one "Expression matrix" indexed for matching a list, on its
   * own axis (raw has its own).
   *
   * @param {string} [matrix='mapped']
   * @returns {Promise<ReturnType<typeof createGeneIndex>>}
   */
  async geneIndexOf(matrix = 'mapped') {
    if (this.resolveExpressionMatrix(matrix).read === null) return this.mappedGeneIndex();
    const generation = this._datasetGeneration;
    const index = createGeneIndex(await this.getGeneKeys(matrix), await this.getGeneIdentities(matrix));
    if (generation === this._datasetGeneration) this._geneIndexes.set(matrix, index);
    return index;
  }

  /** The same without a read: null for a matrix whose genes no list was matched with yet. @param {string} [matrix='mapped'] */
  geneIndexRead(matrix = 'mapped') {
    const mapped = this.state?.getDataMapping?.()?.expression ?? null;
    return matrix === 'mapped' || matrix === mapped ? this.mappedGeneIndex() : this._geneIndexes.get(matrix) ?? null;
  }

  /**
   * What one gene is chosen from: the genes of the mapped matrix and the
   * features of every other modality (`data/named-gene.js`).
   * @returns {ReturnType<typeof geneChoices>}
   */
  geneChoices() {
    return geneChoices(this.state, this._getGeneExpressionVariables());
  }

  /**
   * What the values of the gene `key` are shown in, whether as stored they
   * are counts, and what they are where the samples hold several kinds: the
   * mapped matrix's, or a feature's own modality's.
   *
   * @param {string} key
   * @returns {{transform: import('../../../data/expression-transform.js').ExpressionTransform, counts: boolean, mixed: import('../../../data/anndata/probe.js').MixedValues|null}}
   */
  valuesOfGene(key) {
    return featureValues(this.state, key, this._geneFieldOf(key))
      ?? { transform: this.expressionTransformOf('mapped'), counts: this.matrixHoldsCounts('mapped'), mixed: this.matrixMixes('mapped') };
  }

  /**
   * The open cells the genes `keys` are read for, the fewest any of them is:
   * a feature of another modality has a sample of its own
   * (`DataState.geneSampleOfField`). Null when each is read for every one.
   *
   * @param {ReadonlyArray<string>} keys
   * @returns {{cells: number, of: number}|null}
   */
  geneSampleOf(keys) {
    const samples = keys.map(key => {
      const field = this._geneFieldOf(key);
      return field !== null && typeof this.state.geneSampleOfField === 'function' ? this.state.geneSampleOfField(field) : this.state.getGeneSample?.() ?? null;
    }).filter(sample => sample !== null);
    return samples.length === 0 ? null : samples.reduce((least, sample) => (sample.cells < least.cells ? sample : least));
  }

  /**
   * Make each of `keys` that is a feature of another modality a field of the
   * gene list, as reading it would (`_placeOfGene`): a result put back is
   * asked for its genes before any is read.
   *
   * @param {ReadonlyArray<string>} keys
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<void>}
   */
  async openGenes(keys, { signal = null } = {}) {
    await Promise.all(keys.map(key => this._placeOfGene(key, signal)));
  }

  /** The gene's field, or null for a name of none in the gene list. @private */
  _geneFieldOf(key) {
    const place = this._getGeneFieldIndexMap().get(key);
    return place === undefined ? null : this.state.varData?.fields?.[place] ?? null;
  }

  /**
   * Whether the person took the gene `key` names away: `'deleted'` (Deleted
   * fields holds it to restore), `'purged'` (deleted for good), or null.
   * Deleting a gene is a choice of what is shown: it is still read and
   * tested with every gene, and a form that names it refuses it
   * (`FormBasedAnalysisUI._goneOption`).
   * @param {string} key
   * @returns {'deleted'|'purged'|null}
   */
  geneDeletion(key) {
    const index = this._getGeneFieldIndexMap().get(key);
    const field = index === undefined ? undefined : this.state.varData?.fields?.[index];
    if (field?._isDeleted !== true) return null;
    return field._isPurged === true ? 'purged' : 'deleted';
  }

  /**
   * The keys of the genes the person deleted, for good or to restore, in the
   * order of var (`geneDeletion`).
   * @returns {string[]}
   */
  deletedGeneKeys() {
    return (this.state.varData?.fields ?? []).filter(field => field?._isDeleted === true).map(field => field.key);
  }

  /**
   * Get variable info for a specific variable
   *
   * @param {DataType} type - Type of data
   * @param {string} key - Variable key
   * @returns {VariableInfo|null} Variable info or null if not found
   *
   * @example
   * const geneInfo = dataLayer.getVariableInfo('gene_expression', 'BRCA1');
   */
  getVariableInfo(type, key) {
    if (type === 'gene_expression') {
      // One gene's record, found through the key index: describing every gene
      // of a gene panel to read one would cost a record per gene per read.
      const index = this._getGeneFieldIndexMap().get(key);
      const field = index === undefined ? undefined : this.state.varData?.fields?.[index];
      return field === undefined ? null : geneVariableInfo(field, index);
    }
    if (type !== 'categorical_obs' && type !== 'continuous_obs') {
      throw new ContractError('analysis-variable-type', `Unknown variable type: ${String(type)}`);
    }
    // One field's record, found through the key index (of the fields shown).
    const index = this._getObsFieldIndexMap().get(key);
    const field = index === undefined ? undefined : this.state.obsData?.fields?.[index];
    if (field === undefined) return null;
    return obsVariableInfo(type, field, index);
  }

  // ===========================================================================
  // PAGE ACCESS
  // ===========================================================================

  /**
   * Get all highlight pages
   * @returns {Object[]} Array of page objects
   */
  getPages() {
    if (typeof this.state?.getHighlightPages !== 'function') {
      throw new ContractError('analysis-page-reader', 'DataLayer state.getHighlightPages is required');
    }
    const pages = this.state.getHighlightPages();
    if (!Array.isArray(pages)) {
      throw new ContractError('analysis-page-reader', 'DataLayer state.getHighlightPages must return an array');
    }
    return pages;
  }

  /**
   * Get the currently active highlight page ID.
   * Used by Quick Insights for "Dynamic" mode that follows the active page.
   * @returns {string|null}
   */
  getActiveHighlightPageId() {
    if (typeof this.state?.getActivePageId !== 'function') {
      throw new ContractError('analysis-page-reader',
        'DataLayer state.getActivePageId is required as the active page owner'
      );
    }
    const pageId = this.state.getActivePageId();
    if (pageId !== null && (typeof pageId !== 'string' || pageId.length === 0)) {
      throw new ContractError('analysis-active-page', 'DataLayer active page ID must be a non-empty string or null');
    }
    return pageId;
  }

  /**
   * Get the current persistent color for a highlight page.
   * @param {string} pageId
   * @returns {string|null}
   */
  getPageColor(pageId) {
    if (typeof this.state?.getHighlightPageColor !== 'function') {
      throw new ContractError('analysis-page-reader', 'DataLayer state.getHighlightPageColor is required');
    }
    const color = this.state.getHighlightPageColor(pageId);
    if (color !== null && (typeof color !== 'string' || color.length === 0)) {
      throw new ContractError('analysis-page-color', 'DataLayer page color must be a non-empty string or null');
    }
    return color;
  }

  /**
   * Set the persistent color for a highlight page: a highlight action, named
   * by the page's name.
   * @param {string} pageId
   * @param {string} color
   * @returns {Promise<object|null>} The action's result, or null when it was
   *   not applied (the notification says why)
   */
  setPageColor(pageId, color) {
    if (typeof this.state?.getHighlightPages !== 'function') {
      throw new ContractError('analysis-page-reader', 'DataLayer state.getHighlightPages is required');
    }
    const page = this.state.getHighlightPages().find(candidate => candidate.id === pageId);
    if (page === undefined) return Promise.resolve(null);
    return dispatchFromControl(
      'highlight.page.recolor',
      { page: page.name, color },
      { failure: 'Recoloring the highlight page failed', category: 'highlight' }
    );
  }

  /**
   * Get display information for a page ID (supports derived pages).
   *
   * @param {string} pageId
   * @returns {{ id: string, name: string, derived?: { kind: string, baseId: string } } | null}
   */
  getPageInfo(pageId) {
    if (!pageId) return null;

    if (isRestOfPageId(pageId)) {
      const baseId = getBasePageIdFromRestOf(pageId);
      const basePage = baseId ? (this.getPages().find(p => p.id === baseId) || null) : null;
      const baseName = basePage?.name || baseId || 'page';
      return {
        id: pageId,
        name: getRestOfPageName(baseName),
        derived: { kind: 'rest_of', baseId: baseId || '' }
      };
    }

    const page = this.getPages().find(p => p.id === pageId) || null;
    if (!page) return null;
    return { id: pageId, name: page.name };
  }

  /**
   * Get cell count for a page ID (supports derived pages).
   * Useful for UI display without needing to build large derived index arrays.
   *
   * @param {string} pageId
   * @returns {number}
   */
  getCellCountForPageId(pageId) {
    if (!pageId) return 0;

    if (isRestOfPageId(pageId)) {
      const baseId = getBasePageIdFromRestOf(pageId);
      const total = this.state?.pointCount || 0;
      const baseCount = baseId ? this.getCellCountForPageId(baseId) : 0;
      return Math.max(0, total - baseCount);
    }

    const page = this.getPages().find(p => p.id === pageId);
    if (!page) return 0;

    return this._getPageMembership(page).count;
  }

  /**
   * The first `m` of the open cells in their priority order
   * (`data/cell-priority.js`): a uniform random sample of them, as a
   * membership test (`priorityPrefix`). A progressive analysis takes its
   * first pass on it (`shared/progressive-cells.js`).
   *
   * @param {number} m
   * @returns {ReturnType<typeof priorityPrefix>}
   */
  cellSample(m) {
    const priority = this.state?.cellPriority;
    const n = this.state?.pointCount || 0;
    const kept = this._cellSampleMemo;
    if (kept !== undefined && kept.priority === priority && kept.n === n && kept.m === m) return kept.prefix;
    const prefix = priorityPrefix(priority, n, m);
    this._cellSampleMemo = { priority, n, m, prefix };
    return prefix;
  }

  /**
   * The cells of a page, as a cell list: a `Uint32Array` of open cell
   * positions, ascending, each once. A base page's is its membership,
   * shared with every read of it (and, for a page of one group, the group's
   * own list): callers read it and never write it.
   *
   * @param {string} pageId - Page identifier
   * @returns {Uint32Array}
   *
   * @example
   * const cellIndices = dataLayer.getCellIndicesForPage('page1');
   * console.log(`Page has ${cellIndices.length} cells`);
   */
  getCellIndicesForPage(pageId) {
    if (typeof pageId !== 'string' || pageId.length === 0) {
      throw new ContractError('analysis-page-id', 'pageId must be exact non-empty text');
    }

    // Derived "rest-of" page: complement of base page indices
    if (isRestOfPageId(pageId)) {
      const baseId = getBasePageIdFromRestOf(pageId);
      if (!baseId) return EMPTY_CELLS;

      const total = this.state?.pointCount || 0;
      if (!Number.isFinite(total) || total <= 0) {
        debugWarn('DataLayer', `Cannot compute derived page indices without pointCount (pageId=${pageId})`);
        return EMPTY_CELLS;
      }
      return restOfCells(this.getCellIndicesForPage(baseId), total);
    }

    const page = this.getPages().find(p => p.id === pageId);
    if (!page) {
      throw Object.assign(new Error(`Page not found: ${pageId}`), { code: 'analysis-page-not-found' });
    }

    return this._getPageMembership(page).indices;
  }

  /**
   * Bytes of the page cell lists the data layer made and holds — unions of
   * several groups, "rest of" complements, first-pass samples — each once,
   * however many cached results share it. A group's own list is the
   * highlight's, not counted here.
   *
   * @returns {number}
   * @private
   */
  _heldPageCellBytes() {
    const groupLists = new Set();
    for (const record of this._pageMemberships.values()) {
      for (const group of record.groups) {
        if (group?.cellIndices) groupLists.add(group.cellIndices);
      }
    }
    const counted = new Set();
    let bytes = 0;
    const add = list => {
      if (!ArrayBuffer.isView(list) || groupLists.has(list) || counted.has(list)) return;
      counted.add(list);
      bytes += list.byteLength;
    };
    for (const record of this._pageMemberships.values()) {
      add(record.cells);
      add(record.built);
    }
    for (const snapshot of this._pageIndexSnapshots.values()) add(snapshot.indices);
    return bytes;
  }

  /**
   * The exact membership of one base page, recomputed only when the structure
   * it is derived from changes.
   *
   * A page's membership is the union of its enabled groups' cell indices. The
   * analysis paths ask for it on every read — `getDataForPages` refreshes the
   * page version for every gene a signature or correlation loads, and the page
   * selectors ask for counts on every render — and an ask that rebuilt a
   * `Set` of every index, sorted it through a comparator and digested it again
   * would take most of a many-gene signature's time (measured:
   * 37_decisions_analysis.md).
   *
   * The record is reused while the page, its group list, every group object,
   * each group's `enabled` flag, its `cellIndices` array and that array's length
   * are all the very same — every way the application changes a page
   * (creating, removing or toggling a group, replacing a group's indices on
   * restore, replacing the group list, renaming) replaces or edits one of
   * those, and highlight index arrays are never edited in place once
   * published. The page name is recorded too, because it is part of the
   * digest.
   *
   * @param {Object} page
   * @returns {PageMembershipRecord}
   * @private
   */
  _getPageMembership(page) {
    const groups = Array.isArray(page.highlightedGroups)
      ? page.highlightedGroups
      : [];
    const cached = this._pageMemberships.get(page.id);
    if (
      cached !== undefined &&
      cached.page === page &&
      cached.groups === groups &&
      cached.groupCount === groups.length &&
      cached.structure.length === groups.length * 3
    ) {
      let unchanged = true;
      for (let i = 0; i < groups.length && unchanged; i++) {
        const group = groups[i];
        unchanged =
          cached.structure[i * 3] === group &&
          cached.structure[i * 3 + 1] === cellsGivenBy(group) &&
          cached.structure[i * 3 + 2] === (group.cellIndices?.length ?? -1);
      }
      if (unchanged) return cached;
    }

    const structure = [];
    const lists = [];
    for (const group of groups) {
      const cells = cellsGivenBy(group);
      structure.push(group, cells, group.cellIndices?.length ?? -1);
      if (cells !== null) lists.push(cells);
    }
    const union = unionOfCells(lists, this.state?.pointCount);
    const record = {
      page,
      groups,
      groupCount: groups.length,
      structure,
      count: union.count,
      cells: union.cells,
      /** @type {Uint32Array|null} `indices` once read */
      built: null,
      // Materialised on first read and kept: a count or a digest never builds it.
      get indices() {
        this.built ??= union.indices();
        return this.built;
      },
      digestName: null,
      digest: null,
    };
    // A record holds its page's index array, so records of pages that no
    // longer exist are dropped whenever a new one is made.
    const livePageIds = new Set(this.getPages().map(livePage => livePage.id));
    for (const pageId of this._pageMemberships.keys()) {
      if (!livePageIds.has(pageId)) this._pageMemberships.delete(pageId);
    }
    this._pageMemberships.set(page.id, record);
    return record;
  }

  // ===========================================================================
  // DATA FETCHING
  // ===========================================================================

  /**
   * Ensure a field is loaded
   * @param {Object} field - Field object
   * @param {number} fieldIndex - Index of the field
   * @param {string} source - 'obs' or 'var'
   * @param {Object} [options] - Options
   * @param {boolean} [options.silent=true] - Suppress per-field notifications
   * @param {AbortSignal|null} [options.signal=null] - Ends this caller's lease
   * @param {'high'|'normal'|'bulk'|'low'} [options.priority='normal']
   * @param {string|null} [options.owner=null] - The job a gene load it starts
   *   is read for
   * @returns {Promise<void>}
   * @private
   */
  async _ensureFieldLoaded(field, fieldIndex, source, options = {}) {
    const {
      silent = true,
      signal: callerSignal = null,
      priority = 'normal',
      owner = null
    } = options;
    const datasetGeneration = this._datasetGeneration;
    const lifecycle = this._fieldLoadLifecycle;
    if (!(lifecycle instanceof AbortController)) {
      throw new ContractError('analysis-load-owner',
        'DataLayer field-load lifecycle owner must be an AbortController'
      );
    }
    this._requireCurrentDatasetGeneration(datasetGeneration);
    if (lifecycle.signal.aborted) {
      throw abortReason(lifecycle.signal);
    }

    if (field.loaded) return;
    // A caller's own signal (a prefetch that may be canceled) ends this
    // caller's lease as well as the analysis lifecycle does.
    const loadSignal = callerSignal === null
      ? lifecycle.signal
      : AbortSignal.any([lifecycle.signal, callerSignal]);

    // Always enter through DataState, even when a core load already exists.
    // Its shared loader registers this analysis call as an independent lease;
    // directly awaiting field._loadingPromise would let an unrelated UI abort
    // cancel the core while analysis still needs it.
    if (source === 'obs') {
      if (typeof this.state.ensureFieldLoaded !== 'function') {
        throw Object.assign(new Error('Observation field loader is unavailable'), { code: 'analysis-field-loader' });
      }
      await this.state.ensureFieldLoaded(fieldIndex, {
        signal: loadSignal,
        silent
      });
      this._requireCurrentDatasetGeneration(datasetGeneration);
      if (
        lifecycle !== this._fieldLoadLifecycle
        || this.state.obsData?.fields?.[fieldIndex] !== field
      ) {
        throw this._createAnalysisDataInvalidationError(
          'a dataset lifecycle change'
        );
      }
      return;
    }
    if (source === 'var') {
      if (typeof this.state.ensureVarFieldLoaded !== 'function') {
        throw Object.assign(new Error('Gene field loader is unavailable'), { code: 'analysis-field-loader' });
      }
      await this.state.ensureVarFieldLoaded(fieldIndex, {
        signal: loadSignal,
        silent,
        priority,
        owner
      });
      this._requireCurrentDatasetGeneration(datasetGeneration);
      if (
        lifecycle !== this._fieldLoadLifecycle
        || this.state.varData?.fields?.[fieldIndex] !== field
      ) {
        throw this._createAnalysisDataInvalidationError(
          'a dataset lifecycle change'
        );
      }
      return;
    }
    throw new ContractError('analysis-field-source', `Field source must be exactly "obs" or "var"; received ${String(source)}`);
  }

  // ===========================================================================
  // GENE FIELD LIFECYCLE (MEMORY CONTROL)
  // ===========================================================================

  /**
   * Ensure a gene expression field is loaded and return the raw per-cell values.
   * This is useful for streaming/low-memory analyses that want to avoid building
   * PageData objects and avoid repeated page-index computation.
   *
   * @param {string} geneKey
   * @param {Object} [options]
   * @param {boolean} [options.silent=true] - Suppress notifications
   * @param {AbortSignal|null} [options.signal=null] - Ends this caller's
   *   interest in the load (the load itself stops when no caller remains)
   * @param {'high'|'normal'|'bulk'|'low'} [options.priority='normal'] - How
   *   urgently the gene is needed (data/fetch-scheduler.js)
   * @returns {Promise<{ fieldIndex: number, values: ArrayLike<number>, wasLoaded: boolean }>}
   */
  async ensureGeneExpressionLoaded(geneKey, options = {}) {
    // The open cells being changed in place: read on the cells after it
    // (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await steady;
    const { silent = true, signal = null, priority = 'normal' } = options;
    requireSignalOrNull(signal, 'Gene load signal');
    const datasetGeneration = this._datasetGeneration;
    this._requireCurrentDatasetGeneration(datasetGeneration);

    if (!this.state.varData?.fields) {
      throw Object.assign(new Error('[DataLayer] No var fields available (gene expression disabled)'), { code: 'analysis-no-gene-expression' });
    }

    const place = this._placeOfGene(geneKey, signal);
    const fieldIndex = typeof place === 'number' ? place : await place;
    this._requireCurrentDatasetGeneration(datasetGeneration);
    const { fields } = this.state.varData;
    if (typeof fieldIndex !== 'number') {
      throw Object.assign(new Error(`[DataLayer] Gene not found: ${geneKey}`), { code: 'analysis-gene-not-found' });
    }

    const field = fields[fieldIndex];
    if (!field) {
      throw Object.assign(new Error(`[DataLayer] Var field not found for gene: ${geneKey}`), { code: 'analysis-gene-not-found' });
    }

    const wasLoaded = !!field.loaded;
    await this._ensureFieldLoaded(field, fieldIndex, 'var', { silent, signal, priority });
    this._requireCurrentDatasetGeneration(datasetGeneration);
    if (
      this.state.varData?.fields !== fields
      || fields[fieldIndex] !== field
    ) {
      throw this._createAnalysisDataInvalidationError(
        'a dataset lifecycle change'
      );
    }

    return { fieldIndex, values: field.values, wasLoaded };
  }

  /**
   * One gene's values for a computation, in the cheaper of two forms, never
   * installed in field state: the field's own dense array when it is already
   * loaded (a gene a view shows, a user-defined copy) -- shared, so read it
   * only -- else its non-zero entries `{length, indices, values}` read from
   * the source, owned by the caller (`DataState.readVarSparseColumn`). The
   * analysis kernels take either (`operations/gene-statistics.js`).
   *
   * `owner` is the job the read is for (`app/jobs/cancellable-job.js`).
   *
   * `matrix` is an analysis's "Expression matrix" (`getExpressionMatrices`):
   * `mapped` (the one shown), or another matrix of the file, whose genes are
   * named on its own axis (`getGeneKeys`) and always read from the source; a
   * gene that matrix lacks is refused by name (`analysis-gene-not-found`).
   *
   * `values` are the values read (`runValues`): a run's, so every gene of the
   * run is in one transform whatever changes meanwhile; null for the values
   * as stored (pseudobulk sums raw counts); omitted, the matrix's values now
   * (the mapped one's as shown). A loaded field's array is given when it is
   * in them (every field of the mapped matrix is in the transform shown);
   * otherwise the gene is read from the source and transformed here. A copy
   * a person made of a gene is given in the transform shown, and a feature
   * of another modality in its own (`valuesOfGene`), whatever is asked.
   *
   * @param {string} geneKey
   * @param {{signal?: AbortSignal|null, priority?: 'high'|'normal'|'bulk'|'low', owner?: string|null, matrix?: string, values?: RunValues|null}} [options]
   * @returns {Promise<{fieldIndex: number, values: Float32Array|{length: number, indices: Uint32Array, values: Float32Array}, owned: boolean}>}
   */
  async readGeneColumn(geneKey, options = {}) {
    // The open cells being changed in place: read on the cells after it
    // (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await steady;
    const { signal = null, priority = 'normal', owner = null, matrix = 'mapped' } = options;
    requireSignalOrNull(signal, 'Gene read signal');
    const datasetGeneration = this._datasetGeneration;
    this._requireCurrentDatasetGeneration(datasetGeneration);
    const values = options.values === undefined ? await this.runValues(matrix, { signal, owner }) : options.values;
    this._requireCurrentDatasetGeneration(datasetGeneration);
    const expression = matrix === 'mapped' ? null : this.resolveExpressionMatrix(matrix).read;
    if (expression !== null) {
      const opened = await this._openMatrix(expression);
      this._requireCurrentDatasetGeneration(datasetGeneration);
      const gene = opened.placeOf(geneKey);
      if (gene === undefined) throw geneNotInMatrixError(geneKey, opened.label);
      const sample = await this.state.readMatrixSparseColumn(opened.handle, gene, {
        priority,
        owner,
        signal: signal === null
          ? this._fieldLoadLifecycle.signal
          : AbortSignal.any([this._fieldLoadLifecycle.signal, signal])
      });
      this._requireCurrentDatasetGeneration(datasetGeneration);
      return { fieldIndex: gene, values: transformedBy(sample, values), owned: true };
    }
    if (!this.state.varData?.fields) {
      throw Object.assign(new Error('[DataLayer] No var fields available (gene expression disabled)'), { code: 'analysis-no-gene-expression' });
    }
    // A gene of the list, as every gene of a run is, is found at once.
    const place = this._placeOfGene(geneKey, signal);
    const fieldIndex = typeof place === 'number' ? place : await place;
    this._requireCurrentDatasetGeneration(datasetGeneration);
    const { fields } = this.state.varData;
    if (typeof fieldIndex !== 'number') {
      throw Object.assign(new Error(`[DataLayer] Gene not found: ${geneKey}`), { code: 'analysis-gene-not-found' });
    }
    const field = fields[fieldIndex];
    if (!field) {
      throw Object.assign(new Error(`[DataLayer] Var field not found for gene: ${geneKey}`), { code: 'analysis-gene-not-found' });
    }
    // A loaded gene is in the transform shown; a copy a person made is given
    // in it whatever is asked, a feature of another modality in its own.
    if (field.loaded && field.values && (field._isUserDefined === true || this._showsValues(values))) {
      return { fieldIndex, values: field.values, owned: false };
    }
    const sample = typeof this.state.readVarSparseColumn === 'function'
      ? await this.state.readVarSparseColumn(fieldIndex, {
        priority,
        owner,
        signal: signal === null
          ? this._fieldLoadLifecycle.signal
          : AbortSignal.any([this._fieldLoadLifecycle.signal, signal])
      })
      : null;
    this._requireCurrentDatasetGeneration(datasetGeneration);
    if (sample !== null) return { fieldIndex, values: transformedBy(sample, values), owned: true };
    // No entries of the mapped matrix to read (a copy, a feature of another
    // modality): its values are loaded into field state, and let go of again unless
    // something else had them loaded, so the caller then owns them.
    const loaded = await this.ensureGeneExpressionLoaded(geneKey, { silent: true, signal, priority });
    const released = !loaded.wasLoaded && this.unloadGeneExpression(geneKey, { preserveActive: true });
    if (released) this.invalidateVariable('gene_expression', geneKey);
    return { fieldIndex, values: loaded.values, owned: released };
  }

  /**
   * The expression matrices an analysis can read its genes from (its
   * "Expression matrix" option): `mapped`, the matrix the Data mapping shows
   * (named in its label), then every other usable matrix of the file (`X`,
   * each layer, `raw`). `reason` says why only the mapped one is listed: the
   * dataset cannot change its expression matrix, or has no expression matrix.
   * `counts` says whether the matrix holds counts (`matrixHoldsCounts`),
   * `corrected` whether they are without their ambient RNA, and `automatic`
   * which of them is read where an analysis leaves it to
   * Automatic (`matrixToRead`), and its name (null: the dataset has none).
   *
   * @returns {{choices: Array<{value: string, label: string, counts: boolean, corrected: boolean, aliases?: string[]}>, automatic: Record<'counts'|'mapped', {value: string, name: string|null}>, reason: string|null}}
   */
  getExpressionMatrices() {
    const mapped = this.state.getDataMapping?.()?.expression ?? null;
    const reads = value => ({ value, name: value === 'mapped' ? mapped && expressionMatrixName(mapped) : expressionMatrixName(value) });
    return { ...this._matricesListed(), automatic: { counts: reads(this.matrixToRead('auto', 'counts')), mapped: reads('mapped') } };
  }

  /** The matrices of `getExpressionMatrices`, which a gene's read asks for its own. @private */
  _matricesListed() {
    const mapping = this.state.getDataMapping?.() ?? null;
    const mapped = mapping?.expression ?? null;
    const menu = mapped === null ? null : (this.state.getMappingGroupChoices?.('expression') ?? null);
    // The mapped matrix is also named as the dataset names it (`X`,
    // `raw`, `layer:<name>`): either names the same choice.
    const holds = holdsIn(menu, mapped);
    const choices = [{
      value: 'mapped',
      // A menu has one line of the narrowest panel: a corrected layer is its name alone there.
      label: holds.corrected ? `Mapped (${mapped.replace(/^layer:/, '')})` : mappedName(mapped, holds),
      ...holds,
      ...(mapped === null ? {} : { aliases: [mapped] }),
    }];
    if (menu === null) {
      return {
        choices,
        reason: mapped === null ? 'This dataset has no expression matrix.' : 'This dataset reads only its mapped expression matrix.'
      };
    }
    for (const choice of menu) {
      if (choice.value !== null && choice.value !== mapped && choice.usable) {
        choices.push({ value: choice.value, label: choice.label, ...holdsIn(menu, choice.value) });
      }
    }
    return { choices, reason: null };
  }

  /**
   * The "Expression matrix" a run reads: as the option names it, or, left to
   * Automatic (`auto`), what a method of Compute left to it reads
   * (`compute/candidates.js` `matrixRead`): the file's counts
   * (`automatic: 'counts'`, a run whose observations are samples), else the
   * mapped matrix. Whether a matrix holds counts is known once the catalog
   * has read its values, which a run waits for (`whenMatricesKnown`).
   *
   * @param {string} matrix
   * @param {'counts'|'mapped'} [automatic]
   * @returns {string} `mapped`, or a matrix by its name
   */
  matrixToRead(matrix, automatic = 'mapped') {
    if (matrix !== 'auto') return matrix;
    const mapped = this.state.getDataMapping()?.expression ?? null;
    const read = mapped === null ? mapped : matrixRead(this.state, null, automatic)?.key ?? null;
    return read === mapped || read === null ? 'mapped' : read;
  }

  /**
   * Once the catalog has said which matrices hold counts, which it reads
   * after the file is open; null when it has (`DataState.whenMappingCompleted`).
   *
   * @param {AbortSignal|null} [signal]
   * @returns {Promise<void>|null}
   */
  whenMatricesKnown(signal = null) {
    return this.state.mappingCompletes?.() === true ? this.state.whenMappingCompleted(signal) : null;
  }

  /**
   * What one "Expression matrix" value reads: `matrix` the matrix it names
   * (`X`, `raw`, `layer:<key>`; the mapping's for `mapped`), `read` null when
   * that is the mapped matrix (read through the shown gene list) else the
   * matrix, its short `label` (`Mapped (X)`, `raw`, `layers['counts']`), and
   * whether it holds counts without their ambient RNA (`corrected`). The
   * matrix of another modality (`matrixOfModality`) is the one its features
   * are shown from ("X of prot").
   *
   * @param {string} matrix
   * @returns {{matrix: string|null, read: string|null, label: string, corrected: boolean}}
   */
  resolveExpressionMatrix(matrix) {
    const modality = modalityOfMatrix(matrix);
    if (modality !== null) {
      const mapping = this.state.featureMapping(modality);
      return {
        matrix: mapping.expression, read: matrix, label: `${expressionMatrixName(mapping.expression)} of ${modality}`,
        corrected: (this.state.mappingOwnTotals?.(mapping) ?? null) !== null,
      };
    }
    const mapped = this.state.getDataMapping?.()?.expression ?? null;
    const { choices } = this._matricesListed();
    if (matrix === 'mapped' || matrix === mapped) {
      return { matrix: mapped, read: null, label: mappedName(mapped, choices[0]), corrected: choices[0].corrected };
    }
    const choice = choices.find(entry => entry.value === matrix);
    if (choice === undefined) {
      throw Object.assign(new RangeError(`This dataset has no expression matrix ${String(matrix)} to read`), { code: 'analysis-matrix-missing' });
    }
    return { matrix, read: matrix, label: expressionMatrixLabel(matrix, choice), corrected: choice.corrected };
  }

  /**
   * Whether an "Expression matrix" value holds counts, as its label says
   * ("· counts": the Data mapping's `counts`, from the stored
   * values, `data/anndata/probe.js` `storedValueFacts`): the matrices the
   * expression transform applies to (`runValues`).
   *
   * @param {string} [matrix='mapped']
   * @returns {boolean}
   */
  matrixHoldsCounts(matrix = 'mapped') {
    const modality = modalityOfMatrix(matrix);
    if (modality !== null) return this.state.mappingMatrixHoldsCounts(this.state.featureMapping(modality)) === true;
    const mapped = this.state.getDataMapping?.()?.expression ?? null;
    const name = matrix === 'mapped' ? mapped : matrix;
    if (name === null) return false;
    return holdsIn(this.state.getMappingGroupChoices?.('expression') ?? null, name).counts;
  }

  /**
   * What the samples of one "Expression matrix" hold, where that is not of
   * one kind (`data/anndata/probe.js` `MixedValues`), or null.
   *
   * @param {string} [matrix='mapped']
   */
  matrixMixes(matrix = 'mapped') {
    const modality = modalityOfMatrix(matrix);
    if (modality !== null) return this.state.mappingMatrixMixes(this.state.featureMapping(modality));
    const name = matrix === 'mapped' ? this.state.getDataMapping?.()?.expression ?? null : matrix;
    return (this.state.getMappingGroupChoices?.('expression') ?? []).find(choice => choice.value === name)?.mixed ?? null;
  }

  /**
   * The expression transform the values of one "Expression matrix" are in
   * (Data mapping › Expression values, `data/expression-transform.js`): the
   * mapped matrix's as shown; another matrix's, the transform asked when
   * that matrix holds counts and its values are not `log1p` already, else
   * its values as stored (of dsb, where it holds proteins so).
   *
   * @param {string} [matrix='mapped']
   * @param {import('../shared/held-cells.js').Inputs['transform']} [held] - As a run holds it; null: as it is now
   * @returns {import('../../../data/expression-transform.js').ExpressionTransform}
   */
  expressionTransformOf(matrix = 'mapped', held = null) {
    const modality = modalityOfMatrix(matrix);
    if (modality !== null) return this.state.shownTransformFor(this.state.featureMapping(modality), held?.asked);
    const resolved = this.resolveExpressionMatrix(matrix);
    if (resolved.read === null) return held?.shown ?? this._shownTransform();
    if (this._readsDsb(resolved)) return DSB_VALUES;
    return effectiveTransform(held?.asked ?? this.state.getExpressionTransform?.() ?? STORED_SETTING, this._matrixTaking(this.matrixHoldsCounts(resolved.read)));
  }

  /**
   * The transform a cell-level test of one "Expression matrix" computes from
   * (`data/expression-transform.js` `testTransform`): on a matrix the
   * expression transform applies to, normalized and log1p whatever is shown,
   * to the target of Expression values, or for proteins their centered log
   * ratio; another matrix as stored.
   *
   * @param {string} [matrix='mapped']
   * @param {import('../shared/held-cells.js').Inputs['transform']} [held] - As a run holds it; null: as it is now
   * @returns {import('../../../data/expression-transform.js').ExpressionTransform}
   */
  testTransformOf(matrix = 'mapped', held = null) {
    const modality = modalityOfMatrix(matrix);
    if (modality !== null) {
      const { offered } = this.state.expressionTransformOffer(this.state.featureMapping(modality));
      return offered ? testTransform(held?.asked ?? this.state.getExpressionTransform(), { holdsCounts: true, modality }) : this.expressionTransformOf(matrix, held);
    }
    const resolved = this.resolveExpressionMatrix(matrix);
    if (this._readsDsb(resolved)) return DSB_VALUES;
    const takes = resolved.read === null
      ? this.state.expressionTransformOffer?.().offered === true
      : this.matrixHoldsCounts(resolved.read);
    return testTransform(held?.asked ?? this.state.getExpressionTransform?.() ?? STORED_SETTING, this._matrixTaking(takes));
  }

  /** Whether the matrix resolved holds proteins normalized by dsb. @private */
  _readsDsb({ matrix }) {
    return this.state.readsDsb?.({ ...this.state.getDataMapping?.(), expression: matrix }) === true;
  }

  /** What decides the values a matrix of the mapped modality takes: whether it `holdsCounts`, and the modality. @private */
  _matrixTaking(holdsCounts) {
    return { holdsCounts, modality: this.state.getDataMapping?.()?.modality ?? null };
  }

  /**
   * The fold change a run on one "Expression matrix" reports
   * (`foldChangeChosen`): what its values' log1p is undone by, and what says
   * so.
   *
   * @param {'auto'|'log1p'|'stored'} choice - "Fold change from"
   * @param {string} [matrix='mapped'] - The matrix read: how its own values are written is what counts
   * @param {{normalize: boolean, log1p: boolean}} [transform] - The run's
   *   expression transform (`testTransformOf`: as stored, or normalized and
   *   log1p)
   * @returns {import('../operations/gene-statistics.js').FoldChange}
   */
  foldChangeOf(choice, matrix = 'mapped', transform = RAW_VALUES) {
    const { matrix: expression } = this.resolveExpressionMatrix(matrix);
    return foldChangeChosen(choice, transform.log1p, this.state.getLog1pReading({ expression }));
  }

  /**
   * The values a run of one "Expression matrix" computes from, fixed for the
   * run: its transform (`expressionTransformOf`; a cell-level test's,
   * `test`, `testTransformOf`), the cells' totals and
   * factors when it normalizes (read before any gene: an obs total, else one
   * pass over the matrix's genes, kept and shared by every run and by the
   * coloring), and what its result keeps of them (`record`, `valuesRecord`).
   *
   * @param {string} [matrix='mapped']
   * @param {{readTo?: number|null, signal?: AbortSignal|null, owner?: string|null, job?: import('../../jobs/cancellable-job.js').CancellableJob|null, test?: boolean, held?: import('../shared/held-cells.js').Inputs['transform']}} [options] -
   *   `held`: the transform a run holds. `readTo`: the open cells genes are read for, as the run read them
   *   (`geneCellsOf`); the gene sample's when null. `job`: the run's, which
   *   owns the reads and says the pass over the genes as its step
   * @returns {Promise<RunValues>}
   */
  async runValues(matrix = 'mapped', { readTo = null, signal = null, job = null, owner = job?.id ?? null, test = false, held = null } = {}) {
    const transform = test ? this.testTransformOf(matrix, held) : this.expressionTransformOf(matrix, held);
    if (isRawValues(transform)) return transform === DSB_VALUES ? DSB_RUN_VALUES : RAW_RUN_VALUES;
    const clr = transform.target.rule === 'clr';
    const sizes = transform.normalize ? await this.librarySizes(matrix, {
      readTo,
      signal,
      owner,
      onGenes: job === null ? null : (done, of) => job.step(clr ? 'Reading each cell\'s proteins' : 'Adding up each cell\'s counts').items(done, of, clr ? 'proteins' : 'genes'),
    }) : null;
    return Object.freeze({
      transform,
      sizes,
      factors: sizes === null ? null : factorsOf(sizes, transform.target.sum),
      key: transformKey(transform),
      record: valuesRecord(transform, sizes),
    });
  }

  /** Whether `values` are those a loaded gene of the mapped matrix holds (the transform shown). @private */
  _showsValues(values) {
    const shown = this._shownTransform();
    const read = values?.transform ?? RAW_VALUES;
    return isRawValues(read) ? isRawValues(shown) : transformKey(read) === transformKey(shown);
  }

  /** The expression transform the mapped matrix is shown in now. @private */
  _shownTransform() {
    return this.state.getShownExpressionTransform?.() ?? RAW_VALUES;
  }

  /**
   * Each open cell's library size of one "Expression matrix"
   * (`data/library-sizes.js`): for the mapped matrix an obs total when the
   * file records one (the field `uns['cellucid']['totalCounts']` names
   * first), else one pass over the matrix's genes; another matrix's always
   * the pass (`totalsSourceOf`: no obs field says it is over that matrix),
   * but for counts without their ambient RNA, whose own total is one;
   * computed once per matrix and the cells read, shared by every run that
   * asks (the mapped matrix's with its shown values,
   * `DataState.mappedLibrarySizes`).
   *
   * @param {string} [matrix='mapped']
   * @param {{readTo?: number|null, signal?: AbortSignal|null, owner?: string|null, onGenes?: import('../../../data/library-sizes.js').GenesSummed|null}} [options] -
   *   `readTo`: the open cells genes are read for; the gene sample's when null
   * @returns {Promise<import('../../../data/library-sizes.js').LibrarySizes>}
   */
  async librarySizes(matrix = 'mapped', { readTo = null, signal = null, owner = null, onGenes = null } = {}) {
    const datasetGeneration = this._datasetGeneration;
    this._requireCurrentDatasetGeneration(datasetGeneration);
    const read = signal === null ? this._fieldLoadLifecycle.signal : AbortSignal.any([this._fieldLoadLifecycle.signal, signal]);
    const { read: expression, corrected } = this.resolveExpressionMatrix(matrix);
    const modality = modalityOfMatrix(matrix);
    let sizes;
    if (modality !== null) {
      sizes = await this.state.featureLibrarySizes(modality, { readTo: readTo ?? (await this.geneCellsOf(matrix))?.cells ?? this.state.pointCount, signal: read, owner, onGenes });
    } else if (expression === null) {
      sizes = await this.state.mappedLibrarySizes({ ...(readTo === null ? {} : { readTo }), signal: read, owner, onGenes });
    } else {
      const { handle } = await this._openMatrix(expression);
      this._requireCurrentDatasetGeneration(datasetGeneration);
      const cells = readTo ?? (await this.geneCellsOf(matrix))?.cells ?? this.state.pointCount;
      const { positions, candidates } = this.state.libraryTotalCandidates();
      sizes = await cellLibrarySizes({
        holder: handle,
        mapped: false,
        ownTotals: corrected ? this._ownTotalsOf(expression) : null,
        pointCount: this.state.pointCount,
        readTo: cells,
        matrixLabel: expressionMatrixName(expression),
        stored: null,
        candidates,
        readObs: (key, readSignal) => this._readObsValues(positions, key, readSignal),
        agrees: (key, readSignal) => this.state.namedTotalsAgree(key, { signal: readSignal }),
        geneCount: handle.fields.length,
        readGene: (gene, readSignal) => this.state.readMatrixSparseColumn(handle, gene, { signal: readSignal, priority: 'bulk', owner }),
        readGenesInCells: typeof this.state.readMatrixCellSubset === 'function'
          ? (genes, cellList, readSignal) => this.state.readMatrixCellSubset(handle, genes, cellList, { signal: readSignal, owner })
          : null,
        clr: countsAntibodies(this.state.getDataMapping?.()?.modality ?? null),
        signal: read,
        onGenes,
      });
    }
    this._requireCurrentDatasetGeneration(datasetGeneration);
    return sizes;
  }

  /**
   * Each open cell's stored total count of one "Expression matrix", from the
   * obs field the file names (`uns['cellucid']['totalCounts']`) or one named
   * like a total that agrees with it (`totalsSourceOf`: the mapped matrix's only), never from
   * the genes: what pseudobulk takes its samples' library sizes from
   * (`stats/pseudobulk.js`, `cellTotals`). Null when the file stores none
   * for it.
   *
   * @param {{matrix?: string, signal?: AbortSignal|null}} [options]
   * @returns {Promise<{field: string, totals: Float64Array}|null>}
   */
  async storedCellTotals({ matrix = 'mapped', signal = null } = {}) {
    const { positions, candidates } = this.state.libraryTotalCandidates();
    const { matrix: expression, read, corrected } = this.resolveExpressionMatrix(matrix);
    /** @type {Float64Array|null} */
    let totals = null;
    const source = await totalsSourceOf({ mapped: read === null, ownTotals: corrected ? this._ownTotalsOf(expression) : null }, {
      stored: this.state.storedCellTotals?.() ?? null,
      candidates,
      holds: async key => {
        totals = totalsOfObsField(await this._readObsValues(positions, key, signal), this.state.pointCount);
        return totals !== null;
      },
      agrees: key => this.state.namedTotalsAgree(key, { signal }),
    });
    return source.source === 'stored' ? { field: source.key, totals: /** @type {Float64Array} */ (totals) } : null;
  }

  /** The obs field of the cells' totals of the matrix `expression`, which holds counts without their ambient RNA. @private */
  _ownTotalsOf(expression) {
    return correctedTotalsKey(matrixRef(expression, this.state.getDataMapping?.()?.modality ?? null));
  }

  /** One obs field's values on every open cell (`positions`: `DataState.libraryTotalCandidates`), or null when it is not one. @private */
  async _readObsValues(positions, key, signal) {
    const index = positions.get(key);
    if (index === undefined) return null;
    return (await this.state.ensureFieldLoaded(index, { silent: true, signal }))?.values ?? null;
  }

  /**
   * The gene keys of one "Expression matrix", in its order: the shown genes
   * for the mapped one, else that matrix's genes on its own axis.
   *
   * @param {string} [matrix='mapped']
   * @returns {Promise<string[]>}
   */
  async getGeneKeys(matrix = 'mapped') {
    const expression = this.resolveExpressionMatrix(matrix).read;
    if (expression === null) return this.getAvailableVariables('gene_expression').map(gene => gene.key);
    return (await this._openMatrix(expression)).keys;
  }

  /**
   * Where a gene a result names is among the genes of one "Expression
   * matrix" (`getGeneKeys`): by the name it has there, or the one it had
   * before it was renamed; undefined for a gene the matrix lacks.
   *
   * @param {string} [matrix='mapped']
   * @returns {Promise<(gene: string) => number|undefined>}
   */
  async getGenePlaces(matrix = 'mapped') {
    const expression = this.resolveExpressionMatrix(matrix).read;
    if (expression !== null) return (await this._openMatrix(expression)).placeOf;
    return gene => (this._isMappedGene(this._geneFieldOf(gene)) ? this._getGeneFieldIndexMap().get(gene) : undefined);
  }

  /**
   * How the genes of one "Expression matrix" are identified, on its own axis
   * (`shared/gene-sets.js` `geneIdentities`).
   *
   * @param {string} [matrix='mapped']
   * @returns {Promise<import('../../../data/gene-names.js').GeneIdentities>}
   */
  async getGeneIdentities(matrix = 'mapped') {
    const expression = this.resolveExpressionMatrix(matrix).read;
    const genes = this.state?.varData;
    return expression === null ? geneIdentities(genes) : matrixIdentities((await this._openMatrix(expression)).handle, this._namesGivenIn(expression));
  }

  /**
   * Names of a gene list that several genes have (`shared/gene-sets.js`
   * `resolveGenes`), each with the values its genes hold in `matrix`, as
   * far as they are known without a read.
   *
   * @param {ReadonlyArray<import('../../../data/gene-names.js').SharedName>} names
   * @param {string} [matrix='mapped']
   * @returns {Promise<import('../../../data/gene-names.js').SharedName[]>}
   */
  async countedSharedNames(names, matrix = 'mapped') {
    if (names.length === 0) return [];
    const expression = this.resolveExpressionMatrix(matrix).read;
    return countedSharedNames(names, expression === null
      ? { fields: this.state.varData.fields, loader: this.state.varFieldLoader }
      : (await this._openMatrix(expression)).handle);
  }

  /**
   * Let go of every gene's values: they are other ones from now on. What was
   * computed from them is of another load, and work under way on them is
   * let go at its next check.
   * @private
   */
  _forgetGeneValues() {
    this._datasetGeneration += 1;
    this._matrixHandles.clear();
    this._geneIndexes.clear();
    this.clearAllCaches();
  }

  /**
   * A matrix other than the mapped one, opened once per generation and gene
   * name source (`DataState.openExpressionMatrix`).
   * @private
   */
  _openMatrix(expression) {
    const modality = modalityOfMatrix(expression);
    // The state keeps the features of each modality, for as long as their matrix is the one read.
    if (modality !== null) return this.state.openFeatureMatrix(modality).then(handle => this._opened(expression, handle));
    const geneNames = this.state.getDataMapping?.()?.geneNames ?? 'index';
    const key = JSON.stringify([this._datasetGeneration, expression, geneNames]);
    let opened = this._matrixHandles.get(key);
    if (opened === undefined) {
      opened = this.state.openExpressionMatrix(expression).then(handle => this._opened(expression, handle));
      opened.catch(() => this._matrixHandles.delete(key));
      this._matrixHandles.set(key, opened);
    }
    return opened;
  }

  /** What a matrix opened is read by: its handle, its short label, its genes and the place of each. @private */
  _opened(expression, handle) {
    const keys = handle.fields.map(field => field.key);
    const places = new Map(keys.map((gene, index) => [gene, index]));
    // A gene is on this axis under the dataset's name of it, whatever a person calls it.
    const placeOf = gene => places.get(gene) ?? places.get(matrixIdentities(handle, this._namesGivenIn(expression)).aliases.get(gene) ?? '');
    return { handle, label: this.resolveExpressionMatrix(expression).label, keys, placeOf };
  }

  /** The names a person gave the genes a matrix lists: those of the mapped modality's genes, in every matrix of it. @private */
  _namesGivenIn(expression) {
    return namesGiven(modalityOfMatrix(expression) === null ? this.state?.varData : null);
  }

  /**
   * The open cells genes of `matrix` (an analysis's "Expression matrix",
   * `resolveExpressionMatrix`) are read for: `{cells, of}`, open cells
   * `[0, cells)`, when its genes are read for a sample of them
   * (`state/managers/field/gene-sample.js`); null when every open cell's
   * are. An analysis that reads genes computes on its cells below `cells`
   * (`shared/gene-sample-cells.js`) and says so.
   *
   * @param {string} [matrix='mapped']
   * @returns {Promise<{cells: number, of: number}|null>}
   */
  async geneCellsOf(matrix = 'mapped') {
    const expression = this.resolveExpressionMatrix(matrix).read;
    // Asked of the source each time, never the page's last note of it: an
    // analysis that took every cell for read would read the others' rows.
    if (expression === null) {
      const sample = await this.state.refreshGeneSample();
      return sample === null ? null : { cells: sample.cells, of: sample.of };
    }
    const { handle } = await this._openMatrix(expression);
    const descriptor = handle.fields[0] ?? null;
    if (descriptor === null || typeof handle.loader?.geneSampleOf !== 'function') return null;
    return handle.loader.geneSampleOf(descriptor);
  }

  /**
   * `geneCellsOf` as it is known now, for a form that says before Run what a run would take. Undefined where it is
   * not: genes are read for no cell yet, or another matrix than the mapped one has not answered. That one is asked
   * here, once a load and again when genes of the mapped one are read for more cells (Genes read for reads them of
   * every matrix stored cell by cell), and `onKnown` called when it has.
   *
   * @param {string} matrix
   * @param {() => void} onKnown
   * @returns {{cells: number, of: number}|null|undefined}
   */
  geneCellsNow(matrix, onKnown) {
    const sample = this.state?.getGeneSample?.() ?? null;
    if (this.resolveExpressionMatrix(matrix).read === null) return sample?.cells === 0 ? undefined : sample;
    const [generation, mapped] = [this._datasetGeneration, sample?.cells ?? null];
    const kept = this._geneCellsKnown.get(matrix);
    if (kept?.generation === generation && kept.mapped === mapped) return kept.cells;
    const asked = { generation, mapped, cells: /** @type {{cells: number, of: number}|null|undefined} */ (undefined) };
    this._geneCellsKnown.set(matrix, asked);
    this.geneCellsOf(matrix).then(cells => {
      if (this._geneCellsKnown.get(matrix) !== asked || generation !== this._datasetGeneration) return;
      asked.cells = cells?.cells === 0 ? undefined : cells;
      onKnown();
    }).catch(error => {
      // The run asks again, and says why it cannot be read.
      if (!isCancellation(error)) console.warn('[DataLayer] The cells genes are read for could not be asked:', error);
    });
    return undefined;
  }

  /**
   * The load the data layer reads from: it changes whenever the dataset (or
   * its expression mapping) is replaced, so what was computed from one load
   * is never served for another.
   * @returns {number}
   */
  getDatasetGeneration() {
    return this._datasetGeneration;
  }

  /**
   * The open dataset's link as the reader measured it
   * (`{latencyMs, bytesPerMs, backgroundConcurrency, protocol}`), or null
   * before a measurement or when the source reports none. A run's tuner
   * sizes its read-ahead by it (`shared/run-tuner.js`).
   *
   * @returns {{latencyMs: number, bytesPerMs: number, backgroundConcurrency: number, protocol: string|null}|null}
   */
  linkMeasurement() {
    const measure = this.state?.varFieldLoader?.linkMeasurement;
    return typeof measure === 'function' ? (measure() ?? null) : null;
  }

  /**
   * Whether the source reads genes of `matrix` in some cells here
   * (`readGeneCellSubset`), for genes it reads (`isGeneDeliverable`): an
   * AnnData source does; a run decides by it before its first read.
   *
   * @param {string} [matrix='mapped']
   * @returns {boolean}
   */
  readsGeneCellSubsets(matrix = 'mapped') {
    if (matrix !== 'mapped' && this.resolveExpressionMatrix(matrix).read !== null) {
      return typeof this.state?.readMatrixCellSubset === 'function';
    }
    return typeof this.state?.readVarCellSubset === 'function' &&
      typeof this.state.varFieldLoader?.readCellSubset === 'function';
  }

  /**
   * Some genes' values in some cells, read by cell or by gene, whichever
   * costs less (see DataState.readVarCellSubset); null when the source
   * cannot.
   *
   * @param {string[]} geneKeys - Distinct gene keys (of `matrix`)
   * @param {ArrayLike<number>} cellIndices - Distinct cell positions
   * @param {{signal?: AbortSignal|null, owner?: string|null, matrix?: string, runGenes?: number|null, values?: RunValues|null}} [options] -
   *   `owner`: the job the read is for; `matrix` and `values` as
   *   `readGeneColumn` (the block is read from the source, then transformed
   *   here by its cells' factors);
   *   `runGenes`: the genes the read's run has still to read of these cells,
   *   this read's included (the source prices its routes over the run)
   * @returns {Promise<{pointers: Float64Array, cellIndex: Int32Array, values: Float32Array}|null>}
   */
  async readGeneCellSubset(geneKeys, cellIndices, options = {}) {
    const values = options.values === undefined
      ? await this.runValues(options.matrix ?? 'mapped', { signal: options.signal ?? null, owner: options.owner ?? null })
      : options.values;
    const block = await this._readGeneCellSubset(geneKeys, cellIndices, options);
    if (block === null || values === null || isRawValues(values.transform)) return block;
    return transformBlock(block, values.factors === null ? null : factorsOfCells(values.factors, cellIndices), values.transform.log1p);
  }

  /** `readGeneCellSubset` as stored. @private */
  async _readGeneCellSubset(geneKeys, cellIndices, options) {
    // The open cells being changed in place: read on the cells after it
    // (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await steady;
    const matrix = options.matrix ?? 'mapped';
    const expression = matrix === 'mapped' ? null : this.resolveExpressionMatrix(matrix).read;
    if (expression !== null) {
      const datasetGeneration = this._datasetGeneration;
      const opened = await this._openMatrix(expression);
      this._requireCurrentDatasetGeneration(datasetGeneration);
      const genes = geneKeys.map(geneKey => {
        const gene = opened.placeOf(geneKey);
        if (gene === undefined) throw geneNotInMatrixError(geneKey, opened.label);
        return gene;
      });
      const signal = options.signal ?? null;
      const block = await this.state.readMatrixCellSubset(opened.handle, genes, cellIndices, {
        owner: options.owner ?? null,
        runGenes: options.runGenes ?? null,
        signal: signal === null
          ? this._fieldLoadLifecycle.signal
          : AbortSignal.any([this._fieldLoadLifecycle.signal, signal])
      });
      this._requireCurrentDatasetGeneration(datasetGeneration);
      return block;
    }
    if (typeof this.state.readVarCellSubset !== 'function') return null;
    const indexOf = this._getGeneFieldIndexMap();
    const fieldIndices = geneKeys.map(geneKey => {
      const fieldIndex = indexOf.get(geneKey);
      if (typeof fieldIndex !== 'number') {
        throw Object.assign(new Error(`[DataLayer] Gene not found: ${geneKey}`), { code: 'analysis-gene-not-found' });
      }
      return fieldIndex;
    });
    const signal = options.signal ?? null;
    return this.state.readVarCellSubset(fieldIndices, cellIndices, {
      owner: options.owner ?? null,
      runGenes: options.runGenes ?? null,
      signal: signal === null
        ? this._fieldLoadLifecycle.signal
        : AbortSignal.any([this._fieldLoadLifecycle.signal, signal])
    });
  }

  /**
   * Hold the gene sample still before a run reads genes (`DataState.holdGeneSample`):
   * a growth filling the gene time stops and settles, so the run's sample
   * is the one that stays and its reads are never let go as of another load.
   * Null when nothing is to be waited for.
   *
   * @returns {Promise<void>|null}
   */
  holdGeneSample() {
    return this.state?.holdGeneSample?.() ?? null;
  }

  /**
   * Once genes are read for some open cell, which a run that reads genes waits for (`DataState.whenGenesHeld`);
   * null when they are.
   *
   * @param {AbortSignal|null} [signal]
   * @returns {Promise<void>|null}
   */
  whenGenesHeld(signal = null) {
    return this.state?.whenGenesHeld?.(signal) ?? null;
  }

  /**
   * Whether this dataset's genes can be delivered to analysis workers over a
   * gene route (`data/gene-delivery.js`, `analysis/data/gene-route.js`): an
   * analysis that computes in its workers then reads them there, and their
   * values never cross this thread.
   *
   * @returns {boolean}
   */
  deliversGenes() {
    return typeof this.state?.deliversGenes === 'function' && this.state.deliversGenes();
  }

  /**
   * Whether gene `geneKey` of `matrix` is read from the source, and so can be
   * delivered: every gene of another matrix is; a gene of the mapped one is
   * unless it is a user-defined copy, whose values only this thread holds.
   *
   * @param {string} geneKey
   * @param {string} [matrix='mapped']
   * @returns {boolean}
   */
  isGeneDeliverable(geneKey, matrix = 'mapped') {
    if (matrix !== 'mapped' && this.resolveExpressionMatrix(matrix).read !== null) return true;
    const fieldIndex = this._getGeneFieldIndexMap().get(geneKey);
    if (typeof fieldIndex !== 'number') {
      throw Object.assign(new Error(`[DataLayer] Gene not found: ${geneKey}`), { code: 'analysis-gene-not-found' });
    }
    return this.state.isVarFieldDeliverable(fieldIndex);
  }

  /**
   * Open gene route `id` in the dataset's reader (`gene-route.js`).
   *
   * @param {string} id
   * @param {MessagePort[]} ports - The reader's ends, one per analysis worker
   * @returns {Promise<void>}
   */
  openGeneRoute(id, ports) {
    return this.state.openGeneRoute(id, ports);
  }

  /**
   * The new port of route `id`'s worker `worker`, which the pool replaced.
   *
   * @returns {Promise<void>}
   */
  replaceGeneRoutePort(id, worker, port, generation) {
    return this.state.replaceGeneRoutePort(id, worker, port, generation);
  }

  /**
   * Let route `id` go.
   *
   * @param {string} id
   * @returns {Promise<void>}
   */
  closeGeneRoute(id) {
    return this.state.closeGeneRoute(id);
  }

  /**
   * Some genes' non-zero entries, read at the source and delivered to the
   * analysis workers `delivery` names (`data/gene-delivery.js`); what
   * returns here is only each gene's bytes. Every gene must be deliverable
   * (`isGeneDeliverable`).
   *
   * @param {string[]} geneKeys - Distinct gene keys (of `matrix`)
   * @param {Object} delivery
   * @param {{signal?: AbortSignal|null, priority?: 'high'|'normal'|'bulk'|'low', owner?: string|null, matrix?: string}} [options]
   * @returns {Promise<{bytes: number[]}>}
   */
  async deliverGeneColumns(geneKeys, delivery, options = {}) {
    // The open cells being changed in place: read on the cells after it
    // (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await steady;
    const { signal = null, priority = 'normal', owner = null, matrix = 'mapped' } = options;
    requireSignalOrNull(signal, 'Gene delivery signal');
    const datasetGeneration = this._datasetGeneration;
    this._requireCurrentDatasetGeneration(datasetGeneration);
    const readSignal = signal === null
      ? this._fieldLoadLifecycle.signal
      : AbortSignal.any([this._fieldLoadLifecycle.signal, signal]);
    const expression = matrix === 'mapped' ? null : this.resolveExpressionMatrix(matrix).read;
    let delivered;
    if (expression !== null) {
      const opened = await this._openMatrix(expression);
      this._requireCurrentDatasetGeneration(datasetGeneration);
      const genes = geneKeys.map(geneKey => {
        const gene = opened.placeOf(geneKey);
        if (gene === undefined) throw geneNotInMatrixError(geneKey, opened.label);
        return gene;
      });
      delivered = await this.state.deliverMatrixSparseColumns(opened.handle, genes, delivery, { priority, owner, signal: readSignal });
    } else {
      const indexOf = this._getGeneFieldIndexMap();
      const fieldIndices = geneKeys.map(geneKey => {
        const fieldIndex = indexOf.get(geneKey);
        if (typeof fieldIndex !== 'number') throw Object.assign(new Error(`[DataLayer] Gene not found: ${geneKey}`), { code: 'analysis-gene-not-found' });
        return fieldIndex;
      });
      delivered = await this.state.deliverVarSparseColumns(fieldIndices, delivery, { priority, owner, signal: readSignal });
    }
    this._requireCurrentDatasetGeneration(datasetGeneration);
    return delivered;
  }

  /**
   * Some genes in some cells (`readGeneCellSubset`), each run of genes
   * delivered to the analysis worker `delivery` names; what returns is the
   * block's bytes. Every gene must be deliverable.
   *
   * @param {string[]} geneKeys - Distinct gene keys (of `matrix`)
   * @param {ArrayLike<number>} cellIndices - Distinct cell positions
   * @param {Object} delivery
   * @param {{signal?: AbortSignal|null, owner?: string|null, matrix?: string, runGenes?: number|null}} [options] -
   *   `runGenes` as `readGeneCellSubset`
   * @returns {Promise<{bytes: number}>}
   */
  async deliverGeneCellSubset(geneKeys, cellIndices, delivery, options = {}) {
    // The open cells being changed in place: read on the cells after it
    // (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await steady;
    const { signal = null, owner = null, matrix = 'mapped', runGenes = null } = options;
    const datasetGeneration = this._datasetGeneration;
    this._requireCurrentDatasetGeneration(datasetGeneration);
    const readSignal = signal === null
      ? this._fieldLoadLifecycle.signal
      : AbortSignal.any([this._fieldLoadLifecycle.signal, signal]);
    const expression = matrix === 'mapped' ? null : this.resolveExpressionMatrix(matrix).read;
    let delivered;
    if (expression !== null) {
      const opened = await this._openMatrix(expression);
      this._requireCurrentDatasetGeneration(datasetGeneration);
      const genes = geneKeys.map(geneKey => {
        const gene = opened.placeOf(geneKey);
        if (gene === undefined) throw geneNotInMatrixError(geneKey, opened.label);
        return gene;
      });
      delivered = await this.state.deliverMatrixCellSubset(opened.handle, genes, cellIndices, delivery, { owner, runGenes, signal: readSignal });
    } else {
      const indexOf = this._getGeneFieldIndexMap();
      const fieldIndices = geneKeys.map(geneKey => {
        const fieldIndex = indexOf.get(geneKey);
        if (typeof fieldIndex !== 'number') throw Object.assign(new Error(`[DataLayer] Gene not found: ${geneKey}`), { code: 'analysis-gene-not-found' });
        return fieldIndex;
      });
      delivered = await this.state.deliverVarCellSubset(fieldIndices, cellIndices, delivery, { owner, runGenes, signal: readSignal });
    }
    this._requireCurrentDatasetGeneration(datasetGeneration);
    return delivered;
  }

  /**
   * Whole gene columns for a computation, in gene order: each the cheaper form
   * `readGeneColumn` gives (a loaded field's shared dense array -- read it
   * only -- or the gene's sparse entries). Every gene is asked for at once;
   * the reader's fetch scheduler paces them. `signal` stops the reads in flight and rejects with its
   * `AbortError`; `owner` is the job they are for. A request that stops
   * being current is refused at its next step; one that registers an
   * invalidation cleanup also aborts the reads in flight the moment it is
   * invalidated.
   *
   * @param {string[]} geneKeys
   * @param {{isCurrent?: () => boolean, registerInvalidationCleanup?: (cleanup: () => void) => void, priority?: 'high'|'normal'|'bulk'|'low', signal?: AbortSignal|null, owner?: string|null, matrix?: string, values?: RunValues|null}} [options] -
   *   `values` as `readGeneColumn` (the matrix's now when omitted, one for every gene)
   * @returns {Promise<Array<ArrayLike<number>|{length: number, indices: Uint32Array, values: Float32Array}>>}
   */
  async readGeneColumns(geneKeys, options = {}) {
    // The open cells being changed in place: read on the cells after it
    // (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await steady;
    if (!Array.isArray(geneKeys)) {
      throw new ContractError('analysis-gene-columns-request', 'Gene column keys must be an array');
    }
    const {
      isCurrent,
      registerInvalidationCleanup,
      priority = 'normal',
      signal = null,
      owner: readOwner = null,
      matrix = 'mapped'
    } = options;
    requireSignalOrNull(signal, 'Gene column signal');
    if (isCurrent !== undefined && typeof isCurrent !== 'function') {
      throw new ContractError('analysis-gene-columns-request', 'Gene column isCurrent must be a function when provided');
    }
    if (
      registerInvalidationCleanup !== undefined &&
      typeof registerInvalidationCleanup !== 'function'
    ) {
      throw new ContractError('analysis-gene-columns-request', 'Gene column registerInvalidationCleanup must be a function when provided');
    }
    const datasetGeneration = this._datasetGeneration;
    const owner = new AbortController();
    registerInvalidationCleanup?.(() => cancel(owner, 'superseded', 'The gene column request is no longer current.'));
    const stopReads = onAbort(signal, () => owner.abort(abortReason(signal)));
    // Removed however the request ends: the caller's signal may outlive it.
    try {
      const requireCurrent = () => {
        throwIfAborted(signal);
        this._requireCurrentDatasetGeneration(datasetGeneration);
        if (owner.signal.aborted || (isCurrent !== undefined && !isCurrent())) {
          throw this._createAnalysisDataInvalidationError('an analysis request ownership change');
        }
      };
      requireCurrent();
      const values = options.values === undefined ? await this.runValues(matrix, { signal: owner.signal, owner: readOwner }) : options.values;
      requireCurrent();
      const columns = new Array(geneKeys.length);
      const inFlight = new Set();
      const tasks = [];
      const maxInFlight = Math.max(1, geneKeys.length);
      for (let index = 0; index < geneKeys.length; index++) {
        await waitForAvailableSlot(inFlight, maxInFlight);
        requireCurrent();
        const task = this.readGeneColumn(geneKeys[index], { signal: owner.signal, priority, owner: readOwner, matrix, values })
          .then(({ values }) => {
            columns[index] = values;
          });
        tasks.push(task);
        trackSettlement(inFlight, task);
      }
      try {
        await Promise.all(tasks);
      } catch (error) {
        // Whether the request still owned its reads is decided before this
        // catch stops the others: aborting `owner` here is the read failure's
        // own cleanup, not an ownership change, and must not hide the failure.
        const lostOwnership = owner.signal.aborted || (isCurrent !== undefined && !isCurrent());
        cancel(owner, 'superseded', 'Another read of the request failed: its reads stop.');
        await Promise.allSettled(tasks);
        throwIfAborted(signal);
        this._requireCurrentDatasetGeneration(datasetGeneration);
        if (lostOwnership) {
          throw this._createAnalysisDataInvalidationError('an analysis request ownership change');
        }
        throw error;
      }
      requireCurrent();
      return columns;
    } finally {
      stopReads();
    }
  }

  /**
   * The exact cells of pages, as the snapshots page data is read with: each
   * page's distinct cell indices in ascending order (shared: read only).
   *
   * @param {string[]} pageIds
   * @returns {Array<{pageId: string, pageName: string, cellIndices: Uint32Array}>}
   */
  getPageCells(pageIds) {
    if (!Array.isArray(pageIds)) {
      throw new ContractError('analysis-page-cells', 'Page cell IDs must be an array');
    }
    this.refreshPageVersions(
      Array.from(new Set(pageIds)).filter(id => !isRestOfPageId(id))
    );
    return pageIds.map(pageId => {
      const pageInfo = this.getPageInfo(pageId);
      if (!pageInfo) {
        throw Object.assign(new Error(`Page not found: ${pageId}`), { code: 'analysis-page-not-found' });
      }
      return {
        pageId,
        pageName: pageInfo.name,
        cellIndices: this._getVersionedCellIndices(pageId)
      };
    });
  }

  /**
   * Unload a loaded gene expression field to free memory.
   *
   * @param {string} geneKey
   * @param {Object} [options]
   * @param {boolean} [options.preserveActive=true] - If true, do not unload an active gene field
   * @returns {boolean} True if unloaded
   */
  unloadGeneExpression(geneKey, options = {}) {
    const fieldIndex = this._getGeneFieldIndexMap().get(geneKey);
    if (typeof fieldIndex !== 'number') return false;
    if (typeof this.state.unloadVarField !== 'function') return false;
    return this.state.unloadVarField(fieldIndex, options);
  }

  /**
   * The fields that may say several samples of `obsKey` are one donor's,
   * by their names, best first (`utils/field-roles.js`
   * `fieldsSamplesMayShare`), read: what a test across samples is checked
   * against (`stats/replicate-checks.js` `sharedDonorsOf`).
   *
   * @param {string} obsKey - The field the samples are read from
   * @param {{signal?: AbortSignal|null, inputs?: import('../shared/held-cells.js').Inputs}} [options] - `inputs`: a run's
   * @returns {Promise<Array<{field: string, of: 'donor'|'sample', codes: Uint8Array|Uint16Array|Uint32Array, categories: string[]}>>}
   */
  async readFieldsSamplesMayShare(obsKey, { signal = null, inputs = inputsNow(this) } = {}) {
    const columns = inputs.available('categorical_obs').filter(variable => (variable.obsm ?? null) === null);
    return Promise.all(fieldsSamplesMayShare(columns, obsKey).map(async ({ field, of }) => {
      const { codes, categories } = await inputs.field(field.key, { silent: true, signal });
      return { field: field.key, of, codes, categories: categories.map(categoryDisplayName) };
    }));
  }

  /**
   * The donors the cells of a test's groups are of, by the fields' names
   * (`stats/replicate-checks.js` `donorsOfGroups`): what a test of cells is
   * told against.
   *
   * @param {Uint32Array[]} groups - Each group's cells
   * @param {{sample?: {cells: number}|null, signal?: AbortSignal|null, inputs?: import('../shared/held-cells.js').Inputs}} [options] -
   *   `sample`: the cells genes are read for (`geneCellsOf`), of which a test of genes takes the groups'; `inputs`: a run's
   * @returns {Promise<import('../stats/replicate-checks.js').GroupDonors|null>}
   */
  async readDonorsOfGroups(groups, { sample = null, ...how } = {}) {
    return donorsOfGroups({ groups: groups.map(cells => cellsReadFor(cells, sample)), open: groups, candidates: await this.readFieldsSamplesMayShare('', how) });
  }

  /**
   * Ensure an observation field is loaded and return its data.
   * For categorical fields, returns codes and categories arrays.
   * For continuous fields, returns values array.
   *
   * @param {string} obsKey - Observation field key (e.g., 'cell_type')
   * @param {Object} [options]
   * @param {boolean} [options.silent=true] - Suppress notifications
   * @param {AbortSignal|null} [options.signal=null] - Ends this caller's wait
   *   (the load goes on for other callers)
   * @returns {Promise<{ fieldIndex: number, kind: string, codes?: Uint8Array|Uint16Array|Uint32Array, categories?: string[], categoryCss?: (index: number) => string, values?: Float32Array }>}
   *   Categorical codes are the field's own array, at its own width (read its
   *   missing code with `missingCategoryCode`); callers must not modify it.
   */
  async ensureObsFieldLoaded(obsKey, options = {}) {
    // The open cells being changed in place: read on the cells after it
    // (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await steady;
    const { silent = true, signal = null } = options;
    const datasetGeneration = this._datasetGeneration;
    this._requireCurrentDatasetGeneration(datasetGeneration);

    const obsData = this.state.obsData;
    if (!obsData || !obsData.fields) {
      throw Object.assign(new Error(`[DataLayer] No observation data available`), { code: 'analysis-no-obs-fields' });
    }

    const fieldIndex = this._getObsFieldIndexMap().get(obsKey);
    if (typeof fieldIndex !== 'number') {
      throw Object.assign(new Error(`[DataLayer] Observation field not found: ${obsKey}`), { code: 'analysis-field-not-found' });
    }

    const field = obsData.fields[fieldIndex];
    await this._ensureFieldLoaded(field, fieldIndex, 'obs', { silent, signal });
    this._requireCurrentDatasetGeneration(datasetGeneration);
    if (
      this.state.obsData !== obsData
      || obsData.fields[fieldIndex] !== field
    ) {
      throw this._createAnalysisDataInvalidationError(
        'a dataset lifecycle change'
      );
    }

    return obsFieldData(field, fieldIndex);
  }

  /**
   * What a run reads of its cells beside the genes, as it is now
   * (`shared/held-cells.js` `Inputs`): each field under the name it has now,
   * with its groups and values of now (a field's arrays are replaced, never
   * written, so nothing is copied), the expression transform, and the highly
   * variable genes where the run is kept to them. A field not read yet is
   * read from the file: at once for one in `fields` (those the run names),
   * else when it is asked for.
   *
   * @param {{fields?: Iterable<string>, highlyVariable?: boolean, signal?: AbortSignal|null}} [of]
   * @returns {import('../shared/held-cells.js').Inputs}
   */
  holdInputs({ fields: named = [], highlyVariable = false, signal = null } = {}) {
    const { fields = [] } = this.state.obsData ?? {};
    /** By its name now: the field as it is now, or, not read yet, the field itself. */
    const held = new Map();
    fields.forEach((field, index) => {
      if (isShownObsField(field) && !held.has(field.key)) held.set(field.key, { field, index, now: field.loaded ? { ...field } : null, read: null });
    });
    const field = async (key, how = {}) => {
      const entry = held.get(key);
      if (entry === undefined) return this.ensureObsFieldLoaded(key, how);
      if (entry.now === null) {
        entry.read ??= this.ensureObsFieldLoaded(entry.field.key, how).then(() => { entry.now ??= { ...entry.field, key }; });
        try {
          await entry.read;
        } catch (error) {
          entry.read = null;
          throw error;
        }
      }
      return obsFieldData(entry.now, entry.index);
    };
    const variables = new Map(['categorical_obs', 'continuous_obs'].map(type => [type, this.getAvailableVariables(type)]));
    const genes = highlyVariable ? this.state.varFieldLoader.highlyVariableGenes() : null;
    // Why one could not be read is said where the run reads it.
    for (const early of [...[...named].filter(key => held.get(key)?.now === null).map(key => field(key, { signal })), ...(genes === null ? [] : [genes])]) early.catch(() => {});
    return {
      field,
      available: type => variables.get(type),
      transform: { asked: this.state.getExpressionTransform?.() ?? STORED_SETTING, shown: this._shownTransform() },
      highlyVariable: () => genes ?? this.state.varFieldLoader.highlyVariableGenes(),
    };
  }

  /** The obs field shown under `obsKey`, or null when there is none. @param {string|null} obsKey */
  obsFieldOf(obsKey) {
    return this.state?.obsData?.fields?.find(field => field.key === obsKey && field._isDeleted !== true) ?? null;
  }

  /**
   * The places of `names` in the order the legend of the obs field `obsKey`
   * lists its categories now (`placesByField`): how a result's groups are
   * drawn and tabled, which are numbered as its run found them. `names` are
   * the categories as shown (`categoryDisplayName`).
   *
   * @param {string|null} obsKey
   * @param {ReadonlyArray<unknown>} names
   * @param {any} [field] - The field, as a run holds it (`holdInputs`); as it is now when not given
   * @returns {ReadonlyArray<number>}
   */
  placesOf(obsKey, names, field = this.obsFieldOf(obsKey)) {
    return placesByField(field, names, categoryDisplayName);
  }

  /**
   * The place among `names`, groups to compare as they are listed, of the one
   * the others are compared with where a person named none
   * (`field-roles.js` `referenceAmong`): by its name, or the first listed; the
   * first too of categories a person moved by hand, in the legend's own words
   * for their order.
   *
   * @param {string|null} obsKey - The field they are categories of, whose values are loaded; null for highlight pages
   * @param {ReadonlyArray<string>} names - As shown (`categoryDisplayName`)
   * @param {any} [field] - As `placesOf` takes it
   * @returns {number}
   */
  referenceAmong(obsKey, names, field = this.obsFieldOf(obsKey)) {
    if (field === null || !Array.isArray(field.categories)) return referenceAmong(names);
    const cells = () => categoryTotals(field.codes, field.categories.length, Math.min(this.state.pointCount, field.codes.length));
    const byHand = (field._categoryOrder ?? null) !== null && categoryOrderName(field, cells()) === 'hand';
    return referenceAmong(names, { field: field.categories.map(categoryDisplayName), byHand });
  }

  /**
   * The colors the categories of the field `obsKey` called `names` have in the
   * legend now (`fieldCategoryCss`); one the field has none of keeps its own in
   * `kept`, the color it was shown in before.
   *
   * @template {string|null} C
   * @param {string} obsKey
   * @param {ReadonlyArray<string>} names - As shown (`categoryDisplayName`)
   * @param {ReadonlyArray<C>} kept
   * @returns {Array<string|C>}
   */
  colorsOf(obsKey, names, kept) {
    const field = this.obsFieldOf(obsKey);
    if (!Array.isArray(field?.categories)) return [...kept];
    const at = new Map(field.categories.map((category, index) => [categoryDisplayName(category), index]));
    return names.map((name, place) => (at.has(name) ? fieldCategoryCss(field, at.get(name)) : kept[place]));
  }

  /**
   * Groups that are categories of the field `obsKey`, as its legend lists
   * and colors them now (`placesOf`, `colorsOf`).
   *
   * @template {{color: string}} G
   * @param {string} obsKey
   * @param {ReadonlyArray<G>} groups
   * @param {(group: G) => string} nameOf - As shown (`categoryDisplayName`)
   * @returns {G[]}
   */
  groupsListed(obsKey, groups, nameOf) {
    const names = groups.map(nameOf);
    const colors = this.colorsOf(obsKey, names, groups.map(({ color }) => color));
    return this.placesOf(obsKey, names).map(place => ({ ...groups[place], color: colors[place] }));
  }

  /**
   * How the legend shows each categorical field of `keys` now, by its name
   * (`category-state.js` `categoryLookOf`): what a drawing of them follows.
   *
   * @param {ReadonlyArray<string>} keys
   * @returns {Map<string, import('../../utils/category-state.js').CategoryLook|null>} Null of a field with no categories, or that is not read or not here
   */
  looksOf(keys) {
    return new Map(keys.map(key => {
      const field = this.obsFieldOf(key);
      return [key, Array.isArray(field?.categories) ? categoryLookOf(field) : null];
    }));
  }

  /**
   * The key of a plot whose marks are colored by the categorical obs field
   * `obsKey`, as the view in focus shows them
   * (`shared/field-category-key.js`). A plot never colors a category by a
   * palette of its own; the key is read when the analysis runs, kept with
   * its result, and read again when a name, an order or a color of the field
   * changes.
   *
   * @param {string} obsKey
   * @param {Iterable<unknown>} values
   * @param {any} [field] - The field as a run holds it (`holdInputs`); as it is now without one
   * @returns {CategoryKey}
   */
  categoryKeyOf(obsKey, values, field = this.obsFieldOf(obsKey)) {
    if (field?.kind !== 'category' || !Array.isArray(field.categories)) {
      throw new ContractError('analysis-color-field-kind', `A plot is colored by a categorical obs field; "${String(obsKey)}" is none`);
    }
    return categoryKeyOfField(field, String(obsKey), values);
  }

  /**
   * Invalidate cached PageData entries for a specific variable.
   * Useful after unloading a field to ensure no large arrays remain referenced by caches.
   *
   * @param {DataType} type
   * @param {string} variableKey
   */
  invalidateVariable(type, variableKey) {
    if (!this._dataCache) return;
    const prefix = `${type}:${this._variableId(type, variableKey)}${type === 'gene_expression' ? '@' : ':'}`;
    for (const key of this._dataCache.keys()) {
      if (key.startsWith(prefix)) {
        this._dataCache.delete(key);
      }
    }
  }

  /**
   * The fields changed (one created, deleted, replaced under its key, its
   * categories edited): the page values kept of every obs field are let go,
   * and a read of one under way is neither joined nor kept, so the next read
   * of a key is of the field under it now. A gene's values stay, kept by what
   * the gene is (`_variableId`), and the genes are looked up by name anew.
   */
  forgetObsFieldValues() {
    this._cacheGeneration += 1;
    this._geneFieldIndexByKey = null;
    const ofObsField = key => typeof key === 'string' && (key.startsWith('categorical_obs:') || key.startsWith('continuous_obs:'));
    for (const kept of [this._dataCache, this._pendingRequests]) {
      if (!kept) continue;
      for (const key of [...kept.keys()]) if (ofObsField(key)) kept.delete(key);
    }
  }

  /**
   * Fetch data for a specific variable and page(s)
   *
   * This is the main method for retrieving data. It handles caching,
   * deduplication, and lazy loading automatically.
   *
   * One request is made once however many callers ask for it at the same
   * time. `signal` ends this caller's wait at once (an `AbortError`); the
   * request goes on for the other callers and stops when none is left, and
   * a stopped request is never cached.
   *
   * @param {FetchOptions & {silent?: boolean, signal?: AbortSignal|null, owner?: string|null, inputs?: import('../shared/held-cells.js').Inputs|null}} options -
   *   Fetch options. `silent`: suppress loading notifications (for bulk
   *   operations); `signal`: ends this caller's wait; `owner`: the job a
   *   gene read it starts is for (`app/jobs/cancellable-job.js`); `inputs`:
   *   what a run holds (`holdInputs`), for the variable as it was at its press
   * @returns {Promise<PageData[]>} Array of page data objects
   *
   * @example
   * const pageData = await dataLayer.getDataForPages({
   *   type: 'gene_expression',
   *   variableKey: 'BRCA1',
   *   pageIds: ['page1', 'page2']
   * });
   *
   * for (const pd of pageData) {
   *   console.log(`${pd.pageName}: ${pd.cellCount} cells`);
   * }
   */
  async getDataForPages(options) {
    // The open cells being changed in place: read on the cells after it
    // (`data/open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await steady;
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('analysis-fetch-options', 'Page-data fetch options must be an object');
    }
    const {
      type,
      variableKey,
      pageIds: requestedPageIds,
      cellGroups = null,
      silent = false,
      noCache = false,
      signal = null,
      inputs = null
    } = options;
    requireSignalOrNull(signal, 'Page-data fetch signal');
    throwIfAborted(signal);
    // A run reads the variable as it holds it. Where the page has it so still, what is read is kept for the others too.
    const gene = type === 'gene_expression';
    const held = inputs === null || gene ? null : await inputs.field(variableKey, { silent, signal });
    const asHeld = inputs === null || (gene
      ? transformKey(inputs.transform?.shown ?? this._shownTransform()) === transformKey(this._shownTransform())
      : ['codes', 'values', 'categories'].every(part => this.obsFieldOf(variableKey)?.[part] === held.field[part]));
    const pageIds = Array.isArray(requestedPageIds)
      ? [...requestedPageIds]
      : requestedPageIds;
    // The request is shared: its options never carry one caller's signal.
    const requestOptions = { ...options };
    delete requestOptions.signal;
    delete requestOptions.inputs;
    const ownedOptions = {
      ...requestOptions,
      held,
      transform: inputs?.transform ?? null,
      type,
      variableKey,
      pageIds,
      silent,
      noCache
    };
    const datasetGeneration = this._datasetGeneration;
    const cacheGeneration = this._cacheGeneration;
    this._requireCurrentDatasetGeneration(datasetGeneration);

    if (cellGroups !== null ? cellGroups.groups.length === 0 : !pageIds || pageIds.length === 0) {
      return [];
    }

    // A feature of another modality is a field of the gene list before its pages are looked up: they are kept by the
    // values it is shown in.
    const place = type === 'gene_expression' ? this._placeOfGene(variableKey, signal) : null;
    if (place !== null && typeof place === 'object') {
      await place;
      this._requireCurrentDatasetGeneration(datasetGeneration);
    }

    // Keep cache keys correct as highlight pages change.
    // Without refreshing page versions, cached results can become stale and plots lag behind
    // (e.g., a newly created page remains "empty" in analysis until another page change occurs).
    // Groups come with their cells, listed anew when their field or a page changed (`cell-groups.js`).
    if (cellGroups === null) this.refreshPageVersions(Array.from(new Set(pageIds)).filter(id => !isRestOfPageId(id)));

    // Check cache first (if enabled)
    if (this._dataCache && !noCache && asHeld) {
      const cacheKey = this._getCacheKey(ownedOptions);

      if (this._dataCache.has(cacheKey)) {
        return this._dataCache.get(cacheKey);
      }

      // Join a pending request (deduplication) unless every caller of it
      // has gone and it was stopped.
      const pending = this._pendingRequests?.get(cacheKey);
      if (pending !== undefined && !pending.abandoned) {
        return pending.join(signal);
      }

      // Create new request: cached only once it completes.
      const work = new SharedWork(async workSignal => {
        const result = await this._fetchDataForPages(
          ownedOptions,
          datasetGeneration,
          workSignal
        );
        this._requireCurrentDatasetGeneration(datasetGeneration);
        if (this._cacheGeneration === cacheGeneration) {
          this._dataCache.set(cacheKey, result);
        }
        return result;
      });
      if (this._pendingRequests) {
        this._pendingRequests.set(cacheKey, work);
      }
      const release = () => {
        if (this._pendingRequests?.get(cacheKey) === work) {
          this._pendingRequests.delete(cacheKey);
        }
      };
      work.promise.then(release, release);
      return work.join(signal);
    }

    // No caching, fetch directly
    const result = await this._fetchDataForPages(
      ownedOptions,
      datasetGeneration,
      signal
    );
    this._requireCurrentDatasetGeneration(datasetGeneration);
    return result;
  }

  _requireCurrentDatasetGeneration(generation) {
    if (
      this._destroyed ||
      generation !== this._datasetGeneration
    ) {
      throw this._createAnalysisDataInvalidationError(
        'a dataset lifecycle change'
      );
    }
  }

  /**
   * Create the one exact error contract used for invalidated analysis reads.
   * @param {string} reason
   * @returns {Error & {code: string}}
   * @private
   */
  _createAnalysisDataInvalidationError(reason) {
    return Object.assign(new Error(`Analysis data request was invalidated by ${reason}`), { code: 'analysis-read-invalidated' });
  }

  /**
   * Internal fetch implementation (without caching)
   * @param {FetchOptions & {silent?: boolean, held?: ReturnType<typeof obsFieldData>|null, transform?: import('../shared/held-cells.js').Inputs['transform']}} options -
   *   Fetch options; `silent`: suppress loading notifications; `held`, `transform`: an obs field, and the expression
   *   transform, as a run holds them
   * @param {number} [datasetGeneration]
   * @param {AbortSignal|null} [signal=null] - Stops the request's field load
   * @returns {Promise<PageData[]>}
   * @private
   */
  async _fetchDataForPages(
    options,
    datasetGeneration = this._datasetGeneration,
    signal = null
  ) {
    const { type, variableKey, pageIds, cellGroups = null, silent = false, held = null, transform = null } = options;
    this._requireCurrentDatasetGeneration(datasetGeneration);

    // Get the variable info and field
    const listedInfo = held === null ? this.getVariableInfo(type, variableKey) : obsVariableInfo(type, held.field, held.fieldIndex);
    if (!listedInfo) {
      throw Object.assign(new Error(
        `Variable not found: ${String(variableKey)} (type: ${String(type)})`
      ), { code: 'analysis-field-not-found' });
    }

    // Get the source and field
    const source = type === 'gene_expression' ? 'var' : 'obs';
    const fields = source === 'var'
      ? this.state.varData?.fields
      : this.state.obsData?.fields;

    if (!fields) {
      throw Object.assign(new Error(`No ${source} fields are available`), { code: 'analysis-no-fields' });
    }

    const fieldIndex = listedInfo._fieldIndex;
    const field = held?.field ?? fields[fieldIndex];

    if (!field) {
      throw Object.assign(new Error(`Field not found at index ${String(fieldIndex)}`), { code: 'analysis-field-not-found' });
    }

    // What a gene's pages hold: the values shown (Data mapping › Expression
    // values), fixed for this read and named with the pages
    // (`variableInfo.values`, `valuesRecord`), so a plot, a table and a CSV
    // name its units (`geneValueLabel`) as they were when read. `counts`:
    // they are the counts the matrix holds. An obs field has neither. A
    // feature of another modality is in its own values, known once it is read.
    const ofFeature = source === 'var' && (this.state.featureOf?.(field) ?? null) !== null;
    const geneValues = source === 'var' && !ofFeature
      ? await this.runValues('mapped', { signal, owner: options.owner ?? null, held: transform })
      : null;
    this._requireCurrentDatasetGeneration(datasetGeneration);

    // Ensure field is loaded - show notification if not already loaded (unless silent)
    let loadingNotificationId = null;
    let loadStartTime = null;
    const MIN_NOTIFICATION_DURATION = 800; // Minimum time to show notification (ms)

    const notifications = this._notifications;
    if (!field.loaded && notifications && !silent) {
      loadStartTime = performance.now();
      loadingNotificationId = notifications.loading(`Load ${variableKey}`, {
        shortTitle: source === 'var' ? 'Load a gene' : 'Load a field',
        category: 'data'
      });
    }

    // A gene the views do not show is read as its entries for these pages
    // (`readGeneColumn`), never installed as a column of every open cell:
    // what a page reads costs the gene's stored values and the page's cells.
    let sparseGene = null;
    // A column read whole: the field's own, or one let go of again (a feature of another modality, a copy).
    let column = null;
    try {
      if (source === 'var' && !(field.loaded && field.values) && typeof this.state.readVarSparseColumn === 'function') {
        const read = await this.readGeneColumn(variableKey, { signal, owner: options.owner ?? null, values: geneValues });
        if (ArrayBuffer.isView(read.values)) column = read.values;
        else sparseGene = read.values;
      } else if (held === null) {
        await this._ensureFieldLoaded(field, fieldIndex, source, {
          signal,
          owner: options.owner ?? null
        });
      }
    } finally {
      if (loadingNotificationId && notifications) {
        // Ensure notification is visible for minimum duration
        const elapsed = performance.now() - loadStartTime;
        const remainingTime = MIN_NOTIFICATION_DURATION - elapsed;

        if (remainingTime > 0) {
          setTimeout(() => {
            notifications.dismiss(loadingNotificationId);
          }, remainingTime);
        } else {
          notifications.dismiss(loadingNotificationId);
        }
      }
    }
    this._requireCurrentDatasetGeneration(datasetGeneration);

    const values = source !== 'var' ? null
      : ofFeature ? this.state.shownValuesRecord(field) : geneValues?.record ?? null;
    const variableInfo = source === 'var'
      ? { ...listedInfo, values, counts: values === null && (ofFeature ? this.valuesOfGene(variableKey).counts : field._isUserDefined !== true && this.matrixHoldsCounts('mapped')) }
      : listedInfo;

    // Get values array
    const rawValues = sparseGene !== null
      ? sparseGene.values
      : field.kind === 'category'
        ? requireAnalysisCategoryCodes(field.codes, variableKey)
        : column ?? field.values;
    const missingCode = field.kind === 'category'
      ? missingCategoryCode(rawValues)
      : null;

    if (!rawValues || (sparseGene === null && rawValues.length === 0)) {
      throw Object.assign(new Error(`No values are available for field: ${variableKey}`), { code: 'analysis-field-no-values' });
    }

    // A categorical page holds its cells' codes at the field's own width,
    // with the field's categories and missing code beside them; a continuous
    // one its values in the field's own element type (4 bytes a cell of a
    // Float32 field, which is what the page-data cache holds).
    const isCategory = field.kind === 'category';
    const categories = field.categories || [];
    const gather = sparseGene !== null
      ? how => gatherGene(sparseGene, how.cells, how)
      : isCategory
        ? how => gatherCodes(rawValues, categories, how.cells, how)
        : ArrayBuffer.isView(rawValues)
          ? how => gatherValues(rawValues, how.cells, how)
          : how => gatherListed(rawValues, how.cells, how);

    /** A page's name and cells, read when its turn comes. */
    const pageOf = pageId => {
      const pageInfo = this.getPageInfo(pageId);
      if (!pageInfo) {
        throw Object.assign(new Error(`Page not found: ${pageId}`), { code: 'analysis-page-not-found' });
      }
      return { id: pageId, name: pageInfo.name, cellIndices: this._getVersionedCellIndices(pageId) };
    };

    // Process each page
    const results = [];
    for (const page of cellGroups?.groups ?? pageIds) {
      const { id: pageId, name: pageName, cellIndices } = typeof page === 'string' ? pageOf(page) : page;
      const yieldIfSliceSpent = createSlicedYield();
      const pause = () => yieldIfSliceSpent()?.then(() => this._requireCurrentDatasetGeneration(datasetGeneration));
      const values = await gather({ cells: cellIndices, key: variableKey, pause });
      this._requireCurrentDatasetGeneration(datasetGeneration);
      results.push({
        pageId,
        pageName,
        variableInfo: { ...variableInfo, categories: isCategory ? categories : undefined },
        values,
        ...(isCategory ? { categories, missingCode } : {}),
        cellIndices,
        cellCount: values.length
      });
    }

    return results;
  }

  // ===========================================================================
  // AGGREGATION & STATISTICS
  // ===========================================================================

  /**
   * Get category counts per page for comparison
   *
   * @param {string} variableKey - Categorical variable key
   * @param {string[]} pageIds - Page IDs to compare
   * @returns {Promise<Object>} Category counts by page
   *
   * @example
   * const counts = await dataLayer.getCategoryCountsByPage('cell_type', ['p1', 'p2']);
   * console.log(counts.pages.p1.counts); // { 'T cell': 100, 'B cell': 50, ... }
   */
  async getCategoryCountsByPage(variableKey, pageIds) {
    const pageData = await this.getDataForPages({
      type: 'categorical_obs',
      variableKey,
      pageIds
    });

    // Every category any page holds, in first-occurrence order, from the
    // counts each page was published with.
    const pageCounts = pageData.map(pd => categoryCounts(pd.values));
    const allCategories = new Set();
    for (const counts of pageCounts) {
      for (const category of counts.keys()) allCategories.add(category);
    }

    // Count per page per category
    const result = {
      categories: Array.from(allCategories),
      pages: {}
    };

    for (const [index, pd] of pageData.entries()) {
      const counts = {};
      for (const cat of allCategories) {
        setOwnDataProperty(counts, cat, pageCounts[index].get(cat) ?? 0);
      }
      setOwnDataProperty(result.pages, pd.pageId, {
        name: pd.pageName,
        counts,
        total: pd.cellCount
      });
    }

    return result;
  }

  // ===========================================================================
  // CACHING & VERSION TRACKING
  // ===========================================================================

  /**
   * Generate cache key for a request
   * @param {FetchOptions} options - Fetch options
   * @returns {string} Cache key
   * @private
   */
  _getCacheKey(options) {
    const { type, pageIds, cellGroups = null } = options;
    const asked = this._variableId(type, options.variableKey);
    // A gene's values are those of the transform shown (Expression values), a feature's of its own modality's.
    const feature = type === 'gene_expression' ? featureValues(this.state, options.variableKey, this._geneFieldOf(options.variableKey)) : null;
    const variableKey = type === 'gene_expression'
      ? `${asked}@${transformKey(feature?.transform ?? this._shownTransform())}`
      : asked;
    if (cellGroups !== null) return `${type}:${variableKey}:${cellGroups.key}`;
    const sortedPageIds = [...pageIds].sort();

    // Include page version digests for cache correctness
    if (this._pageVersions) {
      return `${type}:${variableKey}:${sortedPageIds.join(',')}`
        + `:v=${this._buildVersionKey(sortedPageIds)}`;
    }

    return `${type}:${variableKey}:${sortedPageIds.join(',')}`;
  }

  /**
   * What the field or gene shown as `key` is (`field-identity.js`): what is
   * kept of its values is kept under this, since a rename can give its name
   * to another. A name nothing has now is itself: its read is refused.
   *
   * @param {DataType} type
   * @param {string} key
   * @returns {string}
   * @private
   */
  _variableId(type, key) {
    const gene = type === 'gene_expression';
    const at = (gene ? this._getGeneFieldIndexMap() : this._getObsFieldIndexMap()).get(key);
    const field = at === undefined ? undefined : (gene ? this.state.varData : this.state.obsData).fields[at];
    return field === undefined ? key : fieldIdentity(field);
  }

  /**
   * Build the version component shared by every cache key format.
   *
   * Each page contributes its *complete* version digest as `pageId@digest`.
   * Nothing is sampled and nothing is truncated, so pages whose cell sets
   * differ can never collapse onto the same component — including cell sets of
   * identical cardinality.
   *
   * @param {string[]} sortedPageIds - Page IDs, already sorted and unique
   * @returns {string} A ':'-free version component
   * @private
   */
  _buildVersionKey(sortedPageIds) {
    return sortedPageIds.map(pageId => {
      const hash = this._getPageVersion(pageId);
      const separator = hash.indexOf(':');
      return separator === -1
        ? `${pageId}@${hash}`
        : `${hash.slice(0, separator)}@${hash.slice(separator + 1)}`;
    }).join('|');
  }

  /**
   * Initialize page version tracking
   * @private
   */
  _initPageVersionTracking() {
    const pages = this.getPages();
    for (const page of pages) {
      this._updatePageVersion(page.id);
    }
  }

  /**
   * Compute the exact version hash for a page.
   *
   * The hash is `pageId:digest`, where the digest covers the page name and
   * *every* cell index in the page's exact (deduplicated, ascending) index set
   * — the same set analysis results are computed over. Nothing is sampled, so
   * a page whose membership changes always changes its hash, even when its
   * cell count is unchanged.
   *
   * @param {string} pageId - Page ID
   * @returns {string} `pageId:digest`
   * @private
   */
  _computePageHash(pageId) {
    const lanes = createDigestLanes();

    if (isRestOfPageId(pageId)) {
      // A derived "rest of" page is the exact complement of its base page
      // within the dataset, so its identity is fully determined by the base
      // page's version and the dataset size. Deriving it keeps the derived
      // version exact without materialising the complement.
      const baseId = getBasePageIdFromRestOf(pageId);
      foldDigestText(lanes, baseId ? this._getPageVersion(baseId) : '');
      foldDigestNumber(lanes, this.state?.pointCount || 0);
      return `${pageId}:${finalizeDigest(lanes)}`;
    }

    const page = this.getPages().find(p => p.id === pageId);
    if (!page) {
      throw Object.assign(new Error(`Page not found: ${pageId}`), { code: 'analysis-page-not-found' });
    }
    const pageName = page.name || '';
    const membership = this._getPageMembership(page);
    if (membership.digestName !== pageName) {
      foldDigestText(lanes, pageName);
      foldDigestIndexSet(lanes, membership.cells);
      membership.digestName = pageName;
      membership.digest = `${pageId}:${finalizeDigest(lanes)}`;
    }
    const hash = membership.digest;
    // Keep the set this digest describes, so the fetch that follows reads the
    // same membership instead of rebuilding it.
    this._pageIndexSnapshots.set(pageId, { hash, membership });
    return hash;
  }

  /**
   * The exact index set behind a page's *current* recorded version.
   *
   * Returns the snapshot only when it still describes the recorded version, so
   * a caller can never be handed a set the current cache key does not cover.
   *
   * @param {string} pageId - Page ID
   * @returns {Uint32Array} The page's exact, deduplicated, ascending index set
   * @private
   */
  _getVersionedCellIndices(pageId) {
    if (this._pageVersions === null) {
      return this.getCellIndicesForPage(pageId);
    }
    // A derived "rest of" page never reaches `_computePageHash`'s index branch
    // — its digest is derived from the base page's version — so it has no
    // snapshot until the first fetch builds one. Recording it here covers that
    // case too, and materialising the complement is exactly the work the fetch
    // is about to do anyway.
    const version = this._getPageVersion(pageId);
    const snapshot = this._pageIndexSnapshots.get(pageId);
    if (snapshot !== undefined && snapshot.hash === version) {
      // A digest's snapshot holds the membership, whose indices are built
      // on this first read; a fetch's holds the indices it read.
      return snapshot.indices ?? snapshot.membership.indices;
    }
    const indices = this.getCellIndicesForPage(pageId);
    this._pageIndexSnapshots.set(pageId, { hash: version, indices });
    return indices;
  }

  /**
   * Update the version hash for a page
   * @param {string} pageId - Page ID
   * @returns {string} New hash
   * @private
   */
  _updatePageVersion(pageId) {
    const hash = this._computePageHash(pageId);
    if (this._pageVersions) {
      this._pageVersions.set(pageId, hash);
    }
    return hash;
  }

  /**
   * Get the current version hash for a page
   * @param {string} pageId - Page ID
   * @returns {string} Version hash
   * @private
   */
  _getPageVersion(pageId) {
    if (!this._pageVersions) {
      return `${pageId}:notrack`;
    }

    // Derived pages are not stored in the version map; their exact version is
    // derived from the base page's version on demand.
    if (isRestOfPageId(pageId)) {
      return this._computePageHash(pageId);
    }

    if (!this._pageVersions.has(pageId)) {
      return this._updatePageVersion(pageId);
    }
    return this._pageVersions.get(pageId);
  }

  /**
   * Refresh version tracking for pages that may have changed
   *
   * @param {string[]} [pageIds] - Page IDs to refresh (null for all)
   */
  refreshPageVersions(pageIds = null) {
    if (!this._pageVersions) return;

    const idsToRefresh = (pageIds || this.getPages().map(p => p.id))
      .filter(id => !isRestOfPageId(id));

    for (const pageId of idsToRefresh) {
      const oldHash = this._pageVersions.get(pageId);
      const newHash = this._updatePageVersion(pageId);

      if (oldHash && oldHash !== newHash) {
        console.debug(`[DataLayer] Page ${pageId} changed, invalidating cache`);
        this.invalidatePages([pageId]);
      }
    }
  }

  /**
   * Invalidate cache for specific pages
   *
   * @param {string[]} pageIds - Page IDs to invalidate
   */
  invalidatePages(pageIds) {
    const uniquePageIds = Array.from(new Set(pageIds || []));
    if (uniquePageIds.length === 0) return;
    this._cacheGeneration += 1;
    if (this._pendingRequests !== null) {
      this._pendingRequests.clear();
    }

    const pageIdSet = new Set(uniquePageIds);
    for (const pageId of pageIdSet) {
      this._pageIndexSnapshots.delete(pageId);
      this._pageMemberships.delete(pageId);
    }

    // Cache keys end with the page IDs, optionally followed by a ':v='
    // version component: type:variableKey:page_1,page_2[:v=...]
    const keyReferencesAnyPage = (key) => {
      if (!key) return false;

      const parts = key.split(':');
      if (parts.length < 2) return false;

      const last = parts[parts.length - 1];
      const pageIdsPart = last.startsWith('v=') ? parts[parts.length - 2] : last;
      const ids = (pageIdsPart || '').split(',').filter(Boolean);
      return ids.some(id => pageIdSet.has(id));
    };

    if (this._dataCache) {
      for (const key of this._dataCache.keys()) {
        if (keyReferencesAnyPage(key)) {
          this._dataCache.delete(key);
        }
      }
    }
  }

  /**
   * Clear internal caches
   */
  clearCache() {
    this._cacheGeneration += 1;
    if (this._pendingRequests !== null) {
      this._pendingRequests.clear();
    }
    if (this._dataCache) {
      this._dataCache.clear();
    }
    this._pageIndexSnapshots.clear();
    this._pageMemberships.clear();
  }

  /**
   * Clear every cache, the prefetch queue included
   */
  clearAllCaches() {
    this._cacheGeneration += 1;
    if (this._pendingRequests !== null) {
      this._pendingRequests.clear();
    }
    if (this._dataCache) {
      this._dataCache.clear();
    }
    this._pageIndexSnapshots.clear();
    this._pageMemberships.clear();
    this._prefetchQueue = [];

    if (this._prefetchTimeout) {
      clearTimeout(this._prefetchTimeout);
      this._prefetchTimeout = null;
    }
  }

  /**
   * Reset internal state for an in-place dataset reload.
   *
   * Some flows (notably `local-user`) reload a new dataset into the same `DataState`
   * instance without a full page refresh. In those cases, any cached field-index
   * lookups and cached page data must be cleared to avoid cross-dataset cache hits.
   *
   */
  resetForDatasetReload() {
    if (this._destroyed) {
      throw Object.assign(new Error('Cannot reset a destroyed DataLayer.'), { code: 'analysis-data-layer-destroyed' });
    }
    this._fieldLoadLifecycle.abort(
      this._createAnalysisDataInvalidationError(
        'a dataset lifecycle change'
      )
    );
    this._fieldLoadLifecycle = new AbortController();
    this._datasetGeneration += 1;
    this._matrixHandles.clear();
    this._geneIndexes.clear();
    this.clearAllCaches();
    if (this._pendingRequests !== null) {
      this._pendingRequests.clear();
    }
    this._geneFieldIndexByKey = null;
    this._obsFieldIndexByKey = null;
    this._pageIndexSnapshots.clear();
    this._pageMemberships.clear();
    if (this._pageVersions !== null) {
      this._pageVersions.clear();
    }
  }

  // ===========================================================================
  // PREFETCHING
  // ===========================================================================

  /**
   * Prefetch data for likely next selections (runs in background)
   *
   * @param {FetchOptions} options - Fetch options for prefetch
   */
  prefetch(options) {
    if (
      this._destroyed ||
      !this._options.enablePrefetch ||
      !this._dataCache
    ) {
      return;
    }

    const cacheKey = this._getCacheKey(options);

    // Skip if already cached or pending
    if (this._dataCache.has(cacheKey)) return;
    if (this._pendingRequests && this._pendingRequests.has(cacheKey)) return;

    this._prefetchQueue.push(options);

    if (!this._prefetchTimeout) {
      this._prefetchTimeout = setTimeout(() => {
        this._processPrefetchQueue();
      }, 100);
    }
  }

  /**
   * Process prefetch queue in background
   * @private
   */
  async _processPrefetchQueue() {
    this._prefetchTimeout = null;
    if (this._destroyed) {
      this._prefetchQueue = [];
      return;
    }

    const batch = this._prefetchQueue.splice(0, 3);

    for (const options of batch) {
      try {
        await this.getDataForPages(options);
      } catch (err) {
        if (!this._destroyed) {
          console.debug('[DataLayer] Prefetch failed:', err.message);
        }
      }
    }

    if (this._destroyed) {
      this._prefetchQueue = [];
    } else if (this._prefetchQueue.length > 0) {
      this._prefetchTimeout = setTimeout(() => {
        this._processPrefetchQueue();
      }, 500);
    }
  }

  // ===========================================================================
  // BULK GENE EXPRESSION LOADING
  // ===========================================================================

  /**
   * Read several observation fields whole, at the same time.
   *
   * @param {Object} options - Fetch options
   * @param {string[]} options.obsFields - Observation field keys
   * @param {Function} [options.onProgress] - Progress callback
   * @param {AbortSignal|null} [options.signal=null] - Stops the reads (a
   *   job's; its job then owns the notification)
   * @returns {Promise<{fields: Object<string, {kind: string, categories: string[]|null, values?: Float32Array|Float64Array, codes?: ArrayLike<number>}>, stats: {fieldsLoaded: number, loadTimeMs: number}}>}
   */
  async fetchBulkObsFields(options) {
    const {
      obsFields,
      onProgress,
      signal = null
    } = options || {};

    const startTime = performance.now();

    const result = {
      fields: {},
      stats: {
        fieldsLoaded: 0,
        loadTimeMs: 0
      }
    };

    const publishField = (fieldKey, fieldData) => {
      if (
        fieldData === null ||
        typeof fieldData !== 'object' ||
        Array.isArray(fieldData)
      ) {
        throw new ContractError('analysis-field-record',
          `Observation field "${fieldKey}" must load as an object`
        );
      }
      const rawFieldValues = fieldData.kind === 'continuous'
        ? fieldData.values
        : fieldData.kind === 'category'
          ? fieldData.codes
          : null;
      if (
        fieldData.kind === 'continuous' &&
        !isContinuousValues(rawFieldValues)
      ) {
        throw new ContractError('analysis-field-values',
          `Continuous observation field "${fieldKey}" must load as Float32Array or Float64Array`
        );
      }
      if (
        fieldData.kind === 'category' &&
        (!isCategoricalCodes(rawFieldValues) ||
          !Array.isArray(fieldData.categories))
      ) {
        throw new ContractError('analysis-field-codes',
          `Categorical observation field "${fieldKey}" must load exact codes and categories`
        );
      }
      if (!rawFieldValues) {
        throw new ContractError('analysis-field-kind',
          `Observation field "${fieldKey}" must declare the exact current kind`
        );
      }
      const published = {
        kind: fieldData.kind,
        categories: fieldData.kind === 'category'
          ? fieldData.categories
          : null
      };
      if (fieldData.kind === 'continuous') {
        published.values = rawFieldValues;
      } else {
        published.codes = rawFieldValues;
      }
      setOwnDataProperty(result.fields, fieldKey, published);
      result.stats.fieldsLoaded++;
    };

    if (!obsFields || obsFields.length === 0) {
      return result;
    }

    // Show progress notification for bulk obs loading
    let notificationId = null;
    if (this._notifications && obsFields.length > 1 && signal === null) {
      notificationId = this._notifications.progress(`Load ${formatCountOf(obsFields.length, 'field')}`, 0, { category: 'data' });
    }

    // Progress handler that updates both notification and external callback
    const handleProgress = (progress) => {
      if (notificationId && this._notifications) {
        this._notifications.updateProgress(notificationId, progress);
      }
      if (onProgress) {
        onProgress(progress);
      }
    };

    try {
      await this._loadObsFieldsConcurrently(
        obsFields,
        handleProgress,
        publishField,
        signal
      );

      // Complete notification
      const duration = performance.now() - startTime;
      if (notificationId && this._notifications) {
        this._notifications.complete(notificationId,
          `Loaded ${formatCountOf(result.stats.fieldsLoaded, 'field')} (${formatDuration(duration)})`
        );
      }
    } catch (error) {
      // Fail notification on error
      if (notificationId && this._notifications) {
        this._notifications.fail(notificationId, failureSentence(error), failureDetails(error));
      }
      throw error;
    }

    result.stats.loadTimeMs = performance.now() - startTime;
    return result;
  }

  /**
   * Load the requested observation fields together.
   *
   * Awaiting each field before asking for the next would make a run's wall
   * clock the *sum* of its reads on a remote file. The fields are
   * independent, so they are asked for together, and the reader batches and
   * paces them.
   *
   * Fields are still *published* in request order, because `result.fields` is
   * an ordered record the callers read positionally.
   *
   * @param {string[]} obsFields - Field keys to load
   * @param {Function|null} onProgress - Progress callback
   * @param {Function} publishField - Exact field publication callback
   * @param {AbortSignal|null} [signal] - Stops the loads still to start and
   *   ends the wait for those under way
   * @private
   */
  async _loadObsFieldsConcurrently(obsFields, onProgress, publishField, signal = null) {
    const totalFields = obsFields.length;
    const loaded = new Array(totalFields);
    const tasks = [];
    const inFlight = new Set();
    let completed = 0;

    const maxInFlight = Math.max(1, totalFields);

    for (let index = 0; index < totalFields; index++) {
      const fieldKey = obsFields[index];
      const catFields = this.getAvailableVariables('categorical_obs');
      const continuousFields = this.getAvailableVariables('continuous_obs');
      const isCategorical = catFields.some(field => field.key === fieldKey);
      const isContinuous = continuousFields.some(field => field.key === fieldKey);
      if (isCategorical === isContinuous) {
        throw Object.assign(new Error(
          `Observation field "${fieldKey}" must have exactly one categorical ` +
          'or continuous declaration'
        ), { code: 'analysis-field-kind' });
      }

      await waitForAvailableSlot(inFlight, maxInFlight);
      throwIfAborted(signal);

      const task = this.ensureObsFieldLoaded(fieldKey, { silent: true, signal })
        .then(fieldData => {
          loaded[index] = fieldData;
          completed++;
          if (onProgress) {
            onProgress(Math.round((completed / totalFields) * 100));
          }
        });
      tasks.push(task);
      trackSettlement(inFlight, task);
    }

    // Every started load is awaited, so a rejection can never outlive this
    // call as an unhandled rejection, and the first failure is the one thrown.
    await Promise.all(tasks);

    for (let index = 0; index < totalFields; index++) {
      publishField(obsFields[index], loaded[index]);
    }
  }

  // ===========================================================================
  // UTILITY METHODS
  // ===========================================================================

  /**
   * Get cache statistics
   * @returns {CacheStats} Cache statistics object
   */
  getCacheStats() {
    return {
      dataCache: {
        size: this._dataCache ? this._dataCache.size() : 0,
        stats: this._dataCache ? this._dataCache.getStats() : null
      },
      pendingRequests: this._pendingRequests ? this._pendingRequests.size : 0,
      prefetchQueue: this._prefetchQueue.length
    };
  }

  /**
   * Destroy the DataLayer instance and release all resources
   *
   * Call this when the DataLayer is no longer needed to:
   * - Unregister memory cleanup handler
   * - Clear all caches
   * - Cancel pending operations
   */
  destroy() {
    if (this._destroyPromise != null) return this._destroyPromise;
    this._destroyed = true;
    this.state?.off?.('gene-sample:changed', this._onGeneSample);
    this.state?.off?.('gene-values:changed', this._onGeneValues);
    this.state?.off?.('matrix:changed', this._onGeneValues);
    this._fieldLoadLifecycle.abort(
      this._createAnalysisDataInvalidationError(
        'DataLayer destruction'
      )
    );
    this._datasetGeneration += 1;
    this._cacheGeneration += 1;
    // Stop background admission immediately: no timer may start new work
    // against the terminal generation.
    this._prefetchQueue = [];
    if (this._prefetchTimeout !== null) {
      clearTimeout(this._prefetchTimeout);
      this._prefetchTimeout = null;
    }
    // The memory model stops counting (and trimming) these caches.
    this._stopCounting();

    this._destroyPromise = Promise.resolve().then(() => {
      if (this._dataCache) {
        this._dataCache.clear();
      }
  
      if (this._pendingRequests) {
        this._pendingRequests.clear();
      }

      this._notifications = null;

      console.debug('[DataLayer] Instance destroyed');
    });
    void this._destroyPromise.catch(() => {});
    return this._destroyPromise;
  }
}

// =============================================================================
// FACTORY FUNCTIONS
// =============================================================================

/**
 * Create a new DataLayer instance
 *
 * @param {Object} state - DataState instance
 * @param {DataLayerOptions} [options={}] - Configuration options
 * @returns {DataLayer} New DataLayer instance
 *
 * @example
 * const dataLayer = createDataLayer(state);
 *
 * @example
 * const dataLayer = createDataLayer(state, {
 *   enableCache: true,
 *   enablePrefetch: true
 * });
 */
export function createDataLayer(state, options = {}) {
  return new DataLayer(state, options);
}
