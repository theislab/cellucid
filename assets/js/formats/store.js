/**
 * The array store: one model of a hierarchical array file, whatever the
 * format it is stored in.
 *
 * An `.h5ad` (HDF5) and an AnnData `.zarr` store hold the same things: groups
 * of named children, arrays with a shape and an element type, and small
 * attributes. `formats/hdf5` and `formats/zarr` each open their format as this
 * model, and everything above them (the AnnData reader) is written once
 * against it. Both packages are tested to give the same answer as the
 * format's reference implementation.
 *
 * ## Nodes
 *
 * A store's tree is read as it is navigated into, a group at a time, and
 * navigation is synchronous over what is read. A group is *loaded* once its
 * children are known: their names and kinds, their attributes and, for an
 * array, its shape, element type and chunks. Opening a store loads its root
 * (and the paths its opener names, `openHdf5(reader, {load})`); anything
 * deeper is loaded by whoever reads it, before navigating to it:
 *
 *     await root.load([{ path: 'obs', depth: 1 }, 'obs/cell_type']);
 *     const codes = root.get('obs/cell_type/codes');
 *
 * `load(paths, {signal, activity})` loads, below the group it is called on,
 * each path (a string, or `{path, depth}`; `''` is the group itself, a `*`
 * part is every child) and the groups on the way to it: the node at the
 * path to `depth` levels (0: only the way, so the node itself is known; 1:
 * its children are known; `Infinity`, the default: its whole subtree), and
 * every group on the way to depth 1. A
 * path that leads nowhere loads nothing more. `load()` alone loads the
 * group's whole subtree. Each object is read once however many loads ask
 * for it at once, a load stops only once every asker has withdrawn
 * (`signal`), and the reads count in the asker's `activity`
 * (`io/activity.js`). A format whose whole tree is described in one place
 * (Zarr consolidated metadata, a listed Zarr store's metadata files read in
 * one batch) is loaded whole at open and resolves every load at once.
 *
 * `keys()`, `get()` and `has()` of a group not loaded throw
 * `StoreNotLoadedError` (a reader that did not load what it reads), never
 * answer as if it were empty; `loaded` says whether a group is. Only array
 * values are read on demand beyond that, with `read()`.
 *
 * - `Group`: `kind: 'group'`, `loaded`, `load(paths, options)`, `keys()`
 *   (child names, sorted by code point), `get(name)` (a child, or a
 *   `/`-separated path below this group; `null` when absent), `has(name)`.
 * - `ArrayNode`: `kind: 'array'`, `shape`, `dtype`, `chunks`, `fillValue`,
 *   `read(selection, options)`, `storedBytes(selection, options)`, and for
 *   compound element types `readField(field, selection, options)`.
 *   `chunks` is the shape of one stored chunk, or `null` when the array is
 *   stored in one piece (any range of it costs only its own bytes).
 *   `partialChunks` is true when a chunk's rows (along the first dimension,
 *   every later one selected whole) are fetched alone, not the whole chunk
 *   (an unfiltered HDF5 chunk; a Zarr chunk stored as its values' bytes in
 *   C order, with no compressor or filter, as a served store answers): a
 *   one-dimensional range then costs only its own bytes, as if the array
 *   were stored in one piece.
 *   `chunkObjects` is true when each chunk is fetched by a request of its
 *   own (a Zarr folder on a web host, unsharded): a run of neighboring
 *   chunks is then as many requests as it has chunks, where elsewhere (one
 *   file, an archive, a shard) a reader fetches it as one range.
 *   `storedBytes` resolves to the number of stored (compressed) bytes a read
 *   of the selection fetches, so a caller can say what a read will cost
 *   before making it, without reading more than the index it already holds:
 *   over an HDF5 version 1 chunk B-tree whose leaves are read as needed, a
 *   chunk whose leaf is not read yet counts the stored size of its leaf's
 *   first chunk (held by the leaf's parent), and over a sharded Zarr v3
 *   array whose shard indexes are not read yet, one more index is read and
 *   the other shards' inner chunks count the mean stored size of the
 *   indexes in hand; the answer is then an estimate (exact for unfiltered
 *   HDF5 chunks). A Zarr folder on a web host, unsharded, knows the size of
 *   no chunk it has not fetched: null, or with `{estimate: true}` every
 *   chunk at the size of one, which its host is asked. With `{toFetch: true}` it counts only the bytes a read
 *   would fetch now: those neither kept in this browser from an earlier
 *   reading of the same version of the file (`data/kept/kept-parts.js`) nor cached
 *   by its byte reader (`ByteReader.bytesToFetch`); a store that cannot
 *   tell counts every byte. What a time estimate prices (the first gene's
 *   read, a progressive opening's first view) is this.
 *   Optional, where a read finds its chunks through an index read as it is
 *   needed (an HDF5 version 1 chunk B-tree, a sharded Zarr v3 array's shard
 *   indexes): `chunkIndexReads(options)` resolves to a function of runs of
 *   chunk bands along the first dimension, `[first, last]`, to `{nodes,
 *   levels, steps}`: the index reads a read of them would make before its
 *   chunks (each once), and the dependent round trips they take with the
 *   reads of each (`steps`, from the first); null when the index is known.
 *   No request beyond what any read of the array makes.
 * - Both: `path` (absolute, `/` for the root), `name`, `attrs`.
 *
 * ## Attributes
 *
 * `attrs` is a frozen plain object of decoded values, the way JSON would hold
 * them: a string, a number (a 64-bit integer outside the safe range is a
 * `BigInt`), a boolean, or an array of those (nested for more than one
 * dimension). HDF5 attributes keep their stored type in `attributeType(name)`
 * (`{dtype, shape}`); a Zarr attribute is JSON and has none (`null`).
 *
 * ## Element types (`Dtype`)
 *
 * `kind` is one of `int`, `uint`, `float`, `bool`, `string`, `compound`,
 * `enum`, `opaque`; `name` the NumPy-style name (`int8` … `uint64`,
 * `float16` … `float64`, `bool`, `string`, `compound`, `enum`, `opaque`);
 * `bytes` the stored size of one element (`null` for variable-length
 * strings); `littleEndian` the stored byte order (`null` where it does not
 * apply). Strings add `variable` and `encoding` (`'utf-8'` or `'ascii'`);
 * compounds add `fields` (`{name, offset, dtype, shape}`, `shape` non-empty
 * for an array member); enums add `base` and `members` (name → number).
 * HDF5's boolean enum (`FALSE = 0`, `TRUE = 1`, as h5py writes NumPy
 * booleans) is `kind: 'bool'`.
 *
 * ## Values
 *
 * `read()` returns the selected elements in row-major order:
 *
 * | kind | value |
 * | --- | --- |
 * | `int`, `uint` | the matching typed array (`Int8Array` … `BigUint64Array`) |
 * | `float` | `Float32Array` (`float16` and `float32`) or `Float64Array` |
 * | `bool` | `Uint8Array` of 0 and 1 |
 * | `enum` | the typed array of its base integer type |
 * | `string` | an `Array` of strings (fixed-length strings end at the first NUL) |
 * | `compound` | an `Array` of row arrays, one value per field (see `readField`) |
 * | `opaque` | a `Uint8Array` of the raw elements |
 *
 * `readField(field, selection)` reads one member of a compound array as its
 * own values (the value of the member's type, as above). The selection covers
 * the compound array's own dimensions. For an array member (`shape` non-empty,
 * e.g. an embedding of 3 numbers per row), each element's member values
 * follow one another: a member of shape `[3]` read for 10 rows is 30 values,
 * row-major.
 *
 * A value returned by `read()` or `readField()` belongs to the caller: it is
 * never a view of a cache or of another result, so the caller may keep,
 * change or transfer it (to another thread) freely.
 *
 * Values are always in host (little-endian) order, whatever the stored order.
 * A scalar array (`shape: []`) reads as the single value, not an array.
 * Elements never written read as the array's fill value.
 *
 * ## Selections
 *
 * A selection has one `[start, stop]` pair per dimension (half-open, step 1);
 * dimensions left out are read whole; `undefined` reads everything. Reading
 * touches only the chunks the selection intersects, fetching them in
 * parallel and decoding each once.
 *
 * ## Rows read by runs
 *
 * An array whose values a share of its rows can read for less than every
 * row has `readRows(runs, options)`: the rows `[runs.starts[r],
 * runs.ends[r])` (`runs.count` runs, ascending by start), one run after
 * another, each value what `read()` returns for it. Two arrays have it:
 *
 * - **A one-dimensional array of variable-length elements** (strings). It
 *   reads what those rows need and decodes those rows alone: an HDF5 array
 *   the stored references of the chunks they touch and then the global heap
 *   objects of those rows only (a heap is as large as its column), a Zarr
 *   array the chunks they touch, each item of them decoded only when a row
 *   asked for it is copied out. What it holds meanwhile is a window of
 *   chunks and what the rows asked for, never every row's value
 *   (`views/cell-subset.js` reads a subsample's kept rows of such a column
 *   through it). `options.chunks`, when given, may keep what is decoded
 *   whole per chunk for the next read of other rows of it (a Zarr chunk's
 *   items as stored; an HDF5 column keeps nothing, its references being a
 *   fraction of the heap a later read reads anyway): `get(key, decode,
 *   options)`, as `data/anndata/decoded-chunks.js` keeps decoded chunks.
 * - **An array of numbers or booleans decoded a chunk at a time** (`chunks`
 *   set, `partialChunks` false: a compressed or filtered chunk is decoded
 *   whole whatever part of it a read asks for). The value is the typed
 *   array `read()` returns, the rows' values row-major; `options.columns`
 *   (`[start, stop]`, of an array of two dimensions or more) reads those
 *   of the second dimension, every later one whole. Each chunk the rows lie
 *   in is fetched and decoded once, its rows copied out as it is decoded
 *   and the chunk let go: what the read holds is the rows asked for and the
 *   chunks being decoded, never the rows between them nor a chunk past its
 *   copy. A chunk is not kept in the store's cache (a read by runs asks for
 *   each chunk once; one already cached is read from there). An array read
 *   byte by byte has none: a range of its rows costs its own bytes, so
 *   `read()` of each run holds only those rows.
 *
 * `rowRunsTotal` checks `runs` and counts their rows, and `rowRunBands`
 * cuts them where chunks along the first dimension end: the one reading of
 * runs both stores share.
 *
 * @module formats/store
 */

