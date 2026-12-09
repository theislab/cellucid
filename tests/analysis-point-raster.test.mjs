import assert from 'node:assert/strict';
import test from 'node:test';

import { rasterizePoints } from '../assets/js/app/analysis/plots/point-raster-worker.js';

const draw = (points, options = {}) => rasterizePoints({
  xs: Float32Array.from(points.map(p => p[0])),
  ys: Float32Array.from(points.map(p => p[1])),
  width: 20,
  height: 10,
  scale: 1,
  radius: 2,
  rgb: [10, 20, 30],
  alpha: 0.8,
  ...options
});

const alphaAt = (image, x, y) => image.pixels[(y * image.width + x) * 4 + 3];

test('a point is a disc of the marker color at the marker opacity', () => {
  const image = draw([[10.5, 5.5]]);
  assert.equal(image.width, 20);
  assert.equal(image.height, 10);
  assert.equal(alphaAt(image, 10, 5), Math.round(0.8 * 255));
  let mass = 0;
  for (let p = 0; p < image.width * image.height; p++) {
    const a = image.pixels[p * 4 + 3];
    if (a > 0) {
      assert.deepEqual(Array.from(image.pixels.subarray(p * 4, p * 4 + 3)), [10, 20, 30]);
      mass += a / 255 / 0.8;
    }
  }
  // The disc's area, sampled 64 times a pixel (8-bit alpha rounding).
  assert.ok(Math.abs(mass - Math.PI * 4) < 0.25, String(mass));
  // Nothing beyond the radius.
  assert.equal(alphaAt(image, 14, 5), 0);
  assert.equal(alphaAt(image, 0, 0), 0);
});

test('overlapping points compose as Plotly draws them, one over another', () => {
  const one = draw([[10.5, 5.5]]);
  const two = draw([[10.5, 5.5], [10.5, 5.5]]);
  assert.equal(alphaAt(one, 10, 5), Math.round(0.8 * 255));
  assert.equal(alphaAt(two, 10, 5), Math.round((1 - 0.2 * 0.2) * 255));
});

test('points off the image or without a position draw nothing and do not fail', () => {
  const image = draw([[-50, 5], [5, 500], [NaN, 3], [4, Infinity]]);
  assert.ok(image.pixels.every(v => v === 0));
  const scaled = draw([[10.5, 5.5]], { scale: 2 });
  assert.equal(scaled.width, 40);
  assert.equal(scaled.height, 20);
  assert.equal(alphaAt(scaled, 21, 11), Math.round(0.8 * 255));
});

test('markers of their own sizes are discs of their radii, outlined over their fill, at the marker opacity', async () => {
  const { rasterizeMarkers } = await import('../assets/js/app/analysis/plots/point-raster-worker.js');
  const { plotlyBubbleRadius } = await import('../assets/js/app/analysis/plots/point-layout.js');
  const sizing = { sizeref: 1, sizemin: 0, sizemode: 'diameter' };
  // Plotly's bubble radius: half the diameter; none for a size that is no positive number.
  assert.deepEqual([12, 0, -3, Number.NaN].map(size => plotlyBubbleRadius(size, sizing)), [6, 0, 0, 0]);
  assert.equal(plotlyBubbleRadius(8, { sizeref: 2, sizemin: 3, sizemode: 'diameter' }), 3);
  assert.equal(plotlyBubbleRadius(32, { sizeref: 1, sizemin: 0, sizemode: 'area' }), 4);
  const image = rasterizeMarkers({
    xs: Float64Array.of(10, 30, 50), ys: Float64Array.of(10, 10, 10), radii: Float64Array.of(6, 3, 0),
    colorIndex: Uint32Array.of(0, 0, 0), palette: [[200, 0, 0, 1]],
    line: { width: 1, rgb: [0, 0, 200], alpha: 1 }, opacity: 0.7, width: 60, height: 20, scale: 1,
  });
  const pixel = (x, y) => Array.from(image.pixels.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));
  // The centre is the fill at the opacity; the circle's edge is the outline; beyond the outline, nothing.
  assert.deepEqual(pixel(10, 10), [200, 0, 0, Math.round(0.7 * 255)]);
  assert.deepEqual(pixel(16, 10).slice(0, 3), [0, 0, 200]);
  assert.equal(pixel(18, 10)[3], 0);
  // Each marker's area grows as its radius squared; a marker of no radius draws nothing.
  const mass = (x0, x1) => {
    let sum = 0;
    for (let y = 0; y < image.height; y++) for (let x = x0; x < x1; x++) sum += pixel(x, y)[3];
    return sum;
  };
  const ratio = mass(0, 20) / mass(20, 40);
  assert.ok(ratio > 3 && ratio < 4.4, String(ratio));
  assert.equal(mass(40, 60), 0);
});
