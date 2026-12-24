/**
 * @fileoverview Which `obsm` arrays are a tissue: the places of the cells in
 * a section, not an embedding's axes. A tissue is shown the way up of its
 * image, with a scale bar.
 *
 * By name: scanpy and squidpy keep the places in `obsm['spatial']`, other
 * tools and R objects in `X_spatial` or `X_spatial_coords`, and an array made
 * of them is named after them (`spatial_aligned`). The sections of an array
 * laid side by side (`<name>_sections`) are what that array is, its way up
 * and its unit with it, until they are said to be otherwise. By
 * name, an array of two or three columns only: a wide `spatial_pca` holds
 * factors. The person can say otherwise of any array (`TissueArray`, the
 * action `view.tissue.set`). A line (one column) is never shown as a tissue.
 *
 * Row 0 of an image is its top, so a tissue's y grows downwards, with an
 * image or without one, as squidpy's `spatial_scatter` draws it.
 *
 * The length of a unit is taken from the file only where it says one
 * (`micrometersPerUnit`), and else is not claimed.
 *
 * The images a file keeps of its sections (`uns['spatial'][<section>]`) lie
 * on `obsm['spatial']`, whose units their scales are counted in, and on its
 * sections laid side by side, each image moved with its section
 * (`imagesUnder`).
 *
 * @module data/tissue
 */

import { ContractError } from '../utils/errors.js';
import { formatPercent, formatSignificant } from '../utils/format-units.js';
import { compareCodePoints, obsmNamespace } from './data-mapping.js';

/**
 * What the person said of one `obsm` array, whole: whether it is a tissue,
 * which way its y grows, and the micrometers of one of its units (null: what
 * the file says).
 *
 * @typedef {{key: string, tissue: boolean, y: 'down'|'up', micrometers: number|null}} TissueArray
 */

/** The ways a tissue's y can grow. */
export const TISSUE_Y = Object.freeze(['down', 'up']);

const TISSUE_NAMES = Object.freeze(['spatial', 'X_spatial', 'X_spatial_coords']);
const TISSUE_NAME_PREFIX = 'spatial_';

/** What Compute's sections side by side add to the key of the array they are of. */
export const SECTIONS_SUFFIX = '_sections';

/** The key of the array whose sections `obsm[key]` holds side by side (a later result's `_2` with it), or null. */
export function sectionsOf(key) {
  const at = key.search(new RegExp(`${SECTIONS_SUFFIX}(?:_\\d+)?$`));
  return at > 0 ? key.slice(0, at) : null;
}

/** Whether an `obsm` key names a tissue's places (a modality's by its own name). */
export function isTissueName(key) {
  const { local } = obsmNamespace(key);
  return TISSUE_NAMES.includes(local) || local.startsWith(TISSUE_NAME_PREFIX);
}

/**
 * How a layout of `dimension` of the `width` columns of `obsm[key]` is shown
 * as a tissue, or null when it is not one.
 *
 * @param {{key: string, width: number, dimension: number}} layout
 * @param {ReadonlyArray<TissueArray>} said
 * @param {number|null} [micrometers] - of a unit, as the file says
 * @returns {{y: 'down'|'up', micrometers: number|null}|null}
 */
export function tissueOf({ key, width, dimension }, said, micrometers = null) {
  const own = tissueArray({ key, width }, said);
  return dimension < 2 || !own.tissue ? null : { y: own.y, micrometers: own.micrometers ?? micrometers };
}

/**
 * What holds of one array now, as an entry: what the person said of it, or
 * of the array whose sections it lays side by side, or what its name says.
 *
 * @param {{key: string, width: number}} array
 * @param {ReadonlyArray<TissueArray>} said
 * @returns {TissueArray}
 */
export function tissueArray({ key, width }, said) {
  const own = said.find(each => each.key === key);
  if (own !== undefined) return own;
  const of = sectionsOf(key);
  return of === null ? { key, tissue: width <= 3 && isTissueName(key), y: 'down', micrometers: null } : { ...tissueArray({ key: of, width }, said), key };
}

/**
 * `settings` with one array said anew. An entry that says what holds
 * without it is not kept, so what is set back is as if never said.
 *
 * @param {TissueSettings} settings
 * @param {{key: string, width: number}} array
 * @param {Partial<TissueArray>} change
 * @returns {Readonly<TissueSettings>}
 */
export function withTissueArray(settings, { key, width }, change) {
  const next = { ...tissueArray({ key, width }, settings.arrays), ...change, key };
  const whole = next.tissue ? next : { key, tissue: false, y: 'down', micrometers: null };
  const others = settings.arrays.filter(each => each.key !== key);
  const unsaid = JSON.stringify(tissueArray({ key, width }, others));
  const said = { key, tissue: whole.tissue, y: whole.y, micrometers: whole.micrometers };
  return requireTissueSettings({ ...settings, arrays: JSON.stringify(said) === unsaid ? others : [...others, said] });
}

