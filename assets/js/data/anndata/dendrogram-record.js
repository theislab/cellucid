/**
 * A hierarchy of a labeling's groups as scanpy's `tl.dendrogram` records it
 * (`uns['dendrogram_<groupby>']`), checked and turned into what a plot
 * orders and draws its groups by: one rule for every reader of one (the dot
 * plot's group order, the Genes panel's group axis), a file's own record
 * and a computed one alike, since Compute's `dendrogram` writes scanpy's
 * dict (`app/compute/methods/dendrogram.js`).
 *
 * What scanpy writes, and what is read of it: `groupby`, the obs column
 * whose categories are the leaves (a list of one, as scanpy stores it; a
 * text is taken too); `categories_ordered`, those categories in the tree's
 * leaf order; `categories_idx_ordered`, the same leaves as places among the
 * column's categories; `linkage`, scipy's linkage matrix of (k − 1) rows,
 * each `[child, child, height, size]`, node `k + s` made by row `s`. The
 * column's categories in their own order follow from the two lists (the
 * leaf at rank `r` is category `categories_idx_ordered[r]`, named
 * `categories_ordered[r]`). `dendrogram_info`, `correlation_matrix`,
 * `cor_method`, `linkage_method` and `use_rep` are scanpy's drawing and
 * provenance, not read here. Members of other names are passed over.
 *
 * A record is checked as scipy's `is_valid_linkage` checks a linkage (each
 * child a leaf or an earlier node, each node joined once, a finite height of
 * at least 0, each size the sum of its children's), its leaves a
 * permutation of the categories, each named once, and its leaf order the
 * linkage's own: scipy's dendrogram order, each node's first child first
 * (`numerics/hierarchy.js` `dendrogramLeafOrder`), which scanpy's
 * `categories_idx_ordered` is by construction. A tree whose order is not
 * its linkage's would draw its branches crossing its leaves.
 *
 * A record's defect is the file's, said as a `problem` in words, never
 * thrown: the dataset stays usable and the plot orders as it would without
 * one, saying why.
 *
 * Pure: no store, no reader of its own (`readDendrogram` takes the one it
 * is handed); importable in Node, a worker and the page.
 *
 * @module data/anndata/dendrogram-record
 */

