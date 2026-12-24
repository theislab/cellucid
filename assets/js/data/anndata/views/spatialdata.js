/**
 * A SpatialData store (scverse's `spatialdata`, Zarr v2 and v3), presented
 * as the AnnData of one of its tables, every array read in place:
 *
 * | In the store | Becomes |
 * | --- | --- |
 * | `tables/<name>`, an AnnData; of several, the one asked for | the dataset |
 * | `shapes/<region>/shapes.parquet`, where the table holds no `obsm['spatial']` | `obsm['spatial']`: each cell at its point, or at the centroid of its outline |
 * | `images/<name>/<level>` (OME-Zarr: colors, rows, columns) | `uns['spatial'][<region>]['images']`, each region a section |
 *
 * A table says which regions its rows are of (`region`, `region_key`) and
 * which shape of a region each row is (`instance_key`). A region and an
 * image each say how they lie in one coordinate system or in several; where
 * they share one, the image is placed on the region's own coordinates, in
 * which the places are counted (`placementOf`, `data/tissue.js`). An image
 * that is turned or sheared against them is not drawn, and is named.
 *
 * Of the images of a region the finest is shown: the others are its smaller
 * copies, or pictures of other stains, which are named. An image of three
 * colors is drawn in them, and so is one whose fourth is how opaque a pixel
 * is; of any other number of channels the first is drawn in gray.
 *
 * @module data/anndata/views/spatialdata
 */

import { isArrayNode, isGroup } from '../../../formats/store.js';
import { openParquet } from '../../../formats/parquet/index.js';
import { ParquetUnsupportedError } from '../../../formats/parquet/errors.js';
import { readWkb } from '../../../formats/wkb.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { placementKey } from '../../tissue.js';
import { attributeValue, child, encodingType, frameRows, textArrayOf } from '../elements.js';
import { centerOf } from './cell-outlines.js';
import { LayoutRefusal } from './refusal.js';
import { binSizeOf, compareBinSizes } from './space-ranger.js';
import { encodingAttrs, groupWith, joinPath, obsmArray, rowWindowArray, tissueEntries, viewGroup } from './view-nodes.js';

/** How the AnnData reader names a SpatialData store in messages. */
const SPATIALDATA_FORMAT = Object.freeze({ storage: 'Zarr', file: 'SpatialData Zarr' });

/**
 * Whether a store root is a SpatialData store: it says so, as spatialdata
 * has written since its version 0.3, or it keeps tables and is no AnnData.
 */
function isSpatialDataRoot(root) {
  if (!isGroup(root)) return false;
  return attributeValue(root, 'spatialdata_attrs') !== undefined || (isGroup(root.get('tables')) && !['obs', 'var', 'X'].some(key => root.has(key)));
}

/** The tables of a store that hold cells, the likeliest first: of the bins of a Visium HD slide those 10x starts from. */
function tablesOf(root) {
  const tables = child(root, 'tables');
  const names = isGroup(tables) ? tables.keys().filter(name => isGroup(tables.get(name))) : [];
  if (names.length === 0) {
    throw new LayoutRefusal('This SpatialData store holds no table, so no cells to show: it needs one that counts something for its shapes or labels (sdata.tables).', { reason: 'no-tables' });
  }
  return names.sort((a, b) => compareBinSizes(binSizeOf(a), binSizeOf(b)));
}

/** A map of the plane: x' = a·x + b·y + e, y' = c·x + d·y + f. @typedef {readonly [number, number, number, number, number, number]} PlaneMap */

const IDENTITY = /** @type {PlaneMap} */ (Object.freeze([1, 0, 0, 1, 0, 0]));

/** `first`, then `next`. @param {PlaneMap} first @param {PlaneMap} next @returns {PlaneMap} */
function then([a, b, c, d, e, f], [A, B, C, D, E, F]) {
  return [A * a + B * c, A * b + B * d, C * a + D * c, C * b + D * d, A * e + B * f + E, C * e + D * f + F];
}

/** The way back, or null where there is none. @param {PlaneMap} map @returns {PlaneMap|null} */
function inverseOf([a, b, c, d, e, f]) {
  const area = a * d - b * c;
  return area === 0 || !Number.isFinite(area) ? null : [d / area, -b / area, -c / area, a / area, (b * f - d * e) / area, (c * e - a * f) / area];
}

