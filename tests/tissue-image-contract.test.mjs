/**
 * The images of a tissue lie under its cells (`data/tissue.js`,
 * `data/anndata/reader/tissue.js`, `rendering/tissue-image-tiles.js`,
 * `app/state/managers/tissue.js`).
 *
 * - What a file holds: images with their colors last or first, in bytes or
 *   from 0 to 1, gray or with an opacity; an image without a scale is none.
 * - Under which cells: one section's as they are, several once their sections
 *   are side by side, each with the section that carries its name.
 * - Where: a pixel lies where a cell at its place is drawn, whichever way up,
 *   also of an image that begins beside the first cell's place or whose pixels
 *   are not square.
 * - What a pane draws of it: rectangles that touch and never overlap, from
 *   tiles that hold them, no finer than the screen shows.
 * - A still drawn while the graphics are reset is refused as that, not
 *   finished in the graphics that came back without it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_TISSUE_SETTINGS, describeTissues, imageLevels, imagesUnder, laidSectionsOf, LONGEST_TILE_SIDE, requireTissueSettings, sectionsWithImages } from '../assets/js/data/tissue.js';
import { displayTransform, shownCoordinate } from '../assets/js/data/display-transform.js';
import { shareOfTile, tilesShown, tileWindow } from '../assets/js/rendering/tissue-image-tiles.js';
import { createTissueImages, partMatrix } from '../assets/js/rendering/tissue-images.js';
import { smallCopyOf, toneUnderCells } from '../assets/js/rendering/tissue-tone.js';
import { groundUnderCells } from '../assets/js/rendering/read-cell-layer.js';
import { DataStateTissueMethods } from '../assets/js/app/state/managers/tissue.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { dense, group, mapping, minimalAnnData, openReader } from './helpers/anndata-store.mjs';
import { createFakeWebGl2 } from './helpers/fake-webgl2.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';

const WIDTH = 6;
const HEIGHT = 5;
/** The color of a pixel of the made image: no two alike, and no channel like another. */
const colorAt = (column, row) => [10 * column + row, 100 + 10 * row + column, 255 - 7 * column - row];

/** The made image in one stored form. */
function storedImage({ first = false, colors = 3, dtype = '|u1', scale = 1 } = {}) {
  const at = first ? (channel, row, column) => (channel * HEIGHT + row) * WIDTH + column : (channel, row, column) => (row * WIDTH + column) * colors + channel;
  const values = new Array(WIDTH * HEIGHT * colors);
  for (let row = 0; row < HEIGHT; row++) {
    for (let column = 0; column < WIDTH; column++) {
      for (let channel = 0; channel < colors; channel++) values[at(channel, row, column)] = (channel === 3 ? 0 : colorAt(column, row)[channel]) * scale;
    }
  }
  return dense(values, first ? [colors, HEIGHT, WIDTH] : [HEIGHT, WIDTH, colors], { dtype, chunks: [2, 2, 2] });
}

const scale = value => dense([value], [], { dtype: '<f8' });

/** A dataset whose `uns['spatial']` holds these sections. */
const tissueOf = sections => minimalAnnData({
  nObs: 3,
  obsm: mapping({ spatial: dense([1, 1, 2, 2, 3, 3], [3, 2]) }),
  extra: { uns: mapping({ spatial: group(sections) }) },
});

