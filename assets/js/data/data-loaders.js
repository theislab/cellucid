// The data loaders: read the parts of one AnnData dataset -- the active one,
// or a candidate staged for selection -- under its base URL (`anndata://<id>/`)
// from the AnnData adapter that owns it
// (`anndata-provider.js`), and check them into the runtime shapes DataState
// uses: the dataset identity, the obs and var field descriptors, field
// values, cell positions, and the neighbor graph.
//
// Every part has a route under the base, named for the AnnData element it
// reads. The dataset's own parts are the base itself (its identity), `obs`
// (the obs field list), `var` (the gene list it opens with; gene `g` at
// `var/{g}`) and `obsp` (the neighbor graph it opens with); the parts a
// data mapping chooses have the routes of `data-mapping-candidates.js`
// (`obsm/...`, `vectors/...`, `obsp/{p}`, `var/{axis}/{names}`,
// `outliers/...`). The adapter answers each route
// (`BaseAnnDataAdapter.getObsFields`, `getGeneList`, ...); the loaders check
// what it answers.

import {
  CATEGORICAL_CODE_DTYPES,
  categoricalStorageForDtype,
} from './categorical-storage-contract.js';
import { explainedFailure } from './data-source.js';
import { validateFieldKey } from './field-key.js';
import { lowerFirst } from '../utils/text-case.js';
import { obsmColumnKey } from './obsm-column-fields.js';
import { requireCategoryCodesInInventory } from './category-codes.js';
import {
  validateConnectivityEdgeData,
  validateConnectivitySummary,
} from './connectivity-summary-contract.js';
import { parseMappingLatentPath } from './data-mapping-candidates.js';
import {
  getMetadataLoadSignal,
} from './metadata-load-contract.js';
import { requirePriority } from './fetch-scheduler.js';
import { throwIfAborted, awaitWithSignal, requireSignalOrNull } from '../utils/abort.js';
import {
  isAnnDataUrl,
  anndataCellOrderDigest,
  anndataLoadPoints,
  anndataLoadRows,
  anndataGetObsFields,
  anndataGetGeneList,
  anndataDigestObsField,
  anndataLoadObsField,
  anndataLoadGeneValues,
  anndataLoadGeneSparse,
  anndataLoadGeneCellSubset,
  anndataDeliversGenes,
  anndataOpenGeneRoute,
  anndataReplaceGeneRoutePort,
  anndataCloseGeneRoute,
  anndataDeliverGeneColumns,
  anndataDeliverGeneCellSubset,
  anndataLinkMeasurement,
  anndataNamedTotalsAgree,
  anndataStoredTotals,
  anndataCountedGeneEntries,
  anndataGeneReadPlan,
  anndataGeneSample,
  anndataGeneSampleOf,
  anndataGeneSampleCost,
  anndataGrowGeneSample,
  anndataLoadMarkedGenes,
  anndataDescribeOutlierQuantiles,
  anndataLoadOutlierQuantiles,
  anndataLoadConnectivity,
  anndataLoadConnectivityRows,
  anndataGetConnectivitySummary,
  anndataGetDatasetIdentity,
  anndataGetMappingCandidates,
  anndataCompleteMappingCandidates,
} from './anndata-provider.js';
import { isObjectRecord, requireExactObjectKeys, requireObjectKeys } from '../utils/exact-record.js';
import { formatCountOf } from '../utils/format-units.js';
import { ContractError } from '../utils/errors.js';

/**
 * Require one anndata:// URL: every dataset is read by the AnnData reader.
 * @param {string} url
 * @param {string} label
 */
function requireAnnDataUrl(url, label) {
  if (!isAnnDataUrl(url)) {
    throw new ContractError('loader-anndata-url',
      `${label} reads an AnnData dataset by its anndata:// URL; got ${String(url)}.`
    );
  }
}

/**
 * The exact owner of one metadata load: its candidate AnnData binding (a
 * dataset staged for selection; null reads the active one) and its signal.
 *
 * @param {unknown} options
 * @param {string} label
 * @returns {{candidateAnnDataBinding: Object|null, signal: AbortSignal|null}}
 */
function getLoadOwner(options, label) {
  if (
    options === null ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    (
      Object.getPrototypeOf(options) !== Object.prototype &&
      Object.getPrototypeOf(options) !== null
    )
  ) {
    throw new ContractError('loader-options-object', `${label} options must be an object`);
  }
  const supported = new Set(['candidateAnnDataBinding', 'signal']);
  const unexpected = Reflect.ownKeys(options).filter(
    key => typeof key !== 'string' || !supported.has(key)
  );
  if (unexpected.length > 0) {
    throw new ContractError('loader-options-keys',
      `${label} options contain unexpected key(s): ` +
      unexpected.map(key => String(key)).join(', ')
    );
  }
  for (const key of Reflect.ownKeys(options)) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (descriptor.enumerable !== true || !Object.hasOwn(descriptor, 'value')) {
      throw new ContractError('loader-options-own-field', `${label} options.${String(key)} must be an enumerable own data field.`);
    }
  }
  const signal = getMetadataLoadSignal(
    Object.hasOwn(options, 'signal') ? { signal: options.signal } : {},
    label
  );
  const candidateAnnDataBinding = options.candidateAnnDataBinding ?? null;
  if (
    candidateAnnDataBinding !== null &&
    typeof candidateAnnDataBinding !== 'object'
  ) {
    throw new ContractError('loader-anndata-binding',
      `${label} candidateAnnDataBinding must be one binding or exact null.`
    );
  }
  return { candidateAnnDataBinding, signal };
}

/** The dataset base of a URL: `anndata://<id>/`. */
function baseOf(url) {
  const start = url.indexOf('://') + 3;
  return url.slice(0, url.indexOf('/', start) + 1);
}

// ============================================================================
// CELL POSITIONS
// ============================================================================

/**
 * Load one embedding's cell positions, by its route under the dataset base
 * (`obsm/{i}/{cols}`, `data-mapping-candidates.js`): display
 * coordinates, checked and normalized in the reader worker, with their
 * display transform and bounds (`EmbeddingPayload`). The caller owns the
 * returned positions.
 *
 * @param {string} url
 * @param {{candidateAnnDataBinding?: Object|null, dimension: 1|2|3, signal?: AbortSignal|null}} options
 * @returns {Promise<import('./embedding-payload.js').EmbeddingPayload>}
 */
export async function loadPointsBinary(url, options) {
  const {
    candidateAnnDataBinding = null,
    dimension,
    signal = null,
  } = requireObjectKeys(
    options ?? {},
    [],
    ['candidateAnnDataBinding', 'dimension', 'signal'],
    'Cell position loader options'
  );
  if (dimension !== 1 && dimension !== 2 && dimension !== 3) {
    throw new ContractError('loader-position-dimension',
      'Cell position loader requires the payload dimension: exactly 1, 2, or 3.'
    );
  }
  requireAnnDataUrl(url, 'Cell position loader');
  throwIfAborted(signal);
  // The caller's layout descriptor states the dimension; a route
  // never does. The caller's signal cancels the read in the reader worker;
  // the wait ends at once either way.
  const payload = await awaitWithSignal(
    anndataLoadPoints(url, dimension, { signal }, candidateAnnDataBinding),
    signal
  );
  throwIfAborted(signal);
  return payload;
}

