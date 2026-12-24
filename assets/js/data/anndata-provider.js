/**
 * Unified AnnData Provider for Cellucid
 *
 * Every dataset Cellucid shows is read in the browser by the AnnData reader,
 * through one data source, whatever format the file arrived in
 * (`anndata-file-source.js`). The data loaders (`data-loaders.js`) address a
 * dataset's parts by anndata:// URLs under its base
 * (`anndata://<dataset id>/...`); this module resolves such a URL to the
 * adapter of the dataset that owns it -- the active dataset, or a candidate
 * staged for selection -- and reads the part from it.
 *
 * Every `anndata*` read below except `anndataLinkMeasurement` (active
 * dataset only) takes an optional last argument,
 * `candidateBinding`: null (the default) reads the active dataset; a binding
 * from `createCandidateAnnDataBinding` reads the staged candidate it was made
 * for, and a URL of any other dataset is refused.
 */

import { cellPriorityOf } from './cell-priority.js';
import { ContractError } from '../utils/errors.js';
import { getDataSourceManager } from './data-source-manager.js';
import { ANNDATA_SOURCE_TYPE } from './anndata-file-source.js';
import { parseMappingGraphPath } from './data-mapping-candidates.js';
import {
  getMetadataLoadSignal,
} from './metadata-load-contract.js';
import { throwIfAborted, awaitWithSignal } from '../utils/abort.js';
import { requireMethod } from '../utils/exact-record.js';

const candidateAnnDataBindings = new WeakMap();

/** The scheme of every direct AnnData URL: `anndata://<dataset id>/<path>`. */
const SCHEME = `${ANNDATA_SOURCE_TYPE}://`;

/**
 * Whether the active dataset is read by a direct AnnData source.
 * @returns {boolean}
 */
function isAnnDataActive() {
  const manager = getDataSourceManager();
  if (!manager.activeSource) return false;
  return getAnnDataSource()?.getType?.() === ANNDATA_SOURCE_TYPE;
}

/**
 * Get the active AnnData source
 * @returns {Object|null}
 */
function getAnnDataSource() {
  const manager = getDataSourceManager();
  const source = manager.activeSource;

  if (!source) return null;

  const sourceType = source.getType?.();

  // The direct source
  if (sourceType === ANNDATA_SOURCE_TYPE) {
    return source;
  }

  // A wrapper source (local files, a link, a catalog) that reads the active
  // dataset from an AnnData file
  if (typeof source.getAnnDataSource === 'function') {
    return source.getAnnDataSource(manager.activeDatasetId) ?? null;
  }

  return null;
}

function requireCandidateAnnDataSource(url, candidateSource) {
  const parsed = parseAnnDataUrl(url);
  if (
    parsed === null ||
    typeof parsed.datasetId !== 'string' ||
    parsed.datasetId.length === 0
  ) {
    throw new ContractError('direct-anndata-binding-url',
      'Candidate AnnData binding requires an exact anndata:// dataset URL.'
    );
  }
  requireMethod(
    candidateSource,
    'getType',
    'Candidate AnnData source'
  );
  const candidateType = candidateSource.getType();
  let directSource;

  if (candidateType === parsed.protocol) {
    directSource = candidateSource;
  } else if (typeof candidateSource.getAnnDataSource === 'function') {
    directSource = candidateSource.getAnnDataSource(parsed.datasetId);
    if (directSource === null || typeof directSource !== 'object') {
      throw new ContractError('direct-anndata-candidate-none',
        `Candidate ${candidateType} source reads no direct AnnData file.`
      );
    }
    requireMethod(directSource, 'getType', 'Candidate direct AnnData source');
    const owned = directSource.getType();
    if (owned !== parsed.protocol) {
      throw Object.assign(new Error(
        `Candidate AnnData URL uses ${parsed.protocol}://, but the candidate ` +
        `${candidateType} source owns ${String(owned)}://.`
      ), { code: 'direct-anndata-candidate-protocol' });
    }
  } else {
    throw new ContractError('direct-anndata-candidate-type',
      `Candidate AnnData source must be an "${ANNDATA_SOURCE_TYPE}" source, or ` +
      `expose getAnnDataSource(); received "${String(candidateType)}".`
    );
  }

  if (candidateSource.datasetId !== parsed.datasetId) {
    throw Object.assign(new Error(
      `Candidate AnnData URL belongs to dataset "${parsed.datasetId}", but ` +
      `the candidate source owns "${String(candidateSource.datasetId)}".`
    ), { code: 'direct-anndata-candidate-dataset' });
  }
  requireMethod(directSource, 'getAdapter', 'Candidate direct AnnData source');
  requireMethod(directSource, 'getType', 'Candidate direct AnnData source');
  if (directSource.getType() !== parsed.protocol) {
    throw Object.assign(new Error(
      `Candidate direct AnnData source does not own ${parsed.protocol}://.`
    ), { code: 'direct-anndata-candidate-protocol' });
  }
  if (directSource.datasetId !== parsed.datasetId) {
    throw Object.assign(new Error(
      `Candidate direct AnnData source does not own dataset ` +
      `"${parsed.datasetId}".`
    ), { code: 'direct-anndata-candidate-dataset' });
  }
  currentAdapterOf(directSource, parsed.datasetId);
  return Object.freeze({
    parsed,
    source: directSource,
  });
}

