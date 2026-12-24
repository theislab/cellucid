/**
 * The nodes a layout view is made of: a group or an array of the store model
 * (`formats/store.js`) presented with other attributes, other children or
 * another shape, while every value it holds is read from the real node in
 * place. A layout view presents a file in the current AnnData layout without
 * copying it: `older-layouts.js` (anndata before 0.8, SeuratDisk) is one,
 * and every format whose container allows random access (Loom, 10x HDF5,
 * MuData) is presented the same way, through `views/` and `open.js`.
 *
 * Nothing here reads a value when a view is made: a child is made on its
 * first access, once, and an array's `read` reads the real one.
 *
 * @module data/anndata/views/view-nodes
 */

import {
  compareNames, isArrayNode, isGroup, loadBelow, loadSpecsOf, normalizeSelection, numericDtype, pathParts, selectionSize, stringDtype, valueArrayClass,
} from '../../../formats/store.js';
import { allocateTypedArray, copyTypedArray } from '../../../utils/large-arrays.js';
import { sharedOnce } from '../../../utils/abort.js';
import { AnnDataFormatError, attributeValue, frameIndexNode, textArrayOf } from '../elements.js';

/** An array of `length` elements of the kind of `values` (a typed array, or an Array of strings). */
function arrayLike(values, length, label) {
  return ArrayBuffer.isView(values) ? allocateTypedArray(values.constructor, length, label) : new Array(length);
}

/** Elements `[from, to)` of `values` as an array of their own. */
function sliceOf(values, from, to, label) {
  return ArrayBuffer.isView(values) ? copyTypedArray(values.constructor, values.subarray(from, to), label) : values.slice(from, to);
}

/**
 * The encoding attributes anndata writes for one encoding:
 * `{'encoding-type', 'encoding-version'}` (the root `anndata`, `dict`, the
 * sparse matrices, the nullable arrays and the null element are 0.1.0,
 * every other element 0.2.0).
 *
 * @param {string} encoding
 * @returns {{'encoding-type': string, 'encoding-version': string}}
 */
export function encodingAttrs(encoding) {
  const version = encoding === 'anndata' || encoding === 'dict' || encoding === 'null' || encoding.endsWith('_matrix') ||
    encoding.startsWith('nullable-') ? '0.1.0' : '0.2.0';
  return { 'encoding-type': encoding, 'encoding-version': version };
}

/** A child's path below its parent's. */
export function joinPath(parent, name) {
  return parent === '/' ? `/${name}` : `${parent}/${name}`;
}

/**
 * A group presented with other attributes and children. `children` maps each
 * name to a function making the child (made once, on first access); it may
 * be a function returning that map, called on the group's first navigation:
 * a view whose children are named by real groups (`sources`) lists them only
 * once those are loaded. A view of a store root passes `close`, which closes
 * the real store when the reader is done with the view (with the reason
 * the store's reads still under way stop with). `extra` adds
 * properties that are not part of the store model (a root's `modalities`,
 * `views/modalities.js`).
 *
 * The view is loaded (`formats/store.js`, `Group.load`) when every real
 * group it is made from is: `sources`, by default `real`. Its `load` loads
 * them, then its children the paths reach (`loadBelow`); a child made from
 * a real group lists and makes its own children only once loaded, so a view
 * reads nothing of a real group before a load asks for it.
 */
export function viewGroup({ path, attrs, children, real = null, sources = real === null ? [] : [real], ownAttributes = [], close = null, extra = null }) {
  const made = new Map();
  let named = null;
  const childMap = () => {
    named ??= typeof children === 'function' ? children() : children;
    return named;
  };
  let names = null;
  const frozenAttrs = Object.freeze({ ...attrs });
  const group = {
    kind: 'group',
    path,
    name: path === '/' ? '' : path.slice(path.lastIndexOf('/') + 1),
    attrs: frozenAttrs,
    get loaded() {
      return sources.every(source => source.loaded);
    },
    load(paths = [''], options = {}) {
      return loadBelow(group, loadSpecsOf(paths), options, (depth, own) => Promise.all(
        sources.map(source => source.load([{ path: '', depth }], own))
      ));
    },
    attributeType(name) {
      return real !== null && !ownAttributes.includes(name) ? real.attributeType(name) : null;
    },
    keys() {
      names ??= [...childMap().keys()].sort(compareNames);
      return [...names];
    },
    has(name) {
      const parts = pathParts(name);
      if (parts.length === 0) return false;
      if (parts.length === 1) return childMap().has(parts[0]);
      const first = group.get(parts[0]);
      return isGroup(first) && first.has(parts.slice(1).join('/'));
    },
    get(name) {
      const parts = pathParts(name);
      if (parts.length === 0) return group;
      const make = childMap().get(parts[0]);
      if (make === undefined) return null;
      if (!made.has(parts[0])) made.set(parts[0], make());
      const node = made.get(parts[0]);
      if (parts.length === 1) return node;
      return isGroup(node) ? node.get(parts.slice(1).join('/')) : null;
    },
  };
  if (close !== null) group.close = close;
  if (extra !== null) Object.assign(group, extra);
  return Object.freeze(group);
}