import { ContractError } from '../utils/errors.js';

/**
 * @typedef {Object} Dtype
 * @property {'int'|'uint'|'float'|'bool'|'string'|'compound'|'enum'|'opaque'} kind
 * @property {string} name
 * @property {number|null} bytes
 * @property {boolean|null} littleEndian
 * @property {boolean} [variable]
 * @property {'utf-8'|'ascii'} [encoding]
 * @property {ReadonlyArray<{name: string, offset: number, dtype: Dtype, shape: ReadonlyArray<number>}>} [fields]
 * @property {Dtype} [base]
 * @property {Readonly<Record<string, number>>} [members]
 */

/**
 * @typedef {ReadonlyArray<readonly [number, number]>} Selection
 */

/**
 * @typedef {Object} ReadOptions
 * @property {AbortSignal|null} [signal]
 */

/**
 * @typedef {Object} StoreNode
 * @property {'group'|'array'} kind
 * @property {string} path
 * @property {string} name
 * @property {Readonly<Record<string, unknown>>} attrs
 * @property {(name: string) => ({dtype: Dtype, shape: ReadonlyArray<number>}|null)} attributeType
 */

/**
 * @typedef {StoreNode & {
 *   kind: 'group',
 *   loaded: boolean,
 *   load: (paths?: ReadonlyArray<string|{path: string, depth?: number}>, options?: {signal?: AbortSignal|null, activity?: Object|null}) => Promise<void>,
 *   keys: () => string[],
 *   get: (name: string) => any,
 *   has: (name: string) => boolean,
 *   zarrFormat?: number,
 *   rowPointersPending?: () => boolean,
 *   rowPointers?: () => any,
 *   storedData?: () => any,
 *   columnWindow?: {matrix: StoreGroup, start: number, count: number}
 * }} StoreGroup
 * A group of the store. `get` answers a child node by its kind (a group, an
 * array or null), which only the caller's path says. The optional members
 * are those of particular groups: `zarrFormat` of a Zarr store's root; the
 * three pointer members of a sparse matrix read for chosen rows, whose
 * `indptr` is made from them (`views/cell-subset.js`); `columnWindow` of a
 * column window of a matrix (`views/view-nodes.js`).
 */