/**
 * The adapter a candidate's direct source reads through now: an opening grown
 * or cut in place (`AnnDataFileSource.reopenCells`) replaces the adapter and
 * keeps the source, so a binding names the source and asks it each time,
 * never holding an adapter that was let go.
 */
function currentAdapterOf(directSource, datasetId) {
  const adapter = directSource.getAdapter();
  if (adapter === null || typeof adapter !== 'object') {
    throw Object.assign(new Error(
      `Candidate direct AnnData adapter is unavailable for dataset ` +
      `"${datasetId}".`
    ), { code: 'direct-anndata-adapter-unavailable' });
  }
  return adapter;
}

/**
 * Which of a dataset's cells its source opened (`cell-identity.js`): a
 * subsample's, or every cell; null when the dataset is not read by a direct
 * AnnData source (a synthetic scene).
 *
 * @param {string} url - The dataset's `anndata://` base
 * @param {Object|null} [candidateBinding] - A staged candidate (`createCandidateAnnDataBinding`)
 * @returns {import('./cell-identity.js').CellIdentity|null}
 */
export function anndataCellIdentity(url, candidateBinding = null) {
  if (parseAnnDataUrl(url) === null) return null;
  const { source } = getAnnDataBinding(url, candidateBinding);
  return typeof source.getCellIdentity === 'function' ? source.getCellIdentity() : null;
}

/**
 * The priority of the open cells of an AnnData URL (`cell-priority.js`),
 * from the cells its source opened; null when the URL is not an AnnData one.
 *
 * @param {string} url
 * @param {Object|null} [candidateBinding]
 * @returns {Readonly<{seed: number|null, originals: Uint32Array|null}>|null}
 */
export function anndataCellPriority(url, candidateBinding = null) {
  if (parseAnnDataUrl(url) === null) return null;
  const { source } = getAnnDataBinding(url, candidateBinding);
  return typeof source.getCellSubset === 'function' ? cellPriorityOf(source.getCellSubset()) : null;
}

/**
 * Bind staged direct-AnnData reads to one exact candidate without publishing
 * it through DataSourceManager. The returned object is opaque: only this
 * module can recover its candidate adapter.
 *
 * @param {string} url
 * @param {Object} candidateSource
 * @returns {Readonly<{datasetId: string, protocol: string}>}
 */
export function createCandidateAnnDataBinding(url, candidateSource) {
  const owner = requireCandidateAnnDataSource(url, candidateSource);
  const binding = Object.freeze({
    datasetId: owner.parsed.datasetId,
    protocol: owner.parsed.protocol,
  });
  candidateAnnDataBindings.set(binding, owner);
  return binding;
}

function getAnnDataBinding(url, candidateBinding) {
  if (candidateBinding === null) {
    return getActiveAnnDataBinding(url);
  }
  if (
    typeof candidateBinding !== 'object' ||
    !candidateAnnDataBindings.has(candidateBinding)
  ) {
    throw new ContractError('direct-anndata-binding-origin',
      'Direct AnnData candidate binding must be created by ' +
      'createCandidateAnnDataBinding().'
    );
  }
  const owner = candidateAnnDataBindings.get(candidateBinding);
  const parsed = parseAnnDataUrl(url);
  if (
    parsed === null ||
    parsed.protocol !== owner.parsed.protocol ||
    parsed.datasetId !== owner.parsed.datasetId
  ) {
    throw Object.assign(new Error(
      'Direct AnnData candidate binding does not own the requested protocol ' +
      'and dataset id.'
    ), { code: 'direct-anndata-binding-mismatch' });
  }
  // The owner was parsed from the binding's dataset base; the path a caller
  // names belongs to the request, exactly as for an active binding.
  return { adapter: currentAdapterOf(owner.source, owner.parsed.datasetId), source: owner.source, parsed };
}

/**
 * Resolve one explicit direct-AnnData URL against the exact active dataset.
 * Direct readers are mutable single-dataset sources, so protocol and dataset
 * identity must both match before any adapter data is exposed.
 *
 * @param {string} url
 * @returns {{adapter: Object, source: Object, parsed: {protocol: string, datasetId: string, path: string}}}
 */
