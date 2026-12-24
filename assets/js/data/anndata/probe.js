/**
 * Describing an AnnData store and its elements from their metadata, with
 * at most a first chunk read: what a dataset catalog lists about a store
 * (`describeAnnDataStore`), a matrix as the default expression rule reads
 * it (`storedMatrix`, `regionReader`), what its first stored values tell
 * (`storedValueFacts`), and one element for the data-mapping catalog
 * (`probeElement`). Nothing here refuses a file or opens a reader: the
 * reader's mapping probe (`probeMapping`) and the reader worker
 * use it.
 *
 * @module data/anndata/probe
 */

import { defaultExpression, expressionRuleInputs } from '../data-mapping.js';
import { isAnnDataNumericValueKind } from '../anndata-value-kinds.js';
import { isGroup } from '../../formats/store.js';
import {
  ANNDATA_OPENING_PATHS,
  AnnDataFormatError,
  attributeValue,
  child,
  encodingType,
  frameRows,
  numpyDtypeName,
  requireExactStringAttribute,
  shapeFromAttribute,
  shapeOf,
  storedElement,
  textArrayOf,
  validateDataFrame,
  valueKind,
} from './elements.js';
import { loadFrameStructure } from './dataframe.js';
import { sparseContract } from './sparse.js';
import { readStored } from './values.js';
import { currentLayoutView } from './older-layouts.js';
import { columnsArray } from './views/view-nodes.js';
import { readUnsCellucid, readUnsTitle } from './uns.js';
import { expm1, log } from '../../numerics/det-math.js';
import { recordedCellTotals } from './cell-totals.js';
import { fewCells, shownByValues, shownByWhole, shownOf } from './log1p-evidence.js';
import { FIRST_VALUES_ATTRIBUTE, MIXED_VALUES_ATTRIBUTE } from './reserved-names.js';

/**
 * What a dataset catalog lists about one AnnData store, read from its
 * metadata and `uns` alone: its cell and gene counts (from the shape of the
 * expression matrix it opens with, `defaultExpression`, else the dataframe
 * indexes' shapes), `uns['title']` and `uns['cellucid']` as stored. No index, matrix or column is read, so
 * describing a large remote store costs its metadata and a few small reads.
 *
 * @param {Object} store - An opened store root (`openHdf5` / `openZarr`)
 * @param {{format: import('./elements.js').AnnDataFormat}} options
 * @param {Object} [readOptions]
 * @returns {Promise<{nObs: number, nVars: number, hasExpressionMatrix: boolean,
 *   title: string|null, cellucid: Object|null}>}
 */
export async function describeAnnDataStore(store, { format }, readOptions = {}) {
  if (!isGroup(store)) throw new TypeError('An AnnData store is described by its root group.');
  const root = await currentLayoutView(store, readOptions);
  // What opening reads, and all of uns/cellucid (`readUnsCellucid`).
  await root.load(ANNDATA_OPENING_PATHS, readOptions);
  requireExactStringAttribute(root, 'encoding-type', 'anndata', `${format.file} root`);
  if (!root.has('obs') || !root.has('var')) {
    throw new AnnDataFormatError('anndata-obs-var-required', `${format.file} obs and var are required and must be current AnnData dataframes`);
  }
  await Promise.all([child(root, 'obs'), child(root, 'var')].map(frame => loadFrameStructure(frame, readOptions)));
  const extentOf = (frame, label) => {
    const { indexKey } = validateDataFrame(frame, format, label);
    return shapeOf(textArrayOf(frame.get(indexKey)) ?? frame.get(indexKey), `${label} index`, 1)[0];
  };
  let nObs;
  let nVars;
  const X = storedElement(root, 'X');
  const hasExpressionMatrix = X !== null;
  if (hasExpressionMatrix) {
    [nObs, nVars] = isGroup(X) ? sparseContract(X, format, 'Sparse X').shape : shapeOf(X, 'Dense X', 2);
    // The genes the dataset opens with: raw's, when the default expression
    // rule reads raw (`defaultExpression`: more genes than X, or X scaled).
    const rawX = storedElement(child(root, 'raw'), 'X');
    if (rawX !== null) {
      const rawShape = isGroup(rawX) ? sparseContract(rawX, format, 'Sparse raw.X').shape : shapeOf(rawX, 'Dense raw.X', 2);
      const inputs = await expressionRuleInputs({ X: storedMatrix(X, [nObs, nVars]), rawX: { shape: rawShape }, read: region => X.read(region) });
      if (defaultExpression({ ...inputs, layers: [] }).expression === 'raw') nVars = rawShape[1];
    }
  } else {
    nObs = extentOf(root.get('obs'), `${format.file} obs`);
    nVars = extentOf(root.get('var'), `${format.file} var`);
  }
  const unsCellucid = child(child(root, 'uns'), 'cellucid');
  const [title, cellucid] = await Promise.all([
    readUnsTitle(root, readOptions),
    unsCellucid === null ? null : readUnsCellucid(unsCellucid, readOptions),
  ]);
  return { nObs, nVars, hasExpressionMatrix, title, cellucid };
}