/**
 * What a transformation of NGFF does to x and y, or null where it is of a
 * kind not read here.
 *
 * @param {any} transformation
 * @param {ReadonlyArray<string>} axes - The names of the axes it takes, in order, where it does not say them
 * @returns {PlaneMap|null}
 */
function planeMapOf(transformation, axes) {
  const named = system => system?.axes?.map(axis => axis.name ?? axis);
  const from = named(transformation?.input) ?? axes;
  const to = named(transformation?.output) ?? from;
  const [x, y] = ['x', 'y'].map(axis => from.indexOf(axis));
  if (x < 0 || y < 0) return null;
  switch (transformation?.type) {
    case 'identity': return IDENTITY;
    case 'scale': return [transformation.scale[x], 0, 0, transformation.scale[y], 0, 0];
    case 'translation': return [1, 0, 0, 1, transformation.translation[x], transformation.translation[y]];
    case 'affine': {
      const [across, down] = ['x', 'y'].map(axis => transformation.affine[to.indexOf(axis)]);
      return across === undefined || down === undefined ? null : [across[x], across[y], down[x], down[y], across[from.length], down[from.length]];
    }
    case 'sequence': {
      let whole = IDENTITY;
      for (const part of transformation.transformations) {
        const map = planeMapOf(part, from);
        if (map === null) return null;
        whole = then(whole, map);
      }
      return whole;
    }
    default: return null;
  }
}

/** How an element lies in each coordinate system it names. @returns {Map<string, PlaneMap|null>} */
function systemsOf(transformations, axes) {
  return new Map((Array.isArray(transformations) ? transformations : []).map(each => [String(each?.output?.name), planeMapOf(each, axes)]));
}

/** What an OME-Zarr group says of its image: the first of its `multiscales` (in version 0.5 below `ome`), or null. */
function multiscaleOf(group) {
  const { ome = null, multiscales = ome?.multiscales, omero = ome?.omero } = group?.attrs ?? {};
  const [first] = Array.isArray(multiscales) ? multiscales : [];
  return first === undefined ? null : { ...first, axes: (first.axes ?? []).map(axis => axis.name ?? axis), channels: omero?.channels ?? [] };
}

/** How the region a table is of lies in each coordinate system: a set of shapes, or an image of labels. */
function regionSystems(root, region) {
  const shapes = child(child(root, 'shapes'), region);
  if (shapes !== null) return systemsOf(attributeValue(shapes, 'coordinateTransformations'), attributeValue(shapes, 'axes') ?? ['x', 'y']);
  const labels = multiscaleOf(child(child(root, 'labels'), region));
  return systemsOf(labels?.coordinateTransformations, labels?.axes ?? []);
}

/**
 * An image of the store as a region's: each stored size, and how its pixels
 * lie on the region's own coordinates; null where the two share no
 * coordinate system.
 *
 * @typedef {{name: string, group: any, multiscale: any, pixel: PlaneMap|null}} RegionImage - `pixel`: where the pixels of the image, as its transformations count them, lie; null: not said in a way read here
 */

/** @returns {RegionImage[]} */
function imagesOf(root, region) {
  const back = [...regionSystems(root, region)].map(([system, map]) => [system, map === null ? null : inverseOf(map)]);
  const images = child(root, 'images');
  return (isGroup(images) ? images.keys() : []).flatMap(name => {
    const group = images.get(name);
    const multiscale = multiscaleOf(group);
    if (multiscale === null) return [];
    const placed = systemsOf(multiscale.coordinateTransformations, multiscale.axes);
    const shared = back.filter(([system]) => placed.has(system));
    if (shared.length === 0) return [];
    const [system, inverse] = shared.find(([each, map]) => map !== null && placed.get(each) !== null) ?? shared[0];
    const map = placed.get(system) ?? null;
    return [{ name, group, multiscale, pixel: map === null || inverse === null ? null : then(map, inverse) }];
  });
}

/** Whether a map only stretches and moves, both axes keeping their way. @param {PlaneMap} map */
const isUpright = ([a, b, c, d]) => a > 0 && d > 0 && Math.abs(b) <= a * 1e-6 && Math.abs(c) <= d * 1e-6;

/**
 * The stored sizes of an image, each with where it lies. All cover the same
 * picture, so a pixel of a smaller one is as many of the first's as their
 * sizes say: as spatialdata lays them, which passes over what is written of
 * each (it is of the middles of the pixels, or is not there).
 */
