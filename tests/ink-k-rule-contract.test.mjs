/**
 * The density ink's k rule, on its CPU reference (`tests/helpers/ink-reference.mjs`,
 * which the ink's browser spec holds the GPU to): the typical cell's pixel
 * inks `TYPICAL_INK` at strength 1 whatever the density, the typical density
 * is taken over blocks (whole or cut by the pane's edge) and weighted by the
 * cells, read cells count at their share, and the ink does not depend on the
 * scale of the weights. Without it a change to the rule would move the GPU and
 * its reference together and the browser spec would not see it.
 *
 * Each expected value is a closed form; float64 agrees with it to its own
 * rounding (`close`, relative 1e-12).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { INK_BLOCK_CSS_PX, TYPICAL_INK } from '../assets/js/rendering/ink/ink-shaders.js';
import { colorMapAt, displayOf, inkTypicalDensity, linearOf, resolveInk } from './helpers/ink-reference.mjs';

const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)), `${label}: ${actual} is not ${expected}`);
};

const WIDTH = 40;
const HEIGHT = 30;
const GREY = [0.5, 0.5, 0.5];
const FADE = [0.9, 0.9, 0.9];

/** A frame's targets, every pixel empty. */
function emptyField(region, readShare = 1) {
  return {
    width: WIDTH,
    coloured: new Float64Array(WIDTH * HEIGHT * 4),
    lower: new Float64Array(WIDTH * HEIGHT * 2),
    region,
    readShare,
    strength: 1,
    zeroColor: GREY,
    unreadColor: FADE,
    neutralInk: null,
    mix: 'colors',
    colorMap: null,
  };
}

/** Deposit `weight` of a coloured cell of display colour `rgb` at pixel (x, y) of the frame. */
function depositColoured(field, x, y, weight, rgb = [0.2, 0.4, 0.8]) {
  const at = (y * WIDTH + x) * 4;
  for (let c = 0; c < 3; c++) field.coloured[at + c] += weight * linearOf(rgb[c]);
  field.coloured[at + 3] += weight;
}

function fillRegion(field, weightAt) {
  const [x0, y0, width, height] = field.region;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) depositColoured(field, x0 + x, y0 + y, weightAt(x, y));
  }
}

test('the typical cell inks TYPICAL_INK at strength 1, and 1 - (1 - TYPICAL_INK)^s at strength s, at any density', () => {
  for (const density of [0.03, 1, 7.5, 2400]) {
    const field = emptyField([3, 5, 21, 13]);
    fillRegion(field, () => density);
    close(inkTypicalDensity(field), density, `typical density of a uniform ${density}`);
    for (const strength of [0.25, 1, 4]) {
      const ink = resolveInk({ ...field, strength });
      const expected = 1 - (1 - TYPICAL_INK) ** strength;
      for (let pixel = 0; pixel < 21 * 13; pixel++) close(ink[pixel * 4 + 3], expected, `ink at density ${density}, strength ${strength}`);
    }
  }
});

test('the typical density is taken over blocks: a field lumpy within a block reads as its block mean', () => {
  // A checkerboard of 0 and 2: every block's mean is 1, every lit pixel's density 2.
  const field = emptyField([0, 0, 2 * INK_BLOCK_CSS_PX, 2 * INK_BLOCK_CSS_PX]);
  fillRegion(field, (x, y) => ((x + y) % 2 === 0 ? 2 : 0));
  close(inkTypicalDensity(field), 1, 'typical density of a checkerboard');
});

test('a block cut by the pane\'s edge is the mean of its texels inside the pane', () => {
  // 10 × 11 texels: blocks of 8×8, 2×8, 8×3 and 2×3, each uniform at 5.
  const field = emptyField([7, 2, INK_BLOCK_CSS_PX + 2, INK_BLOCK_CSS_PX + 3]);
  fillRegion(field, () => 5);
  close(inkTypicalDensity(field), 5, 'typical density of a pane cut into partial blocks');
  // Texels outside the pane add nothing.
  depositColoured(field, 0, 0, 1000);
  close(inkTypicalDensity(field), 5, 'typical density with ink outside the pane');
});

