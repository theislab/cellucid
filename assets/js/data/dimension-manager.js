/**
 * Dimension Manager - the layout registry of the Cellucid viewer.
 *
 * A *layout* is one embedding the viewer can place cells with: an exact
 * `layoutKey`, its dimension (1, 2 or 3), and where its coordinates come from.
 * The layout key, not the dimension, is the identity of a view's geometry:
 * every cache below is keyed by it, and every view publishes the layout it
 * shows.
 *
 * A layout that can be shown is a *representation*. The data mapping (see
 * `data-mapping.js`) decides which registered layouts are *enabled* -- any
 * number, of any mix of dimensions -- and names at most one *default* per
 * dimension; `setRepresentations` publishes both here. A view shows exactly
 * one enabled layout; its dimension is the layout's.
 *
 * The embeddings metadata contract (dataset identity version 3) declares any
 * number of embeddings per dimension: `initFromMetadata` registers one layout
 * per declared embedding, keyed by its embedding id, enables every one, and
 * makes the embedding `defaults` names for a dimension its default.
 *
 * A source that can read any `obsm` array on request (an `.h5ad` or Zarr file
 * opened in the browser) installs a *layout provider*: a reference to an array
 * and columns that no registered layout plots is then registered on demand,
 * with origin `mapping`, the first time a mapping, a view or a session names
 * it. Registering reads nothing; positions are loaded when a view shows the
 * layout.
 *
 * Supports:
 * - Lazy loading of layout positions
 * - Positions kept with exactly the layout's components per cell (x, xy or
 *   xyz; see `data/position-layout.js`) — nothing is padded to 3D
 * - In-place normalization of positions to [-1,1] range for consistent rendering
 * - Per-view layout state tracking
 * - A least-recently-used position cache bounded by `maxPositionBytes` (by
 *   default the `positions` share of the memory model, `memory-budget.js`, as
 *   it is whenever a layout loads), in which every layout a view shows, or a
 *   caller pinned, is never evicted. The budget only decides what is evicted:
 *   a layout of any size is loaded and shown.
 * - The memory model counts the positions of layouts no view shows
 *   (`unshownBytes`) and trims them when the allowance or the working set
 *   changes, or the page is hidden (`trimUnshown`; trimmed to nothing, it
 *   also tells the renderer to drop the geometry it retains). A failed
 *   typed-array allocation evicts every unpinned layout before one retry.
 */

import { loadCellOrderDigest, loadPointsBinary } from './data-loaders.js';
import { OPENING_DIMENSIONS } from './data-mapping.js';
import { MappingLoadError } from './data-mapping-candidates.js';
import { displayTransform } from './display-transform.js';
import { publishPositionBounds, readPositionBounds, normalizePositions, requireFinitePositions } from './position-layout.js';
import { publishUnplacedCount, unplacedCountOf } from './unplaced-cells.js';
import { residencyBudgetBytes } from './memory-budget.js';
import { formatCountOf } from '../utils/format-units.js';
import { cellsSteady, trackCellWork, useOpenCells } from './open-cells-work.js';
import { CELL_ORDER_NAMES_ROUTE, cellOrderDigest } from './cell-order-digest.js';
import { allocateTypedArray } from '../utils/large-arrays.js';
import { isCancellation, cancelled, cancel } from '../utils/abort.js';
import { ContractError } from '../utils/errors.js';

const SUPPORTED_DIMENSIONS = new Set([1, 2, 3]);
const LAYOUT_ORIGINS = new Set(['identity', 'mapping']);
const LAYOUT_DESCRIPTOR_KEYS = Object.freeze([
  'dimension',
  'label',
  'layoutKey',
  'origin',
  'path',
  'provenance',
]);

/**
 * Whether one error is the engine refusing an allocation (a typed array or
 * ArrayBuffer too large for the memory left), as every engine reports it.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
function isAllocationFailure(error) {
  return error instanceof RangeError &&
    /alloc|out of memory|array buffer|invalid array length/i.test(String(error.message));
}

const FLOAT32_BYTES = Float32Array.BYTES_PER_ELEMENT;

function toSupportedDimension(value) {
  if (!Number.isInteger(value) || !SUPPORTED_DIMENSIONS.has(value)) {
    return null;
  }
  return value;
}

function requireSupportedDimension(value, label = 'Layout dimension') {
  const dimension = toSupportedDimension(value);
  if (dimension === null) {
    throw Object.assign(new RangeError(`${label} must be exactly 1, 2, or 3.`), { code: 'layout-dimension' });
  }
  return dimension;
}

/** The view that shows the dataset as it changes; only it can show no layout. */
const LIVE_VIEW_ID = 'live';

/** Rows `kept` of `positions` (`dimension` values a cell). */
function rowsPicked(positions, dimension, kept) {
  const out = allocateTypedArray(Float32Array, kept.length * dimension, 'Positions of some cells');
  for (let i = 0; i < kept.length; i++) for (let axis = 0; axis < dimension; axis++) out[i * dimension + axis] = positions[kept[i] * dimension + axis];
  return out;
}

function requireViewId(viewId) {
  if (typeof viewId !== 'string' || viewId.length === 0) {
    throw new ContractError('layout-view-id', 'View id must be a non-empty string.');
  }
  return viewId;
}

function requireLayoutKey(layoutKey, label = 'Layout key') {
  if (typeof layoutKey !== 'string' || layoutKey.length === 0) {
    throw new ContractError('layout-text', `${label} must be a non-empty string.`);
  }
  return layoutKey;
}

function requireNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContractError('layout-text', `${label} must be a non-empty string.`);
  }
  return value;
}

/**
 * Validate the provenance of a layout: the stored array and the columns of it
 * that the layout plots, or exact null when the layout has no addressable
 * source array.
 *
 * @param {unknown} provenance
 * @param {number} dimension
 * @param {string} label
 * @returns {Readonly<{key: string, columns: readonly number[]|null}>|null}
 */
function requireLayoutProvenance(provenance, dimension, label) {
  if (provenance === null) return null;
  if (
    typeof provenance !== 'object' ||
    Array.isArray(provenance) ||
    Object.keys(provenance).sort().join(',') !== 'columns,key'
  ) {
    throw new ContractError('layout-provenance',
      `${label} provenance must be null or exactly { key, columns }.`
    );
  }
  const key = requireNonEmptyString(provenance.key, `${label} provenance key`);
  const columns = provenance.columns;
  if (columns === null) {
    return Object.freeze({ key, columns: null });
  }
  if (!Array.isArray(columns) || columns.length !== dimension) {
    throw new ContractError('layout-provenance-columns',
      `${label} provenance columns must be null or exactly ${dimension} column indices.`
    );
  }
  const seen = new Set();
  for (const column of columns) {
    if (!Number.isSafeInteger(column) || column < 0 || seen.has(column)) {
      throw new ContractError('layout-provenance-columns',
        `${label} provenance columns must be distinct non-negative integers.`
      );
    }
    seen.add(column);
  }
  return Object.freeze({ key, columns: Object.freeze([...columns]) });
}

/**
 * Validate one layout descriptor without mutating any registry.
 *
 * `path` locates the layout's stored coordinates relative to the manager's
 * base URL; exact null marks a layout whose positions exist only in memory
 * and were published directly into the normalized-position cache.
 *
 * @param {unknown} descriptor
 * @returns {Readonly<{
 *   layoutKey: string,
 *   dimension: 1|2|3,
 *   label: string,
 *   path: string|null,
 *   provenance: Readonly<{key: string, columns: readonly number[]|null}>|null,
 *   origin: 'identity'|'mapping'
 * }>}
 */
function requireLayoutDescriptor(descriptor) {
  if (
    descriptor === null ||
    typeof descriptor !== 'object' ||
    Array.isArray(descriptor) ||
    Object.keys(descriptor).sort().join(',') !==
      LAYOUT_DESCRIPTOR_KEYS.join(',')
  ) {
    throw new ContractError('layout-descriptor-keys',
      'A layout descriptor must contain exactly layoutKey, dimension, ' +
      'label, path, provenance, and origin.'
    );
  }
  const layoutKey = requireLayoutKey(descriptor.layoutKey);
  const label = `Layout "${layoutKey}"`;
  const dimension = requireSupportedDimension(
    descriptor.dimension,
    `${label} dimension`
  );
  if (!LAYOUT_ORIGINS.has(descriptor.origin)) {
    throw new ContractError('layout-origin', `${label} origin must be "identity" or "mapping".`);
  }
  return Object.freeze({
    layoutKey,
    dimension,
    label: requireNonEmptyString(descriptor.label, `${label} label`),
    path: descriptor.path === null
      ? null
      : requireNonEmptyString(descriptor.path, `${label} path`),
    provenance: requireLayoutProvenance(
      descriptor.provenance,
      dimension,
      label
    ),
    origin: descriptor.origin,
  });
}

/**
 * Validate one embedding reference as this registry resolves it: an AnnData
 * array key with its 0-based columns (1 to 3 of them, distinct), or a key with
 * exact null columns for a layout that reads no obsm columns (one generated in
 * memory, or an obsm array that cannot be plotted).
 *
 * @param {unknown} ref
 * @returns {Readonly<{key: string, columns: readonly number[]|null}>}
 */