export function getActiveAnnDataBinding(url) {
  const parsed = parseAnnDataUrl(url);
  if (!parsed) {
    throw Object.assign(new Error(
      `Direct AnnData access requires an explicit anndata:// URL: ${String(url)}`
    ), { code: 'direct-anndata-url' });
  }
  if (
    typeof parsed.datasetId !== 'string' ||
    parsed.datasetId.length === 0
  ) {
    throw Object.assign(new Error(
      `Direct AnnData URL is missing its exact dataset id: ${String(url)}`
    ), { code: 'direct-anndata-url-dataset-id' });
  }

  const manager = getDataSourceManager();
  if (!isAnnDataActive()) {
    throw Object.assign(new Error(
      `Direct AnnData URL uses ${parsed.protocol}://, but the active ` +
      'dataset is not read by a direct AnnData source'
    ), { code: 'direct-anndata-not-active' });
  }
  if (manager.activeDatasetId !== parsed.datasetId) {
    throw Object.assign(new Error(
      `Direct AnnData URL belongs to dataset "${parsed.datasetId}", but ` +
      `the active dataset is "${String(manager.activeDatasetId)}"`
    ), { code: 'direct-anndata-other-dataset' });
  }

  const source = getAnnDataSource();
  if (!source || source.datasetId !== parsed.datasetId) {
    throw Object.assign(new Error(
      `Direct AnnData source does not own dataset "${parsed.datasetId}"`
    ), { code: 'direct-anndata-source-dataset' });
  }
  const adapter = source.getAdapter?.();
  if (!adapter) {
    throw Object.assign(new Error(
      `Direct AnnData adapter is unavailable for dataset "${parsed.datasetId}"`
    ), { code: 'direct-anndata-adapter-unavailable' });
  }
  return { adapter, source, parsed };
}

// =========================================================================
// Unified data access functions
// =========================================================================

/**
 * Load one embedding from an AnnData source, by its route below the
 * dataset: `obsm/{obsm}/{cols}`, an `obsm` array read at some columns.
 * The positions are that array's display coordinates, with their display
 * transform and bounds, and the caller owns them (`getEmbeddingPayload`).
 *
 * @param {string} url - Explicit direct AnnData URL
 * @param {number} dim - The dimension the caller's layout declares (1, 2, or 3)
 * @param {{signal?: AbortSignal|null}} [options] - Cancels the read
 * @returns {Promise<import('./embedding-payload.js').EmbeddingPayload>}
 */
export async function anndataLoadPoints(
  url,
  dim,
  options = {},
  candidateBinding = null
) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  return adapter.getEmbeddingPayload(parsed.path, dim, { signal: options.signal ?? null });
}

/**
 * The cell-order digest of one embedding of an AnnData source over the open
 * cells, by its route below the dataset (`obsm/{obsm}/{cols}`, or
 * `obs_names` for the names basis: `getCellOrderDigest`).
 *
 * @param {string} url - Explicit direct AnnData URL
 * @param {{of?: {kept: Uint32Array|null}|null, signal?: AbortSignal|null}} [options] - `of`: these cells of the file in
 *   place of the open ones; `signal` cancels what is read for it
 * @returns {Promise<string>}
 */
export async function anndataCellOrderDigest(url, options = {}, candidateBinding = null) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  return adapter.getCellOrderDigest(parsed.path, { of: options.of ?? null, signal: options.signal ?? null });
}

/**
 * Load one vector field from an AnnData source, by its URL: the route
 * `vectors/{vector}/{vcols}/{embedding}/{ecols}`.
 *
 * @param {string} url - Explicit direct AnnData URL of the vector field
 * @param {number} dim - The bound embedding's dimension (1, 2, or 3)
 * @param {{signal?: AbortSignal|null}} [options] - Cancels the reads
 * @returns {Promise<{vectors: Float32Array, maxMagnitude: number}>} Display
 *   vectors (shared, read-only) and the largest one's magnitude
 */
export async function anndataLoadVectors(
  url,
  dim,
  options = {},
  candidateBinding = null
) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  return adapter.getVectorPayload(parsed.path, dim, { signal: options.signal ?? null });
}

/**
 * The data-mapping candidate catalog of an AnnData source.
 *
 * @param {string} url - Explicit direct AnnData URL
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Object}
 */
export function anndataGetMappingCandidates(
  url,
  options = {},
  candidateBinding = null
) {
  const signal = getMetadataLoadSignal(
    options,
    'Direct AnnData data-mapping catalog'
  );
  throwIfAborted(signal);
  const { adapter } = getAnnDataBinding(url, candidateBinding);
  return adapter.getMappingCandidates();
}

