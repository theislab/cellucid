/**
 * The reader's names: the obs names of the open cells (all, a range, or
 * listed cells, each read by its own rows), the open cells a name names,
 * the cell-order digest over them,
 * the gene names of each var axis, and a var column's flags or values. Opening checks
 * the indexes and reads no name; these read them when asked. A modality's
 * gene positions are split by `_splitModality`, which stays with the reader
 * (the matrices use it too).
 *
 * A method group of `AnnDataReader` (`reader.js`), mixed onto its
 * prototype: `this` is the reader. It writes the `obs_names`,
 * `obs_names:digest` and `var_names:` entries of `_cache` (an opening of the
 * same store carries the `var_names:` ones, `open`).
 *
 * @module data/anndata/reader/names
 */

import { isGroup } from '../../../formats/store.js';
import { attributeValue, child, encodingType, shapeFromAttribute, shapeOf, storedElement, textArrayOf, validateDataFrame, validateOneDimensional, valueKind } from '../elements.js';
import { nullableContract, readBooleanColumn, readBooleanMask, readDataFrameIndex, readGeneNameColumn } from '../dataframe.js';
import { readNumbers, readStored } from '../values.js';
import { gatheredArray, runsOfPositions } from '../views/cell-subset.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { requirePositions } from '../positions.js';
import { ORIGINAL_NAME_COLUMN } from '../reserved-names.js';
import { areOriginalNames } from '../../gene-names.js';
import { ensemblStableId } from '../../gene-sets/ensembl-id.js';
import { CELL_ORDER_BLOCK_ROWS, addCellOrderNameSums, cellOrderDigestOf } from '../../cell-order-digest.js';
import { openOriginalsOf } from '../../cell-priority.js';
import { setWorkingSet } from '../../memory-budget.js';
import { ContractError } from '../../../utils/errors.js';
import { throwIfAborted } from '../../../utils/abort.js';

/**
 * Obs names one step of the names digest reads and folds: whole blocks of
 * the digest's rows, so the strings held at once stay a few megabytes
 * whatever the cell count.
 */
export const NAME_DIGEST_ROWS = 64 * CELL_ORDER_BLOCK_ROWS;

/** The bytes a block of names holds in this realm: each one's UTF-16 units, its string header and its slot. */
export function namesBytes(names) {
  let bytes = 0;
  for (const name of names) bytes += 2 * name.length + 24;
  return bytes;
}

/**
 * A var index with each empty entry named by its row's position, as AnnData
 * names the rows of a table without names: a gene with no name keeps its
 * expression in reach, and leaves every other gene its own name.
 *
 * @param {string[]} index
 * @returns {string[]}
 */
function namedByPosition(index) {
  return index.includes('') ? index.map((name, position) => (name === '' ? String(position) : name)) : index;
}

/**
 * What a gene name is looked up by: its letters in any case, and an Ensembl
 * accession without its version (a release of the annotation, not another
 * gene), as the gene search matches names.
 *
 * @param {string} name
 * @returns {string}
 */
function nameKey(name) {
  return ensemblStableId(name) ?? name.trim().toLowerCase();
}

/**
 * The keys of `asked` that `values`, one per gene, hold, where they name
 * genes: most of the genes with a value share it with no other. A biotype or
 * a chromosome holds text too, and a name found there names no gene.
 *
 * @param {ReadonlyArray<string|null>} values
 * @param {ReadonlySet<string>} asked - Of `nameKey`
 * @returns {Set<string>}
 */
function namesHeld(values, asked) {
  const keys = values.map(value => (value === null || value === '' ? null : nameKey(value)));
  const held = new Set(keys.filter(key => key !== null && asked.has(key)));
  if (held.size === 0) return held;
  const times = new Map();
  let named = 0;
  for (const key of keys) {
    if (key === null) continue;
    named += 1;
    times.set(key, (times.get(key) ?? 0) + 1);
  }
  let alone = 0;
  for (const count of times.values()) if (count === 1) alone += 1;
  return 2 * alone > named ? held : new Set();
}