function sizesOf({ name, group, multiscale, pixel }) {
  const { axes, datasets = [] } = multiscale;
  const stored = datasets.map(({ path }) => ({ path: String(path), array: group.get(String(path)) })).filter(({ array }) => isArrayNode(array));
  const extents = ({ shape }) => ['x', 'y'].map(axis => shape[axes.indexOf(axis)]);
  return stored.map(({ path, array }) => {
    const [across, down] = extents(array).map((extent, axis) => extents(stored[0].array)[axis] / extent);
    return { key: stored.length === 1 ? name : `${name}_${path}`, array, map: then([across, 0, 0, down, 0, 0], pixel) };
  });
}

/** What the scale factors say of where one stored size lies (`placementOf`, `data/tissue.js`). */
function placementEntry(key, [a, , , d, e, f]) {
  const square = Math.abs(a - d) <= a * 1e-6 && Math.max(Math.abs(e), Math.abs(f)) <= a * 1e-6;
  return square ? [`tissue_${key}_scalef`, 1 / a] : [placementKey(key), [1 / a, 1 / d, e, f]];
}

/** How many of an image's channels are drawn, the first ones: three in color, one in gray. */
function channelsDrawn({ axes, channels }, array) {
  const held = axes.indexOf('c') === 0 ? array.shape[0] : 1;
  // spatialdata names the channels of a picture with opacity so.
  const opacity = held === 4 && channels.map(({ label }) => String(label).toLowerCase()).join('') === 'rgba';
  return { held, drawn: held === 3 || opacity ? 3 : 1 };
}

/** The endings spatialdata-io gives the sizes of one picture of a slide. */
const SIZE_NAME = /_(hires|lowres|full)_image$/;

/**
 * The picture of a region: the finest of its images, its stored sizes and
 * what places them; what is not shown is added to `notes`.
 *
 * @returns {{images: Map<string, () => Object>, scaleFactors: Array<[string, number|number[]]>}}
 */
function pictureOf(root, region, notes) {
  const all = imagesOf(root, region);
  const upright = all.filter(({ pixel }) => pixel !== null && isUpright(pixel)).map(image => ({ ...image, sizes: sizesOf(image) })).filter(({ sizes }) => sizes.length > 0)
    .sort((a, b) => a.sizes[0].map[0] - b.sizes[0].map[0]);
  const turned = all.filter(({ pixel }) => pixel === null || !isUpright(pixel)).map(({ name }) => name);
  if (turned.length > 0) notes.push(`Not shown under ${region}: ${turned.join(', ')}. Cellucid draws an image only where it lies upright on the cells, not turned, mirrored or sheared.`);
  const [shown, ...others] = upright;
  if (shown === undefined) return { images: new Map(), scaleFactors: [] };
  const apart = others.filter(({ name }) => name.replace(SIZE_NAME, '') !== shown.name.replace(SIZE_NAME, '')).map(({ name }) => name);
  if (apart.length > 0) notes.push(`Under ${region} its finest image is shown, ${shown.name}; not ${apart.join(', ')}.`);
  const { held, drawn } = channelsDrawn(shown.multiscale, shown.sizes[0].array);
  if (held > 1 && drawn === 1) {
    const [first] = shown.multiscale.channels;
    notes.push(`${shown.name} has ${formatCountOf(held, 'channel')}; the first${first?.label === undefined ? '' : ` (${first.label})`} is shown, in gray.`);
  }
  return {
    images: new Map(shown.sizes.map(({ key, array }) => [key, () => (held === drawn ? array : rowWindowArray(array, { start: 0, count: drawn }))])),
    scaleFactors: shown.sizes.map(({ key, map }) => placementEntry(key, map)),
  };
}

/** The values of an obs column, whole: numbers, or text; null for a column of neither. */
async function columnValues(node, options) {
  if (isGroup(node) && encodingType(node) === 'categorical') {
    const [codes, categories] = await Promise.all([node.get('codes').read(undefined, options), columnValues(node.get('categories'), options)]);
    return categories === null ? null : Array.from(codes, code => categories[Number(code)] ?? null);
  }
  const array = textArrayOf(node) ?? node;
  return isArrayNode(array) && array.shape.length === 1 ? array.read(undefined, options) : null;
}