/**
 * What a package's server says of a matrix's first values
 * (`FIRST_VALUES_ATTRIBUTE`; cellucid-python's `_served_store.py`,
 * cellucid-r's `expression-input.R`): whether they are all whole numbers and
 * the ends of their range, a missing one (NaN) aside, a few cells'
 * distinct values (`shownOf`; none where it gives none), and of whole ones how far
 * they reach past 1, added up (`shownByWhole`; 0 where it does not say); null where it says
 * nothing this reader can use, and they are read. Such a server lays a matrix
 * out by gene once its values are asked for, which takes a large one minutes
 * and its size on the disk: what is asked of every matrix is answered without
 * that.
 *
 * @param {Object} node - A dense array, or a sparse matrix's group
 * @returns {{whole: boolean, smallest: number, largest: number, cells: number[][], pastOne: number}|null}
 */
function saidFirstValues(node) {
  const said = attributeValue(node, FIRST_VALUES_ATTRIBUTE);
  if (said === null || typeof said !== 'object') return null;
  const { whole, smallest, largest, cells, past_one: pastOne } = said;
  if (typeof whole !== 'boolean' || !Number.isFinite(smallest) || !Number.isFinite(largest)) return null;
  const few = Array.isArray(cells) && cells.every(cell => Array.isArray(cell) && cell.every(value => value > 0 && Number.isFinite(value)));
  return { whole, smallest, largest, cells: few ? cells : [], pastOne: Number.isFinite(pastOne) ? pastOne : 0 };
}

/**
 * What a matrix's first values are, for its store to say of a matrix whose
 * values are not to be read for it (`FIRST_VALUES_ATTRIBUTE`,
 * `saidFirstValues`): one read after the cells are drawn, or when it is
 * first asked for, known from its file's first lines until then.
 *
 * @param {Float32Array} values
 * @param {(at: number) => number} cellAt - The cell of each
 * @returns {Object} The attribute; without it when there is no value
 */
export function firstValuesAttribute(values, cellAt) {
  let whole = true;
  let smallest = Infinity;
  let largest = -Infinity;
  let pastOne = 0;
  for (const value of values) {
    if (Number.isNaN(value)) continue;
    if (value !== Math.floor(value)) whole = false;
    if (value > 1) pastOne += value - 1;
    if (value < smallest) smallest = value;
    if (value > largest) largest = value;
  }
  if (!Number.isFinite(smallest) || !Number.isFinite(largest)) return {};
  return { [FIRST_VALUES_ATTRIBUTE]: { whole, smallest, largest, ...(whole ? { past_one: pastOne } : { cells: fewCells(values, cellAt) }) } };
}

/** @typedef {'counts'|'log1p'|'scaled'|'other'} ValuesKind - What a matrix's first values are: `scaled` with negative ones, `other` none of these */
/** @typedef {ReadonlyArray<{samples: string[], holds: ValuesKind}>} MixedValues - What the samples of one matrix hold, where that is not of one kind */

