/**
 * The AnnData data-mapping candidate catalog, built in the browser from the
 * metadata the opened AnnData store declares (an `.h5ad`, a Zarr store, or
 * any other input format presented as one), and the embeddings a file opens
 * with (`resolveEmbeddingSlots`).
 *
 * The catalog is answered at the `candidates` route under the dataset's base,
 * for a file opened here, from a link, or served by `cellucid serve` or a
 * notebook (which hand the browser the file itself). Everything here is
 * metadata: shapes, storage kinds and dtypes. No array value is read here:
 * `valueLoadDefect` judges values the caller read, and an embedding's own
 * check is made with its positions (`embedding-payload.js`).
 *
 * Routes address catalog entries by their position in these lists, never by
 * key, so a path never carries a dataset's vocabulary. Every route names the
 * AnnData element it reads, under the dataset's base (`anndata://<id>/`):
 *
 * - `obsm/{i}/{cols}` -- `obsm` entry `i` read at columns `cols` (`0-1`);
 * - `vectors/{v}/{vcols}/{e}/{ecols}` -- `obsm` entry `v` at `vcols`, drawn
 *   on the embedding `obsm/{e}/{ecols}`;
 * - `obsp/{p}` -- the neighbor graph in `obsp` entry `p`;
 * - `var/{axis}/{names}` -- the genes of one expression matrix (`X`, `raw`
 *   or `layer-{k}`, behind `mod-{j}:` for modality `j` of a multimodal
 *   dataset) named by one name source (`index` or `column-{k}`), and
 *   `var/{axis}/{names}/{g}` gene `g` of that list;
 * - `outliers/{l}/{f}` -- the outlier quantiles of categorical obs field `f`
 *   in the latent space `obsm` entry `l`.
 *
 * The dataset's own defaults have their own routes beside these (`obs`,
 * `var`, `var/{g}`, `obsp`; `data-loaders.js`).
 *
 * @module data/data-mapping-candidates
 */

import {
  ANNDATA_KIND,
  DIMENSION_SLOTS,
  OPENING_DIMENSIONS,
  bestGuessEmbeddingSlots,
  bestGuessTier,
  canonicalEmbeddingId,
  compareCodePoints,
  defaultColumns,
  defaultEnabledEmbeddings,
  defaultEmbeddingSlots,
  defaultExpression,
  defaultGraph,
  defaultHighlyVariable,
  defaultLog1p,
  defaultVectorBindings,
  dimensionSlot,
  hasEmbedding,
  isEmbeddingName,
  layerMatrix,
  parseVectorFieldKey,
  readingOfLog1p,
  slotDimension,
  validateEmbeddingColumns,
} from './data-mapping.js';
import { formatCount, formatCountOf } from '../utils/format-units.js';
import { deepFreeze } from '../formats/zarr/json.js';
import { ContractError } from '../utils/errors.js';

/**
 * Require one `obsp` key: a non-empty string naming a single HDF5/Zarr member.
 *
 * @param {unknown} key
 * @returns {string}
 */
export function requireObspKey(key) {
  if (typeof key !== 'string' || key.length === 0 || key.includes('/')) {
    throw new ContractError('probe-obsp-key', 'An obsp key must be a non-empty string without "/".');
  }
  return key;
}

const STORAGE_KINDS = Object.freeze(['dense', 'csr', 'csc', 'dataframe', 'other']);
const DECIMAL = '(?:0|[1-9][0-9]*)';
const EMBEDDING_ROUTE = new RegExp(
  `^obsm/(${DECIMAL})/(${DECIMAL}(?:-${DECIMAL}){0,2})$`
);

function requireArray(value, label) {
  if (!Array.isArray(value)) throw new ContractError('probe-list', `${label} must be an array.`);
  return value;
}

function requireCount(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContractError('probe-count', `${label} must be a non-negative integer.`);
  }
  return value;
}

function requireStorage(value, label) {
  if (!STORAGE_KINDS.includes(value)) {
    throw new ContractError('probe-storage', `${label} storage must be one of ${STORAGE_KINDS.join(', ')}.`);
  }
  return value;
}

function requireShape(value, label) {
  if (value === null) return null;
  if (!Array.isArray(value) || value.some(size => !Number.isSafeInteger(size) || size < 0)) {
    throw new ContractError('probe-shape', `${label} shape must be null or non-negative integers.`);
  }
  return [...value];
}

/**
 * One probed AnnData element, as a loader describes it from metadata alone.
 *
 * @typedef {{
 *   key: string,
 *   storage: 'dense'|'csr'|'csc'|'dataframe'|'other',
 *   shape: number[]|null,
 *   dtype: string,
 *   numeric: boolean
 * }} ElementProbe
 */

/**
 * Everything a loader probes for the catalog.
 *
 * @typedef {{
 *   nObs: number,
 *   nVars: number,
 *   obsm: Array<ElementProbe & {named?: boolean}>,
 *   obsp: Array<ElementProbe & {nnz: number|null}>,
 *   varColumns: Array<{key: string, dtype: string}>,
 *   X: {storage: string, dtype: string}|null,
 *   layers: ElementProbe[],
 *   raw: {nVars: number, X: {storage: string, dtype: string}, varColumns: Array<{key: string, dtype: string}>}|null,
 *   log1p: {base: number|null}|null
 * }} AnnDataProbes
 *
 * `named` of an `obsm` array: the file names its columns
 * (`obsm-column-fields.js` `obsmNameLists`).
 * `log1p` is `uns['log1p']` as `sc.pp.log1p` records it: null when the file
 * has none, else its `base` (null for e, as Scanpy writes None).
 */

function requireElementProbe(probe, label) {
  if (probe === null || typeof probe !== 'object' || Array.isArray(probe)) {
    throw new ContractError('probe-object', `${label} must be an object.`);
  }
  if (typeof probe.key !== 'string' || probe.key.length === 0) {
    throw new ContractError('probe-key', `${label} key must be a non-empty string.`);
  }
  if (typeof probe.dtype !== 'string' || probe.dtype.length === 0) {
    throw new ContractError('probe-dtype', `${label} dtype must be a non-empty string.`);
  }
  if (typeof probe.numeric !== 'boolean') {
    throw new ContractError('probe-numeric', `${label} numeric must be a boolean.`);
  }
  if (probe.problem !== undefined && (typeof probe.problem !== 'string' || probe.problem.length === 0)) {
    throw new ContractError('probe-problem', `${label} problem must be a non-empty string when given.`);
  }
  return {
    key: probe.key,
    storage: requireStorage(probe.storage, label),
    shape: requireShape(probe.shape, label),
    dtype: probe.dtype,
    numeric: probe.numeric,
    problem: probe.problem ?? null,
  };
}

/**
 * Describe every `obsm` entry with its listing-time verdict, in the
 * file's key order. A data frame whose every column holds numbers is
 * usable, as the array of its columns (a fate table drawn as a layout); a
 * frame with any other column is a table, and a sparse matrix is not
 * drawn (its columns are fields of the cells all the same,
 * `obsm-column-fields.js`).
 *
 * @param {ReadonlyArray<ElementProbe>} probes
 * @param {number} nObs
 * @returns {Array<{key: string, storage: string, shape: number[]|null, dtype: string, named: boolean, usable: boolean, reason: string|null}>}
 */
