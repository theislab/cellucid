/**
 * A graph of groups as a file or a computation records it (PAGA,
 * `uns['paga']`), checked and turned into the edges that draw it: one rule
 * for every reader of one (the PAGA overlay, the UMAP start that lays the
 * groups out, an agent's read, the apply's check that its groups still
 * hold).
 *
 * What scanpy's `tl.paga` writes: `connectivities`, a symmetric sparse
 * matrix of the groups' connection strengths (`w` in [0, 1]);
 * `connectivities_tree`, the strongest spanning tree, each edge stored once
 * in whichever of its two rows the tree found it; `groups`, the obs column
 * whose categories, in order, are the rows. `sc.pl.paga` adds `pos`, one
 * row a group (2 or 3 numbers); scVelo's (and `tl.paga(use_rna_velocity=
 * True)`'s) `transitions_confidence` is directed, entry `[i, j]` a
 * transition from group `j` to group `i` (scanpy's convention for a
 * stochastic matrix, and the arrow `sc.pl.paga` draws). Members of other
 * names are passed over.
 *
 * Which `uns` records are such a graph is told by their shape, never by
 * their name (`isAbstraction`): a record with a sparse `connectivities` and
 * a text `groups`. Its other rules (`abstractionProblem`) are said once
 * over what a record's metadata shows, so a listing that reads no value
 * (`reader/compute-reads.js` `listAbstractions`) and a decoding of the
 * values (`pagaRecord`) judge a record alike.
 *
 * Edges are lists, never a dense matrix, so no number of groups is refused:
 * the connectivities' upper triangle (`a < b`, `w > 0`), checked by the one
 * check of a neighbor graph (`data/connectivity-edges.js`: exact symmetry,
 * finite non-negative weights, no repeated entry); the tree's edges, each
 * pair once with its smaller group first; the transitions as directed edges
 * ordered by their source. A group's edge to itself is no edge to draw and
 * is left out, as a stored zero is. Weights are float32, as drawn.
 *
 * Whether a record is by the groups a column holds now is `pagaAligned`:
 * the same count of categories for a stored record, the same categories in
 * order for a computed one, which records the categories it ran on.
 *
 * A record's defect is the file's, said as a `problem` in words, never
 * thrown: the dataset stays usable and the record is listed with why it is
 * not drawn.
 *
 * A step of Compute reads a record as parts (a UMAP's PAGA start): what it
 * is read as and how large it is are `ABSTRACTION_PARTS`, which the
 * structure of a graph of groups names.
 *
 * Pure: no store, no reader of its own; importable in Node, a worker and
 * the page.
 *
 * @module data/anndata/paga-record
 */

import { symmetricCsrFromLines } from '../connectivity-edges.js';
import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray, isTypedArray } from '../../utils/large-arrays.js';

/** The members of a group graph's record the app reads, by scanpy's names. */
export const ABSTRACTION_MEMBERS = Object.freeze({
  connectivities: 'connectivities',
  tree: 'connectivities_tree',
  transitions: 'transitions_confidence',
  groups: 'groups',
  pos: 'pos',
});

/**
 * What a record of a group graph shows of itself without its values: the
 * text of `groups` (null when it holds none), and the format and shape of
 * each matrix and of `pos` (null for a member it does not hold; `format`
 * null for a member that is no sparse matrix).
 *
 * @typedef {{
 *   groups: string|null,
 *   connectivities: {format: 'csr'|'csc'|null, shape: number[]}|null,
 *   tree: {format: 'csr'|'csc'|null, shape: number[]}|null,
 *   transitions: {format: 'csr'|'csc'|null, shape: number[]}|null,
 *   pos: {shape: number[]}|null
 * }} AbstractionShape
 */

/** Undirected edges: `a[e] < b[e]`, ordered by `a` then `b`. @typedef {{a: Uint32Array, b: Uint32Array, w: Float32Array}} GroupEdges */

/** Directed edges, ordered by `from` then `to`. @typedef {{from: Uint32Array, to: Uint32Array, w: Float32Array}} GroupTransitions */

/**
 * A graph of groups, checked.
 *
 * @typedef {Object} PagaRecord
 * @property {string} key - Its `uns` key
 * @property {string} groups - The obs column its rows are the categories of
 * @property {number} n - Its groups
 * @property {GroupEdges} connectivities
 * @property {GroupEdges|null} tree
 * @property {GroupTransitions|null} transitions
 * @property {{values: Float64Array, dimensions: 2|3}|null} pos - Row-major, one row a group
 */