/**
 * What a matrix's first values, held as 32-bit floats, are; null for none but zeros.
 *
 * @param {Float32Array} values
 * @param {(at: number) => number} cellAt - The cell of each
 * @returns {Promise<ValuesKind|null>}
 */
export async function firstValuesKind(values, cellAt) {
  const said = firstValuesAttribute(values, cellAt)[FIRST_VALUES_ATTRIBUTE];
  if (said === undefined || (said.smallest === 0 && said.largest === 0)) return null;
  if (said.smallest < 0) return 'scaled';
  if (said.whole) return 'counts';
  const { counts, log1p } = countsOf(await shownOf(said.cells, 'float32', () => [], said.cells.flat()));
  return counts ? 'counts' : log1p === null || log1p === false ? 'other' : 'log1p';
}

/**
 * What the samples of one matrix hold, for its store to say
 * (`MIXED_VALUES_ATTRIBUTE`), as text: an attribute of an HDF5 file holds no
 * list of records.
 *
 * @param {MixedValues|null} mixed
 * @returns {Object} The attribute; without it for values of one kind
 */
export const mixedValuesAttribute = mixed => (mixed === null ? {} : { [MIXED_VALUES_ATTRIBUTE]: JSON.stringify(mixed) });

/** What a matrix joined of several samples says of their values (`mixedValuesAttribute`); null for one kind. @returns {MixedValues|null} */
function saidMixed(node) {
  const text = attributeValue(node, MIXED_VALUES_ATTRIBUTE);
  if (typeof text !== 'string') return null;
  const kinds = ['counts', 'log1p', 'scaled', 'other'];
  let said;
  try {
    said = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(said) || said.length < 2) return null;
  return said.every(item => Array.isArray(item?.samples) && item.samples.every(name => typeof name === 'string') && kinds.includes(item.holds)) ? said : null;
}

/**
 * A matrix as the default expression rule reads it (`expressionRuleInputs`):
 * dense or not, float or not, its shape and chunks (null: stored in one
 * piece), and what the store says of its first values (`saidFirstValues`).
 *
 * @param {Object} node
 * @param {ReadonlyArray<number>} shape
 */
export function storedMatrix(node, shape) {
  const dense = node?.kind === 'array';
  return {
    dense,
    floating: dense && node.dtype?.kind === 'float',
    shape,
    chunks: dense && Array.isArray(node.chunks) ? node.chunks : null,
    firstValues: saidFirstValues(node),
  };
}

/**
 * Regions of one dense array read once each, however many rules ask for
 * them (`expressionRuleInputs` and `storedValueFacts` read the same first chunk,
 * and of a matrix in one piece the same first row unless its genes are few).
 *
 * @param {Object} node
 * @returns {(region: [[number, number], [number, number]]) => Promise<ArrayLike<number>>}
 */
export function regionReader(node) {
  const read = new Map();
  return region => {
    const key = JSON.stringify(region);
    if (!read.has(key)) read.set(key, node.read(region));
    return read.get(key);
  };
}

/**
 * The largest number a single holds. Counts are held in singles or can be,
 * whatever type a matrix is stored in, so once a `log1p` is undone no cell's
 * total passes it: values whose undone total does were never log1p.
 */
const FLOAT32_MAX = 3.4028234663852886e38;

/**
 * The fewest values looked at of a matrix read byte by byte (stored in one
 * piece, or a sparse one's in chunks read in part), where a row holds fewer:
 * one cell's values of a few genes tell nothing, and so short a read takes no
 * longer than a shorter one. cellucid-python's served store looks at as many
 * (`_served_store.py` `FEWEST_VALUES`).
 */
const FEWEST_VALUES = 4096;

/** Where else a dense matrix is looked at while what was read of it is zeros alone: shares of the way through it. */
const FURTHER_LOOKS = Object.freeze([1 / 2, 1 / 4, 3 / 4, 1 / 8, 3 / 8, 5 / 8, 7 / 8]);