export function describeObsmProbes(probes, nObs) {
  requireCount(nObs, 'nObs');
  return requireArray(probes, 'obsm probes').map((raw, index) => {
    const probe = requireElementProbe(raw, `obsm probe ${index}`);
    const { storage, shape } = probe;
    let reason = null;
    if (probe.problem !== null) {
      reason = `cannot be read: ${probe.problem.replace(/\.\s*$/, '')}`;
    } else if (storage === 'dataframe' && !probe.numeric) {
      reason = 'obsm table, not an array';
    } else if (storage === 'csr' || storage === 'csc') {
      reason = 'sparse obsm arrays cannot be plotted';
    } else if (storage !== 'dense' && storage !== 'dataframe') {
      reason = 'not an array';
    } else if (shape === null || (shape.length !== 1 && shape.length !== 2)) {
      reason = 'not a one- or two-dimensional array';
    } else if (shape[0] !== nObs) {
      reason = `has ${formatCountOf(shape[0], 'row')}, the dataset has ${formatCountOf(nObs, 'cell')}`;
    } else if (!probe.numeric) {
      reason = 'not a numeric array';
    } else if (shape.length === 2 && shape[1] < 1) {
      reason = 'has no columns';
    }
    return {
      key: probe.key,
      storage,
      shape,
      dtype: probe.dtype,
      named: raw.named === true,
      usable: reason === null,
      reason,
    };
  });
}

/**
 * The column count of one described `obsm` entry: 1 for a plain vector, the
 * second extent of a matrix or of a data frame of numbers, and null for
 * anything that is not read as a dense array.
 *
 * @param {{storage: string, shape: number[]|null, usable?: boolean}} item
 * @returns {number|null}
 */
export function obsmWidth(item) {
  if (item.storage === 'dataframe') return item.usable === true && item.shape !== null ? item.shape[1] : null;
  if (item.storage !== 'dense' || item.shape === null) return null;
  if (item.shape.length === 1) return 1;
  if (item.shape.length === 2) return item.shape[1];
  return null;
}

/**
 * The entries the embedding rules of `data-mapping.js` read: what a file
 * opens on and what is turned on by default. A data frame of numbers, or an
 * array whose columns the file names (`named`), counts as the array of its
 * columns where its key names an embedding (`isEmbeddingName`: an `X_umap`
 * written from an R data frame, a `UMAP_LSI`). Under any other key its
 * columns are named quantities (fates, scores, proteins), not axes: it is
 * drawn when a person chooses it, never by these rules, so a file opens on
 * the same layout whatever tables it holds beside it (and on the one
 * Python's rules choose, `obsm_entries`).
 *
 * @param {ReadonlyArray<{key: string, storage: string, shape: number[]|null, named?: boolean, usable: boolean, reason: string|null}>} described
 * @returns {Array<{key: string, width: number|null, usable: boolean, reason: string|null}>}
 */
export function obsmEntries(described) {
  return described.map(item => ((item.storage === 'dataframe' || item.named === true) && item.usable && !isEmbeddingName(item.key)
    ? { key: item.key, width: obsmWidth(item), usable: false, reason: `${item.storage === 'dataframe' ? 'a data frame' : 'an array of named columns'}, drawn when chosen` }
    : { key: item.key, width: obsmWidth(item), usable: item.usable, reason: item.reason }));
}

function describeObsp(probes, nObs) {
  return requireArray(probes, 'obsp probes').map((raw, index) => {
    const probe = requireElementProbe(raw, `obsp probe ${index}`);
    const { storage, shape } = probe;
    let reason = null;
    if (probe.problem !== null) {
      reason = `cannot be read: ${probe.problem.replace(/\.\s*$/, '')}`;
    } else if (storage !== 'dense' && storage !== 'csr' && storage !== 'csc') {
      reason = 'not a matrix';
    } else if (shape === null || shape.length !== 2 || shape[0] !== shape[1]) {
      reason = 'not square';
    } else if (shape[0] !== nObs) {
      reason = `has ${formatCountOf(shape[0], 'row')}, the dataset has ${formatCountOf(nObs, 'cell')}`;
    } else if (!probe.numeric) {
      reason = 'not a numeric matrix';
    }
    const nnz = raw.nnz;
    if (nnz !== null && !(Number.isSafeInteger(nnz) && nnz >= 0)) {
      throw new ContractError('probe-obsp-nnz', `obsp probe ${index} nnz must be null or a non-negative integer.`);
    }
    return {
      key: probe.key,
      storage,
      shape,
      dtype: probe.dtype,
      nnz: storage === 'csr' || storage === 'csc' ? nnz : null,
      usable: reason === null,
      reason,
    };
  });
}

function describeVarColumns(columns) {
  return requireArray(columns, 'var column probes').map((column, index) => {
    if (
      column === null ||
      typeof column !== 'object' ||
      typeof column.key !== 'string' ||
      column.key.length === 0 ||
      typeof column.dtype !== 'string' ||
      column.dtype.length === 0
    ) {
      throw new ContractError('probe-var-column', `var column probe ${index} must name its key and dtype.`);
    }
    let reason = null;
    if (/^float(16|32|64)$/.test(column.dtype)) {
      reason = 'floating-point values cannot name genes';
    } else if (column.dtype === 'bool') {
      reason = 'true/false values cannot name genes';
    }
    return { key: column.key, dtype: column.dtype, usable: reason === null, reason };
  });
}

/** A probe's `counts`: true, false, or null (not probed). */
function countsOf(probe, label) {
  const counts = probe.counts ?? null;
  if (counts !== null && typeof counts !== 'boolean') throw new ContractError('probe-counts', `${label} counts must be a boolean or null.`);
  return counts;
}

/** A probe's `negative`, whether one of the values read is below 0: true, false, or null (not probed). */
function negativeOf(probe, label) {
  const negative = probe.negative ?? null;
  if (negative !== null && typeof negative !== 'boolean') throw new ContractError('probe-negative', `${label} negative must be a boolean or null.`);
  return negative;
}

/** A probe's `corrected`: whether its counts are without their ambient RNA; false when it says nothing. */
function correctedOf(probe, label) {
  const corrected = probe.corrected ?? false;
  if (typeof corrected !== 'boolean') throw new ContractError('probe-corrected', `${label} corrected must be a boolean.`);
  return corrected;
}

/** A probe's `estimated`: whether the counts it holds are not all whole numbers. */
function estimatedOf(probe, label) {
  const estimated = probe.estimated ?? false;
  if (typeof estimated !== 'boolean' || (estimated && probe.counts !== true)) throw new ContractError('probe-estimated', `${label} estimated must be a boolean, true only of counts.`);
  return estimated;
}

/**
 * A probe's `notLog1p`: null (the values are not too large to be log1p, or
 * were not probed), or what says they are (`anndata/probe.js`
 * `storedValueFacts`): the largest value read, and the cell total its log1p
 * undone implies (null past float64).
 */
function notLog1pOf(probe, label) {
  const notLog1p = probe.notLog1p ?? null;
  if (notLog1p === null) return null;
  if (
    typeof notLog1p !== 'object' || !Number.isFinite(notLog1p.value) ||
    !(notLog1p.total === null || (typeof notLog1p.total === 'number' && Number.isFinite(notLog1p.total)))
  ) {
    throw new ContractError('probe-not-log1p', `${label} notLog1p must be null or {value, total}.`);
  }
  return { value: notLog1p.value, total: notLog1p.total };
}

/** What a probe's values show of a log1p by themselves (`anndata/log1p-evidence.js`): `{base}`, false, or null (nothing, or not probed). */
function shownLog1pOf(probe, label) {
  const shown = probe.log1p ?? null;
  if (shown === null || shown === false) return shown;
  if (typeof shown !== 'object' || !(shown.base === null || (Number.isFinite(shown.base) && shown.base > 0 && shown.base !== 1))) {
    throw new ContractError('probe-log1p-shown', `${label} log1p must be null, false or {base}.`);
  }
  return { base: shown.base };
}

/** What a probe's samples hold where their values are not of one kind (`anndata/probe.js` `MixedValues`), or null. */
function mixedOf(probe, label) {
  const mixed = probe.mixed ?? null;
  if (mixed !== null && (probe.counts !== false || !Array.isArray(mixed) || mixed.length < 2)) {
    throw new ContractError('probe-mixed', `${label} mixed must be null, or two or more kinds of values with the samples that hold each, of a matrix that holds no counts.`);
  }
  return mixed;
}