/** Element type names by kind and size in bytes. */
const INTEGER_NAMES = Object.freeze({
  int: Object.freeze({ 1: 'int8', 2: 'int16', 4: 'int32', 8: 'int64' }),
  uint: Object.freeze({ 1: 'uint8', 2: 'uint16', 4: 'uint32', 8: 'uint64' }),
});
const FLOAT_NAMES = Object.freeze({ 2: 'float16', 4: 'float32', 8: 'float64' });

const INTEGER_ARRAYS = Object.freeze({
  int: Object.freeze({ 1: Int8Array, 2: Int16Array, 4: Int32Array, 8: BigInt64Array }),
  uint: Object.freeze({ 1: Uint8Array, 2: Uint16Array, 4: Uint32Array, 8: BigUint64Array }),
});

/**
 * A numeric element type.
 *
 * @param {'int'|'uint'|'float'} kind
 * @param {number} bytes
 * @param {boolean} [littleEndian]
 * @returns {Dtype}
 */
export function numericDtype(kind, bytes, littleEndian = true) {
  const name = kind === 'float' ? FLOAT_NAMES[bytes] : INTEGER_NAMES[kind]?.[bytes];
  if (name === undefined) {
    throw new ContractError('store-element-type', `There is no ${bytes}-byte ${kind} element type.`);
  }
  return Object.freeze({ kind, name, bytes, littleEndian: bytes === 1 ? null : littleEndian });
}