/** A dense matrix's first chunk (stored in one piece: its first row, or as many as hold `FEWEST_VALUES`), or, where that holds zeros alone, which tell nothing of the rest, the first of a few others that does not. */
async function firstRegion({ shape: [nRows, nColumns], chunks }, read) {
  const [rows, columns] = Array.isArray(chunks) ? chunks : [Math.ceil(FEWEST_VALUES / nColumns), nColumns];
  const [down, across] = [Math.ceil(nRows / rows), Math.ceil(nColumns / columns)];
  /** @type {[[number, number], [number, number]]} */
  let region;
  let sample;
  for (const share of [0, ...FURTHER_LOOKS]) {
    const [row, column] = [Math.floor(share * down) * rows, Math.floor(share * across) * columns];
    region = [[row, Math.min(nRows, row + rows)], [column, Math.min(nColumns, column + columns)]];
    sample = await read(region);
    if (down * across === 1 || Array.prototype.some.call(sample, value => value !== 0)) break;
  }
  return { region, sample };
}

/**
 * What a matrix's first stored values tell -- a dense matrix's first chunk
 * (stored in one piece: its first rows; another where it holds zeros alone),
 * a sparse one's first chunk of stored values; one small read, shared with
 * the default expression rule:
 *
 * - `counts`: whether it holds counts, an integer dtype or float values all
 *   whole and non-negative (raw counts written as float32, as CELLxGENE and
 *   10x conversions write them), a missing one (NaN) aside, or counts some
 *   of which are estimates (`log1p-evidence.js` `showsCounts`); null where
 *   the values do not tell; data mapping and the analyses say so (a fold
 *   change on counts is not normalized by each cell's depth);
 * - `estimated`: whether those counts are not all whole numbers;
 * - `negative`: whether one of them is below 0, which the log1p of a count
 *   never is;
 * - `notLog1p`: whether they are too large to be log1p, in `log1pBase` (what
 *   the file's `uns['log1p']` records; e where it records none). Undo the
 *   log1p of each value (`expm1` in that base) and sum each cell's: that is
 *   the cell's total before the transform, at least (a dense chunk holds part
 *   of each row; a sparse matrix's first values are taken one by one, their
 *   rows unread). A total past the largest single (`FLOAT32_MAX`) is no total
 *   any data held, so the values are not log1p, whatever a record says: EBI
 *   SCEA's E-ANND-5 stores per-million values (252 to 1,118) under an empty
 *   `uns['log1p']`, and `expm1(252)` is 1e109. Null when they could be, else
 *   `{value, total}`: the largest value read and the total it implies (null
 *   past float64);
 * - `log1p`: what the values show by
 *   themselves, whatever the file records: log1p in a base (`{base}`, null
 *   for e), shown not to be (`false`), or nothing (null)
 *   (`log1p-evidence.js`: a few cells' values are whole multiples of one
 *   number once it is undone, or whole cells' add up to one total, read
 *   here or as the matrix's writer recorded them, `cell-totals.js`; whole
 *   values are shown not to be where no log1p would leave as many whole, so
 *   counts with `log1p` null may be a log1p of small ones).
 *
 * - `mixed` (only where the matrix says it, `MIXED_VALUES_ATTRIBUTE`): the
 *   values are of samples that hold other kinds of them, so they are neither
 *   counts nor a log1p, whatever the first ones are.
 *
 * Null for a matrix holding no number, or no value in what is read. A store that says what these values are (`FIRST_VALUES_ATTRIBUTE`)
 * is not read: each value then stands alone, a dense matrix's too.
 *
 * @param {Object} node - A dense array, or a `csr_matrix` / `csc_matrix` group
 * @param {{read?: (region: [[number, number], [number, number]]) => Promise<ArrayLike<number>>, stored?: Object, log1pBase?: number|null, corrected?: boolean}} [options] -
 *   `read`: a dense matrix's region read (`regionReader`: the one read the
 *   default expression rule shares); `stored`: the same matrix as the store
 *   holds it, before a subsample's view (a sparse matrix's stored values are
 *   read there: a view reads a CSR matrix's values only by its kept rows);
 *   `log1pBase`: the base of the log1p the file records, null (e) when it
 *   records none; `corrected`: the matrix is counts without their ambient RNA
 *   by its name (`corrected-layers.js`), which need not be whole numbers
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} [readOptions] - What
 *   the read this makes stops on and is counted under (a `read` given is its
 *   own caller's)
 * @returns {Promise<{counts: boolean|null, estimated: boolean, negative: boolean, notLog1p: {value: number, total: number|null}|null, log1p: import('./log1p-evidence.js').ShownLog1p, mixed?: MixedValues}|null>}
 */
