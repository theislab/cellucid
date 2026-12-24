/**
 * What the open dataset says of its tissue: the images and the scale factors
 * its sections keep in `uns['spatial'][<section>]`, as Space Ranger writes
 * them and scanpy, squidpy and `cellucid serve` keep them. Which arrays are
 * a tissue, and what the factors mean, is `data/tissue.js`.
 *
 * An image is rows and columns of red, green and blue, with an opacity or
 * without (it is not drawn), or of one gray value; its colors are along the
 * last axis (scanpy) or the first (SpatialData). A value is read as
 * matplotlib's `imshow` reads it: a whole number from 0 to 255, any other
 * from 0 to 1, what lies past the ends at the end. A microscope counts
 * further than a byte does: where whole numbers of more than a byte pass
 * 255, two of every thousand values of the image's coarsest size are drawn
 * black and two white, and the rest between them, so that no single hot or
 * dead pixel decides how bright the tissue is.
 *
 * A method group of `AnnDataReader` (`reader.js`), mixed onto its
 * prototype: `this` is the reader. It writes no field.
 *
 * @module data/anndata/reader/tissue
 */

import { isGroup } from '../../../formats/store.js';
import { sharedOnce } from '../../../utils/abort.js';
import { ContractError } from '../../../utils/errors.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { LONGEST_TILE_SIDE, micrometersPerUnit, placementOf, spotWidth } from '../../tissue.js';
import { child, elementBytes, valueKind } from '../elements.js';

/** The numbers an image or a scale factor is stored as. */
const NUMBER_KINDS = Object.freeze(['float', 'int', 'uint']);

/** How many numbers place an image (`placementOf`). */
const PLACEMENT_NUMBERS = 4;

/** One scale factor: the number it holds, or the four that place an image; null for anything else. */
async function scaleFactor(node, readOptions) {
  if (node?.kind !== 'array' || !NUMBER_KINDS.includes(valueKind(node))) return null;
  const several = node.shape.length === 1 && node.shape[0] === PLACEMENT_NUMBERS;
  if (!several && !node.shape.every(extent => extent === 1)) return null;
  const value = await node.read(undefined, readOptions);
  const numbers = Array.from(typeof value === 'number' || typeof value === 'bigint' ? [value] : value ?? [], Number);
  if (numbers.length === 0 || !numbers.every(Number.isFinite)) return null;
  return several ? numbers : numbers[0];
}

/** The numbers of colors a pixel can have. */
const COLORS = Object.freeze([1, 3, 4]);

/**
 * How an array holds an image, or null when it holds none.
 *
 * @param {any} node
 * @returns {{width: number, height: number, colors: number, colorsFirst: boolean, tile: [number, number]}|null}
 */
function imageForm(node) {
  if (node?.kind !== 'array' || !NUMBER_KINDS.includes(valueKind(node)) || node.shape.includes(0)) return null;
  const { shape } = node;
  if (shape.length !== 2 && shape.length !== 3) return null;
  const colorsFirst = shape.length === 3 && !COLORS.includes(shape[2]);
  const colors = shape.length === 2 ? 1 : shape[colorsFirst ? 0 : 2];
  if (!COLORS.includes(colors)) return null;
  const rowAxis = colorsFirst ? 1 : 0;
  const [height, width] = [shape[rowAxis], shape[rowAxis + 1]];
  const chunk = axis => node.chunks?.[axis] ?? null;
  return { width, height, colors, colorsFirst, tile: [tileSide(width, chunk(rowAxis + 1)), tileSide(height, chunk(rowAxis))] };
}

/** How many of an image's colors are read: the opacity of a fourth is not drawn. */
const colorsRead = colors => (colors === 4 ? 3 : colors);

/** A tile's side along an axis: whole chunks of about a thousand pixels, so no chunk is read for two tiles; a short axis whole. */
function tileSide(extent, chunk) {
  if (extent <= LONGEST_TILE_SIDE) return extent;
  if (chunk === null || chunk > LONGEST_TILE_SIDE) return LONGEST_TILE_SIDE;
  return chunk * Math.max(1, Math.floor(LONGEST_TILE_SIDE / 2 / chunk));
}

/** The pixels of an image, as an array's `read` takes them: columns `x0` to `x1` of rows `y0` to `y1`, the first `kept` of their colors. */
function windowOf(node, { colorsFirst }, kept, [x0, y0, x1, y1]) {
  const place = [[y0, y1], [x0, x1]];
  return node.shape.length === 2 ? place : colorsFirst ? [[0, kept], ...place] : [...place, [0, kept]];
}

/** The values drawn black and white. @typedef {readonly [number, number]} Range */
const BYTE = /** @type {Range} */ (Object.freeze([0, 255]));
const SHARE = /** @type {Range} */ (Object.freeze([0, 1]));

/** One of how many values is cut at each end of a range told from the values. */
const CUT_ONE_OF = 500;

/**
 * The `count`-th largest of the numbers it is given, and the largest, told
 * without keeping them all: only what can still be among the `count` largest
 * is held, and sorted whenever the room for it is full.
 *
 * @param {number} count
 */