/** The names of a table's shapes: the index of a data frame written by pandas, which is a column of the file or a range. */
async function shapeNames(file) {
  const [index] = JSON.parse(file.about.get('pandas') ?? '{}').index_columns ?? [];
  if (typeof index !== 'string') return row => (index?.start ?? 0) + row * (index?.step ?? 1);
  const column = await file.readColumn(index);
  if (column.kind !== 'bytes') return row => Number(column.values[row]);
  const { codes, entries: { bytes, ends } } = column;
  const text = new TextDecoder();
  return row => (codes[row] < 0 ? null : text.decode(bytes.subarray(codes[row] === 0 ? 0 : ends[codes[row] - 1], ends[codes[row]])));
}

/** The middle of each shape of a file, x then y, or null where it has none. */
async function shapeCenters(file, path) {
  if (file.names.includes('geometry.x')) {
    const [x, y] = await Promise.all(['geometry.x', 'geometry.y'].map(name => file.readColumn(name)));
    return row => [x.values[row], y.values[row]];
  }
  if (!file.names.includes('geometry')) {
    throw new ParquetUnsupportedError('GeoArrow outlines', `${path} holds outlines as lists (GeoArrow); spatialdata writes them readable here with sdata.write(new_path, shapes_geometry_encoding='WKB').`);
  }
  const { codes, entries: { bytes, ends } } = await file.readColumn('geometry');
  return row => (codes[row] < 0 ? null : centerOf(readWkb(bytes, codes[row] === 0 ? 0 : ends[codes[row] - 1], ends[codes[row]])));
}

/** Where the shapes of a region are kept. */
const shapesPath = region => `shapes/${region}/shapes.parquet`;

/** The shapes of a region as a Parquet table, or null where it is none. */
async function openShapes(root, region, options) {
  const path = shapesPath(region);
  const file = child(child(root, 'shapes'), region) === null ? null : await root.file(path, options);
  return file === null ? null : openParquet(file, { label: path, ...options });
}

/**
 * The places of a table's cells: where the shape of each lies, NaN where its
 * region has none of its name; null where no region is a set of shapes.
 *
 * @returns {Promise<Float64Array|null>}
 */
async function placesOf(root, obs, { regions, regionKey, instanceKey }, notes, options) {
  const files = new Map();
  for (const region of regions) {
    try {
      const file = await openShapes(root, region, options);
      if (file !== null) files.set(region, { file, nameOf: await shapeNames(file), centerAt: await shapeCenters(file, shapesPath(region)) });
    } catch (error) {
      if (!(error instanceof ParquetUnsupportedError)) throw error;
      notes.push(`The places of ${region} are not read: ${error.message}`);
    }
  }
  const instances = files.size === 0 ? null : await columnValues(child(obs, instanceKey), options);
  if (instances === null) return null;
  const regionOf = regions.length === 1 ? null : await columnValues(child(obs, regionKey), options);
  const places = allocateTypedArray(Float64Array, instances.length * 2, 'Places of the cells').fill(Number.NaN);
  // A number stands in a table as one and among the names of the shapes as another width of it, or as text.
  const same = value => (typeof value === 'bigint' ? Number(value) : value);
  for (const [region, { file, nameOf, centerAt }] of files) {
    /** @type {Map<string|number, number>|null} */
    let shapes = null;
    let next = 0;
    for (let row = 0; row < instances.length; row++) {
      if (regionOf !== null && regionOf[row] !== region) continue;
      const instance = same(instances[row]);
      // The shapes stand in the order of the rows, as every writer met has them; a name is looked up where they do not.
      let at = next < file.rows && nameOf(next) === instance ? next : -1;
      if (at < 0) {
        if (shapes === null) {
          shapes = new Map();
          for (let i = 0; i < file.rows; i++) shapes.set(nameOf(i), i);
        }
        at = shapes.get(instance) ?? -1;
      }
      next = at + 1;
      const center = at < 0 ? null : centerAt(at);
      if (center !== null) places.set(center, row * 2);
    }
  }
  return places;
}

/** The first and the last of a column's values. */
async function endsOf(array, rows, options) {
  const values = await Promise.all([0, rows - 1].map(row => array.read([[row, row + 1]], options)));
  return values.map(([value]) => Number(value));
}

/**
 * What the grid of a 10x slide says of a region: how wide a spot of Visium
 * is, twice the radius its circles share; or the side of a bin of Visium HD,
 * told by its name, and with it the length of a unit.
 *
 * @returns {Promise<Array<[string, number]>>} Scale factors, as Space Ranger names them
 */