/**
 * One dataframe column of numbers or of true/false values, whole, in the
 * form a computed element's column takes (`../../kept/computed-format.js`
 * `ElementSpec`): numbers as stored (`readNumbers`: 64-bit integers as
 * their nearest doubles), true/false one byte a row, and anndata's nullable
 * integers and booleans with their mask, 1 at a row with no value. A
 * column of text or of categories holds no numbers and is refused.
 *
 * @returns {Promise<{kind: 'numbers'|'booleans', values: ArrayLike<number>}
 *   |{kind: 'nullable-integer'|'nullable-boolean', values: ArrayLike<number>, mask: Uint8Array}>}
 */
export async function readValueColumn(frame, key, format, label, nRows, options) {
  const item = frame.get(key);
  if (isGroup(item)) {
    const declared = encodingType(item);
    if (declared !== 'nullable-integer' && declared !== 'nullable-boolean') throw Object.assign(new Error(`${label} holds no numbers: it is ${declared ?? 'a group'}`), { code: 'var-column-not-numeric' });
    const contract = nullableContract(item, key, declared, format, nRows);
    const [mask, values] = await Promise.all([
      readBooleanMask(contract.maskArray, contract.valuesLength, `Nullable mask for '${key}'`, options),
      declared === 'nullable-boolean'
        ? readBooleanMask(contract.valuesArray, contract.valuesLength, label, options)
        : readNumbers(contract.valuesArray, 0, contract.valuesLength, label, options),
    ]);
    return { kind: declared, values, mask };
  }
  const length = validateOneDimensional(item, format, label, nRows);
  const kind = valueKind(item);
  if (kind === 'bool') return { kind: 'booleans', values: await readBooleanMask(item, length, label, options) };
  if (kind !== 'float' && kind !== 'int' && kind !== 'uint') throw Object.assign(new Error(`${label} holds no numbers: its values are ${kind}`), { code: 'var-column-not-numeric' });
  return { kind: 'numbers', values: await readNumbers(item, 0, length, label, options) };
}

export class AnnDataReaderNameMethods {
  /**
   * The obs names of some open cells: the whole index when it is held,
   * else each cell's row of it. What names the cells an embedding or a
   * vector field leaves unplaced (`EmbeddingPayloads`).
   * @this {import('../reader.js').AnnDataReader}
   */
  async _cellNames(cells) {
    const held = this._cache.get('obs_names');
    if (held !== undefined) return cells.map(cell => held[cell]);
    return (await Promise.all(cells.map(cell => this.readObsNames({ rows: [cell, cell + 1] })))).map(names => names[0]);
  }

  /**
   * One boolean column of `var` (axis `X`) or `raw.var` (axis `raw`), or of a
   * modality's (`mod/<name>`, `mod/<name>/raw`), as flags, one per gene of
   * that axis, 1 where true: which genes a column such as `highly_variable`
   * marks. Read when asked for, never at open.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} axis
   * @param {string} column
   * @returns {Promise<Uint8Array>}
   */
  async readVarFlags(axis, column) {
    this._ensureOpen();
    const label = `${this._varAxis(axis).label}['${column}']`;
    return this._track('names', `flags of ${label}`, async readOptions => {
      const generation = this._generation;
      const { index } = await this.readVarNames(axis, null);
      const frame = this._varAxis(axis).frame;
      const { columnOrder } = validateDataFrame(frame, this._format, label);
      if (!columnOrder.includes(column)) throw Object.assign(new Error(`${label} does not exist`), { code: 'var-column-missing' });
      await frame.load([column], readOptions);
      const flags = await readBooleanColumn(frame, column, this._format, label, index.length, readOptions);
      this._assertGeneration(generation, `reading ${label}`);
      return flags;
    });
  }

  /**
   * One column of numbers or true/false values of a var axis (named as
   * `readVarFlags` names it), whole, one value a gene, in the form a
   * computed column of the genes takes (`readValueColumn`):
   * what a plot of a gene selection the file stores draws, as it draws a
   * computed one's from the computed store. Read when asked for, never at
   * open; a column of text or categories is refused.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} axis
   * @param {string} column
   * @returns {Promise<{kind: string, values: ArrayLike<number>, mask?: Uint8Array}>}
   */
  async readVarColumn(axis, column) {
    this._ensureOpen();
    const label = `${this._varAxis(axis).label}['${column}']`;
    return this._track('names', label, async readOptions => {
      const generation = this._generation;
      const { index } = await this.readVarNames(axis, null);
      const frame = this._varAxis(axis).frame;
      const { columnOrder } = validateDataFrame(frame, this._format, label);
      if (!columnOrder.includes(column)) throw Object.assign(new Error(`${label} does not exist`), { code: 'var-column-missing' });
      await frame.load([column], readOptions);
      const read = await readValueColumn(frame, column, this._format, label, index.length, readOptions);
      this._assertGeneration(generation, `reading ${label}`);
      return read;
    });
  }