/**
 * The data-mapping candidate catalog of an AnnData source completed with what
 * its matrices' values tell (whether each holds counts), read after the
 * first view (`BaseAnnDataAdapter.completeMappingCandidates`).
 *
 * @param {string} url - Explicit direct AnnData URL
 * @returns {Promise<Object>}
 */
export function anndataCompleteMappingCandidates(url, candidateBinding = null) {
  const { adapter } = getAnnDataBinding(url, candidateBinding);
  return adapter.completeMappingCandidates();
}

/**
 * The obs field list of an AnnData source (its `obs` route).
 * @param {string} url - Explicit direct AnnData URL
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Object}
 */
export function anndataGetObsFields(
  url,
  options = {},
  candidateBinding = null
) {
  const signal = getMetadataLoadSignal(
    options,
    'Direct AnnData obs field list'
  );
  throwIfAborted(signal);
  const { adapter } = getAnnDataBinding(url, candidateBinding);
  const fields = adapter.getObsFields();
  throwIfAborted(signal);
  return fields;
}

/**
 * One gene list of an AnnData source: the file's own (`var`) or a mapped one
 * (`var/{axis}/{names}`).
 * @param {string} url - Explicit direct AnnData URL
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object>}
 */
export async function anndataGetGeneList(
  url,
  options = {},
  candidateBinding = null
) {
  const signal = getMetadataLoadSignal(
    options,
    'Direct AnnData gene list'
  );
  throwIfAborted(signal);
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  const geneList = await awaitWithSignal(adapter.getGeneList(parsed.path), signal);
  throwIfAborted(signal);
  return geneList;
}

/**
 * Which other name source of one gene list's genes holds the most of `names`
 * (`BaseAnnDataAdapter.findGeneNames`).
 *
 * @param {string} url - The gene list's URL (`<base>var` or a mapped route)
 * @param {ReadonlyArray<string>} choices - `index`, `column:<name>`
 * @param {ReadonlyArray<string>} names
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<{choice: string, names: string[]}|null>}
 */
export async function anndataFindGeneNames(url, choices, names, { signal = null } = {}) {
  const { adapter, parsed } = getActiveAnnDataBinding(url);
  return adapter.findGeneNames(parsed.path, choices, names, { signal });
}

/**
 * The genes of one gene list that one boolean var column of their axis marks
 * (`BaseAnnDataAdapter.getMarkedGenes`), by their names in that list.
 *
 * @param {string} url - The gene list's URL (`<base>var` or a mapped route)
 * @param {string} column
 * @returns {Promise<string[]|null>}
 */
export async function anndataLoadMarkedGenes(url, column, candidateBinding = null) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  return adapter.getMarkedGenes(parsed.path, column);
}

/**
 * Load obs field data from AnnData source
 * @param {string} url - Explicit direct AnnData URL
 * @param {string} fieldKey - Field name
 * @param {{signal?: AbortSignal|null}} [options] - Cancels the read
 * @returns {Promise<{data: ArrayBuffer, kind: string, categories?: string[]}>}
 */
export async function anndataLoadObsField(
  url,
  fieldKey,
  options = {},
  candidateBinding = null
) {
  const { adapter } = getAnnDataBinding(url, candidateBinding);
  return adapter.getObsFieldData(fieldKey, { signal: options.signal ?? null });
}

/**
 * The digest of an obs column the caller holds over the open cells of an
 * AnnData source (`BaseAnnDataAdapter.digestObsField`).
 * @param {string} url - Explicit direct AnnData URL
 * @param {Parameters<typeof import('./field-digest.js').fieldDigest>[0]} column
 * @returns {Promise<string>}
 */
export async function anndataDigestObsField(url, column, candidateBinding = null) {
  const { adapter } = getAnnDataBinding(url, candidateBinding);
  return adapter.digestObsField(column);
}

/**
 * Load one gene's values from an AnnData source, by its URL: `var/{g}` for
 * the file's own gene list, or `var/{axis}/{names}/{g}` for a mapped one.
 * @param {string} url - Explicit direct AnnData URL of the gene
 * @param {{signal?: AbortSignal|null, onPartial?: ((values: Float32Array, cells: number) => void)|null}} [options] -
 *   Cancels the read; `onPartial` hears the gene on more cells as they are read (`getGeneValues`)
 * @returns {Promise<Float32Array>}
 */
export async function anndataLoadGeneValues(
  url,
  options = {},
  candidateBinding = null
) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  return adapter.getGeneValues(parsed.path, {
    signal: options.signal ?? null,
    owner: options.owner ?? null,
    key: options.key ?? null,
    onPartial: options.onPartial ?? null,
  });
}

