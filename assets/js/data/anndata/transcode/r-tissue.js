/**
 * What an R object keeps of a tissue, as an AnnData keeps it: where its cells
 * lie (`obsm['spatial']`, x then y, down the image) and the images they lie
 * on (`uns['spatial']`, as Scanpy keeps them, which `reader/tissue.js` reads).
 * cellucid-r's `cellucid_prepare()` and `cellucid_view()` read an object by
 * the same rules (`R/tissue-images.R`):
 *
 * | Seurat | SpatialExperiment | becomes |
 * | --- | --- | --- |
 * | `images$<i>`: Visium v1's `coordinates`, Visium v2's and a FOV's centroids | `int_colData$spatialCoords` | `obsm['spatial']` (`placeTissue`) |
 * | `images$<i>@image` and `@scale.factors` | `int_metadata$imgData`, a row an image held in the object | `uns['spatial'][<i> or the sample]` |
 *
 * An image kept as a file or a link beside the object (a `StoredSpatialImage`)
 * is not in the `.rds`, and is named in a note.
 *
 * @module data/anndata/transcode/r-tissue
 */

import { portableElementName } from '../write/names.js';
import { bytesOfHex } from '../../../utils/hex-color.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { attribute, classesOf, dataFrameOf, dimOf, dimnamesOf, item, namedItems, scalarString, strings, vectorNumbers, vectorValues } from './r-values.js';

/**
 * The longest side of the smaller image Space Ranger writes, in pixels: a
 * Seurat object keeps one image and does not say which of the two it is.
 */
const LOWRES_IMAGE_SIDE = 600;

/** The colors of a pixel that are drawn: red, green and blue; a fourth value is an opacity. */
const DRAWN_COLORS = 3;

/** The columns of `spatialCoords` that say themselves which is x and which y. */
const PIXEL_COLUMNS = Object.freeze(['pxl_col_in_fullres', 'pxl_row_in_fullres']);

/** @typedef {{readRegion: import('./space.js').RegionReader}} ReadContext */

/** One section of `uns['spatial']`: its images as bytes, row-major, and its scale factors. @typedef {{images: Record<string, {$array: Uint8Array, shape: number[]}>, scalefactors: Record<string, number>}} Section */

/**
 * Adds the positions of a tissue to the arrays of the cells: `spatial`, or
 * `X_spatial`, the key's other spelling, where one of several assays or
 * experiments has that name in any case (Seurat calls a slide's assay
 * `Spatial`). A MuData keeps each modality's mask of cells in `obsm` under
 * the modality's name, and a store's folder on macOS or Windows holds one of
 * two names that differ in case. An array the object keeps under the key
 * itself stays.
 *
 * @param {Array<{name: string}>} obsm - What the object keeps of its cells; the positions are added to it
 * @param {Object|null} positions - `seuratPositions`, `experimentPositions`
 * @param {ReadonlyArray<string>} modalities - The assays or experiments read
 */
export function placeTissue(obsm, positions, modalities) {
  if (positions === null) return;
  const taken = modalities.length > 1 && modalities.some(name => name.toLowerCase() === 'spatial');
  const name = taken ? 'X_spatial' : 'spatial';
  if (!obsm.some(entry => entry.name === name)) obsm.push({ name, ...positions });
}

/**
 * Spot and cell positions of a Seurat object's images (Visium v1
 * `coordinates`, Visium v2 and FOV centroids), placed by cell name
 * (`placeTissue`), or null.
 */
export async function seuratPositions(root, cellIndex, nObs, context, notes) {
  const images = namedItems(attribute(root, 'images'));
  if (images.length === 0) return null;
  const out = allocateTypedArray(Float64Array, nObs * 2, 'Image spot positions').fill(NaN);
  let found = false;
  for (const { name, value } of images) {
    const coordinates = await dataFrameOf(attribute(value, 'coordinates'), context);
    if (coordinates !== null && coordinates.rowNames !== null) {
      const x = coordinates.columns.find(column => column.name === 'imagecol')?.node;
      const y = coordinates.columns.find(column => column.name === 'imagerow')?.node;
      if (x && y) {
        const xs = await vectorNumbers(x, context);
        const ys = await vectorNumbers(y, context);
        coordinates.rowNames.forEach((cell, index) => {
          const at = cellIndex.get(cell);
          if (at === undefined) return;
          out[at] = xs[index];
          out[nObs + at] = ys[index];
          found = true;
        });
        continue;
      }
    }
    const centroids = item(attribute(value, 'boundaries'), 'centroids');
    const coords = attribute(centroids, 'coords');
    const cells = strings(attribute(centroids, 'cells'));
    if (coords !== null && cells !== null) {
      const values = await vectorNumbers(coords, context);
      const rows = dimOf(coords)?.[0] ?? 0;
      // A Visium image made by Seurat before 5.4 holds the image's row first,
      // unmarked; from then on x is the column (`coords_x_orientation`).
      const rowFirst = classesOf(value)[0] === 'VisiumV2' && scalarString(attribute(value, 'coords_x_orientation')) !== 'horizontal';
      const [x, y] = rowFirst ? [rows, 0] : [0, rows];
      cells.forEach((cell, index) => {
        const at = cellIndex.get(cell);
        if (at === undefined || index >= rows) return;
        out[at] = values[x + index];
        out[nObs + at] = values[y + index];
        found = true;
      });
      continue;
    }
    notes.push(`images$${name} (${classesOf(value)[0] ?? 'image'}) holds no positions Cellucid reads.`);
  }
  return found ? { rows: nObs, columns: 2, values: out } : null;
}

/**
 * An array of pixels R holds by column (rows, then columns, then colors) as
 * the bytes the app draws, row-major: gray, or three colors without an opacity.
 */