  /**
   * The obs names of the open cells, in their order: the obs index (a CSV or
   * `.h5ad` export names its cells by them). Listed `cells` read their own
   * rows of the index alone, in stored order; `rows` reads that range of the
   * index; with neither, the whole index is read once and kept (a held one
   * answers the others). Opening reads only its length.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @returns {Promise<string[]>}
   */
  async readObsNames({ rows = null, cells = null } = {}) {
    this._ensureOpen();
    if (rows !== null && cells !== null) throw new ContractError('read-cells-and-range', 'Obs names are read for listed cells or a range of rows, not both');
    const range = this._rowRange(rows, 'obs names');
    const cacheKey = 'obs_names';
    if (cells !== null) {
      // Listed open cells (an export's, a batch at a time): their rows of
      // the index alone, read in the stored order (`gatheredArray`), so the
      // names of cells listed in another order than the file's (every cell
      // of a file opened in a subsample's order, listed by original
      // position) cost their own rows' chunks, once, never every name.
      const listed = requirePositions(cells, this._nObs, 'obs name');
      const held = this._cache.get(cacheKey);
      if (held !== undefined) return Array.from(listed, cell => held[cell]);
      if (listed.length === 0) return [];
      return this._track('names', `obs names of ${formatCountOf(listed.length, 'cell')}`, async readOptions => {
        const values = await this._obsIndexValues(readOptions);
        const gathered = gatheredArray(values, runsOfPositions(listed), { mergeGapBytes: () => this._mergeGapBytes(), chunks: this._decodedChunks });
        const raw = await readStored(gathered, 0, listed.length, 'Observation index', readOptions);
        return Array.from(raw, String);
      });
    }
    if (this._cache.has(cacheKey)) {
      const names = this._cache.get(cacheKey);
      return range === null ? names : names.slice(range.start, range.end);
    }
    if (range !== null) {
      // Rows `[start, end)` of the open cells (an export of a few cells),
      // read as that range of the index; only a whole read is kept.
      return this._track('names', `obs names, open cells ${formatCount(range.start)}–${formatCount(range.end)}`, async readOptions => {
        const raw = await readStored(await this._obsIndexValues(readOptions), range.start, range.end, 'Observation index', readOptions);
        return Array.from(raw, String);
      });
    }
    return this._track('names', 'obs names', async readOptions => {
      const obs = this._root.get('obs');
      const { indexKey } = validateDataFrame(obs, this._format, `${this._format.file} obs`);
      const index = await readDataFrameIndex(obs.get(indexKey), this._format, 'Observation index', this._nObs, true, readOptions);
      const names = Array.from(index.values, String);
      this._cache.set(cacheKey, names);
      return names;
    });
  }

  /**
   * The open cells each of `names` names, by original position, ascending:
   * one list a name, empty for a name no open cell has. Obs names are not
   * made unique, so a name may name several cells. One pass over the whole
   * obs index, read once and kept (`readObsNames`): the names stay in the
   * reader, and a lookup is a scan of them, which costs less than a table of
   * them would to build and hold for the few names a person looks up.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string[]} names
   * @returns {Promise<number[][]>}
   */
  async findObsNames(names) {
    this._ensureOpen();
    if (!Array.isArray(names) || names.some(name => typeof name !== 'string')) throw new ContractError('obs-names-list', 'Obs names are looked up as a list of names');
    const generation = this._generation;
    const index = await this.readObsNames();
    this._assertGeneration(generation, 'looking up obs names');
    /** @type {Map<string, number[]>} */
    const found = new Map(names.map(name => [name, []]));
    const originals = this._openOriginals();
    for (let row = 0; row < index.length; row++) {
      const cells = found.get(index[row]);
      if (cells !== undefined) cells.push(originals === null ? row : originals[row]);
    }
    return names.map(name => [...found.get(name)].sort((a, b) => a - b));
  }

  /**
   * The original position of each open cell (`cell-identity.js`
   * `originalAt`), or null when the open cells are the file's in its order.
   * @this {import('../reader.js').AnnDataReader}
   * @returns {Uint32Array|null}
   */
  _openOriginals() {
    return openOriginalsOf(this._cellSubset);
  }