/**
 * A group with children added, and everything else its own: its attributes
 * (but those `attrs` replaces), its loading, and every property beside the
 * store model it carries (a root's `close`, `modalities`, `rowsMatrix`, …).
 * Its own children keep their names and their order; the added ones follow
 * in the order given, so nothing the group holds moves in any list. An
 * added child is made on its first access, once. A name the group has is
 * refused: an element is never presented in place of a stored one.
 * `within` names children of the group's own that are presented with
 * children added in turn (a root's `obs` with a column more), or read from
 * elsewhere (`groupWithArrays`): each keeps its name and its place.
 *
 * @param {Object} group
 * @param {Map<string, () => Object>} added - Each added child's name and what makes it
 * @param {{attrs?: Object|null, within?: Map<string, () => Object>}} [options] - `attrs`: attributes that
 *   replace the group's own of those names; `within`: the group's own children presented otherwise
 * @returns {Object}
 */
export function groupWith(group, added, { attrs = null, within = new Map() } = {}) {
  for (const name of added.keys()) {
    if (group.has(name)) throw new RangeError(`${joinPath(group.path, name)} is already there: nothing is presented in its place.`);
  }
  const made = new Map();
  const ownAttributes = attrs === null ? [] : Object.keys(attrs);
  const presented = name => added.has(name) || within.has(name);
  const child = name => {
    if (!made.has(name)) made.set(name, (added.get(name) ?? within.get(name))());
    return made.get(name);
  };
  // Everything else is the group's own, reached through it (a store's group
  // is an object of its reader, a view's carries what its layout added).
  const members = {
    attrs: attrs === null ? group.attrs : Object.freeze({ ...group.attrs, ...attrs }),
    attributeType: name => (ownAttributes.includes(name) ? null : group.attributeType(name)),
    // The group is loaded to the depth asked of it (its own children with it, in one load); then each
    // child a path or the depth reaches, the added ones among them.
    load: (paths = [''], options = {}) => loadBelow(view, loadSpecsOf(paths), options, (depth, own) => group.load([{ path: '', depth }], own)),
    keys: () => [...group.keys(), ...added.keys()],
    has(name) {
      const parts = pathParts(name);
      if (parts.length === 0) return false;
      if (!presented(parts[0])) return group.has(name);
      if (parts.length === 1) return true;
      const first = child(parts[0]);
      return isGroup(first) && first.has(parts.slice(1).join('/'));
    },
    get(name) {
      const parts = pathParts(name);
      if (parts.length === 0) return view;
      if (!presented(parts[0])) return group.get(name);
      const node = child(parts[0]);
      if (parts.length === 1) return node;
      return isGroup(node) ? node.get(parts.slice(1).join('/')) : null;
    },
  };
  const view = Object.create(group, Object.fromEntries(Object.entries(members).map(([name, value]) => [name, { value, enumerable: true }])));
  return Object.freeze(view);
}

/**
 * A group with the arrays at some paths below it read from elsewhere: the
 * same arrays under the same names, stored another way (an HDF5 file's
 * matrix kept uncompressed in this browser, `transcode/large-chunks.js`).
 *
 * @param {Object} group - Loaded as far as the paths go
 * @param {Map<string, Object>} arrays - Each path's array node
 * @returns {Object}
 */
export function groupWithArrays(group, arrays) {
  const own = new Map();
  const below = new Map();
  for (const [path, node] of arrays) {
    const [name, ...rest] = pathParts(path);
    if (rest.length === 0) own.set(name, () => node);
    else if (below.has(name)) below.get(name).set(rest.join('/'), node);
    else below.set(name, new Map([[rest.join('/'), node]]));
  }
  for (const [name, inside] of below) own.set(name, () => groupWithArrays(group.get(name), inside));
  return groupWith(group, new Map(), { within: own });
}