/**
 * The cell-order digest of one embedding over the open cells, by its route
 * under the dataset base (`obsm/{i}/{cols}`): its stored values, each cell
 * named by its original position, summed in the reader worker as they were
 * read (`cell-order-digest.js`). The route `obs_names`
 * (`CELL_ORDER_NAMES_ROUTE`) digests the open cells' obs names instead.
 *
 * @param {string} url
 * @param {{candidateAnnDataBinding?: Object|null, of?: {kept: Uint32Array|null}|null, signal?: AbortSignal|null}} [options] -
 *   `of`: these cells of the file in place of the open ones
 * @returns {Promise<string>}
 */
export async function loadCellOrderDigest(url, { candidateAnnDataBinding = null, of = null, signal = null } = {}) {
  requireAnnDataUrl(url, 'Cell-order digest loader');
  throwIfAborted(signal);
  return awaitWithSignal(anndataCellOrderDigest(url, { of, signal }, candidateAnnDataBinding), signal);
}

/**
 * Rows `[start, end)` of the open cells of one embedding or vector field, by
 * its route under the dataset base (`anndataLoadRows`): an opening grown in
 * place reads only the cells it adds, in the frame its cells are shown in.
 *
 * @param {'embedding'|'vectors'} kind
 * @param {string} url
 * @param {{dimension: 1|2|3, rows: [number, number], signal?: AbortSignal|null}} options
 */
export async function loadCoordinateRows(kind, url, { dimension, rows, signal = null }) {
  requireAnnDataUrl(url, 'Cell position rows loader');
  throwIfAborted(signal);
  return awaitWithSignal(anndataLoadRows(kind, url, rows, { signal, dimension }), signal);
}

// ============================================================================
// FIELD DESCRIPTORS
// ============================================================================

function requirePositivePointCount(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw Object.assign(new Error(`Invalid ${label}: n_points must be a positive safe integer`), { code: 'identity-point-count' });
  }
}

/** Require one route: a non-empty relative path under the dataset base. */
function requireRoute(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value.startsWith('/') || value.includes('://')) {
    throw Object.assign(new Error(`Invalid ${label}: expected a route under the dataset base`), { code: 'identity-route' });
  }
  return value;
}

function validateCategoricalCodesDtype(dtype, fieldKey) {
  if (!CATEGORICAL_CODE_DTYPES.includes(dtype)) {
    throw Object.assign(new Error(
      `Unsupported categorical codes dtype "${dtype}" for field "${fieldKey}"; ` +
      `expected one of ${CATEGORICAL_CODE_DTYPES.map(name => `"${name}"`).join(', ')}.`
    ), { code: 'categorical-codes-dtype' });
  }
  return dtype;
}

function validateCategoricalStorage({
  categories,
  dtype,
  missingValue,
  fieldKey,
}) {
  validateCategoricalCodesDtype(dtype, fieldKey);
  if (!Array.isArray(categories)) {
    throw Object.assign(new Error(
      `Invalid categorical field "${fieldKey}": categories must be an array`
    ), { code: 'categorical-categories-list' });
  }

  const seen = new Set();
  for (const category of categories) {
    const type = typeof category;
    if (
      category === null ||
      (type !== 'string' && type !== 'boolean' && type !== 'number') ||
      (type === 'number' && !Number.isFinite(category))
    ) {
      throw Object.assign(new Error(
        `Invalid categorical field "${fieldKey}": every category must be a finite JSON scalar`
      ), { code: 'categorical-category-scalar' });
    }
    if (seen.has(category)) {
      throw Object.assign(new Error(
        `Invalid categorical field "${fieldKey}": categories must be unique`
      ), { code: 'categorical-categories-unique' });
    }
    seen.add(category);
  }

  const storage = categoricalStorageForDtype(
    dtype,
    `Categorical field "${fieldKey}"`
  );
  if (missingValue !== storage.missingValue) {
    throw Object.assign(new Error(
      `Invalid categorical field "${fieldKey}": ${dtype} codes require ` +
      `the exact missing sentinel ${storage.missingValue}`
    ), { code: 'categorical-missing-sentinel' });
  }
  if (categories.length > storage.maxCategories) {
    throw Object.assign(new Error(
      `Invalid categorical field "${fieldKey}": ${dtype} has capacity for ` +
      `at most ${formatCountOf(storage.maxCategories, 'category', 'categories')}`
    ), { code: 'categorical-capacity' });
  }
}

/**
 * Whether a categorical field's categories are found when it is first
 * loaded: a string or boolean column, whose distinct values (and so its code
 * width) are known only once its values are read. Its categories, codes
 * dtype and missing code are then all null; the load returns them
 * (`loadObsFieldData`).
 *
 * @param {{categories: unknown, dtype: unknown, missingValue: unknown}} storage
 * @returns {boolean}
 */
function categoriesFoundOnLoad({ categories, dtype, missingValue }) {
  return categories === null && dtype === null && missingValue === null;
}

/**
 * Adopt computed outlier quantiles into DataState's exact domain: NaN (a
 * category too small to have one) becomes exactly -1, so the hot visibility
 * loop can tell it from the valid [0, 1] interval without non-finite values.
 *
 * @param {Float32Array} quantiles
 * @param {string} fieldKey
 * @returns {Float32Array}
 */
function adoptRuntimeOutlierQuantiles(quantiles, fieldKey) {
  if (!(quantiles instanceof Float32Array)) {
    throw new ContractError('outlier-quantiles-type',
      `Outlier quantiles for "${fieldKey}" must decode to Float32Array.`
    );
  }
  for (let index = 0; index < quantiles.length; index++) {
    const quantile = quantiles[index];
    if (Number.isNaN(quantile)) {
      quantiles[index] = -1;
      continue;
    }
    if (!Number.isFinite(quantile) || quantile < 0 || quantile > 1) {
      throw Object.assign(new RangeError(
        `Outlier quantile ${index} for "${fieldKey}" must be -1 or a finite value from 0 through 1.`
      ), { code: 'outlier-quantile-value' });
    }
  }
  return quantiles;
}

/**
 * Validate one field's sole identity: drawable text, unique on its axis
 * (`field-key.js` `validateFieldKey`, the rule every field inventory reader in
 * DataState applies). `of`: what the file calls it (`gene name`).
 */
function validateFieldName(name, { names, label, of }) {
  if (typeof name !== 'string' || name.length === 0) {
    throw Object.assign(new Error(`Invalid ${label}: field name must be a non-empty string`), { code: 'field-name-empty' });
  }
  try {
    validateFieldKey(name);
  } catch (error) {
    // The person's own file: said to them, in their words for it.
    throw explainedFailure(
      `The ${of} ${JSON.stringify(name)} cannot be displayed exactly: ${lowerFirst(error.message)}. ` +
      'Rename it in the file and open it again.',
      'field-name-undisplayable', null, { cause: error }
    );
  }
  if (names.has(name)) {
    throw Object.assign(new Error(`Invalid ${label}: field name "${name}" is duplicated`), { code: 'field-name-duplicate' });
  }
  names.add(name);
  return name;
}

/**
 * Validate what making a gene list's names unique changed (`geneNames`) and
 * resolve its complete name list: the list's `fields` names, its `source`
 * the var column they came from (null for the var index), and where the
 * var index names are not the names the file gives (names from a column, or
 * an index a writer made unique) that of each gene (`ids`), searched beside
 * the names.
 *
 * @param {unknown} geneNames
 * @param {string[]} names - The `fields` names, in field order.
 * @returns {{source: string|null, names: string[], filledFromIndex: number,
 *   renamed: [string, string][], ids: string[]|null}}
 */