export function requireRepresentationRef(ref) {
  if (
    ref === null ||
    typeof ref !== 'object' ||
    Array.isArray(ref) ||
    Object.keys(ref).sort().join(',') !== 'columns,key'
  ) {
    throw new ContractError('layout-reference', 'A representation reference must be exactly { key, columns }.');
  }
  const key = requireNonEmptyString(ref.key, 'Representation key');
  const columns = ref.columns;
  if (columns === null) return Object.freeze({ key, columns: null });
  if (
    !Array.isArray(columns) ||
    columns.length < 1 ||
    columns.length > 3 ||
    columns.some(column => !Number.isSafeInteger(column) || column < 0) ||
    new Set(columns).size !== columns.length
  ) {
    throw new ContractError('layout-reference-columns',
      'Representation columns must be null or 1 to 3 distinct non-negative integers.'
    );
  }
  return Object.freeze({ key, columns: Object.freeze([...columns]) });
}

/**
 * Parse the embeddings metadata of a dataset identity without mutating a
 * DimensionManager. Callers may commit the returned values only after this
 * function has validated the complete candidate.
 *
 * Every item of `embeddings.items` becomes one layout, keyed by its embedding
 * id, in item order; `defaults` names each dimension's default. The exact route
 * and ordering rules are enforced by `validateDatasetIdentity`,
 * which every identity passes before its embeddings reach this parser; this
 * parser checks the structure it relies on. A dataset that stores no
 * embedding has `{items: {}, defaults: {}, default_dimension: null}`, which
 * parses to no layout and a null default dimension.
 *
 * @param {unknown} meta
 * @returns {{
 *   defaultDimension: number|null,
 *   layouts: readonly ReturnType<typeof requireLayoutDescriptor>[],
 *   defaults: ReadonlyMap<number, string>
 * }}
 */
export function parseEmbeddingMetadata(meta) {
  if (
    !meta ||
    typeof meta !== 'object' ||
    Array.isArray(meta) ||
    Object.keys(meta).sort().join(',') !== 'default_dimension,defaults,items'
  ) {
    throw Object.assign(new Error(
      'Embeddings metadata must be an object with exactly default_dimension, ' +
      'defaults, and items.'
    ), { code: 'embeddings-metadata-keys' });
  }
  const items = meta.items;
  if (!items || typeof items !== 'object' || Array.isArray(items)) {
    throw Object.assign(new Error('Embeddings metadata items must be an object.'), { code: 'embeddings-metadata-items' });
  }
  const layouts = [];
  for (const [id, item] of Object.entries(items)) {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).sort().join(',') !== 'dimension,label,path,source'
    ) {
      throw Object.assign(new Error(
        `Embedding "${id}" must contain exactly label, dimension, path, and source.`
      ), { code: 'embeddings-metadata-item-keys' });
    }
    const source = item.source;
    if (
      !source ||
      typeof source !== 'object' ||
      Array.isArray(source) ||
      Object.keys(source).sort().join(',') !== 'columns,key'
    ) {
      throw Object.assign(new Error(`Embedding "${id}" source must be exactly { key, columns }.`), { code: 'embeddings-metadata-source' });
    }
    if (typeof item.path !== 'string' || item.path.length === 0) {
      throw Object.assign(new Error(`Embedding "${id}" path must be a non-empty route.`), { code: 'embeddings-metadata-path' });
    }
    if (typeof source.key !== 'string' || source.key.length === 0) {
      throw Object.assign(new Error(`Embedding "${id}" source key must be a non-empty string.`), { code: 'embeddings-metadata-source-key' });
    }
    const dimension = requireSupportedDimension(item.dimension, `Embedding "${id}" dimension`);
    if (
      !Array.isArray(source.columns) ||
      source.columns.length !== dimension ||
      source.columns.some(column => !Number.isSafeInteger(column) || column < 0) ||
      new Set(source.columns).size !== source.columns.length
    ) {
      throw Object.assign(new Error(
        `Embedding "${id}" source columns must be ${dimension} distinct 0-based indices.`
      ), { code: 'embeddings-metadata-source-columns' });
    }
    layouts.push(requireLayoutDescriptor({
      layoutKey: id,
      dimension: item.dimension,
      label: item.label,
      path: item.path,
      provenance: { key: source.key, columns: source.columns },
      origin: 'identity',
    }));
  }

  const defaults = meta.defaults;
  if (!defaults || typeof defaults !== 'object' || Array.isArray(defaults)) {
    throw Object.assign(new Error('Embeddings metadata defaults must be an object.'), { code: 'embeddings-metadata-defaults' });
  }
  const dimensions = [...new Set(layouts.map(layout => layout.dimension))]
    .sort((left, right) => left - right);
  const expectedSlots = dimensions.map(dimension => `${dimension}d`);
  if (Object.keys(defaults).join(',') !== expectedSlots.join(',')) {
    throw Object.assign(new Error(
      'Embeddings metadata defaults must name exactly one embedding per ' +
      `dimension the items cover (${expectedSlots.join(', ')}).`
    ), { code: 'embeddings-metadata-defaults-slots' });
  }
  const defaultLayouts = new Map();
  for (const dimension of dimensions) {
    const layoutKey = defaults[`${dimension}d`];
    const layout = layouts.find(candidate => candidate.layoutKey === layoutKey);
    if (layout === undefined || layout.dimension !== dimension) {
      throw Object.assign(new Error(
        `Embeddings metadata default for ${dimension}D must name a ` +
        `${dimension}D embedding item.`
      ), { code: 'embeddings-metadata-default-item' });
    }
    defaultLayouts.set(dimension, layoutKey);
  }

  if (layouts.length === 0) {
    if (meta.default_dimension !== null) {
      throw Object.assign(new Error('default_dimension must be null when there is no embedding.'), { code: 'embeddings-metadata-default-dimension-null' });
    }
    return Object.freeze({ defaultDimension: null, layouts: Object.freeze(layouts), defaults: defaultLayouts });
  }
  const defaultDimension = toSupportedDimension(meta.default_dimension);
  if (defaultDimension == null || !defaultLayouts.has(defaultDimension)) {
    throw Object.assign(new Error(
      'default_dimension must be a dimension the embeddings defaults name.'
    ), { code: 'embeddings-metadata-default-dimension' });
  }

  return Object.freeze({
    defaultDimension,
    layouts: Object.freeze(layouts),
    defaults: defaultLayouts,
  });
}

/**
 * Create a dimension manager instance
 * @param {Object} options - Configuration options
 * @param {string} [options.baseUrl] - Base URL for loading layout files
 * @param {Object|null} [options.embeddingsMetadata] - The dataset identity's embeddings metadata; the manager starts empty without it
 * @param {Object|null} [options.candidateAnnDataBinding] - The staged candidate its reads address (`createCandidateAnnDataBinding`); null reads the active dataset
 * @param {number|null} [options.maxPositionBytes] - A fixed bound of retained/transient position bytes (tests); by default the `positions` share, read whenever a layout loads
 * @returns {DimensionManager}
 */
export function createDimensionManager(options = {}) {
  return new DimensionManager(options);
}

/**
 * Create the exact single-layout owner used by an in-memory dataset.
 *
 * The supplied positions are already normalized coordinates with `dimension`
 * components per cell. They remain owned by the caller and are published
 * directly from the normalized-position cache, pinned for the manager's
 * lifetime because the caller holds them anyway; no URL or synthetic file
 * entry is fabricated. That layout is keyed by its dimension ("1d", "2d" or
 * "3d"); it is enabled and is its dimension's default.
 *
 * `representations` adds further in-memory representations (the synthetic
 * benchmark's multi-representation datasets): each is produced on demand by
 * `produce()` -- raw coordinates, normalized here -- the first time a view
 * shows it, is enabled, and is evictable like any loaded layout. The first one
 * of a dimension the primary layout does not cover is that dimension's
 * default.
 *
 * @param {{
 *   positions: Float32Array,
 *   dimension: number,
 *   representations?: ReadonlyArray<{layoutKey: string, label: string, dimension: number, produce: () => Float32Array}>
 * }} candidate
 * @returns {DimensionManager}
 */