/** How a member of a record is named in words: `uns['paga']['connectivities']`. */
const memberName = (key, member) => `uns['${key}']['${member}']`;

/**
 * Whether a record's shape is a graph of groups: a sparse `connectivities`
 * and a text `groups`. What makes an `uns` record one, whatever its key.
 *
 * @param {AbstractionShape} shape
 * @returns {boolean}
 */
export function isAbstraction(shape) {
  return shape.groups !== null && shape.connectivities !== null && shape.connectivities.format !== null;
}

/**
 * Why a graph of groups cannot be drawn, from its shape alone; null when its
 * shape is sound: square connectivities of at least one group, a tree and
 * transitions of the same shape, `pos` one row a group of 2 or 3 numbers.
 *
 * @param {AbstractionShape} shape
 * @param {string} key - Its `uns` key
 * @returns {string|null}
 */
export function abstractionProblem(shape, key) {
  if (!isAbstraction(shape)) return `uns['${key}'] is no graph of groups: it holds no sparse connectivities beside the name of its groups.`;
  if (shape.groups === '') return `${memberName(key, ABSTRACTION_MEMBERS.groups)} names no obs column.`;
  const [rows, columns] = shape.connectivities.shape;
  if (shape.connectivities.shape.length !== 2 || rows !== columns || !(rows >= 1)) {
    return `${memberName(key, ABSTRACTION_MEMBERS.connectivities)} is ${shape.connectivities.shape.join(' × ')}, not one row and one column a group.`;
  }
  for (const member of /** @type {const} */ (['tree', 'transitions'])) {
    const held = shape[member];
    if (held === null) continue;
    if (held.format === null) return `${memberName(key, ABSTRACTION_MEMBERS[member])} is no sparse matrix.`;
    if (held.shape.length !== 2 || held.shape[0] !== rows || held.shape[1] !== rows) {
      return `${memberName(key, ABSTRACTION_MEMBERS[member])} is ${held.shape.join(' × ')}; the connectivities are ${rows} × ${rows}.`;
    }
  }
  if (shape.pos !== null) {
    const [places, dimensions] = shape.pos.shape;
    if (shape.pos.shape.length !== 2 || places !== rows || (dimensions !== 2 && dimensions !== 3)) {
      return `${memberName(key, ABSTRACTION_MEMBERS.pos)} is ${shape.pos.shape.join(' × ')}, not one place a group in 2 or 3 dimensions.`;
    }
  }
  return null;
}

/** A sparse leaf of `readUns` (`{$sparse: {format, shape, indptr, indices, data}}`), else null. */
function sparseLeaf(value) {
  const held = value !== null && typeof value === 'object' ? value.$sparse : undefined;
  return held !== null && typeof held === 'object' && (held.format === 'csr' || held.format === 'csc') ? held : null;
}

/** What a member read by `readUns` shows of its shape (`AbstractionShape`). */
function matrixShape(value) {
  if (value === undefined) return null;
  const held = sparseLeaf(value);
  if (held !== null) return { format: held.format, shape: [...held.shape] };
  return { format: null, shape: Array.isArray(value?.shape) ? [...value.shape] : [] };
}

/**
 * What a record read by `readUns` shows of its shape: the shape a listing
 * judges from the record's metadata, here from its values.
 *
 * @param {Object} value
 * @returns {AbstractionShape}
 */
function shapeOfValue(value) {
  const groups = value[ABSTRACTION_MEMBERS.groups];
  const pos = value[ABSTRACTION_MEMBERS.pos];
  return {
    groups: typeof groups === 'string' ? groups : null,
    connectivities: matrixShape(value[ABSTRACTION_MEMBERS.connectivities]),
    tree: matrixShape(value[ABSTRACTION_MEMBERS.tree]),
    transitions: matrixShape(value[ABSTRACTION_MEMBERS.transitions]),
    pos: pos === undefined ? null : { shape: Array.isArray(pos?.shape) ? [...pos.shape] : isTypedArray(pos) ? [pos.length] : [] },
  };
}

/** A weight of a record, checked: finite and not negative. */
function requireWeight(weight, label) {
  if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`${label} holds the weight ${weight}; a weight is a finite number of at least 0.`);
}

