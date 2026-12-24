/**
 * A Cell Ranger `outs/` folder: its count matrix (`filtered_feature_bc_matrix.h5`)
 * read in place through the 10x view (`tenx-h5.js`), with Cell Ranger's own
 * analysis beside it as embeddings and clusterings (the matrix alone has no
 * embedding), and the slide of a Space Ranger one (`space-ranger.js`).
 *
 * | Path (any depth below the folder) | Header | Becomes |
 * | --- | --- | --- |
 * | `analysis/umap/<dir>/projection.csv` | `Barcode,UMAP-1,UMAP-2` | `obsm['X_umap']` |
 * | `analysis/tsne/<dir>/projection.csv` | `Barcode,TSNE-1,TSNE-2` | `obsm['X_tsne']` |
 * | `analysis/pca/<dir>/projection.csv` | `Barcode,PC-1,…` | `obsm['X_pca']` |
 * | `analysis/dimensionality_reduction/<library>/umap_projection.csv` (ARC) | | `obsm['X_umap']` |
 * | `analysis/clustering/<dir>/clusters.csv` | `Barcode,Cluster` | `obs['<dir>']`, categorical |
 * | `spatial/…` | | `space-ranger.js` |
 * | `aggregation.csv`, or another table of the runs an aggregated matrix is of | `sample_id,molecule_h5,…` | a column of `obs` for each fact |
 *
 * When a kind has projections of several libraries (Gene Expression and
 * Antibody Capture), the gene-expression one is `X_<kind>` and each other
 * is `X_<kind>_<dir>`. Rows are matched to the matrix by barcode, not by
 * order; a cell a projection lacks is NaN (not drawn in it, by the usual
 * rule) and a cell a clustering lacks has no category.
 *
 * The CSV files hold two to ten numbers a cell (a 10M-cell projection is
 * about 400 MB) and are read by the text-table reader every cell table goes
 * through (`transcode/tables.js`): streamed in two passes into typed
 * columns, rows matched to barcodes without a `Map`. Cell Ranger writes them
 * unquoted, comma-separated, one header line; one that is empty or ragged is
 * refused.
 *
 * @module data/anndata/views/tenx-outs
 */

import { attributeValue } from '../elements.js';
import { readCellTable } from './folder-files.js';
import { readSlide, resolutionsOf } from './space-ranger.js';
import { TENX_H5_FORMAT, TENX_OPENING_PATHS, barcodesOf, recognizeTenxRoot, tenxView } from './tenx-h5.js';
import { sheetsBeside, sheetsOf } from '../transcode/sample-sheet.js';
import { obsColumn, obsmArray } from './view-nodes.js';
import { fileFormatOfName } from '../../input-formats.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { StringIndex } from '../../../utils/string-index.js';

/** The matrix files of an `outs/` folder, preferred first: the filtered matrix of each Cell Ranger era, then of a slide's segmented cells. */
const OUTS_MATRIX_FILES = Object.freeze([
  'filtered_feature_bc_matrix.h5',
  'sample_filtered_feature_bc_matrix.h5',
  'filtered_gene_bc_matrices_h5.h5',
  'filtered_feature_cell_matrix.h5',
]);

const PROJECTION = /(?:^|\/)analysis\/(umap|tsne|pca)\/([^/]+)\/projection\.csv$/;
const ARC_PROJECTION = /(?:^|\/)analysis\/dimensionality_reduction\/([^/]+)\/(umap|tsne)_projection\.csv$/;
const CLUSTERS = /(?:^|\/)analysis\/clustering\/([^/]+)\/clusters\.csv$/;

/** The gene-expression library first, then by name. */
function libraryOrder(left, right) {
  const rank = dir => (/antibody|crispr|multiplexing|peaks|atac|custom/i.test(dir) ? 1 : 0);
  return rank(left) - rank(right) || (left < right ? -1 : left > right ? 1 : 0);
}

/**
 * The analysis of an `outs/` folder as obs columns and obsm arrays of the
 * matrix's cells, by barcode.
 *
 * @param {Map<string, Object>} files - A picked folder's `File`s, or a served folder's remote files
 * @param {string} base - The folder of the matrix file, `''` or ending in `/`
 * @param {StringIndex} cells - The matrix's barcodes, in its order
 * @param {(file: Object) => {size: number, read: Function}} readerOf - One file's byte reader
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} options
 * @returns {Promise<{obs: Map<string, Function>, obsm: Map<string, Function>}>}
 */