export function createInMemoryDimensionManager(candidate) {
  if (
    candidate === null ||
    typeof candidate !== 'object' ||
    Array.isArray(candidate)
  ) {
    throw new ContractError('in-memory-data-object',
      'In-memory dimension data must be an exact object.'
    );
  }
  const keys = Object.keys(candidate);
  const representations = Object.hasOwn(candidate, 'representations')
    ? candidate.representations
    : [];
  if (
    keys.length !== (Object.hasOwn(candidate, 'representations') ? 3 : 2) ||
    !Object.hasOwn(candidate, 'positions') ||
    !Object.hasOwn(candidate, 'dimension') ||
    !Array.isArray(representations)
  ) {
    throw new ContractError('in-memory-data-keys',
      'In-memory dimension data must contain exactly positions, dimension and ' +
      'optionally a list of representations.'
    );
  }
  const dimension = toSupportedDimension(candidate.dimension);
  if (dimension === null) {
    throw Object.assign(new RangeError(
      'In-memory dimension must be exactly 1, 2, or 3.'
    ), { code: 'layout-dimension' });
  }
  const positions = candidate.positions;
  if (
    !(positions instanceof Float32Array) ||
    positions.length === 0 ||
    positions.length % dimension !== 0 ||
    positions.byteLength !==
      positions.length * Float32Array.BYTES_PER_ELEMENT
  ) {
    throw new ContractError('in-memory-positions',
      `In-memory positions must be a non-empty exact Float32 array with ${formatCountOf(dimension, 'value')} per cell.`
    );
  }
  requireFinitePositions(positions, 'In-memory positions');

  const layoutKey = `${dimension}d`;
  const manager = new DimensionManager();
  const descriptors = [{
    layoutKey,
    dimension,
    label: 'Generated',
    path: null,
    provenance: null,
    origin: 'identity',
  }];
  const defaults = new Map([[dimension, layoutKey]]);
  for (const [index, representation] of representations.entries()) {
    if (
      representation === null ||
      typeof representation !== 'object' ||
      typeof representation.produce !== 'function'
    ) {
      throw new ContractError('in-memory-representation-produce', `In-memory representation ${index} must provide produce().`);
    }
    const repDimension = requireSupportedDimension(
      representation.dimension,
      `In-memory representation ${index} dimension`
    );
    descriptors.push({
      layoutKey: requireLayoutKey(representation.layoutKey),
      dimension: repDimension,
      label: requireNonEmptyString(representation.label, `In-memory representation ${index} label`),
      path: null,
      provenance: null,
      origin: 'identity',
    });
    if (!defaults.has(repDimension)) defaults.set(repDimension, representation.layoutKey);
  }
  const keysInOrder = manager.registerLayouts(descriptors);
  for (const representation of representations) {
    manager._memorySources.set(representation.layoutKey, representation.produce);
  }
  manager.setRepresentations(keysInOrder, defaults);
  manager._openingDimension = dimension;
  manager.publishCellCount(positions.length / dimension);
  manager.normalizedPositionCache.set(layoutKey, positions);
  // The coordinates are published as given: the layout's normalization is
  // the identity, and saying so is what lets figure export, centroids and
  // vectors map them (`getNormTransform`) like any other layout.
  manager.normTransformCache.set(layoutKey, displayTransform([0, 0, 0], 1));
  // The caller owns these coordinates for the dataset's lifetime, so evicting
  // them would free nothing and lose the only copy.
  manager._layoutPins.set(layoutKey, 1);
  manager.viewLayouts.set(LIVE_VIEW_ID, layoutKey);
  return manager;
}

class DimensionManager {
  constructor({
    candidateAnnDataBinding = null,
    baseUrl = '',
    embeddingsMetadata = null,
    maxPositionBytes = null
  } = {}) {
    if (
      maxPositionBytes !== null && (
        !Number.isSafeInteger(maxPositionBytes) ||
        maxPositionBytes <= 0
      )
    ) {
      throw new ContractError('dimension-max-position-bytes',
        'DimensionManager maxPositionBytes must be a positive safe integer.'
      );
    }
    if (
      candidateAnnDataBinding !== null &&
      typeof candidateAnnDataBinding !== 'object'
    ) {
      throw new ContractError('dimension-anndata-binding',
        'DimensionManager candidateAnnDataBinding must be one binding or exact null.'
      );
    }
    this.baseUrl = baseUrl;
    this.candidateAnnDataBinding = candidateAnnDataBinding;
    /** @type {bigint|null} A fixed budget, or null for the `positions` share as it is now */
    this._maxPositionBytes = maxPositionBytes === null ? null : BigInt(maxPositionBytes);

    // Registered layouts: layoutKey -> frozen descriptor, in registration
    // order.
    this._layouts = new Map();

    // The representations a view can show: enabled layout keys, in the data
    // mapping's order. A dimension is available exactly when one of its
    // layouts is enabled.
    this._enabledLayouts = Object.freeze([]);

    // Dataset-level default layout of each dimension: dimension -> layoutKey,
    // always an enabled layout of that dimension.
    this._defaultLayouts = new Map();

    // The dimension the dataset opens on, as its identity states it (null
    // before one is published); when the mapping leaves that dimension without
    // a default, the first of `OPENING_DIMENSIONS` that has one.
    this._openingDimension = null;

    // Told when positions leave the cache (so a renderer can drop geometry it
    // keeps for them) and when memory runs short. See setResidencyListener().
    this._residencyListener = null;

    // Told when a layout leaves cells unplaced (NaN coordinates: its
    // embedding has no position for them), once per layout and dataset and
    // again for unplaced cells an opening grown in place adds. See
    // setUnplacedCellsListener().
    this._unplacedListener = null;

    // Layouts whose unplaced cells were counted in this dataset, and the
    // notices of those counted before a listener was there: an opening reads
    // the layout it opens on before its dataset is shown.
    this._unplacedCounted = new Set();
    this._unplacedNotices = new Map();

    // In-memory layouts produced on demand (synthetic datasets): layoutKey ->
    // () => raw Float32Array coordinates.
    this._memorySources = new Map();

    // Builds the descriptor of a layout for an AnnData `{key, columns}`
    // reference that no registered layout plots, or null when this dataset's
    // source cannot read arrays on request. See setLayoutProvider().
    this._layoutProvider = null;

    // Loaded positions not yet published: layoutKey -> Float32Array, already
    // in display coordinates (the reader worker normalized an AnnData
    // embedding; an in-memory layout is fitted as it is produced). An entry
    // lives only between load and publication; every reader of coordinates
    // reads normalizedPositionCache.
    this.positionCache = new Map();

    // The display transform of each loaded layout, published with it:
    // layoutKey -> { center: [x,y,z], scale: number }.
    this.loadedTransformCache = new Map();

    // Loading promises to prevent duplicate fetches: layoutKey -> Promise
    this.loadingPromises = new Map();

    // Active network controllers. Cache invalidation aborts the underlying
    // request instead of merely discarding its eventual result.
    this.loadingControllers = new Map();

    // Per-view layout state: viewId -> layoutKey
    this.viewLayouts = new Map();

    // Normalized positions for rendering: layoutKey -> Float32Array
    // (n_cells * dimension). For a layout the loader read, this is the
    // loaded array itself.
    this.normalizedPositionCache = new Map();

    // In-flight normalization transactions. All concurrent callers for a
    // layout share one result and one progress/cancellation owner.
    this.normalizedLoadingPromises = new Map();

    // Normalization transforms per layout:
    // layoutKey -> { center: [x,y,z], scale: number }. Centroids, vectors and
    // figure axes apply the same transform as the layout's positions.
    this.normTransformCache = new Map();

    // Layouts a caller holds resident regardless of view use:
    // layoutKey -> number of unreleased pins.
    this._layoutPins = new Map();

    // Number of cells (consistent across all layouts). Zero means the axis
    // is not known yet: either `publishCellCount` states it from the dataset
    // identity, or the first decoded embedding teaches it.
    this.nCells = 0;

    // Whether the axis above came from `publishCellCount` rather than from a
    // decoded payload. Only the published form pins the ordering against
    // `initFromMetadata`; a learned axis is already downstream of it.
    this._cellAxisPublished = false;

    // Lifecycle generation. Clearing the manager invalidates every result that
    // started against the previous dataset, including overridden load seams.
    this._generation = 0;

    // Parse metadata if provided
    if (embeddingsMetadata) {
      this.initFromMetadata(embeddingsMetadata);
    }
  }

  /**
   * Publish the dataset's canonical cell axis before any embedding loads.
   *
   * `loadLayout` bounds a payload at `nCells * dim * 4` bytes, but it can
   * only do that once some embedding has landed and taught it the count. The
   * *first* embedding would therefore have no exact length to check unless
   * the axis is published up front from `stats.n_cells`, which the dataset
   * identity already states. This is the sole seam for doing
   * that: it exists so the invariant lives in the module that owns it rather
   * than in each construction site's memory.
   *
   * Ordering is enforced rather than documented. `initFromMetadata` clears the
   * cache and a cache clear resets the axis, so publishing first would be
   * silently discarded; that sequence now throws instead.
   *
   * @param {number} nCells - Exact cell count from the dataset identity.
   * @returns {number} The published count.
   */
  publishCellCount(nCells) {
    if (!Number.isSafeInteger(nCells) || nCells < 1) {
      throw new ContractError('cell-axis-count',
        'Dimension cell axis must be published as a positive safe integer, ' +
        `received ${typeof nCells === 'number' ? nCells : typeof nCells}.`
      );
    }
    if (this.nCells !== 0 && this.nCells !== nCells) {
      throw Object.assign(new RangeError(
        `Dimension cell axis is already ${this.nCells}; refusing to republish ` +
        `it as ${nCells}. Clear the manager before reusing it for another dataset.`
      ), { code: 'cell-axis-republished' });
    }
    this.nCells = nCells;
    this._cellAxisPublished = true;
    return nCells;
  }

  /**
   * Initialize from the dataset identity's embeddings metadata: register one
   * layout per declared embedding, enable every one, and make each
   * dimension's declared default its default.
   * @param {Object} meta - Embeddings metadata object
   */
  initFromMetadata(meta) {
    const parsed = parseEmbeddingMetadata(meta);
    if (this._cellAxisPublished) {
      throw Object.assign(new Error(
        'Dimension embedding metadata must be installed before the cell axis ' +
        'is published: replacing the metadata clears the cache, which would ' +
        'discard the published axis and leave the first embedding bounded ' +
        'only by the browser byte ceiling.'
      ), { code: 'cell-axis-before-metadata' });
    }
    this.clearCache();
    this.viewLayouts.clear();
    this._layoutPins.clear();
    this._layouts.clear();
    this._memorySources.clear();
    this._enabledLayouts = Object.freeze([]);
    this._defaultLayouts = new Map();
    this._layoutProvider = null;
    const keys = this.registerLayouts(parsed.layouts);
    this.setRepresentations(keys, parsed.defaults);
    this._openingDimension = parsed.defaultDimension;

    console.log(
      keys.length === 0
        ? '[DimensionManager] no representation: the dataset opens with nothing drawn'
        : `[DimensionManager] ${keys.length} representation(s), ` +
          `dimensions ${this.getAvailableDimensions().join(', ')}D, opening on ${this.getDefaultDimension()}D`
    );
  }

