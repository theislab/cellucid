/**
 * Base AnnData Adapter for Cellucid
 *
 * The base class of the AnnData file source's adapter (`AnnDataFileAdapter`,
 * `anndata-file-source.js`), whatever format the dataset arrived in.
 * Contains common logic for:
 * - Resolving which `obsm` embedding each dimension shows, and the
 *   data-mapping candidate catalog (`data-mapping-candidates.js`)
 * - Embedding and vector-field payloads (checked and normalized in the
 *   reader worker), cached by embedding id and route
 * - The obs field list and the gene lists the data loaders check: the
 *   columns of `obs`, then the columns of `obsm` the reader offers as
 *   fields (`X_pca[3]`, `palantir_fate_probabilities[Beta]`)
 * - Obs field data processing
 * - Connectivity edge extraction
 *
 * The loader (an `AnnDataReaderClient`, which runs the AnnData reader of
 * `anndata/reader.js` in its worker) provides `getDatasetMetadata()`, whose
 * `probes` describe the file from metadata alone, `readEmbedding(key,
 * columns, normalize)` and `readVectorField(key, columns, embedding,
 * normalize)`, which answer display coordinates and vectors made from the
 * selected columns of dense `obsm` arrays (`embedding-payload.js`).
 * Subclasses may override `_computeObsFieldsMetadata()`.
 */

import {
  explainedFailure,
  validateDatasetIdentity,
} from './data-source.js';
import {
  DIMENSION_SLOTS,
  canonicalEmbeddingId,
  compareCodePoints,
  defaultColumns,
  hasEmbedding,
  defaultEmbeddingSlots,
  defaultGraph,
  describeObsmEntry,
  dimensionSlot,
  isBooleanVarDtype,
  isTextVarDtype,
  makeUniqueNames,
  noEmbeddingDetail,
  obsmEntryDefect,
  slotDimension,
  validateEmbeddingColumns,
  vectorFieldKeys,
} from './data-mapping.js';
import {
  EmbeddingLoadError,
  MappingLoadError,
  assembleAnnDataCandidates,
  axisGeneCount,
  axisScope,
  axisVarColumns,
  expressionAxisRoute,
  geneNamesRoute,
  modalityNames,
  modalityScope,
  parseMappingGenesPath,
  describeAnnDataProbes,
  obsmEntries,
  obsmWidth,
  mappingEmbeddingPath,
  mappingLatentOutlierPath,
  parseMappingEmbeddingPath,
  parseMappingLatentPath,
  parseMappingVectorPath,
  resolveVectorBinding,
  LATENT_OUTLIER_MIN_POINTS,
  latentCandidateReason,
  resolveCandidateRef,
  obsmIndexOf,
  requireObspKey,
  requireSlotEntry,
  openingSlot,
  resolveEmbeddingSlots,
} from './data-mapping-candidates.js';
import { validateConnectivitySummary } from './connectivity-summary-contract.js';
import { CELL_ORDER_NAMES_ROUTE } from './cell-order-digest.js';
import { fieldDigest } from './field-digest.js';
import { requireCellucidFileMetadata } from './anndata-cellucid-metadata.js';
import { OutlierQuantileSource } from './outlier-quantile-source.js';
import {
  getMetadataLoadSignal,
} from './metadata-load-contract.js';
import {
  categoricalStorageForCount,
  categoricalStorageForDtype,
  isCategoricalCodes,
  requireCategoricalCategoryCount,
} from './categorical-storage-contract.js';

import { isDrawn, registerResidentHolder, residencyBudgetBytes, typedArrayBytes } from './memory-budget.js';
import { presentCategoryPalette, scanpyCategoryPalette } from './palettes.js';
import { categoryNameSlots, paletteOfSlots } from './discovered-categories.js';
import { onAbort, abortReason, cancelled, cancel, throwIfAborted, awaitWithSignal } from '../utils/abort.js';
import { getReadActivityLog } from './read-activity-log.js';
import { formatCountOf, countNoun } from '../utils/format-units.js';
import { ContractError } from '../utils/errors.js';
import { displayTransform } from './display-transform.js';
import { DEFAULT_TISSUE_SETTINGS, imageLevels, imagesUnder, isInImageUnits, laidSectionsOf, requireTissueSettings, sectionsOf, sectionsWithImages, tissueOf } from './tissue.js';
import { copyLargeArray, copyTypedArray } from '../utils/large-arrays.js';
import { folderChangesOf } from '../utils/error-wire.js';
import { isContinuousValues } from './continuous-values.js';
import { geneOrderDigest, varAxisRoute } from './anndata/var-axes.js';
import { geneAxisOfSlot, geneSlotOfMatrix, isGeneColumnSlot, matrixPath, matrixRef, presentedRef } from './anndata/element-slots.js';

/** Each shared gene read's key, for a job that joins it to adopt it (`getGeneValues`). */
let nextGeneReadKey = 1;

/** Bytes a JavaScript array slot takes, for an obs field held as an Array. */
const JS_ARRAY_ELEMENT_BYTES = 8n;

/**
 * The mapping probes of a mount (`fresh`, read without a matrix value) with
 * what an earlier read of each expression matrix's values told (`counted`:
 * whether it holds counts, corrected ones, and what they say for and against
 * a log1p): a mount adds no matrix and changes none, so those facts stand.
 */
function withMatrixFacts(fresh, counted) {
  if (counted === null) return fresh;
  const facts = (to, from) => (to === null || to === undefined || from === null || from === undefined ? to : { ...to, counts: from.counts ?? to.counts, corrected: from.corrected ?? to.corrected, negative: from.negative ?? to.negative, notLog1p: from.notLog1p ?? to.notLog1p, log1p: from.log1p ?? to.log1p });
  const group = (to, from) => (from === null || from === undefined ? to : {
    ...to,
    X: facts(to.X, from.X),
    layers: to.layers.map(layer => facts(layer, from.layers.find(item => item.key === layer.key))),
    raw: to.raw === null || from.raw === null || from.raw === undefined ? to.raw : { ...to.raw, X: facts(to.raw.X, from.raw.X) },
  });
  return {
    ...group(fresh, counted),
    modalities: fresh.modalities === null ? null : fresh.modalities.map(modality => group(modality, counted.modalities?.find(item => item.name === modality.name))),
  };
}

/**
 * The refusal of one neighbor graph that fails its load-time check, in the
 * words `cellucid serve` uses for the same graph.
 *
 * @param {string} key
 * @param {unknown} error
 * @returns {MappingLoadError}
 */
function connectivityRefusal(key, error) {
  const message = error instanceof Error ? error.message : String(error);
  if (/symmetric/i.test(message)) {
    const reason = 'not symmetric — choose a connectivities matrix';
    return new MappingLoadError(key, reason, `obsp['${key}'] is ${reason}.`);
  }
  const reason = message.replace(/\.\s*$/, '');
  return new MappingLoadError(key, reason, `obsp['${key}']: ${reason}.`);
}

function validateCellucidCategoryCount(nCategories, fieldKey) {
  return requireCategoricalCategoryCount(
    nCategories,
    `Categorical observation field "${fieldKey}"`
  );
}

function validateCellucidCategories(categories, fieldKey) {
  if (!Array.isArray(categories)) {
    throw Object.assign(new Error(
      `Categorical observation field "${fieldKey}" is missing its category labels`
    ), { code: 'categorical-labels-missing' });
  }
  const nCategories = categories.length;
  validateCellucidCategoryCount(nCategories, fieldKey);

  const seen = new Set();
  for (const category of categories) {
    const type = typeof category;
    if (
      type !== 'string' &&
      type !== 'number' &&
      type !== 'boolean'
    ) {
      throw Object.assign(new Error(
        `Categorical observation field "${fieldKey}" has an unsupported category label type`
      ), { code: 'categorical-category-scalar' });
    }
    if (type === 'number' && !Number.isFinite(category)) {
      throw Object.assign(new Error(
        `Categorical observation field "${fieldKey}" has a non-finite numeric category label`
      ), { code: 'categorical-category-scalar' });
    }
    if (seen.has(category)) {
      throw Object.assign(new Error(
        `Categorical observation field "${fieldKey}" has a duplicate category label`
      ), { code: 'categorical-categories-unique' });
    }
    seen.add(category);
  }
  return nCategories;
}

/**
 * How many categories a categorical obs field has, as far as its metadata
 * says without its values read: its categories' count once they are known,
 * else the size of its stored dictionary where the store's metadata states
 * it (a categorical of a store whose tree is described in one place, a
 * computed one), else null (a text or boolean column, whose categories are
 * the labels found when it is loaded; a dictionary whose own metadata is
 * read with the column).
 *
 * @param {{categories: ReadonlyArray<unknown>|null, categoryCount?: number|null}} field - A field's metadata
 * @returns {number|null}
 */
function knownCategoryCount(field) {
  if (Array.isArray(field.categories)) return field.categories.length;
  return Number.isSafeInteger(field.categoryCount) ? field.categoryCount : null;
}

function getCellucidCategoryStorage(categories, fieldKey) {
  return categoricalStorageForCount(
    validateCellucidCategories(categories, fieldKey),
    `Categorical observation field "${fieldKey}"`
  );
}

/**
 * One cancellation owner shared by the callers of a coalesced computation.
 *
 * Coalesced callers run a single computation, so no individual caller may
 * cancel it. The shared work observes a child signal that is aborted only once
 * every caller that joined it has cancelled: one caller walking away can never
 * strand another, and a request nobody is waiting for can never keep running.
 */
class CoalescedCancellationOwner {
  constructor() {
    this._controller = new AbortController();
    this._abandoned = 0;
    this._joined = 0;
    this._uncancellable = 0;
  }

  /** @returns {boolean} */
  get cancelled() {
    return this._controller.signal.aborted;
  }

  /** @returns {AbortSignal} */
  get signal() {
    return this._controller.signal;
  }

  /**
   * Attach one caller to the shared work.
   *
   * @param {AbortSignal|null} callerSignal - Exact owner signal or no owner
   * @returns {() => void} Detach the caller once its result has settled
   */
  join(callerSignal) {
    this._joined++;
    if (callerSignal === null) {
      // A caller without an owner signal can never abandon the work, so the
      // shared computation stays uncancellable while it is attached.
      this._uncancellable++;
      return () => {};
    }

    let counted = false;
    const abandon = () => {
      if (counted) return;
      counted = true;
      this._abandoned++;
      if (
        this._uncancellable === 0 &&
        this._abandoned >= this._joined
      ) {
        cancel(this._controller, 'superseded', 'No one waits for this read any more.');
      }
    };
    return onAbort(callerSignal, abandon);
  }

  /**
   * Stop the shared work for every caller: its adapter was cleared or
   * closed, so nobody can use what it would return.
   *
   * @param {DOMException} reason - A cancellation (`AbortError`)
   */
  cancel(reason) {
    this._controller.abort(reason);
  }
}

/** The launch defaults an AnnData dataset may be opened with. */
const LAUNCH_DEFAULT_KEYS = Object.freeze([
  'embedding1d',
  'embedding2d',
  'embedding3d',
  'knn',
  'modality',
  'expression',
  'geneIdColumn',
  'latentKey',
  'vectorFieldDefault',
  'obsKeys',
  'normalizeEmbeddings',
  'centroidMinPoints',
]);

function describeLaunchValue(value) {
  return typeof value === 'string' ? `'${value}'` : JSON.stringify(value) ?? String(value);
}

function formatKeyList(keys) {
  return `[${keys.map(key => `'${key}'`).join(', ')}]`;
}

/**
 * The refusal of a launch default this file cannot honour: `what` it is, and
 * what the file `has` in its place, which the note of a file's own stale
 * default leaves out (`BaseAnnDataAdapter._named`).
 */
function unmetDefault(code, what, has = null, options = undefined) {
  return Object.assign(new RangeError(has === null ? what : `${what} ${has}`, options), { code, what });
}

function requireLaunchKeyOrNull(value, name, what) {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContractError('launch-default-text', `defaults.${name} must be null or one non-empty ${what}; got ${describeLaunchValue(value)}.`);
  }
  return value;
}

/**
 * The obs columns a mount adds, by the names the cells show them by
 * (`anndata/element-slots.js` `presentedRef`): a modality's own as
 * `<modality>:<key>`. A launch that names the file's columns
 * (`defaults.obsKeys`) shows these beside them (`_shownObsKeys`).
 *
 * @param {ReadonlyArray<{elements: ReadonlyArray<{slot: string, key: string, modality?: string|null}>}>} results - A mount's
 * @returns {string[]}
 */
export function mountedObsKeys(results) {
  return results.flatMap(result => result.elements.filter(ref => ref.slot === 'obs').map(ref => presentedRef(ref).key));
}

/**
 * The fields of a dataset with results mounted, each in its place in the obs
 * field list (`fieldIndex`): the file's, then each mounted element's in the
 * order its result was mounted, `obs` and `obsm` alike. An element that
 * lands is last, so no field listed moves: a load or an outlier route under
 * way finds its field where it found it.
 *
 * @param {ReadonlyArray<{key: string, obsm: {key: string}|null}>} fields - As listed: the columns of `obs`, then those of `obsm`
 * @param {ReadonlyArray<{elements: ReadonlyArray<{slot: string, key: string, modality?: string|null}>}>} results - The mount's
 * @returns {Object[]}
 */
function fieldsInMountOrder(fields, results) {
  const mounted = new Map(results.flatMap(result => result.elements
    .filter(ref => ref.slot === 'obs' || ref.slot === 'obsm')
    .map(ref => [`${ref.slot}/${presentedRef(ref).key}`, []])));
  const file = [];
  for (const field of fields) {
    (mounted.get(field.obsm === null ? `obs/${field.key}` : `obsm/${field.obsm.key}`) ?? file).push(field);
  }
  return [...file, ...[...mounted.values()].flat()];
}

/**
 * Join the obsm column fields a mount changed into the obs columns it
 * changed (`applyMount`'s `changed.fields`, edited in place): a key that
 * left as one and joined as the other (an obs column of an obsm column's
 * name, mounted or let go) is a key another column is under now.
 *
 * @param {{added: string[], removed: string[], replaced: string[]}} fields
 * @param {{added: string[], removed: string[], replaced: string[]}} obsm
 */
function joinFieldChanges(fields, obsm) {
  const added = [...fields.added, ...obsm.added];
  const removed = [...fields.removed, ...obsm.removed];
  const left = new Set(removed);
  const both = new Set(added.filter(key => left.has(key)));
  fields.added = added.filter(key => !both.has(key));
  fields.removed = removed.filter(key => !both.has(key));
  fields.replaced = [...new Set([...fields.replaced, ...obsm.replaced, ...both])];
}

/**
 * Check the launch defaults one AnnData dataset is opened with -- the
 * choices `cellucid serve`, `serve_anndata` and `show_anndata` take on the
 * command line or in Python -- before anything is read. Every key is
 * optional, and a key that is absent keeps the automatic choice:
 *
 * - `embedding1d`, `embedding2d`, `embedding3d`: the `obsm` key shown in that
 *   dimension slot (its first columns), or `{key, columns}` naming the
 *   0-based columns (null columns: the first ones); null keeps the automatic
 *   choice (`embedding_defaults`).
 * - `knn`: the `obsp` matrix shown as the neighbor graph; null shows none
 *   (`knn_key`).
 * - `modality`: for a dataset of several modalities, the one gene names and
 *   expression are read from; null keeps the automatic choice.
 * - `expression`: the matrix genes are read from, `'X'`, `'raw/X'` or
 *   `'layers/<name>'` (of the modality, for a multimodal dataset); null
 *   keeps the automatic choice (`expression_source`).
 * - `geneIdColumn`: the column of the expression matrix's var axis whose
 *   values name the genes; null names them by the index (`var_gene_id_column`).
 * - `latentKey`: the `obsm` array outlier quantiles are computed in; null
 *   computes none (`latent_key`).
 * - `vectorFieldDefault`: the vector field id selected when several are
 *   bound (`vector_field_default`).
 * - `obsKeys`: the obs columns shown, in this order; null shows every one
 *   (`obs_keys`).
 * - `normalizeEmbeddings`: false shows embeddings at their own coordinates
 *   (`normalize_embeddings`, default true).
 * - `centroidMinPoints`: the fewest cells a category needs to get latent
 *   outlier quantiles (`centroid_min_points`, default
 *   `LATENT_OUTLIER_MIN_POINTS`).
 *
 * @param {unknown} value
 * @returns {Readonly<Object>} The defaults given, checked
 */
export function requireAnnDataLaunchDefaults(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ContractError('launch-defaults-object', 'AnnData launch defaults must be an object.');
  }
  const unknown = Object.keys(value).filter(key => !LAUNCH_DEFAULT_KEYS.includes(key));
  if (unknown.length > 0) {
    throw Object.assign(new RangeError(
      `Unknown AnnData launch ${countNoun(unknown.length, 'default')} ${formatKeyList(unknown)}; ` +
      `the defaults are ${formatKeyList(LAUNCH_DEFAULT_KEYS)}.`
    ), { code: 'launch-defaults-unknown' });
  }
  const checked = {};
  for (const slot of DIMENSION_SLOTS) {
    const name = `embedding${slot}`;
    if (!Object.hasOwn(value, name)) continue;
    const spec = value[name];
    if (spec === null) continue;
    if (typeof spec === 'string' && spec.length > 0) {
      checked[name] = Object.freeze({ key: spec, columns: null });
    } else if (
      spec !== null && typeof spec === 'object' && !Array.isArray(spec) &&
      Object.keys(spec).sort().join(',') === 'columns,key' &&
      typeof spec.key === 'string' && spec.key.length > 0 &&
      (spec.columns === null || Array.isArray(spec.columns))
    ) {
      checked[name] = Object.freeze({
        key: spec.key,
        columns: spec.columns === null ? null : Object.freeze([...spec.columns]),
      });
    } else {
      throw new ContractError('launch-default-embedding',
        `defaults.${name} must be null, an obsm key, or {key, columns}; got ${describeLaunchValue(spec)}.`
      );
    }
  }
  if (Object.hasOwn(value, 'knn')) checked.knn = requireLaunchKeyOrNull(value.knn, 'knn', 'obsp key');
  if (Object.hasOwn(value, 'modality') && value.modality !== null) {
    checked.modality = requireLaunchKeyOrNull(value.modality, 'modality', 'modality name');
  }
  if (Object.hasOwn(value, 'expression') && value.expression !== null) {
    const expression = value.expression;
    if (
      typeof expression !== 'string' ||
      !(expression === 'X' || expression === 'raw/X' ||
        (expression.startsWith('layers/') && expression.length > 'layers/'.length && !expression.slice('layers/'.length).includes('/')))
    ) {
      throw Object.assign(new RangeError(
        `defaults.expression must be 'X', 'raw/X', 'layers/<name>' or null; got ${describeLaunchValue(expression)}.`
      ), { code: 'launch-default-expression' });
    }
    checked.expression = expression;
  }
  if (Object.hasOwn(value, 'geneIdColumn')) {
    checked.geneIdColumn = requireLaunchKeyOrNull(value.geneIdColumn, 'geneIdColumn', 'var column name');
  }
  if (Object.hasOwn(value, 'latentKey')) {
    checked.latentKey = requireLaunchKeyOrNull(value.latentKey, 'latentKey', 'obsm key');
  }
  if (Object.hasOwn(value, 'vectorFieldDefault')) {
    checked.vectorFieldDefault = requireLaunchKeyOrNull(value.vectorFieldDefault, 'vectorFieldDefault', 'vector field id');
  }
  if (Object.hasOwn(value, 'obsKeys') && value.obsKeys !== null) {
    const keys = value.obsKeys;
    if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string' || key.length === 0)) {
      throw new ContractError('launch-default-obs-keys', 'defaults.obsKeys must be null or a list of obs column names.');
    }
    if (keys.length === 0) throw Object.assign(new RangeError('defaults.obsKeys must name at least one obs column.'), { code: 'launch-default-obs-keys' });
    const repeated = keys.filter((key, index) => keys.indexOf(key) !== index);
    if (repeated.length > 0) throw Object.assign(new RangeError(`defaults.obsKeys repeats ${formatKeyList([...new Set(repeated)])}.`), { code: 'launch-default-obs-keys-repeat' });
    checked.obsKeys = Object.freeze([...keys]);
  }
  if (Object.hasOwn(value, 'normalizeEmbeddings')) {
    if (typeof value.normalizeEmbeddings !== 'boolean') {
      throw new ContractError('launch-default-normalize', 'defaults.normalizeEmbeddings must be true or false.');
    }
    checked.normalizeEmbeddings = value.normalizeEmbeddings;
  }
  if (Object.hasOwn(value, 'centroidMinPoints')) {
    const minPoints = value.centroidMinPoints;
    if (!Number.isSafeInteger(minPoints) || minPoints < 1) {
      throw Object.assign(new RangeError('defaults.centroidMinPoints must be a positive integer.'), { code: 'launch-default-centroid-min-points' });
    }
    checked.centroidMinPoints = minPoints;
  }
  return Object.freeze(checked);
}

/**
 * Base adapter class for AnnData file formats
 * @abstract
 */