function resolveGeneNames(geneNames, names) {
  requireExactObjectKeys(geneNames, ['source', 'filledFromIndex', 'renamed', 'ids'], 'gene list geneNames');
  if (geneNames.source !== null && (typeof geneNames.source !== 'string' || geneNames.source.length === 0)) {
    throw Object.assign(new Error('Invalid gene list: geneNames.source must be null or a non-empty string'), { code: 'gene-list-source' });
  }
  if (
    !Number.isSafeInteger(geneNames.filledFromIndex) ||
    geneNames.filledFromIndex < 0 ||
    geneNames.filledFromIndex > names.length ||
    (geneNames.source === null && geneNames.filledFromIndex !== 0)
  ) {
    throw Object.assign(new Error(
      'Invalid gene list: geneNames.filledFromIndex must count ' +
      'genes, and be 0 for names from the var index'
    ), { code: 'gene-list-filled-from-index' });
  }
  if (
    !Array.isArray(geneNames.renamed) ||
    geneNames.renamed.some(pair =>
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      pair.some(name => typeof name !== 'string' || name.length === 0)
    )
  ) {
    throw Object.assign(new Error('Invalid gene list: geneNames.renamed must list [from, to] name pairs'), { code: 'gene-list-renamed' });
  }
  if (
    geneNames.ids !== null &&
    ((geneNames.source === null && geneNames.renamed.length === 0) ||
      !Array.isArray(geneNames.ids) ||
      geneNames.ids.length !== names.length ||
      geneNames.ids.some(id => typeof id !== 'string'))
  ) {
    throw Object.assign(new Error(
      'Invalid gene list: geneNames.ids must be null, or (for names from a var column, or an index ' +
      'made unique) the var index name of every gene'
    ), { code: 'gene-list-ids' });
  }
  return Object.freeze({
    source: geneNames.source,
    names: Object.freeze([...names]),
    filledFromIndex: geneNames.filledFromIndex,
    renamed: Object.freeze(geneNames.renamed.map(pair => Object.freeze([...pair]))),
    ids: geneNames.ids === null ? null : Object.freeze([...geneNames.ids]),
  });
}

/** Require each field's index to be its position in the obs field list: exactly 0..N-1, each used once. */
function requireDenseFieldIndices(indices, label) {
  const sorted = [...indices].sort((left, right) => left - right);
  for (let position = 0; position < sorted.length; position++) {
    if (sorted[position] !== position) {
      throw Object.assign(new Error(
        `Invalid ${label}: field indices must be exactly 0..${sorted.length - 1}, each used once`
      ), { code: 'field-indices' });
    }
  }
}

function requireFieldIndex(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw Object.assign(new Error(`Invalid ${label}: fieldIndex must be a non-negative safe integer`), { code: 'field-index' });
  }
  return value;
}

/**
 * Check one gene list the adapter answers (`BaseAnnDataAdapter.getGeneList`):
 * one descriptor per gene (`{key, kind: 'continuous', path}`, gene `g` at
 * `{list}/{g}`) and what making the names unique changed.
 *
 * @param {Object} list
 * @returns {{n_points: number, geneNames: Object, fields: Object[]}}
 */
export function checkGeneList(list) {
  requireExactObjectKeys(list, ['n_points', 'fields', 'geneNames'], 'gene list');
  requirePositivePointCount(list.n_points, 'gene list');
  if (!Array.isArray(list.fields)) {
    throw Object.assign(new Error('Invalid gene list: fields must be an array'), { code: 'gene-list-fields' });
  }
  const fields = [];
  const names = new Set();
  let listRoute = null;
  list.fields.forEach((field, gene) => {
    requireExactObjectKeys(field, ['key', 'kind', 'path'], 'gene');
    const key = validateFieldName(field.key, { names, label: 'gene list', of: 'gene name' });
    const path = requireRoute(field.path, `gene "${key}"`);
    const suffix = `/${gene}`;
    const route = path.endsWith(suffix) ? path.slice(0, -suffix.length) : null;
    if (field.kind !== 'continuous' || route === null || (listRoute !== null && route !== listRoute)) {
      throw Object.assign(new Error(`Invalid gene "${key}": expected a continuous gene at {list}/${gene}`), { code: 'gene-descriptor-route' });
    }
    listRoute = route;
    fields.push({ key, kind: 'continuous', path });
  });
  return {
    n_points: list.n_points,
    geneNames: resolveGeneNames(list.geneNames, fields.map(field => field.key)),
    fields,
  };
}

/**
 * A categorical field's palette is null, or one RGB triplet of 0..1 channels
 * per category; a field whose categories are found on load has none.
 */
function requireCategoryPalette(palette, categories, key) {
  if (palette === null) return;
  if (
    !Array.isArray(categories) ||
    !Array.isArray(palette) ||
    palette.length !== categories.length ||
    palette.some(color => (
      !Array.isArray(color) ||
      color.length !== 3 ||
      color.some(channel => !(Number.isFinite(channel) && channel >= 0 && channel <= 1))
    ))
  ) {
    throw Object.assign(new Error(
      `Invalid obs field "${key}": palette must be null or one RGB color (0 to 1) per category`
    ), { code: 'obs-field-palette' });
  }
}

/**
 * How many categories a categorical field is listed with: the count of the
 * categories it lists; without them, a whole number of zero or more (a
 * stored dictionary's size, said by the store's metadata) or null (known
 * once the field is loaded).
 */
function requireCategoryCount(categoryCount, categories, key) {
  const said = categoryCount === null || (Number.isSafeInteger(categoryCount) && categoryCount >= 0);
  if (!said || (Array.isArray(categories) && categoryCount !== categories.length)) {
    throw Object.assign(new Error(
      `Invalid obs field "${key}": categoryCount must be the number of the categories listed, or without them a whole number or null`
    ), { code: 'obs-field-category-count' });
  }
}

/**
 * What an obs field says of the `obsm` column it is: null for a column of
 * `obs`; else `{key, column}`, the element as the dataset presents it and
 * an array's column from 0 or a frame's column name, which name the field
 * by the rule (`obsmColumnKey`).
 *
 * @param {unknown} obsm
 * @param {string} key - The field's key
 * @returns {{key: string, column: number|string}|null}
 */
function requireObsmColumn(obsm, key) {
  if (obsm === null) return null;
  // The usual record answers at once: a list holds one of these a column, tens of thousands for a wide element.
  const plain = isObjectRecord(obsm) && Object.keys(obsm).length === 2 && Object.hasOwn(obsm, 'key') && Object.hasOwn(obsm, 'column');
  if (!plain) requireExactObjectKeys(obsm, ['key', 'column'], `obs field "${key}" obsm column`);
  const { key: element, column } = /** @type {{key: unknown, column: unknown}} */ (obsm);
  const columnOk = typeof column === 'string' || (Number.isSafeInteger(column) && /** @type {number} */ (column) >= 0);
  if (typeof element !== 'string' || element === '' || !columnOk || obsmColumnKey(element, /** @type {number|string} */ (column)) !== key) {
    throw Object.assign(new Error(`Invalid obs field "${key}": obsm must be null or the obsm element and column the key names`), { code: 'obs-field-obsm' });
  }
  return { key: element, column: /** @type {number|string} */ (column) };
}

/** Whether two fields are the same obsm column, or both a column of obs. */
const sameObsmColumn = (a, b) => (a === null || b === null ? a === b : a.key === b.key && a.column === b.column);