  /**
   * Register layouts. The whole batch is validated before any is published:
   * a key may be registered only once. An empty batch registers nothing (a
   * dataset that stores no embedding).
   *
   * @param {readonly object[]} descriptors - See `requireLayoutDescriptor`.
   * @returns {readonly string[]} The registered layout keys, in order.
   */
  registerLayouts(descriptors) {
    if (!Array.isArray(descriptors)) {
      throw new ContractError('layout-registration-list', 'Layout registration requires an array of descriptors.');
    }
    const staged = [];
    const stagedKeys = new Set();
    for (const descriptor of descriptors) {
      const layout = requireLayoutDescriptor(descriptor);
      if (
        this._layouts.has(layout.layoutKey) ||
        stagedKeys.has(layout.layoutKey)
      ) {
        throw Object.assign(new Error(
          `Layout "${layout.layoutKey}" is already registered.`
        ), { code: 'layout-registered-twice' });
      }
      stagedKeys.add(layout.layoutKey);
      staged.push(layout);
    }
    for (const layout of staged) {
      this._layouts.set(layout.layoutKey, layout);
    }
    return Object.freeze(staged.map(layout => layout.layoutKey));
  }

  /**
   * @param {string} layoutKey
   * @returns {boolean}
   */
  hasLayout(layoutKey) {
    return this._layouts.has(requireLayoutKey(layoutKey));
  }

  /**
   * @param {string} layoutKey
   * @returns {ReturnType<typeof requireLayoutDescriptor>}
   */
  getLayout(layoutKey) {
    const key = requireLayoutKey(layoutKey);
    const layout = this._layouts.get(key);
    if (layout === undefined) {
      throw Object.assign(new RangeError(`Layout "${key}" is not registered.`), { code: 'layout-not-registered' });
    }
    return layout;
  }

  /**
   * Every registered layout, in registration order.
   * @returns {ReturnType<typeof requireLayoutDescriptor>[]}
   */
  getRegisteredLayouts() {
    return [...this._layouts.values()];
  }

  /**
   * Publish the representations a view can show and the default of each
   * dimension, as one replacement. Every key must be registered and listed
   * once; every default must be an enabled layout of its dimension; at least
   * one default must be named. Views are not checked here: the data state
   * moves every view off a layout before disabling it.
   *
   * @param {readonly string[]} enabledLayoutKeys
   * @param {ReadonlyMap<number, string>} defaultLayouts - dimension -> layoutKey
   */
  setRepresentations(enabledLayoutKeys, defaultLayouts) {
    if (!Array.isArray(enabledLayoutKeys)) {
      throw new ContractError('representations-enabled-list', 'The enabled representations must be an array of layout keys.');
    }
    const enabled = enabledLayoutKeys.map(key => this.getLayout(key).layoutKey);
    if (new Set(enabled).size !== enabled.length) {
      throw Object.assign(new RangeError('A representation is enabled twice.'), { code: 'representation-enabled-twice' });
    }
    if (!(defaultLayouts instanceof Map)) {
      throw new ContractError('representation-defaults-map', 'Representation defaults must be a Map of dimension to layout.');
    }
    // Nothing enabled and no default is a dataset shown with nothing drawn;
    // an enabled representation always has a default to open on.
    if (enabled.length > 0 && defaultLayouts.size === 0) {
      throw Object.assign(new RangeError('An enabled representation needs a default to open on.'), { code: 'representation-no-default' });
    }
    const defaults = new Map();
    for (const [dim, layoutKey] of defaultLayouts) {
      const dimension = requireSupportedDimension(dim, 'Default representation dimension');
      const layout = this.getLayout(layoutKey);
      if (layout.dimension !== dimension) {
        throw Object.assign(new RangeError(
          `Layout "${layout.layoutKey}" is ${layout.dimension}D and cannot be the ${dimension}D default.`
        ), { code: 'representation-default-dimension' });
      }
      if (!enabled.includes(layout.layoutKey)) {
        throw Object.assign(new RangeError(`The ${dimension}D default "${layout.layoutKey}" is not enabled.`), { code: 'representation-default-not-enabled' });
      }
      defaults.set(dimension, layout.layoutKey);
    }
    this._enabledLayouts = Object.freeze(enabled);
    this._defaultLayouts = defaults;
  }

  /**
   * The enabled layout keys, in the data mapping's order.
   * @returns {readonly string[]}
   */
  getEnabledLayoutKeys() {
    return this._enabledLayouts;
  }

  /**
   * @param {string} layoutKey
   * @returns {boolean}
   */
  isEnabled(layoutKey) {
    return this._enabledLayouts.includes(requireLayoutKey(layoutKey));
  }

  /**
   * The enabled layouts of one dimension, in the data mapping's order.
   * @param {number} dim
   * @returns {ReturnType<typeof requireLayoutDescriptor>[]}
   */
  getEnabledLayoutsForDimension(dim) {
    const dimension = requireSupportedDimension(dim);
    return this._enabledLayouts
      .map(key => this._layouts.get(key))
      .filter(layout => layout.dimension === dimension);
  }

  /**
   * The dataset-level default layout of a dimension, or null when the mapping
   * names none for it.
   * @param {number} dim
   * @returns {string|null}
   */
  getDefaultLayout(dim) {
    const dimension = requireSupportedDimension(dim);
    return this._defaultLayouts.get(dimension) ?? null;
  }

  /**
   * The layout a view of one dimension shows when no layout of it was
   * chosen: the dimension's default, else its first enabled layout, else
   * null when no layout of that dimension is enabled.
   * @param {number} dim
   * @returns {string|null}
   */
  getOpeningLayout(dim) {
    return this.getDefaultLayout(dim)
      ?? this.getEnabledLayoutsForDimension(dim)[0]?.layoutKey
      ?? null;
  }

  /**
   * Install the provider that registers layouts on demand for AnnData
   * `{key, columns}` references, or remove it with null.
   *
   * @param {((ref: {key: string, columns: number[]}) => Object)|null} provider
   *   Returns a layout descriptor (see `requireLayoutDescriptor`) whose
   *   provenance is exactly the reference, or throws a RangeError naming why
   *   the reference cannot be plotted.
   */
  setLayoutProvider(provider) {
    if (provider !== null && typeof provider !== 'function') {
      throw new ContractError('layout-provider-function', 'A layout provider must be a function or null.');
    }
    this._layoutProvider = provider;
  }

  /**
   * Bind the registered layouts to the dataset's arrays again, after the
   * arrays it presents changed (a computed embedding joined, left, or was
   * replaced under its key): a layout names its array by its provenance
   * (`{key, columns}`), and its `path` by the array's position in the data
   * mapping's catalog, which another array joining or leaving may move.
   *
   * - `provider` is installed (`setLayoutProvider`), over the new catalog;
   * - every layout registered from the mapping takes the path `pathOf` gives
   *   its provenance now; what was read of it stays (its values are the
   *   same array's);
   * - a layout of an array in `replaced` keeps its registration and lets go
   *   of what was read of it (another array is under its key);
   * - a layout of an array in `dropped`, or one `pathOf` no longer finds, is
   *   unregistered with what was read of it. One that is still enabled, a
   *   dimension's default or shown by a view is refused before anything
   *   changes: whoever drops an array moves the mapping and the views off
   *   it first.
   *
   * @param {{provider: ((ref: {key: string, columns: number[]}) => Object)|null,
   *   pathOf: (provenance: {key: string, columns: readonly number[]}) => string|null,
   *   dropped?: Iterable<string>, replaced?: Iterable<string>}} binding - `dropped`, `replaced`: source array keys
   * @returns {{moved: string[], reread: string[], unregistered: string[]}} The layout keys whose path
   *   changed, whose positions are read again when next shown, and that are no longer registered
   */
  rebind({ provider, pathOf, dropped = [], replaced = [] }) {
    if (provider !== null && typeof provider !== 'function') throw new ContractError('layout-provider-function', 'A layout provider must be a function or null.');
    if (typeof pathOf !== 'function') throw new ContractError('layout-rebind-paths', 'Rebinding layouts needs the path of each source array now.');
    const gone = new Set(dropped);
    const changed = new Set(replaced);
    const moved = [];
    const reread = [];
    const unregistered = [];
    const paths = new Map();
    for (const layout of this._layouts.values()) {
      if (layout.origin !== 'mapping' || layout.provenance === null || layout.provenance.columns === null) continue;
      const path = gone.has(layout.provenance.key) ? null : pathOf(layout.provenance);
      if (path !== null && typeof path !== 'string') throw new ContractError('layout-rebind-path', `The path of obsm['${layout.provenance.key}'] must be a string or null.`);
      if (path === null) {
        const shownBy = [...this.viewLayouts].find(([, key]) => key === layout.layoutKey)?.[0] ?? null;
        const inUse = this._enabledLayouts.includes(layout.layoutKey) ? 'is still enabled'
          : [...this._defaultLayouts.values()].includes(layout.layoutKey) ? 'is still a default'
            : shownBy !== null ? `is still shown by view "${shownBy}"` : null;
        if (inUse !== null) {
          throw Object.assign(new RangeError(`Layout "${layout.layoutKey}" plots obsm['${layout.provenance.key}'], which is no longer part of the dataset, and ${inUse}.`), { code: 'layout-source-removed' });
        }
        unregistered.push(layout.layoutKey);
        continue;
      }
      if (path !== layout.path) paths.set(layout.layoutKey, path);
      if (changed.has(layout.provenance.key)) reread.push(layout.layoutKey);
    }
    // A read under way of a layout whose array left or was replaced is of the array before: it stops.
    for (const layoutKey of [...unregistered, ...reread]) this._letGoOfRead(layoutKey);
    for (const layoutKey of unregistered) {
      this._layoutPins.delete(layoutKey);
      this._layouts.delete(layoutKey);
    }
    for (const [layoutKey, path] of paths) {
      this._layouts.set(layoutKey, Object.freeze({ ...this._layouts.get(layoutKey), path }));
      moved.push(layoutKey);
    }
    this._layoutProvider = provider;
    return { moved, reread, unregistered };
  }