/**
 * Rows `[start, end)` of the open cells of one dataset part, by its URL --
 * what an opening grown in place appends (`app/open-cells-resize.js`) and
 * an analysis's first pass reads on the first cells of priority order:
 * `kind` `embedding` (`obsm/{i}/{cols}`, `options.dimension`), `vectors`
 * (`vectors/...`, `options.dimension`), `obs` (`obs`, `options.key` and
 * the field's loaded `options.categories`) or `gene` (`var/...`). Each is,
 * bit for bit, the whole read's rows (`BaseAnnDataAdapter`, "Rows of the
 * open cells").
 *
 * @param {'embedding'|'vectors'|'obs'|'gene'} kind
 * @param {string} url
 * @param {[number, number]} rows
 * @param {{signal?: AbortSignal|null, owner?: string|null, dimension?: number, key?: string,
 *   categories?: ReadonlyArray<string|number|boolean>|null}} [options]
 * @param {Object|null} [candidateBinding]
 */
export async function anndataLoadRows(kind, url, rows, options = {}, candidateBinding = null) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  const signal = options.signal ?? null;
  if (kind === 'embedding') return adapter.getEmbeddingRows(parsed.path, options.dimension, rows, { signal });
  if (kind === 'vectors') return adapter.getVectorRows(parsed.path, options.dimension, rows, { signal });
  if (kind === 'obs') return adapter.getObsFieldRows(options.key, rows, { categories: options.categories ?? null, signal });
  if (kind === 'gene') return adapter.getGeneValueRows(parsed.path, rows, { signal, owner: options.owner ?? null });
  throw new ContractError('dataset-part-kind', `No rows of a dataset part of kind '${String(kind)}'.`);
}

/**
 * What reading the gene at `url` costs now (`getGeneReadPlan`), or null
 * when the source cannot tell.
 *
 * @param {string} url - Explicit direct AnnData URL of the gene
 * @returns {Promise<Object|null>}
 */
export async function anndataGeneReadPlan(url, candidateBinding = null) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  return adapter.getGeneReadPlan?.(parsed.path) ?? null;
}

/**
 * Whether the obs column `key`, named like the cells' total counts, is their
 * total in the matrix of the gene at `url` (`getNamedTotalsAgree`).
 *
 * @param {string} url - Explicit direct AnnData URL of a gene of the matrix
 * @param {string} key
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<import('./anndata/reader/named-totals.js').TotalsAgreement>}
 */
export async function anndataNamedTotalsAgree(url, key, options = {}) {
  const { adapter, parsed } = getAnnDataBinding(url, null);
  return adapter.getNamedTotalsAgree(parsed.path, key, options);
}

/**
 * The entries the genes at `urls` hold, as far as the reader knows without
 * a read (`getCountedGeneEntries`): null for each it does not know.
 *
 * @param {ReadonlyArray<string>} urls - Genes of one matrix
 * @returns {Promise<Array<number|null>>}
 */
export async function anndataCountedGeneEntries(urls) {
  const bindings = urls.map(url => getAnnDataBinding(url, null));
  return bindings[0].adapter.getCountedGeneEntries(bindings.map(binding => binding.parsed.path));
}

/**
 * The gene sample of the gene at `url` (`getGeneSample`): `{cells, of}` when
 * its matrix's genes are read for the first open cells only, else null.
 *
 * @param {string} url
 * @param {{held?: boolean, signal?: AbortSignal|null}} [options] - `held`: once they are read for some cell
 * @returns {Promise<{cells: number, of: number}|null>}
 */
export async function anndataGeneSampleOf(url, options = {}) {
  const { adapter, parsed } = getAnnDataBinding(url, null);
  return adapter.getGeneSample?.(parsed.path, options) ?? null;
}

/**
 * What reading the matrix of the gene at `url` for the first `target` open
 * cells costs beyond the gene sample (`getGeneSampleCost`), or null.
 *
 * @param {string} url
 * @param {number} target
 * @param {{geneTime?: {ms: number, spentBytes: number, spentRequests?: number}|null}} [options]
 */
export async function anndataGeneSampleCost(url, target, options = {}) {
  const { adapter, parsed } = getAnnDataBinding(url, null);
  return adapter.getGeneSampleCost?.(parsed.path, target, options) ?? null;
}

/**
 * Read the matrix of the gene at `url` for the first `target` open cells
 * (`growGeneSample`).
 *
 * @param {string} url
 * @param {number} target
 * @param {{signal?: AbortSignal|null, onStep?: Function|null, topUp?: boolean}} [options]
 */
export async function anndataGrowGeneSample(url, target, options = {}) {
  const { adapter, parsed } = getAnnDataBinding(url, null);
  if (typeof adapter.growGeneSample !== 'function') return null;
  return adapter.growGeneSample(parsed.path, target, options);
}

/**
 * The open cells genes are read for in the AnnData dataset behind `url`
 * (`geneSample`), or null (every open cell, or no dataset open there).
 *
 * @param {string} url
 */
