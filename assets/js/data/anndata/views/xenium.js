/**
 * The folder a Xenium instrument writes of one region of a slide: its count
 * matrix (`cell_feature_matrix.h5`, laid out as Cell Ranger lays one out)
 * read in place through the 10x view (`tenx-h5.js`), and beside it
 *
 * | File | Holds | Becomes |
 * | --- | --- | --- |
 * | `cells.csv.gz`, or `cells.parquet` without it | a row a cell: `cell_id`, `x_centroid`, `y_centroid` (µm), counts, areas | `obsm['spatial']` of the centroids, `obs` of every other column |
 * | `experiment.xenium` | JSON: the region's name, the panel | the name the tissue is kept under in `uns['spatial']`, with the length of a unit (1 µm) |
 * | `analysis/…` (unpacked) | projections and clusterings, as Cell Ranger writes them | `obsm['X_umap']`, `obs[…]` (`tenx-outs.js`) |
 *
 * Rows are matched to the matrix by the cell's name. The features beside the
 * genes (control probes and codewords, blank ones) are of feature types of
 * their own, so each is a modality and none is offered as a gene. The
 * photograph of the region is a JPEG 2000 image, which is not read; the
 * opening says so (`notes`).
 *
 * @module data/anndata/views/xenium
 */

import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { joinTable } from '../transcode/tables.js';
import { readCellTable, readJsonRecord } from './folder-files.js';
import { LayoutRefusal } from './refusal.js';
import { TENX_H5_FORMAT, TENX_OPENING_PATHS, recognizeTenxRoot, tenxView } from './tenx-h5.js';
import { cellsOf, libraryOf, readAnalysis } from './tenx-outs.js';
import { obsColumn, obsmArray, tissueEntries } from './view-nodes.js';

const EXPERIMENT = 'experiment.xenium';
/** The same table twice, as text and as Parquet: a folder may be copied with either. */
const CELLS = Object.freeze(['cells.csv.gz', 'cells.csv', 'cells.parquet']);
/** The photograph in its several releases: one file, or a folder of one a stain. */
const PHOTOGRAPH = /^morphology(_mip|_focus)?(\.ome\.tif|\/.+\.ome\.tif)$/;

/** The cells' centroids, in the order x, y. */
const CENTROID = Object.freeze(['x_centroid', 'y_centroid']);

/** The cells' places from their table, and its other columns as obs columns. */
async function readCells(reader, path, cells, options) {
  const { columns } = joinTable(await readCellTable(reader, path, { cells, ...options }), cells.size);
  const held = new Map(columns.map(({ name, column }) => [name, column]));
  const [x, y] = CENTROID.map(name => held.get(name));
  if (x?.kind !== 'numbers' || y?.kind !== 'numbers') {
    throw new LayoutRefusal(`${path} holds no places of the cells: it must have the columns ${CENTROID.join(' and ')}, in micrometers.`, { reason: 'outs-csv' });
  }
  const places = allocateTypedArray(Float64Array, cells.size * 2, 'Places of the cells');
  for (let cell = 0; cell < cells.size; cell++) {
    places[cell * 2] = x.values[cell];
    places[cell * 2 + 1] = y.values[cell];
  }
  return {
    obs: new Map([...held].filter(([name]) => !CENTROID.includes(name)).map(([name, column]) => [name, obsColumn(name, column)])),
    obsm: new Map([['spatial', obsmArray('spatial', places, 2)]]),
  };
}

/**
 * The AnnData view of a Xenium folder.
 *
 * @param {Object} root - The matrix file's root group
 * @param {{name: string, files: Map<string, Object>, base: string, signal?: AbortSignal|null, activity?: Object|null,
 *   readerOf: (file: Object) => {size: number, read: Function}, fromLink?: boolean}} context - As `tenx-outs.js`
 * @returns {Promise<Object>}
 */
async function xeniumView(root, { name, files, base, signal = null, activity = null, readerOf, fromLink = false }) {
  const options = { signal, activity };
  await root.load(TENX_OPENING_PATHS, options);
  const cells = await cellsOf(root, { signal });
  const analysis = await readAnalysis(files, base, cells, readerOf, options);
  const table = CELLS.map(file => `${base}${file}`).find(path => files.has(path));
  const placed = table === undefined ? { obs: new Map(), obsm: new Map() } : await readCells(readerOf(files.get(table)), table, cells, options);
  const experiment = await readJsonRecord(readerOf(files.get(`${base}${EXPERIMENT}`)), `${base}${EXPERIMENT}`, 'the experiment', options);
  const region = typeof experiment.region_name === 'string' && experiment.region_name !== '' ? experiment.region_name : libraryOf(root) ?? name;
  const photograph = [...files.keys()].find(path => path.startsWith(base) && PHOTOGRAPH.test(path.slice(base.length)));
  return tenxView(root, {
    name, signal, fromLink,
    analysis: {
      obs: new Map([...placed.obs, ...analysis.obs]),
      obsm: new Map([...analysis.obsm, ...placed.obsm]),
      uns: placed.obsm.size === 0 ? new Map() : tissueEntries([{ name: region, images: new Map(), scaleFactors: [['microns_per_pixel', 1]] }]),
      notes: photograph === undefined ? [] : [`The photograph of the tissue (${photograph.slice(base.length)}) is not shown: it is a JPEG 2000 image, which Cellucid does not read.`],
    },
  });
}

/** The Xenium folder entry of `LAYOUT_VIEWS`: a folder whose matrix is one HDF5 file. */
export const XENIUM_VIEW = Object.freeze({
  recognize: recognizeTenxRoot,
  openingPaths: TENX_OPENING_PATHS,
  view: xeniumView,
  readerFormat: TENX_H5_FORMAT,
  matrixNames: Object.freeze(['cell_feature_matrix.h5']),
  sample: 'Xenium region',
});