test('an image is read as it was stored, in whichever form', async () => {
  const { reader } = await openReader(tissueOf({
    s: group({
      images: group({
        hires: storedImage(),
        lowres: storedImage({ first: true, dtype: '<f4', scale: 1 / 255 }),
        opaque: storedImage({ colors: 4 }),
        gray: dense(Array.from({ length: 4 }, (_, index) => index * 60), [2, 2], { dtype: '|u1' }),
        past: dense([-3, 0.5, 2, 1], [1, 4, 1], { dtype: '<f8' }),
        wide: dense([300, 5, 0], [1, 1, 3], { dtype: '<u2' }),
        unscaled: storedImage(),
        fullres: storedImage(),
        channels: dense(new Array(24).fill(1), [2, 6, 2], { dtype: '|u1' }),
      }),
      scalefactors: group(Object.fromEntries(['hires', 'lowres', 'opaque', 'gray', 'past', 'wide', 'channels'].map((name, index) => [`tissue_${name}_scalef`, scale(index + 1)]))),
    }),
    is_single: dense([1], [], { dtype: '|u1' }),
  }));
  const { micrometers, sections: [section, ...others] } = await reader.readTissue();
  assert.equal(micrometers, null);
  assert.equal(others.length, 0);
  assert.deepEqual([section.name, section.modality], ['s', null]);
  // One without a scale has no place, two channels are no colors, and the full image is what the coordinates are pixels of.
  assert.deepEqual(section.images.map(({ name, perUnit }) => [name, perUnit]).sort(), [['fullres', 1], ['gray', 4], ['hires', 1], ['lowres', 2], ['opaque', 3], ['past', 5], ['wide', 6]]);
  assert.deepEqual([section.images.find(({ name }) => name === 'lowres')].map(({ width, height }) => [width, height]), [[WIDTH, HEIGHT]]);

  const pixels = async (name, window) => {
    const bytes = await reader.readTissueImage({ section: 's', modality: null, name, reduce: 1 }, window);
    return Array.from({ length: bytes.length / 4 }, (_, pixel) => [...bytes.subarray(pixel * 4, pixel * 4 + 4)]);
  };
  const window = [1, 2, 5, 4];
  const expected = [2, 3].flatMap(row => [1, 2, 3, 4].map(column => [...colorAt(column, row), 255]));
  for (const name of ['hires', 'lowres', 'opaque']) assert.deepEqual(await pixels(name, window), expected, name);
  assert.deepEqual(await pixels('gray', [0, 0, 2, 2]), [0, 60, 120, 180].map(value => [value, value, value, 255]));
  assert.deepEqual((await pixels('past', [0, 0, 4, 1])).map(([value]) => value), [0, 128, 255, 255], 'what lies past the ends is at the end');
  assert.deepEqual(await pixels('wide', [0, 0, 1, 1]), [[255, 4, 0, 255]], 'whole numbers past a byte count from the smallest to the largest');
  await assert.rejects(reader.readTissueImage({ section: 's', modality: null, name: 'channels', reduce: 1 }, [0, 0, 1, 1]), { code: 'tissue-image' });

  const { reader: bare } = await openReader(minimalAnnData({ nObs: 3 }));
  assert.deepEqual(await bare.readTissue(), { micrometers: null, spot: null, sections: [] });
});

test('an image is placed by its scale, or by four numbers: its pixels a unit each way, and where it begins', async () => {
  const image = dense(new Array(24).fill(1), [4, 6], { dtype: '|u1' });
  const sectionOf = factors => group({ images: group({ fine: image }), scalefactors: group(factors) });
  const { reader } = await openReader(tissueOf({
    placed: sectionOf({ tissue_fine_placement: dense([0.25, 0.2, 1000, -50], [4], { dtype: '<f8' }), tissue_fine_scalef: scale(3) }),
    plain: sectionOf({ tissue_fine_scalef: scale(3) }),
    nowhere: sectionOf({ tissue_fine_placement: dense([0, 1, 0, 0], [4], { dtype: '<f8' }) }),
    odd: sectionOf({ tissue_fine_placement: dense([1, 1, 0], [3], { dtype: '<f8' }) }),
  }));
  const { sections } = await reader.readTissue();
  assert.deepEqual(sections.map(({ name, origin, stretch, images: [{ perUnit }] }) => [name, perUnit, ...origin, stretch]), [['placed', 0.25, 1000, -50, 1.25], ['plain', 3, 0, 0, 1]]);
});

