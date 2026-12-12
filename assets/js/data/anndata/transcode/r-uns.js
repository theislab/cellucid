/**
 * What an R object keeps where an AnnData keeps `uns` -- a Seurat object's
 * `misc`, `metadata(x)` of a SingleCellExperiment, as cellucid-r's apply
 * writes its records there and zellkonverter carries an AnnData's `uns` --
 * read as the `uns` value it is, every member kept:
 *
 * | R | `uns` |
 * | --- | --- |
 * | `NULL` | null (anndata's null element, as it writes `None`) |
 * | a list with names | a mapping, each member as below (a `NULL` one null) |
 * | a list without names | a list of text, of numbers or of booleans, when each member is one of them |
 * | a vector of one value, no `dim` | a scalar (text, a number, a boolean; NA as null) |
 * | any other vector, or one with a `dim` of one extent | an array of one dimension (numbers as `float64`, an integer `int32` unless it holds NA, which is NaN) |
 * | a matrix of numbers | an array of two dimensions, row-major (`{$array, shape}`) |
 * | a `dgCMatrix` / `dgRMatrix` | a `csc_matrix` / `csr_matrix` of the same shape (`{$sparse}`) |
 * | a `data.frame` with its automatic row names | a record array, a field a column (`{$recordBytes}`: scanpy's `rank_genes_groups` names and statistics, as cellucid-r keeps them) |
 * | a `data.frame` named by its rows | a data frame of numbers indexed by them (`{$frame}`: `pts`, `pts_rest`) |
 *
 * R holds no scalar apart from a vector of one, so a vector of one with no
 * `dim` is a scalar and an array of one value is kept with its `dim`, as
 * cellucid-r keeps a record's arrays (`R/session-computed.R`
 * `.computed_record`) and reticulate converts both. What `uns` cannot hold
 * (a factor, a text array with NA, a list of mixed members, a function, an
 * S4 object other than a sparse matrix) is `{$unread: <what it is>}`, which
 * `readableUns` leaves out and names.
 *
 * The leaves are those `reader/compute-reads.js` `readUns` reads and
 * `write/element-writer.js` `unsValue` writes.
 *
 * @module data/anndata/transcode/r-uns
 */

import { NA_INTEGER } from '../../../formats/rds/index.js';
import { attribute, classesOf, dimOf, hasClass, isNull, namedItems, strings, vectorValues } from './r-values.js';
import { describeMatrix } from './r-matrices.js';
import { portableElementName } from '../write/names.js';
import { packRecords, recordFieldsDtype } from '../write/records.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';

/** Whether a list node carries names (an empty named list is a mapping too, as jsonlite reads `{}`). */
function isNamedList(node) {
  const names = strings(attribute(node, 'names'));
  return names !== null && names.every(name => name !== null && name !== '');
}

/** An automatic `row.names` (`c(NA, -n)` or `1..n` as integers): a data frame not named by its rows. */
function automaticRowNames(node) {
  const value = attribute(node, 'row.names');
  return value === null || value.kind === 'integer';
}

/** A vector's values as a typed array `uns` holds: integers as `int32` (NA as NaN, `float64`), doubles as `float64`. */
async function numbersOf(node, context) {
  const values = await vectorValues(node, context);
  if (values === null) return null;
  if (node.kind === 'integer') {
    if (!values.includes(NA_INTEGER)) return Int32Array.from(values);
    return Float64Array.from(values, value => (value === NA_INTEGER ? NaN : value));
  }
  return Float64Array.from(values);
}

/** A data frame as a record array (`{$recordBytes}`), each column a field of numbers or text; or unread. */
async function recordsOf(node, context) {
  const columns = namedItems(node);
  const rows = columns[0]?.value?.length ?? 0;
  const fields = [];
  for (const { name, value } of columns) {
    if (name === null || value?.length !== rows || hasClass(value, 'factor')) return { $unread: 'a data frame of columns a record array cannot hold' };
    if (value.kind === 'string') {
      if ((value.values ?? []).includes(null)) return { $unread: 'a data frame with missing text' };
      fields.push({ name, values: value.values ?? [] });
    } else if (value.kind === 'integer' || value.kind === 'double') {
      fields.push({ name, values: await numbersOf(value, context) });
    } else {
      return { $unread: `a data frame with a ${value.kind} column` };
    }
  }
  const dtype = recordFieldsDtype(fields);
  return { $recordBytes: { rows, dtype, bytes: packRecords(dtype, rows, fields.map(field => field.values), 'An R data frame as records') } };
}

/** A data frame named by its rows as `{$frame}`: numeric columns over its row names; or unread. */
async function frameOf(node, context) {
  const index = strings(attribute(node, 'row.names'));
  const columns = [];
  for (const { name, value } of namedItems(node)) {
    if (name === null || (value?.kind !== 'integer' && value?.kind !== 'double') || hasClass(value, 'factor') || value.length !== index.length) {
      return { $unread: 'a data frame with columns other than numbers' };
    }
    columns.push({ name, values: await numbersOf(value, context) });
  }
  return { $frame: { index, columns } };
}

