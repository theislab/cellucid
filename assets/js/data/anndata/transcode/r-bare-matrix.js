/**
 * A matrix saved alone in an R file, as GEO series often hold their counts
 * (`saveRDS(counts, "counts.rds")`), as an AnnData model of X
 * (`anndata-model.js`): its row names are the genes, its columns the cells
 * (their names, else their numbers from 0, as an AnnData's), as R's
 * single-cell packages hold a matrix. A sparse matrix, a dense one and what lies in neither
 * (`r-matrices.js`) are read as an assay of the same kind is.
 *
 * Nothing in the file says which way round it is, so the Dataset box says
 * how it was read (`readAs`). A matrix without row names names no genes and
 * is refused with the line that gives them.
 *
 * @module data/anndata/transcode/r-bare-matrix
 */

import { cellsByFeatures, describeMatrix, storedEntries } from './r-matrices.js';
import { RObjectRefusal } from './refusals.js';
import { dimOf } from './r-values.js';

/** What the object kept for the person's choice, and the store, are called. */
export const MATRIX_KIND = 'matrix';

/** How a matrix saved alone is read, as the Dataset box says it. */
const READ_AS = 'Its rows as genes, its columns as cells (if they are swapped, save t(x) in R)';

/** The R line that makes a matrix Cellucid reads of one it does not. */
const AS_SPARSE = 'In R: saveRDS(as(x, "dgCMatrix"), "counts.rds").';

/** Whether a parsed object is a matrix, of whatever class (a dense one, a sparse one, one kept outside the file). */
export function isMatrix(node) {
  return (dimOf(node)?.length === 2 && node.kind !== 'list') || describeMatrix(node).kind === 'external';
}

/**
 * The AnnData model of a matrix saved alone.
 *
 * @param {Object} node
 * @param {{space: Object, readRegion: import('./space.js').RegionReader}} context
 * @returns {Object}
 */
export function bareMatrixModel(node, context) {
  const matrix = describeMatrix(node);
  if (matrix.kind === 'external') {
    throw new RObjectRefusal(`This matrix keeps its values outside the file (${matrix.where}). ${AS_SPARSE}`, { reason: 'external-matrix' });
  }
  if (matrix.kind === 'unknown') {
    throw new RObjectRefusal(`This matrix is a ${matrix.className}, which Cellucid does not read. ${AS_SPARSE}`, { reason: 'matrix-class' });
  }
  if (matrix.rownames === null) {
    throw new RObjectRefusal(
      'This matrix has no row names, so nothing names its genes. In R: rownames(x) <- genes, then saveRDS(x, "counts.rds").',
      { reason: 'matrix-unnamed' }
    );
  }
  return {
    kind: MATRIX_KIND,
    version: null,
    readAs: READ_AS,
    obs: { names: matrix.colnames ?? Array.from({ length: matrix.ncol }, (_, i) => String(i)), columns: [] },
    obsm: [],
    obsp: [],
    modalities: [{
      name: 'main',
      features: matrix.rownames,
      var: null,
      variable: new Set(),
      cells: null,
      layers: [{ name: 'X', entries: storedEntries(matrix), build: () => cellsByFeatures(matrix, context) }],
    }],
    uns: {},
    notes: [],
  };
}