test('an image of more values than a byte\'s is drawn over the range of its coarsest size, whichever size is read', async () => {
  const stain = (values, shape) => dense(values, shape, { dtype: '<u2', chunks: [1, 2, 1] });
  const { reader } = await openReader(tissueOf({
    s: group({
      images: group({ fine: stain([90, 100, 600, 1100, 1300, 350], [2, 3, 1]), coarse: stain([100, 1100], [1, 2, 1]) }),
      scalefactors: group({ tissue_fine_scalef: scale(3), tissue_coarse_scalef: scale(2) }),
    }),
    dim: group({ images: group({ low: stain([0, 255, 7, 1], [2, 2, 1]) }), scalefactors: group({ tissue_low_scalef: scale(1) }) }),
  }));
  const grays = async (section, name, [width, height]) => {
    const bytes = await reader.readTissueImage({ section, modality: null, name, reduce: 1 }, [0, 0, width, height]);
    return Array.from({ length: width * height }, (_, pixel) => bytes[pixel * 4]);
  };
  assert.deepEqual(await grays('s', 'fine', [3, 2]), [0, 0, 128, 255, 255, 64]);
  assert.deepEqual(await grays('s', 'coarse', [2, 1]), [0, 255]);
  assert.deepEqual(await grays('dim', 'low', [2, 2]), [0, 255, 7, 1], 'what a byte holds is drawn as bytes are');
});

test('no single pixel decides how bright a stain is: two of a thousand values are cut at each end, and none where that leaves no range', async () => {
  const [width, height] = [100, 100];
  const spread = Array.from({ length: width * height }, (_, index) => 1000 + (index * 37) % 1000);
  const sectionOf = values => group({ images: group({ stain: dense(values, [height, width], { dtype: '<u2', chunks: [30, 100] }) }), scalefactors: group({ tissue_stain_scalef: scale(1) }) });
  const { reader } = await openReader(tissueOf({
    spread: sectionOf(spread),
    // One of the darkest values gone dead, one of the brightest hot.
    hot: sectionOf(spread.with(0, 0).with(27, 65_535)),
    sparse: sectionOf(spread.map((_, index) => (index < 10 ? 5000 + index * 100 : 0))),
    flat: sectionOf(spread.map(() => 4000)),
  }));
  const grays = async section => {
    const bytes = await reader.readTissueImage({ section, modality: null, name: 'stain', reduce: 1 }, [0, 0, width, height]);
    return Array.from({ length: width * height }, (_, pixel) => bytes[pixel * 4]);
  };
  // Each of the thousand values stands ten times, so twenty at an end are two values: 1002 is black, 1997 white.
  const drawn = spread.map(value => Math.round(Math.min(Math.max((value - 1002) * 255 / 995, 0), 255)));
  assert.deepEqual(await grays('spread'), drawn);
  assert.deepEqual([spread[0], spread[27]], [1000, 1999]);
  assert.deepEqual(await grays('hot'), drawn, 'a hot and a dead pixel change no other');
  assert.deepEqual((await grays('sparse')).slice(0, 12), Array.from({ length: 12 }, (_, index) => (index < 10 ? Math.round((5000 + index * 100) * 255 / 5900) : 0)), 'a stain on fewer pixels than are cut');
  assert.deepEqual(new Set(await grays('flat')), new Set([0]));
});

test('an image too large to be read whole is drawn from a smaller one: the stored one that is whole, else one made of it', async () => {
  const size = (name, side, tile = side) => ({ name, width: side, height: side / 2, perUnit: side / 100, tile: [tile, tile] });
  const names = images => imageLevels(images).map(({ name, reduce, width, height, perUnit }) => [name, reduce, width, height, perUnit]);
  // Of the sizes read whole, the finest shows the most; the tiled ones follow it.
  assert.deepEqual(names([size('fullres', 24000, 1024), size('lowres', 600), size('hires', 2000)]), [['hires', 1, 2000, 1000, 20], ['fullres', 1, 24000, 12000, 240]]);
  assert.deepEqual(names([size('hires', 6000, 1024), size('lowres', 600)]), [['lowres', 1, 600, 300, 6], ['hires', 1, 6000, 3000, 60]]);
  const [reduced, stored] = names([size('fullres', 24000, 1024)]);
  assert.deepEqual([reduced, stored], [['fullres', 12, 2000, 1000, 20], ['fullres', 1, 24000, 12000, 240]]);

  // Smaller by three: each pixel the mean of three by three, whichever stored tiles they lie in; what is left over at an edge is not in it.
  const [width, height] = [2 * LONGEST_TILE_SIDE + 1, 7];
  const at = (column, row, channel) => (column * 7 + row * 31 + channel * 50) % 256;
  const values = Array.from({ length: width * height * 3 }, (_, index) => at(Math.floor(index / 3) % width, Math.floor(index / 3 / width), index % 3));
  const { reader } = await openReader(tissueOf({ s: group({ images: group({ fullres: dense(values, [height, width, 3], { dtype: '|u1', chunks: [4, 500, 3] }) }) }) }));
  const { sections: [{ images }] } = await reader.readTissue();
  const [base] = imageLevels(images);
  assert.deepEqual([base.reduce, base.width, base.height], [3, Math.floor(width / 3), 2]);
  const bytes = await reader.readTissueImage({ section: 's', modality: null, name: 'fullres', reduce: 3 }, [0, 0, base.width, base.height]);
  for (const [column, row] of [[0, 0], [333, 1], [500, 0], [682, 1], [base.width - 1, 1]]) {
    for (const channel of [0, 1, 2]) {
      let sum = 0;
      for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) sum += at(column * 3 + dx, row * 3 + dy, channel);
      assert.ok(Math.abs(bytes[(row * base.width + column) * 4 + channel] - sum / 9) <= 0.5, `pixel ${column}, ${row}`);
    }
    assert.equal(bytes[(row * base.width + column) * 4 + 3], 255);
  }
});