/** A sparse matrix (`dgCMatrix`, `dgRMatrix`) as `{$sparse}` over its own rows and columns; or unread. */
async function sparseOf(node, context) {
  const matrix = describeMatrix(node);
  if (matrix.kind !== 'csc' && matrix.kind !== 'csr') return { $unread: `a ${matrix.className}` };
  const pointers = await vectorValues(matrix.p, context);
  const indices = await vectorValues(matrix.kind === 'csc' ? matrix.i : matrix.j, context);
  const values = matrix.x === null ? null : await vectorValues(matrix.x, context);
  return {
    $sparse: {
      format: matrix.kind,
      shape: [matrix.nrow, matrix.ncol],
      indptr: Int32Array.from(pointers),
      indices: Int32Array.from(indices),
      // A pattern matrix (`ngCMatrix`) holds no values: each entry is 1.
      data: values === null ? allocateTypedArray(Float64Array, indices.length, 'A pattern matrix\'s values').fill(1) : Float64Array.from(values),
    },
  };
}

/**
 * One R value as the `uns` value it is (the table above).
 *
 * @param {Object|null} node - A parsed R node
 * @param {{readRegion: import('./space.js').RegionReader}} context
 * @returns {Promise<unknown>}
 */
export async function rUnsValue(node, context) {
  if (isNull(node)) return null;
  if (node.kind === 'S4') return hasClass(node, 'dgCMatrix', 'dgRMatrix', 'ngCMatrix', 'lgCMatrix') || attribute(node, 'p') !== null ? sparseOf(node, context) : { $unread: `a ${classesOf(node)[0] ?? 'S4 object'}` };
  if (node.kind === 'list') {
    if (hasClass(node, 'data.frame')) return automaticRowNames(node) ? recordsOf(node, context) : frameOf(node, context);
    const items = namedItems(node);
    if (isNamedList(node)) {
      const out = {};
      for (const { name, value } of items) out[name] = await rUnsValue(value, context);
      return out;
    }
    const out = [];
    for (const { value } of items) out.push(await rUnsValue(value, context));
    const kinds = new Set(out.map(value => typeof value));
    return kinds.size <= 1 && out.every(value => ['string', 'number', 'boolean'].includes(typeof value)) ? out : { $unread: 'a list of members other than text, numbers or booleans of one kind' };
  }
  if (!['string', 'logical', 'integer', 'double'].includes(node.kind)) return { $unread: node.kind === 'skipped' ? 'passed over while the file was read' : `an R ${node.kind}` };
  if (hasClass(node, 'factor')) return { $unread: 'a factor' };
  const dim = dimOf(node);
  if (dim !== null && dim.length > 2) return { $unread: `an array of ${formatCountOf(dim.length, 'dimension')}` };
  const scalar = dim === null && node.length === 1;
  if (node.kind === 'string') {
    const values = node.values ?? [];
    if (scalar) return values[0];
    if (dim !== null && dim.length === 2) return { $unread: 'a matrix of text' };
    return values.includes(null) ? { $unread: 'text with missing values' } : [...values];
  }
  if (node.kind === 'logical') {
    const values = await vectorValues(node, context);
    if (values === null) return { $unread: 'logical values not kept' };
    if (scalar) return values[0] === NA_INTEGER ? null : values[0] !== 0;
    if (values.includes(NA_INTEGER) || (dim !== null && dim.length === 2)) return { $unread: 'logical values with missing ones or in a matrix' };
    return Array.from(values, value => value !== 0);
  }
  const values = await numbersOf(node, context);
  if (values === null) return { $unread: 'numbers not kept' };
  if (scalar) return Number.isNaN(values[0]) && node.kind === 'integer' ? null : values[0];
  if (dim === null || dim.length === 1) return values;
  // R holds a matrix by column; `uns` keeps it row-major.
  const [rows, columns] = dim;
  /** @type {import('../../../utils/large-arrays.js').TypedArrayConstructor<Int32Array|Float64Array>} */
  const ArrayType = values instanceof Int32Array ? Int32Array : Float64Array;
  const out = allocateTypedArray(ArrayType, values.length, 'A matrix in uns');
  for (let c = 0; c < columns; c++) for (let r = 0; r < rows; r++) out[r * columns + c] = values[c * rows + r];
  return { $array: out, shape: [rows, columns] };
}

/**
 * A value `rUnsValue` read with the parts `uns` cannot hold left out, each
 * named in `notes` by where it is (`misc$paga$pos`); undefined when the
 * value itself cannot be held.
 *
 * @param {unknown} value
 * @param {string} where
 * @param {string[]} notes
 * @returns {unknown}
 */
export function readableUns(value, where, notes) {
  if (value !== null && typeof value === 'object' && Object.hasOwn(value, '$unread')) {
    notes.push(`${where} is ${/** @type {any} */ (value).$unread}, which uns cannot hold, and was not read.`);
    return undefined;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value) || ArrayBuffer.isView(value) || Object.keys(value).some(key => key.startsWith('$'))) return value;
  return readableMembers(value, where, notes);
}

/**
 * A mapping's members `readableUns` keeps, each under a name a store can
 * hold (`portableElementName`: a member's name is a folder of the store), a
 * renamed one named in `notes`.
 *
 * @param {object} members
 * @param {string} where
 * @param {string[]} notes
 * @returns {Record<string, unknown>}
 */
function readableMembers(members, where, notes) {
  /** @type {Record<string, unknown>} */
  const out = {};
  const taken = new Set();
  for (const [key, member] of Object.entries(members)) {
    const kept = readableUns(member, `${where}$${key}`, notes);
    if (kept === undefined) continue;
    const name = portableElementName(key, taken);
    if (name !== key) notes.push(`${where}$${key} is named '${name}' here: a store cannot name an element as it is.`);
    out[name] = kept;
  }
  return out;
}