/**
 * A dataframe group with more columns: its own, then `added` in the order
 * given (`column-order` extended; `groupWith`).
 *
 * @param {Object} frame
 * @param {Map<string, () => Object>} added
 * @returns {Object}
 */
export function extendedFrame(frame, added) {
  const order = attributeValue(frame, 'column-order');
  const columns = Array.isArray(order) ? order.map(String) : [];
  return groupWith(frame, added, { attrs: { 'column-order': [...columns, ...added.keys()] } });
}

/**
 * An array presented with added attributes and, optionally, other values.
 * `labels`: an integer column whose values are labels, not quantities (a
 * clustering of a format with no categorical type: `isClusteringColumn`),
 * read as categories found among the open cells (`AnnDataReader.getObsField`).
 */
export function viewArray(real, { attrs = {}, dtype = real.dtype, shape = real.shape, read = null, path = real.path, labels = false }) {
  const ownAttributes = Object.keys(attrs);
  return Object.freeze({
    kind: 'array',
    labels,
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze({ ...real.attrs, ...attrs }),
    attributeType: name => (ownAttributes.includes(name) ? null : real.attributeType(name)),
    shape,
    dtype,
    chunks: real.chunks,
    partialChunks: real.partialChunks === true,
    fillValue: real.fillValue,
    read: read ?? ((selection, options) => real.read(selection, options)),
    storedBytes: (selection, options) => real.storedBytes(selection, options),
  });
}

/**
 * The index of a data frame, as stored: the names of its rows, an array of
 * text or a nullable one (a loaded group of values and mask,
 * `elements.js` `textArrayOf`). A frame presented over it (`dataFrameView`)
 * holds that same node, so its names are written as the object's own are.
 *
 * @param {Object} frame - A `dataframe` group
 * @returns {Object}
 */
export function frameIndex(frame) {
  const index = frameIndexNode(frame);
  if (textArrayOf(index) === null) throw new AnnDataFormatError('anndata-frame-index', `${frame?.path ?? 'A data frame'} has no index of text to name its rows by.`);
  return index;
}

/**
 * A data frame (`encoding-type: dataframe`) of the columns given, in their
 * order, indexed by `index`: the names of the rows of the axis it is on (a
 * base's `obs/_index`, a gene frame's `var/_index`), so a copy writes the
 * object's own names as its index, as anndata requires of an `obsm` or
 * `varm` data frame. Each column is made on its first access.
 *
 * @param {{path: string, index: Object, columns: Array<[string, () => Object]>, rows?: Object|null}} frame -
 *   `rows`: the two-dimensional array the columns are of, when they are one array's
 * @returns {Object}
 */
export function dataFrameView({ path, index, columns, rows = null }) {
  const names = columns.map(([name]) => name);
  return viewGroup({
    path,
    attrs: { ...encodingAttrs('dataframe'), _index: '_index', 'column-order': names },
    children: new Map([['_index', () => index], ...columns]),
    // A frame presented over one array of its rows carries it: its columns together are read from it (`columnsArray`).
    extra: rows === null ? null : { rowsArray: rows },
  });
}

/**
 * One column of a two-dimensional array as an array of its own: row `r` of
 * it is `[r, j]` of the real one, read with the real one's rows and the one
 * column (`read([[r0, r1], [j, j + 1]])`), so a real array chunked by
 * column too reads only that column's chunks. What a data frame presented
 * over an array of rows is made of (`views/mounted.js`).
 *
 * @param {Object} real - A two-dimensional array node
 * @param {number} j - The column, from 0
 * @param {{path?: string, attrs?: Object}} [options]
 * @returns {Object}
 */
export function columnOf(real, j, { path = joinPath(real.path, String(j)), attrs = encodingAttrs('array') } = {}) {
  if (real.shape.length !== 2 || !Number.isSafeInteger(j) || j < 0 || j >= real.shape[1]) {
    throw new RangeError(`${real.path} has no column ${j}: it is ${real.shape.join(' × ')}.`);
  }
  const rows = real.shape[0];
  const inner = selection => [normalizeSelection([rows], selection, path)[0], [j, j + 1]];
  return Object.freeze({
    kind: 'array',
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze({ ...attrs }),
    attributeType: () => null,
    shape: [rows],
    dtype: real.dtype,
    chunks: Array.isArray(real.chunks) ? [real.chunks[0]] : null,
    partialChunks: real.partialChunks === true,
    fillValue: real.fillValue ?? null,
    storedBytes: (selection, options) => real.storedBytes(inner(selection), options),
    read: (selection, options) => real.read(inner(selection), options),
  });
}