export function anndataGeneSample(url) {
  try {
    return getAnnDataBinding(url, null).adapter.geneSample?.() ?? null;
  } catch {
    return null;
  }
}

/**
 * The obs fields the AnnData file behind `url` names as its cells' totals
 * (`uns['cellucid']['totalCounts']`: by modality, null for a file of one),
 * or null when it names none or is not open.
 *
 * @param {string} url
 * @returns {ReadonlyMap<string|null, {field: string, over: 'all genes'|'source panel'|'stored genes'}>|null}
 */
export function anndataStoredTotals(url) {
  try {
    return getAnnDataBinding(url, null).adapter.getFileMetadata?.()?.totalCounts ?? null;
  } catch {
    return null;
  }
}

/**
 * The link the AnnData file behind `url` is read over, as its reader last
 * measured it (`AnnDataReaderClient.linkMeasurement()`:
 * `{latencyMs, bytesPerMs, backgroundConcurrency, protocol}`), or null when
 * no dataset is open there or nothing has been measured yet.
 *
 * @param {string} url
 * @returns {Readonly<Object>|null}
 */
export function anndataLinkMeasurement(url) {
  let binding;
  try {
    binding = getAnnDataBinding(url, null);
  } catch {
    return null;
  }
  return binding.adapter.linkMeasurement?.() ?? null;
}

/**
 * One gene's non-zero entries from an AnnData source, by its URL
 * (`getGeneSparseValues`): `{length, indices, values}`, owned by the caller.
 * @param {string} url - Explicit direct AnnData URL of the gene
 * @param {{signal?: AbortSignal|null, owner?: string|null}} [options] - `signal`
 *   cancels the read; `owner` is the job it is for
 * @returns {Promise<{length: number, indices: Uint32Array, values: Float32Array}>}
 */
export async function anndataLoadGeneSparse(
  url,
  options = {},
  candidateBinding = null
) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  return adapter.getGeneSparseValues(parsed.path, {
    signal: options.signal ?? null,
    owner: options.owner ?? null,
  });
}

/**
 * Some genes' values in some cells of an AnnData source, read by cell or by
 * gene, whichever costs less (`getGeneCellSubset`).
 * @param {ReadonlyArray<string>} urls - Gene URLs of one matrix
 * @param {ArrayLike<number>} cells - Distinct cell positions
 * @param {{signal?: AbortSignal|null, owner?: string|null, runGenes?: number|null}} [options] - `signal`
 *   cancels the read; `owner` is the job it is for
 * @returns {Promise<{pointers: Float64Array, cellIndex: Int32Array, values: Float32Array}>}
 */
export async function anndataLoadGeneCellSubset(
  urls,
  cells,
  options = {},
  candidateBinding = null
) {
  const bindings = urls.map(url => getAnnDataBinding(url, candidateBinding));
  const { adapter } = bindings[0];
  if (bindings.some(binding => binding.adapter !== adapter)) {
    throw Object.assign(new RangeError('A cell subset reads the genes of one dataset.'), { code: 'cells-one-dataset' });
  }
  return adapter.getGeneCellSubset(
    bindings.map(binding => binding.parsed.path),
    cells,
    { signal: options.signal ?? null, owner: options.owner ?? null, runGenes: options.runGenes ?? null }
  );
}

/**
 * Whether the AnnData source behind `url` delivers genes to analysis
 * workers over a gene route (`gene-delivery.js`).
 *
 * @param {string} url
 * @returns {boolean}
 */
export function anndataDeliversGenes(url, candidateBinding = null) {
  return getAnnDataBinding(url, candidateBinding).adapter.deliversGenes();
}

/**
 * Open gene route `id` in the reader of the AnnData source behind `url`.
 *
 * @param {string} url
 * @param {string} id
 * @param {MessagePort[]} ports - One per analysis worker, transferred
 * @returns {Promise<void>}
 */
export function anndataOpenGeneRoute(url, id, ports, candidateBinding = null) {
  return getAnnDataBinding(url, candidateBinding).adapter.openGeneRoute(id, ports);
}

/**
 * The new port of gene route `id`'s worker `worker` (the pool replaced it).
 *
 * @returns {Promise<void>}
 */
export function anndataReplaceGeneRoutePort(url, id, worker, port, generation, candidateBinding = null) {
  return getAnnDataBinding(url, candidateBinding).adapter.replaceGeneRoutePort(id, worker, port, generation);
}

/**
 * Let gene route `id` go.
 *
 * @returns {Promise<void>}
 */
export function anndataCloseGeneRoute(url, id, candidateBinding = null) {
  return getAnnDataBinding(url, candidateBinding).adapter.closeGeneRoute(id);
}