export async function readAnalysis(files, base, cells, readerOf, options) {
  const nCells = cells.size;
  const projections = new Map();
  const clusterings = [];
  for (const [path, file] of files) {
    if (!path.startsWith(base)) continue;
    const inside = path.slice(base.length);
    const projection = PROJECTION.exec(inside);
    const arc = ARC_PROJECTION.exec(inside);
    const clusters = CLUSTERS.exec(inside);
    if (projection !== null || arc !== null) {
      const [kind, dir] = projection !== null ? [projection[1], projection[2]] : [arc[2], arc[1]];
      if (!projections.has(kind)) projections.set(kind, []);
      projections.get(kind).push({ dir, path, file });
    } else if (clusters !== null) {
      clusterings.push({ dir: clusters[1], path, file });
    }
  }
  const obsm = new Map();
  for (const [kind, found] of projections) {
    found.sort((left, right) => libraryOrder(left.dir, right.dir));
    for (const [position, { dir, path, file }] of found.entries()) {
      const table = await readCellTable(readerOf(file), path, { cells, ...options });
      const width = table.names.length - 1;
      if (width < 1) continue;
      const values = allocateTypedArray(Float64Array, nCells * width, 'Cell Ranger analysis values').fill(Number.NaN);
      for (let row = 0; row < table.rows; row++) {
        const cell = table.rowOf[row];
        if (cell < 0) continue;
        for (let column = 0; column < width; column++) {
          const numbers = table.numbers[column + 1];
          values[cell * width + column] = numbers === null ? Number.NaN : numbers[row];
        }
      }
      const key = position === 0 ? `X_${kind}` : `X_${kind}_${dir.replace(/_?\d+_components$/, '') || dir}`;
      if (obsm.has(key)) continue;
      obsm.set(key, obsmArray(key, values, width));
    }
  }
  const obs = new Map();
  clusterings.sort((left, right) => libraryOrder(left.dir, right.dir) || 0);
  for (const { dir, path, file } of clusterings) {
    const table = await readCellTable(readerOf(file), path, { cells, asText: (_name, index) => index === 1, ...options });
    if (table.names.length < 2 || table.text[1] === null) continue;
    // Every label the file names, in numeric then text order.
    const { codes: rowCodes, labels: found } = table.text[1];
    const order = found.map((_, code) => code)
      .sort((a, b) => (Number(found[a]) - Number(found[b])) || (found[a] < found[b] ? -1 : found[a] > found[b] ? 1 : 0));
    const remap = allocateTypedArray(Int32Array, found.length, 'Cell Ranger cluster labels');
    order.forEach((code, position) => { remap[code] = position; });
    const labels = order.map(code => found[code]);
    const codes = allocateTypedArray(Int32Array, nCells, 'Cell Ranger cluster codes').fill(-1);
    for (let row = 0; row < table.rows; row++) {
      const cell = table.rowOf[row];
      if (cell >= 0 && rowCodes[row] >= 0) codes[cell] = remap[rowCodes[row]];
    }
    obs.set(dir, obsColumn(dir, { kind: 'categorical', codes, categories: labels }));
  }
  return { obs, obsm };
}

/** What the matrix file calls its library, as Cell Ranger names it (`library_ids`), else null. */
export function libraryOf(root) {
  const named = attributeValue(root, 'library_ids');
  const first = Array.isArray(named) ? named[0] : named;
  return typeof first === 'string' && first !== '' ? first : null;
}

/** The barcodes of a 10x matrix, indexed once for every table of its folder. */
export async function cellsOf(root, { signal }) {
  return StringIndex.of(Array.from(await barcodesOf(root).read(undefined, { signal }), String));
}

/**
 * The AnnData view of an `outs/` folder's matrix with its analysis and its
 * slide.
 *
 * @param {Object} root - The matrix file's root group
 * @param {{name: string, files: Map<string, Object>, base: string, signal?: AbortSignal|null,
 *   readerOf: (file: Object) => {size: number, read: Function}, decodedBudget: import('../../../formats/io/decoded-budget.js').DecodedBudget,
 *   fromLink?: boolean}} context - `readerOf`: a byte reader of one file of the folder (picked or served);
 *   `decodedBudget`: what the store keeps decoded at most
 * @returns {Promise<Object>}
 */
async function tenxOutsView(root, { name, files, base, signal = null, activity = null, readerOf, decodedBudget, fromLink = false }) {
  await root.load(TENX_OPENING_PATHS, { signal, activity });
  const cells = await cellsOf(root, { signal });
  const analysis = await readAnalysis(files, base, cells, readerOf, { signal, activity });
  const slide = await readSlide({ files, base, library: libraryOf(root) ?? name, cells, readerOf, decodedBudget }, { signal, activity });
  return tenxView(root, {
    name, signal, fromLink,
    // The folder and those above it: the sheet lies beside `count/`, which holds the matrix.
    sheetsFor: samples => sheetsOf(sheetsBeside(files.keys(), [`${base}matrix`]), path => readerOf(files.get(path)), samples.map(sample => ({ name: sample, path: sample })), { signal }),
    analysis: { obs: new Map([...slide.obs, ...analysis.obs]), obsm: new Map([...analysis.obsm, ...slide.obsm]), uns: slide.uns },
  });
}

/** The `outs/` folder entry of `LAYOUT_VIEWS`: a folder whose matrix is one HDF5 file. */
export const TENX_OUTS_VIEW = Object.freeze({
  recognize: recognizeTenxRoot,
  openingPaths: TENX_OPENING_PATHS,
  view: tenxOutsView,
  readerFormat: TENX_H5_FORMAT,
  matrixNames: OUTS_MATRIX_FILES,
  sample: 'sample',
  // Several samples as one dataset: not those of a slide, and without what Cell Ranger computed of each.
  joins: paths => !paths.some(path => /(^|\/)spatial\//.test(path)),
  leftOutOf: paths => (paths.some(path => PROJECTION.test(path) || CLUSTERS.test(path)) ? 'Cell Ranger\'s own embeddings and clusters (analysis/) were left out, since each sample was given its own. Compute them on all the cells together.' : null),
  rawAlone: paths => paths.filter(path => /(^|\/)(sample_)?raw_/.test(path) && fileFormatOfName(path)?.format === 'tenx-h5')
    .map(path => path.replace(/raw(?=_[^/]*$)/, 'filtered')).filter(path => !paths.includes(path)),
  resolutionsOf,
  dropletsBeside: true,
});