test('where sections were laid is what the record says, and nothing else is taken for it', () => {
  const shift = { $array: Float64Array.of(1, 2, 3, 4), shape: [2, 2] };
  const laid = { basis: 'spatial', section_key: 'slice', within_key: null, sections: ['b', 'a'], shift, columns: 2 };
  assert.deepEqual(laidSectionsOf(laid), { sections: ['b', 'a'], within: null, shift: shift.$array });
  assert.deepEqual(laidSectionsOf({ ...laid, within: ['d1', 'd2'] }).within, ['d1', 'd2']);
  for (const other of [null, 'spatial', 3, {}, { sections: ['b', 'a'] }, { ...laid, sections: [1, 2] }, { ...laid, within: ['d1'] }, { ...laid, shift: { ...shift, shape: [1, 4] } }, { ...laid, shift: shift.$array }]) {
    assert.equal(laidSectionsOf(other), null, JSON.stringify(other));
  }
});

const section = (name, modality = null) => ({ name, modality, images: [{ name: 'hires', width: 1, height: 1, perUnit: 1, tile: [1, 1] }], origin: [0, 0], stretch: 1 });

test('a section\'s image lies under its own cells', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(name => section(name));
  const under = (key, sections, laid = null) => imagesUnder(key, sections, laid).map(({ section: { name }, corner }) => [name, ...corner]);
  assert.deepEqual(under('spatial', [a]), [['a', 0, 0]]);
  assert.deepEqual(under('X_spatial', [a]), [['a', 0, 0]]);
  assert.deepEqual(under('spatial', [{ ...a, origin: [10, 20] }]), [['a', 10, 20]]);
  // Of several, each has an origin of its own.
  assert.deepEqual(under('spatial', [a, b]), []);
  assert.equal(sectionsWithImages('spatial', [a, b]).length, 2);
  // The scales are of the file's own coordinates, not of coordinates moved elsewhere.
  for (const key of ['spatial_aligned', 'X_umap', 'X_spatial_coords']) assert.equal(sectionsWithImages(key, [a]).length, 0, key);

  const laid = { sections: ['b', 'a', 'z'], within: null, shift: Float64Array.of(1, 2, 3, 4, 5, 6) };
  assert.deepEqual(under('spatial_sections', [a, b, c], laid), [['a', 3, 4], ['b', 1, 2]]);
  assert.deepEqual(under('spatial_sections', [{ ...a, origin: [10, 20] }, b], laid), [['a', 13, 24], ['b', 1, 2]], 'moved as its cells are');
  assert.deepEqual(under('spatial_sections', [a, b, c]), [], 'not before it is known where they were laid');
  // A name two sections share names neither; what they are counted within can.
  const counted = { sections: ['1', '2', '1'], within: ['a', 'a', 'b'], shift: laid.shift };
  assert.deepEqual(under('spatial_sections_2', [section('1'), section('2'), a, b], counted), [['2', 3, 4], ['b', 5, 6]]);
  assert.deepEqual(under('spatial_sections', [a], { ...laid, sections: ['whole'], shift: Float64Array.of(7, 8) }), [['a', 7, 8]], 'the one section needs no name');

  // A modality's coordinates have its images, else the dataset's.
  const own = section('a', 'visium');
  assert.deepEqual(sectionsWithImages('visium:spatial', [a, own]), [own]);
  assert.deepEqual(sectionsWithImages('visium:spatial', [a]), [a]);
  assert.deepEqual(sectionsWithImages('spatial', [own]), []);
});