test('the typical density is the blocks\' geometric mean weighted by their cells', () => {
  // Two blocks: one at density 1, one at 9 (every texel). Its cells sit nine
  // to one in the dense block: exp((64·1·ln 1 + 64·9·ln 9) / (64·10)) = 9^0.9.
  const field = emptyField([0, 0, 2 * INK_BLOCK_CSS_PX, INK_BLOCK_CSS_PX]);
  fillRegion(field, x => (x < INK_BLOCK_CSS_PX ? 1 : 9));
  close(inkTypicalDensity(field), 9 ** 0.9, 'typical density of two blocks');
});

test('the ink does not depend on the scale of the weights', () => {
  const base = emptyField([1, 1, 30, 20]);
  fillRegion(base, (x, y) => 0.5 + ((x * 7 + y * 13) % 11));
  const scaled = emptyField([1, 1, 30, 20]);
  fillRegion(scaled, (x, y) => 64 * (0.5 + ((x * 7 + y * 13) % 11)));
  const a = resolveInk(base);
  const b = resolveInk(scaled);
  for (let i = 0; i < a.length; i++) close(b[i], a[i], `resolved value ${i}`);
});

test('read cells count at their read share and cells not read whole; each layer inks under the next', () => {
  // Every texel: coloured 3, beneath 1, not read 2; read share 0.25.
  const field = emptyField([0, 0, INK_BLOCK_CSS_PX, INK_BLOCK_CSS_PX], 0.25);
  fillRegion(field, () => 3);
  for (let at = 0; at < WIDTH * HEIGHT; at++) {
    field.lower[at * 2] = 1;
    field.lower[at * 2 + 1] = 2;
  }
  close(inkTypicalDensity(field), (3 + 1) * 0.25 + 2, 'typical density at a read share');
  const k = -Math.log(1 - TYPICAL_INK) / 3;
  const [unread, beneath, ink] = [2, 1, 3].map(w => 1 - Math.exp(-k * w));
  const pixel = resolveInk(field).subarray(0, 4);
  close(pixel[3], ink + (beneath + unread * (1 - beneath)) * (1 - ink), 'alpha of three layers');
  const colour = 0.4; // the cells' green, back from linear light
  close(pixel[1], colour * ink + (GREY[1] * beneath + FADE[1] * unread * (1 - beneath)) * (1 - ink), 'green of three layers');
});

test('a continuous field mixes its values through the colour map, or its colours, as chosen', () => {
  const stops = [[0.267, 0.004, 0.329], [0.128, 0.567, 0.551], [0.993, 0.906, 0.144]];
  const field = { ...emptyField([0, 0, 4, 4]), mix: 'values', colorMap: stops };
  // Two cells at the ends of the map, one weight each: (Σ w·t, 0, 0, Σ w).
  field.coloured.set([0 * 1 + 1 * 1, 0, 0, 2], 0);
  const pixel = resolveInk(field).subarray(0, 4);
  const middle = colorMapAt(stops, 0.5);
  for (let c = 0; c < 3; c++) close(pixel[c] / pixel[3], middle[c], `channel ${c} of the map's middle`);
  assert.deepEqual(middle, stops[1], 'the mean position is the colour the map has there');
  // The same cells mixed as colours meet in linear light, off the map.
  const asColours = emptyField([0, 0, 4, 4]);
  depositColoured(asColours, 0, 0, 1, stops[0]);
  depositColoured(asColours, 0, 0, 1, stops[2]);
  const mixed = resolveInk(asColours).subarray(0, 4);
  close(mixed[0] / mixed[3], displayOf((linearOf(stops[0][0]) + linearOf(stops[2][0])) / 2), 'red of the colours\' mix');
  assert.ok(Math.abs(mixed[0] / mixed[3] - stops[1][0]) > 0.5, 'the colours\' mix is far off the map\'s middle');
});

test('colours mix in linear light, and a pane with no ink resolves to nothing', () => {
  const field = emptyField([0, 0, 4, 4]);
  depositColoured(field, 0, 0, 1, [1, 0, 0]);
  depositColoured(field, 0, 0, 1, [0, 0, 1]);
  const pixel = resolveInk(field).subarray(0, 4);
  const ink = pixel[3];
  close(pixel[0] / ink, displayOf(0.5), 'red of red and blue');
  close(pixel[2] / ink, displayOf(0.5), 'blue of red and blue');
  assert.ok(displayOf(0.5) > 0.7, 'the mix is the perceptual middle, brighter than the display values\' mean');

  const empty = emptyField([0, 0, 9, 9]);
  assert.equal(inkTypicalDensity(empty), null);
  assert.ok(resolveInk(empty).every(value => value === 0));
});