function describeMatrix(matrix, label) {
  if (matrix === null) return null;
  if (typeof matrix?.dtype !== 'string') {
    throw new ContractError('probe-dtype', `${label} must name its dtype.`);
  }
  const scaled = matrix.scaled ?? null;
  if (scaled !== null && typeof scaled !== 'boolean') throw new ContractError('probe-scaled', `${label} scaled must be a boolean or null.`);
  // `scaled`: whether a dense float matrix holds negative values in its
  // first chunk (`sc.pp.scale`), null when it was not probed; `counts`:
  // whether it holds counts (an integer dtype, whole non-negative first
  // values, or estimates: `estimated`), null when it was not probed; `corrected`: whether those counts
  // are without their ambient RNA, so need not be whole;
  // `mixed`: what its samples hold, where that is not of one kind.
  return { storage: requireStorage(matrix.storage, label), dtype: matrix.dtype, scaled, counts: countsOf(matrix, label), corrected: correctedOf(matrix, label), negative: negativeOf(matrix, label), estimated: estimatedOf(matrix, label), notLog1p: notLog1pOf(matrix, label), log1p: shownLog1pOf(matrix, label), mixed: mixedOf(matrix, label) };
}

function describeLayers(probes, nObs, nVars) {
  return requireArray(probes, 'layer probes').map((raw, index) => {
    const probe = requireElementProbe(raw, `layer probe ${index}`);
    const { storage, shape } = probe;
    let reason = null;
    if (probe.problem !== null) {
      reason = `cannot be read: ${probe.problem.replace(/\.\s*$/, '')}`;
    } else if (storage !== 'dense' && storage !== 'csr' && storage !== 'csc') {
      reason = 'not a matrix';
    } else if (shape === null || shape.length !== 2 || shape[0] !== nObs || shape[1] !== nVars) {
      reason = `has shape ${(shape ?? []).join(' x ')}, expected ${nObs} x ${nVars}`;
    } else if (!probe.numeric) {
      reason = 'not a numeric matrix';
    }
    return { key: probe.key, storage, dtype: probe.dtype, counts: countsOf(raw, `layer probe ${index}`), corrected: correctedOf(raw, `layer probe ${index}`), negative: negativeOf(raw, `layer probe ${index}`), estimated: estimatedOf(raw, `layer probe ${index}`), notLog1p: notLog1pOf(raw, `layer probe ${index}`), log1p: shownLog1pOf(raw, `layer probe ${index}`), mixed: mixedOf(raw, `layer probe ${index}`), usable: reason === null, reason };
  });
}

function describeLog1pProbe(probe) {
  if (probe === null) return null;
  if (
    probe === undefined ||
    typeof probe !== 'object' ||
    Array.isArray(probe) ||
    Object.keys(probe).join(',') !== 'base' ||
    !(probe.base === null || (typeof probe.base === 'number' && Number.isFinite(probe.base) && probe.base > 0 && probe.base !== 1))
  ) {
    throw new ContractError('probe-log1p-base', "Probed uns['log1p'] must be null or {base}, base null or a positive number other than 1.");
  }
  return { base: probe.base };
}

/**
 * Describe what a loader probed, with the listing-time verdict of every entry.
 *
 * @param {AnnDataProbes} probes
 * @returns {{
 *   nObs: number,
 *   obsm: ReturnType<typeof describeObsmProbes>,
 *   obsp: Array<Object>,
 *   var: {n_vars: number, columns: Array<Object>},
 *   X: {storage: string, dtype: string}|null,
 *   layers: Array<Object>,
 *   raw: Object|null
 * }}
 */
export function describeAnnDataProbes(probes) {
  if (probes === null || typeof probes !== 'object' || Array.isArray(probes)) {
    throw new ContractError('probe-record', 'AnnData mapping probes must be an object.');
  }
  const nObs = requireCount(probes.nObs, 'Probed n_obs');
  const modalities = probes.modalities ?? null;
  if (modalities !== null && (!Array.isArray(modalities) || modalities.length === 0)) {
    throw new ContractError('probe-modalities', 'Probed modalities must be null or a non-empty list.');
  }
  const describedModalities = modalities === null ? null : modalities.map((modality, index) => {
    if (typeof modality?.name !== 'string' || modality.name.length === 0) {
      throw new ContractError('probe-modality-name', `Probed modality ${index} must name itself.`);
    }
    const nCells = requireCount(modality.nCells, `Probed modality '${modality.name}' n_cells`);
    return { name: modality.name, n_cells: nCells, ...describeExpression(modality, nCells, `modality '${modality.name}'`) };
  });
  if (describedModalities !== null &&
      (typeof probes.defaultModality !== 'string' || !describedModalities.some(item => item.name === probes.defaultModality))) {
    throw new ContractError('probe-default-modality', 'A multimodal probe names its default modality, one of its modalities.');
  }
  return {
    nObs,
    obsm: describeObsmProbes(probes.obsm, nObs),
    obsp: describeObsp(probes.obsp, nObs),
    ...describeExpression(probes, nObs, 'the dataset'),
    modalities: describedModalities,
    defaultModality: describedModalities === null ? null : probes.defaultModality,
  };
}

/**
 * The expression side of one probe (the dataset's, or one modality's): its
 * var axis, `X`, layers, `raw` and recorded `log1p`. `nObs` is its own row
 * count (a modality may measure fewer cells than the dataset holds).
 */
function describeExpression(probe, nObs, label) {
  const nVars = requireCount(probe.nVars, `Probed n_vars of ${label}`);
  const raw = probe.raw;
  return {
    var: { n_vars: nVars, columns: describeVarColumns(probe.varColumns) },
    X: describeMatrix(probe.X, `Probed X of ${label}`),
    layers: describeLayers(probe.layers, nObs, nVars),
    raw: raw === null
      ? null
      : {
          n_vars: requireCount(raw.nVars, `Probed raw n_vars of ${label}`),
          X: describeMatrix(raw.X, `Probed raw.X of ${label}`),
          var: { columns: describeVarColumns(raw.varColumns) },
        },
    log1p: describeLog1pProbe(probe.log1p),
  };
}

/** The reading of a matrix the catalog says nothing of. */
const NOT_READ = Object.freeze({ log1p: null, by: null });

/**
 * The expression side a mapping reads: the dataset's own, or one
 * modality's for a multimodal dataset (`{var, X, layers, raw, log1p}`), and
 * the prefix its routes carry (`mod-{j}:`). Null for a modality the dataset
 * does not have, or a multimodal dataset given none.
 *
 * @param {Object} candidates - A catalog (or a described probe)
 * @param {string|null|undefined} modality
 * @returns {{prefix: string, scope: Object}|null}
 */
export function modalityScope(candidates, modality) {
  const modalities = candidates.modalities ?? null;
  if (modalities === null) return modality === null || modality === undefined ? { prefix: '', scope: candidates } : null;
  const index = modalities.findIndex(item => item.name === modality);
  return index < 0 ? null : { prefix: `mod-${index}:`, scope: modalities[index] };
}

/**
 * What a catalog holds of one expression matrix (`X`, `raw`, `layer:<key>`):
 * its storage, its dtype and what its first values tell; undefined for one it
 * does not list.
 *
 * @param {Object} scope - `modalityScope`'s
 * @param {string} expression
 */
export function matrixFacts(scope, expression) {
  if (expression === 'X') return scope.X ?? undefined;
  if (expression === 'raw') return scope.raw?.X ?? undefined;
  return scope.layers.find(layer => layerMatrix(layer.key) === expression);
}

/**
 * The log1p a mapping reads one expression matrix as (`{base}`, null for e);
 * undefined where it reads it as stored, or is of another modality. A matrix
 * read as log1p holds no counts, whatever its first values look like, for
 * every reader: the views, the analyses and Compute.
 *
 * @param {{modality?: string|null, log1p?: Record<string, {base: number|null}>}|null} mapping
 * @param {{modality: string|null, expression: string}} matrix
 * @returns {{base: number|null}|undefined}
 */