/**
 * What the person set of a dataset's tissues, whole: what they said of its
 * arrays, one entry an array, whether the scale bar is drawn, and how strong
 * the images of the sections are drawn under the cells (0: not at all, and
 * none is read; 1: as they are).
 *
 * @typedef {{arrays: ReadonlyArray<TissueArray>, scaleBar: boolean, image: number}} TissueSettings
 */

/** Nothing said: every tissue by its name, its y downwards, the scale bar and the images drawn. */
export const DEFAULT_TISSUE_SETTINGS = Object.freeze({ arrays: Object.freeze([]), scaleBar: true, image: 1 });

/**
 * `value` as `TissueSettings`, checked, its arrays in the order of their keys.
 *
 * @param {unknown} value
 * @returns {Readonly<TissueSettings>}
 */
export function requireTissueSettings(value) {
  const { arrays, scaleBar, image } = /** @type {any} */ (value ?? {});
  const whole = each => each !== null && typeof each === 'object' && Object.keys(each).sort().join(',') === 'key,micrometers,tissue,y'
    && typeof each.key === 'string' && each.key.length > 0 && typeof each.tissue === 'boolean' && TISSUE_Y.includes(each.y)
    && (each.micrometers === null || (Number.isFinite(each.micrometers) && each.micrometers > 0));
  if (!Array.isArray(arrays) || !arrays.every(whole) || new Set(arrays.map(each => each.key)).size !== arrays.length || typeof scaleBar !== 'boolean'
    || !Number.isFinite(image) || image < 0 || image > 1) {
    throw new ContractError('tissue-settings', 'The settings of the tissues are {arrays, scaleBar, image}: each obsm key once, as {key, tissue, y: "down" or "up", micrometers: a positive number or null}, true or false, and a number from 0 to 1.');
  }
  return Object.freeze({
    arrays: Object.freeze(arrays.map(({ key, tissue, y, micrometers }) => Object.freeze({ key, tissue, y, micrometers }))
      .sort((a, b) => compareCodePoints(a.key, b.key))),
    scaleBar,
    image,
  });
}

/** How one array is said to be shown, for a sentence: "y growing upwards, 0.5 µm a unit", or "an embedding, not a tissue". */
export function tissueWords({ tissue, y, micrometers }) {
  if (!tissue) return 'an embedding, not a tissue';
  return `a tissue, y growing ${y === 'down' ? 'downwards' : 'upwards'}${micrometers === null ? '' : `, ${formatSignificant(micrometers, 4)} µm a unit`}`;
}

/** How strong the tissue's images are drawn, for a line of the history: "Tissue image at 40%", "Tissue image hidden". */
export function tissueImageWords(strength) {
  return strength === 0 ? 'Tissue image hidden' : `Tissue image at ${formatPercent(strength * 100)}`;
}

/**
 * Lines for what differs between two settings, from `a` to `b`.
 *
 * @param {TissueSettings} a
 * @param {TissueSettings} b
 * @returns {string[]}
 */
export function describeTissues(a, b) {
  const saidIn = settings => new Map(settings.arrays.map(each => [each.key, each]));
  const before = saidIn(a);
  const after = saidIn(b);
  const lines = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const now = after.get(key);
    if (JSON.stringify(before.get(key)) === JSON.stringify(now)) continue;
    lines.push(now === undefined ? `obsm['${key}'] shown as its name says` : `obsm['${key}'] shown as ${tissueWords(now)}`);
  }
  if (a.scaleBar !== b.scaleBar) lines.push(b.scaleBar ? 'Scale bar shown' : 'Scale bar hidden');
  if (a.image !== b.image) lines.push(tissueImageWords(b.image));
  return lines;
}

/** A Visium spot's diameter with its margin, which Space Ranger's `spot_diameter_fullres` gives in pixels (µm). */
const VISIUM_SPOT_MICROMETERS = 65;

/** The spot's diameter as a share of the fiducial's, Space Ranger's own ratio of the two it writes. */
const SPOT_OF_FIDUCIAL = VISIUM_SPOT_MICROMETERS / 105;