  /**
   * The stored values of the obs index, checked as a whole read checks it
   * (encoding, length, no missing name) without reading them: of the open
   * cells, or `of` another root of its rows (the store as stored).
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} readOptions
   * @param {{root: Object, rows: number}|null} [of]
   */
  async _obsIndexValues(readOptions, of = null) {
    const { root, rows } = of ?? { root: this._root, rows: this._nObs };
    const obs = root.get('obs');
    const { indexKey } = validateDataFrame(obs, this._format, `${this._format.file} obs`);
    const node = obs.get(indexKey);
    await readDataFrameIndex(node, this._format, 'Observation index', rows, false, readOptions);
    return textArrayOf(node);
  }

  /**
   * The cell-order digest of the open cells over their obs names
   * (`cell-order-digest.js`, the names basis): what binds a session to its
   * cells when the data mapping enables no embedding the file stores. Each
   * name is the obs index as stored (nothing is made unique), each cell
   * named by its original position, so the same cells digest alike however
   * they were opened. The names are read in blocks and folded as they
   * arrive; only the digest is kept, for this opening's cells (a growth or a
   * cut reads them again). A held whole index is folded without a read.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<string>} 16 lowercase hexadecimal characters
   */
  async readCellOrderNameDigest({ signal = null } = {}) {
    this._ensureOpen();
    const cacheKey = 'obs_names:digest';
    const known = this._cache.get(cacheKey);
    if (known !== undefined) return known;
    return this._track('names', 'the cell-order digest of the obs names', async readOptions => {
      const generation = this._generation;
      const cells = this._nObs;
      const originals = this._openOriginals();
      const sums = { low: 0, high: 0 };
      const held = this._cache.get('obs_names');
      if (held !== undefined) {
        addCellOrderNameSums(sums, held, originals);
      } else {
        const values = await this._obsIndexValues(readOptions);
        // The block of names held while it is folded is in the working set.
        const part = 'cell-order digest of the obs names';
        try {
          for (let start = 0; start < cells; start += NAME_DIGEST_ROWS) {
            const end = Math.min(cells, start + NAME_DIGEST_ROWS);
            const names = Array.from(await readStored(values, start, end, 'Observation index', readOptions), String);
            setWorkingSet(part, namesBytes(names));
            this._assertGeneration(generation, 'digesting the obs names');
            addCellOrderNameSums(sums, names, originals, start);
          }
        } finally {
          setWorkingSet(part, 0);
        }
      }
      this._assertGeneration(generation, 'digesting the obs names');
      const digest = cellOrderDigestOf(sums, cells);
      this._cache.set(cacheKey, digest);
      return digest;
    }, signal);
  }

  /**
   * The gene names of one var axis, as the file gives them: one var column
   * as text (null where a value is missing), or the var index, with the index
   * that names the genes a column leaves empty. Where a writer made the index
   * unique, `values` are the names it kept beside it
   * (`var['cellucid_original_name']`). `axis` is `X` (shared by `X` and every
   * layer) or `raw`, or a modality's (`mod/<name>`, `mod/<name>/raw`).
   * Nothing is made unique here; an empty entry of the index is its row's
   * position (`namedByPosition`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} axis
   * @param {string|null} column
   * @returns {Promise<{index: string[], values: Array<string|null>}>}
   */
  async readVarNames(axis, column) {
    this._ensureOpen();
    const cacheKey = `var_names:${axis}:${column === null ? '' : `column:${column}`}`;
    if (this._cache.has(cacheKey)) return this._cache.get(cacheKey);
    const { label: axisLabel } = this._varAxis(axis);
    const what = column === null ? `gene names of ${axisLabel}` : `gene names from ${axisLabel}['${column}']`;
    return this._track('names', what, readOptions => this._readVarNames(axis, column, cacheKey, readOptions));
  }