  /**
   * Let go of what was read of every layout that plots one of these source
   * arrays, whose coordinates are shown another way from now on (a tissue
   * turned over): each keeps its registration, and is read again when it is
   * next shown.
   *
   * @param {Iterable<string>} keys - source array keys
   * @returns {string[]} the layout keys
   */
  rereadArrays(keys) {
    const arrays = new Set(keys);
    const reread = [...this._layouts.values()].filter(layout => arrays.has(layout.provenance?.key)).map(layout => layout.layoutKey);
    for (const layoutKey of reread) this._letGoOfRead(layoutKey);
    return reread;
  }

  /** Stop the read under way of a layout, and forget what was read of it. @private */
  _letGoOfRead(layoutKey) {
    cancel(this.loadingControllers.get(layoutKey) ?? null, 'superseded', 'The array this layout plots was replaced.');
    this.loadingControllers.delete(layoutKey);
    this.loadingPromises.delete(layoutKey);
    this.normalizedLoadingPromises.delete(layoutKey);
    this.normTransformCache.delete(layoutKey);
    this._unplacedCounted.delete(layoutKey);
    this._unplacedNotices.delete(layoutKey);
    this._evictLayout(layoutKey);
  }

  /**
   * Whether layouts can be registered on demand for this dataset.
   * @returns {boolean}
   */
  hasLayoutProvider() {
    return this._layoutProvider !== null;
  }