/**
 * The stored entries of a sparse matrix of `n` × `n` as (row, column,
 * weight), each checked (inside the groups, a finite weight of at least 0,
 * no coordinate twice), a group's entry to itself and a stored zero left
 * out, ordered by row then column.
 *
 * @param {{format: 'csr'|'csc', indptr: ArrayLike<number>, indices: ArrayLike<number>, data: ArrayLike<number>}} matrix
 * @param {number} n
 * @param {string} label
 * @returns {Array<[number, number, number]>}
 */
function entriesOf({ format, indptr, indices, data }, n, label) {
  /** @type {Array<[number, number, number]>} */
  const entries = [];
  const seen = new Set();
  for (let line = 0; line < n; line++) {
    const from = Number(indptr[line]);
    const to = Number(indptr[line + 1]);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > indices.length) {
      throw new RangeError(`${label}'s pointers do not mark its entries.`);
    }
    for (let at = from; at < to; at++) {
      const minor = Number(indices[at]);
      if (!Number.isSafeInteger(minor) || minor < 0 || minor >= n) throw new RangeError(`${label} names the group ${minor} of ${n}.`);
      const [row, column] = format === 'csr' ? [line, minor] : [minor, line];
      const coordinate = row * n + column;
      if (seen.has(coordinate)) throw new RangeError(`${label} holds the entry [${row}, ${column}] twice.`);
      seen.add(coordinate);
      const weight = Number(data[at]);
      requireWeight(weight, label);
      if (row !== column && weight > 0) entries.push([row, column, weight]);
    }
  }
  return entries.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

/**
 * The upper triangle of a symmetric matrix of groups (`a < b`, `w > 0`),
 * through the one check of a neighbor graph: exact symmetry of what it
 * stores and of its weights, finite weights of at least 0, no entry twice.
 */
async function upperTriangle(matrix, n) {
  const nnz = matrix.indices.length;
  const rows = {
    indptr: allocateTypedArray(Int32Array, n + 1, 'A graph of groups\' row pointers'),
    indices: allocateTypedArray(Int32Array, nnz, 'A graph of groups\' entries'),
    data: allocateTypedArray(Float32Array, nnz, 'A graph of groups\' weights'),
  };
  const into = name => (offset, values) => { rows[name].set(values, offset); };
  // A record is a few groups: its matrix is one slab of lines, checked in one walk.
  const lines = {
    nnz,
    float32: matrix.data instanceof Float32Array,
    slabs: [{ start: 0, end: n, pointers: Array.from(matrix.indptr, Number), indices: matrix.indices, data: matrix.data }],
  };
  await symmetricCsrFromLines(lines, n, { indptr: into('indptr'), indices: into('indices'), data: into('data') }, {
    entriesMost: nnz, pieceElements: n + 1, pause: async () => {},
  });
  const a = [];
  const b = [];
  const w = [];
  for (let row = 0; row < n; row++) {
    for (let at = rows.indptr[row]; at < rows.indptr[row + 1]; at++) {
      if (rows.indices[at] <= row) continue;
      a.push(row);
      b.push(rows.indices[at]);
      w.push(rows.data[at]);
    }
  }
  return { a: Uint32Array.from(a), b: Uint32Array.from(b), w: Float32Array.from(w) };
}

/** The tree's edges: each stored pair once, its smaller group first; a pair stored both ways holds one weight. */
function treeEdges(matrix, n, label) {
  const pairs = new Map();
  for (const [row, column, weight] of entriesOf(matrix, n, label)) {
    const a = Math.min(row, column);
    const b = Math.max(row, column);
    const pair = a * n + b;
    const weight32 = Math.fround(weight);
    if (pairs.has(pair) && pairs.get(pair).w !== weight32) throw new RangeError(`${label} holds the edge of groups ${a} and ${b} twice, with two weights.`);
    pairs.set(pair, { a, b, w: weight32 });
  }
  const edges = [...pairs.values()].sort((x, y) => x.a - y.a || x.b - y.b);
  return { a: Uint32Array.from(edges, edge => edge.a), b: Uint32Array.from(edges, edge => edge.b), w: Float32Array.from(edges, edge => edge.w) };
}