export function markedLog1p(mapping, { modality, expression }) {
  return mapping?.log1p !== undefined && (mapping.modality ?? null) === modality ? mapping.log1p[expression] : undefined;
}

/**
 * What somebody said of how matrices are read, by matrix: log1p in a base
 * (`{base}`, null for e), or as stored (`false`). A matrix nobody spoke of is
 * absent: read as the file says.
 * @typedef {Record<string, {base: number|null}|false>} Log1pSaid
 */

/**
 * How the values of one expression matrix are written, and what says so: the
 * data mapping in use on the modality it reads (`set`: somebody said it, and
 * neither the values nor the file say the same), else the rule
 * (`readingOfLog1p`). A mapping that reads a matrix as stored where the rule
 * takes it for log1p says that it is not logged.
 *
 * @param {Object|null} candidates
 * @param {{modality?: string|null, log1p?: Record<string, {base: number|null}>}|null} mapping - The data mapping in use
 * @param {{modality: string|null, expression: string, said?: Log1pSaid}} matrix - `said`: what was said of the modality's
 *   matrices
 * @returns {import('./data-mapping.js').Log1pReading}
 */
export function matrixLog1p(candidates, mapping, { modality, expression, said = {} }) {
  const scope = candidates === null ? null : modalityScope(candidates, modality)?.scope ?? null;
  const facts = scope === null ? undefined : matrixFacts(scope, expression);
  const reading = facts === undefined ? NOT_READ : readingOfLog1p(scope.log1p, facts);
  if (mapping?.log1p === undefined || (mapping.modality ?? null) !== modality) return reading;
  const marked = markedLog1p(mapping, { modality, expression });
  const logged = reading.log1p !== null && reading.log1p !== false;
  if (marked === undefined) return logged || (said[expression] === false && reading.log1p === null) ? { log1p: false, by: 'set' } : reading;
  const known = logged && reading.log1p.base === marked.base && !(reading.by === 'assumed' && Object.hasOwn(said, expression));
  return known ? reading : { log1p: { base: marked.base }, by: 'set' };
}

/**
 * How matrices are read (a mapping's `log1p`) with what was said of some:
 * those as said, the others as `log1p` reads them.
 *
 * @param {Record<string, {base: number|null}>} log1p
 * @param {Log1pSaid} said
 * @returns {Record<string, {base: number|null}>}
 */
export function log1pAsSaid(log1p, said) {
  return Object.fromEntries(Object.entries({ ...log1p, ...said })
    .filter(([, reading]) => reading !== false)
    .sort(([a], [b]) => compareCodePoints(a, b)));
}

/**
 * How the values of each matrix of a modality are written, those somebody
 * spoke of as said: log1p in a base, not log1p (`false`), or not known (null).
 *
 * @param {Object|null} candidates
 * @param {{modality: string|null, said: Log1pSaid}} of
 * @returns {Record<string, import('./anndata/log1p-evidence.js').ShownLog1p>}
 */
export function log1pReadings(candidates, { modality, said }) {
  const scope = candidates === null ? null : modalityScope(candidates, modality)?.scope ?? null;
  if (scope === null) return { ...said };
  return Object.fromEntries(['X', 'raw', ...scope.layers.map(layer => layerMatrix(layer.key))]
    .map(matrix => [matrix, matrixFacts(scope, matrix)])
    .filter(([, facts]) => facts !== undefined)
    .map(([matrix, facts]) => [matrix, said[matrix] ?? readingOfLog1p(scope.log1p, facts).log1p]));
}

/**
 * The default reading of one modality's matrices, or of the dataset's
 * (`defaultLog1p`), and those a person is told of.
 *
 * @param {Object} scope - `modalityScope`'s
 */
export function defaultLog1pOf(scope) {
  return defaultLog1p({
    log1p: scope.log1p,
    X: scope.X,
    raw: scope.raw === null || scope.raw.X === null ? null : scope.raw.X,
    layers: scope.layers.filter(layer => layer.usable),
  });
}

/**
 * How each matrix is read (`log1p`) once the catalog knows the values of
 * some: by its default where their values were read, as before where they
 * were not.
 *
 * @param {Record<string, {base: number|null}>} log1p - The reading in use, a default's
 * @param {Object} scope - `modalityScope`'s, of the modality the mapping in use reads
 * @returns {Record<string, {base: number|null}>}
 */
export function log1pOnceRead(log1p, scope) {
  const read = ['X', 'raw', ...scope.layers.map(layer => layerMatrix(layer.key))].filter(matrix => (matrixFacts(scope, matrix)?.counts ?? null) !== null);
  const known = defaultLog1pOf(scope).log1p;
  return Object.fromEntries([...new Set([...Object.keys(log1p), ...Object.keys(known)])].sort(compareCodePoints)
    .map(matrix => [matrix, read.includes(matrix) ? known[matrix] : log1p[matrix]])
    .filter(([, reading]) => reading !== undefined));
}

/** The modality names of a catalog, null for one feature space. */
export function modalityNames(candidates) {
  return candidates.modalities === null || candidates.modalities === undefined
    ? null
    : candidates.modalities.map(item => item.name);
}

/**
 * How many of the open cells a modality holds, where it does not hold every
 * one (`300 of 2,000 cells`), else null: what the Modality select and the
 * Dataset box say of it.
 *
 * @param {{n_cells: number}} modality - Of a catalog
 * @param {number} nObs - The catalog's cells
 * @returns {string|null}
 */
export function modalityShare({ n_cells: cells }, nObs) {
  return cells === nObs ? null : `${formatCount(cells)} of ${formatCountOf(nObs, 'cell')}`;
}

/**
 * Assemble the candidate catalog of one file the browser opened.
 *
 * `slots` is the embedding resolution the adapter settled on (the default
 * rule, or the best guess after its load checks); they become the defaults,
 * and every narrow array is enabled beside them (`defaultEnabledEmbeddings`).
 * `guessed` names the groups that were guessed. The other defaults are the ones this viewer reads
 * from such a file: the default graph (`defaultGraph`: `connectivities`, else
 * Seurat's `<modality>_snn`), the var index, `raw` (else `X`, else a layer,
 * guessed; or no expression matrix: `defaultExpression`), each matrix's
 * `log1p` by its values, Scanpy's `uns['log1p']`, or for want of either (`defaultLog1p`, guessed), the
 * `highly_variable` column of the expression matrix's genes when it is boolean
 * there (`defaultHighlyVariable`, guessed), no latent space, and the vector
 * fields the default rule binds.
 *
 * `rejected` lists the `[key, reason]` of every array the best guess loaded
 * and refused: the browser has read those values, so its catalog lists them
 * as unusable with the load-time reason instead of the listing-time verdict.
 *
 * `chosen` replaces the automatic `knn`, `geneNames`, `expression` and
 * `latent` defaults with the ones a launch named (each only when given, and
 * already checked against the file by the caller); a chosen expression
 * matrix is not guessed.
 *
 * @param {ReturnType<typeof describeAnnDataProbes>} described
 * @param {{slots: Object, guessed: ReadonlyArray<string>, rejected?: ReadonlyArray<[string, string]>}} resolution
 * @param {{knn?: string|null, geneNames?: string, expression?: string|null, latent?: string|null}} [chosen]
 * @returns {Object} A deep-frozen candidate catalog.
 */