/**
 * Genes' non-zero entries of an AnnData source, by their URLs (one
 * matrix), delivered to analysis workers (`deliverGeneColumns`).
 *
 * @param {ReadonlyArray<string>} urls
 * @param {Object} delivery
 * @param {{signal?: AbortSignal|null, owner?: string|null}} [options]
 * @returns {Promise<{bytes: number[]}>}
 */
export async function anndataDeliverGeneColumns(urls, delivery, options = {}, candidateBinding = null) {
  const bindings = urls.map(url => getAnnDataBinding(url, candidateBinding));
  const { adapter } = bindings[0];
  if (bindings.some(binding => binding.adapter !== adapter)) {
    throw Object.assign(new RangeError('A gene delivery reads the genes of one dataset.'), { code: 'genes-one-dataset' });
  }
  return adapter.deliverGeneColumns(
    bindings.map(binding => binding.parsed.path),
    delivery,
    { signal: options.signal ?? null, owner: options.owner ?? null }
  );
}

/**
 * Some genes in some cells of an AnnData source, each run of genes
 * delivered to its analysis worker (`deliverGeneCellSubset`).
 *
 * @param {ReadonlyArray<string>} urls
 * @param {ArrayLike<number>} cells
 * @param {Object} delivery
 * @param {{signal?: AbortSignal|null, owner?: string|null, runGenes?: number|null}} [options]
 * @returns {Promise<{bytes: number}>}
 */
export async function anndataDeliverGeneCellSubset(urls, cells, delivery, options = {}, candidateBinding = null) {
  const bindings = urls.map(url => getAnnDataBinding(url, candidateBinding));
  const { adapter } = bindings[0];
  if (bindings.some(binding => binding.adapter !== adapter)) {
    throw Object.assign(new RangeError('A cell subset reads the genes of one dataset.'), { code: 'cells-one-dataset' });
  }
  return adapter.deliverGeneCellSubset(
    bindings.map(binding => binding.parsed.path),
    cells,
    delivery,
    { signal: options.signal ?? null, owner: options.owner ?? null, runGenes: options.runGenes ?? null }
  );
}

/**
 * What getting the outlier quantiles of one categorical obs field in one
 * latent space costs, by its URL, before anything is read.
 * @param {string} url
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object>}
 */
export async function anndataDescribeOutlierQuantiles(url, options = {}, candidateBinding = null) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  return adapter.describeLatentOutlierQuantiles(parsed.path, { signal: options.signal ?? null });
}

/**
 * The outlier quantiles of one categorical obs field in one latent space of
 * an AnnData source (stored in the file, else computed), by its URL
 * (`outliers/{obsm}/{field}`).
 * @param {string} url - Explicit direct AnnData URL of the outlier quantiles
 * @param {{signal?: AbortSignal|null, codes?: Uint8Array|Uint16Array|Uint32Array|null}} [options]
 *   `signal` cancels the computation; `codes` are the field's codes when the
 *   caller holds them
 * @returns {Promise<Float32Array>}
 */
export async function anndataLoadOutlierQuantiles(
  url,
  options = {},
  candidateBinding = null
) {
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  return adapter.getLatentOutlierQuantiles(parsed.path, {
    signal: options.signal ?? null,
    codes: options.codes ?? null,
  });
}

function requireMappedObspKey(adapter, obspIndex) {
  const item = adapter.getMappingCandidates().obsp[obspIndex];
  if (item === undefined) {
    throw Object.assign(new RangeError(`This file has no obsp entry ${obspIndex}.`), { code: 'obsp-missing' });
  }
  return item.key;
}

/**
 * Load connectivity edges from AnnData source
 * @param {string} url - Explicit direct AnnData URL
 * @param {{signal: AbortSignal}} options
 * @returns {Promise<import('./connectivity-edges.js').ConnectivityEdges|null>}
 */
export async function anndataLoadConnectivity(
  url,
  options,
  candidateBinding = null
) {
  const plain = options !== null && typeof options === 'object' && !Array.isArray(options);
  if (!plain) getMetadataLoadSignal(options, 'Direct AnnData connectivity payload');
  const { readKey = null, ...signalOptions } = options;
  const signal = getMetadataLoadSignal(
    signalOptions,
    'Direct AnnData connectivity payload'
  );
  if (signal === null) {
    throw new ContractError('connectivity-signal',
      'Direct AnnData connectivity payload options.signal is required'
    );
  }
  throwIfAborted(signal);
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  if (typeof adapter.getConnectivityEdges !== 'function') {
    throw new ContractError('direct-anndata-adapter-method',
      'Direct AnnData adapters are required to implement getConnectivityEdges()'
    );
  }
  // A mapped graph's route names the obsp entry; the dataset's own route
  // (`obsp`) names the graph the file opens with.
  const obspIndex = parseMappingGraphPath(parsed.path);
  const edgeOptions = obspIndex === null
    ? { signal, readKey }
    : { signal, readKey, key: requireMappedObspKey(adapter, obspIndex) };
  const edges = await awaitWithSignal(adapter.getConnectivityEdges(edgeOptions), signal);
  throwIfAborted(signal);
  return edges;
}