function largestOf(count) {
  const held = allocateTypedArray(Float64Array, count * 4, 'The brightest values of a tissue image');
  let [size, least] = [0, -Infinity];
  const settle = () => {
    held.subarray(0, size).sort();
    held.copyWithin(0, size - count, size);
    size = count;
    least = held[0];
  };
  return {
    /** @param {number} value */
    add(value) {
      if (value <= least) return;
      if (size === held.length) settle();
      held[size++] = value;
    },
    /** @returns {[number, number]} The `count`-th largest and the largest, once `count` numbers or more were given. */
    ends() {
      settle();
      return [held[0], held[count - 1]];
    },
  };
}

/** What `drawnRange` found of each group of images, once. @type {WeakMap<object, (options: {signal: AbortSignal|null}) => Promise<Range>>} */
const foundRanges = new WeakMap();

/**
 * The values of an image drawn black and white (the module's overview): of
 * whole numbers wider than a byte, told from the coarsest of the sizes kept
 * beside it, read once, a tile at a time.
 *
 * @param {any} images - The group of the section's images
 * @param {any} node - One of them
 * @param {{signal: AbortSignal|null}} options
 * @returns {Range|Promise<Range>}
 */
function drawnRange(images, node, options) {
  if (valueKind(node) === 'float') return SHARE;
  if (elementBytes(node) === 1) return BYTE;
  let found = foundRanges.get(images);
  if (found === undefined) {
    found = sharedOnce(async ({ signal }) => {
      const [{ node: coarsest, form }] = images.keys().map(key => ({ node: images.get(key), form: imageForm(images.get(key)) }))
        .filter(({ node: each, form: own }) => own !== null && valueKind(each) !== 'float' && elementBytes(each) > 1)
        .sort((a, b) => a.form.width * a.form.height - b.form.width * b.form.height);
      const kept = colorsRead(form.colors);
      const count = Math.floor(form.width * form.height * kept / CUT_ONE_OF) + 1;
      // The smallest are the largest of the numbers turned about zero.
      const [bright, dark] = [largestOf(count), largestOf(count)];
      for (let y = 0; y < form.height; y += form.tile[1]) {
        for (let x = 0; x < form.width; x += form.tile[0]) {
          /** @type {[number, number, number, number]} */
          const window = [x, y, Math.min(form.width, x + form.tile[0]), Math.min(form.height, y + form.tile[1])];
          for (const value of await coarsest.read(windowOf(coarsest, form, kept, window), { signal })) {
            bright.add(Number(value));
            dark.add(-Number(value));
          }
        }
      }
      const [white, largest] = bright.ends();
      const [black, smallest] = dark.ends().map(number => -number);
      if (largest <= 255) return BYTE;
      // A stain on fewer pixels than are cut is drawn over its whole range, and an image of one value is black.
      return /** @type {Range} */ (black < white ? [black, white] : [smallest, Math.max(largest, smallest + 1)]);
    });
    foundRanges.set(images, found);
  }
  return found(options);
}

/**
 * The bytes of a window of an image, red, green, blue and full opacity.
 *
 * @param {ArrayLike<number|bigint>} values - row-major, `kept` colors a pixel
 * @param {number} pixels
 * @param {{kept: number, colorsFirst: boolean, range: Range}} form
 */
function rgbaOf(values, pixels, { kept, colorsFirst, range: [black, white] }) {
  // Written through a clamped view: rounded, and cut to a byte at both ends.
  const rgba = allocateTypedArray(Uint8ClampedArray, pixels * 4, 'A tissue image').fill(255);
  const step = colorsFirst ? 1 : kept;
  const scale = 255 / (white - black);
  for (let channel = 0; channel < 3; channel++) {
    const from = kept === 1 ? 0 : channel * (colorsFirst ? pixels : 1);
    for (let pixel = 0, at = from; pixel < pixels; pixel++, at += step) {
      rgba[pixel * 4 + channel] = (Number(values[at]) - black) * scale;
    }
  }
  return new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
}

/** Add the red, green and blue over `[left, top, right, bottom]` to the pixels, `reduce` times smaller, that they lie in: `width` of them a row. */
function addTo(sums, width, rgba, [left, top, right, bottom], reduce) {
  let from = 0;
  for (let y = top; y < bottom; y++) {
    const row = Math.floor(y / reduce) * width;
    for (let x = left; x < right; x++) {
      const at = (row + Math.floor(x / reduce)) * 3;
      for (let channel = 0; channel < 3; channel++) sums[at + channel] += rgba[from + channel];
      from += 4;
    }
  }
}

/**
 * The objects that can hold sections: the dataset, and each modality of a
 * MuData, by its name (null: the dataset itself).
 *
 * @param {any} root
 * @returns {Map<string|null, any>}
 */
function tissueObjects(root) {
  /** @type {Map<string|null, any>} */
  const objects = new Map([[null, root]]);
  const modalities = child(root, 'mod');
  for (const name of isGroup(modalities) ? modalities.keys() : []) objects.set(name, modalities.get(name));
  return objects;
}