export function assembleAnnDataCandidates(described, { slots, guessed, rejected = [] }, chosen = {}) {
  const modalities = described.modalities ?? null;
  const modality = modalities === null
    ? null
    : (Object.hasOwn(chosen, 'modality') ? chosen.modality : described.defaultModality);
  // A multimodal dataset's gene names, expression, log1p and highly variable
  // genes are those of the modality it opens with.
  const scope = modalityScope(described, modality)?.scope;
  if (scope === undefined) throw Object.assign(new RangeError(`This dataset has no modality '${modality}'.`), { code: 'modality-unknown' });
  const defaults = {};
  for (const slot of DIMENSION_SLOTS) {
    const ref = slots[slot] ?? null;
    defaults[slot] = ref === null ? null : { key: ref.key, columns: [...ref.columns] };
  }
  // The graph the dataset opens with (`defaultGraph`): connectivities, else
  // Seurat's shared-nearest-neighbor graph of the modality it opens with.
  const graph = defaultGraph(described.obsp.map(item => item.key), { modality });
  const loadFailures = new Map(rejected);
  // raw when the file has it (Scanpy's convention), else X; otherwise the
  // only layer, or the best-named layer (`defaultExpression`), guessed.
  const expression = Object.hasOwn(chosen, 'expression')
    ? { expression: chosen.expression, guessed: false, reason: null }
    : defaultExpression({
      hasX: scope.X !== null,
      hasRaw: scope.raw !== null && scope.raw.X !== null,
      layers: scope.layers.filter(layer => layer.usable).map(layer => layer.key),
      rawHasMoreGenes: scope.raw !== null && scope.raw.X !== null && scope.raw.n_vars > scope.var.n_vars,
      xScaled: scope.X?.scaled === true,
    });
  const latent = Object.hasOwn(chosen, 'latent') ? chosen.latent : null;
  const log1p = defaultLog1pOf(scope);
  const highlyVariable = expression.expression === null
    ? { highlyVariable: null, guessed: false }
    : defaultHighlyVariable(
      expression.expression === 'raw' ? scope.raw.var.columns : scope.var.columns
    );
  const entries = obsmEntries(described.obsm);
  const enabled = defaultEnabledEmbeddings(entries, defaults, {
    latentKey: latent,
    rejected: rejected.map(([key]) => key),
  });
  const candidates = {
    kind: ANNDATA_KIND,
    n_obs: described.nObs,
    obsm: described.obsm.map(item => (
      loadFailures.has(item.key)
        ? { ...item, usable: false, reason: loadFailures.get(item.key) }
        : item
    )),
    obsp: described.obsp,
    var: described.var,
    X: described.X,
    layers: described.layers,
    raw: described.raw,
    log1p: described.log1p,
    modalities,
    defaults: {
      kind: ANNDATA_KIND,
      embeddings: {
        enabled,
        defaults,
      },
      knn: Object.hasOwn(chosen, 'knn') ? chosen.knn : graph,
      ...(modalities === null ? {} : { modality }),
      geneNames: Object.hasOwn(chosen, 'geneNames') ? chosen.geneNames : 'index',
      expression: expression.expression,
      log1p: log1p.log1p,
      highlyVariable: highlyVariable.highlyVariable,
      latent,
      vectorFields: defaultVectorBindings(entries, enabled),
    },
    // Why the default expression is raw, not X (`defaultExpression`), or null.
    expressionReason: expression.reason,
    guessed: [
      ...guessed,
      ...(expression.guessed ? ['expression'] : []),
      ...(log1p.guessed ? ['log1p'] : []),
      ...(highlyVariable.guessed ? ['highlyVariable'] : []),
    ],
  };
  return deepFreeze(candidates);
}


/**
 * The position of one `obsm` key in a catalog, or -1.
 *
 * @param {{obsm: ReadonlyArray<{key: string}>}} candidates
 * @param {string} key
 * @returns {number}
 */
export function obsmIndexOf(candidates, key) {
  return candidates.obsm.findIndex(item => item.key === key);
}

/**
 * The route of one mapped embedding: `obsm` entry `obsmIndex` read at
 * `columns`, normalized float32, one row per cell.
 *
 * @param {number} obsmIndex
 * @param {ReadonlyArray<number>} columns
 * @returns {string}
 */
export function mappingEmbeddingPath(obsmIndex, columns) {
  if (!Number.isSafeInteger(obsmIndex) || obsmIndex < 0) {
    throw new ContractError('mapping-obsm-index', 'An obsm index must be a non-negative integer.');
  }
  if (!Array.isArray(columns) || columns.length < 1 || columns.length > 3) {
    throw new ContractError('mapping-embedding-columns', 'A mapped embedding reads 1 to 3 columns.');
  }
  return `obsm/${obsmIndex}/${columns.join('-')}`;
}

/**
 * Parse one mapped-embedding route, or return null for any other path.
 *
 * @param {string} path
 * @returns {{obsmIndex: number, columns: number[]}|null}
 */
export function parseMappingEmbeddingPath(path) {
  if (typeof path !== 'string') return null;
  const match = EMBEDDING_ROUTE.exec(path);
  if (match === null) return null;
  return {
    obsmIndex: Number(match[1]),
    columns: match[2].split('-').map(Number),
  };
}

const GRAPH_ROUTE = new RegExp(`^obsp/(${DECIMAL})$`);

/**
 * The route of one mapped neighbor graph: `obsp` entry `obspIndex`, whose
 * summary and edges are both read at it.
 *
 * @param {number} obspIndex
 * @returns {string}
 */
export function mappingGraphPath(obspIndex) {
  if (!Number.isSafeInteger(obspIndex) || obspIndex < 0) {
    throw new ContractError('mapping-obsp-index', 'An obsp index must be a non-negative integer.');
  }
  return `obsp/${obspIndex}`;
}

/**
 * The `obsp` entry a mapped neighbor-graph route names, or null for any
 * other path (the dataset's own graph, `obsp`).
 *
 * @param {string} path
 * @returns {number|null}
 */
export function parseMappingGraphPath(path) {
  if (typeof path !== 'string') return null;
  const match = GRAPH_ROUTE.exec(path);
  return match === null ? null : Number(match[1]);
}

const AXIS_ROUTE = `(?:mod-${DECIMAL}:)?(?:X|raw|layer-${DECIMAL})`;
const GENES_ROUTE = new RegExp(
  `^var/(${AXIS_ROUTE})/(index|column-${DECIMAL})(?:/(${DECIMAL}))?$`
);

/**
 * The route segment of one expression source on a catalog: `X`, `raw`, or
 * `layer-{k}` (`k` into `layers`), behind `mod-{j}:` (`j` into
 * `modalities`) for a multimodal dataset, whose expression sources are
 * those of a modality. Null when the catalog has no such matrix.
 *
 * @param {Object} candidates
 * @param {string} expression - `X`, `raw` or `layer:<name>`.
 * @param {string|null} [modality] - The modality, for a multimodal dataset
 * @returns {string|null}
 */
export function expressionAxisRoute(candidates, expression, modality = null) {
  const scoped = modalityScope(candidates, modality);
  if (scoped === null) return null;
  const { prefix, scope } = scoped;
  if (expression === 'X') return scope.X === null ? null : `${prefix}X`;
  if (expression === 'raw') return scope.raw === null ? null : `${prefix}raw`;
  if (typeof expression === 'string' && expression.startsWith('layer:')) {
    const index = scope.layers.findIndex(layer => layer.key === expression.slice('layer:'.length));
    return index < 0 ? null : `${prefix}layer-${index}`;
  }
  return null;
}

/**
 * How many genes one axis route lists: its var axis's length (`raw.var`'s
 * for `raw`), known from metadata, before any gene name is read.
 *
 * @param {Object} candidates
 * @param {string} axisRoute
 * @returns {number}
 */
export function axisGeneCount(candidates, axisRoute) {
  const { scope, matrix } = axisScope(candidates, axisRoute);
  return matrix === 'raw' ? scope.raw.n_vars : scope.var.n_vars;
}

/**
 * One axis route's parts: the modality it is behind (its position in
 * `modalities`, null for the dataset's own) and the matrix (`X`, `raw` or
 * `layer-{k}`).
 *
 * @param {string} axisRoute
 * @returns {{modality: number|null, matrix: string}}
 */