/**
 * Check the obs field list the adapter answers
 * (`BaseAnnDataAdapter.getObsFields`). A continuous field is `{key, kind:
 * 'continuous', fieldIndex, outlierQuantilesPath: null, obsm}`; a
 * categorical field is `{key, kind: 'category', fieldIndex, categories,
 * categoryCount, codesDtype, codesMissingValue, palette, discovered,
 * outlierQuantilesPath, obsm}`. `obsm` is null for a column of `obs`, and
 * `{key, column}` for a column of an `obsm` element offered as a field
 * (`obsm-column-fields.js`), whose key it is by the name rule. A
 * categorical field's categories (and code width) are null when they
 * are found on first load, `categoryCount` how many categories it has as
 * far as its metadata says before anything read it (the count of the
 * categories listed; else the size of a stored dictionary, or null when
 * that is known only once the field is loaded),
 * `discovered` whether they are the labels its open cells hold (a text or
 * boolean column, `discovered-categories.js`) rather than a stored
 * dictionary, its palette the RGB color
 * (0..1 channels) of each category the file stores one for (Scanpy's
 * `uns['<key>_colors']`) or null, and its outlier route null when the dataset
 * opens with no latent space. Centroids are computed in the browser, never
 * listed.
 *
 * @param {Object} list
 * @returns {Object}
 */
export function checkObsFields(list) {
  requireExactObjectKeys(list, [
    'n_points',
    'outlier_min_points',
    'stored_outlier_latent_key',
    'latent_key',
    'fields',
  ], 'obs field list');
  requirePositivePointCount(list.n_points, 'obs field list');
  if (!Number.isSafeInteger(list.outlier_min_points) || list.outlier_min_points < 1) {
    throw Object.assign(new Error('Invalid obs field list: outlier_min_points must be a positive integer'), { code: 'obs-fields-outlier-min-points' });
  }
  for (const key of ['stored_outlier_latent_key', 'latent_key']) {
    if (list[key] !== null && (typeof list[key] !== 'string' || list[key].length === 0)) {
      throw Object.assign(new Error(`Invalid obs field list: ${key} must be null or a non-empty string`), { code: 'obs-fields-text' });
    }
  }
  if (!Array.isArray(list.fields)) {
    throw Object.assign(new Error('Invalid obs field list: fields must be an array'), { code: 'obs-fields-list' });
  }

  const fields = [];
  const names = new Set();
  const fieldIndices = [];
  for (const field of list.fields) {
    if (isObjectRecord(field) && field.kind === 'continuous') {
      requireExactObjectKeys(field, ['key', 'kind', 'fieldIndex', 'outlierQuantilesPath', 'obsm'], 'continuous obs field');
      const key = validateFieldName(field.key, { names, label: 'obs field list', of: 'cell column' });
      const fieldIndex = requireFieldIndex(field.fieldIndex, `obs field "${key}"`);
      if (field.outlierQuantilesPath !== null) {
        throw Object.assign(new Error(`Invalid obs field "${key}": a continuous field has no outlier quantiles`), { code: 'obs-field-outliers-kind' });
      }
      fieldIndices.push(fieldIndex);
      fields.push({ key, kind: 'continuous', fieldIndex, outlierQuantilesPath: null, obsm: requireObsmColumn(field.obsm, key) });
      continue;
    }
    requireExactObjectKeys(field, [
      'key',
      'kind',
      'fieldIndex',
      'categories',
      'categoryCount',
      'codesDtype',
      'codesMissingValue',
      'palette',
      'discovered',
      'outlierQuantilesPath',
      'obsm',
    ], 'categorical obs field');
    if (field.kind !== 'category') {
      throw Object.assign(new Error('Invalid obs field list: kind must be "continuous" or "category"'), { code: 'obs-fields-kind' });
    }
    const key = validateFieldName(field.key, { names, label: 'obs field list', of: 'cell column' });
    const fieldIndex = requireFieldIndex(field.fieldIndex, `obs field "${key}"`);
    const { categories, categoryCount, codesDtype, codesMissingValue, palette, discovered, outlierQuantilesPath } = field;
    const storage = { categories, dtype: codesDtype, missingValue: codesMissingValue, fieldKey: key };
    if (!categoriesFoundOnLoad(storage)) validateCategoricalStorage(storage);
    requireCategoryCount(categoryCount, categories, key);
    if (typeof discovered !== 'boolean') {
      throw Object.assign(new Error(`Invalid obs field "${key}": discovered must be a boolean`), { code: 'obs-field-discovered' });
    }
    requireCategoryPalette(palette, categories, key);
    // Outlier quantiles (float32) are computed in the dataset's latent
    // space, when it has one: their route names it and this field.
    if (
      outlierQuantilesPath !== null &&
      parseMappingLatentPath(outlierQuantilesPath)?.fieldIndex !== fieldIndex
    ) {
      throw Object.assign(new Error(`Invalid obs field "${key}": outlierQuantilesPath must be null or this field's outlier route`), { code: 'obs-field-outlier-path' });
    }
    fieldIndices.push(fieldIndex);
    fields.push({
      key,
      kind: 'category',
      fieldIndex,
      categories,
      categoryCount,
      codesDtype,
      codesMissingValue,
      palette,
      discovered,
      outlierQuantilesPath,
      obsm: requireObsmColumn(field.obsm, key),
    });
  }

  requireDenseFieldIndices(fieldIndices, 'obs field list');
  return {
    n_points: list.n_points,
    outlier_min_points: list.outlier_min_points,
    stored_outlier_latent_key: list.stored_outlier_latent_key,
    latent_key: list.latent_key,
    fields,
  };
}

/**
 * The descriptor of a column listed as numbers and found, on its first load,
 * to be identifiers read as text (`readExactIntegers`): a text column's, as
 * `checkObsFields` checks one, of the same key and place.
 */
function textColumnDescriptor(descriptor, field) {
  requireExactObjectKeys(descriptor, [
    'key',
    'kind',
    'fieldIndex',
    'categories',
    'categoryCount',
    'codesDtype',
    'codesMissingValue',
    'palette',
    'discovered',
    'outlierQuantilesPath',
    'obsm',
  ], 'text obs field');
  if (
    descriptor.kind !== 'category' || descriptor.key !== field.key || descriptor.fieldIndex !== field.fieldIndex ||
    !sameObsmColumn(requireObsmColumn(descriptor.obsm, descriptor.key), field.obsm ?? null) ||
    descriptor.discovered !== true || descriptor.categories !== null || descriptor.categoryCount !== null || descriptor.palette !== null
  ) {
    throw Object.assign(new Error(`Invalid field "${field.key}": a column read as text is listed as a text column of the same place`), { code: 'field-text-column-twice' });
  }
  if (
    descriptor.outlierQuantilesPath !== null &&
    parseMappingLatentPath(descriptor.outlierQuantilesPath)?.fieldIndex !== descriptor.fieldIndex
  ) {
    throw Object.assign(new Error(`Invalid obs field "${field.key}": outlierQuantilesPath must be null or this field's outlier route`), { code: 'obs-field-outlier-path' });
  }
  return Object.freeze({ ...descriptor });
}

function requireCategoricalDescriptor(field, label) {
  if (
    !isObjectRecord(field) ||
    field.kind !== 'category' ||
    typeof field.key !== 'string'
  ) {
    throw Object.assign(new Error(`Invalid ${label}: expected a categorical field descriptor`), { code: 'field-descriptor-categorical' });
  }
}

