/**
 * What Space Ranger writes of a slide beside its matrix (`outs/spatial/`),
 * as scanpy's `read_visium` reads it:
 *
 * | In `spatial/` | Holds | Becomes |
 * | --- | --- | --- |
 * | `tissue_positions.csv` (Space Ranger 2 and later) | `barcode,in_tissue,array_row,array_col,pxl_row_in_fullres,pxl_col_in_fullres` | `obsm['spatial']`; `obs['in_tissue']`, `obs['array_row']`, `obs['array_col']` |
 * | `tissue_positions_list.csv` (Space Ranger 1) | the same six columns, no header line | the same |
 * | `tissue_positions.parquet` (Visium HD) | the same six columns, a row a bin | the same |
 * | `tissue_hires_image.png`, `tissue_lowres_image.png` | the slide's picture in two sizes | `uns['spatial'][<library>]['images']['hires']` and `['lowres']` |
 * | `scalefactors_json.json` | numbers: each picture's scale, a spot's width | `uns['spatial'][<library>]['scalefactors']` |
 *
 * A spot's position is its pixel's column and row (x, y) in the
 * full-resolution image. Every spot of the slide is listed; rows are matched
 * to the matrix by barcode, and a cell not listed has no position and no
 * place on the grid. The library is the one the matrix file names. A picture
 * is decoded when it is first shown (`image-file.js`).
 *
 * A Visium HD slide is written once for each resolution
 * (`resolutionsOf`), each a folder with its matrix and its `spatial/`: the
 * bins of three sizes (`binned_outputs/square_008um/`), and the cells found
 * in the picture (`segmented_outputs/`), which have no positions but
 * outlines (`cell_segmentations.geojson`): a cell is at the middle of its
 * own (`cell-outlines.js`).
 *
 * @module data/anndata/views/space-ranger
 */

import { ByteCache } from '../../../formats/io/byte-cache.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { readOutlinePlaces } from './cell-outlines.js';
import { readCellTable, readJsonRecord } from './folder-files.js';
import { pngArray } from './image-file.js';
import { LayoutRefusal } from './refusal.js';
import { joinPath, obsColumn, obsmArray, tissueEntries } from './view-nodes.js';

/** The spots' positions; the older name has no header line. */
const POSITIONS = /^spatial\/tissue_positions(_list)?\.(?:csv|parquet)$/;
const OUTLINES = 'cell_segmentations.geojson';
/** The name Space Ranger gives the cell an outline is of. */
const cellNameOf = ({ cell_id: id }) => `cellid_${String(id).padStart(9, '0')}-1`;
const IMAGE = /^spatial\/tissue_(hires|lowres)_image\.png$/;
const SCALE_FACTORS = 'spatial/scalefactors_json.json';

/** The columns of the positions after the barcode, by their place: every release writes the same six. */
const GRID = Object.freeze({ in_tissue: 1, array_row: 2, array_col: 3 });
const PIXEL_ROW = 4;
const PIXEL_COLUMN = 5;

/** The folder of one resolution of a Visium HD slide: bins of so many micrometers a side, or cells. */
const RESOLUTION = /^(.*?)(?:(?:binned_outputs\/)?(square_\d+um)|(?:segmented_outputs))\/$/;
/** The bins 10x starts from. */
const FIRST_BINS = 8;

/** The micrometers a side of the bins that a name says it is of (`square_008um`), or null. */
export function binSizeOf(name) {
  const found = /square_0*(\d+)um$/.exec(name);
  return found === null ? null : Number(found[1]);
}

/** Which resolution of a slide comes first: the bins 10x starts from, then the cells (null), then the other bins, the largest first: there are the fewest. */
export function compareBinSizes(left, right) {
  const rank = size => (size === FIRST_BINS ? 0 : size === null ? 1 : 2);
  return rank(left) - rank(right) || right - left;
}

/**
 * The resolutions of one Visium HD slide, where a folder's matrices are
 * those: each with its name, the likeliest first; null for any others.
 *
 * @template {{base: string}} Matrix
 * @param {ReadonlyArray<Matrix>} matrices
 * @returns {{what: string, matrices: Array<Matrix & {label: string}>}|null}
 */
export function resolutionsOf(matrices) {
  const read = matrices.map(({ base }) => RESOLUTION.exec(base));
  if (read.some(found => found === null || found[1] !== read[0][1])) return null;
  return {
    what: 'resolution',
    matrices: matrices
      .map((matrix, index) => ({ matrix, size: binSizeOf(read[index][2] ?? '') }))
      .sort((left, right) => compareBinSizes(left.size, right.size))
      .map(({ matrix, size }) => ({ ...matrix, label: size === null ? 'segmented cells' : `${size} µm bins` })),
  };
}

/** @typedef {{path: string, file: Object}} Found - A file of the folder: its path below it, and the file */