export class BaseAnnDataAdapter {
  /**
   * @param {Object} loader - The AnnData reader's API: an `AnnDataReaderClient`
   *   in the app, the reader of `anndata/reader.js` itself in tests
   * @param {Object} [options]
   * @param {number} [options.cacheBudgetBytes] - A fixed residency budget of the caches (tests);
   *   by default the `adapterCache` share, read whenever it is used
   * @param {Object} [options.defaults] - Launch defaults (`requireAnnDataLaunchDefaults`)
   * @param {import('./tissue.js').TissueSettings} [options.tissueSettings] - What was set of its tissues (`setTissueSettings`)
   */
  constructor(loader, options = {}) {
    /** @protected */
    this._loader = loader;

    /**
     * The launch defaults the caller named (a server's): they override the
     * file's own (`uns['cellucid']['defaults']`).
     * @type {Readonly<Object>}
     */
    this._explicitDefaults = requireAnnDataLaunchDefaults(options.defaults ?? {});

    /**
     * The launch defaults this dataset opens with, once `initialize()` has
     * read the file's own: the file's, then the caller's over them. An absent
     * key keeps the automatic choice.
     * @type {Readonly<Object>}
     */
    this._defaults = this._explicitDefaults;

    /** What of the file's own launch defaults it no longer holds (`unmetDefaults`). @type {string[]} */
    this._unmetDefaults = [];

    /** What the person set of the tissues (`setTissueSettings`). */
    this._tissueSettings = requireTissueSettings(options.tissueSettings ?? DEFAULT_TISSUE_SETTINGS);

    /** What the file says of its tissue, once read (`readTissue`). @type {{micrometers: number|null, spot: number|null, sections: import('./tissue.js').TissueSection[]}} */
    this._tissue = { micrometers: null, spot: null, sections: [] };
    /** @type {Promise<void>|null} */
    this._tissueRead = null;
    /** The sections each embedding read lays side by side, once read; null where it says none. @type {Map<string, import('./tissue.js').LaidSections|null>} */
    this._laidSections = new Map();
    /** The sizes each section's image is drawn from, as the viewer reads them. @type {Map<import('./tissue.js').TissueSection, ReadonlyArray<import('./tissue.js').ReadableImage>>} */
    this._imageLevels = new Map();
    /** Counts the arrays let go of (`_dropCoordinatesOf`). */
    this._laidGeneration = 0;

    /** The graph the default rule opens the file with (`defaultGraph`), once `initialize()` has listed `obsp`. @type {string|null} */
    this._ruleGraph = null;

    /**
     * What the file says about itself (`uns['cellucid']`), checked; set by
     * `initialize()`.
     * @type {Readonly<import('./anndata-cellucid-metadata.js').CellucidFileMetadata>|null}
     */
    this._fileMetadata = null;

    /** @type {Object|null} */
    this._metadata = null;

    /**
     * The embedding each dimension slot shows, as `{key, columns}` per slot
     * (null when unused): the default rule, else the best guess. Every slot
     * is null for a file that stores no embedding.
     * @type {Readonly<Object>|null}
     */
    this._slots = null;

    /**
     * What the file's `obsm` holds when none of it is an embedding
     * (`noEmbeddingDetail`), or null: said beside the view with nothing
     * drawn (`noEmbeddingNotes`).
     * @type {string|null}
     */
    this._noEmbeddingDetail = null;

    /** @type {Object|null} The frozen data-mapping candidate catalog */
    this._candidates = null;
    /** The embedding slots the catalog was assembled with (`initialize`). */
    this._mappingResolution = null;
    /** The catalog completed with each matrix's counts (`completeMappingCandidates`), once asked. */
    this._candidatesCompleted = null;
    /** The probes that completion read (each matrix's counts among them): what a mount keeps of them (`applyMount`). */
    this._countedProbes = null;
    /** The probes of the newest mount (`applyMount`): what a completion that answers after it is assembled from. */
    this._mountedProbes = null;
    /** The obs keys of mounted computed fields, shown beside the file's (`applyMount`). @type {string[]} */
    this._mountedObsKeys = [];
    /**
     * The obs columns Cellucid wrote into the file, read when a launch names
     * the file's columns (`_readWrittenObsKeys`), shown beside them. @type {string[]}
     */
    this._writtenObsKeys = [];

    /**
     * The described `obsm` entries, set before the catalog is assembled so the
     * best guess can load its candidates.
     * @type {ReadonlyArray<Object>|null}
     */
    this._describedObsm = null;

    /**
     * Vector fields: field id -> (bound embedding id -> obsm vector key).
     * @type {Map<string, Map<string, string>>}
     */
    this._vectorBindings = new Map();

    /** @type {boolean} */
    this._directIdentityFinalized = false;

    /** @type {Map<string, Float32Array>} Normalized embeddings per embedding id */
    this._embeddingCache = new Map();

    /** @type {Map<string, Float32Array>} Scaled vector payloads by mapping route */
    this._vectorFieldCache = new Map();

    /**
     * One LRU/byte owner shared by normalized embeddings and vector fields.
     * Buffer reference counts make aliased typed-array views exact.
     */
    this._coordinateCacheLru = new Map();
    this._coordinateBufferRefs = new Map();
    this._coordinateCacheBytes = 0n;
    this._coordinateCachePins = new Map();

    /** @type {Array|null} Obs field metadata (kind, categories, etc.) */
    this._obsFieldsMetadata = null;

    /** @type {Map<string, Object>} Lazy-loaded obs field data */
    this._obsFieldDataCache = new Map();

    /** @type {bigint} Retained bytes owned by the lazy obs field cache */
    this._obsFieldDataCacheBytes = 0n;

    /**
     * The extracted neighbor graph asked for last, by obsp key (null for an
     * absent key). While a view shows its edges or the k-NN tool uses it,
     * it is counted as drawn (`memory-budget.js` `isDrawn`), never evicted;
     * otherwise it is a cached copy like the others.
     * @type {Map<string, Object|null>}
     */
    this._connectivityCache = new Map();

    /** @type {Readonly<Object>|undefined|null} The finalized summary of the graph the file opens with */
    this._connectivitySummary = undefined;

    /**
     * The display transform, bounds and unplaced cells of every embedding
     * read, by embedding id (`EmbeddingPayload`, `embedding-payload.js`).
     * @type {Map<string, {transform: Object, bounds: Object|null, unplacedCount: number, unplacedNames: ReadonlyArray<string>}>}
     */
    this._embeddingInfo = new Map();

    /**
     * The largest vector and the cells without a vector of each cached
     * vector field, by route.
     * @type {Map<string, {maxMagnitude: number, unplacedCount: number, unplacedNames: ReadonlyArray<string>}>}
     */
    this._vectorInfo = new Map();

    /** @type {Map<string, Promise<Float32Array>>} */
    this._embeddingInFlight = new Map();

    /** @type {Map<string, Promise<Object>>} */
    this._obsFieldDataInFlight = new Map();

    /** @type {Map<string, Promise<Float32Array>>} */
    this._vectorFieldInFlight = new Map();

    /** @type {Map<string, Promise<Object|null>>} */
    this._connectivityInFlight = new Map();

    /** @type {Map<string, Promise<Float32Array>>} */
    this._geneExpressionInFlight = new Map();

    /** @type {Map<string, Promise<Float32Array>>} Outlier quantiles by route. */
    this._latentOutlierInFlight = new Map();

    /**
     * Where outlier quantiles come from (stored in the file or computed);
     * set by `initialize()`.
     * @type {OutlierQuantileSource|null}
     */
    this._outliers = null;

    /**
     * Unique gene names by var axis and name source, read once.
     * @type {Map<string, Readonly<Object>>}
     */
    this._geneNamesByRoute = new Map();

    /** @type {number} Invalidates results from asynchronous work after cache lifecycle changes */
    this._lifecycleGeneration = 0;

    /** @type {boolean} Closed adapters cannot start or publish new work */
    this._closed = false;

    // A residency budget: it decides what the caches keep, never what loads.
    // The obs payloads, the coordinates and the graph share it: one
    // `adapterCache` share, counted once.
    const cacheBudgetBytes = options.cacheBudgetBytes ?? null;
    if (
      cacheBudgetBytes !== null && (
        !Number.isSafeInteger(cacheBudgetBytes) ||
        cacheBudgetBytes < 0
      )
    ) {
      throw new ContractError('adapter-cache-budget',
        'AnnData adapter cache budget must be a non-negative safe integer.'
      );
    }
    /** @type {bigint|null} A fixed budget, or null for the `adapterCache` share as it is now */
    this._cacheBudgetBytes = cacheBudgetBytes === null ? null : BigInt(cacheBudgetBytes);
    // The memory ledger counts what the caches keep and trims them when the
    // allowance or the working set changes (`memory-budget.js`).
    this._unregisterResidentHolder = registerResidentHolder('adapterCache', {
      label: 'the dataset\'s cached copies',
      bytes: () => Number(this._cachedBytes()),
      trim: budget => this._trimCaches(BigInt(Math.floor(budget))),
    });
  }

  /** The caches' budget now: a fixed one, or the `adapterCache` share. @private */
  _cacheBudget() {
    return this._cacheBudgetBytes ?? BigInt(residencyBudgetBytes('adapterCache'));
  }

  /** The bytes of the cached graph, unless it is drawn (counted there). @private */
  _cachedGraphBytes() {
    let bytes = 0n;
    for (const graph of this._connectivityCache.values()) {
      if (graph !== null && !isDrawn(graph)) bytes += BigInt(typedArrayBytes(graph));
    }
    return bytes;
  }

  /** What the caches keep: obs payloads, coordinates and a graph no view draws. @private */
  _cachedBytes() {
    return this._obsFieldDataCacheBytes + this._coordinateCacheBytes + this._cachedGraphBytes();
  }

  /**
   * Let cached copies go until the caches keep no more than `target` bytes:
   * the kind `first` names first, each kind least recently used first, then
   * the others (obs payloads, coordinates no caller pins, the graph unless it
   * is drawn). Reads in flight finish and are delivered; what goes is read
   * again from the reader when asked.
   *
   * @param {bigint} target
   * @param {'obs'|'coordinates'|'graph'} [first]
   * @returns {string[]} What was let go, in words
   * @private
   */
  _trimCaches(target, first = 'obs') {
    const released = [];
    const kinds = [first, ...['obs', 'coordinates', 'graph'].filter(kind => kind !== first)];
    for (const kind of kinds) {
      if (this._cachedBytes() <= target) break;
      if (kind === 'obs') {
        let fields = 0;
        for (const key of [...this._obsFieldDataCache.keys()]) {
          if (this._cachedBytes() <= target) break;
          if (this._deleteObsFieldDataCache(key)) fields++;
        }
        if (fields > 0) released.push(`cached copies of ${formatCountOf(fields, 'field')}`);
      } else if (kind === 'coordinates') {
        let coordinates = 0;
        for (const cacheKey of [...this._coordinateCacheLru.keys()]) {
          if (this._cachedBytes() <= target) break;
          if (!this._isCoordinateCacheKeyPinned(cacheKey) && this._deleteCoordinateCacheEntry(cacheKey)) coordinates++;
        }
        if (coordinates > 0) released.push(`cached copies of ${formatCountOf(coordinates, 'embedding')}`);
      } else {
        for (const [key, graph] of [...this._connectivityCache]) {
          if (graph === null || isDrawn(graph)) continue;
          this._connectivityCache.delete(key);
          released.push('a cached copy of the neighbor graph');
        }
      }
    }
    return released;
  }

  /**
   * Capture the active adapter generation before starting asynchronous work.
   * @returns {number}
   * @private
   */
  _captureLifecycleGeneration() {
    if (this._closed) {
      throw Object.assign(new Error(
        'AnnData adapter is closed; reopen the dataset before requesting data'
      ), { code: 'adapter-closed' });
    }
    return this._lifecycleGeneration;
  }

  /**
   * Reject work that completed after its adapter was cleared or closed.
   * @param {number} generation
   * @private
   */
  _assertLifecycleGeneration(generation) {
    if (this._closed || generation !== this._lifecycleGeneration) {
      // Never failed: the work is of a dataset no longer shown (closed), or
      // its caches were given back under it (released: asked again, it works).
      throw cancelled(
        this._closed ? 'closed' : 'released',
        'AnnData adapter dataset changed, was cleared, or was closed while loading; start a new request against the active dataset'
      );
    }
  }

  /**
   * Share one cold computation per public key while preserving lifecycle
   * invalidation and independent later-caller ownership.
   *
   * Settlement cleanup is identity-checked because clearCaches() detaches the
   * stale registry immediately. A later caller may install a new promise for
   * the same key before the earlier promise settles.
   *
   * The operation receives the shared cancellation signal of its callers so a
   * cancelled request stops its work instead of only stopping its wait. A
   * cancelled entry is never joined by a later caller: that caller starts a
   * fresh computation, so canceling one request can never poison the next.
   *
   * @param {Map<any, {cancellation: CoalescedCancellationOwner, promise: Promise<any>}>} registry
   * @param {any} key
   * @param {number} generation
   * @param {(workSignal: AbortSignal) => Promise<any>|any} operation
   * @param {AbortSignal|null} [callerSignal] - Exact owner signal or no owner
   * @returns {Promise<any>}
   * @private
   */
  _coalesceInFlight(
    registry,
    key,
    generation,
    operation,
    callerSignal = null
  ) {
    const existing = registry.get(key);
    let entry = existing;
    if (!entry || entry.cancellation.cancelled) {
      const cancellation = new CoalescedCancellationOwner();
      const pending = Promise.resolve().then(() => {
        this._assertLifecycleGeneration(generation);
        return operation(cancellation.signal);
      });
      entry = { cancellation, promise: pending };
      registry.set(key, entry);

      const removeSettled = () => {
        if (registry.get(key) === entry) {
          registry.delete(key);
        }
      };
      pending.then(removeSettled, removeSettled);
    }

    const release = entry.cancellation.join(callerSignal);
    const settled = entry.promise.then(
      result => {
        release();
        return result;
      },
      error => {
        release();
        throw error;
      }
    );
    if (callerSignal === null) return settled;
    // The caller's own wait ends as soon as its signal aborts; the shared
    // work ends once no caller waits for it.
    return new Promise((resolve, reject) => {
      const abort = () => {
        settled.catch(() => {});
        reject(abortReason(callerSignal));
      };
      if (callerSignal.aborted) {
        abort();
        return;
      }
      const stopWaiting = onAbort(callerSignal, abort);
      settled.then(
        result => {
          stopWaiting();
          resolve(result);
        },
        error => {
          stopWaiting();
          reject(error);
        }
      );
    });
  }

  /**
   * @param {string} embeddingId
   * @returns {string}
   * @private
   */
  _embeddingCoordinateCacheKey(embeddingId) {
    return JSON.stringify(['embedding', embeddingId]);
  }

  /**
   * @param {string} vectorPath - A mapping vector route.
   * @returns {string}
   * @private
   */
  _vectorCoordinateCacheKey(vectorPath) {
    return JSON.stringify(['vector', vectorPath]);
  }

  /**
   * Keep an exact cache entry from being evicted while a public request is
   * constructing or returning it. The captured state identity makes releases
   * from an invalidated generation harmless after clearCaches().
   *
   * @param {string} cacheKey
   * @returns {() => void}
   * @private
   */
  _pinCoordinateCacheKey(cacheKey) {
    let pinState = this._coordinateCachePins.get(cacheKey);
    if (!pinState) {
      pinState = new Set();
      this._coordinateCachePins.set(cacheKey, pinState);
    }
    const token = {};
    pinState.add(token);

    return () => {
      if (this._coordinateCachePins.get(cacheKey) !== pinState) {
        return;
      }
      pinState.delete(token);
      if (pinState.size === 0) {
        this._coordinateCachePins.delete(cacheKey);
      }
    };
  }

  /**
   * @param {string} cacheKey
   * @returns {boolean}
   * @private
   */
  _isCoordinateCacheKeyPinned(cacheKey) {
    return (this._coordinateCachePins.get(cacheKey)?.size || 0) > 0;
  }