/**
 * Some open cells' neighbors in a neighbor graph of an AnnData source (the
 * file's own, `obsp`, or a mapped one, `obsp/{p}`), read from the file by
 * row (`BaseAnnDataAdapter.getConnectivityRows`): the k-NN tool's frontier.
 *
 * @param {string} url - Explicit direct AnnData URL of the graph
 * @param {Uint32Array} cells - Distinct open cells
 * @param {{signal: AbortSignal}} options
 * @returns {Promise<{offsets: Uint32Array, neighbors: Uint32Array}>}
 */
export async function anndataLoadConnectivityRows(url, cells, options, candidateBinding = null) {
  const signal = getMetadataLoadSignal(options, 'Direct AnnData connectivity rows');
  if (signal === null) {
    throw new ContractError('connectivity-signal', 'Direct AnnData connectivity rows options.signal is required');
  }
  throwIfAborted(signal);
  const { adapter, parsed } = getAnnDataBinding(url, candidateBinding);
  if (typeof adapter.getConnectivityRows !== 'function') {
    throw new ContractError('direct-anndata-adapter-method', 'Direct AnnData adapters are required to implement getConnectivityRows()');
  }
  const obspIndex = parseMappingGraphPath(parsed.path);
  const rowOptions = obspIndex === null
    ? { signal, cells }
    : { signal, cells, key: requireMappedObspKey(adapter, obspIndex) };
  return awaitWithSignal(adapter.getConnectivityRows(rowOptions), signal);
}

/**
 * The summary of one neighbor graph of an AnnData source: the file's own
 * (`obsp`) or a mapped one (`obsp/{p}`).
 * @param {string} url - Explicit direct AnnData URL
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object|null>}
 */
export async function anndataGetConnectivitySummary(
  url,
  options = {},
  candidateBinding = null
) {
  const signal = getMetadataLoadSignal(
    options,
    'Direct AnnData connectivity summary'
  );
  throwIfAborted(signal);
  const { adapter, source, parsed } = getAnnDataBinding(url, candidateBinding);
  const obspIndex = parseMappingGraphPath(parsed.path);
  if (obspIndex !== null) {
    return awaitWithSignal(adapter.getMappedConnectivitySummary(obspIndex, { signal }), signal);
  }
  if (typeof source.getConnectivitySummary !== 'function') {
    throw new ContractError('direct-anndata-adapter-method',
      'Direct AnnData sources are required to implement getConnectivitySummary()'
    );
  }
  const summary = await awaitWithSignal(source.getConnectivitySummary({ signal }), signal);
  if (summary === null) {
    return null;
  }
  if (!summary) {
    throw Object.assign(new Error(
      'Invalid direct connectivity summary: only exact null represents absence'
    ), { code: 'connectivity-summary-absence' });
  }
  return summary;
}

/**
 * Get dataset identity/metadata from AnnData source
 * @param {string} url - Explicit direct AnnData URL
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Object}
 */
export function anndataGetDatasetIdentity(
  url,
  options = {},
  candidateBinding = null
) {
  const signal = getMetadataLoadSignal(
    options,
    'Direct AnnData dataset identity'
  );
  throwIfAborted(signal);
  const { adapter } = getAnnDataBinding(url, candidateBinding);
  const identity = adapter.getMetadata();
  throwIfAborted(signal);
  return identity;
}

// =========================================================================
// URL helpers (for protocol handling)
// =========================================================================

/**
 * Check if a URL is a direct AnnData URL (`anndata://`)
 * @param {string} url
 * @returns {boolean}
 */
export function isAnnDataUrl(url) {
  return typeof url === 'string' && url.startsWith(SCHEME);
}

/**
 * Parse a direct AnnData URL (`anndata://<dataset id>/<path>`)
 * @param {string} url
 * @returns {{protocol: string, datasetId: string, path: string}|null}
 */
function parseAnnDataUrl(url) {
  if (!isAnnDataUrl(url) || url.length === 0) return null;
  const withoutProtocol = url.substring(SCHEME.length);
  const slashIdx = withoutProtocol.indexOf('/');

  if (slashIdx === -1) {
    return { protocol: ANNDATA_SOURCE_TYPE, datasetId: withoutProtocol, path: '' };
  }

  return {
    protocol: ANNDATA_SOURCE_TYPE,
    datasetId: withoutProtocol.substring(0, slashIdx),
    path: withoutProtocol.substring(slashIdx + 1)
  };
}