/** The transitions as directed edges: entry `[i, j]` is from `j` to `i`, ordered by the source. */
function transitionEdges(matrix, n, label) {
  const edges = entriesOf(matrix, n, label).map(([to, from, w]) => ({ from, to, w })).sort((x, y) => x.from - y.from || x.to - y.to);
  return { from: Uint32Array.from(edges, edge => edge.from), to: Uint32Array.from(edges, edge => edge.to), w: Float32Array.from(edges, edge => edge.w) };
}

/** `pos` as numbers, row-major, each finite. */
function placesOf(pos, n, dimensions, label) {
  const values = Float64Array.from(pos.$array ?? [], Number);
  if (values.length !== n * dimensions) {
    throw new RangeError(`${label} holds ${formatCountOf(values.length, 'number')} for ${formatCountOf(n, 'group')} in ${formatCountOf(dimensions, 'dimension')}.`);
  }
  if (!values.every(Number.isFinite)) throw new RangeError(`${label} holds a place that is not a finite number.`);
  return { values, dimensions: /** @type {2|3} */ (dimensions) };
}

/**
 * A record of `uns` as `readUns` reads it (`reader/compute-reads.js`: text,
 * `{$sparse}` and `{$array, shape}` leaves), checked and turned into the
 * edges that draw it; `{key, groups, problem}` when it is no graph of
 * groups or one that cannot be drawn (its groups' name, when it says one).
 *
 * @param {unknown} value
 * @param {{key: string}} options - Its `uns` key, which its words name
 * @returns {Promise<PagaRecord|{key: string, groups: string|null, problem: string}>}
 */
export async function pagaRecord(value, { key }) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || '$sparse' in value || '$array' in value || '$unread' in value) {
    return { key, groups: null, problem: `uns['${key}'] is no record of a graph of groups.` };
  }
  const record = /** @type {Record<string, any>} */ (value);
  const shape = shapeOfValue(record);
  const problem = abstractionProblem(shape, key);
  if (problem !== null) return { key, groups: shape.groups, problem };
  const groups = /** @type {string} */ (shape.groups);
  const n = shape.connectivities.shape[0];
  try {
    const name = member => memberName(key, ABSTRACTION_MEMBERS[member]);
    const connectivities = await upperTriangle(sparseLeaf(record[ABSTRACTION_MEMBERS.connectivities]), n).catch(error => {
      throw new RangeError(`${name('connectivities')} cannot be drawn: ${error.message}.`);
    });
    return {
      key,
      groups,
      n,
      connectivities,
      tree: shape.tree === null ? null : treeEdges(sparseLeaf(record[ABSTRACTION_MEMBERS.tree]), n, name('tree')),
      transitions: shape.transitions === null ? null : transitionEdges(sparseLeaf(record[ABSTRACTION_MEMBERS.transitions]), n, name('transitions')),
      pos: shape.pos === null ? null : placesOf(record[ABSTRACTION_MEMBERS.pos], n, shape.pos.shape[1], name('pos')),
    };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { key, groups, problem: error.message };
  }
}

/**
 * Whether a graph of groups is by the categories a column holds now: null
 * when it is, else why not in words. A computed one recorded the categories
 * it ran on (`recorded`), which must be the column's, in order; a stored one
 * records none, and must have one group a category. `categories` are the
 * column's, or only how many where their names are not read (a listing
 * judges by metadata: a computed one's names are then checked by its
 * count); null: the dataset holds no categorical column of that name.
 * `again` is what a person does once a computed one no longer is: the
 * overlay's PAGA by default; an apply or a copy holds every structure that
 * follows its labeling to the same rule (a dendrogram as PAGA), and says it
 * of whichever result the row is of (`COMPUTE_AGAIN`).
 *
 * @param {{key: string, groups: string, n: number, recorded?: ReadonlyArray<string>|null, again?: string}} record
 * @param {ReadonlyArray<string>|number|null} categories
 * @returns {string|null}
 */
export function pagaAligned({ key, groups, n, recorded = null, again = 'Compute PAGA again on it.' }, categories) {
  const column = `obs['${groups}']`;
  if (categories === null) return `uns['${key}'] is by the groups of ${column}, which this dataset does not hold as categories.`;
  const count = typeof categories === 'number' ? categories : categories.length;
  if (recorded !== null) {
    if (recorded.length !== count) {
      return `Computed by the ${formatCountOf(recorded.length, 'group')} ${column} had; it now has ${count}. ${again}`;
    }
    if (typeof categories === 'number' || recorded.every((category, at) => category === categories[at])) return null;
    return `Computed by the groups ${column} had; its categories changed since. ${again}`;
  }
  if (n === count) return null;
  return `uns['${key}'] has ${formatCountOf(n, 'group')}; ${column} has ${formatCountOf(count, 'category', 'categories')}.`;
}