/**
 * The columns of a data frame read together as one two-dimensional array:
 * row `r` of it is row `r` of each column, in the order given (a frame of
 * numbers drawn as a layout, read as a latent space). A frame presented
 * over one array of its rows is read from that array (`rowsArray`, made by
 * `dataFrameView`); otherwise each column asked for is read for the rows
 * asked for, and the rows put together. The element type is the columns'
 * when they share one, else float64 (a 64-bit integer column beside float
 * ones as `Number` gives it).
 *
 * @param {Object} frame - A `dataframe` group, loaded
 * @param {ReadonlyArray<string>} names - Its columns, each a one-dimensional array of numbers
 * @param {{path?: string}} [options]
 * @returns {Object}
 */
export function columnsArray(frame, names, { path = frame.path } = {}) {
  if (frame.rowsArray !== undefined && frame.rowsArray.shape[1] === names.length) return frame.rowsArray;
  const columns = names.map(name => frame.get(name));
  if (columns.length === 0 || columns.some(column => column === null || isGroup(column) || column.shape.length !== 1)) {
    throw new TypeError(`${frame.path} is read as an array only when each of its columns is one array.`);
  }
  const rows = columns[0].shape[0];
  if (columns.some(column => column.shape[0] !== rows)) throw new RangeError(`${frame.path} has columns of different lengths.`);
  const first = columns[0].dtype;
  const dtype = columns.every(column => column.dtype.kind === first.kind && column.dtype.bytes === first.bytes) ? first : numericDtype('float', 8);
  const Values = valueArrayClass(dtype);
  const wide = Values === Float64Array && first.bytes === 8 && first.kind !== 'float';
  const inner = selection => normalizeSelection([rows, columns.length], selection, path);
  return Object.freeze({
    kind: 'array',
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze(encodingAttrs('array')),
    attributeType: () => null,
    shape: [rows, columns.length],
    dtype,
    chunks: Array.isArray(columns[0].chunks) ? [columns[0].chunks[0], 1] : null,
    partialChunks: columns.every(column => column.partialChunks === true),
    fillValue: null,
    async storedBytes(selection, options) {
      const [range, [c0, c1]] = inner(selection);
      const bytes = await Promise.all(columns.slice(c0, c1).map(column => column.storedBytes([range], options)));
      return bytes.some(value => !Number.isFinite(value)) ? null : bytes.reduce((sum, value) => sum + value, 0);
    },
    async read(selection, options) {
      const [[r0, r1], [c0, c1]] = inner(selection);
      const width = c1 - c0;
      const read = await Promise.all(columns.slice(c0, c1).map(column => column.read([[r0, r1]], options)));
      const out = allocateTypedArray(Values, (r1 - r0) * width, path);
      read.forEach((values, j) => {
        const same = !wide && values.constructor === Values;
        for (let r = 0; r < values.length; r++) out[r * width + j] = same ? values[r] : Number(values[r]);
      });
      return out;
    },
  });
}

/** Entries of a sparse matrix read at once by `sparseColumnOf`: a scheduling choice, not a limit on what is read. */
const SPARSE_COLUMN_PIECE = 1 << 22;

/**
 * One column of a sparse matrix (`csr_matrix` or `csc_matrix`, rows the
 * cells) as a dense one-dimensional array: row `r` holds the sum of the
 * row's entries in column `j` (scipy's `toarray()`), 0 where it has none.
 * A read of rows `[r0, r1)` reads, of a CSR matrix, those rows' pointers
 * and entries; of a CSC one, column `j`'s pointers and entries; in pieces
 * of a few million entries, so what it holds while it reads is bounded
 * whatever the matrix; nothing is kept after a read.
 *
 * @param {{format: 'csr'|'csc', shape: number[], indptr: Object, indices: Object, data: Object}} matrix -
 *   Its arrays, checked (`sparse.js` `sparseContract`)
 * @param {number} j - The column, from 0
 * @param {{path: string, attrs?: Object}} options
 * @returns {Object}
 */