  /**
   * The registered layout plotting exactly these columns of one source array,
   * registering it through the layout provider when none does yet. Returns
   * null when no layout plots them and none can be registered.
   *
   * @param {string} key
   * @param {readonly number[]} columns
   * @returns {string|null}
   */
  resolveProvenanceLayout(key, columns) {
    const registered = this.findLayoutByProvenance(key, columns);
    if (registered !== null || this._layoutProvider === null) return registered;
    let descriptor;
    try {
      descriptor = this._layoutProvider({ key, columns: [...columns] });
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
    const layout = requireLayoutDescriptor(descriptor);
    if (
      layout.origin !== 'mapping' ||
      layout.provenance === null ||
      layout.provenance.key !== key ||
      layout.provenance.columns === null ||
      layout.provenance.columns.join(',') !== columns.join(',')
    ) {
      throw new ContractError('layout-provider-answer',
        'A layout provider must describe exactly the requested reference as a mapping layout.'
      );
    }
    this.registerLayouts([layout]);
    return layout.layoutKey;
  }

  /**
   * The registered layout an embedding reference names: an AnnData obsm
   * array read at `columns`, which is the provenance of the layout that plots
   * them -- registered through the layout provider when none does yet. A
   * reference without columns names no layout. Registering reads nothing.
   *
   * @param {{key: string, columns: readonly number[]|null}} ref
   * @returns {string} The layout key.
   * @throws {RangeError} When this dataset cannot plot the reference.
   */
  resolveRepresentation(ref) {
    const exact = requireRepresentationRef(ref);
    // Every embedding reference names the obsm array and the columns it
    // plots (see data/dataset-mapping.js `layoutEmbeddingRef`); a layout is
    // found by that provenance, never by a bare key.
    if (exact.columns === null) {
      throw new ContractError('layout-reference-columns-missing',
        `The embedding reference to obsm['${exact.key}'] must list the columns it plots.`
      );
    }
    const layoutKey = this.resolveProvenanceLayout(exact.key, exact.columns);
    if (layoutKey === null) {
      throw Object.assign(new RangeError(
        `This dataset cannot plot obsm['${exact.key}'] columns [${exact.columns.join(', ')}].`
      ), { code: 'layout-columns-unplottable' });
    }
    return layoutKey;
  }

  /**
   * The registered layout plotting exactly these columns of one source array,
   * or null when none does.
   *
   * @param {string} key - The source array (an AnnData obsm key).
   * @param {readonly number[]} columns - 0-based columns, one per axis.
   * @returns {string|null}
   */
  findLayoutByProvenance(key, columns) {
    requireNonEmptyString(key, 'Layout provenance key');
    if (!Array.isArray(columns)) {
      throw new ContractError('layout-provenance-columns', 'Layout provenance columns must be an array.');
    }
    for (const layout of this._layouts.values()) {
      const provenance = layout.provenance;
      if (
        provenance !== null &&
        provenance.key === key &&
        provenance.columns !== null &&
        provenance.columns.length === columns.length &&
        provenance.columns.every((column, index) => column === columns[index])
      ) {
        return layout.layoutKey;
      }
    }
    return null;
  }

  /**
   * Whether a layout of this dimension is enabled.
   * @param {number} dim - Dimension (1, 2, or 3)
   * @returns {boolean}
   */
  hasDimension(dim) {
    const supported = toSupportedDimension(dim);
    if (supported == null) return false;
    return this._enabledLayouts.some(key => this._layouts.get(key).dimension === supported);
  }

  /**
   * The dimensions of the enabled layouts, ascending.
   * @returns {number[]}
   */
  getAvailableDimensions() {
    return [...new Set(this._enabledLayouts.map(key => this._layouts.get(key).dimension))]
      .sort((left, right) => left - right);
  }

  /**
   * The dimension the dataset opens on: the one its identity names when that
   * dimension has a default, else the first of `OPENING_DIMENSIONS` that has
   * one; null when no representation is enabled (nothing is drawn).
   * @param {ReadonlyMap<number, string>} [defaults] - The default layout of each dimension: those published now, or
   *   those a mapping is about to publish
   * @returns {number|null}
   */
  getDefaultDimension(defaults = this._defaultLayouts) {
    return [this._openingDimension, ...OPENING_DIMENSIONS].find(dimension => defaults.has(dimension)) ?? null;
  }

  /**
   * The layout the dataset opens on: the default of `getDefaultDimension()`,
   * or null when no representation is enabled.
   * @returns {string|null}
   */
  getDefaultLayoutKey() {
    const dimension = this.getDefaultDimension();
    return dimension === null ? null : this._defaultLayouts.get(dimension);
  }

  /**
   * Load raw position data for a layout (lazy load). Positions are read from
   * the AnnData file, whose reads are counted in the Transfers log.
   * @param {string} layoutKey - Layout to load
   * @returns {Promise<Float32Array>} Raw position data
   */
  async loadLayout(layoutKey) {
    // The open cells being changed in place: read for the cells after it
    // (`open-cells-work.js`).
    const steady = cellsSteady();
    if (steady !== null) await steady;
    const generation = this._generation;
    const layout = this.getLayout(layoutKey);
    const key = layout.layoutKey;
    const dim = layout.dimension;

    // Return cached data if available
    if (this.positionCache.has(key)) {
      const cached = this.positionCache.get(key);
      await Promise.resolve();
      this._assertGeneration(generation);
      return cached;
    }

    // Return existing loading promise if in progress
    if (this.loadingPromises.has(key)) {
      return this.loadingPromises.get(key);
    }

    if (layout.path === null) {
      const produce = this._memorySources.get(key);
      if (produce === undefined) {
        throw Object.assign(new Error(
          `Layout "${key}" has no stored coordinates to load; its positions ` +
          'exist only in memory.'
        ), { code: 'layout-in-memory-only' });
      }
      const produced = Promise.resolve().then(() => {
        const positions = produce();
        this._assertGeneration(generation, key, produced);
        if (
          !(positions instanceof Float32Array) ||
          (this.nCells !== 0 && positions.length !== this.nCells * dim)
        ) {
          throw new ContractError('in-memory-layout-length',
            `In-memory layout "${key}" must produce exactly ${this.nCells * dim} Float32 values.`
          );
        }
        // Produced coordinates are fitted to the view in place, as they are
        // made, with the transform that maps them.
        this.loadedTransformCache.set(key, normalizePositions(positions, dim));
        this.positionCache.set(key, positions);
        return positions;
      }).finally(() => {
        if (this.loadingPromises.get(key) === produced) {
          this.loadingPromises.delete(key);
        }
      });
      this.loadingPromises.set(key, trackCellWork(produced));
      return produced;
    }
    const url = `${this.baseUrl}${layout.path}`;

    console.log(`[DimensionManager] Loading ${dim}D positions from ${url}`);

    const controller = new AbortController();
    this.loadingControllers.set(key, controller);

    let promise;
    promise = loadPointsBinary(url, {
      candidateAnnDataBinding: this.candidateAnnDataBinding,
      dimension: dim,
      signal: controller.signal
    })
      .then(({ positions, transform, bounds, unplacedCount, unplacedNames }) => {
        this._assertGeneration(generation, key, promise);

        // Validate and cache
        if (positions.length % dim !== 0) {
          throw Object.assign(new Error(
            `Invalid positions length for ${dim}D: ${formatCountOf(positions.length, 'value')} not divisible by ${dim}.`
          ), { code: 'positions-length-dimension' });
        }
        const nCells = positions.length / dim;
        if (!Number.isInteger(nCells)) {
          throw Object.assign(new Error(
            `Invalid positions length for ${dim}D: ${positions.length} produced non-integer cell count (${nCells}).`
          ), { code: 'positions-length-dimension' });
        }
        if (this.nCells === 0) {
          this.nCells = nCells;
        } else if (nCells !== this.nCells) {
          throw Object.assign(new Error(
            `Dimension ${dim}D has ${formatCountOf(nCells, 'cell')}, but expected ${formatCountOf(this.nCells, 'cell')}.`
          ), { code: 'positions-cell-count' });
        }

        // The reader worker scanned the coordinates: their bounds are known.
        if (bounds !== null) publishPositionBounds(positions, dim, bounds);
        // And counted the cells it does not place.
        if (Number.isSafeInteger(unplacedCount)) publishUnplacedCount(positions, unplacedCount);
        this.loadedTransformCache.set(key, transform);
        this.positionCache.set(key, positions);
        if (!this._unplacedCounted.has(key)) {
          this._unplacedCounted.add(key);
          this._tellUnplaced(key, unplacedCount, unplacedNames, false);
        }
        if (this.loadingPromises.get(key) === promise) {
          this.loadingPromises.delete(key);
        }
        console.log(`[DimensionManager] Loaded ${dim}D: ${formatCountOf(nCells, 'cell')}`);
        return positions;
      })
      .catch(err => {
        if (err instanceof MappingLoadError) {
          // A refused mapping choice: the panel names it and keeps the rest.
          console.warn(`[DimensionManager] ${err.message}`);
        } else if (!isCancellation(err)) {
          console.error(`[DimensionManager] Failed to load ${dim}D:`, err);
        }
        throw err;
      })
      .finally(() => {
        if (this.loadingPromises.get(key) === promise) {
          this.loadingPromises.delete(key);
        }
        if (this.loadingControllers.get(key) === controller) {
          this.loadingControllers.delete(key);
        }
      });

    this.loadingPromises.set(key, trackCellWork(promise));
    return promise;
  }

  /**
   * Get normalized positions for a layout, with exactly the layout's
   * dimension of components per cell (x, xy or xyz).
   *
   * @param {string} layoutKey
   * @returns {Promise<Float32Array>} Normalized positions (n_cells * dim)
   */
  async getPositions(layoutKey) {
    const steady = cellsSteady();
    if (steady !== null) await steady;
    const generation = this._generation;
    const key = this.getLayout(layoutKey).layoutKey;

    // Check cache first (cached positions are already normalized)
    if (this.normalizedPositionCache.has(key)) {
      const cached = this.normalizedPositionCache.get(key);
      // Refresh least-recently-used order without changing byte ownership.
      this.normalizedPositionCache.delete(key);
      this.normalizedPositionCache.set(key, cached);
      await Promise.resolve();
      this._assertGeneration(generation);
      return cached;
    }

    // Later callers share the first caller's normalization, result, and
    // cancellation outcome.
    if (this.normalizedLoadingPromises.has(key)) {
      return this.normalizedLoadingPromises.get(key);
    }

    let promise;
    promise = this._loadNormalizedPositionsTransaction(key, {
      generation
    }).finally(() => {
      if (this.normalizedLoadingPromises.get(key) === promise) {
        this.normalizedLoadingPromises.delete(key);
      }
    });
    this.normalizedLoadingPromises.set(key, trackCellWork(promise));
    return promise;
  }

  /**
   * The cell-order digest of one layout over the open cells
   * (`cell-order-digest.js`): the stored values of the embedding it plots,
   * each cell named by its original position, from the reader worker, which
   * summed them as it read them. Nothing on the page is folded, and the
   * layout need not be loaded. A layout held only in memory (a generated
   * dataset: every cell open, nothing stored) is digested over the
   * coordinates it holds. `layoutKey` null digests the open cells' obs
   * names (the names basis: the data mapping enables no embedding the file
   * stores). Taken once no change of the open cells is under way, as work on
   * them (`open-cells-work.js`).
   *
   * @param {string|null} layoutKey
   * @param {{of?: {kept: Uint32Array|null}|null, signal?: AbortSignal|null}} [options] - `of`: these cells of the file
   *   by original position (`kept` null: every cell) in place of the open ones, read from the file
   * @returns {Promise<string>} 16 lowercase hexadecimal characters
   */
  async getCellOrderDigest(layoutKey, { of = null, signal = null } = {}) {
    return useOpenCells(async () => {
      const generation = this._generation;
      if (layoutKey === null) {
        const digest = await loadCellOrderDigest(`${this.baseUrl}${CELL_ORDER_NAMES_ROUTE}`, {
          candidateAnnDataBinding: this.candidateAnnDataBinding, of, signal
        });
        this._assertGeneration(generation);
        return digest;
      }
      const layout = this.getLayout(layoutKey);
      if (layout.path === null) {
        const positions = await this.getPositions(layout.layoutKey);
        this._assertGeneration(generation);
        return of?.kept == null ? cellOrderDigest(positions, layout.dimension)
          : cellOrderDigest(rowsPicked(positions, layout.dimension, of.kept), layout.dimension, of.kept);
      }
      const digest = await loadCellOrderDigest(`${this.baseUrl}${layout.path}`, {
        candidateAnnDataBinding: this.candidateAnnDataBinding, of, signal
      });
      this._assertGeneration(generation);
      return digest;
    });
  }

  /**
   * Run the single shared publication transaction for a layout.
   *
   * The loaded array arrives in display coordinates (normalized once, where
   * it was read or produced) and is published as is, so a layout costs
   * exactly `n_cells * dim * 4` bytes once loaded and no pass over it runs
   * here. Centroids and figure axes are expressed in the display space
   * through `getNormTransform` where their source is the layout's own
   * coordinates; vector fields arrive scaled into it.
   *
   * @param {string} layoutKey
   * @param {Object} options
   * @param {number} options.generation
   * @returns {Promise<Float32Array>}
   * @private
   */
  async _loadNormalizedPositionsTransaction(
    layoutKey,
    { generation }
  ) {
    const dim = this.getLayout(layoutKey).dimension;
    let rawPositions = null;

    try {
      try {
        rawPositions = await this.loadLayout(layoutKey);
      } catch (error) {
        if (!isAllocationFailure(error)) throw error;
        // Out of memory: release everything not shown, then try once more.
        this._assertGeneration(generation);
        console.warn(
          `[DimensionManager] Allocation failed loading "${layoutKey}"; releasing cached positions and retrying once.`
        );
        this.trimUnshown(0);
        rawPositions = await this.loadLayout(layoutKey);
      }
      this._assertGeneration(generation);
      this._requirePositionShape(rawPositions, dim);
      this._preparePositionWorkspace(layoutKey, rawPositions);

      // The loaded array is already in display coordinates: it is published
      // as it is, with the transform that maps the layout's own coordinates
      // (centroids, figure axes) into them.
      const positions = rawPositions;
      const normTransform = this.loadedTransformCache.get(layoutKey);
      this.normalizedPositionCache.set(layoutKey, positions);
      this.normTransformCache.set(layoutKey, normTransform);

      this.positionCache.delete(layoutKey);
      this.loadedTransformCache.delete(layoutKey);
      return positions;
    } catch (error) {
      if (
        rawPositions &&
        this.positionCache.get(layoutKey) === rawPositions &&
        !this.normalizedPositionCache.has(layoutKey)
      ) {
        this.positionCache.delete(layoutKey);
      }
      throw error;
    }
  }

  /**
   * Validate the raw position shape without touching coordinate values.
   *
   * @param {Float32Array} rawPositions
   * @param {number} dim
   * @private
   */
  _requirePositionShape(rawPositions, dim) {
    const rawLength = Number(rawPositions?.length);
    const rawByteLength = Number(rawPositions?.byteLength);
    if (
      !Number.isSafeInteger(rawLength) ||
      rawLength < 0 ||
      rawLength % dim !== 0 ||
      !Number.isSafeInteger(rawByteLength) ||
      rawByteLength !== rawLength * FLOAT32_BYTES
    ) {
      throw Object.assign(new Error(
        `${dim}D positions have an invalid Float32 shape or byte length.`
      ), { code: 'position-cache-shape' });
    }
  }

  /**
   * Return a stable allocation identity and retained byte count. Typed-array
   * views keep their complete backing buffer alive, so views of one buffer are
   * charged once and by the backing buffer's full size.
   *
   * @param {ArrayBufferView|Object} positions
   * @returns {{ identity: Object, bytes: bigint }}
   * @private
   */
  _describePositionBuffer(positions) {
    if (!positions || typeof positions !== 'object') {
      throw Object.assign(new Error('Position cache contains an invalid buffer.'), { code: 'position-cache-buffer' });
    }

    const backingBuffer = positions.buffer;
    const identity = (
      backingBuffer &&
      typeof backingBuffer === 'object'
    ) ? backingBuffer : positions;
    const byteLength = Number(
      identity === backingBuffer
        ? backingBuffer.byteLength
        : positions.byteLength
    );
    if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
      throw Object.assign(new Error('Position cache contains an invalid byte length.'), { code: 'position-cache-shape' });
    }
    return { identity, bytes: BigInt(byteLength) };
  }