export class AnnDataReaderTissueMethods {
  /**
   * What the file says of its tissue: the micrometers of one unit of its
   * coordinates and the units a spot is wide, each null where it does not say
   * (`micrometersPerUnit`, `spotWidth`), and its sections with an image that has a scale, each image's size and its
   * pixels a unit. Reads the few numbers of the scale factors and no pixel.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{micrometers: number|null, spot: number|null, sections: import('../../tissue.js').TissueSection[]}>}
   */
  async readTissue({ signal = null } = {}) {
    this._ensureOpen();
    const root = this._fullRoot ?? this._root;
    const objects = tissueObjects(root);
    await root.load(['', 'mod/*/'].slice(0, objects.size > 1 ? 2 : 1)
      .flatMap(object => ['scalefactors', 'images'].map(held => ({ path: `${object}uns/spatial/*/${held}`, depth: 1 }))), { signal });
    const factors = [];
    const sections = [];
    for (const [modality, object] of objects) {
      const spatial = child(child(object, 'uns'), 'spatial');
      for (const name of isGroup(spatial) ? spatial.keys() : []) {
        const stored = child(spatial.get(name), 'scalefactors');
        const values = !isGroup(stored) ? {} : Object.fromEntries((await Promise.all(stored.keys()
          .map(async key => [key, await scaleFactor(stored.get(key), { signal })]))).filter(([, value]) => value !== null));
        if (isGroup(stored)) factors.push(Object.fromEntries(Object.entries(values).filter(([, value]) => typeof value === 'number')));
        const held = child(spatial.get(name), 'images');
        const images = (isGroup(held) ? held.keys() : []).flatMap(image => {
          const form = imageForm(held.get(image));
          const place = placementOf(image, values);
          return form === null || place === null ? [] : [{ image: { name: image, width: form.width, height: form.height, tile: form.tile, perUnit: place.perUnit[0] }, place }];
        });
        if (images.length === 0) continue;
        // The sizes are of one picture; where they round apart, the finest says where it lies.
        const { perUnit: [across, down], origin } = images.reduce((finest, each) => (each.image.perUnit > finest.image.perUnit ? each : finest)).place;
        sections.push({ name, modality, images: images.map(({ image }) => image), origin, stretch: across / down });
      }
    }
    const onGrid = ['array_row', 'array_col'].every(key => this._obsKeys.includes(key));
    return { micrometers: micrometersPerUnit(factors, { onGrid }), spot: spotWidth(factors, { onGrid }), sections };
  }

  /**
   * The pixels of a window of a section's image, as it is stored or `reduce`
   * times smaller: each pixel then the mean of `reduce` by `reduce` stored
   * ones, for which every stored tile below it is read, one after another.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{section: string, modality: string|null, name: string, reduce: number}} image
   * @param {readonly [number, number, number, number]} window - left, top, right, bottom, the last two past the end, in pixels of the size asked for
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Uint8Array>} RGBA bytes, rows from the top
   */
  async readTissueImage({ section, modality, name, reduce }, [left, top, right, bottom], { signal = null } = {}) {
    this._ensureOpen();
    const images = child(child(child(child(tissueObjects(this._fullRoot ?? this._root).get(modality), 'uns'), 'spatial'), section), 'images');
    const node = child(images, name);
    const form = imageForm(node);
    if (form === null) throw new ContractError('tissue-image', `uns['spatial']['${section}']['images']['${name}'] is no image.`);
    const { colors, colorsFirst, tile: [across, down] } = form;
    const range = await drawnRange(images, node, { signal });
    const kept = colorsRead(colors);
    /** The stored pixels from column `x0` to `x1` and row `y0` to `y1`. */
    const stored = async (x0, y0, x1, y1) => (
      rgbaOf(await node.read(windowOf(node, form, kept, [x0, y0, x1, y1]), { signal }), (x1 - x0) * (y1 - y0), { kept, colorsFirst, range })
    );
    if (reduce === 1) return stored(left, top, right, bottom);
    const width = right - left;
    const pixels = width * (bottom - top);
    const sums = allocateTypedArray(Uint32Array, pixels * 3, 'A tissue image made smaller');
    const [firstX, firstY, endX, endY] = [left, top, right, bottom].map(at => at * reduce);
    for (let y0 = firstY; y0 < endY; y0 = Math.min(endY, (Math.floor(y0 / down) + 1) * down)) {
      const y1 = Math.min(endY, (Math.floor(y0 / down) + 1) * down);
      for (let x0 = firstX; x0 < endX; x0 = Math.min(endX, (Math.floor(x0 / across) + 1) * across)) {
        const x1 = Math.min(endX, (Math.floor(x0 / across) + 1) * across);
        addTo(sums, width, await stored(x0, y0, x1, y1), [x0 - firstX, y0 - firstY, x1 - firstX, y1 - firstY], reduce);
      }
    }
    return rgbaOf(sums.map(sum => Math.round(sum / reduce ** 2)), pixels, { kept: 3, colorsFirst: false, range: BYTE });
  }
}