function requireContinuousDescriptor(field, label) {
  if (
    !isObjectRecord(field) ||
    field.kind !== 'continuous' ||
    typeof field.key !== 'string'
  ) {
    throw Object.assign(new Error(`Invalid ${label}: expected a continuous field descriptor`), { code: 'field-descriptor-continuous' });
  }
}

function requireGeneDescriptor(field, label) {
  requireContinuousDescriptor(field, label);
  if (typeof field.path !== 'string') {
    throw Object.assign(new Error(`Invalid ${label}: expected a gene descriptor with its route`), { code: 'field-descriptor-gene' });
  }
}

// ============================================================================
// METADATA
// ============================================================================

/**
 * Load the obs field descriptors of one dataset.
 *
 * @param {string} url - `<base>obs`
 * @param {{candidateAnnDataBinding?: Object|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object>}
 */
export async function loadObsFields(url, options = {}) {
  const { candidateAnnDataBinding, signal } = getLoadOwner(options, 'Obs field list loader');
  requireAnnDataUrl(url, 'Obs field list loader');
  throwIfAborted(signal);
  const list = anndataGetObsFields(url, { signal }, candidateAnnDataBinding);
  throwIfAborted(signal);
  return checkObsFields(list);
}

/**
 * Load one gene (var field) descriptor list: the file's own gene list
 * (`<base>var`) or a mapped one (`<base>var/{axis}/{names}`).
 *
 * @param {string} url
 * @param {{candidateAnnDataBinding?: Object|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object>}
 */
export async function loadGeneList(url, options = {}) {
  const { candidateAnnDataBinding, signal } = getLoadOwner(options, 'Gene list loader');
  requireAnnDataUrl(url, 'Gene list loader');
  throwIfAborted(signal);
  const list = await anndataGetGeneList(url, { signal }, candidateAnnDataBinding);
  throwIfAborted(signal);
  return checkGeneList(list);
}

/**
 * Load the neighbor-graph summary of one dataset (its own graph,
 * `<base>obsp`, or a mapped `obsp` entry's, `<base>obsp/{p}`), or exact
 * null when it has none.
 *
 * @param {string} url
 * @param {{candidateAnnDataBinding?: Object|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object|null>}
 */
export async function loadConnectivitySummary(url, options = {}) {
  const { candidateAnnDataBinding, signal } = getLoadOwner(options, 'Connectivity summary loader');
  requireAnnDataUrl(url, 'Connectivity summary loader');
  throwIfAborted(signal);
  const summary = await anndataGetConnectivitySummary(url, { signal }, candidateAnnDataBinding);
  throwIfAborted(signal);
  return validateConnectivitySummary(summary);
}

/**
 * Load the dataset identity: what the adapter states about the file.
 *
 * @param {string} baseUrl - The dataset base, `anndata://<id>/`
 * @param {{candidateAnnDataBinding?: Object|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object>}
 */
export async function loadDatasetIdentity(baseUrl, options = {}) {
  const { candidateAnnDataBinding, signal } = getLoadOwner(options, 'Dataset identity loader');
  requireAnnDataUrl(baseUrl, 'Dataset identity loader');
  throwIfAborted(signal);
  const identity = anndataGetDatasetIdentity(baseUrl, { signal }, candidateAnnDataBinding);
  throwIfAborted(signal);
  return identity;
}

/**
 * Load the data-mapping candidate catalog of one dataset
 * (`<base>candidates`): what its file holds that can
 * be shown, and the choices it opens with.
 *
 * @param {string} url
 * @param {{candidateAnnDataBinding?: Object|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object>}
 */
export async function loadMappingCandidates(url, options = {}) {
  const { candidateAnnDataBinding, signal } = getLoadOwner(options, 'Data-mapping catalog loader');
  requireAnnDataUrl(url, 'Data-mapping catalog loader');
  throwIfAborted(signal);
  return anndataGetMappingCandidates(url, { signal }, candidateAnnDataBinding);
}

/**
 * The data-mapping candidate catalog of one dataset completed with what its
 * matrices' values tell (whether each holds counts): read after the first
 * view, which never waits for a matrix value.
 *
 * @param {string} url - The catalog route (`<base>candidates`)
 * @returns {Promise<Object>}
 */
export async function loadCompleteMappingCandidates(url) {
  requireAnnDataUrl(url, 'Data-mapping catalog loader');
  return anndataCompleteMappingCandidates(url, null);
}

/**
 * The embeddings metadata of one dataset identity.
 * @param {Object} identity
 * @returns {Object}
 */
export function getEmbeddingsMetadata(identity) {
  if (!identity?.embeddings) {
    throw Object.assign(new Error('The dataset identity has no embeddings metadata'), { code: 'identity-no-embeddings' });
  }
  return identity.embeddings;
}

/**
 * Load the metadata of one dataset generation at once -- its identity, obs
 * field descriptors and graph summary -- and check that they describe the
 * same cells: the generation DataState adopts. Its gene list is not part of
 * it: no gene name is read before the first view. The identity counts the
 * genes from metadata (`stats.n_genes`), and the list itself (`loadGeneList`
 * at `<base>var`) is read after the first view and checked against that
 * count (`app/dataset/publication.js`).
 *
 * @param {string} baseUrl - `anndata://<id>/`
 * @param {{candidateAnnDataBinding?: Object|null, expectedIdentityId: string, signal: AbortSignal}} options
 * @returns {Promise<{identity: Object, obsFields: Object, connectivitySummary: Object|null}>}
 */
export async function loadDatasetGeneration(baseUrl, { candidateAnnDataBinding = null, expectedIdentityId, signal }) {
  requireAnnDataUrl(baseUrl, 'Dataset generation loader');
  const owner = { candidateAnnDataBinding, signal };
  const identity = await loadDatasetIdentity(baseUrl, owner);
  if (identity.id !== expectedIdentityId) {
    throw Object.assign(new Error(
      `The dataset opened as "${identity.id}", but "${expectedIdentityId}" was selected.`
    ), { code: 'identity-other-dataset' });
  }
  const [obsFields, connectivitySummary] = await Promise.all([
    loadObsFields(`${baseUrl}obs`, owner),
    identity.stats.has_connectivity
      ? loadConnectivitySummary(`${baseUrl}obsp`, owner)
      : null,
  ]);
  throwIfAborted(signal);
  const nCells = identity.stats.n_cells;
  if (
    obsFields.n_points !== nCells ||
    (connectivitySummary !== null && connectivitySummary.n_cells !== nCells) ||
    (identity.stats.has_connectivity && connectivitySummary === null)
  ) {
    throw Object.assign(new Error(
      `The dataset's identity, fields and graph do not describe the same ${formatCountOf(nCells, 'cell')}.`
    ), { code: 'identity-cell-counts-disagree' });
  }
  return { identity, obsFields, connectivitySummary };
}

// ============================================================================
// FIELD VALUES
// ============================================================================

/**
 * Load the outlier quantiles of one categorical obs field, computed in the
 * reader worker in the latent space its descriptor's path names.
 *
 * @param {string} obsUrl - The obs field list the descriptor belongs to (`<base>obs`).
 * @param {Object} field - A categorical descriptor with an outlier path.
 * @param {{signal?: AbortSignal|null, pointCount: number, codes?: Uint8Array|Uint16Array|Uint32Array|null}} options
 *   `codes`: the field's codes when the caller holds them, so they are not
 *   read again.
 * @returns {Promise<Float32Array>} One quantile per cell.
 */