/**
 * The files of a slide in a folder: its positions, or the outlines of its
 * cells, its pictures by their size's name, its scale factors; null where there is none.
 *
 * @param {Map<string, Object>} files
 * @param {string} base - The folder of the matrix file, `''` or ending in `/`
 * @returns {{positions: (Found & {header: boolean})|null, outlines: Found|null, images: Map<string, Found>, scaleFactors: Found|null}}
 */
function slideFilesOf(files, base) {
  const found = { positions: null, outlines: null, images: new Map(), scaleFactors: null };
  for (const [path, file] of files) {
    if (!path.startsWith(base)) continue;
    const inside = path.slice(base.length);
    const positions = POSITIONS.exec(inside);
    const image = IMAGE.exec(inside);
    if (positions !== null) {
      // Of both names, the one that names its columns.
      if (found.positions === null || !found.positions.header) found.positions = { path, file, header: positions[1] === undefined };
    } else if (image !== null) {
      found.images.set(image[1], { path, file });
    } else if (inside === OUTLINES) {
      found.outlines = { path, file };
    } else if (inside === SCALE_FACTORS) {
      found.scaleFactors = { path, file };
    }
  }
  return found;
}

/** The grid's columns and the positions of the cells, from the table of every spot (`readCellTable`). */
function placesOf(table, nCells, path) {
  const [x, y] = [table.numbers[PIXEL_COLUMN] ?? null, table.numbers[PIXEL_ROW] ?? null];
  if (x === null || y === null) {
    throw new LayoutRefusal(`${path} holds no spot positions: its fifth and sixth columns must be the pixel row and column of each spot.`, { reason: 'outs-csv' });
  }
  const positions = allocateTypedArray(Float64Array, nCells * 2, 'Spot positions').fill(Number.NaN);
  for (let row = 0; row < table.rows; row++) {
    const cell = table.rowOf[row];
    if (cell < 0) continue;
    positions[cell * 2] = x[row];
    positions[cell * 2 + 1] = y[row];
  }
  const obs = new Map();
  for (const [name, column] of Object.entries(GRID)) {
    const numbers = table.numbers[column];
    if (numbers === null) continue;
    const values = allocateTypedArray(Float64Array, nCells, 'Places of the spots').fill(Number.NaN);
    for (let row = 0; row < table.rows; row++) if (table.rowOf[row] >= 0) values[table.rowOf[row]] = numbers[row];
    // Whole numbers, as they are written, unless a cell has none.
    const whole = values.every(value => Number.isInteger(value));
    obs.set(name, obsColumn(name, { kind: 'numbers', values: whole ? Int32Array.from(values) : values }));
  }
  return { obs, obsm: new Map([['spatial', obsmArray('spatial', positions, 2)]]) };
}

/**
 * The slide of a Space Ranger folder, as obs columns, obsm arrays and `uns`
 * entries of the matrix's cells; each empty where the folder holds none.
 *
 * @param {{files: Map<string, Object>, base: string, library: string, cells: import('../../../utils/string-index.js').StringIndex,
 *   readerOf: (file: Object) => {size: number, read: Function}, decodedBudget: import('../../../formats/io/decoded-budget.js').DecodedBudget}} folder -
 *   `library`: the name the slide is kept under; `cells`: the matrix's barcodes; `decodedBudget`: the store's, which the pictures' pixels count against
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} options
 * @returns {Promise<{obs: Map<string, Function>, obsm: Map<string, Function>, uns: Map<string, Function>}>}
 */
export async function readSlide({ files, base, library, cells, readerOf, decodedBudget }, options) {
  const { positions, outlines, images, scaleFactors } = slideFilesOf(files, base);
  let places = { obs: new Map(), obsm: new Map() };
  if (positions !== null) {
    places = placesOf(await readCellTable(readerOf(positions.file), positions.path, { cells, header: positions.header, ...options }), cells.size, positions.path);
  } else if (outlines !== null) {
    const centers = await readOutlinePlaces(readerOf(outlines.file), outlines.path, { cells, nameOf: cellNameOf, ...options });
    places.obsm.set('spatial', obsmArray('spatial', centers, 2));
  }
  if (images.size === 0 && scaleFactors === null) return { ...places, uns: new Map() };
  const decoded = new ByteCache(decodedBudget);
  const pictures = new Map();
  for (const [name, { path: label, file }] of images) {
    const picture = await pngArray({ path: `${joinPath('/uns/spatial', library)}/images/${name}`, reader: readerOf(file), label, decoded }, options);
    if (picture !== null) pictures.set(name, () => picture);
  }
  const factors = scaleFactors === null ? {} : await readJsonRecord(readerOf(scaleFactors.file), scaleFactors.path, 'scale factors', options);
  return { ...places, uns: tissueEntries([{ name: library, images: pictures, scaleFactors: Object.entries(factors).filter(([, value]) => typeof value === 'number') }]) };
}