/** The boolean element type (one byte, 0 or 1). */
export const BOOL_DTYPE = Object.freeze({ kind: 'bool', name: 'bool', bytes: 1, littleEndian: null });

/**
 * A string element type.
 *
 * @param {{variable: boolean, encoding: 'utf-8'|'ascii', bytes?: number|null}} options
 * @returns {Dtype}
 */
export function stringDtype({ variable, encoding, bytes = null }) {
  if (encoding !== 'utf-8' && encoding !== 'ascii') {
    throw new ContractError('store-string-encoding', `Unknown string encoding '${encoding}'.`);
  }
  if (!variable && (!Number.isSafeInteger(bytes) || bytes < 0)) {
    throw new ContractError('store-string-size', 'A fixed-length string type needs its size in bytes.');
  }
  return Object.freeze({
    kind: 'string',
    name: 'string',
    bytes: variable ? null : bytes,
    littleEndian: null,
    variable,
    encoding,
  });
}

/**
 * The typed array class that holds values of a numeric, boolean or enum type.
 *
 * @param {Dtype} dtype
 * @returns {Int8ArrayConstructor|Uint8ArrayConstructor|Int16ArrayConstructor|Uint16ArrayConstructor|Int32ArrayConstructor|Uint32ArrayConstructor|BigInt64ArrayConstructor|BigUint64ArrayConstructor|Float32ArrayConstructor|Float64ArrayConstructor}
 */