async function loadOutlierQuantiles(obsUrl, field, { signal = null, pointCount, codes = null }) {
  requireCategoricalDescriptor(field, `obs field "${field?.key}"`);
  requireAnnDataUrl(obsUrl, 'Outlier quantile loader');
  if (field.outlierQuantilesPath === null) {
    throw Object.assign(new Error(`Obs field "${field.key}" has no outlier quantiles.`), { code: 'obs-field-no-outliers' });
  }
  const quantiles = await anndataLoadOutlierQuantiles(
    `${baseOf(obsUrl)}${field.outlierQuantilesPath}`,
    { signal, codes }
  );
  if (!(quantiles instanceof Float32Array) || quantiles.length !== pointCount) {
    throw Object.assign(new Error(
      `Outlier quantiles of "${field.key}" must be one float32 per cell (${pointCount}).`
    ), { code: 'outlier-quantiles-length' });
  }
  return adoptRuntimeOutlierQuantiles(quantiles, field.key);
}

/**
 * What loading one categorical field's outlier quantiles costs, before
 * anything is read (`OutlierQuantileSource.describe`): `{source: 'stored'}`
 * read from the file, `{source: 'held'}` computed from a latent space the
 * reader keeps, or `{source: 'read'}` computed by reading the whole latent
 * space (its stored and value bytes).
 *
 * @param {string} obsUrl
 * @param {Object} field - A categorical descriptor with an outlier path.
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object>}
 */
async function describeOutlierQuantiles(obsUrl, field, { signal = null } = {}) {
  requireCategoricalDescriptor(field, `obs field "${field?.key}"`);
  requireAnnDataUrl(obsUrl, 'Outlier quantile loader');
  if (field.outlierQuantilesPath === null) {
    throw Object.assign(new Error(`Obs field "${field.key}" has no outlier quantiles.`), { code: 'obs-field-no-outliers' });
  }
  return anndataDescribeOutlierQuantiles(`${baseOf(obsUrl)}${field.outlierQuantilesPath}`, { signal });
}

/**
 * Load one obs field's values: a continuous field's float32 values, or a
 * categorical field's codes (in their declared width; every runtime reader
 * resolves the missing code from the array's own storage,
 * categorical-storage-contract). A categorical field's outlier quantiles are
 * not read here: they are computed in the latent space, and only the outlier
 * filter needs them, so they load on its first use (the loader's
 * `loadOutlierQuantiles`, `createObsFieldLoader`).
 *
 * @param {string} obsUrl
 * @param {Object} field - A descriptor from `loadObsFields`
 * @param {FieldLoaderOptions} [options]
 * @returns {Promise<Object>}
 */
export async function loadObsFieldData(obsUrl, field, options = {}) {
  if (!field) throw Object.assign(new Error('No field metadata provided for obs field fetch.'), { code: 'obs-field-fetch-no-metadata' });
  const { signal = null } = options;
  requireAnnDataUrl(obsUrl, 'Obs field loader');
  throwIfAborted(signal);
  const isCategorical = field.kind === 'category';
  if (isCategorical) {
    requireCategoricalDescriptor(field, `obs field "${field.key}"`);
  } else {
    requireContinuousDescriptor(field, `obs field "${field.key}"`);
  }

  const data = await anndataLoadObsField(obsUrl, field.key, { signal });
  throwIfAborted(signal);
  const outputs = { loaded: true };
  // A text column: its reason, said with it; a column listed as numbers
  // that its first load found to hold identifiers past 2^53 is a text
  // column from now on, under the descriptor it is listed with now.
  if (data.asText !== undefined) {
    if (data.kind !== 'category' || typeof data.asText !== 'string' || data.asText.length === 0) {
      throw Object.assign(new Error(`Invalid field "${field.key}": only a text column says why it is text`), { code: 'field-text-reason' });
    }
    outputs.asText = data.asText;
  }
  const adopted = !isCategorical && data.kind === 'category' && outputs.asText !== undefined
    ? textColumnDescriptor(data.descriptor, field)
    : field;
  if (adopted !== field) outputs.descriptor = adopted;

  if (!isCategorical && data.kind === 'continuous') {
    if (!(data.data instanceof ArrayBuffer) || (data.dtype !== 'float32' && data.dtype !== 'float64')) {
      throw Object.assign(new Error(`Invalid continuous payload for field "${field.key}"`), { code: 'payload-continuous' });
    }
    // float64 for an integer column float32 cannot hold exactly (`continuous-values.js`).
    const ArrayType = data.dtype === 'float64' ? Float64Array : Float32Array;
    outputs.values = new ArrayType(data.data);
  } else if (adopted.kind === 'category' && data.kind === 'category') {
    const codesDtype = validateCategoricalCodesDtype(data.dtype, field.key);
    validateCategoricalStorage({
      categories: data.categories,
      dtype: codesDtype,
      missingValue: data.missingValue,
      fieldKey: field.key,
    });
    const foundOnLoad = categoriesFoundOnLoad({
      categories: adopted.categories,
      dtype: adopted.codesDtype,
      missingValue: adopted.codesMissingValue,
    });
    if (foundOnLoad) {
      // The categories this column has, found by reading it, and the colors
      // its file stores for them: the field adopts both (field/loading.js).
      const palette = data.palette ?? null;
      requireCategoryPalette(palette, data.categories, field.key);
      outputs.categories = data.categories;
      outputs.palette = palette;
      // A categorical with more categories than open cells is coded by the
      // ones its open cells hold: `storedCategoryCount` is how many its file
      // stores (field/loading.js shows it, and treats a saved category it
      // lacks as one no open cell holds).
      if (data.storedCategoryCount !== undefined) {
        if (!Number.isSafeInteger(data.storedCategoryCount) || data.storedCategoryCount < data.categories.length) {
          throw Object.assign(new Error(`Invalid categorical payload for field "${field.key}": storedCategoryCount must be a whole number of at least its categories`), { code: 'payload-categorical-stored-count' });
        }
        outputs.storedCategoryCount = data.storedCategoryCount;
      }
    } else if (
      codesDtype !== adopted.codesDtype ||
      data.missingValue !== adopted.codesMissingValue ||
      data.categories.length !== adopted.categories.length ||
      data.categories.some((category, index) => category !== adopted.categories[index])
    ) {
      throw Object.assign(new Error(
        `Invalid categorical payload for field "${field.key}": ` +
        'its categories and codes must exactly match the adopted field'
      ), { code: 'payload-categorical-mismatch' });
    }
    if (!(data.data instanceof ArrayBuffer)) {
      throw Object.assign(new Error(`Invalid categorical payload for field "${field.key}"`), { code: 'payload-categorical' });
    }
    const { TypedArrayClass } = categoricalStorageForDtype(
      codesDtype,
      `Categorical field "${field.key}"`
    );
    const codes = new TypedArrayClass(data.data);
    // The proof is kept per array (`category-codes.js`), so coloring and
    // filtering by this field do not scan its codes again.
    requireCategoryCodesInInventory(
      codes,
      data.categories.length,
      index =>
        `Invalid categorical payload for field "${field.key}": code ${codes[index]} ` +
        `at index ${index} exceeds ${data.categories.length} declared categories`
    );
    outputs.codes = codes;
  } else {
    throw Object.assign(new Error(
      `Invalid field "${field.key}": its values must be of the adopted field's kind`
    ), { code: 'payload-kind' });
  }

  return outputs;
}