async function gridFactors(root, region, { obs, spatial, rows, only }, options) {
  const grid = ['array_row', 'array_col'].map(key => child(obs, key));
  if (rows < 2 || !grid.every(isArrayNode)) return [];
  const bin = binSizeOf(region);
  if (bin !== null) {
    if (!only || !isArrayNode(spatial)) return [];
    // Two bins so many apart on the grid lie so far apart on the slide.
    const apart = await Promise.all(grid.map(async array => endsOf(array, rows, options)));
    const bins = Math.hypot(...apart.map(([first, last]) => last - first));
    const [first, last] = await Promise.all([0, rows - 1].map(row => spatial.read([[row, row + 1], [0, 2]], options)));
    const side = Math.hypot(Number(last[0]) - Number(first[0]), Number(last[1]) - Number(first[1])) / bins;
    return side > 0 && Number.isFinite(side) ? [['spot_diameter_fullres', side], ['microns_per_pixel', bin / side]] : [];
  }
  const shapes = await openShapes(root, region, options);
  if (shapes === null || !shapes.names.includes('radius')) return [];
  const { values, missing } = /** @type {{values: ArrayLike<number>, missing: Uint8Array|null}} */ (await shapes.readColumn('radius'));
  const [radius] = Array.from({ length: 1 }, (_, row) => values[row]);
  return missing === null && radius > 0 && Array.prototype.every.call(values, value => value === radius) ? [['spot_diameter_fullres', radius * 2]] : [];
}

/**
 * The AnnData view of one table of a SpatialData store.
 *
 * @param {any} root
 * @param {{dataset: string, signal?: AbortSignal|null, activity?: Object|null}} context - `dataset`: the table's name
 * @returns {Promise<Object>}
 */
async function spatialDataView(root, { dataset, signal = null, activity = null }) {
  const options = { signal, activity };
  const table = root.get('tables').get(dataset);
  const [obs, obsm, uns] = ['obs', 'obsm', 'uns'].map(key => child(table, key));
  const rows = frameRows(obs);
  const said = key => attributeValue(table, key) ?? null;
  const annotated = {
    regions: [said('region') ?? []].flat().map(String), regionKey: String(said('region_key')), instanceKey: String(said('instance_key')),
  };
  const others = tablesOf(root).filter(name => name !== dataset);
  /** @type {string[]} */
  const notes = others.length === 0 ? [] : [`Of the tables of this store ${dataset} is open; not ${others.join(', ')}.`];
  const added = { obsm: new Map(), uns: new Map() };
  let spatial = child(obsm, 'spatial');
  if (spatial === null && rows !== null) {
    const places = await placesOf(root, obs, annotated, notes, options);
    if (places !== null) {
      added.obsm.set('spatial', obsmArray('spatial', places, 2));
      spatial = added.obsm.get('spatial')();
    }
  }
  // What the table keeps of its tissue itself stands; without the places of the cells an image has nothing to lie under.
  if (spatial !== null && annotated.regions.length > 0 && child(uns, 'spatial') === null) {
    const sections = [];
    for (const region of annotated.regions) {
      const { images, scaleFactors } = pictureOf(root, region, notes);
      const factors = await gridFactors(root, region, { obs, spatial, rows, only: annotated.regions.length === 1 }, options);
      sections.push({ name: region, images, scaleFactors: [...scaleFactors, ...factors] });
    }
    added.uns = tissueEntries(sections);
  }
  const extended = (key, group) => () => (group === null
    ? viewGroup({ path: joinPath('/', key), attrs: encodingAttrs('dict'), children: added[key] })
    : groupWith(group, added[key]));
  const children = () => new Map([
    ...table.keys().map(key => [key, () => table.get(key)]),
    ...[['obsm', obsm], ['uns', uns]].filter(([key]) => added[key].size > 0).map(([key, group]) => [key, extended(key, group)]),
  ]);
  return viewGroup({
    path: '/', real: table, attrs: table.attrs, children,
    close: reason => root.close?.(reason),
    extra: { notes },
  });
}

/** The SpatialData Zarr entry of `LAYOUT_VIEWS`. */
export const SPATIALDATA_VIEW = Object.freeze({
  recognize: async root => isSpatialDataRoot(root),
  openingPaths: Object.freeze([]),
  datasetsOf: tablesOf,
  sample: 'table',
  view: spatialDataView,
  readerFormat: SPATIALDATA_FORMAT,
});