export function valueArrayClass(dtype) {
  if (dtype.kind === 'bool') return Uint8Array;
  if (dtype.kind === 'enum') return valueArrayClass(dtype.base);
  if (dtype.kind === 'float') return dtype.bytes === 8 ? Float64Array : Float32Array;
  const constructor = INTEGER_ARRAYS[dtype.kind]?.[dtype.bytes];
  if (constructor === undefined) {
    throw new ContractError('store-typed-array', `Values of a ${dtype.name} type are not held in a typed array.`);
  }
  return constructor;
}

/** The kinds of element whose values are a typed array (`Values`): numbers, booleans and enums. */
const TYPED_VALUE_KINDS = new Set(['int', 'uint', 'float', 'bool', 'enum']);

/**
 * Whether `read()` returns an array of elements of `dtype` as a typed array
 * (`Values`): numbers, booleans or enums, one value an element.
 *
 * @param {Dtype} dtype
 * @returns {boolean}
 */
export function readsAsTypedArray(dtype) {
  return TYPED_VALUE_KINDS.has(dtype.kind);
}

/**
 * The selection `selection` of an array of `shape`, as one `[start, stop]`
 * per dimension: missing dimensions are whole, and every pair is checked.
 *
 * @param {ReadonlyArray<number>} shape
 * @param {Selection|undefined|null} selection
 * @param {string} label - What is read, for messages
 * @returns {Array<[number, number]>}
 */
export function normalizeSelection(shape, selection, label) {
  if (selection === undefined || selection === null) {
    return shape.map(extent => [0, extent]);
  }
  if (!Array.isArray(selection) || selection.length > shape.length) {
    throw Object.assign(new RangeError(`${label}: a selection needs at most one [start, stop] per dimension (${shape.length}).`), { code: 'store-selection-rank' });
  }
  return shape.map((extent, axis) => {
    const pair = selection[axis];
    if (pair === undefined || pair === null) return [0, extent];
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw Object.assign(new RangeError(`${label}: dimension ${axis} needs a [start, stop] pair.`), { code: 'store-selection-pair' });
    }
    const [start, stop] = pair.map(Number);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(stop) || start < 0 || stop < start || stop > extent) {
      throw Object.assign(new RangeError(`${label}: [${pair[0]}, ${pair[1]}] is outside dimension ${axis} of length ${extent}.`), { code: 'store-selection-outside' });
    }
    return [start, stop];
  });
}

/** The number of elements a normalized selection holds. */
export function selectionSize(selection) {
  let count = 1;
  for (const [start, stop] of selection) count *= stop - start;
  return count;
}

/**
 * Split an absolute or relative `/`-separated path into its parts, refusing
 * empty, `.` and `..` parts.
 *
 * @param {string} path
 * @returns {string[]}
 */
export function pathParts(path) {
  if (typeof path !== 'string') throw new ContractError('store-path', 'A store path must be a string.');
  const parts = path.split('/').filter(part => part !== '');
  for (const part of parts) {
    if (part === '.' || part === '..') {
      throw Object.assign(new RangeError(`Store paths do not use '${part}': ${path}`), { code: 'store-path-part' });
    }
  }
  return parts;
}