/**
 * Load one gene's values. The genes a run asks for together are read as one
 * batch of coalesced requests by the reader; the signal cancels the read in
 * the reader worker.
 *
 * @param {string} geneListUrl - The gene list the descriptor belongs to
 * @param {Object} field - A descriptor from `loadGeneList`
 * @param {FieldLoaderOptions} [options]
 * @returns {Promise<{loaded: true, values: Float32Array}>}
 */
export async function loadVarFieldData(geneListUrl, field, options = {}) {
  if (!field) throw Object.assign(new Error('No field metadata provided for var field fetch.'), { code: 'var-field-fetch-no-metadata' });
  const { signal = null, priority = 'normal', owner = null, key = null, onPartial = null } = options;
  requirePriority(priority);
  requireAnnDataUrl(geneListUrl, 'Var field loader');
  requireGeneDescriptor(field, `var field "${field.key}"`);
  throwIfAborted(signal);
  const url = `${baseOf(geneListUrl)}${field.path}`;
  const values = await anndataLoadGeneValues(url, { signal, owner, key, onPartial });
  throwIfAborted(signal);
  // The open cells its values were read for (`subsample-plan.js`, `genes`):
  // the first `cells`; NaN on the others means not read, not a value.
  const sample = await anndataGeneSampleOf(url);
  throwIfAborted(signal);
  return { loaded: true, values, geneSample: sample };
}

/**
 * @typedef {{
 *   pointCount?: number|null,
 *   outlierMinPoints?: number,
 *   storedOutlierLatentKey?: string|null,
 *   signal?: AbortSignal|null,
 *   priority?: 'high'|'normal'|'bulk',
 *   owner?: string|null,
 *   key?: string|null
 * }} FieldLoaderOptions
 */

function mergeFieldLoaderOptions(baseOptions, runtimeOptions) {
  const runtimeSignal = runtimeOptions?.signal ?? null;
  requireSignalOrNull(runtimeSignal, 'Field loader runtime signal');
  const configuredSignal = baseOptions.signal ?? null;
  requireSignalOrNull(configuredSignal, 'Field loader configured signal');
  const signals = [configuredSignal, runtimeSignal].filter(
    (signal, index, owners) => signal !== null && owners.indexOf(signal) === index
  );
  const signal = signals.length === 0
    ? null
    : (signals.length === 1 ? signals[0] : AbortSignal.any(signals));
  return {
    ...baseOptions,
    signal,
    priority: requirePriority(runtimeOptions?.priority ?? 'normal'),
    // The job a load is for (an analysis's), whose own notification shows it.
    owner: runtimeOptions?.owner ?? null,
    // The shared load it is, which a job joining later adopts.
    key: runtimeOptions?.key ?? null,
    // A gene shown on more cells as they are read (`loadVarFieldData`).
    onPartial: runtimeOptions?.onPartial ?? null,
  };
}

/**
 * A field loader with shared options.
 * @param {string} obsUrl - `<base>obs`
 * @param {FieldLoaderOptions} [options]
 * @returns {(field: any, runtimeOptions?: Object) => Promise<any>}
 */
export function createObsFieldLoader(obsUrl, options = {}) {
  const loader = (field, runtimeOptions = {}) => loadObsFieldData(
    obsUrl,
    field,
    mergeFieldLoaderOptions(options, runtimeOptions)
  );
  /**
   * One categorical field's outlier quantiles (`loadOutlierQuantiles`).
   * `codes`: the field's codes when the caller holds them.
   */
  loader.loadOutlierQuantiles = (field, { signal = null, codes = null } = {}) => (
    loadOutlierQuantiles(obsUrl, field, {
      signal,
      pointCount: options.pointCount,
      codes,
    })
  );
  /** What loading them costs (`describeOutlierQuantiles`). */
  loader.describeOutlierQuantiles = (field, { signal = null } = {}) => (
    describeOutlierQuantiles(obsUrl, field, { signal })
  );
  /** The fewest cells a category needs to get outlier quantiles. */
  loader.outlierMinPoints = options.outlierMinPoints;
  /** The latent space the file stores outlier quantiles for, or null. */
  loader.storedOutlierLatentKey = options.storedOutlierLatentKey ?? null;
  /**
   * Rows `[start, end)` of one loaded field's values (`anndataLoadRows`,
   * `obs`): a categorical one coded under `categories`, the ones it was
   * loaded with; a text column whose rows hold another label answers its
   * grown categories and their colors too (`getObsFieldRows`).
   */
  loader.readRows = (field, rows, { signal = null, categories = null } = {}) => (
    anndataLoadRows('obs', obsUrl, rows, { signal, key: field.key, categories })
  );
  /** The digest of a loaded field's column over the open cells (`field-digest.js`), folded in the reader worker. */
  loader.digest = column => anndataDigestObsField(obsUrl, column);
  /** The same loader for `n` open cells (the open cells grown or cut in place). */
  loader.resized = n => createObsFieldLoader(obsUrl, { ...options, pointCount: n });
  return loader;
}

/**
 * A gene loader with shared options. It also has
 * `readSparseColumn(field, {signal})`: one gene's non-zero entries
 * (`{length, indices, values}`), owned by the caller;
 * `readCellSubset(fields, cells, {signal, owner, runGenes})`: some genes in
 * some cells, read by cell or by gene, whichever costs the run less
 * (`runGenes`: the genes the run has still to read of those cells); the same two delivered to
 * analysis workers over a gene route instead of returned
 * (`deliverSparseColumns(fields, delivery, {signal, owner})`,
 * `deliverCellSubset(fields, cells, delivery, {signal, owner, runGenes})`, with
 * `openGeneRoute`, `replaceGeneRoutePort`, `closeGeneRoute` and
 * `deliversGenes()`: `data/gene-delivery.js`); `readPlan(field)`: what
 * reading the gene costs now, before it is read (`geneReadPlan`);
 * `countedEntries(fields)`: the entries each holds, null for one not known
 * without a read; the gene
 * sample (`geneSample()`, `geneSampleOf(field)`, `geneSampleCost(field,
 * target)`, `growGeneSample(field, target, {signal, onStep})`: the open
 * cells genes are read for, `subsample-plan.js` `genes`); and
 * `highlyVariableGenes()`: the names, in this gene list, of the genes the
 * var column `options.highlyVariable` marks (the data mapping's), or null
 * without one. The column is read on the first call and kept with the
 * loader: a changed mapping makes a new loader, and another column under the
 * same key (a computed selection run again, `app/compute/computed-data.js`)
 * is read again on the call after `forgetHighlyVariableGenes()`.
 *
 * @param {string} geneListUrl - `<base>var` or `<base>var/{axis}/{names}`
 * @param {FieldLoaderOptions & {highlyVariable?: string|null}} [options]
 * @returns {(field: any, runtimeOptions?: Object) => Promise<any>}
 */