test('how strong the images are drawn is said of the whole dataset', () => {
  assert.equal(DEFAULT_TISSUE_SETTINGS.image, 1);
  for (const image of [-0.1, 1.1, Number.NaN, undefined, '1']) assert.throws(() => requireTissueSettings({ ...DEFAULT_TISSUE_SETTINGS, image }), { code: 'tissue-settings' }, String(image));
  const at = image => ({ ...DEFAULT_TISSUE_SETTINGS, image });
  assert.deepEqual([describeTissues(at(1), at(0.4)), describeTissues(at(0.4), at(0)), describeTissues(at(1), at(1))].map(lines => lines.length), [1, 1, 0]);
  assert.notDeepEqual(describeTissues(at(1), at(0.4)), describeTissues(at(1), at(0)));
});

test('a pixel lies where a cell at its place is drawn', () => {
  const image = { levels: [{ perUnit: 0.5 }], corner: [30, -40], stretch: 1.25 };
  let strength = 0.7;
  for (const transform of [displayTransform([10, 20, 0], 0.01, true), displayTransform([10, 20, 0], 0.01)]) {
    const layouts = { tissue: ['spatial', [0, 1], transform], swapped: ['spatial', [1, 0], transform], umap: ['X_umap', [0, 1], transform], unread: ['spatial', [0, 1], null] };
    const state = Object.assign(Object.create(DataStateTissueMethods.prototype), {
      _tissueSource: () => ({
        tissueSettings: { ...DEFAULT_TISSUE_SETTINGS, image: strength },
        tissueOf: ({ key }) => (key === 'X_umap' ? null : { y: 'down', micrometers: null }),
        tissueImagesOf: () => ({ stored: 1, under: [image] }),
      }),
      dimensionManager: {
        viewLayouts: new Map(Object.keys(layouts).map((key, index) => [`view ${index}`, key])),
        getLayout: key => ({ provenance: { key: layouts[key][0], columns: layouts[key][1] } }),
        getNormTransform: key => layouts[key][2],
      },
    });
    const shown = state.getTissueImages();
    assert.deepEqual([...shown.keys()], ['tissue'], 'an image lies in the two columns it was taken in');
    const { images: [{ corner, unit, levels: [{ perUnit }] }], strength: drawn } = shown.get('tissue');
    assert.equal(drawn, strength);
    for (const [column, row] of [[0, 0], [12, 5]]) {
      const cell = [column / perUnit + 30, (row / perUnit) * 1.25 - 40];
      const pixel = [corner[0] + (column / perUnit) * unit[0], corner[1] + (row / perUnit) * unit[1]];
      pixel.forEach((at, axis) => assert.ok(Math.abs(at - shownCoordinate(cell[axis], axis, transform)) < 1e-12));
    }
    strength = 0;
    assert.equal(state.getTissueImages().size, 0, 'none while they are hidden');
    strength = 0.7;
  }
});

/** A camera looking straight down at the plane: `zoom` half panes a unit of the drawn space, centered at `(x, y)`; `tilt` leans it back. */
const camera = (zoom, x, y, tilt = 0) => Float32Array.from([zoom, 0, 0, 0, 0, zoom, 0, tilt, 0, 0, 1, 0, -zoom * x, -zoom * y, 0, 1]);

/** Two sizes of one image a hundred units wide, eighty high, read in tiles. */
function pyramid(rng, scales) {
  const side = () => 5 + rng.below(40);
  return scales.map(perUnit => ({ width: Math.round(100 * perUnit), height: Math.round(80 * perUnit), perUnit, tile: [side(), side()] }));
}