  /**
   * Count uniquely retained coordinate backing buffers.
   *
   * @param {Array<ArrayBufferView|Object>} [extraBuffers=[]]
   * @returns {bigint}
   * @private
   */
  _getRetainedPositionBytes(extraBuffers = []) {
    const uniqueBuffers = new Map();
    const add = positions => {
      const descriptor = this._describePositionBuffer(positions);
      if (!uniqueBuffers.has(descriptor.identity)) {
        uniqueBuffers.set(descriptor.identity, descriptor.bytes);
      }
    };

    for (const positions of this.positionCache.values()) add(positions);
    for (const positions of this.normalizedPositionCache.values()) add(positions);
    for (const positions of extraBuffers) add(positions);

    let total = 0n;
    for (const bytes of uniqueBuffers.values()) total += bytes;
    return total;
  }

  /**
   * Layouts whose cached positions may be released, least recently used
   * first: everything cached that no view shows and no caller pinned.
   *
   * @param {Set<string>} [alsoProtected]
   * @returns {string[]}
   * @private
   */
  _evictableLayouts(alsoProtected = new Set()) {
    const protectedLayouts = new Set(alsoProtected);
    for (const layoutKey of this.viewLayouts.values()) {
      if (layoutKey !== null) protectedLayouts.add(layoutKey);
    }
    for (const layoutKey of this._layoutPins.keys()) {
      protectedLayouts.add(layoutKey);
    }
    const candidates = [];
    const seen = new Set();
    const addCandidate = layoutKey => {
      if (protectedLayouts.has(layoutKey) || seen.has(layoutKey)) return;
      seen.add(layoutKey);
      candidates.push(layoutKey);
    };
    for (const layoutKey of this.normalizedPositionCache.keys()) {
      addCandidate(layoutKey);
    }
    for (const layoutKey of this.positionCache.keys()) {
      addCandidate(layoutKey);
    }
    return candidates;
  }

  /**
   * Release least-recently-used caches that no view shows and no caller
   * pinned, then enforce the retained-plus-decoded peak before any
   * coordinate iteration. Normalization runs in place, so the decoded array
   * is the only new allocation.
   *
   * @param {string} layoutKey
   * @param {Float32Array} rawPositions
   * @private
   */
  _preparePositionWorkspace(layoutKey, rawPositions) {
    const plannedBytes = () => (
      this._getRetainedPositionBytes([rawPositions])
    );
    let workingBytes = plannedBytes();
    const budget = this._positionBudget();
    for (const candidate of this._evictableLayouts(new Set([layoutKey]))) {
      if (workingBytes <= budget) break;
      this._evictLayout(candidate);
      workingBytes = plannedBytes();
    }

    // The budget never refuses: what the views show, what callers pinned
    // and the layout just decoded are always admitted (a real allocation
    // failure is a RangeError at the decode, handled there).
  }