export function createVarFieldLoader(geneListUrl, options = {}) {
  requireAnnDataUrl(geneListUrl, 'Var field loader');
  const { highlyVariable: column = null, ...loadOptions } = options;
  const loader = (field, runtimeOptions = {}) => loadVarFieldData(
    geneListUrl,
    field,
    mergeFieldLoaderOptions(loadOptions, runtimeOptions)
  );
  let highlyVariable = null;
  loader.highlyVariableGenes = () => {
    if (column === null) return Promise.resolve(null);
    highlyVariable ??= anndataLoadMarkedGenes(geneListUrl, column).then(
      names => (names === null ? null : Object.freeze(names))
    ).catch(error => {
      highlyVariable = null;
      throw error;
    });
    return highlyVariable;
  };
  loader.forgetHighlyVariableGenes = () => {
    highlyVariable = null;
  };
  const base = baseOf(geneListUrl);
  /**
   * Rows `[start, end)` of one gene (`anndataLoadRows`, `gene`): what those
   * cells need is read, and nothing else where the layout allows.
   */
  loader.readRows = (field, rows, { signal = null, owner = null } = {}) => {
    requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataLoadRows('gene', `${base}${field.path}`, rows, { signal, owner });
  };
  /** The same loader for `n` open cells (the open cells grown or cut in place). */
  loader.resized = n => createVarFieldLoader(geneListUrl, { ...options, pointCount: n });
  // An analysis's reads: `owner` is the job they are for.
  loader.readSparseColumn = (field, { signal = null, owner = null } = {}) => {
    requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataLoadGeneSparse(`${base}${field.path}`, { signal, owner });
  };
  loader.readCellSubset = (fields, cells, { signal = null, owner = null, runGenes = null } = {}) => {
    for (const field of fields) requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataLoadGeneCellSubset(fields.map(field => `${base}${field.path}`), cells, { signal, owner, runGenes });
  };
  // Gene routes (`gene-delivery.js`): the genes an analysis computes in its
  // workers go from the reader worker to them, never through the page.
  loader.deliversGenes = () => anndataDeliversGenes(geneListUrl);
  loader.openGeneRoute = (id, ports) => anndataOpenGeneRoute(geneListUrl, id, ports);
  loader.replaceGeneRoutePort = (id, worker, port, generation) =>
    anndataReplaceGeneRoutePort(geneListUrl, id, worker, port, generation);
  loader.closeGeneRoute = id => anndataCloseGeneRoute(geneListUrl, id);
  loader.deliverSparseColumns = (fields, delivery, { signal = null, owner = null } = {}) => {
    for (const field of fields) requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataDeliverGeneColumns(fields.map(field => `${base}${field.path}`), delivery, { signal, owner });
  };
  loader.deliverCellSubset = (fields, cells, delivery, { signal = null, owner = null, runGenes = null } = {}) => {
    for (const field of fields) requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataDeliverGeneCellSubset(fields.map(field => `${base}${field.path}`), cells, delivery, { signal, owner, runGenes });
  };
  // The link the genes are read over, as last measured, or null (work that
  // tunes itself to the link reads it here).
  loader.linkMeasurement = () => anndataLinkMeasurement(geneListUrl);
  // The obs fields the file names as its cells' totals, by modality (the
  // expression transform's library sizes, `data/library-sizes.js`).
  loader.storedTotals = () => anndataStoredTotals(geneListUrl);
  // Whether an obs field that is only named like them is the cells' totals of the matrix of `field`.
  loader.namedTotalsAgree = (field, key, { signal = null } = {}) => {
    requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataNamedTotalsAgree(`${base}${field.path}`, key, { signal });
  };
  // What reading one gene costs now, before it is read (`geneReadPlan`).
  loader.readPlan = field => {
    requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataGeneReadPlan(`${base}${field.path}`);
  };
  // The entries genes hold, as far as they are known without a read.
  loader.countedEntries = fields => {
    for (const field of fields) requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataCountedGeneEntries(fields.map(field => `${base}${field.path}`));
  };
  // The gene sample (`subsample-plan.js`, `genes`): the open cells genes are
  // read for, what reading a matrix for more of them costs, and reading it.
  loader.geneSample = () => anndataGeneSample(geneListUrl);
  loader.geneSampleOf = (field, options = {}) => {
    requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataGeneSampleOf(`${base}${field.path}`, options);
  };
  loader.geneSampleCost = (field, target, options = {}) => {
    requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataGeneSampleCost(`${base}${field.path}`, target, options);
  };
  loader.growGeneSample = (field, target, { signal = null, onStep = null, topUp = false } = {}) => {
    requireGeneDescriptor(field, `var field "${field.key}"`);
    return anndataGrowGeneSample(`${base}${field.path}`, target, { signal, onStep, topUp });
  };
  return loader;
}

// ============================================================================
// NEIGHBOR GRAPH
// ============================================================================

/**
 * Load the edges of one neighbor graph (`ConnectivityEdges`,
 * `data/connectivity-edges.js`): unique undirected pairs (`source < destination`),
 * their render strengths and the k-NN adjacency, built and checked from the
 * file's `obsp` matrix in the reader worker. The page checks only the
 * payload's shape against the summary.
 *
 * @param {string} graphUrl - The graph's URL (`<base>obsp` or `<base>obsp/{p}`)
 * @param {Object} summary - Its summary (`loadConnectivitySummary`)
 * @param {{signal: AbortSignal}} options
 * @returns {Promise<import('./connectivity-edges.js').ConnectivityEdges>}
 */
export async function loadEdges(graphUrl, summary, options) {
  // `readKey`: the key the graph's read is told under.
  // Anything but a plain record is refused as the options contract says.
  const plain = options !== null && typeof options === 'object' && !Array.isArray(options);
  if (!plain) getMetadataLoadSignal(options, 'Connectivity edge loader');
  const { readKey = null, ...signalOptions } = options;
  const signal = getMetadataLoadSignal(signalOptions, 'Connectivity edge loader');
  if (signal === null) {
    throw new ContractError('connectivity-signal', 'Connectivity edge loader options.signal is required');
  }
  requireAnnDataUrl(graphUrl, 'Connectivity edge loader');
  throwIfAborted(signal);
  const validated = validateConnectivitySummary(summary);
  if (validated === null) {
    throw Object.assign(new Error('This dataset has no neighbor graph to load.'), { code: 'connectivity-no-graph' });
  }
  const edgeData = await anndataLoadConnectivity(graphUrl, { signal, readKey });
  if (edgeData === null) {
    throw Object.assign(new Error('The neighbor graph is absent despite its summary.'), { code: 'connectivity-graph-absent' });
  }
  validateConnectivityEdgeData(edgeData, validated);
  throwIfAborted(signal);
  return edgeData;
}

/**
 * Some open cells' neighbors in the graph at `graphUrl`, read from its file
 * by row (`anndataLoadConnectivityRows`): what the k-NN tool expands through.
 *
 * @param {string} graphUrl - The graph's route (as `loadEdges`)
 * @param {Uint32Array} cells - Distinct open cells
 * @param {{signal: AbortSignal}} options
 * @returns {Promise<{offsets: Uint32Array, neighbors: Uint32Array}>}
 */
export async function loadConnectivityRows(graphUrl, cells, options) {
  const signal = getMetadataLoadSignal(options, 'Connectivity row loader');
  if (signal === null) {
    throw new ContractError('connectivity-signal', 'Connectivity row loader options.signal is required');
  }
  requireAnnDataUrl(graphUrl, 'Connectivity row loader');
  const rows = await anndataLoadConnectivityRows(graphUrl, cells, { signal });
  if (
    rows === null || typeof rows !== 'object' ||
    !(rows.offsets instanceof Uint32Array) || rows.offsets.length !== cells.length + 1 ||
    !(rows.neighbors instanceof Uint32Array) || rows.offsets[cells.length] !== rows.neighbors.length
  ) {
    throw new ContractError('connectivity-rows', 'Connectivity rows must be Uint32 offsets (one a cell, plus one) over Uint32 neighbors.');
  }
  return rows;
}