  /**
   * @param {Float32Array|ArrayBufferView} value
   * @returns {{ identity: Object, bytes: bigint }}
   * @private
   */
  _describeCoordinateBuffer(value) {
    if (!value || typeof value !== 'object') {
      throw Object.assign(new Error('Coordinate cache result is not a typed buffer.'), { code: 'coordinate-cache-buffer' });
    }
    const backingBuffer = value.buffer;
    const identity = (
      backingBuffer &&
      typeof backingBuffer === 'object'
    ) ? backingBuffer : value;
    const byteLength = Number(
      identity === backingBuffer
        ? backingBuffer.byteLength
        : value.byteLength
    );
    if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
      throw Object.assign(new Error(
        'Coordinate cache result has an invalid retained byte length.'
      ), { code: 'coordinate-cache-length' });
    }
    return { identity, bytes: BigInt(byteLength) };
  }

  /**
   * @param {string} cacheKey
   * @param {Float32Array} [expected]
   * @returns {boolean}
   * @private
   */
  _deleteCoordinateCacheEntry(cacheKey, expected = undefined) {
    const entry = this._coordinateCacheLru.get(cacheKey);
    if (!entry || (expected !== undefined && entry.value !== expected)) {
      return false;
    }
    this._coordinateCacheLru.delete(cacheKey);

    if (entry.kind === 'embedding') {
      if (this._embeddingCache.get(entry.embeddingId) === entry.value) {
        this._embeddingCache.delete(entry.embeddingId);
      }
    } else if (this._vectorFieldCache.get(entry.vectorPath) === entry.value) {
      this._vectorFieldCache.delete(entry.vectorPath);
    }

    const bufferRef =
      this._coordinateBufferRefs.get(entry.bufferIdentity);
    if (bufferRef) {
      bufferRef.references--;
      if (bufferRef.references <= 0) {
        this._coordinateBufferRefs.delete(entry.bufferIdentity);
        this._coordinateCacheBytes -= bufferRef.bytes;
        if (this._coordinateCacheBytes < 0n) {
          this._coordinateCacheBytes = 0n;
        }
      }
    }
    return true;
  }

  /**
   * Refresh one exact entry in the cross-kind LRU.
   *
   * @param {string} cacheKey
   * @param {Float32Array} value
   * @private
   */
  _touchCoordinateCacheEntry(cacheKey, value) {
    const entry = this._coordinateCacheLru.get(cacheKey);
    if (!entry || entry.value !== value) return;
    this._coordinateCacheLru.delete(cacheKey);
    this._coordinateCacheLru.set(cacheKey, entry);
  }

  /**
   * Evict unpinned LRU entries until the requested distinct bytes fit.
   *
   * @param {bigint} additionalBytes
   * @private
   */
  _makeCoordinateCacheRoom(additionalBytes) {
    // The budget decides what is evicted, never what loads: coordinates in
    // use stay pinned, and an entry larger than the budget is still admitted.
    // Coordinates go first, least recently used first, then the other kinds.
    const budget = this._cacheBudget();
    const target = budget > additionalBytes ? budget - additionalBytes : 0n;
    this._trimCaches(target, 'coordinates');
  }

  /**
   * Publish one result into its public cache and the shared byte/LRU owner.
   *
   * @param {Object} options
   * @param {string} options.cacheKey
   * @param {'embedding'|'vector'} options.kind
   * @param {string} options.embeddingId
   * @param {string} [options.vectorPath]
   * @param {Float32Array} options.value
   * @param {string} options.label
   * @private
   */
  _retainCoordinateCacheEntry({
    cacheKey,
    kind,
    embeddingId,
    vectorPath = null,
    value,
    label
  }) {
    const descriptor = this._describeCoordinateBuffer(value);
    const existingRef =
      this._coordinateBufferRefs.get(descriptor.identity);
    const additionalBytes = existingRef ? 0n : descriptor.bytes;
    this._makeCoordinateCacheRoom(additionalBytes);

    this._deleteCoordinateCacheEntry(cacheKey);
    if (kind === 'embedding') {
      this._embeddingCache.set(embeddingId, value);
    } else {
      this._vectorFieldCache.set(vectorPath, value);
    }

    const bufferRef =
      this._coordinateBufferRefs.get(descriptor.identity);
    if (bufferRef) {
      bufferRef.references++;
    } else {
      this._coordinateBufferRefs.set(descriptor.identity, {
        bytes: descriptor.bytes,
        references: 1
      });
      this._coordinateCacheBytes += descriptor.bytes;
    }
    this._coordinateCacheLru.set(cacheKey, {
      bufferIdentity: descriptor.identity,
      cacheKey,
      embeddingId,
      vectorPath,
      kind,
      value
    });
  }

  /**
   * Reset all coordinate-cache ownership after lifecycle invalidation.
   *
   * @private
   */
  _resetCoordinateCacheOwner() {
    this._coordinateCacheLru.clear();
    this._coordinateBufferRefs.clear();
    this._coordinateCachePins.clear();
    this._coordinateCacheBytes = 0n;
  }

  /**
   * The link this file is read over, as its reader last measured it
   * (`AnnDataReaderClient.linkMeasurement()`), or null.
   * @returns {Readonly<Object>|null}
   */
  linkMeasurement() {
    return this._loader?.linkMeasurement?.() ?? null;
  }

  /**
   * The parts the open store lacks, as its reads found them so far
   * (`AnnDataReaderClient.missingParts`), or null.
   * @returns {import('./anndata/missing-parts.js').MissingPartsSaid|null}
   */
  missingParts() {
    return this._loader?.missingParts ?? null;
  }

  /**
   * Ask for the parts the open store is known to lack again, before what was
   * read without them answers for anything (`AnnDataReaderClient.askForMissing`):
   * nothing while none is known to be missing.
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<void>}
   */
  async askForMissing(options) {
    if (this.missingParts() !== null) await this._loader.askForMissing(options);
  }

  /**
   * The open cells genes are read for (`AnnDataReader.geneSample`,
   * `subsample-plan.js` `genes`): `{cells, of, fit}`, or null when a gene is
   * read for every open cell.
   *
   * @returns {Readonly<{cells: number, of: number, fit: Object|null}>|null}
   */
  geneSample() {
    return this._loader?.geneSample ?? null;
  }

  /**
   * The title the file gives itself (`uns['title']`), or null.
   * @returns {string|null}
   */
  getFileTitle() {
    const title = this._metadata?.title;
    return typeof title === 'string' && title.length > 0 ? title : null;
  }

  /**
   * What the file says about itself for Cellucid (`uns['cellucid']`): its
   * stable id, name, description, citation and source, each null when the
   * file does not state it. Available once `initialize()` has resolved.
   *
   * @returns {Readonly<import('./anndata-cellucid-metadata.js').CellucidFileMetadata>}
   */
  getFileMetadata() {
    if (this._fileMetadata === null) {
      throw Object.assign(new Error('AnnData file metadata is read by initialize()'), { code: 'adapter-metadata-before-initialize' });
    }
    return this._fileMetadata;
  }

  /**
   * Read what the dataset is: its metadata, embeddings, fields and mapping
   * candidates, and the embedding the first view draws. The loader describes
   * the file from metadata alone; which embedding each dimension shows is the
   * default rule's, else the best guess, whose candidates must pass the
   * load-time check. `firstView: false`
   * leaves that embedding unread: an opening grown or cut in place
   * (`AnnDataFileSource.reopenCells`) keeps the coordinates on screen and
   * reads only the cells it adds. `signal`: the opening's; aborted, the
   * reads stop where they are (the first view's embedding, the largest).
   *
   * @param {{firstView?: boolean, signal?: AbortSignal|null}} [options]
   */
  async initialize({ firstView: readFirstView = true, signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    try {
      throwIfAborted(signal);
      const metadata = await this._loader.getDatasetMetadata();
      this._assertLifecycleGeneration(generation);
      throwIfAborted(signal);
      const sourceType = this.constructor.sourceType ?? 'anndata';
      const fileMetadata = requireCellucidFileMetadata(metadata?.cellucid ?? null, sourceType);
      let fileDefaults;
      try {
        fileDefaults = requireAnnDataLaunchDefaults(fileMetadata.defaults);
      } catch (error) {
        throw explainedFailure(
          `uns['cellucid']['defaults'] cannot be used: ${error?.message ?? error} ` +
          'Write the file again with cellucid.prepare() in Python or cellucid_prepare() in R.',
          'anndata-defaults-value',
          sourceType,
          { cause: error }
        );
      }
      this._fileMetadata = fileMetadata;
      this._defaults = Object.freeze({ ...fileDefaults, ...this._explicitDefaults });
      this._unmetDefaults = [];
      this._outliers?.close();
      this._outliers = new OutlierQuantileSource({
        loader: this._loader,
        stored: fileMetadata.outlierQuantiles,
        minPoints: this._defaults.centroidMinPoints ?? LATENT_OUTLIER_MIN_POINTS,
      });
      if (!Number.isSafeInteger(this._loader.nObs) || this._loader.nObs < 0) {
        throw Object.assign(new Error('AnnData loader cell count must be a non-negative safe integer'), { code: 'adapter-cell-count' });
      }
      // A file with no cells is the person's data, not a failed read: say so,
      // rather than leaving it to a generic cause ("check your connection").
      if (this._loader.nObs === 0) {
        throw explainedFailure(
          'This AnnData has no cells (n_obs is 0), so there is nothing to plot. ' +
          'Open a file that holds at least one cell.',
          'anndata-no-cells',
          sourceType
        );
      }
      const described = describeAnnDataProbes(metadata?.probes);
      if (described.nObs !== this._loader.nObs) {
        throw Object.assign(new Error(
          'AnnData mapping probes must describe the loader cell axis exactly'
        ), { code: 'adapter-mapping-probes' });
      }
      this._metadata = metadata;
      this._describedObsm = described.obsm;
      this._ruleGraph = defaultGraph(described.obsp.map(item => item.key), { modality: described.defaultModality ?? null });
      // Gene names are not read here: the first view never waits for them.
      const resolution = await this._resolveEmbeddingSlots(described, generation);
      this._slots = Object.freeze({ ...resolution.slots });
      this._noEmbeddingDetail = resolution.detail;

      // The embedding the first view draws is read from here on, beside the
      // field lists: it is what the view waits for, and the largest read of
      // opening. Candidate sources are adopted only after initialize()
      // resolves, so its payload is validated before then: corrupt bytes
      // cannot replace and close a still-working dataset.
      // The opening's signal reaches this read: stopped, the read stops (no other caller waits).
      // A file that stores no embedding opens with nothing drawn: there is no first view to read.
      const firstView = readFirstView && hasEmbedding(this._slots)
        ? this.getEmbeddingForRef(this._slots[openingSlot(this._slots)], { signal })
        : Promise.resolve(null);
      firstView.catch(() => {});

      this._writtenObsKeys = await this._readWrittenObsKeys(signal);
      this._assertLifecycleGeneration(generation);
      await this._computeObsFieldsMetadata(generation);
      this._assertLifecycleGeneration(generation);
      throwIfAborted(signal);
      this._candidates = this._assembleCandidates(described, resolution);
      this._mappingResolution = resolution;
      this._candidatesCompleted = null;
      this._mountedProbes = null;
      await this._computeVectorFieldsMetadata(generation);
      this._assertLifecycleGeneration(generation);
      throwIfAborted(signal);
      await firstView;
      this._assertLifecycleGeneration(generation);
    } catch (error) {
      if (
        !this._closed &&
        generation === this._lifecycleGeneration
      ) {
        this._metadata = null;
        this._fileMetadata = null;
        this._defaults = this._explicitDefaults;
        this._unmetDefaults = [];
        this._slots = null;
        this._noEmbeddingDetail = null;
        this._candidates = null;
        this._mappingResolution = null;
        this._candidatesCompleted = null;
        this._mountedProbes = null;
        this._writtenObsKeys = [];
        this._describedObsm = null;
        this._ruleGraph = null;
        this._vectorBindings.clear();
        this._obsFieldsMetadata = null;
        this.clearCaches();
      }
      throw error;
    }
  }

  /**
   * The candidate catalog, its defaults seeded by the launch defaults: the
   * neighbor graph, expression matrix, gene names and latent space a launch
   * named, each checked against the file (`_named`), become the catalog's initial
   * choices, which the data-mapping panel can still change.
   *
   * @param {ReturnType<typeof describeAnnDataProbes>} described
   * @param {{slots: Object, guessed: string[], rejected: Array<[string, string]>}} resolution
   * @returns {Object}
   * @private
   */
  _assembleCandidates(described, resolution) {
    const chosen = {};
    const choose = (name, value) => { if (value !== undefined) chosen[name] = value; };
    choose('knn', this._named('knn', key => {
      if (key === null) return key;
      const item = described.obsp.find(entry => entry.key === key);
      if (item === undefined) {
        throw unmetDefault('launch-default-knn-missing',
          `defaults.knn names obsp['${key}'], which this file does not have.`,
          `obsp holds: ${formatKeyList(described.obsp.map(entry => entry.key))}.`
        );
      }
      if (!item.usable) throw unmetDefault('launch-default-knn-unusable', `defaults.knn: obsp['${key}'] ${item.reason}.`);
      return key;
    }));
    choose('modality', this._named('modality', modality => {
      const names = modalityNames(described);
      if (names === null) {
        throw unmetDefault('launch-default-modality-single', `defaults.modality names '${modality}', and this file has one feature space.`);
      }
      if (!names.includes(modality)) {
        throw unmetDefault('launch-default-modality-missing',
          `defaults.modality names '${modality}', which this file does not have.`,
          `Its modalities are ${formatKeyList(names)}.`
        );
      }
      return modality;
    }));
    // A multimodal file's expression defaults are its modality's.
    const scope = modalityScope(
      described,
      described.modalities === null ? null : (chosen.modality ?? described.defaultModality)
    ).scope;
    choose('expression', this._named('expression', element => {
      if (element === 'X') {
        if (scope.X === null) throw unmetDefault('launch-default-expression-missing', "defaults.expression names X, which this file does not have.");
        return 'X';
      }
      if (element === 'raw/X') {
        if (scope.raw === null || scope.raw.X === null) {
          throw unmetDefault('launch-default-expression-missing', "defaults.expression names raw.X, which this file does not have.");
        }
        return 'raw';
      }
      const name = element.slice('layers/'.length);
      const layer = scope.layers.find(entry => entry.key === name);
      if (layer === undefined) {
        throw unmetDefault('launch-default-expression-missing',
          `defaults.expression names layers['${name}'], which this file does not have.`,
          `layers holds: ${formatKeyList(scope.layers.map(entry => entry.key))}.`
        );
      }
      if (!layer.usable) throw unmetDefault('launch-default-expression-unusable', `defaults.expression: layers['${name}'] ${layer.reason}.`);
      return `layer:${name}`;
    }));
    choose('latent', this._named('latentKey', key => {
      if (key === null) return key;
      const item = described.obsm.find(entry => entry.key === key);
      if (item === undefined) {
        throw unmetDefault('launch-default-latent-missing', `defaults.latentKey '${key}' was not found in obsm.`);
      }
      const reason = latentCandidateReason(item);
      if (reason !== null) throw unmetDefault('launch-default-latent-unusable', `defaults.latentKey: obsm['${key}'] ${reason}.`);
      return key;
    }));
    const candidates = assembleAnnDataCandidates(described, resolution, chosen);
    const column = this._named('geneIdColumn', column => {
      if (column === null) return column;
      const axisRoute = expressionAxisRoute(candidates, candidates.defaults.expression, candidates.defaults.modality ?? null);
      if (axisRoute === null) {
        throw unmetDefault('launch-default-gene-id-no-matrix', `defaults.geneIdColumn '${column}' names genes, and this file has no expression matrix.`);
      }
      const columns = axisVarColumns(candidates, axisRoute);
      const entry = columns.find(item => item.key === column);
      const axis = geneSlotOfMatrix(matrixRef(candidates.defaults.expression));
      if (entry === undefined) {
        throw unmetDefault('launch-default-gene-id-missing',
          `defaults.geneIdColumn '${column}' not found in ${axis}.`,
          `Available columns: ${formatKeyList(columns.map(item => item.key))}.`
        );
      }
      if (!entry.usable) throw unmetDefault('launch-default-gene-id-unusable', `defaults.geneIdColumn '${column}': ${entry.reason}.`);
      return column;
    }) ?? null;
    return column === null ? candidates : assembleAnnDataCandidates(described, resolution, { ...chosen, geneNames: `column:${column}` });
  }

  /**
   * What `resolve` makes of the default `name`, checked against the file;
   * undefined where none is given. A default the caller of this opening named
   * that the file cannot honour refuses the opening. One the file states
   * about itself (`uns['cellucid']['defaults']`) went stale when another
   * program renamed, dropped or changed what it names: the automatic choice
   * stands in for it, and the dataset's notes say so (`unmetDefaults`).
   *
   * @template T
   * @param {string} name - One of `LAUNCH_DEFAULT_KEYS`
   * @param {(value: any) => T} resolve - Throws an `unmetDefault` where the file cannot honour the value
   * @returns {T|undefined}
   * @private
   */
  _named(name, resolve) {
    if (!Object.hasOwn(this._defaults, name)) return undefined;
    try {
      return resolve(this._defaults[name]);
    } catch (error) {
      if (Object.hasOwn(this._explicitDefaults, name) || error?.what === undefined) throw error;
      const { [name]: _stale, ...others } = this._defaults;
      this._defaults = Object.freeze(others);
      this._unmetDefaults.push(
        `The file names what it opens with, and one of these names no longer fits it: the automatic choice is used instead. ${error.what}`
      );
      return undefined;
    }
  }

  /**
   * The defaults the file states about itself that it no longer holds, a
   * sentence each (`_named`). Available once `initialize()` has resolved.
   * @returns {string[]}
   */
  unmetDefaults() {
    return [...this._unmetDefaults];
  }

  /**
   * The dimension slots a launch named (`embedding1d` ...), checked against
   * the file's metadata: each must exist and be a usable dense array wide
   * enough. Nothing is read here: the slot the first view shows is read (and
   * its values checked) by `initialize()`, each other one when it is first
   * shown, so opening a file never waits for embeddings its first view does
   * not draw.
   *
   * @returns {Object|null} The named slots, or null when none is
   * @private
   */
  _requestedEmbeddingSlots(entries) {
    const requested = {};
    for (const slot of DIMENSION_SLOTS) {
      const name = `embedding${slot}`;
      const ref = this._named(name, ({ key, columns }) => {
        const entry = entries.find(item => item.key === key);
        if (entry === undefined) {
          throw unmetDefault('launch-default-embedding-missing',
            `defaults.${name} names obsm['${key}'], which this file does not have.`,
            `obsm holds: ${formatKeyList(entries.map(item => item.key))}.`
          );
        }
        if (!entry.usable || entry.width === null) {
          throw unmetDefault('launch-default-embedding-unusable', `defaults.${name}: obsm['${key}'] ${entry.reason ?? 'is not a dense array'}.`);
        }
        const dimension = slotDimension(slot);
        try {
          return { key, columns: validateEmbeddingColumns(columns ?? defaultColumns(dimension), { dimension, width: entry.width }) };
        } catch (error) {
          throw unmetDefault('launch-default-embedding-unusable', `defaults.${name} obsm['${key}']: ${error.message}`, null, { cause: error });
        }
      });
      if (ref !== undefined) requested[slot] = ref;
    }
    return Object.keys(requested).length === 0 ? null : requested;
  }

  /**
   * The named slots, and the default rule's choice for every other slot,
   * held to the rule's own checks.
   * @private
   */
  _withDefaultRuleSlots(entries, requested, modality) {
    const slots = defaultEmbeddingSlots(entries, { modality });
    for (const slot of DIMENSION_SLOTS) {
      if (Object.hasOwn(requested, slot)) {
        slots[slot] = requested[slot];
        continue;
      }
      const ref = slots[slot];
      if (ref === null) continue;
      requireSlotEntry(entries.find(item => item.key === ref.key), slot);
    }
    return slots;
  }

  /**
   * Resolve the embedding of every dimension slot. When nothing in `obsm`
   * can be plotted every slot is empty, the file opens with nothing drawn,
   * and `detail` says what `obsm` holds and why each entry was not used
   * (`noEmbeddingDetail`; null when it holds nothing).
   *
   * @param {ReturnType<typeof describeAnnDataProbes>} described
   * @param {number} generation
   * @returns {Promise<{slots: Object, guessed: string[], rejected: Array<[string, string]>, detail: string|null}>}
   * @private
   */
  async _resolveEmbeddingSlots(described, generation) {
    const loadCheck = async (key, columns) => {
      try {
        await this.getEmbeddingForRef({ key, columns });
        return null;
      } catch (error) {
        if (error instanceof EmbeddingLoadError) return error.reason;
        throw error;
      }
    };
    const entries = obsmEntries(described.obsm);
    // Slots a launch named are shown as named; the others follow the default
    // rule, and every slot neither fills is guessed (each width alike).
    const requested = this._requestedEmbeddingSlots(entries);
    const modality = described.defaultModality ?? null;
    // The latent space a launch names, or the file, is not guessed to be an embedding. One the file does not hold rules
    // out nothing, and is refused, or passed over, with the other defaults (`_assembleCandidates`).
    const latentKey = this._defaults.latentKey ?? null;
    const resolution = await resolveEmbeddingSlots(entries, loadCheck, {
      latentKey,
      modality,
      filled: requested === null ? null : this._withDefaultRuleSlots(entries, requested, modality),
    });
    this._assertLifecycleGeneration(generation);
    if (hasEmbedding(resolution.slots)) return { ...resolution, detail: null };
    const rejected = new Map(resolution.rejected);
    const vectorKeys = vectorFieldKeys(described.obsm.map(item => item.key));
    const descriptions = described.obsm.map(item => describeObsmEntry({
      key: item.key,
      storage: item.storage,
      shape: item.shape,
      defect: obsmEntryDefect(item, { latentKey, rejected, vectorKeys }),
    }));
    return { ...resolution, detail: noEmbeddingDetail({ descriptions }) };
  }

  /**
   * What is said beside a view with nothing drawn about the file opened:
   * `hint`, where an embedding of this kind of input is
   * (`views/refusal.js` `embeddingHintOf`, answered with the opening), and
   * `detail`, what its `obsm` holds when none of it is an embedding. Both
   * null for a file that stores an embedding (emptied by its data mapping,
   * its view is empty by choice) and when nothing is known.
   *
   * @returns {{hint: string|null, detail: string|null}}
   */
  noEmbeddingNotes() {
    if (this._slots === null) throw Object.assign(new Error('No dataset is open.'), { code: 'adapter-no-dataset' });
    if (hasEmbedding(this._slots)) return Object.freeze({ hint: null, detail: null });
    return Object.freeze({ hint: this._loader.embeddingHint ?? null, detail: this._noEmbeddingDetail });
  }

  /**
   * Record the vector fields the data-mapping default binds, without loading
   * the vector arrays.
   *
   * The rule is the data-mapping default (`defaultVectorBindings` in
   * `data-mapping.js`): a key `<field>_<basis>` is the vector field
   * `<field>`, bound to every enabled representation of `X_<basis>` that is
   * as wide as it (`velocity_umap` on `X_umap`, `velocity_branches` on
   * `X_branches`).
   *
   * @param {number} [generation]
   * @protected
   */
  async _computeVectorFieldsMetadata(
    generation = this._captureLifecycleGeneration()
  ) {
    this._vectorBindings.clear();
    const bindings = this._candidates.defaults.vectorFields;
    const byField = new Map();
    for (const binding of bindings) {
      const resolved = resolveVectorBinding(this._candidates, binding);
      if (!resolved.ok) {
        throw Object.assign(new Error(`Vector field obsm['${binding.key}'] cannot be drawn: ${resolved.reason}`), { code: 'vector-field-unusable' });
      }
      const fieldId = resolved.fieldId;
      const embeddingId = this._embeddingIdOf(binding.embedding);
      let keys = byField.get(fieldId);
      if (keys === undefined) {
        keys = new Map();
        byField.set(fieldId, keys);
      }
      keys.set(embeddingId, binding.key);
    }
    this._assertLifecycleGeneration(generation);
    for (const fieldId of [...byField.keys()].sort(compareCodePoints)) {
      this._vectorBindings.set(fieldId, byField.get(fieldId));
    }
    this._named('vectorFieldDefault', fieldId => {
      if (fieldId === null) return;
      if (this._vectorBindings.size === 0) {
        throw unmetDefault('launch-default-vector-field-none', 'defaults.vectorFieldDefault was provided but no vector fields exist.');
      }
      if (!this._vectorBindings.has(fieldId)) {
        throw unmetDefault('launch-default-vector-field-missing',
          `defaults.vectorFieldDefault '${fieldId}' is no vector field of this file.`,
          `Its vector fields: ${formatKeyList([...this._vectorBindings.keys()])}.`
        );
      }
    });
  }

  /**
   * The embedding id of one `{key, columns}` reference: the key when the
   * array is read whole, else `key[c0,c1]`.
   *
   * @param {{key: string, columns: ReadonlyArray<number>}} ref
   * @returns {string}
   * @private
   */
  _embeddingIdOf(ref) {
    const item = this._describedObsm?.find(entry => entry.key === ref.key);
    if (item === undefined) {
      throw Object.assign(new RangeError(`obsm['${ref.key}'] does not exist in this file`), { code: 'obsm-missing' });
    }
    return canonicalEmbeddingId(ref.key, ref.columns, { width: obsmWidth(item) });
  }

  /**
   * The data-mapping candidate catalog of this file, which the loaders read
   * at its `candidates` route.
   *
   * @returns {Object}
   */
  getMappingCandidates() {
    if (this._candidates === null) {
      throw Object.assign(new Error('AnnData data-mapping candidates are not initialized'), { code: 'adapter-candidates-uninitialized' });
    }
    return this._candidates;
  }

  /**
   * The candidate catalog completed with what reading a matrix's values
   * tells: whether each expression matrix holds counts (`holdsCounts`, the
   * reader's `probeMapping`). The opening's catalog leaves that unknown, so
   * the first view reads no matrix value -- a served store lays its
   * matrices out in the background, a link pays a request for it; asked
   * once per opening after the first view, it resolves to the catalog
   * rebuilt with the counts, which `getMappingCandidates()` returns from
   * then on (the app adopts it: `state.adoptMappingCandidates`). Nothing
   * chosen changes: a mapping keeps its choices, the catalog only says more
   * of them.
   *
   * @returns {Promise<Object>}
   */
  completeMappingCandidates() {
    if (this._candidates === null) {
      return Promise.reject(Object.assign(new Error('AnnData data-mapping candidates are not initialized'), { code: 'adapter-candidates-uninitialized' }));
    }
    if (this._candidatesCompleted === null) {
      const generation = this._captureLifecycleGeneration();
      const resolution = this._mappingResolution;
      const completed = this._loader.probeMapping().then(probes => {
        this._assertLifecycleGeneration(generation);
        this._countedProbes = probes;
        // A mount since the probe began lists what the probe could not: the catalog is the newest mount's, with the
        // matrices' facts this read told (a mount adds no matrix and changes none).
        const current = this._mountedProbes === null ? probes : withMatrixFacts(this._mountedProbes, probes);
        this._candidates = this._assembleCandidates(describeAnnDataProbes(current), resolution);
        return this._candidates;
      });
      this._candidatesCompleted = completed;
      // A completion that failed (a matrix's first values could not be read)
      // is told to whoever waited for it and kept by no one: the next ask
      // reads again.
      completed.catch(() => {
        if (this._candidatesCompleted === completed) this._candidatesCompleted = null;
      });
    }
    return this._candidatesCompleted;
  }

  /**
   * Compute obs field metadata (to be overridden by subclasses if needed)
   * @protected
   * @returns {Promise<void>}
   */
  async _computeObsFieldsMetadata(
    generation = this._captureLifecycleGeneration()
  ) {
    this._obsFieldsMetadata = null;

    // Opening reads no obs value and no category dictionary: every field is
    // described from its metadata alone, so the first view waits for none of
    // them. A categorical's stored categories (and Scanpy's palette for them)
    // are read when the field is first loaded (`_getOrLoadFieldData`): a
    // dictionary of one category per cell (a barcode stored as a
    // categorical) is megabytes nobody needs until it is shown. A string or
    // boolean column is categorical too; its categories are its distinct
    // values, found when it is first loaded, so one that cannot be a
    // categorical is refused then, never at open.
    this._requireNamedObsKeys();
    const obsFieldsMetadata = await Promise.all(this._shownObsKeys().map(key => this._describeObsField(key, generation)));
    const obsmColumnFields = await this._describeObsmColumnFields(this._loader.obsmFields, new Map(), generation);

    this._assertLifecycleGeneration(generation);
    this._obsFieldsMetadata = [...obsFieldsMetadata, ...obsmColumnFields];
    this._noteObsFields();
  }

  /**
   * The obsm column fields of a listing (the reader's `obsmFields`), in its
   * order, described from metadata alone: the column of an array (or of a
   * sparse matrix) is continuous, as the reader offers only numbers of
   * those (`at`, its place there); a data frame's column is described as an
   * obs column of its kind is. A field `kept` holds (by key) is kept as it
   * is, with what was loaded of it. Nothing is read, and a column of an
   * array asks the reader nothing: an `obsm` of thousands of columns lists
   * in one pass.
   * @private
   *
   * @param {{fields: ReadonlyArray<{key: string, obsm: string, column: number|string, at: number|null}>}} listing
   * @param {ReadonlyMap<string, Object>} kept
   * @param {number} generation
   * @returns {Promise<Object[]>}
   */
  async _describeObsmColumnFields(listing, kept, generation) {
    const described = new Array(listing.fields.length);
    const frames = [];
    listing.fields.forEach(({ key, obsm: element, column, at }, index) => {
      const obsm = { key: element, column };
      if (kept.has(key)) described[index] = kept.get(key);
      else if (at !== null) described[index] = { key, kind: 'continuous', min: null, max: null, obsm };
      else frames.push(this._describeObsField(key, generation, obsm).then(field => { described[index] = field; }));
    });
    await Promise.all(frames);
    return described;
  }

  /**
   * One obs field described from its metadata alone (`_computeObsFieldsMetadata`):
   * a column of `obs`, or (`obsm`) the column of an `obsm` element it is.
   * @private
   */
  async _describeObsField(key, generation, obsm = null) {
    const fieldInfo = await this._loader.getObsFieldKind(key);
    this._assertLifecycleGeneration(generation);
    if (fieldInfo.dtype === 'categorical') {
      return {
        key,
        obsm,
        kind: 'category',
        categories: null,
        // How many there are is metadata, known without reading them.
        categoryCount: fieldInfo.categoryCount,
        ordered: fieldInfo.ordered,
        // Scanpy's `uns['<key>_colors']`, read with the categories.
        palette: null,
        _dictionaryOnLoad: true,
      };
    }
    if (fieldInfo.dtype === 'float' || fieldInfo.dtype === 'int' || fieldInfo.dtype === 'uint') {
      return { key, obsm, kind: 'continuous', min: null, max: null };
    }
    if (fieldInfo.dtype === 'string' || fieldInfo.dtype === 'bool' || fieldInfo.dtype === 'labels') {
      // A text or boolean column's categories, or integer labels' (a Loom
      // clustering), are found by reading it (the reader worker codes it,
      // `discovered-categories.js`): its labels in label order, each in
      // the color its label names.
      return { key, obsm, kind: 'category', categories: null, categorySlots: null, palette: null, _needsCodeComputation: true };
    }
    throw Object.assign(new Error(`Observation field '${key}' has unsupported dtype '${fieldInfo.dtype}'`), { code: 'obs-field-dtype' });
  }

  /**
   * The dataset metadata's list of obs fields and their counts by kind, from
   * the fields' metadata: the columns of `obs` alone. An obsm column field
   * is a reading of an element, and mounting a result must not change what
   * the dataset says it is.
   * @private
   */
  _noteObsFields() {
    const obsFieldsMetadata = this._obsFieldsMetadata.filter(field => field.obsm === null);
    this._metadata.obs_fields = obsFieldsMetadata.map(f => ({
      key: f.key,
      kind: f.kind,
      n_categories: f.kind === 'category' ? knownCategoryCount(f) : undefined,
      ...(typeof f.ordered === 'boolean'
        ? { ordered: f.ordered }
        : {}),
    }));

    const nCategorical = obsFieldsMetadata.filter(f => f.kind === 'category').length;
    const nContinuous = obsFieldsMetadata.filter(f => f.kind === 'continuous').length;
    this._metadata.stats.n_categorical_fields = nCategorical;
    this._metadata.stats.n_continuous_fields = nContinuous;
    this._metadata.stats.n_obs_fields = obsFieldsMetadata.length;
  }

  /**
   * The obs fields as the dataset's identity lists them (`validateDatasetIdentity`):
   * each column of `obs` in the field list by its key and kind, a
   * categorical one with its count of categories. The obsm column fields are
   * not the dataset's identity (`_noteObsFields`).
   * @private
   */
  _identityObsFields() {
    return this.getObsFields().fields.filter(field => field.obsm === null).map(field => (
      field.kind === 'continuous'
        ? { key: field.key, kind: 'continuous' }
        : {
            key: field.key,
            kind: 'category',
            n_categories: field.categoryCount,
          }
    ));
  }

  /**
   * The obs columns shown, in order: every column; or, where a launch names
   * the file's columns (`defaults.obsKeys`), those, then in the file's order
   * each column Cellucid wrote into it (`_writtenObsKeys`) and each computed
   * column mounted since (`_mountedObsKeys`): a launch chooses among the
   * file's columns, never hides the person's work. A named column the file
   * lacks is met at the opening (`_requireNamedObsKeys`); one an in-place save
   * removed since is no longer shown.
   *
   * @returns {string[]}
   * @private
   */
  _shownObsKeys() {
    const available = this._loader.obsKeys;
    if (!Object.hasOwn(this._defaults, 'obsKeys')) return available;
    const held = new Set(available);
    const named = this._defaults.obsKeys.filter(key => held.has(key));
    const shown = new Set(named);
    const beside = new Set([...this._writtenObsKeys, ...this._mountedObsKeys]);
    return [...named, ...available.filter(key => beside.has(key) && !shown.has(key))];
  }

  /**
   * Hold the obs columns named (`defaults.obsKeys`) to those the file has
   * (`_named`): the file's own list, once a column it names is gone, chooses
   * nothing, so the column's new name is among those shown. @private
   */
  _requireNamedObsKeys() {
    this._named('obsKeys', keys => {
      const available = this._loader.obsKeys;
      const held = new Set(available);
      const missing = keys.filter(key => !held.has(key));
      if (missing.length > 0) {
        throw unmetDefault('launch-default-obs-keys-missing',
          `defaults.obsKeys contain columns not in obs: ${formatKeyList(missing)}.`,
          `Available columns: ${formatKeyList(available)}.`
        );
      }
    });
  }

  /**
   * The obs columns Cellucid wrote into the file (`writtenObsKeys`, the
   * reader's), read only where a launch names the file's columns: every
   * column is shown otherwise, and nothing need be read. @private
   *
   * @param {AbortSignal|null} signal
   * @returns {Promise<string[]>}
   */
  async _readWrittenObsKeys(signal) {
    if (!Object.hasOwn(this._defaults, 'obsKeys')) return [];
    return this._loader.writtenObsKeys({ signal });
  }

  /**
   * Make the continuous field `meta` a text column: an integer column whose
   * first load found identifiers past 2^53 (`readExactIntegers`), coded from
   * now on as a text column is, with `note` saying why. The dataset's field
   * counts follow. @private
   */
  _adoptTextColumn(meta, note) {
    meta.kind = 'category';
    delete meta.min;
    delete meta.max;
    meta.categories = null;
    meta.categorySlots = null;
    meta.palette = null;
    meta._needsCodeComputation = true;
    meta.asText = note;
    const listed = this._metadata?.obs_fields?.find(field => field.key === meta.key);
    if (listed !== undefined) {
      listed.kind = 'category';
      listed.n_categories = null;
    }
    if (this._metadata?.stats) {
      const obs = this._obsFieldsMetadata.filter(field => field.obsm === null);
      this._metadata.stats.n_categorical_fields = obs.filter(field => field.kind === 'category').length;
      this._metadata.stats.n_continuous_fields = obs.filter(field => field.kind === 'continuous').length;
    }
  }

  /**
   * Adopt the categories a text or boolean column was coded under in the
   * reader worker (`codeDiscoveredColumn`): the first ones, or more of them
   * (every earlier one kept, in label order), each with the color its label
   * names (`categoryNameSlots`: a label shown keeps its color). @private
   *
   * @param {Object} meta - The field's metadata
   * @param {ReadonlyArray<string|boolean>} categories
   * @param {string} key
   */
  _adoptDiscoveredCategories(meta, categories, key) {
    validateCellucidCategories(categories, key);
    const known = meta.categories;
    if (known !== null && known.length === categories.length && known.every((label, i) => label === categories[i])) return;
    const previous = new Map();
    if (known !== null) {
      const kept = new Set(categories);
      known.forEach((label, i) => {
        if (!kept.has(label)) {
          throw Object.assign(new Error(`Observation field '${key}' was coded without its category ${JSON.stringify(label)}`), { code: 'categorical-code-without-category' });
        }
        previous.set(label, meta.categorySlots[i]);
      });
    }
    const slots = categoryNameSlots(categories, previous);
    meta.categories = Object.freeze([...categories]);
    meta.categorySlots = slots;
    meta.palette = paletteOfSlots(slots);
  }

  /**
   * Adopt the categories a categorical with more categories than open cells
   * was coded by in the reader (`AnnDataReader._readPresentCategorical`):
   * the ones its open cells hold, in stored order, every one found before
   * kept, each in the color it has with every category open
   * (`presentCategoryPalette`). Its stored dictionary's size stays
   * `categoryCount`. @private
   *
   * @param {Object} meta - The field's metadata
   * @param {{categories: ReadonlyArray<string|number|boolean>, present: {count: number, stored: Uint32Array, colors: ReadonlyArray<string>|null}}} field
   * @param {string} key
   */
  _adoptPresentCategories(meta, field, key) {
    const { categories, present } = field;
    validateCellucidCategories(categories, key);
    if (!(present?.stored instanceof Uint32Array) || present.stored.length !== categories.length ||
        !Number.isSafeInteger(present.count) || present.count < categories.length) {
      throw Object.assign(new Error(`Categorical observation field '${key}' arrived without the stored place of each of its categories`), { code: 'categorical-stored-places' });
    }
    meta._presentCategories = true;
    meta._dictionaryOnLoad = false;
    meta.categoryCount = present.count;
    const known = meta.categories;
    const same = Array.isArray(known) && known.length === categories.length && known.every((label, i) => label === categories[i]);
    if (!same && Array.isArray(known)) {
      const kept = new Set(categories);
      for (const label of known) {
        if (!kept.has(label)) throw Object.assign(new Error(`Observation field '${key}' was coded without its category ${JSON.stringify(label)}`), { code: 'categorical-code-without-category' });
      }
    }
    if (!same) meta.categories = Object.freeze([...categories]);
    if (!same || !Array.isArray(meta.palette) || meta.palette.length !== categories.length) {
      meta.palette = presentCategoryPalette(present.colors, present.stored);
    }
  }

  /**
   * Release a loader-owned observation payload only if it is still the exact
   * value returned to this operation.
   *
   * @param {string} key
   * @param {Object|null} field
   * @private
   */
  _releaseLoaderObsField(key, field) {
    if (!field) return;
    this._loader.releaseObsField?.(key, field);
  }

  /**
   * Estimate bytes uniquely retained by one lazy observation result (its
   * per-cell array; category dictionaries are shared with the metadata).
   *
   * @param {Object} result
   * @returns {bigint}
   * @private
   */
  _estimateObsFieldDataBytes(result) {
    const values = result?.kind === 'category'
      ? result.codes
      : result?.values;
    if (!values) return 0n;
    if (Number.isSafeInteger(values.byteLength)) {
      return BigInt(values.byteLength);
    }
    const length = Number(values.length);
    if (!Number.isSafeInteger(length) || length < 0) {
      throw Object.assign(new Error('Observation field has an invalid retained length'), { code: 'obs-field-retained-length' });
    }
    return BigInt(length) * JS_ARRAY_ELEMENT_BYTES;
  }

  /**
   * Remove one exact cache entry and its accounting. Identity checking keeps
   * an older operation from evicting a newer independent result.
   *
   * @param {string} key
   * @param {Object} [expected]
   * @private
   */
  _deleteObsFieldDataCache(key, expected = undefined) {
    const cached = this._obsFieldDataCache.get(key);
    if (expected !== undefined && cached !== expected) return false;
    if (cached === undefined && !this._obsFieldDataCache.has(key)) {
      return false;
    }
    this._obsFieldDataCache.delete(key);
    this._obsFieldDataCacheBytes -=
      this._estimateObsFieldDataBytes(cached);
    if (this._obsFieldDataCacheBytes < 0n) {
      this._obsFieldDataCacheBytes = 0n;
    }
    return true;
  }

  /**
   * Retain one lazy result, evicting least-recently-used entries (Map
   * iteration order) while the cache is over its residency budget.
   *
   * @param {string} key
   * @param {Object} result
   * @private
   */
  _cacheObsFieldData(key, result) {
    const resultBytes = this._estimateObsFieldDataBytes(result);

    this._deleteObsFieldDataCache(key);
    // Obs payloads go first, least recently used first, then the other
    // kinds; an entry larger than the budget is still admitted.
    const budget = this._cacheBudget();
    this._trimCaches(budget > resultBytes ? budget - resultBytes : 0n, 'obs');

    this._obsFieldDataCache.set(key, result);
    this._obsFieldDataCacheBytes += resultBytes;
  }

  /**
   * Get or compute full field data (lazy loading)
   * @param {string} key - Field name
   * @param {AbortSignal|null} [signal] - Cancels the read
   * @returns {Promise<Object>}
   * @protected
   */
  async _getOrLoadFieldData(key, signal = null) {
    const generation = this._captureLifecycleGeneration();
    if (this._obsFieldDataCache.has(key)) {
      const cached = this._obsFieldDataCache.get(key);
      // Refresh least-recently-used order without changing byte ownership.
      this._obsFieldDataCache.delete(key);
      this._obsFieldDataCache.set(key, cached);
      return cached;
    }

    const meta = this._obsFieldsMetadata.find(f => f.key === key);
    if (!meta) {
      throw Object.assign(new Error(`Obs field '${key}' not found`), { code: 'obs-field-not-found' });
    }

    // A stored category dictionary is read with the field's first load, with
    // the palette Scanpy wrote for it (`uns['<key>_colors']`), and kept for
    // the life of the dataset.
    if (meta._dictionaryOnLoad === true) {
      const fieldInfo = await this._loader.getObsFieldInfo(key);
      this._assertLifecycleGeneration(generation);
      if (meta._dictionaryOnLoad === true) {
        if (fieldInfo.present === true) {
          // More categories than open cells: coded by the ones its open
          // cells hold, found with its codes (`_adoptPresentCategories`).
          meta._presentCategories = true;
          meta.categoryCount = fieldInfo.categoryCount;
        } else {
          validateCellucidCategories(fieldInfo.categories, key);
          meta.categories = fieldInfo.categories;
          meta.palette = scanpyCategoryPalette(fieldInfo.colors, fieldInfo.categories.length);
        }
        meta._dictionaryOnLoad = false;
      }
    }

    if (
      meta.kind === 'category' &&
      !meta._needsCodeComputation &&
      meta._presentCategories !== true &&
      Array.isArray(meta.categories)
    ) {
      this._loader.seedObsFieldCategories?.(
        key,
        meta.categories,
        meta.ordered
      );
    }
    const field = await this._loader.getObsField(key, {
      signal,
      // A text or boolean column is coded under the categories already found.
      ...(meta._needsCodeComputation ? { categories: meta.categories } : {}),
      // Identifiers past 2^53 found once are text on every later read.
      ...(typeof meta.asText === 'string' ? { integers: 'text' } : {}),
    });
    try {
      this._assertLifecycleGeneration(generation);
      // The read had the column's result made, and the mount of what was made described the column anew
      // (`applyMount`): other code may give other categories. It is read by what it is now; the loader holds the
      // values until this read lets them go.
      if (this._obsFieldsMetadata.find(described => described.key === key) !== meta) return await this._getOrLoadFieldData(key, signal);
      // An integer column listed as numbers whose values are identifiers
      // past 2^53 (`readExactIntegers`) arrives as text: it is a text column
      // from now on.
      if (meta.kind === 'continuous' && field.dtype === 'categorical' && typeof field.asText === 'string') {
        this._adoptTextColumn(meta, field.asText);
      }
      let result;

      if (meta.kind === 'continuous') {
        const values = field.values;
        let min = Infinity, max = -Infinity;

        const len = values.length;
        for (let i = 0; i < len; i++) {
          const v = values[i];
          if (Number.isFinite(v)) {
            if (v < min) min = v;
            if (v > max) max = v;
          }
        }

        // A column with no value among the open cells (a score computed for
        // one batch only, read on a subsample of the others) loads: every
        // cell is drawn as missing, and the legend says so.
        meta.min = min === Infinity ? null : min;
        meta.max = max === -Infinity ? null : max;

        result = {
          kind: 'continuous',
          // Float32, or float64 for an integer column float32 cannot hold
          // exactly (`readContinuous`): kept as read, never rounded.
          values: isContinuousValues(values) ? values : copyTypedArray(Float32Array, values, `Observation field '${key}'`),
          min: meta.min,
          max: meta.max,
        };
      } else {
        // Categorical
        let codes, categories;
        if (field.dtype !== 'categorical' || !field.codes || (field.discovered === true) !== (meta._needsCodeComputation === true) ||
            (field.present !== undefined) !== (meta._presentCategories === true)) {
          throw Object.assign(new Error(
            `Categorical observation field '${key}' no longer matches its ` +
            'adopted categorical storage'
          ), { code: 'categorical-storage-mismatch' });
        }
        if (meta._presentCategories === true) {
          // Coded by the categories its open cells hold, in stored order:
          // every one found before kept (`_adoptPresentCategories`).
          this._adoptPresentCategories(meta, field, key);
          codes = field.codes;
          categories = meta.categories;
          const { TypedArrayClass } = getCellucidCategoryStorage(categories, key);
          if (!(codes instanceof TypedArrayClass) || codes.length !== this._loader.nObs) {
            throw Object.assign(new Error(
              `Categorical observation field '${key}' must arrive as narrowed codes, one per cell`
            ), { code: 'categorical-narrowed-codes' });
          }
        } else if (!meta._needsCodeComputation) {
          validateCellucidCategories(field.categories, key);
          if (
            field.categories.length !== meta.categories.length ||
            field.categories.some(
              (category, index) => category !== meta.categories[index]
            )
          ) {
            throw Object.assign(new Error(
              `Categorical observation field '${key}' changed its category ` +
              'dictionary after metadata adoption'
            ), { code: 'categorical-dictionary-changed' });
          }
          // Narrowed by the reader worker (`narrowCategoricalCodes`).
          codes = field.codes;
          categories = meta.categories;
          const { TypedArrayClass } = getCellucidCategoryStorage(categories, key);
          if (!(codes instanceof TypedArrayClass) || codes.length !== this._loader.nObs) {
            throw Object.assign(new Error(
              `Categorical observation field '${key}' must arrive as narrowed codes, one per cell`
            ), { code: 'categorical-narrowed-codes' });
          }
        } else {
          // A text or boolean column, coded in the reader worker under the
          // categories found before and any these cells add: kept for the
          // life of the dataset, so every later load codes it the same way.
          this._adoptDiscoveredCategories(meta, field.categories, key);
          codes = field.codes;
          categories = meta.categories;
          const { TypedArrayClass } = getCellucidCategoryStorage(categories, key);
          if (!(codes instanceof TypedArrayClass) || codes.length !== this._loader.nObs) {
            throw Object.assign(new Error(
              `Categorical observation field '${key}' must arrive as narrowed codes, one per cell`
            ), { code: 'categorical-narrowed-codes' });
          }
        }

        result = {
          kind: 'category',
          categories,
          codes,
          ...(typeof meta.asText === 'string' ? { asText: meta.asText } : {}),
          ...(meta._presentCategories === true ? { storedCategoryCount: meta.categoryCount } : {}),
          ...(typeof field.ordered === 'boolean'
            ? { ordered: field.ordered }
            : {}),
        };
      }

      this._cacheObsFieldData(key, result);
      return result;
    } finally {
      this._releaseLoaderObsField(key, field);
    }
  }

  /**
   * Get dataset metadata
   * @returns {Object}
   */
  getMetadata() {
    return this._metadata;
  }

  /**
   * Return the immutable connectivity summary owned by finalized identity
   * validation. This method never reads or populates the edge cache.
   *
   * @returns {Readonly<Object>|null}
   */
  getConnectivitySummary() {
    if (
      !this._directIdentityFinalized ||
      this._connectivitySummary === undefined
    ) {
      throw Object.assign(new Error(
        'Direct AnnData connectivity metadata is not finalized'
      ), { code: 'connectivity-not-finalized' });
    }
    return this._connectivitySummary;
  }

  /**
   * Build and validate the one public direct-AnnData dataset identity.
   * Loader-only obsm resolution remains private to this adapter.
   *
   * What the file says about itself (`uns['cellucid']`, `getFileMetadata()`)
   * is the identity, over what the caller offers: its description, citation
   * and source name and address replace the caller's. Its name replaces the
   * caller's when `preferFileName` is set (a file opened by its user, from
   * disk or a link), else the caller's name stands (a server that names the
   * dataset); with no `uns['cellucid']['name']`, `uns['title']` is the
   * file's name, as CELLxGENE writes it.
   *
   * @param {Object} descriptor
   * @param {string} descriptor.id - The dataset id the source serves it under
   * @param {string} descriptor.name - The caller's name for it
   * @param {boolean} descriptor.preferFileName - The file's own name wins
   * @param {string} descriptor.description - The caller's description
   * @param {{name: string, url?: string, filename?: string, citation?: string}} descriptor.source
   *   Where the caller read it from; `citation` is the citation a provider
   *   gives (a repository record's)
   * @returns {Promise<Object>}
   */
  async finalizeDirectIdentity({
    id,
    name,
    preferFileName,
    description,
    source,
  }) {
    const generation = this._captureLifecycleGeneration();
    if (this._directIdentityFinalized) {
      throw Object.assign(new Error(
        'Direct AnnData identity is already finalized for this adapter'
      ), { code: 'identity-finalized-twice' });
    }
    if (
      typeof id !== 'string' ||
      id.length === 0 ||
      typeof name !== 'string' ||
      name.length === 0 ||
      typeof preferFileName !== 'boolean' ||
      typeof description !== 'string' ||
      !source ||
      typeof source !== 'object' ||
      Array.isArray(source)
    ) {
      throw new ContractError('identity-descriptor-incomplete',
        'Direct AnnData identity descriptor is incomplete'
      );
    }
    const file = this.getFileMetadata();
    const shownName = (preferFileName ? file.name ?? this.getFileTitle() : null) ?? name;
    const { citation: providerCitation, ...readFrom } = source;
    const identitySource = {
      ...readFrom,
      ...(file.source === null
        ? {}
        : { name: file.source.name, ...(file.source.url === null ? {} : { url: file.source.url }) }),
    };
    const citation = file.citation !== null
      ? { text: file.citation.text, ...(file.citation.url === null ? {} : { url: file.citation.url }) }
      : typeof providerCitation === 'string' && providerCitation.length > 0
        ? { text: providerCitation }
        : null;

    if (this._slots === null) {
      throw Object.assign(new Error('Direct AnnData embeddings are not resolved'), { code: 'embeddings-unresolved' });
    }
    const resolved = [];
    for (const slot of DIMENSION_SLOTS) {
      const ref = this._slots[slot];
      if (ref === null) continue;
      resolved.push({
        id: this._embeddingIdOf(ref),
        dimension: ref.columns.length,
        key: ref.key,
        columns: [...ref.columns],
      });
    }
    // No embedding resolved: the identity's record is empty
    // (`{items: {}, defaults: {}, default_dimension: null}`), and the
    // dataset opens with nothing drawn.
    resolved.sort((left, right) =>
      left.dimension - right.dimension || compareCodePoints(left.id, right.id)
    );
    const items = {};
    const defaults = {};
    for (const embedding of resolved) {
      items[embedding.id] = {
        label: embedding.id,
        dimension: embedding.dimension,
        path: mappingEmbeddingPath(obsmIndexOf(this._candidates, embedding.key), embedding.columns),
        source: { key: embedding.key, columns: [...embedding.columns] },
      };
      defaults[dimensionSlot(embedding.dimension)] = embedding.id;
    }

    // Whether the default graph exists is known from the file's metadata;
    // its edges are read (and counted) only when something shows or uses
    // them. Counting them here would read the whole graph -- often the
    // largest array in the file -- on every open.
    const graphKey = this._defaultGraphKey();
    const hasConnectivity = graphKey !== null && await this._loader.hasConnectivities(graphKey);
    this._assertLifecycleGeneration(generation);
    const connectivitySummary = hasConnectivity
      ? { n_cells: this._loader.nObs, n_edges: null, max_neighbors: null }
      : null;
    validateConnectivitySummary(connectivitySummary);
    // The gene count of the gene list the file opens with (raw.X has its
    // own), from metadata: no gene name is read before the first view.
    const mappingDefaults = this._candidates.defaults;
    const geneAxisRoute = mappingDefaults.expression === null
      ? null
      : expressionAxisRoute(this._candidates, mappingDefaults.expression, mappingDefaults.modality ?? null);
    const geneCount = geneAxisRoute === null ? 0 : axisGeneCount(this._candidates, geneAxisRoute);
    const obsFields = this._identityObsFields();

    const identity = {
      id,
      name: shownName,
      description: file.description ?? description,
      stats: {
        n_cells: this._loader.nObs,
        n_genes: geneCount,
        n_obs_fields: obsFields.length,
        n_categorical_fields: obsFields.filter(
          field => field.kind === 'category'
        ).length,
        n_continuous_fields: obsFields.filter(
          field => field.kind === 'continuous'
        ).length,
        has_connectivity: hasConnectivity,
        n_edges: null,
      },
      embeddings: {
        default_dimension: hasEmbedding(this._slots) ? slotDimension(openingSlot(this._slots)) : null,
        defaults,
        items,
      },
      obs_fields: obsFields,
      source: identitySource,
      ...(citation === null ? {} : { citation }),
      ...(this._defaults.vectorFieldDefault == null
        ? {}
        : { vector_field_default: this._defaults.vectorFieldDefault }),
    };
    validateDatasetIdentity(identity, id, 'direct-anndata');
    this._assertLifecycleGeneration(generation);
    this._connectivitySummary = connectivitySummary === null
      ? null
      : Object.freeze(connectivitySummary);
    this._metadata = identity;
    this._directIdentityFinalized = true;
    return identity;
  }

  /**
   * The display coordinates of one embedding, by its route under the
   * dataset base: `obsm/{i}/{cols}` names `obsm` entry `i` of the candidate
   * catalog read at `cols`.
   *
   * The reader worker checked and normalized them (`embedding-payload.js`);
   * `transform` is their display transform (of normalized coordinates, the
   * center and scale they were normalized by) and `bounds` their per-axis bounds, so the page neither
   * normalizes nor scans them again. A cell the embedding does not place
   * (a NaN or infinite row) has NaN coordinates; `unplacedCount` counts
   * those cells and `unplacedNames` names the first of them.
   *
   * The caller owns the returned positions, exactly as it owns a fetched
   * payload: the adapter hands over its cached array and drops its own
   * reference, so an eviction by the caller frees the memory instead of
   * leaving it held here.
   *
   * @param {string} path
   * @param {number} dimension - The dimension the caller's layout declares.
   * @param {{signal?: AbortSignal|null}} [options] - Ends this caller's
   *   wait; the read stops once no caller still waits for it.
   * @returns {Promise<import('./embedding-payload.js').EmbeddingPayload>}
   */
  async getEmbeddingPayload(path, dimension, { signal = null } = {}) {
    const route = parseMappingEmbeddingPath(path);
    const item = route === null ? undefined : this._candidates?.obsm[route.obsmIndex];
    if (item === undefined) {
      throw Object.assign(new RangeError(`This dataset has no embedding '${path}'.`), { code: 'embedding-missing' });
    }
    const ref = { key: item.key, columns: route.columns };
    if (ref.columns.length !== dimension) {
      throw Object.assign(new RangeError(
        `Embedding payload '${path}' holds ${ref.columns.length}D coordinates, not ${dimension}D.`
      ), { code: 'embedding-dimension' });
    }
    const embedding = await this.getEmbeddingForRef(ref, { signal });
    const { embeddingId } = this._resolveEmbeddingRef(ref);
    const { transform, bounds, unplacedCount, unplacedNames } = this._embeddingInfo.get(embeddingId);
    if (this._deleteCoordinateCacheEntry(this._embeddingCoordinateCacheKey(embeddingId), embedding)) {
      return { positions: embedding, transform, bounds, unplacedCount, unplacedNames };
    }
    // Another caller of the same computation was handed the cached array
    // first. Every caller sharing one computation resumes in the same turn,
    // before any of them can write to it, so this copy is still the payload.
    return { positions: copyLargeArray(embedding), transform, bounds, unplacedCount, unplacedNames };
  }

  /** What the person set of this dataset's tissues (`tissue.js` `TissueSettings`). */
  get tissueSettings() {
    return this._tissueSettings;
  }

  /**
   * How the columns of an `obsm` array are shown as a tissue (`tissue.js`
   * `tissueOf`), or null when they are not one.
   *
   * @param {{key: string, columns: ReadonlyArray<number>}} ref
   * @returns {{y: 'down'|'up', micrometers: number|null}|null}
   */
  tissueOf({ key, columns }) {
    const width = this.tissueArrayWidth(key);
    return width === null ? null : tissueOf({ key, width, dimension: columns.length }, this._tissueSettings.arrays, this._tissue.micrometers);
  }

  /**
   * The number of columns of an `obsm` array of coordinates, which can be a
   * tissue from two on; null for a key that names none.
   *
   * @param {string} key
   * @returns {number|null}
   */
  tissueArrayWidth(key) {
    const item = this._describedObsm?.find(entry => entry.key === key) ?? null;
    return item === null ? null : obsmWidth(item);
  }

  /**
   * Take these settings of the tissues in place of the ones held, and let go
   * of the coordinates and vectors read of an array whose way up they change.
   *
   * @param {import('./tissue.js').TissueSettings} settings
   * @returns {string[]} the keys of the arrays shown the other way up now
   */
  setTissueSettings(settings) {
    const next = requireTissueSettings(settings);
    const obsm = this._describedObsm ?? [];
    const wayUp = () => obsm.map(({ key }) => this._isTurned({ key, columns: [0, 1] }));
    const before = wayUp();
    this._tissueSettings = next;
    const after = wayUp();
    const turned = obsm.filter((_, index) => before[index] !== after[index]).map(({ key }) => key);
    this._dropCoordinatesOf(new Set(turned));
    return turned;
  }

  /** Whether there is anything `readTissue` would still read for `obsm[key]`. */
  tissueKnown(key) {
    return this._tissueRead !== null && (sectionsOf(key) === null || this._laidSections.has(key));
  }

  /**
   * Read what the file says of its tissue: how long a unit is, which
   * `tissueOf` answers with from then on, and which images its sections have;
   * and, of an array that lays sections side by side, where each is. A few
   * small values and no pixel, read once and only for a tissue that is shown,
   * so no opening waits for them.
   *
   * @param {string} key - of the `obsm` array shown
   * @returns {Promise<void>}
   */
  async readTissue(key) {
    this._tissueRead ??= this._loader.readTissue().then(
      tissue => { this._tissue = tissue; },
      error => {
        this._tissueRead = null;
        throw error;
      }
    );
    await this._tissueRead;
    if (sectionsOf(key) === null || this._laidSections.has(key)) return;
    // An array replaced meanwhile has other sections: its own reading is asked for anew.
    const generation = this._laidGeneration;
    const record = await this._loader.readUns([key]);
    if (generation === this._laidGeneration) this._laidSections.set(key, laidSectionsOf(record));
  }

  /** How many units of `obsm[key]` a spot is wide, where the file says it (`tissue.js` `spotWidth`), else null. @param {string} key @returns {number|null} */
  tissueSpotOf(key) {
    return isInImageUnits(key) ? this._tissue.spot : null;
  }

  /**
   * What is known of the images under the cells of `obsm[key]`: `stored`,
   * how many sections of the file have one that can lie there, and `under`,
   * those that do (`tissue.js` `imagesUnder`), each with its stored sizes,
   * from the coarsest, where its first pixel's corner lies, and how many units of the tissue one down the image is.
   *
   * @param {string} key
   * @returns {{stored: number, under: Array<{levels: ReadonlyArray<import('./tissue.js').ReadableImage>, corner: [number, number], stretch: number}>}}
   */
  tissueImagesOf(key) {
    const { sections } = this._tissue;
    return {
      stored: sectionsWithImages(key, sections).length,
      under: imagesUnder(key, sections, this._laidSections.get(key) ?? null).map(({ section, corner }) => ({ levels: this._levelsOf(section), corner, stretch: section.stretch })),
    };
  }

  /** The sizes a section's image is drawn from (`imageLevels`): the same objects every time, by which the viewer keeps what it read. @private */
  _levelsOf(section) {
    let levels = this._imageLevels.get(section);
    if (levels === undefined) {
      const { name, modality, images } = section;
      levels = Object.freeze(imageLevels(images).map(image => Object.freeze({
        ...image,
        read: (window, options) => this._loader.readTissueImage({ section: name, modality, name: image.name, reduce: image.reduce }, window, options),
      })));
      this._imageLevels.set(section, levels);
    }
    return levels;
  }

  /** Whether an embedding is shown half a turn about x (`display-transform.js`): a tissue whose y grows downwards. @private */
  _isTurned(ref) {
    return this.tissueOf(ref)?.y === 'down';
  }

  /** What was read is of this dataset, and of the way up its array is shown now. @private */
  _assertFrame(ref, turned, generation) {
    this._assertLifecycleGeneration(generation);
    if (this._isTurned(ref) !== turned) throw cancelled('superseded', `obsm['${ref.key}'] was turned while it was read.`);
  }

  /** Let go of the coordinates read of these arrays, and of every vector field (one may be bound to them). @private */
  _dropCoordinatesOf(keys) {
    if (keys.size === 0) return;
    this._laidGeneration += 1;
    for (const key of keys) this._laidSections.delete(key);
    for (const [cacheKey, entry] of [...this._coordinateCacheLru]) {
      const named = entry.kind === 'embedding' ? [...keys].some(key => entry.embeddingId === key || entry.embeddingId.startsWith(`${key}[`)) : true;
      if (named && !this._isCoordinateCacheKeyPinned(cacheKey)) this._deleteCoordinateCacheEntry(cacheKey);
    }
  }

  /**
   * The checked columns and canonical embedding id of one `obsm` reference.
   *
   * @param {{key: string, columns: ReadonlyArray<number>}} ref
   * @returns {{columns: ReadonlyArray<number>, dimension: number, embeddingId: string}}
   * @private
   */
  _resolveEmbeddingRef(ref) {
    if (this._describedObsm === null) {
      throw Object.assign(new Error('AnnData obsm entries are not described yet'), { code: 'obsm-undescribed' });
    }
    const dimension = ref.columns.length;
    const resolved = resolveCandidateRef({ obsm: this._describedObsm }, ref, dimension);
    if (!resolved.ok) {
      throw Object.assign(new RangeError(`Cannot plot this embedding: ${resolved.reason}.`), { code: 'embedding-unplottable' });
    }
    const columns = resolved.columns;
    return {
      columns,
      dimension,
      embeddingId: canonicalEmbeddingId(ref.key, columns, { width: resolved.width })
    };
  }

  /**
   * The display coordinates of the selected columns of one `obsm` array,
   * read, checked and normalized by the reader worker
   * (`EmbeddingPayloads.embedding`). Values that are not finite,
   * representable as float32 or (normalized) spanning a non-zero range are
   * an `EmbeddingLoadError` naming the first offending cell. The result is
   * cached by its embedding id, with its display transform and bounds.
   *
   * @param {{key: string, columns: ReadonlyArray<number>}} ref
   * @param {{signal?: AbortSignal|null}} [options] - Ends this caller's
   *   wait; the read stops once no caller still waits for it.
   * @returns {Promise<Float32Array>}
   */
  async getEmbeddingForRef(ref, { signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const { columns, dimension, embeddingId } = this._resolveEmbeddingRef(ref);
    const coordinateCacheKey = this._embeddingCoordinateCacheKey(embeddingId);
    const turned = this._isTurned(ref);
    const releasePin = this._pinCoordinateCacheKey(coordinateCacheKey);

    try {
      if (this._embeddingCache.has(embeddingId)) {
        const cached = this._embeddingCache.get(embeddingId);
        this._touchCoordinateCacheEntry(coordinateCacheKey, cached);
        await Promise.resolve();
        this._assertLifecycleGeneration(generation);
        return cached;
      }

      return await this._coalesceInFlight(
        this._embeddingInFlight,
        JSON.stringify([embeddingId, turned]),
        generation,
        async workSignal => {
          if (this._embeddingCache.has(embeddingId)) {
            const cached = this._embeddingCache.get(embeddingId);
            this._touchCoordinateCacheEntry(coordinateCacheKey, cached);
            this._assertLifecycleGeneration(generation);
            return cached;
          }
          const payload = await this._loader.readEmbedding(
            ref.key,
            columns,
            this._defaults.normalizeEmbeddings !== false,
            { signal: workSignal, turned }
          );
          this._assertFrame(ref, turned, generation);
          const label = `Embedding '${embeddingId}'`;
          const { positions } = payload;
          if (!(positions instanceof Float32Array) || positions.length !== this._loader.nObs * dimension) {
            throw Object.assign(new Error(`${label} read did not return one row per cell`), { code: 'read-one-per-cell' });
          }
          this._embeddingInfo.set(embeddingId, {
            transform: displayTransform(payload.transform.center, payload.transform.scale, payload.transform.turned === true),
            bounds: payload.bounds === null
              ? null
              : Object.freeze({ min: Object.freeze([...payload.bounds.min]), max: Object.freeze([...payload.bounds.max]) }),
            unplacedCount: payload.unplacedCount,
            unplacedNames: Object.freeze([...payload.unplacedNames]),
          });
          this._retainCoordinateCacheEntry({
            cacheKey: coordinateCacheKey,
            embeddingId,
            kind: 'embedding',
            label,
            value: positions
          });
          return positions;
        },
        signal
      );
    } finally {
      releasePin();
    }
  }

  /**
   * The per-cell displacement vectors of one vector field bound to one
   * embedding, by its route `vectors/{vector}/{vcols}/{embedding}/{ecols}`
   * (`resolveVectorBinding`): the vector array read at `vcols`, checked and
   * scaled by the bound embedding's transform in the reader worker
   * (`EmbeddingPayloads.vectors`), so the vectors live in the space its
   * positions are shown in -- with the largest vector's magnitude. Both
   * arrays are read at once when the embedding is not read yet. A cell
   * whose vector row is not finite has NaN components (no arrow), counted
   * in `unplacedCount`, the first named in `unplacedNames`.
   *
   * The vectors are shared, read-only: the cache and every caller hold the
   * same array.
   *
   * @param {string} path
   * @param {number} dimension - The bound embedding's dimension, as the caller's layout declares it.
   * @param {{signal?: AbortSignal|null}} [options] - Ends this caller's
   *   wait; the reads stop once no caller still waits for them.
   * @returns {Promise<{vectors: Float32Array, maxMagnitude: number, unplacedCount: number, unplacedNames: ReadonlyArray<string>}>} `dimension` components per cell.
   */
  async getVectorPayload(path, dimension, { signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const route = parseMappingVectorPath(path);
    const vectorItem = route === null ? undefined : this._candidates?.obsm[route.vectorIndex];
    const embeddingItem = route === null ? undefined : this._candidates?.obsm[route.embeddingIndex];
    if (vectorItem === undefined || embeddingItem === undefined) {
      throw Object.assign(new RangeError(`This dataset has no vector route '${path}'.`), { code: 'vector-route-missing' });
    }
    const embeddingRef = { key: embeddingItem.key, columns: route.embeddingColumns };
    const resolved = resolveVectorBinding(this._candidates, { key: vectorItem.key, embedding: embeddingRef });
    if (!resolved.ok) {
      throw Object.assign(new RangeError(`Cannot draw this vector field: ${resolved.reason}.`), { code: 'vector-field-unusable' });
    }
    if (resolved.path !== path) {
      throw Object.assign(new RangeError(
        `obsm['${vectorItem.key}'] cannot be bound to obsm['${embeddingItem.key}'] at these columns.`
      ), { code: 'vector-field-binding' });
    }
    if (resolved.dimension !== dimension) {
      throw Object.assign(new RangeError(
        `Vector payload '${path}' holds ${resolved.dimension}D vectors, not ${dimension}D.`
      ), { code: 'vector-field-dimension' });
    }
    const embeddingColumns = this._resolveEmbeddingRef(embeddingRef).columns;
    const embeddingId = resolved.layoutKey;
    const coordinateCacheKey = this._vectorCoordinateCacheKey(path);
    const turned = this._isTurned(embeddingRef);
    const releasePin = this._pinCoordinateCacheKey(coordinateCacheKey);
    const cachedPayload = () => {
      const vectors = this._vectorFieldCache.get(path);
      this._touchCoordinateCacheEntry(coordinateCacheKey, vectors);
      return { vectors, ...this._vectorInfo.get(path) };
    };

    try {
      if (this._vectorFieldCache.has(path)) {
        const cached = cachedPayload();
        await Promise.resolve();
        this._assertLifecycleGeneration(generation);
        return cached;
      }

      return await this._coalesceInFlight(
        this._vectorFieldInFlight,
        JSON.stringify([path, turned]),
        generation,
        async workSignal => {
          if (this._vectorFieldCache.has(path)) {
            this._assertLifecycleGeneration(generation);
            return cachedPayload();
          }
          const payload = await this._loader.readVectorField(
            vectorItem.key,
            route.vectorColumns,
            { key: embeddingItem.key, columns: embeddingColumns },
            this._defaults.normalizeEmbeddings !== false,
            { signal: workSignal, turned }
          );
          this._assertFrame(embeddingRef, turned, generation);
          const { vectors, maxMagnitude, unplacedCount, unplacedNames } = payload;
          if (!(vectors instanceof Float32Array) || vectors.length !== this._loader.nObs * dimension) {
            throw Object.assign(new Error(`Vector field '${vectorItem.key}' read did not return one vector per cell`), { code: 'read-one-per-cell' });
          }
          this._retainCoordinateCacheEntry({
            cacheKey: coordinateCacheKey,
            embeddingId,
            vectorPath: path,
            kind: 'vector',
            label: `Vector field '${vectorItem.key}'`,
            value: vectors
          });
          const info = Object.freeze({ maxMagnitude, unplacedCount, unplacedNames: Object.freeze([...unplacedNames]) });
          this._vectorInfo.set(path, info);
          return { vectors, ...info };
        },
        signal
      );
    } finally {
      releasePin();
    }
  }

  /**
   * An obs column's stored category dictionary, its values not read: the
   * labels of a categorical column, or only how many there are when they
   * outnumber the open cells (read whole when the field loads). Kept by the
   * reader client, so the field's first load reads it no second time. Null
   * for a column that is not a stored categorical (numbers; a text, boolean
   * or labels column, whose categories are what its open cells hold) and
   * for one the dataset does not have.
   *
   * @param {string} key - the column's key in `obs`
   * @returns {Promise<{categories: ReadonlyArray<string|boolean>}|{categoryCount: number}|null>}
   */
  async getObsFieldDictionary(key) {
    const meta = this._obsFieldsMetadata.find(field => field.key === key) ?? null;
    if (meta === null || meta.obsm != null || meta.kind !== 'category' || meta._needsCodeComputation === true) return null;
    const info = await this._loader.getObsFieldInfo(key);
    return info.present === true ? { categoryCount: info.categoryCount } : { categories: info.categories };
  }

  /**
   * The obs field list the data loaders check (`checkObsFields`): one
   * descriptor per obs field, the columns of `obs` first (continuous ones
   * first), then the obsm column fields in the reader's order, each with its
   * position in the obs field list (`fieldIndex`: the file's columns of
   * `obs`, its obsm column fields, then the mounted elements' in the order
   * of their mount, `fieldsInMountOrder`) and the obsm column it is (`obsm`,
   * null for a column of `obs`). So an element's columns that join or leave
   * move no column of `obs` in the lists, and one that joins moves no field's
   * position. A categorical
   * field states its categories, code dtype and missing code (all null for
   * a string or boolean column, whose categories are found when it is first
   * loaded, `getObsFieldData`), how many categories it has as far as its
   * metadata says without its values read (`categoryCount`,
   * `knownCategoryCount`) and the route of its outlier quantiles in the
   * latent space the dataset opens with (null without one).
   *
   * @returns {Object}
   */
  getObsFields() {
    if (
      !Number.isSafeInteger(this._loader.nObs) ||
      this._loader.nObs <= 0
    ) {
      throw Object.assign(new Error(
        'AnnData datasets must contain at least one observation'
      ), { code: 'dataset-no-observations' });
    }
    // The latent space the dataset opens with (a launch's `latentKey`): every
    // categorical field's outlier quantiles are computed in it, on its
    // route, exactly as a latent space chosen later is applied.
    const latentKey = this._candidates?.defaults.latent ?? null;
    const latentIndex = latentKey === null ? -1 : obsmIndexOf(this._candidates, latentKey);
    const continuous = [];
    const categorical = [];
    const obsmColumns = [];
    this._obsFieldsMetadata.forEach((field, fieldIndex) => {
      const into = field.obsm === null ? null : obsmColumns;
      if (field.kind === 'continuous') {
        (into ?? continuous).push({ key: field.key, kind: 'continuous', fieldIndex, outlierQuantilesPath: null, obsm: field.obsm });
        return;
      }
      const storage = field.categories === null
        ? { dtype: null, missingValue: null }
        : getCellucidCategoryStorage(field.categories, field.key);
      (into ?? categorical).push({
        key: field.key,
        kind: 'category',
        fieldIndex,
        categories: field.categories,
        categoryCount: knownCategoryCount(field),
        codesDtype: storage.dtype,
        codesMissingValue: storage.missingValue,
        palette: field.palette,
        // A text or boolean column: its categories are the labels its open
        // cells hold (`discovered-categories.js`), not a stored dictionary.
        discovered: field._needsCodeComputation === true,
        outlierQuantilesPath: latentIndex < 0 ? null : mappingLatentOutlierPath(latentIndex, fieldIndex),
        obsm: field.obsm,
      });
    });
    return {
      n_points: this._loader.nObs,
      outlier_min_points: this._outliers?.minPoints ?? LATENT_OUTLIER_MIN_POINTS,
      stored_outlier_latent_key: this._outliers?.storedLatentKey ?? null,
      latent_key: latentIndex < 0 ? null : latentKey,
      fields: [...continuous, ...categorical, ...obsmColumns],
    };
  }

  /**
   * One gene list the data loaders check (`checkGeneList`): the genes of one
   * expression matrix named by one name source. `var` is the gene list this
   * file opens with (the default expression matrix and gene names), and
   * `var/{axis}/{names}` any other; gene `g` of a list is at `{list}/{g}`.
   * The names are made unique with `makeUniqueNames`, exactly as `cellucid
   * serve` does; `geneNames` records what that changed.
   *
   * @param {string} [path='var']
   * @returns {Promise<Object>}
   */
  async getGeneList(path = 'var') {
    const generation = this._captureLifecycleGeneration();
    if (
      !Number.isSafeInteger(this._loader.nObs) ||
      this._loader.nObs <= 0
    ) {
      throw Object.assign(new Error(
        'AnnData datasets must contain at least one observation'
      ), { code: 'dataset-no-observations' });
    }
    const route = this._resolveGeneRoute(path, 'list');
    const names = route === null ? null : await this._geneNames(route);
    this._assertLifecycleGeneration(generation);
    // The genes listed here come from this matrix: let a reader that must
    // index it by gene start now, in the background, so the first gene shown
    // does not wait for the whole index.
    if (route !== null) this._loader.prepareMatrix?.(route.element);
    return {
      n_points: this._loader.nObs,
      fields: names === null
        ? []
        : names.names.map((name, gene) => ({ key: name, kind: 'continuous', path: `${path}/${gene}` })),
      geneNames: names === null
        ? { source: null, filledFromIndex: 0, renamed: [], ids: null }
        : {
            source: names.source,
            filledFromIndex: names.filledFromIndex,
            renamed: names.renamed.map(pair => [...pair]),
            ids: names.ids === null ? null : [...names.ids],
          },
    };
  }

  /**
   * The obs names of the open cells, in order: read when an export asks;
   * every one, rows `[start, end)` of the open cells, or the open cells
   * `cells` lists, in its order (their rows alone, read in the stored order).
   * @param {{rows?: [number, number]|null, cells?: ArrayLike<number>|null}} [options]
   * @returns {Promise<string[]>}
   */
  async getObsNames({ rows = null, cells = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const names = await this._loader.readObsNames({ rows, cells });
    this._assertLifecycleGeneration(generation);
    return names;
  }

  /**
   * The open cells named `name` (the obs index as stored: a name may name
   * several), by original position, ascending: what a root found by its
   * name is. The reader looks it up in its worker; the names stay there.
   * @param {string} name
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<number[]>}
   */
  async cellsNamed(name, { signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const [cells] = await this._loader.findObsNames([name], { signal });
    this._assertLifecycleGeneration(generation);
    return cells;
  }

  /**
   * What a copy of the whole dataset is planned against
   * (`AnnDataReaderClient.readCopyTarget`): the stored obs columns, the
   * values of those `names` lists over every cell by original position, the
   * root `uns` keys, the colors of the columns `colors` lists
   * (`uns['<column>_colors']`), and `uns['cellucid']`. `without`: the mounted
   * computed elements left out of what is read. A dataset replaced
   * meanwhile fails it.
   *
   * @param {string[]} names
   * @param {{signal?: AbortSignal|null, owner?: string|null, colors?: string[],
   *   analyses?: string[], without?: ReadonlyArray<{slot: string, key: string, modality?: string|null}>|null}} [options]
   *   `analyses`: root `uns` records an earlier copy or apply wrote, read as a copy writes them
   */
  async readCopyTarget(names, { signal = null, owner = null, colors = [], analyses = [], without = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const target = await this._loader.readCopyTarget(names, { signal, owner, colors, analyses, without });
    this._assertLifecycleGeneration(generation);
    return target;
  }

  /**
   * A copy of the whole dataset as a Cellucid-ready AnnData `.zarr.zip`
   * with `changes`, its bytes handed to `sink` as they are written
   * (`AnnDataReaderClient.writeAnnDataCopy`, `anndata/write/copy.js`), one
   * `Blob` a batch; its progress is its read activity's, of the job `owner`.
   * The dataset's id and name are the copy's where its file names none. The
   * mounted computed elements are written with it, but those `without`
   * names. A dataset replaced meanwhile fails the copy. On a failure the
   * caller aborts its writable (never closes it) and removes its spool.
   *
   * @param {Object} changes
   * @param {{sink: {write: (part: Blob) => (void|Promise<void>)}, signal?: AbortSignal|null,
   *   owner?: string|null, without?: ReadonlyArray<{slot: string, key: string, modality?: string|null}>|null}} options
   */
  async writeAnnDataCopy(changes, { sink, signal = null, owner = null, without = null }) {
    const generation = this._captureLifecycleGeneration();
    // The copy names the dataset it copies (where its file names none): opened again, it is the same dataset.
    const dataset = { id: this._metadata?.id ?? null, name: this._metadata?.name ?? null };
    const result = await this._loader.writeAnnDataCopy(changes, { sink, signal, owner, dataset, without });
    this._assertLifecycleGeneration(generation);
    return result;
  }

  /**
   * The store the dataset was opened from, as the reader opened it: its
   * input format and layout (`data/input-formats.js`), its Zarr version (2
   * or 3; null for another container), whether it is an AnnData shown with
   * its table of proteins or hashtags as a modality
   * (`anndata/views/feature-tables.js`), and whether it holds the journal of
   * a save into it that did not finish (`AnnDataReaderClient.interruptedSave`):
   * what tells whether a save into the folder is offered.
   *
   * @returns {{format: string|null, layout: string|null, zarrVersion: 2|3|null, featureTables: boolean, interruptedSave: boolean, someDroplets: boolean}}
   *   `someDroplets`: whether of a file of every droplet only some are open (`anndata/droplet-choice.js`)
   */
  openedStore() {
    const loader = this._loader;
    return {
      format: loader?.format ?? null,
      layout: loader?.layout ?? null,
      zarrVersion: loader?.zarrVersion ?? null,
      featureTables: loader?.format === 'zarr' && Array.isArray(this._candidates?.modalities),
      interruptedSave: loader?.interruptedSave === true,
      someDroplets: (loader?.droplets?.atLeast ?? null) !== null,
    };
  }

  /**
   * A save into the Zarr folder the dataset was opened from, in place
   * (`AnnDataReaderClient.writeInPlace`, `anndata/write/in-place.js`): what
   * it writes, replaces and removes, and what it answers. A dataset replaced
   * meanwhile fails it. Once written, what the file says about itself
   * (`uns['cellucid']`: the results it holds, what saves into it wrote) is
   * read again, as the reader holds it after the save: the page then follows
   * the file (`computed-data.js` `fileChanged`). A save undone is followed
   * so too before it fails (its failure's `folderChanges`,
   * `utils/error-wire.js`). A cancel is the reader's to answer
   * (`AnnDataReaderClient.writeInPlace`); once the save resolved or was
   * undone, nothing it reads after is stopped by it.
   *
   * @param {FileSystemDirectoryHandle} folder - The folder, granted read and write
   * @param {Object} save - `InPlaceSave`
   * @param {{signal?: AbortSignal|null, owner?: string|null,
   *   without?: ReadonlyArray<{slot: string, key: string, modality?: string|null}>|null}} [options]
   */
  async writeInPlace(folder, save, { signal = null, owner = null, without = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    let result;
    try {
      result = await this._loader.writeInPlace(folder, save, { signal, owner, without });
    } catch (error) {
      // Undone, the save changed the folder all the same (what it removed is gone): followed, then failed.
      if (folderChangesOf(error) !== null) {
        this._assertLifecycleGeneration(generation);
        await this._followFolder(generation);
      }
      throw error;
    }
    this._assertLifecycleGeneration(generation);
    await this._followFolder(generation);
    return result;
  }

  /**
   * What the file says about itself, read again after a save into its folder
   * or its undoing (`writeInPlace`), as the reader holds the folder now: its
   * `uns['cellucid']` and the columns its saves wrote. Read whatever the
   * save's signal says now: the folder holds what the save left, and the
   * adapter follows it.
   *
   * @param {number} generation - The lifecycle generation the save began in
   * @private
   */
  async _followFolder(generation) {
    const metadata = await this._loader.getDatasetMetadata();
    this._assertLifecycleGeneration(generation);
    this._fileMetadata = requireCellucidFileMetadata(metadata?.cellucid ?? null, this.constructor.sourceType ?? 'anndata');
    // The columns this save wrote are the person's: a launch that names the file's columns shows them beside.
    const written = await this._readWrittenObsKeys(null);
    this._assertLifecycleGeneration(generation);
    this._writtenObsKeys = written;
  }

  /**
   * Remove the record of an interrupted save into the open folder that
   * cannot be finished (`AnnDataReaderClient.removeInterruptedRecord`), at
   * the person's word: the next save writes into the folder as it is now.
   *
   * @param {FileSystemDirectoryHandle} folder - The folder, granted read and write
   * @returns {Promise<boolean>} Whether it held one
   */
  async removeInterruptedRecord(folder) {
    const generation = this._captureLifecycleGeneration();
    const held = await this._loader.removeInterruptedRecord(folder);
    this._assertLifecycleGeneration(generation);
    return held;
  }

  /**
   * The rows of open cells of the expression matrix one gene payload path
   * reads (`getGeneValues`), handed to `onPart` part by part as they arrive
   * (`AnnDataReader.readMatrixRows`): each cell's non-zero genes, by
   * position in that matrix's gene list, ascending, and their values. One
   * read for every cell, so a writer holds one part at a time.
   *
   * @param {string} path - A gene payload path of the matrix
   * @param {ArrayLike<number>} cells - Open cell positions
   * @param {{signal?: AbortSignal|null, onPart: (part: {first: number, count: number, pointers: Float64Array, genes: Int32Array, values: Float32Array}) => void}} options
   * @returns {Promise<{cells: number, entries: number}>}
   */
  async readMatrixRowsOf(path, cells, { signal = null, onPart }) {
    const generation = this._captureLifecycleGeneration();
    const route = await this._geneRoute(path, generation);
    const read = await this._loader.readMatrixRows(route.element, cells, {
      signal,
      // A part of a dataset no longer shown is not handed on.
      onPart: part => {
        if (!this._closed && generation === this._lifecycleGeneration) onPart(part);
      },
    });
    this._assertLifecycleGeneration(generation);
    return read;
  }

  /**
   * What reading the rows of open cells of the matrix one gene payload path
   * reads costs now, before it is read (`readMatrixRowsOf`): its bytes,
   * requests and time over the link as measured (`AnnDataReader.matrixRowsCost`,
   * the model the gene sample is priced by), or null when it is not priced.
   *
   * @param {string} path
   * @param {ArrayLike<number>} cells
   * @returns {Promise<{cells: number, bytes: number, keptBytes: number, requests: number, ms: number|null}|null>}
   */
  async getMatrixRowsCostOf(path, cells) {
    const generation = this._captureLifecycleGeneration();
    const route = await this._geneRoute(path, generation);
    const cost = await this._loader.matrixRowsCost(route.element, cells);
    this._assertLifecycleGeneration(generation);
    return cost;
  }

  /**
   * Columns of one `obsm` array of the open cells, row-major, as stored.
   *
   * @param {string} key
   * @param {ReadonlyArray<number>} columns
   * @param {{signal?: AbortSignal|null, rows?: [number, number]|null, cells?: ArrayLike<number>|null}} [options] - `rows`:
   *   `[start, end)` of the open cells; `cells`: listed open cells alone, in
   *   their order (an export's); every open cell when both are null
   * @returns {Promise<Float32Array|Float64Array>}
   */
  async getObsmColumns(key, columns, { signal = null, rows = null, cells = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const values = await this._loader.readObsmColumns(key, columns, { signal, rows, cells });
    this._assertLifecycleGeneration(generation);
    return values;
  }

  /**
   * The genes of one gene list (`var` or a mapped `var/{axis}/{names}`) that
   * one boolean column of their axis marks, by their names in that list:
   * the highly variable genes when the column is `highly_variable`. The
   * column is read now, when it is asked for; null for a file without an
   * expression matrix.
   *
   * @param {string} path
   * @param {string} column
   * @returns {Promise<string[]|null>}
   */
  async getMarkedGenes(path, column) {
    const generation = this._captureLifecycleGeneration();
    const route = this._resolveGeneRoute(path, 'list');
    if (route === null) return null;
    const entry = axisVarColumns(this.getMappingCandidates(), route.axisRoute)
      .find(item => item.key === column);
    if (entry === undefined || !isBooleanVarDtype(entry.dtype)) {
      throw new MappingLoadError(column, 'not a true/false column of these genes');
    }
    const [names, flags] = await Promise.all([
      this._geneNames(route),
      this._loader.readVarFlags(route.varAxis, column),
    ]);
    this._assertLifecycleGeneration(generation);
    if (flags.length !== names.names.length) {
      throw new MappingLoadError(column, `has ${formatCountOf(flags.length, 'row')} for ${formatCountOf(names.names.length, 'gene')}`);
    }
    return names.names.filter((_, gene) => flags[gene] === 1);
  }

  /**
   * Which of `choices`, other name sources of the genes a gene list names
   * (`index`, `column:<name>`), holds the most of `names`: what a search
   * that finds nothing offers. Text columns alone are read, when asked; null
   * when none of them holds any, and for a file without an expression matrix.
   *
   * @param {string} path - The gene list searched (`var` or a mapped `var/{axis}/{names}`)
   * @param {ReadonlyArray<string>} choices
   * @param {ReadonlyArray<string>} names
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{choice: string, names: string[]}|null>}
   */
  async findGeneNames(path, choices, names, { signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const route = this._resolveGeneRoute(path, 'list');
    if (route === null) return null;
    const columns = axisVarColumns(this.getMappingCandidates(), route.axisRoute);
    const sources = new Map(choices.map(choice => [choice === 'index' ? null : columns.find(column => `column:${column.key}` === choice), choice])
      .filter(([column]) => column === null || (column !== undefined && column.usable && isTextVarDtype(column.dtype)))
      .map(([column, choice]) => [column?.key ?? null, choice]));
    const found = sources.size === 0 ? null : await this._loader.findVarNames(route.varAxis, [...sources.keys()], names, { signal });
    this._assertLifecycleGeneration(generation);
    return found === null ? null : { choice: sources.get(found.source), names: found.names };
  }

  /**
   * One column of numbers or true/false values of the genes as the file
   * stores it, whole, one value a gene of its axis, in the form a computed
   * column of the genes takes (`kept/computed-format.js` `ElementSpec`'s
   * `column`; `anndata/dataframe.js` `readValueColumn`): `slot` `var`, or
   * `raw.var` for the genes of `raw.X`, of `modality`'s own in a dataset of
   * several. What a gene selection's plot draws of a selection the file
   * stores (`app/compute/diagnostics.js`), as it draws a computed one from
   * `computedRead`.
   *
   * @param {'var'|'raw.var'} slot
   * @param {string} key
   * @param {{modality?: string|null}} [options]
   * @returns {Promise<{kind: string, values: ArrayLike<number>, mask?: Uint8Array}>}
   */
  async readVarColumn(slot, key, { modality = null } = {}) {
    if (!isGeneColumnSlot(slot)) throw new ContractError('gene-column-slot', `A column of the genes is in var or raw.var, not '${String(slot)}'.`);
    const generation = this._captureLifecycleGeneration();
    const column = await this._loader.readVarColumn(varAxisRoute(modality, geneAxisOfSlot(slot)), key);
    this._assertLifecycleGeneration(generation);
    return column;
  }

  /**
   * Resolve one gene route -- the file's own (`var`, `var/{g}`) or a mapped
   * one (`var/{axis}/{names}`, `var/{axis}/{names}/{g}`) -- to the matrix and
   * name source it reads. Null for the file's own gene list when it has no
   * expression matrix.
   *
   * @param {string} path
   * @param {'list'|'gene'} kind
   * @returns {{axisRoute: string, namesRoute: string, element: string, varAxis: string, column: string|null, gene: number|null}|null}
   * @private
   */
  _resolveGeneRoute(path, kind) {
    const candidates = this.getMappingCandidates();
    let axisRoute;
    let namesRoute;
    let gene = null;
    const mapped = parseMappingGenesPath(path);
    if (mapped !== null) {
      ({ axisRoute, namesRoute, gene } = mapped);
    } else {
      const own = kind === 'list'
        ? (path === 'var' ? {} : null)
        : /^var\/(0|[1-9][0-9]*)$/.exec(path);
      if (own === null) {
        throw Object.assign(new RangeError(`This file has no gene route '${path}'.`), { code: 'gene-route-missing' });
      }
      const defaults = candidates.defaults;
      if (defaults.expression === null) {
        if (kind === 'gene') {
          throw Object.assign(new Error('This AnnData file has no expression matrix; gene expression is unavailable.'), { code: 'expression-matrix-missing' });
        }
        return null;
      }
      axisRoute = expressionAxisRoute(candidates, defaults.expression, defaults.modality ?? null);
      namesRoute = geneNamesRoute(candidates, axisRoute, defaults.geneNames);
      gene = kind === 'gene' ? Number(own[1]) : null;
    }
    if ((kind === 'gene') !== (gene !== null)) {
      throw Object.assign(new RangeError(`This file has no gene route '${path}'.`), { code: 'gene-route-missing' });
    }
    // A modality's matrices and var axes are under its own group.
    const { scope, modality, matrix } = axisScope(candidates, axisRoute);
    const base = modality === null ? '' : `mod/${modality}/`;
    let element;
    let varAxis = modality === null ? 'X' : `mod/${modality}`;
    if (matrix === 'X') {
      if (scope.X === null) throw Object.assign(new RangeError('This file has no X.'), { code: 'expression-element-missing' });
      element = `${base}X`;
    } else if (matrix === 'raw') {
      if (scope.raw === null) throw Object.assign(new RangeError('This file has no raw.'), { code: 'expression-element-missing' });
      element = `${base}raw/X`;
      varAxis = modality === null ? 'raw' : `mod/${modality}/raw`;
    } else {
      const layer = scope.layers[Number(matrix.slice('layer-'.length))];
      if (layer === undefined) throw Object.assign(new RangeError(`This file has no layer ${axisRoute}.`), { code: 'expression-element-missing' });
      if (!layer.usable) {
        throw new MappingLoadError(layer.key, layer.reason, `layers['${layer.key}'] ${layer.reason}.`);
      }
      element = `${base}layers/${layer.key}`;
    }
    let column = null;
    if (namesRoute !== 'index') {
      const entry = axisVarColumns(candidates, axisRoute)[Number(namesRoute.slice('column-'.length))];
      if (entry === undefined) throw Object.assign(new RangeError(`This file has no var column ${namesRoute}.`), { code: 'expression-element-missing' });
      if (!entry.usable) {
        throw new MappingLoadError(entry.key, entry.reason, `var column '${entry.key}': ${entry.reason}.`);
      }
      column = entry.key;
    }
    return { axisRoute, namesRoute, element, varAxis, column, gene };
  }

  /**
   * The unique gene names of one axis and name source, read once and kept:
   * the var index, or one var column whose empty values take the index name.
   * Names from a column keep the var index beside them (`ids`): what every
   * boundary names a gene by (`geneIdentities`). So does an index a writer
   * made unique, whose own names are read beside it (`readVarNames`).
   *
   * @param {{varAxis: 'X'|'raw', column: string|null}} route
   * @returns {Promise<import('./gene-names.js').AxisGeneNames & {filledFromIndex: number, source: string|null}>}
   * @private
   */
  async _geneNames(route) {
    const cacheKey = JSON.stringify([route.varAxis, route.column]);
    const cached = this._geneNamesByRoute.get(cacheKey);
    if (cached !== undefined) return cached;
    const generation = this._captureLifecycleGeneration();
    const { index, values } = await this._loader.readVarNames(route.varAxis, route.column);
    this._assertLifecycleGeneration(generation);
    const byIndex = route.column === null;
    let unique;
    try {
      unique = makeUniqueNames(byIndex ? index : values, { index: byIndex ? null : index });
    } catch (error) {
      const key = route.column ?? 'index';
      throw new MappingLoadError(key, error.message.replace(/\.\s*$/, ''), error.message);
    }
    const given = byIndex ? values : unique.filled;
    const renamed = unique.names.flatMap((name, gene) => (given[gene] === name ? [] : [[given[gene], name]]));
    const result = Object.freeze({
      names: unique.names,
      given: renamed.length === 0 ? unique.names : given,
      renamed,
      filledFromIndex: unique.filledFromIndex,
      source: route.column,
      ids: byIndex && index.every((name, gene) => name === values[gene]) ? null : Object.freeze([...index]),
    });
    this._geneNamesByRoute.set(cacheKey, result);
    return result;
  }

  /**
   * The digest of an obs column the caller holds over the open cells
   * (`field-digest.js`), folded in the reader worker.
   *
   * @param {Parameters<typeof fieldDigest>[0]} column
   * @returns {Promise<string>}
   */
  async digestObsField(column) {
    const generation = this._captureLifecycleGeneration();
    const digest = await fieldDigest(column, (part, first) => {
      this._assertLifecycleGeneration(generation);
      return this._loader.sumObsField(part, first);
    });
    this._assertLifecycleGeneration(generation);
    return digest;
  }

  /**
   * Get obs field data as binary (lazy loaded)
   * @param {string} key - Field name
   * @param {{signal?: AbortSignal|null}} [options] - Ends this caller's
   *   wait; the read stops once no caller still waits for it.
   * @returns {Promise<{data: ArrayBuffer, kind: string, dtype?: string, categories?: string[], min?: number, max?: number}>}
   *   A continuous field's `dtype` names its buffer's values: `float32`, or
   *   `float64` for an integer column float32 cannot hold exactly.
   */
  async getObsFieldData(key, { signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    return this._coalesceInFlight(
      this._obsFieldDataInFlight,
      key,
      generation,
      async workSignal => {
        // Lazy load the field data.
        const fieldData = await this._getOrLoadFieldData(key, workSignal);
        this._assertLifecycleGeneration(generation);

        if (fieldData.kind === 'continuous') {
          // The caller owns the values from here (the field state keeps them,
          // under its own residency budget): not kept here as well.
          this._deleteObsFieldDataCache(key, fieldData);
          return {
            data: fieldData.values.buffer,
            kind: 'continuous',
            // float32, or float64 for an integer column float32 cannot hold exactly.
            dtype: fieldData.values instanceof Float64Array ? 'float64' : 'float32',
            min: fieldData.min,
            max: fieldData.max,
          };
        }

        // Categorical: the codes are already in their narrowed storage
        // (`_getOrLoadFieldData`); the caller owns them from here.
        const { missingValue, dtype: dtypeStr } = getCellucidCategoryStorage(fieldData.categories, key);
        const codes = fieldData.codes;
        this._deleteObsFieldDataCache(key, fieldData);
        return {
          data: codes.buffer,
          kind: 'category',
          categories: fieldData.categories,
          // The file's colors for them, for a field whose categories its
          // first load found (null for a text column's).
          palette: this._obsFieldsMetadata?.find(field => field.key === key)?.palette ?? null,
          // Coded by the categories its open cells hold: how many its file
          // stores (the categories above are those among the open cells).
          ...(fieldData.storedCategoryCount === undefined ? {} : { storedCategoryCount: fieldData.storedCategoryCount }),
          dtype: dtypeStr,
          missingValue,
          ...(typeof fieldData.ordered === 'boolean'
            ? { ordered: fieldData.ordered }
            : {}),
          // An integer column read as text (identifiers past 2^53): why,
          // and the field as a text column is listed before its first load
          // (its categories are the ones above).
          ...(typeof fieldData.asText === 'string'
            ? { asText: fieldData.asText, descriptor: { ...this.getObsFields().fields.find(field => field.key === key), categories: null, categoryCount: null, codesDtype: null, codesMissingValue: null, palette: null } }
            : {}),
        };
      },
      signal
    );
  }

  /**
   * One gene's value in every cell, by its route: `var/{g}` for the file's
   * own gene list, or `var/{axis}/{names}/{g}`. The values
   * depend only on the matrix and the gene's position on it, never on the
   * name source. Genes asked for together (a long run's next genes) reach
   * the reader as one batch (`AnnDataReaderClient.getMatrixColumn`).
   *
   * @param {string} path
   * @param {{signal?: AbortSignal|null, onPartial?: ((column: Float32Array|import('./column-forms.js').ColumnForm, cells: number) => void)|null}} [options] -
   *   `signal` ends this caller's wait; the read stops once no caller still
   *   waits for it. `onPartial(column, cells)`: while the gene index of a
   *   matrix indexed in segments is built, the gene on the first `cells`
   *   open cells (a sample of them), the rest not read, each time it has
   *   more (`AnnDataReader.getMatrixColumn`): its sparse form when smaller
   *   (shared, never written), else each caller its own dense column.
   * @returns {Promise<Float32Array>}
   */
  async getGeneValues(path, { signal = null, owner = null, key = null, onPartial = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const route = await this._geneRoute(path, generation);
    const inFlightKey = JSON.stringify([route.element, route.gene]);
    // Shared by every caller of the gene: the first one's job owns the read,
    // and a job joining it later adopts it (one notification, the job's).
    const joined = this._geneExpressionInFlight.get(inFlightKey);
    const sharing = joined !== undefined && !joined.cancellation.cancelled;
    if (sharing && owner !== null) getReadActivityLog().adopt(joined.readKey, owner);
    const readKey = sharing ? joined.readKey : key ?? `gene-read-${nextGeneReadKey++}`;
    const result = this._coalesceInFlight(
      this._geneExpressionInFlight,
      inFlightKey,
      generation,
      async workSignal => {
        const column = await this._loader.getMatrixColumn(route.element, route.gene, {
          signal: workSignal,
          owner,
          key: readKey,
          // The gene on more cells as they are read, to every caller that
          // asked for it, whenever it joined: a dense column copied for each
          // caller after the first, a sparse form shared (never written).
          onPartial: (column, cells) => {
            const listeners = [...(this._geneExpressionInFlight.get(inFlightKey)?.partials ?? [])];
            listeners.forEach((listener, i) => listener(i === 0 || !ArrayBuffer.isView(column) ? column : copyLargeArray(column), cells));
          },
        });
        this._assertLifecycleGeneration(generation);
        return column;
      },
      signal
    );
    const entry = this._geneExpressionInFlight.get(inFlightKey);
    if (entry !== undefined) {
      entry.readKey ??= readKey;
      if (onPartial !== null) (entry.partials ??= new Set()).add(onPartial);
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // Rows of the open cells
  //
  // What an opening grown in place appends (`AnnDataFileSource.reopenCells`,
  // `app/open-cells-resize.js`), and what an analysis's first pass reads on
  // the first cells of priority order: rows `[start, end)` of the open cells
  // of a field, an embedding, a vector field or a gene, read by the reader
  // worker with `rows` (only what those cells need where the layout allows),
  // never cached here. Each is, bit for bit, the whole read's rows.
  // -------------------------------------------------------------------------

  /** `rows` checked against the open cells. @private */
  _requireRows(rows, label) {
    const n = this._loader.nObs;
    if (!Array.isArray(rows) || rows.length !== 2 || !Number.isSafeInteger(rows[0]) || !Number.isSafeInteger(rows[1]) ||
        rows[0] < 0 || rows[1] < rows[0] || rows[1] > n) {
      throw Object.assign(new RangeError(`${label}: rows are [start, end) within the ${formatCountOf(n, 'open cell')}; got ${JSON.stringify(rows)}.`), { code: 'rows-range' });
    }
    return [rows[0], rows[1]];
  }

  /**
   * Rows `[start, end)` of one obs field: a continuous field's float32
   * values, or a categorical field's codes under `categories`, the
   * categories the field was loaded with (the shown field's), in their
   * storage (`getCellucidCategoryStorage`). A text or boolean column whose
   * rows hold a label outside `categories` answers its grown categories
   * (every earlier one kept, in label order) and their colors, the rows
   * coded under them: the caller recodes the cells it holds by label.
   *
   * @param {string} key
   * @param {[number, number]} rows
   * @param {{categories?: ReadonlyArray<string|number|boolean>|null, signal?: AbortSignal|null}} [options]
   * @returns {Promise<{kind: 'continuous', values: Float32Array|Float64Array}|{kind: 'category', codes: ArrayBufferView, categories?: ReadonlyArray<string|boolean>, palette?: number[][]}>}
   */
  async getObsFieldRows(key, rows, { categories = null, signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const [start, end] = this._requireRows(rows, `Obs field '${key}'`);
    const meta = this._obsFieldsMetadata?.find(field => field.key === key);
    if (!meta) throw Object.assign(new Error(`Obs field '${key}' not found`), { code: 'obs-field-not-found' });
    if (meta.kind !== 'continuous' && !Array.isArray(categories)) {
      throw new ContractError('categorical-rows-categories', `Rows of categorical field '${key}' are coded under the categories it was loaded with.`);
    }
    const field = await this._loader.getObsField(key, {
      signal,
      rows: [start, end],
      ...(meta._needsCodeComputation ? { categories } : {}),
      // Added rows of a 64-bit integer column read as the column was first
      // found: text (identifiers past 2^53) or numbers.
      integers: typeof meta.asText === 'string' ? 'text' : (meta.kind === 'continuous' ? 'numbers' : 'decide'),
    });
    this._assertLifecycleGeneration(generation);
    const count = end - start;
    if (meta.kind === 'continuous') {
      const values = isContinuousValues(field.values) ? field.values : copyTypedArray(Float32Array, field.values, `Observation field '${key}'`);
      if (values.length !== count) throw Object.assign(new Error(`Continuous observation field '${key}' rows did not read one value per cell`), { code: 'read-one-per-cell' });
      return { kind: 'continuous', values };
    }
    if (field.dtype === 'categorical' && field.present !== undefined) {
      // Coded by the categories its open cells hold (carried by the reader
      // from the opening these rows grow): every one the caller shows is
      // among them, in stored order, with any these rows add.
      if (meta._needsCodeComputation) throw Object.assign(new Error(`Observation field '${key}' rows must arrive coded`), { code: 'obs-field-rows-coded' });
      if (!Array.isArray(meta.categories)) meta.categories = Object.freeze([...categories]);
      this._adoptPresentCategories(meta, field, key);
    } else if (meta._presentCategories === true) {
      throw Object.assign(new Error(`Categorical observation field '${key}' rows must arrive coded by the categories its open cells hold`), { code: 'categorical-rows-open-categories' });
    } else if (!meta._needsCodeComputation) {
      if (field.dtype !== 'categorical' || field.categories.length !== categories.length ||
          field.categories.some((category, index) => category !== categories[index])) {
        throw Object.assign(new Error(`Categorical observation field '${key}' changed its category dictionary after it was loaded`), { code: 'categorical-dictionary-changed' });
      }
    } else if (field.dtype !== 'categorical' || field.discovered !== true) {
      throw Object.assign(new Error(`Observation field '${key}' rows must arrive coded`), { code: 'obs-field-rows-coded' });
    }
    const { TypedArrayClass } = getCellucidCategoryStorage(field.categories, key);
    if (!(field.codes instanceof TypedArrayClass) || field.codes.length !== count) {
      throw Object.assign(new Error(`Categorical observation field '${key}' rows must arrive as narrowed codes, one per cell`), { code: 'categorical-narrowed-codes' });
    }
    if (field.categories.length === categories.length) return { kind: 'category', codes: field.codes };
    // A text or boolean column whose added cells hold labels it had not
    // shown: its categories grow (every earlier one kept, in label order,
    // its color too), and these rows are coded under them. A categorical
    // coded by the categories its open cells hold grows the same way, in
    // stored order (adopted above).
    if (field.present === undefined) this._adoptDiscoveredCategories(meta, field.categories, key);
    return { kind: 'category', codes: field.codes, categories: meta.categories, palette: meta.palette };
  }

  /**
   * Rows `[start, end)` of one embedding's display coordinates, by its route
   * (`getEmbeddingPayload`), in the frame the dataset's cells are shown in
   * (`EmbeddingPayloads.embedding`), with their bounds.
   *
   * @param {string} path
   * @param {number} dimension
   * @param {[number, number]} rows
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<import('./embedding-payload.js').EmbeddingPayload>}
   */
  async getEmbeddingRows(path, dimension, rows, { signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const [start, end] = this._requireRows(rows, `Embedding '${path}'`);
    const route = parseMappingEmbeddingPath(path);
    const item = route === null ? undefined : this._candidates?.obsm[route.obsmIndex];
    if (item === undefined) throw Object.assign(new RangeError(`This dataset has no embedding '${path}'.`), { code: 'embedding-missing' });
    if (route.columns.length !== dimension) {
      throw Object.assign(new RangeError(`Embedding payload '${path}' holds ${route.columns.length}D coordinates, not ${dimension}D.`), { code: 'embedding-dimension' });
    }
    const { columns } = this._resolveEmbeddingRef({ key: item.key, columns: route.columns });
    const payload = await this._loader.readEmbedding(item.key, columns, this._defaults.normalizeEmbeddings !== false, { signal, rows: [start, end], turned: this._isTurned({ key: item.key, columns }) });
    this._assertLifecycleGeneration(generation);
    if (!(payload.positions instanceof Float32Array) || payload.positions.length !== (end - start) * dimension) {
      throw Object.assign(new Error(`Embedding '${path}' rows did not read one row per cell`), { code: 'read-one-per-cell' });
    }
    return payload;
  }

  /**
   * The cell-order digest of one embedding over the open cells, by its route
   * (`obsm/{i}/{cols}`): its stored values, each cell named by its original
   * position, summed in the reader worker as they were read
   * (`cell-order-digest.js`). The same cells of the same file digest alike
   * whatever order they were opened, grown or cut in. The route
   * `CELL_ORDER_NAMES_ROUTE` digests the open cells' obs names instead (the
   * names basis, when no embedding the file stores is shown).
   *
   * @param {string} path
   * @param {{of?: {kept: Uint32Array|null}|null, signal?: AbortSignal|null}} [options] - `of`: these cells of the file
   *   in place of the open ones (`AnnDataReaderClient.readCellOrderDigest`)
   * @returns {Promise<string>}
   */
  async getCellOrderDigest(path, { of = null, signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    if (path === CELL_ORDER_NAMES_ROUTE) {
      const digest = await this._loader.readCellOrderDigest(null, null, { of, signal });
      this._assertLifecycleGeneration(generation);
      return digest;
    }
    const route = parseMappingEmbeddingPath(path);
    const item = route === null ? undefined : this._candidates?.obsm[route.obsmIndex];
    if (item === undefined) throw Object.assign(new RangeError(`This dataset has no embedding '${path}'.`), { code: 'embedding-missing' });
    const { columns } = this._resolveEmbeddingRef({ key: item.key, columns: route.columns });
    const digest = await this._loader.readCellOrderDigest(item.key, columns, { of, signal });
    this._assertLifecycleGeneration(generation);
    return digest;
  }

  /**
   * Rows `[start, end)` of one vector field, by its route
   * (`getVectorPayload`), scaled as the whole field is, with their largest
   * magnitude.
   *
   * @param {string} path
   * @param {number} dimension
   * @param {[number, number]} rows
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{vectors: Float32Array, maxMagnitude: number}>}
   */
  async getVectorRows(path, dimension, rows, { signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const [start, end] = this._requireRows(rows, `Vector field '${path}'`);
    const route = parseMappingVectorPath(path);
    const vectorItem = route === null ? undefined : this._candidates?.obsm[route.vectorIndex];
    const embeddingItem = route === null ? undefined : this._candidates?.obsm[route.embeddingIndex];
    if (vectorItem === undefined || embeddingItem === undefined) throw Object.assign(new RangeError(`This dataset has no vector route '${path}'.`), { code: 'vector-route-missing' });
    const embeddingRef = { key: embeddingItem.key, columns: route.embeddingColumns };
    const resolved = resolveVectorBinding(this._candidates, { key: vectorItem.key, embedding: embeddingRef });
    if (!resolved.ok || resolved.path !== path || resolved.dimension !== dimension) {
      throw Object.assign(new RangeError(`Cannot draw vector field '${path}' at ${dimension}D.`), { code: 'vector-field-dimension' });
    }
    const payload = await this._loader.readVectorField(
      vectorItem.key,
      route.vectorColumns,
      { key: embeddingItem.key, columns: this._resolveEmbeddingRef(embeddingRef).columns },
      this._defaults.normalizeEmbeddings !== false,
      { signal, rows: [start, end], turned: this._isTurned(embeddingRef) }
    );
    this._assertLifecycleGeneration(generation);
    if (!(payload.vectors instanceof Float32Array) || payload.vectors.length !== (end - start) * dimension) {
      throw Object.assign(new Error(`Vector field '${vectorItem.key}' rows did not read one vector per cell`), { code: 'read-one-per-cell' });
    }
    return payload;
  }

  /**
   * Rows `[start, end)` of one gene, by its route (`getGeneValues`): the
   * gene on those cells only, reading what they need
   * (`AnnDataReader.getMatrixColumn`, `rows`).
   *
   * @param {string} path
   * @param {[number, number]} rows
   * @param {{signal?: AbortSignal|null, owner?: string|null}} [options]
   * @returns {Promise<Float32Array>}
   */
  async getGeneValueRows(path, rows, { signal = null, owner = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const [start, end] = this._requireRows(rows, `Gene '${path}'`);
    const route = await this._geneRoute(path, generation);
    const column = await this._loader.getMatrixColumn(route.element, route.gene, { signal, owner, rows: [start, end] });
    this._assertLifecycleGeneration(generation);
    if (!(column instanceof Float32Array) || column.length !== end - start) {
      throw Object.assign(new Error(`Gene '${path}' rows did not read one value per cell`), { code: 'read-one-per-cell' });
    }
    return column;
  }

  /**
   * The entries the genes at `paths` hold, as far as the reader knows
   * without a read (`AnnDataReader.countedGeneEntries`).
   *
   * @param {ReadonlyArray<string>} paths - Gene routes of one matrix, as `getGeneValues`
   * @returns {Promise<Array<number|null>>}
   */
  async getCountedGeneEntries(paths) {
    const generation = this._captureLifecycleGeneration();
    const { element, genes } = await this._geneRoutesOf(paths, generation, 'A count of entries');
    return this.countedGeneEntries(element, genes);
  }

  /** The same of genes by their positions in the matrix `element`. */
  countedGeneEntries(element, genes) {
    return this._loader.countedGeneEntries(element, [...genes]);
  }

  /**
   * What reading the gene at `path` costs now, before it is read
   * (`AnnDataReader.geneReadPlan`): for a matrix stored cell by cell whose
   * gene index is not built yet, the whole-matrix read the first gene needs.
   *
   * @param {string} path - A gene route, as `getGeneValues`
   * @returns {Promise<Object|null>} Null when the loader cannot tell
   */
  async getGeneReadPlan(path) {
    const generation = this._captureLifecycleGeneration();
    if (typeof this._loader.geneReadPlan !== 'function') return null;
    const route = await this._geneRoute(path, generation);
    const plan = await this._loader.geneReadPlan(route.element);
    this._assertLifecycleGeneration(generation);
    return plan;
  }

  /**
   * Whether the obs column `key`, named like the cells' total counts, is
   * their total in the matrix `element` (`anndata/reader/named-totals.js`).
   *
   * @param {string} element
   * @param {string} key
   * @param {{signal?: AbortSignal|null}} [options]
   */
  namedTotalsAgree(element, key, options) {
    return this._loader.namedTotalsAgree(element, key, options);
  }

  /** The same of the matrix of the gene at `path` (a gene route, as `getGeneValues`). */
  async getNamedTotalsAgree(path, key, options) {
    const generation = this._captureLifecycleGeneration();
    const route = await this._geneRoute(path, generation);
    const answer = await this.namedTotalsAgree(route.element, key, options);
    this._assertLifecycleGeneration(generation);
    return answer;
  }

  /**
   * The gene sample the gene at `path` is read for
   * (`AnnDataReader.geneSampleOf`): `{cells, of}` when its matrix's genes
   * are read for the first open cells only, else null.
   *
   * @param {string} path - A gene route, as `getGeneValues`
   * @param {{held?: boolean, signal?: AbortSignal|null}} [options] - `held`: once they are read for some cell
   * @returns {Promise<{cells: number, of: number}|null>}
   */
  async getGeneSample(path, options = {}) {
    if (typeof this._loader.geneSampleOf !== 'function' || this.geneSample() === null) return null;
    const generation = this._captureLifecycleGeneration();
    const route = await this._geneRoute(path, generation);
    const sample = await this._loader.geneSampleOf(route.element, options);
    this._assertLifecycleGeneration(generation);
    return sample;
  }

  /**
   * What reading the matrix of the gene at `path` for the first `target`
   * open cells costs beyond the gene sample (`AnnDataReader.geneSampleCost`),
   * or null.
   *
   * @param {string} path
   * @param {number} target
   * @param {{geneTime?: {ms: number, spentBytes: number, spentRequests?: number}|null}} [options]
   */
  async getGeneSampleCost(path, target, options = {}) {
    if (typeof this._loader.geneSampleCost !== 'function') return null;
    const generation = this._captureLifecycleGeneration();
    const route = await this._geneRoute(path, generation);
    const cost = await this._loader.geneSampleCost(route.element, target, options);
    this._assertLifecycleGeneration(generation);
    return cost;
  }

  /**
   * Read genes of the matrix of the gene at `path` for the first `target`
   * open cells (`AnnDataReader.growGeneSample`), building each step by
   * reading that gene; what is read stays when `signal` stops the rest.
   *
   * @param {string} path
   * @param {number} target
   * @param {{signal?: AbortSignal|null, onStep?: ((sample: Object|null, cells: number) => void)|null, topUp?: boolean}} [options]
   *   `topUp`: the page filling the gene time (`DataState.topUpGeneSample`), not a person's count
   * @returns {Promise<Object|null>} The gene sample now
   */
  async growGeneSample(path, target, { signal = null, onStep = null, topUp = false } = {}) {
    const generation = this._captureLifecycleGeneration();
    const route = await this._geneRoute(path, generation);
    const sample = await this._loader.growGeneSample(route.element, target, { signal, gene: route.gene, onStep, topUp });
    this._assertLifecycleGeneration(generation);
    return sample;
  }

  /**
   * One gene's non-zero entries, by its payload path (as `getGeneValues`):
   * `{length, indices: Uint32Array, values: Float32Array}`, the dense
   * column's values bit for bit, about 45 times fewer bytes for a median
   * gene. What an analysis computes from; nothing is installed in field
   * state.
   *
   * @param {string} path
   * @param {{signal?: AbortSignal|null, owner?: string|null}} [options] -
   *   `owner`: the job the read is for
   * @returns {Promise<{length: number, indices: Uint32Array, values: Float32Array}>}
   */
  async getGeneSparseValues(path, { signal = null, owner = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const route = await this._geneRoute(path, generation);
    // Not shared between callers: each owns (and may transfer) its arrays.
    // Callers of one task still reach the reader as one request, which reads
    // a gene once (`AnnDataReaderClient.getMatrixColumnSparse`).
    const result = await this._loader.getMatrixColumnSparse(route.element, route.gene, { signal, owner });
    this._assertLifecycleGeneration(generation);
    return result;
  }

  /** The route of one gene payload path, checked against its gene list. @private */
  async _geneRoute(path, generation) {
    const route = this._resolveGeneRoute(path, 'gene');
    const names = await this._geneNames(route);
    this._assertLifecycleGeneration(generation);
    if (route.gene >= names.names.length) {
      throw Object.assign(new RangeError(`This file has no gene ${route.gene} in ${route.element}.`), { code: 'gene-missing' });
    }
    return route;
  }

  /**
   * Some genes' values in some cells (`AnnDataReader.getMatrixCellSubset`):
   * read by cell -- the cells' rows -- or by gene, whichever decodes less, so
   * an analysis of a few thousand cells reads those cells' entries instead of
   * every gene whole, and one of many cells reads the genes' entries.
   *
   * @param {ReadonlyArray<string>} paths - Gene payload paths of one matrix
   *   (`getGeneValues`), each gene once
   * @param {ArrayLike<number>} cells - Distinct cell positions
   * @param {{signal?: AbortSignal|null, owner?: string|null, runGenes?: number|null}} [options] -
   *   `owner`: the job the read is for
   * @returns {Promise<{pointers: Float64Array, cellIndex: Int32Array, values: Float32Array}>}
   *   Gene `g` (of `paths`) has entries `pointers[g]` to `pointers[g + 1]`,
   *   each at position `cellIndex[k]` of `cells`, ascending
   */
  async getGeneCellSubset(paths, cells, { signal = null, owner = null, runGenes = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const { element, genes } = await this._geneRoutesOf(paths, generation, 'A cell subset');
    const subset = await this._loader.getMatrixCellSubset(element, cells, genes, { signal, owner, runGenes });
    this._assertLifecycleGeneration(generation);
    return subset;
  }

  /**
   * The matrix and positions of genes of one matrix, by their payload paths
   * (`getGeneValues`), each checked against its gene list. @private
   */
  async _geneRoutesOf(paths, generation, what) {
    if (!Array.isArray(paths) || paths.length === 0) {
      throw new ContractError('genes-none', `${what} reads at least one gene.`);
    }
    const routes = paths.map(path => this._resolveGeneRoute(path, 'gene'));
    const element = routes[0].element;
    if (routes.some(route => route.element !== element)) {
      throw Object.assign(new RangeError(`${what} reads the genes of one expression matrix.`), { code: 'genes-one-matrix' });
    }
    const names = await this._geneNames(routes[0]);
    this._assertLifecycleGeneration(generation);
    for (const route of routes) {
      if (route.gene >= names.names.length) {
        throw Object.assign(new RangeError(`This file has no gene ${route.gene} in ${element}.`), { code: 'gene-missing' });
      }
    }
    return { element, genes: routes.map(route => route.gene) };
  }

  /**
   * Whether this dataset's genes can be delivered to analysis workers over
   * a gene route (`gene-delivery.js`): its reader runs in a worker.
   *
   * @returns {boolean}
   */
  deliversGenes() {
    return typeof this._loader?.deliverMatrixColumnsSparse === 'function';
  }

  /**
   * Open gene route `id` in the reader: `ports`, one per analysis worker,
   * are the reader's ends of the route's channels.
   *
   * @param {string} id
   * @param {MessagePort[]} ports
   */
  openGeneRoute(id, ports) {
    return this._loader.openGeneRoute(id, ports);
  }

  /** The new port of route `id`'s worker `worker`, replaced by the pool. */
  replaceGeneRoutePort(id, worker, port, generation) {
    return this._loader.replaceGeneRoutePort(id, worker, port, generation);
  }

  /** Let route `id` go. */
  closeGeneRoute(id) {
    return this._loader.closeGeneRoute(id);
  }

  /**
   * Genes' non-zero entries, by their payload paths (one matrix), delivered
   * to the analysis workers `delivery` names (`gene-delivery.js`); what
   * arrives here is only each gene's bytes.
   *
   * @param {ReadonlyArray<string>} paths
   * @param {Object} delivery
   * @param {{signal?: AbortSignal|null, owner?: string|null}} [options]
   * @returns {Promise<{bytes: number[]}>}
   */
  async deliverGeneColumns(paths, delivery, { signal = null, owner = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const { element, genes } = await this._geneRoutesOf(paths, generation, 'A gene delivery');
    const delivered = await this._loader.deliverMatrixColumnsSparse(element, genes, delivery, { signal, owner });
    this._assertLifecycleGeneration(generation);
    return delivered;
  }

  /**
   * Present exactly the computed elements `requests` name beside the
   * dataset's own (the reader's `mount`), and take what changed into this
   * adapter (`applyMount`). Resolves to `{snapshot, changed}`: the reader's
   * `MountSnapshot`, and `applyMount`'s answer.
   *
   * `ownFieldKeys`, when given, are the keys of the person's own fields
   * (made on the page, or a field renamed there), told to the reader first
   * (`setOwnFieldKeys`): an obsm column one of them names is not listed
   * beside it.
   *
   * @param {Array<Object>} requests
   * @param {{signal?: AbortSignal|null, ownFieldKeys?: ReadonlyArray<string>|null}} [options]
   * @returns {Promise<{snapshot: Object, changed: Object}>}
   */
  async mount(requests, { signal = null, ownFieldKeys = null } = {}) {
    if (ownFieldKeys !== null) await this._loader.setOwnFieldKeys(ownFieldKeys);
    const snapshot = await this._loader.mount(requests, { signal });
    return { snapshot, changed: await this.applyMount(snapshot) };
  }

  /**
   * Take a mount into this adapter (`MountSnapshot`, the reader's): the
   * data-mapping catalog is assembled again from the snapshot's probes with
   * the embedding slots the opening resolved (what a matrix's values told
   * before is kept); the obs fields that joined are described and those
   * that left go, every other field as it is. The obsm column fields follow
   * the snapshot's listing (`obsmFields`): those of an element that joined
   * join, those of one that left (or columns past a narrower one's width)
   * leave, and those of an element another one is under now are replaced;
   * `changed.fields` names them with the obs columns. The vector fields the catalog
   * binds are recorded again; and what was cached of an element that
   * changed is let go. The mounted keys follow the file's in every list, so
   * a stored element keeps its place (`obsm/{i}`, a field's index).
   *
   * What the page does next is its own: adopt `getMappingCandidates()`
   * (`state.adoptMappingCandidates`), install a layout provider over it,
   * `DimensionManager.rebind`, and add or drop the fields in its lists.
   *
   * @param {Object} snapshot
   * @returns {Promise<{fields: {added: string[], removed: string[], replaced: string[]},
   *   obsm: {added: string[], removed: string[], replaced: string[]},
   *   obsp: {added: string[], removed: string[], replaced: string[]},
   *   var: {added: Array<{key: string, modality: string|null}>, removed: Array<{key: string, modality: string|null}>, replaced: Array<{key: string, modality: string|null}>},
   *   uns: {added: string[], removed: string[], replaced: string[]}}>}
   */
  async applyMount(snapshot) {
    if (this._candidates === null || this._metadata === null) throw Object.assign(new Error('A mount is taken once the dataset is open.'), { code: 'adapter-mount-after-open' });
    const generation = this._captureLifecycleGeneration();
    const of = slot => Object.fromEntries(['added', 'removed', 'replaced'].map(change => [
      change,
      snapshot[change].filter(ref => ref.slot === slot).map(ref => (slot === 'var' ? { key: ref.key, modality: ref.modality ?? null } : ref.key)),
    ]));
    const changed = { fields: of('obs'), obsm: of('obsm'), obsp: of('obsp'), var: of('var'), uns: of('uns') };
    // The catalog, from the mount's probes; a matrix's counts, read once, are the file's whatever is mounted.
    const probes = withMatrixFacts(snapshot.probes, this._countedProbes);
    const described = describeAnnDataProbes(probes);
    if (described.nObs !== this._loader.nObs) throw Object.assign(new Error('AnnData mapping probes must describe the loader cell axis exactly'), { code: 'adapter-mapping-probes' });
    const candidates = this._assembleCandidates(described, this._mappingResolution);
    // The fields: those that left go with what was read of them; those that joined are described.
    const mounted = mountedObsKeys(snapshot.results);
    // The obsm column fields: kept while their element is (and they are listed), else described anew.
    const obsmChanged = new Set([...changed.obsm.removed, ...changed.obsm.replaced]);
    const obsmBefore = new Map((this._obsFieldsMetadata ?? []).filter(field => field.obsm !== null).map(field => [field.key, field]));
    const obsmKept = new Map([...obsmBefore].filter(([, field]) => !obsmChanged.has(field.obsm.key)));
    const obsmNow = await this._describeObsmColumnFields(snapshot.obsmFields, obsmKept, generation);
    const obsmListed = new Set(obsmNow.map(field => field.key));
    joinFieldChanges(changed.fields, {
      added: obsmNow.filter(field => !obsmBefore.has(field.key)).map(field => field.key),
      removed: [...obsmBefore.keys()].filter(key => !obsmListed.has(key)),
      replaced: obsmNow.filter(field => obsmBefore.has(field.key) && !obsmKept.has(field.key)).map(field => field.key),
    });
    const gone = new Set([...changed.fields.removed, ...changed.fields.replaced]);
    const joined = [...changed.fields.added, ...changed.fields.replaced].filter(key => !obsmListed.has(key));
    const described_fields = new Map(await Promise.all(joined.map(async key => [key, await this._describeObsField(key, generation)])));
    this._assertLifecycleGeneration(generation);
    this._describedObsm = described.obsm;
    this._candidates = candidates;
    this._mountedProbes = snapshot.probes;
    if (this._candidatesCompleted !== null) this._candidatesCompleted = this._countedProbes === null ? null : Promise.resolve(candidates);
    this._mountedObsKeys = mounted;
    for (const key of gone) this._deleteObsFieldDataCache(key);
    const kept = new Map((this._obsFieldsMetadata ?? []).filter(field => field.obsm === null && !gone.has(field.key)).map(field => [field.key, field]));
    const obsNow = this._shownObsKeys().map(key => described_fields.get(key) ?? kept.get(key)).filter(field => field !== undefined);
    this._obsFieldsMetadata = fieldsInMountOrder([...obsNow, ...obsmNow], snapshot.results);
    this._noteObsFields();
    // Once the dataset's identity is made, the metadata is that identity: its fields are listed as an identity lists them.
    if (this._directIdentityFinalized) this._metadata.obs_fields = this._identityObsFields();
    await this._computeVectorFieldsMetadata(generation);
    // A gene of a matrix that changed, being read: whoever asks from now on reads the one under its name now.
    const matrices = new Set([...snapshot.removed, ...snapshot.replaced].filter(ref => ref.slot === 'layers').map(matrixPath));
    if (matrices.size > 0) for (const inFlight of [...this._geneExpressionInFlight.keys()]) if (matrices.has(JSON.parse(inFlight)[0])) this._geneExpressionInFlight.delete(inFlight);
    // What was cached of an element that changed: a graph's edges by its key, coordinates by their
    // embedding (a vector field's route names positions, which a mounted key that left may have moved).
    for (const key of [...changed.obsp.removed, ...changed.obsp.replaced]) this._connectivityCache.delete(key);
    this._dropCoordinatesOf(new Set([...changed.obsm.removed, ...changed.obsm.replaced]));
    return changed;
  }

  /**
   * Claim the waits on the person this dataset's reads meet while `claim`
   * answers its wait for one (`AnnDataReaderClient.claimWaitsOnPerson`):
   * work reading the dataset outside a dispatch's own code (a computation's
   * long work) claims them for as long as it reads. Returns the remover.
   *
   * @param {() => (<T>(answer: Promise<T>) => Promise<T>)|null} claim
   * @returns {() => void}
   */
  claimWaitsOnPerson(claim) {
    return this._loader.claimWaitsOnPerson(claim);
  }

  /**
   * The computed results of the open dataset (`kept/computed-store.js`),
   * written and read by its reader. `computedClaim(id, code)`: the record of
   * the result's values of that code kept, or a write to store them with.
   */
  computedClaim(id, code) {
    return this._loader.computedClaim(id, code);
  }

  /** Store one element of the result being written; its digest and what a list needs of it. */
  computedPut(write, spec, options) {
    return this._loader.computedPut(write, spec, options);
  }

  /** The result is whole: its record. */
  computedFinish(write, said) {
    return this._loader.computedFinish(write, said);
  }

  /** Stop writing a result. */
  computedAbort(write) {
    return this._loader.computedAbort(write);
  }

  /** Keep a run's array aside while it runs (a spilled output stream): `{spill, bytes, writeMs}`. */
  computedSpill(handoff, options) {
    return this._loader.computedSpill(handoff, options);
  }

  /** Fill a run's stream from its scratch, block by block, through the stream's target. */
  computedStreamSpill(spill, options) {
    return this._loader.computedStreamSpill(spill, options);
  }

  /** Let a run's scratch go. */
  computedDropSpill(spill) {
    return this._loader.computedDropSpill(spill);
  }

  /** Whether the values of `code` of a result (null: any) are kept: `{id, code, method, elements}`, null, or undefined while the browser's storage gives no answer. */
  computedRecord(id, code, options) {
    return this._loader.computedRecord(id, code, options);
  }

  /** One element of a kept result, whole: `{parts, literals}`. */
  computedRead(id, element, options) {
    return this._loader.computedRead(id, element, options);
  }

  /** Name the cells a computation runs on: `{digest, n}` (`anndata/reader/compute-reads.js`). */
  defineScope(cells) {
    return this._loader.defineScope(cells);
  }

  /** The work that named each of the scopes `digests` (`defineScope`, once each) has ended, with a result or without. */
  releaseScopes(digests) {
    return this._loader.releaseScopes(digests);
  }

  /** The cells of a scope by its digest, ascending original positions; null when they are not known here. */
  scopeCells(digest) {
    return this._loader.scopeCells(digest);
  }

  /**
   * The digest of a gene axis's names in their order (`anndata/var-axes.js`);
   * null where the file has no such axis.
   *
   * @param {string} axis - `varAxisRoute`'s
   * @returns {Promise<string|null>}
   */
  async geneOrder(axis) {
    try {
      return geneOrderDigest((await this._loader.readVarNames(axis, null)).index);
    } catch (error) {
      if (error?.code === 'var-axis-no-raw' || error?.code === 'modality-unknown') return null;
      throw error;
    }
  }

  /** Fill an array a computation holds with a latent space's rows at a scope's cells. */
  fillObsmRows(key, options) {
    return this._loader.fillObsmRows(key, options);
  }

  /**
   * The column a computation reads of the element an obsm column field is
   * of (`fillObsmRows` `columns`): an array's column is its place there,
   * which the reader's listing says (`at`); a data frame's is its place in
   * the frame's column order, known from the reader's listing when every
   * column of the frame is listed (each listed in order). Null for a field that is no obsm column, and for a frame
   * column of a frame one of whose columns is not listed (`obs` holds its
   * name): its place is not known then.
   *
   * @param {string} key - The field's key
   * @returns {number|null}
   */
  obsmColumnIndex(key) {
    const obsm = this._obsFieldsMetadata?.find(field => field.key === key)?.obsm ?? null;
    if (obsm === null) return null;
    const listing = this._loader.obsmFields;
    const placed = listing.fields.find(field => field.key === key)?.at ?? null;
    if (placed !== null) return placed;
    if (listing.unlisted.some(item => item.obsm === obsm.key && item.column !== null)) return null;
    const at = listing.fields.filter(field => field.obsm === obsm.key).findIndex(field => field.column === obsm.column);
    return at < 0 ? null : at;
  }

  /**
   * The columns of obsm the field list does not offer, and the elements
   * that offer none, each with why in one sentence (the reader's listing):
   * what the field list's (i) names.
   *
   * @returns {ReadonlyArray<{key: string|null, obsm: string, column: number|string|null, why: string}>}
   */
  unlistedObsmColumns() {
    return this._loader.obsmFields.unlisted;
  }

  /** Fill an array a computation holds with an obs column at a scope's cells: a categorical's codes, or its numbers. */
  fillObsValues(key, options) {
    return this._loader.fillObsValues(key, options);
  }

  /** Fill an array a computation holds with a boolean var column of a gene axis, one u8 a gene. */
  fillVarFlags(key, options) {
    return this._loader.fillVarFlags(key, options);
  }

  /** Fill an array a computation holds with a dense varm array of a gene axis, whole: a row a gene. */
  fillVarmRows(key, options) {
    return this._loader.fillVarmRows(key, options);
  }

  /** How many genes a boolean var column of a gene axis marks. */
  varFlagCount(key, options) {
    return this._loader.varFlagCount(key, options);
  }

  /** Fill an array a computation holds with the gene families of each gene of an axis, by its name. */
  fillGeneFamilies(options) {
    return this._loader.fillGeneFamilies(options);
  }

  /** The cells a modality measured, ascending original positions; null when it measured every cell. */
  modalityCells(name, options) {
    return this._loader.modalityCells(name, options);
  }

  /** The code of the barcode in the name of every cell of the dataset, by original position. */
  cellBarcodes(options) {
    return this._loader.cellBarcodes(options);
  }

  /** The files of every droplet of the capture this dataset is of, where what was opened holds them, or null. @returns {import('./raw-droplets-files.js').RawDroplets|null} */
  get rawDroplets() {
    return this._loader.rawDroplets ?? null;
  }

  /** The keys the open file stores in one group (`obs`, `var`, `raw.var`, `obsm`, `varm`, `raw.varm`, `obsp`, `uns`), of a modality's own. */
  storedKeys(slot, options) {
    return this._loader.storedKeys(slot, options);
  }

  /**
   * The gene names of a gene axis: `names` as this dataset lists them
   * (unique, by the data mapping's rule), `given` as the file gives them,
   * and, where the var column `column` names the genes, the index beside
   * them (`ids`). The axis is `var` (X and its layers) or `raw` (`raw.X`),
   * of `modality`'s own in a dataset of several.
   *
   * @param {'var'|'raw'} axis
   * @param {{modality?: string|null, column?: string|null}} [options]
   * @returns {Promise<import('./gene-names.js').AxisGeneNames>}
   */
  async geneNamesOf(axis, { modality = null, column = null } = {}) {
    return this._geneNames({ varAxis: varAxisRoute(modality, axis), column });
  }

  /** What a computation's reads of the file's elements fetch from its store, in bytes. */
  storedReadBytes(refs, options) {
    return this._loader.storedReadBytes(refs, options);
  }

  /** Measure the round trip to the dataset's host while the page rests, where the next pass is priced at it: whether that shortened a price. */
  measureLinkAtRest(options) {
    return this._loader.measureLinkAtRest(options);
  }

  /** Entries a computation's graph read keeps asked for ahead, as the reader judges its link now. */
  graphReadAhead(options) {
    return this._loader.graphReadAhead(options);
  }

  /** What a neighbor graph among a scope's cells takes to hold. */
  graphShape(key, options) {
    return this._loader.graphShape(key, options);
  }

  /** Fill the arrays a computation holds with a neighbor graph among a scope's cells, in rows. */
  fillGraph(key, options) {
    return this._loader.fillGraph(key, options);
  }

  /** An `uns` record with its arrays; null when the dataset has none there. */
  readUns(path, options) {
    return this._loader.readUns(path, options);
  }

  /** The graphs of groups (PAGA) `uns` holds, stored and computed, listed from their metadata. */
  listAbstractions(options) {
    return this._loader.listAbstractions(options);
  }

  /** One graph of groups of `uns` as edges, with its column's categories now and why it is not drawn; null when there is none. */
  readPaga(key, options) {
    return this._loader.readPaga(key, options);
  }

  /** The root a file stores for a pseudotime (`uns['iroot']`) as a cell; null when there is none. */
  storedRoot(options) {
    return this._loader.storedRoot(options);
  }

  /** Whether an element the file stores is the shape a structure of a result is: `{fits, why}`. */
  storedElementFits(ref, structure, options) {
    return this._loader.storedElementFits(ref, structure, options);
  }

  /**
   * One gene of a matrix by its position on the matrix's gene axis, at the
   * open cells in their order: the matrix as a computation names it (its path
   * in the store), whatever matrix the genes shown are of.
   *
   * @param {string} element
   * @param {number} gene
   * @param {{signal?: AbortSignal|null, owner?: string|null}} [options]
   * @returns {Promise<Float32Array>} The caller's own
   */
  matrixGene(element, gene, options) {
    return this._loader.getMatrixColumn(element, gene, options);
  }

  /**
   * The gene sample a gene of a matrix is read for
   * (`AnnDataReader.geneSampleOf`), the matrix named as `matrixGene` names
   * it: `{cells, of}`, or null when its genes are read for every open cell.
   *
   * @param {string} element
   * @returns {Promise<{cells: number, of: number}|null>}
   */
  async matrixGeneSample(element) {
    return this.geneSample() === null ? null : this._loader.geneSampleOf(element);
  }

  /** What a run of a pass over a matrix is planned and priced by (`anndata/reader/matrix-pass.js`). */
  matrixPassFacts(element, options) {
    return this._loader.matrixPassFacts(element, options);
  }

  /** The entries of each major of a pass over a matrix, which its cut is made from. */
  matrixPassMajors(element, options) {
    return this._loader.matrixPassMajors(element, options);
  }

  /** Fill an array a computation holds with the scope row of each pass row. */
  fillPassOrder(element, options) {
    return this._loader.fillPassOrder(element, options);
  }

  /** Fill a run's stream with a matrix, block by block, through the stream's target. */
  streamMatrix(element, options) {
    return this._loader.streamMatrix(element, options);
  }

  /** Hold a matrix pass a run held (`streamMatrix`'s `hold`) in `bytes` at most from now on, or let it go (0). */
  heldPassWithin(name, bytes) {
    return this._loader.heldPassWithin(name, bytes);
  }

  /** Which results a tab (`{kind: 'tab'}`) or a saved state (`{kind: 'history', id}`) refers to from now on, and the scopes they are computed on. */
  computedRefer(holder, ids, scopes = []) {
    return this._loader.computedRefer(holder, ids, scopes);
  }

  /** Name who has a computed result made when a read finds its values not here (the reader's `setNotMadeHandler`). */
  setNotMadeHandler(handler) {
    this._loader.setNotMadeHandler(handler);
  }

  /** Name who is told of each computed result that no longer waits for the browser's storage (the reader's `setSettledHandler`). */
  setSettledHandler(handler) {
    this._loader.setSettledHandler(handler);
  }

  /** Name who looks again for computed results once the browser's storage answers (the reader's `setAnsweredHandler`). */
  setAnsweredHandler(handler) {
    this._loader.setAnsweredHandler(handler);
  }

  /**
   * Whether `other` is an adapter of the same reader: the open dataset
   * read again with other cells has a new adapter over the reader it had
   * (`anndata-file-source.js` `reopenCells`), and what is mounted in a
   * reader is that reader's whichever adapter asks.
   *
   * @param {unknown} other
   * @returns {boolean}
   */
  sharesReaderWith(other) {
    return other instanceof BaseAnnDataAdapter && other._loader === this._loader;
  }

  /** The results its reader presents, by id (the reader's `mountedIds`). */
  mountedIds() {
    return this._loader.mountedIds;
  }

  /**
   * Some genes in some cells (`getGeneCellSubset`), each run of genes
   * delivered to the analysis worker `delivery` names.
   *
   * @param {ReadonlyArray<string>} paths
   * @param {ArrayLike<number>} cells
   * @param {Object} delivery
   * @param {{signal?: AbortSignal|null, owner?: string|null, runGenes?: number|null}} [options]
   * @returns {Promise<{bytes: number}>}
   */
  async deliverGeneCellSubset(paths, cells, delivery, { signal = null, owner = null, runGenes = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const { element, genes } = await this._geneRoutesOf(paths, generation, 'A cell subset');
    const delivered = await this._loader.deliverMatrixCellSubset(element, cells, genes, delivery, { signal, owner, runGenes });
    this._assertLifecycleGeneration(generation);
    return delivered;
  }

  /**
   * The latent space and categorical field an outlier route names
   * (`outliers/{obsm}/{field}`: `obsm` is the latent space's catalog
   * position, `field` the field's position in the obs field list),
   * checked. @private
   */
  _outlierRoute(path) {
    const route = parseMappingLatentPath(path);
    const item = route === null ? undefined : this._candidates?.obsm[route.obsmIndex];
    if (item === undefined) {
      throw Object.assign(new RangeError(`This dataset has no outlier route '${path}'.`), { code: 'outlier-route-missing' });
    }
    const reason = latentCandidateReason(item);
    if (reason !== null) {
      throw new MappingLoadError(item.key, reason, `obsm['${item.key}'] ${reason}.`);
    }
    const field = this._obsFieldsMetadata?.[route.fieldIndex];
    if (field === undefined || field.kind !== 'category') {
      throw Object.assign(new RangeError(`This dataset has no categorical obs field ${route.fieldIndex}.`), { code: 'categorical-field-missing' });
    }
    if (this._outliers === null) throw Object.assign(new Error('Outlier quantiles are available once the dataset is open.'), { code: 'outliers-before-open' });
    return { item, field, width: obsmWidth(item) };
  }

  /**
   * What getting one field's outlier quantiles costs, before anything is
   * read (`OutlierQuantileSource.describe`): read from the file, computed
   * from a latent space the reader keeps, or computed by reading the whole
   * latent space (and how many bytes that is).
   *
   * @param {string} path - The field's outlier route
   * @param {{signal?: AbortSignal|null}} [options]
   */
  async describeLatentOutlierQuantiles(path, { signal = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const { item, field, width } = this._outlierRoute(path);
    const plan = await this._outliers.describe({ latentKey: item.key, width, fieldKey: field.key, signal });
    this._assertLifecycleGeneration(generation);
    return plan;
  }

  /**
   * The outlier quantiles of one categorical obs field in one latent space,
   * by its route: the ones the file stores, else computed in the reader
   * worker (`OutlierQuantileSource`; `data/latent-outliers.js` is the rule),
   * from the field's codes: the ones the caller already holds (`codes`, a
   * field just loaded), else the field's, read again.
   *
   * @param {string} path
   * @param {{signal?: AbortSignal|null, codes?: Uint8Array|Uint16Array|Uint32Array|null}} [options]
   *   `signal` ends this caller's wait; the computation stops once no caller
   *   still waits for it.
   * @returns {Promise<Float32Array>} NaN where a cell has none.
   */
  async getLatentOutlierQuantiles(path, { signal = null, codes = null } = {}) {
    const generation = this._captureLifecycleGeneration();
    const { item, field, width } = this._outlierRoute(path);
    return this._coalesceInFlight(
      this._latentOutlierInFlight,
      path,
      generation,
      async workSignal => {
        let fieldCodes = codes;
        let nCategories = field.categories?.length ?? null;
        if (fieldCodes === null || nCategories === null) {
          const fieldData = await this.getObsFieldData(field.key, { signal: workSignal });
          this._assertLifecycleGeneration(generation);
          const { TypedArrayClass } = categoricalStorageForDtype(
            fieldData.dtype,
            `Categorical field '${field.key}'`
          );
          fieldCodes = new TypedArrayClass(fieldData.data);
          nCategories = fieldData.categories.length;
        }
        if (!isCategoricalCodes(fieldCodes) || fieldCodes.length !== this._loader.nObs) {
          throw new ContractError('categorical-codes-per-cell', `The codes of '${field.key}' must be one narrowed code per cell.`);
        }
        const quantiles = await this._outliers.quantiles({
          latentKey: item.key,
          width,
          fieldKey: field.key,
          codes: fieldCodes,
          nCategories,
          signal: workSignal,
        });
        this._assertLifecycleGeneration(generation);
        return quantiles;
      },
      signal
    );
  }

  /**
   * Get the edges of one neighbor graph, `obsp[key]`.
   *
   * Edge extraction is the most expensive read this adapter performs, so it
   * observes its caller's cancellation at every asynchronous boundary: a
   * cancelled request is released immediately and its extraction never starts,
   * leaving no partial payload and no retained working set behind.
   *
   * The graph is checked as it is extracted (finite, non-negative, zero
   * diagonal, exactly symmetric) and never repaired. Only the graph asked
   * for last is kept: it is the one the viewer shows, which holds the same
   * payload by reference, so keeping it costs nothing and a graph no longer
   * shown is not held.
   * A graph other than the default that fails its check is a
   * `MappingLoadError` naming the key, so that one choice is refused and the
   * rest stay available.
   *
   * @param {{signal?: AbortSignal|null, key?: string}} [options] - `key`
   *   defaults to the graph the file opens with (`_defaultGraphKey`); when it
   *   opens with none, the answer is null.
   * @returns {Promise<Readonly<import('./connectivity-edges.js').ConnectivityEdges>|null>}
   *   Null when `obsp` has no such key.
   */
  async getConnectivityEdges(options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('connectivity-options-object', 'Connectivity edge options must be an object.');
    }
    const { key = this._defaultGraphKey(), readKey = null, ...rest } = options;
    const signal = getMetadataLoadSignal(
      rest,
      'Direct AnnData connectivity edges'
    );
    throwIfAborted(signal);
    if (key === null) return null;
    requireObspKey(key);
    const generation = this._captureLifecycleGeneration();
    // Check if already computed.
    if (this._connectivityCache.has(key)) {
      const cached = this._connectivityCache.get(key);
      await Promise.resolve();
      this._assertLifecycleGeneration(generation);
      throwIfAborted(signal);
      return cached;
    }

    const isDefault = key === this._defaultGraphKey();
    return awaitWithSignal(this._coalesceInFlight(
        this._connectivityInFlight,
        key,
        generation,
        async workSignal => {
          if (this._connectivityCache.has(key)) {
            this._assertLifecycleGeneration(generation);
            return this._connectivityCache.get(key);
          }
          throwIfAborted(workSignal);

          console.log(
            `[BaseAnnDataAdapter] Loading connectivity edges of obsp['${key}']...`
          );

          // The reader extracts the edges where it holds the matrix (the
          // AnnData reader worker), so checking and walking a graph of tens of
          // millions of stored values never holds the page.
          let edges;
          try {
            edges = await this._loader.getConnectivityEdges(key, { signal: workSignal, readKey });
          } catch (error) {
            this._assertLifecycleGeneration(generation);
            if (isDefault) throw error;
            throw connectivityRefusal(key, error);
          }
          this._assertLifecycleGeneration(generation);
          throwIfAborted(workSignal);

          if (edges === null) {
            console.log(
              `[BaseAnnDataAdapter] obsp['${key}'] is absent`
            );
            this._retainConnectivity(key, null);
            return null;
          }
          if (!edges || typeof edges !== 'object' || Array.isArray(edges)) {
            throw new ContractError('connectivity-loader-answer',
              'Connectivity loader must return an exact null absence or one edge list'
            );
          }
          console.log(
            `[BaseAnnDataAdapter] Extracted ${edges.nEdges} unique edges`
          );

          // One payload, shared by reference with the viewer that shows it
          // and the k-NN tool: keeping it here holds no second copy.
          const result = Object.freeze(edges);
          this._retainConnectivity(key, result);
          return result;
        },
        signal
      ), signal);
  }

  /**
   * Some open cells' neighbors in one neighbor graph, read from the file
   * by row in the reader (`getConnectivityRows`): what the k-NN tool expands
   * through, so the page never holds every cell's neighbor list. Nothing is
   * cached here: the reader's decoded chunks serve a row read again.
   *
   * @param {{key?: string, cells: Uint32Array, signal?: AbortSignal|null}} options -
   *   `key` defaults to the graph the file opens with (`_defaultGraphKey`)
   * @returns {Promise<{offsets: Uint32Array, neighbors: Uint32Array}>}
   */
  async getConnectivityRows(options) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('connectivity-options-object', 'Connectivity row options must be an object.');
    }
    const { key = this._defaultGraphKey(), cells, ...rest } = options;
    const signal = getMetadataLoadSignal(rest, 'Direct AnnData connectivity rows');
    throwIfAborted(signal);
    if (key === null) throw Object.assign(new Error('This file opens with no neighbor graph to read rows of.'), { code: 'connectivity-no-graph' });
    requireObspKey(key);
    if (!(cells instanceof Uint32Array)) throw new ContractError('connectivity-rows-cells', 'Connectivity rows are asked for by a Uint32Array of cells.');
    if (typeof this._loader.getConnectivityRows !== 'function') {
      throw new ContractError('connectivity-rows-loader', 'Direct AnnData loaders are required to implement getConnectivityRows()');
    }
    const generation = this._captureLifecycleGeneration();
    const rows = await this._loader.getConnectivityRows(key, cells, { signal });
    this._assertLifecycleGeneration(generation);
    throwIfAborted(signal);
    if (rows === null) throw Object.assign(new Error(`obsp['${key}'] is not present in this file.`), { code: 'obsp-missing' });
    return rows;
  }

  /**
   * The neighbor graph the file opens with: the one a launch named
   * (`defaults.knn`, null for none), else the default rule's
   * (`defaultGraph`: `connectivities`, else Seurat's `<modality>_snn`).
   *
   * @returns {string|null}
   * @private
   */
  _defaultGraphKey() {
    return Object.hasOwn(this._defaults, 'knn') ? this._defaults.knn : this._ruleGraph;
  }

  /**
   * Keep one extracted graph, the one asked for last.
   *
   * @param {string} key
   * @param {Object|null} edges
   * @private
   */
  _retainConnectivity(key, edges) {
    this._connectivityCache.clear();
    this._connectivityCache.set(key, edges);
    // Kept within the budget with everything else cached here; until a view
    // draws it, it is the most recent entry and the others go first.
    this._trimCaches(this._cacheBudget(), 'obs');
  }

  /**
   * The summary of one neighbor graph the candidate catalog lists, by its
   * position in `candidates.obsp` (its route `obsp/{p}`). The graph is
   * read and checked to count its edges; a graph that is unusable, absent or
   * fails its check is a `MappingLoadError` naming the key.
   *
   * @param {number} obspIndex
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Readonly<Object>>}
   */
  async getMappedConnectivitySummary(obspIndex, options = {}) {
    const item = this.getMappingCandidates().obsp[obspIndex];
    if (item === undefined) {
      throw Object.assign(new RangeError(`This file has no obsp entry ${obspIndex}.`), { code: 'obsp-missing' });
    }
    if (!item.usable) {
      throw new MappingLoadError(
        item.key,
        item.reason,
        `obsp['${item.key}'] ${item.reason}.`
      );
    }
    const edges = await this.getConnectivityEdges({
      signal: options.signal ?? null,
      key: item.key,
    });
    if (edges === null) {
      throw new MappingLoadError(
        item.key,
        'not present in this file',
        `obsp['${item.key}'] is not present in this file.`
      );
    }
    return Object.freeze(validateConnectivitySummary({
      n_cells: edges.nCells,
      n_edges: edges.nEdges,
      max_neighbors: edges.maxNeighbors,
    }));
  }

  /**
   * Invalidate in-flight reads and release all computed adapter caches while
   * retaining the open loader and dataset metadata.
   */
  clearCaches() {
    this._lifecycleGeneration++;
    // The reads in flight are of what this clears: stopped now, as a
    // cancellation, so they neither download for nobody nor end as failures.
    const superseded = cancelled('released', 'The read was superseded: its dataset\'s caches were cleared.');
    for (const registry of [
      this._embeddingInFlight,
      this._obsFieldDataInFlight,
      this._vectorFieldInFlight,
      this._connectivityInFlight,
      this._geneExpressionInFlight,
      this._latentOutlierInFlight,
    ]) {
      for (const entry of registry.values()) entry.cancellation.cancel(superseded);
      registry.clear();
    }
    this._geneNamesByRoute.clear();
    this._embeddingCache.clear();
    this._vectorFieldCache.clear();
    this._resetCoordinateCacheOwner();
    this._obsFieldDataCache.clear();
    this._obsFieldDataCacheBytes = 0n;
    this._connectivityCache.clear();
    this._embeddingInfo.clear();
    this._vectorInfo.clear();
  }

  /**
   * Let every cached copy go (another dataset opens): reads in flight
   * finish and are delivered; coordinates a caller pins and a graph that is
   * drawn stay.
   *
   * @returns {string[]} What was let go, in words
   */
  releaseCachedCopies() {
    return this._trimCaches(0n);
  }

  /**
   * Let go of what this adapter holds, leaving its reader open: the reader
   * read again with other cells (`AnnDataFileSource.reopenCells`) gets a new
   * adapter.
   */
  release() {
    if (this._closed) return;
    this.clearCaches();
    this._outliers?.close();
    this._closed = true;
    this._obsFieldsMetadata = null;
    this._unregisterResidentHolder();
  }

  /**
   * Close and release resources, the reader with them.
   */
  close() {
    if (this._closed) return;
    this.release();
    this._loader.close();
  }
}