/**
 * The micrometers of one unit of a tissue, from the scale factors its file
 * holds in `uns['spatial']`, or null where they do not say.
 *
 * - `microns_per_pixel` (Space Ranger, Visium HD) says it.
 * - Else a Visium section's `spot_diameter_fullres` covers 65 µm. Other
 *   readers write a 1 under that name, so it counts only in a section of
 *   Space Ranger's: one with a `fiducial_diameter_fullres`, or of an object
 *   whose `obs` holds the grid's `array_row` and `array_col`.
 *
 * Sections of one object that disagree (to a part in a hundred) say none.
 *
 * @param {ReadonlyArray<Record<string, number>>} sections - each library's scale factors
 * @param {{onGrid: boolean}} object - whether `obs` holds `array_row` and `array_col`
 * @returns {number|null}
 */
export function micrometersPerUnit(sections, { onGrid }) {
  return agreedOf(sections.map(factors => {
    if (factors.microns_per_pixel > 0) return factors.microns_per_pixel;
    const spot = spotOf(factors, onGrid);
    return spot === null ? null : VISIUM_SPOT_MICROMETERS / spot;
  }));
}

/**
 * How many units of a tissue a spot of it is wide, from the same scale
 * factors: `spot_diameter_fullres` where it is Space Ranger's own (which for
 * Visium HD is the side of a bin), else what the fiducial's diameter says of
 * it (a Seurat object made before 5.1 keeps that one alone), or null where
 * the file says neither or its sections disagree.
 *
 * @param {ReadonlyArray<Record<string, number>>} sections
 * @param {{onGrid: boolean}} object
 * @returns {number|null}
 */
export function spotWidth(sections, { onGrid }) {
  return agreedOf(sections.map(factors => spotOf(factors, onGrid || factors.microns_per_pixel > 0)));
}

/** The width of a section's spots, where its scale factors are Space Ranger's. @returns {number|null} */
function spotOf({ spot_diameter_fullres: spot, fiducial_diameter_fullres: fiducial }, spaceRanger) {
  if (spot > 0) return spaceRanger || fiducial > 0 ? spot : null;
  return fiducial > 0 ? fiducial * SPOT_OF_FIDUCIAL : null;
}

/** What every section says, to a part in a hundred, or null. @param {Array<number|null>} values */
function agreedOf(values) {
  if (values.length === 0 || values.includes(null)) return null;
  const known = /** @type {number[]} */ (values);
  return Math.max(...known) > Math.min(...known) * 1.01 ? null : known[0];
}

/**
 * One stored size of a section's image: its pixels, how many of them a unit
 * of the tissue is long, and the pixels it is read in at a time.
 *
 * @typedef {Readonly<{name: string, width: number, height: number, perUnit: number, tile: readonly [number, number]}>} StoredImage
 */

/**
 * A size an image is drawn from: one stored, or one `reduce` times smaller
 * than stored (`imageLevels`).
 *
 * @typedef {Readonly<StoredImage & {reduce: number}>} DrawnImage
 */

/**
 * One whose pixels can be read: RGBA bytes of a window `[left, top, right,
 * bottom]`, rows from the top.
 *
 * @typedef {Readonly<DrawnImage & {read: (window: readonly [number, number, number, number], options: {signal: AbortSignal|null}) => Promise<Uint8Array>}>} ReadableImage
 */

/**
 * A section whose image the file keeps, by its name in `uns['spatial']`
 * (`modality`: the modality of a MuData that keeps it; null: the dataset).
 * Its first pixel's corner lies at `origin`; a unit down the image is
 * `stretch` units of the tissue (1, but for pixels that are not square).
 *
 * @typedef {Readonly<{name: string, modality: string|null, images: ReadonlyArray<StoredImage>, origin: readonly [number, number], stretch: number}>} TissueSection
 */

/**
 * The sections an embedding lays side by side, in order: the category each
 * is of, the category it is counted within where there is one, and how far it
 * was moved (x and y of each, one after another).
 *
 * @typedef {Readonly<{sections: ReadonlyArray<string>, within: ReadonlyArray<string>|null, shift: Float64Array}>} LaidSections
 */

/**
 * The sections a record of `uns` says were laid side by side, as
 * `arrange-sections` writes it under the key of its embedding; null for any
 * other value.
 *
 * @param {any} record - as `readUns` reads it
 * @returns {LaidSections|null}
 */
export function laidSectionsOf(record) {
  const { sections, within = null, shift } = record ?? {};
  const named = names => Array.isArray(names) && names.every(name => typeof name === 'string') && names.length === sections.length;
  if (!named(sections) || (within !== null && !named(within)) || shift?.shape?.join() !== `${sections.length},2`) return null;
  return { sections, within, shift: Float64Array.from(shift.$array) };
}

/** What the scale factors call the place of an image that `tissue_<image>_scalef` cannot say. */
export const placementKey = image => `tissue_${image}_placement`;