export function parseAxisRoute(axisRoute) {
  const match = /^mod-(0|[1-9][0-9]*):(.*)$/.exec(axisRoute);
  return match === null ? { modality: null, matrix: axisRoute } : { modality: Number(match[1]), matrix: match[2] };
}

/**
 * The expression side one axis route reads: the catalog's own, or one
 * modality's. Throws for a modality the catalog does not have.
 *
 * @param {Object} candidates
 * @param {string} axisRoute
 * @returns {{scope: Object, modality: string|null, matrix: string}}
 */
export function axisScope(candidates, axisRoute) {
  const { modality, matrix } = parseAxisRoute(axisRoute);
  if (modality === null) return { scope: candidates, modality: null, matrix };
  const scope = candidates.modalities?.[modality];
  if (scope === undefined) throw Object.assign(new RangeError(`This dataset has no modality ${modality}.`), { code: 'modality-unknown' });
  return { scope, modality: scope.name, matrix };
}

/**
 * The var columns gene names may come from on one axis route: `raw` has its
 * own `raw.var`; `X` and every layer share `var` (each modality its own).
 *
 * @param {Object} candidates
 * @param {string} axisRoute
 * @returns {ReadonlyArray<{key: string, dtype: string, usable: boolean, reason: string|null}>}
 */
export function axisVarColumns(candidates, axisRoute) {
  const { scope, matrix } = axisScope(candidates, axisRoute);
  return matrix === 'raw' ? scope.raw.var.columns : scope.var.columns;
}

/**
 * The route segment of one gene-name source on an axis route: `index`, or
 * `column-{k}` (`k` into that axis's var columns). Null when the axis has no
 * such column.
 *
 * @param {Object} candidates
 * @param {string} axisRoute
 * @param {string} geneNames - `index` or `column:<name>`.
 * @returns {string|null}
 */
export function geneNamesRoute(candidates, axisRoute, geneNames) {
  if (geneNames === 'index') return 'index';
  if (typeof geneNames === 'string' && geneNames.startsWith('column:')) {
    const index = axisVarColumns(candidates, axisRoute)
      .findIndex(column => column.key === geneNames.slice('column:'.length));
    return index < 0 ? null : `column-${index}`;
  }
  return null;
}

/**
 * The route of one mapped gene list: the genes of one expression matrix
 * named by one name source. Gene `g` of the list is at `{route}/{g}`.
 *
 * @param {string} axisRoute
 * @param {string} namesRoute
 * @returns {string}
 */
export function mappingGeneListPath(axisRoute, namesRoute) {
  return `var/${axisRoute}/${namesRoute}`;
}

/**
 * Parse one mapped gene route, or return null for any other path.
 *
 * @param {string} path
 * @returns {{axisRoute: string, namesRoute: string, gene: number|null}|null}
 *   `gene` is null for the gene list itself.
 */
export function parseMappingGenesPath(path) {
  if (typeof path !== 'string') return null;
  const match = GENES_ROUTE.exec(path);
  if (match === null) return null;
  return {
    axisRoute: match[1],
    namesRoute: match[2],
    gene: match[3] === undefined ? null : Number(match[3]),
  };
}

/**
 * The position of one `obsp` key in a catalog, or -1.
 *
 * @param {{obsp: ReadonlyArray<{key: string}>}} candidates
 * @param {string} key
 * @returns {number}
 */
export function obspIndexOf(candidates, key) {
  return candidates.obsp.findIndex(item => item.key === key);
}

/**
 * Resolve one `{key, columns}` reference against a catalog for one
 * dimension, or explain why it cannot be plotted there.
 *
 * @param {Object} candidates - An AnnData candidate catalog.
 * @param {{key: string, columns: ReadonlyArray<number>}} ref
 * @param {number} dimension
 * @returns {{ok: true, obsmIndex: number, width: number, columns: number[]}|{ok: false, reason: string}}
 */
export function resolveCandidateRef(candidates, ref, dimension) {
  const obsmIndex = obsmIndexOf(candidates, ref.key);
  if (obsmIndex < 0) {
    return { ok: false, reason: `obsm['${ref.key}'] does not exist in this dataset` };
  }
  const item = candidates.obsm[obsmIndex];
  if (!item.usable) {
    return { ok: false, reason: `obsm['${ref.key}'] ${item.reason}` };
  }
  const width = obsmWidth(item);
  try {
    const columns = validateEmbeddingColumns([...ref.columns], { dimension, width });
    return { ok: true, obsmIndex, width, columns };
  } catch (error) {
    return { ok: false, reason: `obsm['${ref.key}']: ${error.message}` };
  }
}

const COLUMN_LIST = `${DECIMAL}(?:-${DECIMAL}){0,2}`;
const VECTOR_ROUTE = new RegExp(
  `^vectors/(${DECIMAL})/(${COLUMN_LIST})/(${DECIMAL})/(${COLUMN_LIST})$`
);
const LATENT_ROUTE = new RegExp(`^outliers/(${DECIMAL})/(${DECIMAL})$`);

/**
 * The fewest cells a category needs for its cells to get outlier quantiles;
 * smaller categories get none (NaN). `prepare()` defaults to the same count.
 */
export const LATENT_OUTLIER_MIN_POINTS = 10;

/**
 * The id a vector field is listed under. A key bound to the embedding it is
 * named for (`parseVectorFieldKey`) is its field, so the keys of one field on
 * every basis are one field: `velocity_umap` on `X_umap` and
 * `velocity_umap_3d` on `X_umap_3d` are both `velocity`, as `prepare()`
 * names it. A key bound to any other embedding is its own field.
 *
 * @param {Object} candidates - An AnnData candidate catalog.
 * @param {{key: string, embedding: {key: string}}} binding
 * @returns {string}
 */
export function vectorFieldIdOf(candidates, binding) {
  const parsed = parseVectorFieldKey(
    binding.key,
    new Set(candidates.obsm.map(item => item.key))
  );
  return parsed !== null && parsed.embeddingKey === binding.embedding.key
    ? parsed.field
    : binding.key;
}

/**
 * Resolve one AnnData vector binding `{key, embedding}` against a catalog:
 * the vector array is read at the embedding's own columns when both arrays
 * are equally wide (`velocity_pca` over `X_pca[2,3]`), or whole when it is
 * exactly as wide as the embedding's dimension (a 2-column `drift` over
 * `X_pca[0,1]`).
 *
 * @param {Object} candidates - An AnnData candidate catalog.
 * @param {{key: string, embedding: {key: string, columns: ReadonlyArray<number>}}} binding
 * @returns {{ok: true, fieldId: string, layoutKey: string, dimension: number, path: string}|{ok: false, reason: string}}
 */
export function resolveVectorBinding(candidates, binding) {
  const dimension = binding.embedding.columns.length;
  const embedding = resolveCandidateRef(candidates, binding.embedding, dimension);
  if (!embedding.ok) return { ok: false, reason: embedding.reason };
  const vectorIndex = obsmIndexOf(candidates, binding.key);
  if (vectorIndex < 0) {
    return { ok: false, reason: `obsm['${binding.key}'] does not exist in this dataset` };
  }
  const item = candidates.obsm[vectorIndex];
  if (!item.usable) return { ok: false, reason: `obsm['${binding.key}'] ${item.reason}` };
  if (vectorIndex === embedding.obsmIndex) {
    return { ok: false, reason: `obsm['${binding.key}'] is the embedding itself` };
  }
  const width = obsmWidth(item);
  let vectorColumns;
  if (width === embedding.width) {
    vectorColumns = [...embedding.columns];
  } else if (width === dimension) {
    vectorColumns = defaultColumns(dimension);
  } else {
    return {
      ok: false,
      reason: `obsm['${binding.key}'] has ${formatCountOf(width, 'column')}; it needs ${dimension}, or ${embedding.width} like obsm['${binding.embedding.key}']`,
    };
  }
  return {
    ok: true,
    fieldId: vectorFieldIdOf(candidates, binding),
    layoutKey: canonicalEmbeddingId(binding.embedding.key, embedding.columns, { width: embedding.width }),
    dimension,
    path: `vectors/${vectorIndex}/${vectorColumns.join('-')}/`
      + `${embedding.obsmIndex}/${embedding.columns.join('-')}`,
  };
}