export function sparseColumnOf({ format, shape, indptr, indices, data }, j, { path, attrs = encodingAttrs('array') }) {
  const [rows, width] = shape;
  if (!Number.isSafeInteger(j) || j < 0 || j >= width) throw new RangeError(`${path}: the sparse matrix has no column ${j}: it is ${shape.join(' × ')}.`);
  const Values = valueArrayClass(data.dtype);
  /** Add entries `[from, to)` (positions in the matrix's entries) found in column `j` at rows `[r0, r1)`; `rowOf(k)` for a CSR matrix. */
  const gather = async (out, r0, r1, from, to, options, rowOf = null) => {
    for (let start = from; start < to; start += SPARSE_COLUMN_PIECE) {
      const end = Math.min(to, start + SPARSE_COLUMN_PIECE);
      const [index, values] = await Promise.all([indices.read([[start, end]], options), data.read([[start, end]], options)]);
      for (let k = 0; k < end - start; k++) {
        if (rowOf === null) {
          const row = Number(index[k]);
          if (row >= r0 && row < r1) out[row - r0] += values[k];
        } else if (Number(index[k]) === j) {
          out[rowOf(start + k) - r0] += values[k];
        }
      }
    }
  };
  return Object.freeze({
    kind: 'array',
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze({ ...attrs }),
    attributeType: () => null,
    shape: [rows],
    dtype: data.dtype,
    chunks: null,
    partialChunks: false,
    fillValue: 0,
    async storedBytes(_selection, options) {
      const bytes = await Promise.all([indptr, indices, data].map(array => array.storedBytes(null, options)));
      return bytes.some(value => !Number.isFinite(value)) ? null : bytes.reduce((sum, value) => sum + value, 0);
    },
    async read(selection, options) {
      const [[r0, r1]] = normalizeSelection([rows], selection, path);
      const out = allocateTypedArray(Values, r1 - r0, path);
      if (r1 === r0) return out;
      if (format === 'csc') {
        const pointers = await indptr.read([[j, j + 2]], options);
        await gather(out, r0, r1, Number(pointers[0]), Number(pointers[1]), options);
        return out;
      }
      const pointers = await indptr.read([[r0, r1 + 1]], options);
      // The row of each entry, from the pointers (ascending): found by walking them with the entries.
      let row = r0;
      const rowOf = k => {
        while (Number(pointers[row - r0 + 1]) <= k) row++;
        return row;
      };
      await gather(out, r0, r1, Number(pointers[0]), Number(pointers[r1 - r0]), options, rowOf);
      return out;
    },
  });
}

/**
 * An array whose axes after the second hold one entry each (`n × k × 1`) as
 * the `n × k` array it is: the same values in the same order.
 *
 * @param {Object} real - An array node
 * @returns {Object} `real` itself when it has no such axis
 */
export function withoutUnitAxes(real) {
  const extra = real.shape.slice(2);
  if (extra.length === 0 || extra.some(extent => extent !== 1)) return real;
  const shape = real.shape.slice(0, 2);
  const whole = selection => (selection === undefined ? undefined
    : [selection[0] ?? [0, shape[0]], selection[1] ?? [0, shape[1]], ...extra.map(() => [0, 1])]);
  return Object.freeze({
    ...viewArray(real, { shape, read: (selection, options) => real.read(whole(selection), options) }),
    chunks: Array.isArray(real.chunks) ? real.chunks.slice(0, 2) : real.chunks,
    storedBytes: (selection, options) => real.storedBytes(whole(selection), options),
  });
}

/**
 * An AnnData group with each `obsm` array of `n × k × 1` presented as the
 * `n × k` one it is (`withoutUnitAxes`; loompy's column vectors stacked into
 * coordinates leave such a t-SNE), so it is listed, drawn and read as any
 * other. A copy writes the file's own array.
 *
 * @param {Object} root - Its `obsm` loaded to its elements
 * @returns {Object} `root` itself when no array of it has such an axis
 */
export function withFlatObsm(root) {
  const obsm = root.get('obsm');
  if (!isGroup(obsm)) return root;
  const flat = new Map(obsm.keys().filter(key => {
    const node = obsm.get(key);
    return isArrayNode(node) && withoutUnitAxes(node) !== node;
  }).map(key => [key, () => withoutUnitAxes(obsm.get(key))]));
  if (flat.size === 0) return root;
  return groupWith(root, new Map(), { within: new Map([['obsm', () => groupWith(obsm, new Map(), { within: flat })]]) });
}