/** The parts a graph of groups is read as (`ABSTRACTION_PARTS`). */
const ABSTRACTION_PART_NAMES = Object.freeze(['edgeA', 'edgeB', 'edgeW', 'pos']);

/**
 * A graph of groups as a step of Compute reads it: as parts, not whole
 * (`app/compute/structures.js` `Structure.record` names this reader). The
 * plan, the price and the run ask it how large a record is and what each
 * part holds, so none of them knows a member of the record.
 *
 * - `parts`: what the record is read as, each an array: `edgeA`, `edgeB`,
 *   `edgeW` (its connectivities' upper triangle, `GroupEdges`) and `pos`
 *   (its places, row-major). Each cell's group is read from the obs column
 *   the record follows, not from the record.
 * - `read(adapter, key, options)`: `uns[key]` (of `options.modality`) as
 *   the reader presents it, checked, with whether its groups still hold
 *   (the adapter's `readPaga`); null when `uns` holds nothing there.
 * - `decode(value, {key})`: a value as `readUns` reads it, checked (`pagaRecord`).
 * - `groupsOf(record)`: the obs column its groups are the categories of.
 * - `sizeOf(record)`: `{groups, edges, dimensions}`, the dimensions of its
 *   places null where it holds none.
 * - `sizeMost(lengths)`: the most a record holds whose maker declares the
 *   elements of its connectivities' rows (`indptr`, `indices`) and of its
 *   places (`pos`), before it is made: its rows hold each edge both ways.
 * - `partOf(record, part)`: a part's array; null for places it holds none of.
 *   A part not among `parts` is the caller's error (`ContractError`
 *   `unknown-part`).
 */
export const ABSTRACTION_PARTS = Object.freeze({
  parts: ABSTRACTION_PART_NAMES,
  /**
   * @param {{readPaga: (key: string, options: Object) => Promise<Object|null>}} adapter
   * @param {string} key
   * @param {{modality: string|null, grouping?: ReadonlyArray<string>|null, signal: AbortSignal|null}} options - `grouping`: the
   *   categories its groups are, where they are a field of the person's own and no column of the dataset
   */
  read: (adapter, key, options) => adapter.readPaga(key, options),
  decode: pagaRecord,
  /** @param {PagaRecord} record */
  groupsOf: record => record.groups,
  /**
   * @param {PagaRecord} record
   * @returns {{groups: number, edges: number, dimensions: number|null}}
   */
  sizeOf: record => ({ groups: record.n, edges: record.connectivities.a.length, dimensions: record.pos === null ? null : record.pos.dimensions }),
  /**
   * @param {Readonly<Record<string, number>>} lengths - The elements of each part its maker declares: `indptr`, `indices`, `pos`
   * @returns {{groups: number, edges: number, dimensions: number|null}}
   */
  sizeMost({ indptr, indices, pos }) {
    const groups = indptr - 1;
    // Half the entries at most, and no more than the pairs of its groups.
    return { groups, edges: Math.min(Math.floor(indices / 2), (groups * (groups - 1)) / 2), dimensions: groups === 0 ? null : pos / groups };
  },
  /**
   * @param {PagaRecord} record
   * @param {string} part - One of `parts`
   * @returns {Uint32Array|Float32Array|Float64Array|null}
   */
  partOf(record, part) {
    switch (part) {
      case 'edgeA': return record.connectivities.a;
      case 'edgeB': return record.connectivities.b;
      case 'edgeW': return record.connectivities.w;
      case 'pos': return record.pos?.values ?? null;
      default: throw new ContractError('unknown-part', `A graph of groups is read as ${ABSTRACTION_PART_NAMES.join(', ')}, not '${part}'.`);
    }
  },
});

/**
 * What a person does once an element by a labeling's groups is no longer by
 * its column's categories, said of any such element (the words of an apply
 * and a copy, and of cellucid-python and cellucid-r).
 */
export const COMPUTE_AGAIN = 'Compute it again on the column as it is now.';