/**
 * Parse one mapped vector route, or return null for any other path.
 *
 * @param {string} path
 * @returns {{vectorIndex: number, vectorColumns: number[], embeddingIndex: number, embeddingColumns: number[]}|null}
 */
export function parseMappingVectorPath(path) {
  if (typeof path !== 'string') return null;
  const match = VECTOR_ROUTE.exec(path);
  if (match === null) return null;
  return {
    vectorIndex: Number(match[1]),
    vectorColumns: match[2].split('-').map(Number),
    embeddingIndex: Number(match[3]),
    embeddingColumns: match[4].split('-').map(Number),
  };
}

/**
 * Why one `obsm` entry cannot be a latent space, or null when it can: it
 * must be usable and dense. Its size is not limited: the reader streams it
 * from the file.
 *
 * @param {{key: string, usable: boolean, reason: string|null, storage: string, shape: number[]|null}} item
 * @returns {string|null}
 */
export function latentCandidateReason(item) {
  if (!item.usable) return item.reason;
  if (obsmWidth(item) === null) return 'not a dense array';
  return null;
}

/**
 * The route of the outlier quantiles of one categorical obs field (its
 * position in the obs field list) in one latent space (its catalog
 * position).
 *
 * @param {number} obsmIndex
 * @param {number} fieldIndex
 * @returns {string}
 */
export function mappingLatentOutlierPath(obsmIndex, fieldIndex) {
  if (!Number.isSafeInteger(obsmIndex) || obsmIndex < 0) {
    throw new ContractError('mapping-obsm-index', 'An obsm index must be a non-negative integer.');
  }
  if (!Number.isSafeInteger(fieldIndex) || fieldIndex < 0) {
    throw new ContractError('mapping-obs-index', 'An obs field index must be a non-negative integer.');
  }
  return `outliers/${obsmIndex}/${fieldIndex}`;
}

/**
 * Parse one mapped outlier route, or return null for any other path.
 *
 * @param {string} path
 * @returns {{obsmIndex: number, fieldIndex: number}|null}
 */
export function parseMappingLatentPath(path) {
  if (typeof path !== 'string') return null;
  const match = LATENT_ROUTE.exec(path);
  return match === null ? null : { obsmIndex: Number(match[1]), fieldIndex: Number(match[2]) };
}

/**
 * The layout descriptor of one `obsm` array read at `columns` for one
 * dimension: keyed and labeled by its canonical embedding id, loaded from its
 * mapping route.
 *
 * @param {Object} candidates
 * @param {{key: string, columns: ReadonlyArray<number>}} ref
 * @param {number} dimension
 * @returns {{layoutKey: string, dimension: number, label: string, path: string, provenance: {key: string, columns: number[]}, origin: 'mapping'}}
 */
export function mappingLayoutDescriptor(candidates, ref, dimension) {
  const resolved = resolveCandidateRef(candidates, ref, dimension);
  if (!resolved.ok) {
    throw Object.assign(new RangeError(`Cannot plot this embedding in ${dimension}D: ${resolved.reason}.`), { code: 'mapping-dimension-unplottable' });
  }
  const layoutKey = canonicalEmbeddingId(ref.key, resolved.columns, { width: resolved.width });
  return {
    layoutKey,
    dimension,
    label: layoutKey,
    path: mappingEmbeddingPath(resolved.obsmIndex, resolved.columns),
    provenance: { key: ref.key, columns: resolved.columns },
    origin: 'mapping',
  };
}

/**
 * A load-time refusal of one mapping choice: an array the catalog lists as
 * usable whose values cannot be shown or read as chosen (a NaN in an
 * embedding, a neighbor graph that is not symmetric, a latent space over the
 * memory budget). `key` names the AnnData key -- an `obsm` or `obsp` key,
 * `X`, `raw`, a layer or a `var` column -- so that one option is marked
 * unusable for the session while every other stays available.
 *
 * The browser adapters throw it.
 */
export class MappingLoadError extends Error {
  /**
   * @param {string} key
   * @param {string} reason - The clause after the key, without a final stop.
   * @param {string} [message]
   */
  constructor(key, reason, message = `'${key}' cannot be used: ${reason}.`) {
    super(message);
    this.name = 'MappingLoadError';
    this.key = key;
    this.reason = reason;
  }
}

/**
 * A load-time refusal of one embedding: its selected columns hold a value
 * Cellucid cannot plot.
 */
export class EmbeddingLoadError extends MappingLoadError {
  /**
   * @param {string} key
   * @param {ReadonlyArray<number>} columns
   * @param {string} reason
   */
  constructor(key, columns, reason) {
    super(key, reason, `Embedding '${key}' cannot be plotted: ${reason}.`);
    this.name = 'EmbeddingLoadError';
    this.columns = [...columns];
    // Its message is for the person whose coordinates these are (`isExplainedFailure`).
    this.details = Object.freeze({ explained: true });
  }
}

/**
 * Require that the entry the default rule chose for a slot is one it can be
 * drawn from. The rule asks for a key's presence alone, so a file whose
 * `X_umap` is a table of text says so and is not opened on a guess.
 *
 * @param {{key: string, width: number|null, usable: boolean, reason: string|null}} entry
 * @param {string} slot
 */
export function requireSlotEntry(entry, slot) {
  const dimension = slotDimension(slot);
  const defect = !entry.usable || entry.width === null ? { code: 'mapping-embedding-unusable', why: entry.reason }
    : entry.width !== dimension ? { code: 'mapping-embedding-width', why: `it has ${formatCountOf(entry.width, 'column')}, and its name says ${dimension}` }
      : null;
  if (defect === null) return;
  // Said to the person whose file it is (`isExplainedFailure`).
  throw Object.assign(new Error(
    `The file opens on obsm['${entry.key}'], and it cannot be drawn: ${defect.why}. ` +
    `In Python, take it out (del adata.obsm['${entry.key}']) or write it as an array of numbers, a row a cell, then open the file again.`
  ), { code: defect.code, details: Object.freeze({ explained: true }) });
}

/**
 * Why a whole per-cell array none of whose rows is finite is refused (an
 * embedding placing no cell, a vector field with no vector, a latent space
 * with no value); `what` names a row's content, with its verb.
 *
 * @param {string} what - `coordinates are`, `vector is`, `latent values are`
 * @returns {string}
 */
export function everyRowMissing(what) {
  return `every cell's ${what} missing (NaN or infinite)`;
}

/** Whether the row of `width` values at `start` is finite in every column (a placed cell). */
function placedValues(values, start, width) {
  for (let index = start; index < start + width; index++) {
    const raw = values[index];
    const value = typeof raw === 'bigint' ? Number(raw) : raw;
    if (!(value > -Infinity && value < Infinity)) return false;
  }
  return true;
}

/**
 * The first value of a row-major numeric array Cellucid cannot read, as the
 * clause a refusal names (`not representable as float32 at cell 4`), or null
 * when every value of every placed cell is representable as float32. A cell
 * whose row holds NaN or an infinity is not placed: it is a cell the array
 * has no value for (an embedding computed on some of the cells, a modality
 * that did not measure it), never a refusal. The words `prepare()` uses for
 * the same array.
 *
 * @param {ArrayLike<number|bigint>} values - Row-major, `width` values a cell.
 * @param {number} width
 * @param {number} [firstCell] - The cell of the first row (a slab of a larger
 *   array names its cells by their place in the whole)
 * @returns {string|null}
 */