/**
 * One member of a compound array as an array of its own, read one member at
 * a time (`readField`). An array member (an embedding of a compound `obsm`)
 * is a two-dimensional array of its element type.
 */
export function memberArray(compound, field) {
  const rows = compound.shape[0];
  const width = field.shape.length === 1 ? field.shape[0] : null;
  const shape = width === null ? [rows] : [rows, width];
  const path = joinPath(compound.path, field.name);
  return Object.freeze({
    kind: 'array',
    path,
    name: field.name,
    attrs: Object.freeze({}),
    attributeType: () => null,
    shape,
    dtype: field.dtype,
    chunks: compound.chunks === null ? null : (width === null ? [compound.chunks[0]] : [compound.chunks[0], width]),
    fillValue: null,
    storedBytes: (selection, options) => compound.storedBytes(selection === undefined ? undefined : [selection[0]], options),
    async read(selection, options) {
      const [start, end] = selection?.[0] ?? [0, rows];
      const values = await compound.readField(field.name, [[start, end]], options);
      if (width === null) return values;
      const [first, last] = selection?.[1] ?? [0, width];
      if (first === 0 && last === width) return values;
      const selected = arrayLike(values, (end - start) * (last - first), path);
      for (let row = 0; row < end - start; row++) {
        for (let column = first; column < last; column++) {
          selected[row * (last - first) + column - first] = values[row * width + column];
        }
      }
      return selected;
    },
  });
}

/**
 * A two-dimensional array presented transposed: a Loom `/matrix` (genes ×
 * cells) as AnnData's `X` (cells × genes). A read of `[rows, columns]` reads
 * the real array's `[columns, rows]` and transposes the values; the chunk
 * shape is reported transposed, so a reader plans its strips by the real
 * chunks.
 *
 * @param {Object} real - A two-dimensional array node
 * @param {{path?: string, attrs?: Object}} [options]
 * @returns {Object}
 */
export function transposedArray(real, { path = real.path, attrs = {} } = {}) {
  if (real.shape.length !== 2) throw new TypeError(`${real.path} is not two-dimensional, so it cannot be transposed.`);
  const shape = [real.shape[1], real.shape[0]];
  const realSelection = selection => {
    const [rows, columns] = normalizeSelection(shape, selection, path);
    return { rows, columns, real: [columns, rows] };
  };
  return Object.freeze({
    kind: 'array',
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze({ ...real.attrs, ...attrs }),
    attributeType: name => (Object.hasOwn(attrs, name) ? null : real.attributeType(name)),
    shape,
    dtype: real.dtype,
    chunks: real.chunks === null ? null : [real.chunks[1], real.chunks[0]],
    fillValue: real.fillValue,
    storedBytes: (selection, options) => real.storedBytes(realSelection(selection).real, options),
    async read(selection, options) {
      const { rows, columns, real: inner } = realSelection(selection);
      const values = await real.read(inner, options);
      const nRows = rows[1] - rows[0];
      const nColumns = columns[1] - columns[0];
      if (nRows <= 1 || nColumns <= 1) return values;
      const transposed = arrayLike(values, nRows * nColumns, path);
      for (let column = 0; column < nColumns; column++) {
        const offset = column * nRows;
        for (let row = 0; row < nRows; row++) transposed[row * nColumns + column] = values[offset + row];
      }
      return transposed;
    },
  });
}

/**
 * Rows `[start, start + count)` of an array (its first dimension) as an
 * array of their own: one feature type's rows of a 10x feature list.
 *
 * @param {Object} real
 * @param {{start: number, count: number, path?: string, attrs?: Object}} window
 * @returns {Object}
 */
export function rowWindowArray(real, { start, count, path = real.path, attrs = {} }) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(count) || start < 0 || count < 0 || start + count > real.shape[0]) {
    throw new RangeError(`Rows ${start} to ${start + count} are outside ${real.path}.`);
  }
  const shape = [count, ...real.shape.slice(1)];
  const inner = selection => {
    const pairs = normalizeSelection(shape, selection, path);
    return [[pairs[0][0] + start, pairs[0][1] + start], ...pairs.slice(1)];
  };
  return Object.freeze({
    kind: 'array',
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze({ ...real.attrs, ...attrs }),
    attributeType: name => (Object.hasOwn(attrs, name) ? null : real.attributeType(name)),
    shape,
    dtype: real.dtype,
    chunks: real.chunks,
    partialChunks: real.partialChunks === true,
    fillValue: real.fillValue,
    storedBytes: (selection, options) => real.storedBytes(inner(selection), options),
    read: (selection, options) => real.read(inner(selection), options),
  });
}