test('a pane draws an image in rectangles that touch and never overlap, no finer than it shows', () => {
  const rng = makeStream(4);
  const [paneWidth, paneHeight] = [300, 200];
  let finer = 0;
  for (let round = 0; round < 60; round++) {
    const levels = pyramid(rng, [0.5, 2, 16]);
    const down = round % 2 === 0 ? -0.01 : 0.01;
    const image = { levels, corner: [-0.5, -Math.sign(down) * 0.4], unit: [0.01, down] };
    const zoom = 0.5 * 40 ** rng.unit();
    const mvp = camera(zoom, rng.unit() - 0.5, (rng.unit() - 0.5) * 0.8);
    const parts = tilesShown(image, mvp, paneWidth, paneHeight);
    const pixelsPerUnit = Math.max(0.01 * zoom * paneWidth / 2, 0.01 * zoom * paneHeight / 2);
    const suits = levels.findLastIndex(({ perUnit }, level) => level === 0 || pixelsPerUnit / perUnit >= 0.5);
    for (const part of parts) {
      const { place, tiles } = part;
      assert.equal(tiles[0].level, suits, 'the finest size whose pixels still cover half a pixel of the screen');
      assert.deepEqual(tiles.map(({ level }) => level), Array.from({ length: suits + 1 }, (_, index) => suits - index));
      for (const tile of tiles) {
        const share = shareOfTile(part, levels[tile.level], tile);
        assert.ok(share.every(at => at >= -1e-9 && at <= 1 + 1e-9), 'every tile that can stand in holds the whole rectangle');
        const [left, , right] = tileWindow(levels[tile.level], tile.column, tile.row);
        assert.ok(Math.abs((left + share[0] * (right - left)) / levels[tile.level].perUnit - place[0]) < 1e-9);
      }
    }
    // Every point of the pane that shows the image lies in one rectangle, and no point in two.
    for (let probe = 0; probe < 50; probe++) {
      const point = [rng.unit() * 100, rng.unit() * 80];
      const holding = parts.filter(({ place: [left, top, right, bottom] }) => point[0] > left && point[0] < right && point[1] > top && point[1] < bottom).length;
      const drawn = [image.corner[0] + point[0] * image.unit[0], image.corner[1] + point[1] * image.unit[1]];
      const inPane = [0, 1].every(axis => Math.abs(mvp[axis * 5] * drawn[axis] + mvp[12 + axis]) < 1);
      assert.ok(holding === 1 || (holding === 0 && !inPane), `${holding} rectangles hold ${point}`);
    }
    finer = Math.max(finer, suits);
    const asked = new Map(parts.map(({ tiles: [tile] }) => [JSON.stringify(tile), tileWindow(levels[tile.level], tile.column, tile.row)]));
    const pixels = [...asked.values()].reduce((sum, [left, top, right, bottom]) => sum + (right - left) * (bottom - top), 0);
    // At most two pixels of image a pixel of the screen each way, and the tiles that reach over the pane's edges.
    const { tile } = levels[suits];
    if (suits > 0) assert.ok(pixels <= (2 * paneWidth + 2 * tile[0]) * (2 * paneWidth + 2 * tile[1]), `${pixels} pixels`);
  }
  assert.equal(finer, 2, 'the zooms tried reach the finest size');
});

test('a pane away from the image asks for none, and one seen at an angle asks for the finer size near by', () => {
  const levels = [{ width: 50, height: 40, perUnit: 0.5, tile: [10, 10] }, { width: 800, height: 640, perUnit: 8, tile: [40, 40] }];
  const image = { levels, corner: [-0.5, 0.4], unit: [0.01, -0.01] };
  assert.deepEqual(tilesShown(image, camera(4, 3, 0), 300, 200), []);
  const parts = tilesShown(image, camera(1.6, 0, 0, 1.8), 400, 400);
  const near = parts.filter(({ tiles }) => tiles[0].level === 1);
  assert.ok(near.length > 0 && near.length < parts.length);
  // The plane leans away upwards: the finer tiles are the lower ones.
  const middle = ({ place }) => (place[1] + place[3]) / 2;
  const mean = list => list.reduce((sum, part) => sum + middle(part), 0) / list.length;
  assert.ok(mean(near) > mean(parts.filter(({ tiles }) => tiles[0].level === 0)));
});