import { dendrogramLeafOrder } from '../../numerics/hierarchy.js';
import { formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';

/** The members of a dendrogram's record the app reads, by scanpy's names. */
const DENDROGRAM_MEMBERS = Object.freeze({
  groupby: 'groupby',
  categories: 'categories_ordered',
  leaves: 'categories_idx_ordered',
  linkage: 'linkage',
});

/** scanpy's key of the dendrogram of an obs column (`sc.tl.dendrogram`'s default `key_added`). */
export const dendrogramKeyOf = groupby => `dendrogram_${groupby}`;

/**
 * A hierarchy of a column's categories, checked.
 *
 * @typedef {Object} DendrogramRecord
 * @property {string} key - Its `uns` key
 * @property {string} groupby - The obs column its leaves are the categories of
 * @property {string[]} categories - That column's categories, in the column's order, as the record names them
 * @property {Int32Array} order - The leaves in the tree's order, each a place among `categories`
 * @property {Int32Array} left - Each merge's first child (scipy's `Z[:, 0]`): a leaf, or node `k + s` of merge `s`
 * @property {Int32Array} right - Each merge's second child
 * @property {Float64Array} height - Each merge's height
 */

/** How a member of a record is named in words: `uns['dendrogram_cell_type']['linkage']`. */
const memberName = (key, member) => `uns['${key}']['${member}']`;

/**
 * Whether a leaf of `readUns` is a one-dimensional array of numbers: a typed
 * array as read. A `DataView` is a view of bytes, not of numbers.
 *
 * @param {unknown} value
 * @returns {value is ArrayLike<number|bigint> & ArrayBufferView}
 */
function isNumberList(value) {
  return ArrayBuffer.isView(value) && !(value instanceof DataView);
}

/** A list of text as `readUns` reads one (a string array), else null. */
function textList(value) {
  return Array.isArray(value) && value.every(item => typeof item === 'string') ? value : null;
}

/** The column a record's `groupby` names: a list of one, or a text; null for anything else (several columns among them). */
function groupbyOf(value) {
  if (typeof value === 'string') return value;
  const list = textList(value);
  return list !== null && list.length === 1 ? list[0] : null;
}

/**
 * The linkage matrix of `k` leaves as its four columns, checked as scipy's
 * `is_valid_linkage` checks it; throws a `RangeError` saying what is wrong.
 */
function linkageOf(value, k, label) {
  const shape = Array.isArray(value?.shape) ? value.shape : null;
  const values = isNumberList(value?.$array) ? value.$array : null;
  if (values === null || shape === null || shape.length !== 2 || shape[0] !== k - 1 || shape[1] !== 4 || values.length !== 4 * (k - 1)) {
    throw new RangeError(`${label} is ${shape === null ? 'no matrix of numbers' : shape.join(' × ')}, not ${k - 1} × 4 for ${formatCountOf(k, 'group')}.`);
  }
  const left = allocateTypedArray(Int32Array, k - 1, 'A dendrogram\'s first children');
  const right = allocateTypedArray(Int32Array, k - 1, 'A dendrogram\'s second children');
  const height = allocateTypedArray(Float64Array, k - 1, 'A dendrogram\'s heights');
  const sizes = allocateTypedArray(Float64Array, 2 * k - 1, 'A dendrogram\'s node sizes').fill(1);
  const joined = allocateTypedArray(Uint8Array, 2 * k - 1, 'A dendrogram\'s joined nodes');
  for (let s = 0; s < k - 1; s++) {
    const [a, b, h, size] = [0, 1, 2, 3].map(column => Number(values[4 * s + column]));
    for (const child of [a, b]) {
      if (!Number.isSafeInteger(child) || child < 0 || child >= k + s) {
        throw new RangeError(`${label}'s merge ${s + 1} joins ${child}, which is neither a group nor a node of an earlier merge.`);
      }
      if (joined[child] === 1) throw new RangeError(`${label} joins ${child < k ? `the group ${child}` : `the node ${child}`} twice.`);
      joined[child] = 1;
    }
    if (a === b) throw new RangeError(`${label}'s merge ${s + 1} joins ${a} to itself.`);
    if (!Number.isFinite(h) || h < 0) throw new RangeError(`${label}'s merge ${s + 1} is at the height ${h}; a height is a finite number of at least 0.`);
    if (size !== sizes[a] + sizes[b]) throw new RangeError(`${label}'s merge ${s + 1} holds ${formatCountOf(size, 'group')} where its two branches hold ${sizes[a] + sizes[b]}.`);
    sizes[k + s] = size;
    left[s] = a;
    right[s] = b;
    height[s] = h;
  }
  return { left, right, height };
}

/**
 * A record of `uns` as `readUns` reads it (`reader/compute-reads.js`: text,
 * lists of text, typed arrays and `{$array, shape}` leaves), checked and
 * turned into the order and the tree of its groups; `{key, groupby,
 * problem}` when it is no dendrogram's record or one that cannot be read
 * (its column's name, when it says one).
 *
 * @param {unknown} value
 * @param {{key: string}} options - Its `uns` key, which its words name
 * @returns {DendrogramRecord|{key: string, groupby: string|null, problem: string}}
 */
function dendrogramRecordOf(value, { key }) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || ArrayBuffer.isView(value) || '$array' in value || '$sparse' in value || '$unread' in value) {
    return { key, groupby: null, problem: `uns['${key}'] is no record of a dendrogram.` };
  }
  const record = /** @type {Record<string, unknown>} */ (value);
  const groupby = groupbyOf(record[DENDROGRAM_MEMBERS.groupby]);
  const name = member => memberName(key, DENDROGRAM_MEMBERS[member]);
  if (groupby === null) {
    return { key, groupby: null, problem: `${name('groupby')} names no one obs column${record[DENDROGRAM_MEMBERS.groupby] === undefined ? '' : ' (a dendrogram of several columns\' combined categories orders no one field)'}.` };
  }
  try {
    const ordered = textList(record[DENDROGRAM_MEMBERS.categories]);
    const leaves = record[DENDROGRAM_MEMBERS.leaves];
    if (ordered === null) throw new RangeError(`${name('categories')} is no list of the categories.`);
    if (!isNumberList(leaves)) throw new RangeError(`${name('leaves')} is no list of places.`);
    const k = ordered.length;
    if (leaves.length !== k) throw new RangeError(`${name('leaves')} holds ${formatCountOf(leaves.length, 'place')} for ${formatCountOf(k, 'category', 'categories')}.`);
    if (k < 2) throw new RangeError(`uns['${key}'] holds ${formatCountOf(k, 'group')}; a dendrogram joins two or more.`);
    const order = allocateTypedArray(Int32Array, k, 'A dendrogram\'s leaf order');
    /** @type {Array<string|undefined>} */
    const categories = new Array(k);
    for (let rank = 0; rank < k; rank++) {
      const place = Number(leaves[rank]);
      if (!Number.isSafeInteger(place) || place < 0 || place >= k || categories[place] !== undefined) {
        throw new RangeError(`${name('leaves')} is not each of the ${k} places once.`);
      }
      order[rank] = place;
      categories[place] = ordered[rank];
    }
    if (new Set(ordered).size !== k) throw new RangeError(`${name('categories')} names a category twice.`);
    const { left, right, height } = linkageOf(record[DENDROGRAM_MEMBERS.linkage], k, name('linkage'));
    const drawn = dendrogramLeafOrder(left, right, k);
    if (drawn.some((place, rank) => place !== order[rank])) {
      throw new RangeError(`${name('leaves')} is not the order of its linkage's leaves, so its tree cannot be drawn over them.`);
    }
    return { key, groupby, categories: /** @type {string[]} */ (categories), order, left, right, height };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { key, groupby, problem: error.message };
  }
}

/**
 * A dendrogram's record in `uns[key]` of a reader (`readUns`: a file's own
 * or a computed one the reader mounts, alike), checked
 * (`dendrogramRecordOf`); null when `uns` holds nothing at `key`.
 *
 * @param {{readUns: (path: string[], options: {modality: string|null, signal: AbortSignal|null}) => Promise<unknown>}} reader
 * @param {string} key
 * @param {{modality?: string|null, signal?: AbortSignal|null}} [options] - `modality`: of that modality's `uns`
 * @returns {Promise<DendrogramRecord|{key: string, groupby: string|null, problem: string}|null>}
 */
export async function readDendrogram(reader, key, { modality = null, signal = null } = {}) {
  const value = await reader.readUns([key], { modality, signal });
  return value === null ? null : dendrogramRecordOf(value, { key });
}