export function valueLoadDefect(values, width, firstCell = 0) {
  if (!Number.isSafeInteger(width) || width < 1) {
    throw new ContractError('array-width', 'An array width must be a positive integer.');
  }
  const length = values.length;
  if (length % width !== 0) {
    throw Object.assign(new RangeError('Array values do not fill whole cells.'), { code: 'array-whole-cells' });
  }
  for (let start = 0; start < length; start += width) {
    if (!placedValues(values, start, width)) continue;
    for (let index = start; index < start + width; index++) {
      const raw = values[index];
      const value = typeof raw === 'bigint' ? Number(raw) : raw;
      const narrowed = Math.fround(value);
      if (!Number.isFinite(narrowed) || (value !== 0 && narrowed === 0)) {
        return `not representable as float32 at cell ${firstCell + start / width}`;
      }
    }
  }
  return null;
}

/**
 * Resolve the embedding slots of one file: the default rule's, then the best
 * guess for every slot it left empty (`bestGuessEmbeddingSlots`), running the
 * load-time check on every candidate the guess tries.
 *
 * Every width is treated alike (one ranked order, `bestGuessOrder`): the
 * default rule names the UMAP its conventional keys hold, and each other
 * width takes its best-ranked array, marked guessed. `X_umap` beside
 * `X_umap_3d` names both 2D and 3D; a file with no UMAP is guessed whole.
 *
 * The default rule's keys are never load-checked here and never skipped: a
 * present `X_umap` that holds a NaN is an error when it is loaded (the adapter
 * loads the default dimension's embedding before the file is adopted, and the
 * others when they are first shown), not a reason to guess. Every slot the
 * default rule (or `filled`: a launch's named slots over it, already held to
 * the rule's checks) leaves empty is guessed, and a guessed candidate that
 * fails its check is skipped for the next one: each failed key is recorded
 * and the guess is recomputed, so the work is bounded by the candidate count.
 *
 * @param {Array<{key: string, width: number|null, usable: boolean, reason: string|null}>} entries
 * @param {(key: string, columns: number[]) => Promise<string|null>} loadCheck
 *   Resolves to null when the columns load, else to the reason they do not.
 * @param {{latentKey?: string|null, modality?: string|null, filled?: Object|null}} [options] - The latent space the
 *   dataset opens with, which is never guessed; the modality a dataset of several opens with; the slots already chosen
 *   (null: the default rule's)
 * @returns {Promise<{slots: Object, guessed: string[], rejected: Array<[string, string]>}>}
 */
export async function resolveEmbeddingSlots(entries, loadCheck, { latentKey = null, modality = null, filled = null } = {}) {
  const slots = filled ?? defaultEmbeddingSlots(entries, { modality });
  if (filled === null) {
    for (const slot of DIMENSION_SLOTS) {
      const ref = slots[slot];
      if (ref === null) continue;
      requireSlotEntry(entries.find(item => item.key === ref.key), slot);
    }
  }
  const failures = new Map();
  const checked = new Map();
  // Each round either settles every guessed slot or records one more failed
  // key, so the loop ends within one round per candidate.
  for (;;) {
    const guess = bestGuessEmbeddingSlots(entries, {
      latentKey,
      modality,
      filled: slots,
      loadCheck: key => (failures.has(key) ? failures.get(key) : null),
    });
    let failed = false;
    // The guessed slots load together, not one after another; the slots
    // already chosen are not checked here (their load reports them).
    const guessedSlots = DIMENSION_SLOTS.filter(slot => guess.guessed.includes(`embeddings.${slot}`));
    await Promise.all(guessedSlots.map(async slot => {
      const ref = guess.slots[slot];
      const checkKey = JSON.stringify([ref.key, ref.columns]);
      if (!checked.has(checkKey)) checked.set(checkKey, loadCheck(ref.key, [...ref.columns]));
      await checked.get(checkKey);
    }));
    for (const slot of guessedSlots) {
      const ref = guess.slots[slot];
      const defect = await checked.get(JSON.stringify([ref.key, ref.columns]));
      if (defect !== null) {
        failures.set(ref.key, defect);
        failed = true;
        break;
      }
    }
    if (!failed) {
      return {
        slots: guess.slots,
        guessed: [...guess.guessed],
        rejected: [...guess.rejected],
      };
    }
  }
}


/**
 * The dimension slot a file opens on: of the filled slots, the one whose
 * array's name ranks best (`bestGuessTier`), among equals the flat one
 * (`OPENING_DIMENSIONS`: 2D, then 3D, then 1D).
 *
 * Filling a slot only makes a dimension available; which one a view starts
 * in is this rule. The name goes before the dimension: a file with a UMAP in
 * 3D and spatial coordinates in 2D opens on the UMAP. A file whose slots are
 * all one UMAP (`X_umap_1d` .. `X_umap_3d`, or launch defaults naming UMAPs)
 * opens on the flat one, and reads the others when they are asked for.
 *
 * @param {Partial<Record<'1d'|'2d'|'3d', {key: string}|null>>} slots
 * @returns {'1d'|'2d'|'3d'}
 */
export function openingSlot(slots) {
  let opening = null;
  let openingTier = Infinity;
  for (const slot of OPENING_DIMENSIONS.map(dimensionSlot)) {
    const ref = slots[slot] ?? null;
    if (ref === null) continue;
    const tier = bestGuessTier(ref.key);
    if (tier < openingTier) {
      opening = slot;
      openingTier = tier;
    }
  }
  if (opening === null) {
    throw Object.assign(new RangeError('A file opens on a filled embedding slot; none is filled.'), { code: 'mapping-no-embedding' });
  }
  return opening;
}

/**
 * The embedding a view with nothing drawn offers of what the file stores:
 * the one the file opens on, when its data mapping was emptied since, else
 * the best of the arrays no rule draws by itself (`obsmEntries`: a table of
 * coordinates, an array of named columns), by the one ranked order of the
 * best guess. Such an array is offered when it is as wide as a view (2 or 3
 * columns) or its name says what it is, so a table of proteins is never
 * called an embedding. Null when the file stores none.
 *
 * @param {{obsm: ReadonlyArray<{key: string, storage: string, shape: number[]|null, usable: boolean}>, defaults: {modality?: string, embeddings: {defaults: Record<'1d'|'2d'|'3d', {key: string, columns: number[]}|null>}}}} candidates
 * @param {{isComputed: (key: string) => boolean}} options - Whether a computation made the array, which is not the file's
 * @returns {{key: string, columns: number[]}|null}
 */
export function storedEmbeddingToShow(candidates, { isComputed }) {
  let slots = candidates.defaults.embeddings.defaults;
  if (!hasEmbedding(slots)) {
    ({ slots } = bestGuessEmbeddingSlots(candidates.obsm.map(item => {
      const width = obsmWidth(item);
      return { key: item.key, width, usable: item.usable && !isComputed(item.key) && (width === 2 || width === 3 || isEmbeddingName(item.key)) };
    }), { modality: candidates.defaults.modality ?? null }));
  }
  if (!hasEmbedding(slots)) return null;
  const { key, columns } = slots[openingSlot(slots)];
  return { key, columns: [...columns] };
}

/**
 * Validate the columns one `obsm` read selects: distinct integers, each
 * a column of an array `width` columns wide.
 *
 * @param {unknown} columns
 * @param {number} width
 * @param {string} label
 * @returns {number[]}
 */
export function requireObsmColumnSelection(columns, width, label) {
  if (
    !Array.isArray(columns) ||
    columns.length < 1 ||
    columns.some(column => !Number.isSafeInteger(column) || column < 0 || column >= width) ||
    new Set(columns).size !== columns.length
  ) {
    throw Object.assign(new RangeError(
      `${label} reads distinct columns between 0 and ${width - 1}.`
    ), { code: 'mapping-distinct-columns' });
  }
  return [...columns];
}