test('a part of a pane is drawn over a whole picture as the pane shows it', () => {
  const mvp = Float32Array.from({ length: 16 }, (_, index) => Math.sin(index * 1.7) + (index === 15 ? 3 : 0));
  const [sx, sy, ox, oy] = [0.5, 0.25, 0.2, -0.3];
  const part = partMatrix(mvp, [sx, sy, ox, oy]);
  for (const point of [[0.3, -0.2, 0, 1], [-1, 0.5, 0, 1]]) {
    const on = matrix => [0, 1, 3].map(row => point.reduce((sum, value, column) => sum + matrix[column * 4 + row] * value, 0));
    const [x, y, w] = on(mvp);
    const [px, py, pw] = on(part);
    assert.ok(Math.abs((px / pw) * sx + ox - x / w) < 1e-6 && Math.abs((py / pw) * sy + oy - y / w) < 1e-6);
  }
});

test('the color of an image under the cells is the median of what they lie on: not the glass around them, the same at every zoom', () => {
  // Glass of light gray, a section of violet with a few dark nuclei; 300 by 200 pixels, two a unit.
  const [width, height] = [300, 200];
  const pixels = new Uint8Array(width * height * 4).fill(255);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const section = column >= 200;
      pixels.set(section ? ((row + column) % 7 === 0 ? [40, 20, 60] : [120, 80, 130]) : [220, 220, 215], (row * width + column) * 4);
    }
  }
  const image = { levels: [{ width, height, perUnit: 2, tile: [width, height] }], corner: [-1, 0.5], unit: [0.01, -0.01] };
  const copy = smallCopyOf(pixels, width, height);
  assert.ok(copy.columns <= 128 && copy.rows <= 128, 'a small copy');
  // Cells of the section, a few on the glass, and one without a place.
  const places = [[NaN, NaN]];
  for (let k = 0; k < 400; k++) places.push(k % 10 === 0 ? [20 + (k % 60), 40] : [102 + (k % 46), 3 + ((k * 7) % 90)]);
  const positions = Float32Array.from(places.flatMap(([x, y]) => [image.corner[0] + x * image.unit[0], image.corner[1] + y * image.unit[1]]));
  assert.deepEqual(toneUnderCells([{ image, copy }], { positions, dimension: 2 }).map(channel => Math.round(channel * 255)), [120, 80, 130]);
  assert.equal(toneUnderCells([], { positions, dimension: 2 }), null, 'none read');
  assert.equal(toneUnderCells([{ image, copy }], { positions: Float32Array.of(9, 9), dimension: 2 }), null, 'no cell on it');

  // The gray of the cells with no value is made from it, by how strong the image is drawn over the background.
  const tone = [120 / 255, 80 / 255, 130 / 255];
  assert.deepEqual(groundUnderCells([1, 1, 1], null), [1, 1, 1]);
  assert.deepEqual(groundUnderCells([1, 1, 1], { tone: null, strength: 1 }), [1, 1, 1]);
  assert.deepEqual(groundUnderCells([1, 1, 1], { tone, strength: 1 }).map(channel => Math.round(channel * 255)), [120, 80, 130]);
  assert.deepEqual(groundUnderCells([0, 0, 0], { tone, strength: 0.5 }).map(channel => Math.round(channel * 255)), [60, 40, 65]);
});