  /**
   * Keep a layout's positions resident until the returned release runs,
   * whether or not a view shows it. Releasing twice is a no-op.
   *
   * @param {string} layoutKey
   * @returns {() => void} release
   */
  pinLayout(layoutKey) {
    const key = this.getLayout(layoutKey).layoutKey;
    const generation = this._generation;
    this._layoutPins.set(key, (this._layoutPins.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      // A cleared manager already dropped every pin of its generation.
      if (generation !== this._generation) return;
      const count = this._layoutPins.get(key) ?? 0;
      if (count <= 1) {
        this._layoutPins.delete(key);
      } else {
        this._layoutPins.set(key, count - 1);
      }
    };
  }

  /** The position budget now: a fixed one, or the `positions` share. @private */
  _positionBudget() {
    return this._maxPositionBytes ?? BigInt(residencyBudgetBytes('positions'));
  }

  /**
   * Bytes of the positions of layouts no view shows and no caller pinned
   * (what the memory model counts as the `positions` share): each buffer
   * once, none a shown or pinned layout shares.
   *
   * @returns {number}
   */
  unshownBytes() {
    const evictable = new Set(this._evictableLayouts());
    const kept = new Set();
    const unshown = new Map();
    for (const cache of [this.normalizedPositionCache, this.positionCache]) {
      for (const [layoutKey, positions] of cache) {
        const descriptor = this._describePositionBuffer(positions);
        if (evictable.has(layoutKey)) unshown.set(descriptor.identity, descriptor.bytes);
        else kept.add(descriptor.identity);
      }
    }
    let total = 0n;
    for (const [identity, bytes] of unshown) if (!kept.has(identity)) total += bytes;
    return Number(total);
  }

  /**
   * Release the positions of layouts no view shows and no caller pinned,
   * least recently used first, until they hold no more than `budget` bytes;
   * at 0 the renderer also drops the geometry it retains for them. They load
   * again when shown.
   *
   * @param {number} budget
   * @returns {string|null} What was let go, in words
   */
  trimUnshown(budget) {
    if (budget === 0) this._residencyListener?.onPressure?.();
    let released = 0;
    for (const layoutKey of this._evictableLayouts()) {
      if (this.unshownBytes() <= budget) break;
      this._evictLayout(layoutKey);
      released++;
    }
    return released === 0 ? null : `the positions of ${formatCountOf(released, 'layout')} no view shows`;
  }

  /**
   * Install the listener told when cached positions are evicted
   * (`onEvict(positions)`, the released array) and when the memory model
   * releases every layout no view shows (`onPressure()`), or remove it with
   * null.
   *
   * @param {{onEvict?: (positions: Float32Array) => void, onPressure?: () => void}|null} listener
   */
  setResidencyListener(listener) {
    if (listener !== null && (typeof listener !== 'object' || Array.isArray(listener))) {
      throw new ContractError('residency-listener', 'A residency listener must be an object or null.');
    }
    this._residencyListener = listener;
  }

  /**
   * Hear of the cells a layout does not place (`EmbeddingPayload`
   * `unplacedCount`: NaN coordinates, drawn in no view showing it): when it
   * is first loaded in a dataset (`added` false) and when an opening grown
   * in place adds unplaced cells to it (`added` true, counting those). What
   * was counted before there was a listener is told at once. Null removes
   * the listener.
   *
   * @param {((notice: {layoutKey: string, label: string, count: number, names: ReadonlyArray<string>, added: boolean}) => void)|null} listener
   */
  setUnplacedCellsListener(listener) {
    if (listener !== null && typeof listener !== 'function') {
      throw new ContractError('unplaced-listener', 'An unplaced-cells listener must be a function or null.');
    }
    this._unplacedListener = listener;
    if (listener === null) return;
    const waiting = [...this._unplacedNotices.values()];
    this._unplacedNotices.clear();
    for (const notice of waiting) listener(notice);
  }

  /** @private */
  _tellUnplaced(layoutKey, count, names, added) {
    if (!Number.isSafeInteger(count) || count < 0 || !Array.isArray(names)) {
      throw new ContractError('layout-unplaced-cells', `Layout "${layoutKey}" must state the cells it does not place.`);
    }
    if (count === 0) return;
    const notice = { layoutKey, label: this.getLayout(layoutKey).label, count, names: Object.freeze([...names]), added };
    if (this._unplacedListener === null) this._unplacedNotices.set(layoutKey, notice);
    else this._unplacedListener(notice);
  }

  /** @private */
  _evictLayout(layoutKey) {
    const positions = this.normalizedPositionCache.get(layoutKey) ?? null;
    this.normalizedPositionCache.delete(layoutKey);
    this.positionCache.delete(layoutKey);
    this.loadedTransformCache.delete(layoutKey);
    if (positions !== null) this._residencyListener?.onEvict?.(positions);
  }

  /**
   * Get the layout a view shows: null when the live view shows none (no
   * embedding is enabled; a kept view always shows a layout).
   * @param {string} viewId - View identifier
   * @returns {string|null} Layout key
   */
  getViewLayout(viewId) {
    requireViewId(viewId);
    if (!this.viewLayouts.has(viewId)) {
      throw Object.assign(new RangeError(
        `Layout state is not published for view "${viewId}".`
      ), { code: 'layout-state-unpublished' });
    }
    const layoutKey = this.viewLayouts.get(viewId);
    if (layoutKey === null) return null;
    if (!this._layouts.has(layoutKey)) {
      throw Object.assign(new Error(
        `Published layout state for view "${viewId}" is invalid.`
      ), { code: 'layout-state-invalid' });
    }
    return layoutKey;
  }

  /**
   * Get the dimension of the layout a view shows: null when it shows none.
   * @param {string} viewId - View identifier
   * @returns {number|null}
   */
  getViewDimension(viewId) {
    const layoutKey = this.getViewLayout(viewId);
    return layoutKey === null ? null : this._layouts.get(layoutKey).dimension;
  }

  /**
   * Publish the layout a view shows. Null leaves the live view showing no
   * layout; every other view always shows one.
   * @param {string} viewId - View identifier
   * @param {string|null} layoutKey - Registered layout, or null for the live view
   */
  setViewLayout(viewId, layoutKey) {
    requireViewId(viewId);
    if (layoutKey === null) {
      if (viewId !== LIVE_VIEW_ID) {
        throw Object.assign(new RangeError(`Only the live view can show no layout; view "${viewId}" always shows one.`), { code: 'layout-none-live-only' });
      }
      this.viewLayouts.set(viewId, null);
      return;
    }
    const key = this.getLayout(layoutKey).layoutKey;
    this.viewLayouts.set(viewId, key);
  }

  /**
   * Copy the layout from one view to another (for "Keep View" feature)
   * @param {string} sourceViewId - Source view ID
   * @param {string} targetViewId - Target view ID
   */
  copyViewLayout(sourceViewId, targetViewId) {
    this.setViewLayout(targetViewId, this.getViewLayout(sourceViewId));
  }

  /**
   * Remove layout state for a view
   * @param {string} viewId - View identifier
   */
  removeView(viewId) {
    requireViewId(viewId);
    this.viewLayouts.delete(viewId);
  }

  /**
   * The normalized positions of a layout that are resident now, or `null`.
   *
   * These are the coordinates the viewer draws. The read is synchronous and
   * never loads, so a caller that needs a layout which is not resident awaits
   * `getPositions` instead.
   *
   * @param {string} layoutKey
   * @returns {Float32Array|null} Normalized positions (n_cells * dim)
   */
  getResidentPositions(layoutKey) {
    const key = this.getLayout(layoutKey).layoutKey;
    return this.normalizedPositionCache.get(key) ?? null;
  }

  /**
   * Get the normalization transform used for a layout's positions.
   * Centroids, vectors and figure axes apply the same transform.
   * @param {string} layoutKey
   * @returns {import('./display-transform.js').DisplayTransform|null} Null while the layout is not loaded
   */
  getNormTransform(layoutKey) {
    return this.normTransformCache.get(this.getLayout(layoutKey).layoutKey) || null;
  }

  /**
   * Check if any layout is currently loading
   * @returns {boolean}
   */
  isLoading() {
    return (
      this.loadingPromises.size > 0 ||
      this.normalizedLoadingPromises.size > 0
    );
  }

  /**
   * The layouts whose positions are resident (`getResidentPositions`), with
   * their dimension and route: what an opening grown in place reads the
   * added cells of (`app/open-cells-resize.js`).
   *
   * @returns {Array<{layoutKey: string, dimension: number, path: string|null}>}
   */
  residentLayouts() {
    return [...this.normalizedPositionCache.keys()].map(layoutKey => {
      const layout = this.getLayout(layoutKey);
      return { layoutKey, dimension: layout.dimension, path: layout.path };
    });
  }

  /**
   * The positions a resident layout has once the cell axis is grown or cut to
   * `n` cells (`resizeCells`), made ahead of it; nothing of the layout changes.
   *
   * @param {string} layoutKey
   * @param {number} n
   * @param {{positions: Float32Array}|null} added - As `resizeCells` takes them; null at a cut
   * @returns {Float32Array}
   */
  resizedPositions(layoutKey, n, added) {
    const from = this.nCells;
    const dim = this.getLayout(layoutKey).dimension;
    const positions = this.normalizedPositionCache.get(layoutKey);
    const next = allocateTypedArray(Float32Array, n * dim, `Layout "${layoutKey}" positions`);
    next.set(positions.subarray(0, Math.min(from, n) * dim));
    if (n > from) {
      if (!(added?.positions instanceof Float32Array) || added.positions.length !== (n - from) * dim) {
        throw Object.assign(new RangeError(`The cells added to layout "${layoutKey}" must hold ${formatCountOf((n - from) * dim, 'value')}; got ${added?.positions?.length}.`), { code: 'layout-added-cells-length' });
      }
      next.set(added.positions, from * dim);
    }
    return next;
  }

  /**
   * The cell axis grown or cut in place (`app/open-cells-resize.js`): open
   * cells `[0, min(nCells, n))` are the same cells before and after. Every
   * resident layout keeps those cells' positions and takes `added`'s for the
   * cells after them (`{positions, bounds, unplacedCount, unplacedNames}` of
   * rows `[nCells, n)`, in the layout's display frame), or is cut to them; a layout growing without
   * added positions is let go, and so is every load under way (it reads the
   * earlier cells), each read again when next asked for. Pins and views
   * stay; the transforms stay (the frame does not move).
   *
   * @param {number} n
   * @param {Map<string, {positions: Float32Array, bounds: {min: number[], max: number[]}|null, unplacedCount: number, unplacedNames: string[]}>} [added]
   * @param {Map<string, Float32Array>} [made] - Positions made ahead (`resizedPositions`), by layout
   * @returns {Map<string, Float32Array>} The resized positions by layout
   */
  resizeCells(n, added = new Map(), made = new Map()) {
    if (!Number.isSafeInteger(n) || n < 1) {
      throw new ContractError('cell-axis-resize-count', `A cell axis is resized to a positive count, not ${n}.`);
    }
    const from = this.nCells;
    for (const controller of this.loadingControllers.values()) cancel(controller, 'superseded', 'The open cells were changed.');
    this.loadingControllers.clear();
    this.loadingPromises.clear();
    this.normalizedLoadingPromises.clear();
    this.positionCache.clear();
    this.loadedTransformCache.clear();
    const resized = new Map();
    for (const [layoutKey, positions] of [...this.normalizedPositionCache]) {
      const dim = this.getLayout(layoutKey).dimension;
      const rows = added.get(layoutKey) ?? null;
      if (n > from && rows === null) {
        this._evictLayout(layoutKey);
        continue;
      }
      const next = made.get(layoutKey) ?? this.resizedPositions(layoutKey, n, rows);
      if (n > from) this._tellUnplaced(layoutKey, rows.unplacedCount, rows.unplacedNames, true);
      // Bounds of the placed kept cells (cut) or of both parts (grown),
      // exactly; a part placing no cell (`bounds` null, every kept cell
      // unplaced) adds nothing.
      const keptCells = n > from ? positions : next;
      const kept = unplacedCountOf(keptCells, dim) < keptCells.length / dim ? readPositionBounds(keptCells, dim) : null;
      const addedBounds = n > from ? rows.bounds : null;
      const bounds = kept !== null && addedBounds !== null
        ? { min: kept.min.map((v, axis) => Math.min(v, addedBounds.min[axis])), max: kept.max.map((v, axis) => Math.max(v, addedBounds.max[axis])) }
        : kept ?? addedBounds ?? readPositionBounds(next, dim);
      publishPositionBounds(next, dim, bounds);
      this.normalizedPositionCache.set(layoutKey, next);
      this._residencyListener?.onEvict?.(positions);
      resized.set(layoutKey, next);
    }
    this.nCells = n;
    return resized;
  }

  /**
   * The positions a resident layout has once its cells are in another order
   * (`reorderCells`), made ahead of it; nothing of the layout changes.
   *
   * @param {string} layoutKey
   * @param {Uint32Array} order
   * @returns {Float32Array}
   */
  reorderedPositions(layoutKey, order) {
    const dim = this.getLayout(layoutKey).dimension;
    const positions = this.normalizedPositionCache.get(layoutKey);
    const next = allocateTypedArray(Float32Array, order.length * dim, `Layout "${layoutKey}" positions`);
    for (let j = 0; j < order.length; j++) {
      const from = order[j] * dim;
      for (let axis = 0; axis < dim; axis++) next[j * dim + axis] = positions[from + axis];
    }
    return next;
  }

  /**
   * The same open cells in another order (`app/open-cells-resize.js`): open
   * cell `j` after is open cell `order[j]` before. Every resident layout's
   * positions move with their cells (the frame does not move); loads under
   * way, which read the earlier order, are let go.
   *
   * @param {Uint32Array} order
   * @param {Map<string, Float32Array>} [made] - Positions made ahead (`reorderedPositions`), by layout
   * @returns {Map<string, Float32Array>} The reordered positions by layout
   */
  reorderCells(order, made = new Map()) {
    const n = this.nCells;
    if (!(order instanceof Uint32Array) || order.length !== n) {
      throw new ContractError('cell-order-each-once', `An order of the ${formatCountOf(n, 'open cell')} names each once.`);
    }
    for (const controller of this.loadingControllers.values()) cancel(controller, 'superseded', 'The open cells were reordered.');
    this.loadingControllers.clear();
    this.loadingPromises.clear();
    this.normalizedLoadingPromises.clear();
    this.positionCache.clear();
    this.loadedTransformCache.clear();
    const reordered = new Map();
    for (const [layoutKey, positions] of [...this.normalizedPositionCache]) {
      const dim = this.getLayout(layoutKey).dimension;
      const next = made.get(layoutKey) ?? this.reorderedPositions(layoutKey, order);
      publishPositionBounds(next, dim, readPositionBounds(next, dim));
      this.normalizedPositionCache.set(layoutKey, next);
      this._residencyListener?.onEvict?.(positions);
      reordered.set(layoutKey, next);
    }
    return reordered;
  }

  /**
   * Clear all cached data
   */
  clearCache() {
    this._generation += 1;
    for (const controller of this.loadingControllers.values()) {
      cancel(controller, 'released', 'The embedding caches were cleared.');
    }
    this.positionCache.clear();
    this.loadedTransformCache.clear();
    this.normalizedPositionCache.clear();
    this.normalizedLoadingPromises.clear();
    this.normTransformCache.clear();
    this.loadingPromises.clear();
    this.loadingControllers.clear();
    this._layoutPins.clear();
    this._unplacedCounted.clear();
    this._unplacedNotices.clear();
    this.nCells = 0;
    this._cellAxisPublished = false;
  }

  /**
   * Reject work that belongs to a cleared/replaced dataset.
   *
   * @param {number} generation
   * @param {string|null} [layoutKey=null]
   * @param {Promise<Float32Array>|null} [promise=null]
   * @private
   */
  _assertGeneration(generation, layoutKey = null, promise = null) {
    const promiseIsCurrent = (
      layoutKey == null ||
      promise == null ||
      this.loadingPromises.get(layoutKey) === promise
    );
    if (generation !== this._generation || !promiseIsCurrent) {
      throw cancelled('released', 'Dimension load was superseded because the dataset cache changed.');
    }
  }

}

export { DimensionManager };