export async function storedValueFacts(node, { read = region => node.read(region, readOptions), stored = node, log1pBase = null, corrected = false } = {}, readOptions = {}) {
  const values = isGroup(node) ? child(stored, 'data') : node;
  if (values?.kind !== 'array') return null;
  const mixed = saidMixed(isGroup(node) ? stored : node);
  if (mixed !== null) return { counts: false, estimated: false, notLog1p: null, log1p: false, mixed };
  const kind = values.dtype?.kind;
  // An integer dtype holds counts, which a log1p never writes (`readingOfLog1p`).
  if (kind === 'int' || kind === 'uint') return { counts: true, negative: false, estimated: false, notLog1p: null, log1p: null };
  if (kind !== 'float' || !Array.isArray(values.shape)) return null;
  const scale = log1pBase === null ? 1 : log(log1pBase);
  // Counts are not logged, however large.
  const refutation = (counts, largest, total) => (!counts && total > FLOAT32_MAX ? { value: largest, total: Number.isFinite(total) ? total : null } : null);
  const matrix = isGroup(node) ? stored : node;
  const said = saidFirstValues(matrix);
  if (said !== null) {
    const [{ whole, pastOne }, negative] = [said, said.smallest < 0];
    const facts = corrected && !negative ? correctedCounts(whole) : whole || negative ? wholeOrNegative(pastOne, negative)
      : countsOf(await shownOf(said.cells, /** @type {any} */ (numpyDtypeName(values)), () => recordedCellTotals(matrix) ?? [], said.cells.flat()));
    return { ...facts, negative, notLog1p: refutation(facts.counts, said.largest, expm1(said.largest * scale)) };
  }
  // Asked after what the store says: a matrix whose entries arrive later holds none yet.
  if (!values.shape.every(extent => extent > 0)) return null;
  let sample;
  let region = null;
  let rowLength;
  if (values.shape.length === 1) {
    // A sparse matrix's stored values: their first chunk, or, stored in one
    // piece or in chunks read in part (`partialChunks`: raw, as a served
    // store's are), as many as one full row of the matrix holds, or
    // `FEWEST_VALUES` of what the first chunk holds. Their rows are not
    // read: each value stands alone.
    const length = values.shape[0];
    const nColumns = attributeValue(node, 'shape')?.[1] ?? length;
    const chunk = Array.isArray(values.chunks) ? values.chunks[0] : length;
    const first = Array.isArray(values.chunks) && values.partialChunks !== true ? chunk : Math.max(1, Number(nColumns), Math.min(FEWEST_VALUES, chunk));
    sample = await readStored(values, 0, Math.min(length, first), 'Matrix values', readOptions);
    rowLength = 1;
  } else {
    ({ region, sample } = await firstRegion(values, read));
    rowLength = region[1][1] - region[1][0];
  }
  let whole = true;
  let negative = false;
  let largest = -Infinity;
  let held = 0;
  let pastOne = 0;
  for (let i = 0; i < sample.length; i++) {
    const value = sample[i];
    if (Number.isNaN(value)) continue;
    held++;
    if (value < 0) negative = true;
    else if (value !== Math.floor(value)) whole = false;
    else if (value > 1) pastOne += value - 1;
    if (value > largest && value < Infinity) largest = value;
  }
  if (held === 0) return null;
  const facts = corrected && !negative ? correctedCounts(whole) : whole || negative ? wholeOrNegative(pastOne, negative)
    : countsOf(await shownByValues(matrix, sample, { read, region }, readOptions));
  let total = expm1(largest * scale);
  // A cell's total is at most the largest value in each of its genes: the cells are summed only where that is too much.
  if (!facts.counts && total * rowLength > FLOAT32_MAX) {
    for (let start = 0; start < sample.length; start += rowLength) {
      let cell = 0;
      for (let i = start; i < Math.min(sample.length, start + rowLength); i++) {
        if (sample[i] > 0 && sample[i] < Infinity) cell += expm1(sample[i] * scale);
      }
      if (cell > total) total = cell;
    }
  }
  return { ...facts, negative, notLog1p: refutation(facts.counts, largest, total) };
}

