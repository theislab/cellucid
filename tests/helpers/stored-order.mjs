/**
 * A planted dataset (`anndata-store.mjs`) as a file stored in priority order
 * holds it (`data/anndata/priority-layout.js`, as `prepare()` writes one):
 * the same cells, each with the values, the names and the neighbors it had,
 * on other rows. What is computed of it, saved from it or read of it by cell
 * must be what the dataset in its original order gives.
 */
import { priorityPositions } from '../../assets/js/data/anndata/priority-layout.js';
import { SUBSAMPLE_SPEC_VERSION } from '../../assets/js/data/subsample.js';
import { array, group, mapping } from './anndata-store.mjs';

const encodingOf = node => node.attrs?.['encoding-type'] ?? null;

/** The rows `originals` of an array whose first axis is the cells. */
function rowsOf(node, originals) {
  const [, ...rest] = node.shape;
  const stride = rest.reduce((product, extent) => product * extent, 1);
  const values = ArrayBuffer.isView(node.values) ? new node.values.constructor(node.values.length) : new Array(node.values.length);
  originals.forEach((cell, row) => {
    for (let at = 0; at < stride; at++) values[row * stride + at] = node.values[cell * stride + at];
  });
  return { ...node, values };
}

/** A sparse matrix with its cells on the rows `originals` say, and, where its columns are cells too (`square`), on those columns. */
function sparseOf(node, originals, square) {
  const { data, indices, indptr } = node.children;
  const rowOf = new Int32Array(originals.length);
  originals.forEach((cell, row) => { rowOf[cell] = row; });
  // The lines of a CSR matrix are the cells; those of a CSC one are not, and its entries are the cells.
  const linesAreCells = encodingOf(node) === 'csr_matrix';
  const lines = indptr.values.length - 1;
  const out = { data: new data.values.constructor(data.values.length), indices: new indices.values.constructor(indices.values.length), indptr: new indptr.values.constructor(lines + 1) };
  let end = 0;
  for (let line = 0; line < lines; line++) {
    const from = linesAreCells || square ? originals[line] : line;
    const entries = [];
    for (let at = Number(indptr.values[from]); at < Number(indptr.values[from + 1]); at++) {
      const index = Number(indices.values[at]);
      entries.push([!linesAreCells || square ? rowOf[index] : index, data.values[at]]);
    }
    for (const [index, value] of entries.sort((a, b) => a[0] - b[0])) {
      out.indices[end] = index;
      out.data[end++] = value;
    }
    out.indptr[line + 1] = end;
  }
  return { ...node, children: { data: { ...data, values: out.data }, indices: { ...indices, values: out.indices }, indptr: { ...indptr, values: out.indptr } } };
}

/** An element of the cells on the rows `originals` say: an array, a sparse matrix, a column or a data frame. */
function elementOf(node, originals, square = false) {
  if (node.kind === 'array') return rowsOf(node, originals);
  if (/^cs[rc]_matrix$/.test(encodingOf(node) ?? '')) return sparseOf(node, originals, square);
  // A categorical column's categories are not the cells'.
  return { ...node, children: Object.fromEntries(Object.entries(node.children).map(([key, child]) => [key, encodingOf(node) === 'categorical' && key === 'categories' ? child : elementOf(child, originals)])) };
}

/**
 * @param {Object} tree - An AnnData whose cells are in their original order (`annData`)
 * @param {number} seed - Of the priority order: each seed is another order
 * @returns {Object} The tree of the file in that order, with its record of it
 */
export function storedInPriority(tree, seed) {
  const { obs, X, layers, obsm, obsp, raw, uns, ...rest } = tree.children;
  const n = obs.children[obs.attrs._index].shape[0];
  const originals = priorityPositions(seed, n);
  const each = (node, square) => ({ ...node, children: Object.fromEntries(Object.entries(node.children).map(([key, child]) => [key, elementOf(child, originals, square)])) });
  const placed = elementOf(obs, originals);
  const whole = value => array([BigInt(value)], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  const cellucid = uns?.children.cellucid?.children ?? {};
  return group({
    ...rest,
    obs: {
      ...placed, attrs: { ...placed.attrs, 'column-order': [...placed.attrs['column-order'], 'cellucid_original_position'] },
      children: { ...placed.children, cellucid_original_position: array(originals, { dtype: '<u4' }) },
    },
    ...(X === undefined ? {} : { X: elementOf(X, originals) }),
    ...(layers === undefined ? {} : { layers: each(layers) }),
    ...(obsm === undefined ? {} : { obsm: each(obsm) }),
    ...(obsp === undefined ? {} : { obsp: each(obsp, true) }),
    ...(raw === undefined ? {} : { raw: { ...raw, children: { ...raw.children, X: elementOf(raw.children.X, originals) } } }),
    uns: mapping({ ...uns?.children, cellucid: mapping({ ...cellucid, priority: mapping({ seed: whole(seed), specVersion: whole(SUBSAMPLE_SPEC_VERSION), nObs: whole(n) }) }) }),
  }, tree.attrs);
}