/**
 * An array whose values are computed, once, from what other arrays hold:
 * `compute(options)` resolves to every value in row-major order (a typed
 * array or an Array of strings), and a read selects from them. For values a
 * layout stores in another shape and that are small next to a matrix: a
 * graph stored as coordinates, a column placed through a cell map. Nothing
 * is computed until the first read. With `computeRows(options, r0, r1)`, a
 * read of some rows before the whole is computed computes only rows
 * `[r0, r1)`, in the same order.
 *
 * @param {{path: string, dtype: Object, shape: number[], compute: (options: Object) => Promise<ArrayLike<unknown>>,
 *   computeRows?: ((options: Object, r0: number, r1: number) => Promise<ArrayLike<unknown>>)|null,
 *   attrs?: Object, storedBytes?: ((options: Object) => Promise<number|null>)|null, wideIntegers?: boolean}} definition
 * @returns {Object}
 */
export function computedArray({ path, dtype, shape, compute, computeRows = null, attrs = {}, storedBytes = null, wideIntegers = false }) {
  // Computed once, shared by every read asking meanwhile: it stops only
  // once every one of them withdrew (`sharedOnce`).
  const all = sharedOnce(compute);
  return Object.freeze({
    kind: 'array',
    // Integers wider than 16 bits presented as float64 (to hold NaN where a
    // cell has none): read exactly, as the integer column they are
    // (`values.js` `exactIntegersNeedFloat64`).
    wideIntegers,
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze({ ...attrs }),
    attributeType: () => null,
    shape: [...shape],
    dtype,
    chunks: null,
    fillValue: null,
    storedBytes: async (_selection, options) => (storedBytes === null ? null : storedBytes(options)),
    async read(selection, options) {
      const pairs = normalizeSelection(shape, selection, path);
      // Some rows, not computed whole yet: only those rows (a subsample's
      // runs read this way read only the stored rows they hold).
      if (!all.asked() && computeRows !== null && shape.length >= 1 && (pairs[0][0] > 0 || pairs[0][1] < shape[0])) {
        const [r0, r1] = pairs[0];
        const rows = await computeRows(options, r0, r1);
        const width = shape.slice(1).reduce((product, extent) => product * extent, 1);
        if (shape.length === 1 || (pairs[1][0] === 0 && pairs[1][1] === shape[1])) return rows;
        const [, [c0, c1]] = pairs;
        const out = arrayLike(rows, (r1 - r0) * (c1 - c0), path);
        let at = 0;
        for (let row = 0; row < r1 - r0; row++) {
          for (let column = c0; column < c1; column++) out[at++] = rows[row * width + column];
        }
        return out;
      }
      const whole = await all(options);
      if (shape.length === 0) return Array.isArray(whole) || ArrayBuffer.isView(whole) ? whole[0] : whole;
      if (shape.length === 1) {
        return sliceOf(whole, pairs[0][0], pairs[0][1], path);
      }
      const width = shape.slice(1).reduce((product, extent) => product * extent, 1);
      if (shape.length === 2 && pairs[1][0] === 0 && pairs[1][1] === shape[1]) {
        return sliceOf(whole, pairs[0][0] * width, pairs[0][1] * width, path);
      }
      if (shape.length !== 2) throw new RangeError(`${path}: a computed array is read by rows, or rows and columns.`);
      const out = arrayLike(whole, selectionSize(pairs), path);
      const [[r0, r1], [c0, c1]] = pairs;
      let at = 0;
      for (let row = r0; row < r1; row++) {
        for (let column = c0; column < c1; column++) out[at++] = whole[row * width + column];
      }
      return out;
    },
  });
}

/**
 * An array of values held in memory (an attribute a layout stores where
 * AnnData stores an array: a Loom file's global attributes as `uns`).
 *
 * @param {{path: string, dtype: Object, shape: number[], values: unknown, attrs?: Object}} definition
 * @returns {Object}
 */
export function valueArray({ path, dtype, shape, values, attrs = {} }) {
  return computedArray({ path, dtype, shape, attrs, compute: async () => values, storedBytes: async () => 0 });
}