test('the color under the cells is of every image of a layout, read for it whether or not a pane is ever drawn', async () => {
  const { gl, calls } = createFakeWebGl2({ width: 300, height: 200 });
  const changes = [];
  const tissue = createTissueImages({ gl, invalidateFrame() {}, isContextLost: () => false, onToneChanged: () => changes.push('tone') });
  /** An image of one color, a cell on it at `x`, and the read it answers when told to. */
  const imageAt = (x, rgb) => {
    const { promise, resolve, reject } = Promise.withResolvers();
    const read = [];
    const level = { width: 8, height: 8, perUnit: 1, tile: [8, 8], read: (_, { signal }) => { read.push(signal); return promise; } };
    return {
      image: { levels: [level, { ...level, perUnit: 2, read: () => assert.fail('only the coarsest size is read') }], corner: [x - 4, 4], unit: [1, -1] },
      read, fail: () => reject(new Error('unreadable')),
      arrive: () => resolve(new Uint8Array(8 * 8 * 4).map((_, at) => [...rgb, 255][at % 4])),
    };
  };
  const settled = () => new Promise(resolve => { setTimeout(resolve); });
  const [first, second, third] = [imageAt(0, [200, 0, 0]), imageAt(20, [100, 50, 0]), imageAt(40, [0, 0, 0])];
  // Two cells on the first and three on the second: the median is of the second, once both are read.
  const cells = { positions: Float32Array.of(0, 0, 1, 1, 20, 0, 21, 1, 22, 2), dimension: 2 };
  const toneNow = () => tissue.toneOf('sections', cells)?.map(channel => Math.round(channel * 255)) ?? null;
  assert.equal(tissue.isToneBehind('sections'), false, 'it shows no image');
  tissue.publish(new Map([['sections', { strength: 1, images: [first.image, second.image] }]]));
  assert.equal(tissue.isToneBehind('sections'), true);
  assert.equal(toneNow(), null);
  first.arrive();
  await settled();
  assert.deepEqual([tissue.isToneBehind('sections'), toneNow()], [true, [200, 0, 0]], 'of the image read so far');
  second.arrive();
  await settled();
  assert.deepEqual([tissue.isToneBehind('sections'), toneNow()], [false, [100, 50, 0]]);
  assert.deepEqual([first.read.length, second.read.length], [1, 1], 'each is read once');
  assert.deepEqual(changes, ['tone', 'tone']);
  assert.deepEqual(calls.filter(([name]) => name === 'texImage2D'), [], 'and no pane drew them');

  // An image that cannot be read is waited for no more; one no longer shown is not read to its end.
  tissue.publish(new Map([['sections', { strength: 1, images: [third.image] }]]));
  assert.equal(tissue.isToneBehind('sections'), true);
  const said = recordNotices();
  third.fail();
  await settled();
  assert.deepEqual([tissue.isToneBehind('sections'), toneNow()], [false, null]);
  assert.deepEqual(said.map(([kind]) => kind), ['error'], 'and it is said');
  const fourth = imageAt(60, [0, 0, 0]);
  tissue.publish(new Map([['sections', { strength: 1, images: [fourth.image] }]]));
  assert.equal(tissue.isToneBehind('sections'), true);
  tissue.publish(new Map());
  assert.equal(fourth.read[0].aborted, true);
  assert.equal(tissue.isToneBehind('sections'), false);
});

test('a still whose graphics are reset while its image is read is refused as that, also when they are back by then', async () => {
  const { gl, calls } = createFakeWebGl2({ width: 300, height: 200 });
  const tissue = createTissueImages({ gl, invalidateFrame() {}, isContextLost: () => false });
  const reads = [];
  const level = { width: 8, height: 8, perUnit: 1, tile: [8, 8], read: () => { const { promise, resolve } = Promise.withResolvers(); reads.push(resolve); return promise; } };
  const own = { strength: 1, images: [{ levels: [level], corner: [-0.5, 0.5], unit: [0.1, -0.1] }] };
  const still = () => tissue.drawStill(own, { mvpMatrix: camera(1, 0, 0), ndcTransform: [1, 1, 0, 0], width: 30, height: 20 });
  const pixels = new Uint8Array(8 * 8 * 4);

  const reset = still();
  // The browser takes the graphics away and gives them back: every handle made before is gone.
  tissue.abandon();
  const before = calls.length;
  reads.shift()(pixels);
  await assert.rejects(reset, { code: 'webgl-context-lost' });
  assert.deepEqual(calls.slice(before).filter(([name]) => name !== 'isContextLost'), [], 'nothing more is asked with the handles that are gone');

  const again = still();
  reads.shift()(pixels);
  assert.equal((await again).length, 30 * 20 * 4);
});