  /**
   * Which of `sources` -- the var index (null) or var columns, each as
   * `readVarNames` reads it -- holds the most of `names`, letter case apart:
   * the first of them on a tie, null when none holds any. Each is read once
   * and kept, and none after one that holds every name.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} axis
   * @param {ReadonlyArray<string|null>} sources
   * @param {ReadonlyArray<string>} names
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{source: string|null, names: string[]}|null>} `names`: those of `names` it holds
   */
  async findVarNames(axis, sources, names, { signal = null } = {}) {
    this._ensureOpen();
    const generation = this._generation;
    const asked = new Set(names.map(nameKey));
    let best = null;
    for (const source of sources) {
      throwIfAborted(signal);
      const { values } = await this.readVarNames(axis, source);
      this._assertGeneration(generation, 'looking up gene names');
      const held = namesHeld(values, asked);
      if (held.size > (best?.held.size ?? 0)) best = { source, held };
      if (best?.held.size === asked.size) break;
    }
    return best === null ? null : { source: best.source, names: names.filter(name => best.held.has(nameKey(name))) };
  }

  /**
   * One var axis: `X` (the var shared by `X` and the layers), `raw`, or a
   * modality's (`mod/<name>`, `mod/<name>/raw`). Its frame, its label, and
   * the element whose gene count it has.
   * @this {import('../reader.js').AnnDataReader}
   * @private
   */
  _varAxis(axis) {
    const { modality, rest } = this._splitModality(axis);
    const base = modality === null ? '' : `mod/${modality.modality.name}/`;
    const where = modality === null ? '' : ` of modality '${modality.modality.name}'`;
    const group = modality === null ? this._root : this._root.get(`mod/${modality.modality.name}`);
    if ((modality === null && rest === 'X') || (modality !== null && rest === '')) {
      return { frame: group.get('var'), label: `var${where}`, element: `${base}X`, root: modality === null };
    }
    if (rest === 'raw') {
      const raw = child(group, 'raw');
      if (!isGroup(raw) || !raw.has('var') || storedElement(raw, 'X') === null) throw Object.assign(new Error(`This file has no raw var axis${where}`), { code: 'var-axis-no-raw' });
      return { frame: raw.get('var'), label: `raw.var${where}`, element: `${base}raw/X`, root: false };
    }
    throw new ContractError('var-axis-unknown', `Unknown var axis '${String(axis)}'`);
  }

  /** @this {import('../reader.js').AnnDataReader} @private */
  async _readVarNames(axis, column, cacheKey, readOptions) {
    const generation = this._generation;
    const format = this._format;
    const { frame, label, element, root } = this._varAxis(axis);
    let index;
    if (root) {
      // Read when first asked for (opening checks only its length). A
      // repeated name is kept as stored: the adapter makes the gene list
      // unique with the data-mapping rule, as cellucid serve does.
      const { indexKey } = validateDataFrame(frame, format, `${format.file} ${label}`);
      index = (await readDataFrameIndex(frame.get(indexKey), format, 'Variable index', this._nVars, true, readOptions)).values;
    } else {
      // Its gene count from the matrix's shape as stored: a subsample's CSR
      // matrix need not have its kept rows' pointers read (`_readyRows`)
      // for its gene names.
      const matrixGroup = this._root.get(element.slice(0, element.lastIndexOf('/')) || '/');
      const matrixNode = storedElement(matrixGroup, 'X');
      const nVars = matrixNode === null
        ? null
        : (isGroup(matrixNode) ? shapeFromAttribute(attributeValue(matrixNode, 'shape'), label)[1] : shapeOf(matrixNode, label, 2)[1]);
      const { indexKey } = validateDataFrame(frame, format, `${format.file} ${label}`);
      index = (await readDataFrameIndex(frame.get(indexKey), format, `${label} index`, nVars, true, readOptions)).values;
    }
    const names = namedByPosition(index);
    const { columnOrder } = validateDataFrame(frame, format, `${format.file} ${label}`);
    const readColumn = async key => {
      await frame.load([key], readOptions);
      return readGeneNameColumn(frame, key, format, `${label}['${key}']`, index.length, readOptions);
    };
    let values = names;
    if (column !== null) {
      if (!columnOrder.includes(column)) throw Object.assign(new Error(`${label} has no column '${column}'`), { code: 'var-column-missing' });
      values = await readColumn(column);
    } else if (columnOrder.includes(ORIGINAL_NAME_COLUMN)) {
      const original = await readColumn(ORIGINAL_NAME_COLUMN);
      if (areOriginalNames(names, original)) values = original;
    }
    this._assertGeneration(generation, `reading the gene names of ${label}`);
    const result = Object.freeze({ index: names, values });
    this._cache.set(cacheKey, result);
    return result;
  }
}