/**
 * What makes an obs column of values in memory: numbers (whole ones as they
 * are, an `Int32Array`), or a categorical.
 *
 * @param {string} name
 * @param {{kind: 'numbers', values: Float64Array|Int32Array}|{kind: 'categorical', codes: Int8Array|Int16Array|Int32Array, categories: string[]}} column
 * @returns {() => Object}
 */
export function obsColumn(name, column) {
  const path = joinPath('/obs', name);
  const array = (at, values) => valueArray({
    path: at, shape: [values.length], values, attrs: encodingAttrs('array'),
    dtype: values instanceof Float64Array ? numericDtype('float', 8) : numericDtype('int', values.BYTES_PER_ELEMENT),
  });
  if (column.kind === 'numbers') return () => array(path, column.values);
  const { codes, categories } = column;
  return () => viewGroup({
    path,
    attrs: { ...encodingAttrs('categorical'), ordered: false },
    children: new Map([
      ['codes', () => array(joinPath(path, 'codes'), codes)],
      ['categories', () => valueArray({
        path: joinPath(path, 'categories'),
        dtype: stringDtype({ variable: true, encoding: 'utf-8' }),
        shape: [categories.length],
        values: categories,
        attrs: encodingAttrs('string-array'),
      })],
    ]),
  });
}

/**
 * What makes an obsm array of values in memory, `width` a cell.
 *
 * @param {string} key
 * @param {Float64Array} values - Row-major
 * @param {number} width
 * @returns {() => Object}
 */
export function obsmArray(key, values, width) {
  return () => valueArray({
    path: joinPath('/obsm', key), dtype: numericDtype('float', 8), shape: [values.length / width, width], values, attrs: encodingAttrs('array'),
  });
}

/**
 * What makes the tissue an object keeps in `uns`, as scanpy keeps its
 * sections: of each its images and its scale factors.
 *
 * @param {Array<{name: string, images: Map<string, () => Object>, scaleFactors: Array<[string, number|number[]]>}>} sections -
 *   `name`: the one it is kept under
 * @returns {Map<string, () => Object>} `uns` entries: `spatial`
 */
export function tissueEntries(sections) {
  const mapping = (at, children) => () => viewGroup({ path: at, attrs: encodingAttrs('dict'), children: new Map(children) });
  const numbers = (path, value) => () => valueArray({
    path, dtype: numericDtype('float', 8), ...(Array.isArray(value) ? { shape: [value.length], values: Float64Array.from(value), attrs: encodingAttrs('array') } : { shape: [], values: [value], attrs: encodingAttrs('numeric-scalar') }),
  });
  return new Map([['spatial', mapping('/uns/spatial', sections.map(({ name, images, scaleFactors }) => {
    // A key of a store holds no slash.
    const key = name.replaceAll('/', '_');
    const path = joinPath('/uns/spatial', key);
    return [key, mapping(path, [
      ['images', mapping(`${path}/images`, images)],
      ['scalefactors', mapping(`${path}/scalefactors`, scaleFactors.map(([factor, value]) => [factor, numbers(`${path}/scalefactors/${factor}`, value)]))],
    ])];
  }))]]);
}

/**
 * A column window of a cells × features sparse matrix: features `[start,
 * start + count)` of the CSR matrix `matrix` as a matrix of their own (one
 * feature type of a 10x file, whose features are stored together). The node
 * is the matrix with its shape narrowed and `columnWindow` naming the real
 * matrix and the window; the expression readers read it through the real
 * matrix (`matrix-access.js`), so every window of one matrix shares its
 * gene index. Its arrays are the real matrix's: a reader that does not know
 * windows must not read them. A window of a matrix whose arrays wait for its
 * row pointers (`cell-subset.js`) says that they do, as the matrix does.
 *
 * @param {Object} matrix - A `csr_matrix` group (cells × features)
 * @param {{start: number, count: number, path: string}} window
 * @returns {Object}
 */
export function columnWindowMatrix(matrix, { start, count, path }) {
  const shape = matrix.attrs.shape;
  return viewGroup({
    path,
    real: matrix,
    attrs: { ...matrix.attrs, shape: [Number(shape[0]), count] },
    ownAttributes: ['shape'],
    children: () => new Map(matrix.keys().map(key => [key, () => matrix.get(key)])),
    extra: {
      columnWindow: Object.freeze({ matrix, start, count }),
      ...(typeof matrix.rowPointersPending === 'function' ? { rowPointersPending: matrix.rowPointersPending, load: matrix.load } : {}),
    },
  });
}