function drawnBytes(values, [height, width, colors], fractions) {
  const kept = colors > DRAWN_COLORS ? DRAWN_COLORS : colors;
  const bytes = allocateTypedArray(Uint8ClampedArray, height * width * kept, 'A tissue image');
  for (let color = 0; color < kept; color++) {
    for (let x = 0; x < width; x++) {
      const from = height * (x + width * color);
      for (let y = 0; y < height; y++) bytes[(y * width + x) * kept + color] = fractions ? values[from + y] * 255 : values[from + y];
    }
  }
  return { $array: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), shape: kept === 1 ? [height, width] : [height, width, kept] };
}

/**
 * The images of a Seurat object's slides, each a section by its name; empty
 * for an object with none.
 *
 * @param {any} root
 * @param {ReadContext} context
 * @returns {Promise<Record<string, Section>>}
 */
export async function seuratSections(root, context) {
  /** @type {Record<string, Section>} */
  const sections = {};
  const taken = new Set();
  for (const { name, value } of namedItems(attribute(root, 'images'))) {
    const pixels = attribute(value, 'image');
    const factors = attribute(value, 'scale.factors');
    const dim = dimOf(pixels);
    if (name === null || factors === null || dim?.length !== 3 || ![1, 3, 4].includes(dim[2]) || !['double', 'integer'].includes(pixels.kind)) continue;
    const said = {};
    for (const { name: key, value: factor } of namedItems(factors)) {
      const number = factor?.length === 1 ? Number((await vectorValues(factor, context))?.[0]) : NaN;
      if (Number.isFinite(number)) said[key] = number;
    }
    /** @type {Array<[string, number|undefined]>} */
    const scales = [
      // Seurat before 5.1 keeps the scale of `hires` in place of the spot's width.
      ['spot_diameter_fullres', said.spot === said.hires ? undefined : said.spot],
      ['fiducial_diameter_fullres', said.fiducial],
      ['tissue_hires_scalef', said.hires],
      ['tissue_lowres_scalef', said.lowres],
    ];
    const size = Math.max(dim[0], dim[1]) <= LOWRES_IMAGE_SIDE ? 'lowres' : 'hires';
    sections[portableElementName(name, taken)] = {
      images: { [size]: drawnBytes(await vectorValues(pixels, context), /** @type {[number, number, number]} */ (dim), pixels.kind === 'double') },
      scalefactors: Object.fromEntries(scales.filter(entry => entry[1] !== undefined)),
    };
  }
  return sections;
}

/**
 * A SpatialExperiment's positions (`placeTissue`), x then y where its
 * columns say which is which; null for an object with none.
 *
 * @param {any} coords - `int_colData$spatialCoords`
 * @param {number} nCells
 * @param {ReadContext} context
 */
export async function experimentPositions(coords, nCells, context) {
  const [rows, columns] = dimOf(coords) ?? [0, 0];
  if (rows !== nCells || columns < 2 || !['double', 'integer'].includes(coords.kind)) return null;
  const values = Float64Array.from(await vectorNumbers(coords, context));
  const names = dimnamesOf(coords)[1];
  const places = PIXEL_COLUMNS.map(name => names?.indexOf(name) ?? -1);
  if (places.includes(-1)) return { rows, columns, values };
  const out = allocateTypedArray(Float64Array, rows * 2, 'Spot positions');
  places.forEach((place, at) => out.set(values.subarray(place * rows, (place + 1) * rows), at * rows));
  return { rows, columns: 2, values: out };
}

/** The bytes of an R raster (its colors as `#rrggbb` text, by row; a missing one white, as R draws it), or null for a named color. */
function rasterBytes(raster) {
  const [height, width] = dimOf(raster) ?? [0, 0];
  const colors = strings(raster);
  if (colors === null || colors.length === 0 || colors.length !== height * width) return null;
  const bytes = allocateTypedArray(Uint8Array, colors.length * 3, 'A tissue image');
  for (let at = 0; at < colors.length; at++) {
    const color = bytesOfHex(colors[at] ?? '#ffffff');
    if (color === null) return null;
    bytes.set(color, at * 3);
  }
  return { $array: bytes, shape: [height, width, 3] };
}

/**
 * The images of a SpatialExperiment's samples, each sample a section; empty
 * for an object with none.
 *
 * @param {any} imgData - `int_metadata$imgData`
 * @param {ReadContext} context
 * @param {string[]} notes
 * @returns {Promise<Record<string, Section>>}
 */
export async function experimentSections(imgData, context, notes) {
  /** @type {Record<string, Section>} */
  const sections = {};
  const table = await dataFrameOf(imgData, context);
  const columnOf = name => table?.columns.find(column => column.name === name)?.node ?? null;
  const samples = strings(columnOf('sample_id')) ?? [];
  const images = strings(columnOf('image_id')) ?? [];
  const scales = await vectorValues(columnOf('scaleFactor'), context) ?? [];
  const pixels = columnOf('data')?.items ?? [];
  // A sample's images are rows beside each other or not: each name is made one a store holds once.
  const taken = new Set();
  const nameOf = new Map([...new Set(samples)].map(sample => [sample, portableElementName(sample, taken)]));
  samples.forEach((sample, row) => {
    const raster = attribute(pixels[row], 'image');
    const image = raster === null ? null : rasterBytes(raster);
    const name = portableElementName(images[row], new Set());
    if (image === null) {
      notes.push(`imgData(x)$${sample}$${images[row]} (${classesOf(pixels[row])[0] ?? 'image'}) holds no colors in the file and was not read.`);
      return;
    }
    const section = sections[nameOf.get(sample)] ??= { images: {}, scalefactors: {} };
    section.images[name] = image;
    section.scalefactors[`tissue_${name}_scalef`] = scales[row];
  });
  return sections;
}