/**
 * Where an image lies on the coordinates of its section, as its scale
 * factors say it: `tissue_<image>_scalef`, its pixels a unit, from the
 * coordinates' origin on (scanpy's), or `tissue_<image>_placement`, four
 * numbers: its pixels a unit along x and along y, and the x and y of its
 * first pixel's corner. The image called `fullres` is the one the
 * coordinates are pixels of. Null where nothing says it.
 *
 * @param {string} image
 * @param {Record<string, number|number[]>} factors
 * @returns {{perUnit: [number, number], origin: [number, number]}|null}
 */
export function placementOf(image, factors) {
  const placed = factors[placementKey(image)];
  if (Array.isArray(placed)) return placed[0] > 0 && placed[1] > 0 ? { perUnit: [placed[0], placed[1]], origin: [placed[2], placed[3]] } : null;
  const perUnit = Number(factors[`tissue_${image}_scalef`] ?? (image === 'fullres' ? 1 : NaN));
  return perUnit > 0 ? { perUnit: [perUnit, perUnit], origin: [0, 0] } : null;
}

/** The arrays whose units the scale factors of a section are counted in. */
const IMAGE_ARRAYS = Object.freeze(['spatial', 'X_spatial']);

/** Whether `obsm[key]`, or the array whose sections it lays side by side, is in the units of the scale factors. */
export const isInImageUnits = key => IMAGE_ARRAYS.includes(obsmNamespace(sectionsOf(key) ?? key).local);

/** The sections whose images can lie under `obsm[key]`, or under the array whose sections it lays side by side. */
export function sectionsWithImages(key, sections) {
  if (!isInImageUnits(key)) return [];
  const { prefix } = obsmNamespace(sectionsOf(key) ?? key);
  const own = prefix === '' ? [] : sections.filter(section => section.modality === prefix.slice(0, -1));
  return own.length > 0 ? own : sections.filter(section => section.modality === null);
}

/** The longest side of a tile of an image: a texture every device that draws the app can hold. An image no longer is one tile. */
export const LONGEST_TILE_SIDE = 2048;

/**
 * The sizes a section's image is drawn from, from the coarsest: one that is
 * read whole, which stands in for every other until they are read, and the
 * finer ones, of which a pane reads the tiles it shows. The coarser ones a
 * file also keeps would only show less. Where none is small enough to be read
 * whole, the coarsest is made smaller by a whole factor.
 *
 * @param {ReadonlyArray<StoredImage>} images - one or more, in any order
 * @returns {DrawnImage[]}
 */
export function imageLevels(images) {
  const sizes = [...images].sort((a, b) => a.perUnit - b.perUnit).map(image => ({ ...image, reduce: 1 }));
  const whole = sizes.findLastIndex(({ width, height, tile }) => tile[0] >= width && tile[1] >= height);
  if (whole >= 0) return sizes.slice(whole);
  const [coarsest] = sizes;
  const reduce = Math.ceil(Math.max(coarsest.width, coarsest.height) / LONGEST_TILE_SIDE);
  const [width, height] = [coarsest.width, coarsest.height].map(side => Math.max(1, Math.floor(side / reduce)));
  return [{ ...coarsest, width, height, tile: [width, height], perUnit: coarsest.perUnit / reduce, reduce }, ...sizes];
}

/**
 * The images under the cells of `obsm[key]`: each section that has one, and
 * where its first pixel's corner lies.
 *
 * As a file keeps them, every section has an origin of its own, so of
 * several only the images of sections laid side by side are drawn; there an
 * image is of the section that carries its name, by itself or as what the
 * section is counted within, where one alone does. A single section needs no
 * name.
 *
 * @param {string} key
 * @param {ReadonlyArray<TissueSection>} sections
 * @param {LaidSections|null} laid - the sections `obsm[key]` lays side by side
 * @returns {Array<{section: TissueSection, corner: [number, number]}>}
 */
export function imagesUnder(key, sections, laid) {
  const held = sectionsWithImages(key, sections);
  const placed = (section, x, y) => ({ section, corner: /** @type {[number, number]} */ ([section.origin[0] + x, section.origin[1] + y]) });
  if (sectionsOf(key) === null) return held.length === 1 ? [placed(held[0], 0, 0)] : [];
  if (laid === null) return [];
  const placeOf = name => {
    for (const names of [laid.sections, laid.within ?? []]) {
      const at = names.indexOf(name);
      if (at >= 0 && names.lastIndexOf(name) === at) return at;
    }
    return held.length === 1 && laid.sections.length === 1 ? 0 : -1;
  };
  return held.flatMap(section => {
    const at = placeOf(section.name);
    return at < 0 ? [] : [placed(section, laid.shift[at * 2], laid.shift[at * 2 + 1])];
  });
}