/** Compare two names by code point, the order `keys()` lists children in. */
export function compareNames(left, right) {
  const a = [...left];
  const b = [...right];
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const difference = a[i].codePointAt(0) - b[i].codePointAt(0);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

/**
 * Whether `value` is a store group.
 *
 * @param {any} value - Any value, read without assuming its shape
 * @returns {value is StoreGroup}
 */
export function isGroup(value) {
  return value !== null && typeof value === 'object' && value.kind === 'group' &&
    typeof value.keys === 'function' && typeof value.get === 'function';
}

/**
 * A group navigated before it was loaded (`Group.load`): the reader skipped
 * loading what it reads. Never an answer about the file.
 */
export class StoreNotLoadedError extends Error {
  /** @param {string} path - The group's path */
  constructor(path) {
    super(`${path} was navigated before it was loaded: load it first (formats/store.js, Group.load).`);
    this.name = 'StoreNotLoadedError';
    this.path = path;
  }
}

/**
 * @typedef {{parts: string[], depth: number}} LoadSpec
 * A path below a group (its parts; `*` is every child) and the depth to load
 * the node there to (`Group.load`).
 */

/**
 * The paths a `load(paths)` names, checked: each a string (its whole
 * subtree) or `{path, depth}` (`depth` 0 loads only the way to the node, so
 * the node itself is known; 1 its children; `Infinity` everything below).
 *
 * @param {ReadonlyArray<string|{path: string, depth?: number}>} paths
 * @returns {LoadSpec[]}
 */
export function loadSpecsOf(paths) {
  if (!Array.isArray(paths)) throw new ContractError('store-load-paths', 'A store load names its paths in an array.');
  return paths.map(entry => {
    const { path, depth = Infinity } = typeof entry === 'string' ? { path: entry } : (entry ?? {});
    if (depth !== Infinity && (!Number.isSafeInteger(depth) || depth < 0)) {
      throw Object.assign(new RangeError(`A store load's depth is a whole number or Infinity, not ${depth}.`), { code: 'store-load-depth' });
    }
    return { parts: pathParts(path), depth };
  });
}

/**
 * Load `specs` below `group` (`Group.load`) for a group whose own loading is
 * `loadOwn(depth, options)` and whose children are its own nodes: the walk of
 * a group that presents other groups (a layout view, `views/view-nodes.js`).
 * The group is loaded first (to the deepest depth asked of it, and to 1 when
 * a path goes below it), then each child a path or the depth reaches, all at
 * once. A path into an array, or one that leads nowhere, ends there.
 *
 * @param {Object} group
 * @param {LoadSpec[]} specs
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} options
 * @param {(depth: number, options: Object) => Promise<void>} loadOwn
 * @returns {Promise<void>}
 */
export async function loadBelow(group, specs, options, loadOwn) {
  let own = 0;
  const deeper = [];
  for (const spec of specs) {
    if (spec.parts.length === 0) own = Math.max(own, spec.depth);
    else deeper.push(spec);
  }
  if (deeper.length > 0) own = Math.max(own, 1);
  if (own === 0) return;
  await loadOwn(own, options);
  const byChild = new Map();
  const add = (name, spec) => {
    if (!byChild.has(name)) byChild.set(name, []);
    byChild.get(name).push(spec);
  };
  if (own > 1) for (const name of group.keys()) add(name, { path: '', depth: own - 1 });
  for (const { parts: [first, ...rest], depth } of deeper) {
    for (const name of first === '*' ? group.keys() : [first]) add(name, { path: rest.join('/'), depth });
  }
  await Promise.all([...byChild].map(([name, paths]) => {
    const node = group.get(name);
    return isGroup(node) ? node.load(paths, options) : null;
  }));
}

/** Whether `value` is a store array. */
export function isArrayNode(value) {
  return value !== null && typeof value === 'object' && value.kind === 'array' &&
    Array.isArray(value.shape) && typeof value.read === 'function';
}

/**
 * The rows `runs` names (`readRows`), checked: each run `[starts[r],
 * ends[r])` within an array of `n` rows, ascending by start.
 *
 * @param {{count: number, starts: ArrayLike<number>, ends: ArrayLike<number>}} runs
 * @param {number} n - The array's rows
 * @param {string} label - What is read, for messages
 * @returns {number} How many rows they hold
 */
export function rowRunsTotal(runs, n, label) {
  let total = 0;
  for (let r = 0; r < runs.count; r++) {
    const start = runs.starts[r];
    const end = runs.ends[r];
    if (!(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start <= end && end <= n) ||
        (r > 0 && start < runs.starts[r - 1])) {
      throw Object.assign(new RangeError(`${label}: rows ${start} to ${end} are not ascending rows of its ${n}.`), { code: 'store-rows-ascending' });
    }
    total += end - start;
  }
  return total;
}

/**
 * The rows `runs` names (checked, `rowRunsTotal`) by the band of
 * `bandRows` rows along the first dimension each lies in (a chunk's rows),
 * in order: `{band, pieces, at}`, the band's rows `[pieces[p],
 * pieces[p + 1])` (`p` even), the first of them output row `at` of the
 * read. A band two runs share is one entry.
 *
 * @param {{count: number, starts: ArrayLike<number>, ends: ArrayLike<number>}} runs
 * @param {number} bandRows
 * @returns {Array<{band: number, pieces: number[], at: number}>}
 */
export function rowRunBands(runs, bandRows) {
  const bands = [];
  let at = 0;
  for (let r = 0; r < runs.count; r++) {
    for (let start = runs.starts[r]; start < runs.ends[r];) {
      const band = Math.floor(start / bandRows);
      const end = Math.min(runs.ends[r], (band + 1) * bandRows);
      const last = bands.length > 0 ? bands[bands.length - 1] : null;
      if (last !== null && last.band === band) last.pieces.push(start, end);
      else bands.push({ band, pieces: [start, end], at });
      at += end - start;
      start = end;
    }
  }
  return bands;
}

/**
 * How one row of a box is copied in a read by runs (`readRows`): the box's
 * later dimensions `extents`, read with `sourceStrides` and written with
 * `targetStrides` (in elements, each `unit` items of the arrays copied), as
 * `[source, target, length]` triples of items from the row's first
 * element, neighbors in both joined. Made once a chunk, it serves every row
 * of it (`copyRowsByRuns`).
 *
 * @param {ReadonlyArray<number>} extents
 * @param {ReadonlyArray<number>} sourceStrides
 * @param {ReadonlyArray<number>} targetStrides
 * @param {number} unit
 * @returns {number[]}
 */
export function rowCopyRuns(extents, sourceStrides, targetStrides, unit) {
  const runs = [];
  const rank = extents.length;
  if (extents.some(extent => extent === 0)) return runs;
  const index = new Array(rank).fill(0);
  let source = 0;
  let target = 0;
  for (;;) {
    const last = runs.length - 3;
    if (last >= 0 && runs[last] + runs[last + 2] === source * unit && runs[last + 1] + runs[last + 2] === target * unit) runs[last + 2] += unit;
    else runs.push(source * unit, target * unit, unit);
    let axis = rank - 1;
    for (; axis >= 0; axis--) {
      index[axis]++;
      source += sourceStrides[axis];
      target += targetStrides[axis];
      if (index[axis] < extents[axis]) break;
      source -= extents[axis] * sourceStrides[axis];
      target -= extents[axis] * targetStrides[axis];
      index[axis] = 0;
    }
    if (axis < 0) return runs;
  }
}

/**
 * Copy `rows` rows from `source` into `target` by one row's `runs`
 * (`rowCopyRuns`): row `i` read from item `sourceAt + i * sourceRow` and
 * written from item `targetAt + i * targetRow`. Rows whole and adjacent in
 * both are one copy.
 *
 * @param {any} source - A typed array
 * @param {number} sourceAt
 * @param {number} sourceRow
 * @param {any} target - A typed array of the same kind
 * @param {number} targetAt
 * @param {number} targetRow
 * @param {number} rows
 * @param {ReadonlyArray<number>} runs
 */
export function copyRowsByRuns(source, sourceAt, sourceRow, target, targetAt, targetRow, rows, runs) {
  if (runs.length === 3 && runs[0] === 0 && runs[1] === 0 && runs[2] === sourceRow && sourceRow === targetRow) {
    target.set(source.subarray(sourceAt, sourceAt + rows * sourceRow), targetAt);
    return;
  }
  for (let i = 0; i < rows; i++, sourceAt += sourceRow, targetAt += targetRow) {
    for (let r = 0; r < runs.length; r += 3) {
      const from = sourceAt + runs[r];
      const to = targetAt + runs[r + 1];
      const length = runs[r + 2];
      // A short run is cheaper copied item by item than through a view of it.
      if (length > 16) target.set(source.subarray(from, from + length), to);
      else for (let k = 0; k < length; k++) target[to + k] = source[from + k];
    }
  }
}