/** Counts without their ambient RNA are counts whatever their values show, and estimated ones where not every one is whole. */
const correctedCounts = whole => ({ counts: true, estimated: !whole, log1p: null });

/** What first values that are all whole, reaching `pastOne` past 1 together, or some of them negative, say of counts and of a log1p. */
const wholeOrNegative = (pastOne, negative) => ({ counts: !negative, estimated: false, log1p: negative ? null : shownByWhole(pastOne) });

/** What a matrix's first values that are neither (`shown`: what they show) say of them. */
function countsOf(shown) {
  if (shown.counts) return { counts: true, estimated: true, log1p: shown.log1p };
  return { counts: shown.log1p === null ? null : false, estimated: false, log1p: shown.log1p };
}

/**
 * Describe one AnnData element from its metadata, for the data-mapping
 * catalog. Nothing is read and nothing is refused: an element this reader
 * cannot classify is storage `other`, and one whose metadata it cannot read
 * carries the reason (`problem`), which the catalog shows.
 */
export function probeElement(key, node) {
  const other = { key, storage: 'other', shape: null, dtype: 'object', numeric: false, nnz: null };
  try {
    if (node?.kind === 'array') {
      return {
        key,
        storage: 'dense',
        shape: shapeOf(node, key),
        dtype: numpyDtypeName(node),
        numeric: isAnnDataNumericValueKind(valueKind(node)),
        nnz: null,
      };
    }
    if (!isGroup(node)) return other;
    const declared = encodingType(node);
    if (declared === 'csr_matrix' || declared === 'csc_matrix') {
      const shape = shapeFromAttribute(attributeValue(node, 'shape'), key);
      // A subsample's CSR matrix not read yet: its stored values are not
      // known (its kept rows' pointers are read with the matrix).
      if (node.rowPointersPending?.() === true) {
        const stored = node.storedData();
        return {
          key,
          storage: declared.slice(0, 3),
          shape,
          dtype: numpyDtypeName(stored),
          numeric: isAnnDataNumericValueKind(valueKind(stored)),
          nnz: null,
        };
      }
      const data = child(node, 'data');
      if (data?.kind !== 'array') return { ...other, storage: declared.slice(0, 3), shape };
      return {
        key,
        storage: declared.slice(0, 3),
        shape,
        dtype: numpyDtypeName(data),
        numeric: isAnnDataNumericValueKind(valueKind(data)),
        nnz: shapeOf(data, key)[0] ?? null,
      };
    }
    if (declared === 'dataframe') {
      const columnOrder = attributeValue(node, 'column-order');
      const rows = frameRows(node);
      const names = Array.isArray(columnOrder) ? columnOrder.map(String) : null;
      // A frame whose every column holds numbers is read as the array of its columns (`views/view-nodes.js`
      // `columnsArray`): numeric, of their type.
      const numeric = names !== null && names.length > 0 && names.every(name => {
        const column = child(node, name);
        return column?.kind === 'array' && column.shape.length === 1 && isAnnDataNumericValueKind(valueKind(column));
      });
      return {
        ...other,
        storage: 'dataframe',
        shape: rows === null || names === null ? null : [rows, names.length],
        ...(numeric ? { dtype: numpyDtypeName(columnsArray(node, names)), numeric: true } : {}),
      };
    }
  } catch (error) {
    // Its metadata is malformed: the catalog lists it as unusable, saying why.
    return { ...other, problem: error?.message ?? String(error) };
  }
  return other;
}
