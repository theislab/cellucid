/**
 * A flow blown out at the dials' far ends must not draw magenta and cyan rims
 * on a light backdrop. The trail holds no NaN or infinity there; a composite
 * that tone-maps channel by channel would clip red and blue of a bright
 * purple (viridis's slow end, green near 0) first and pass through magenta, a
 * teal through cyan, and a contrast curve and a screen blend would assume
 * display values on HDR ones. The composite maps the luminance and keeps the
 * hue. Beside it: every pass reading the trail clamps it to a finite ceiling
 * (a half-float sum can overflow), and every blur takes its weights from one
 * normalized Gaussian (a hand-typed kernel can sum to other than 1 and read a
 * zero tap).
 *
 * What the passes draw (the clamp, each blur's taps, the hue kept) is read
 * back from the GPU in `tests/browser/velocity-pass-pixels.spec.mjs`; this
 * file holds the numbers they are drawn from.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ANAMORPHIC_BLUR_WEIGHTS,
  BLOOM_BLUR_WEIGHTS,
  gaussianBlurWeights,
  TRAIL_ENERGY_CEILING,
} from '../assets/js/rendering/overlays/velocity/velocity-shaders.js';

test('the trail\'s ceiling is finite and within a half float', () => {
  assert.ok(TRAIL_ENERGY_CEILING > 0 && TRAIL_ENERGY_CEILING < 65504);
});

test('every blur takes its weights from one normalized Gaussian: no zero tap, the sum one within float precision', () => {
  for (const [weights, name] of [
    [BLOOM_BLUR_WEIGHTS, 'bloom'],
    [ANAMORPHIC_BLUR_WEIGHTS, 'anamorphic'],
  ]) {
    // As float32, as the shader holds them.
    const glsl = weights.map(Math.fround);
    assert.ok(glsl.every(weight => weight > 0), `${name}: a zero tap times an infinite texel is NaN`);
    assert.ok(glsl.every((weight, i) => i === 0 || weight < glsl[i - 1]), `${name}: a Gaussian falls from its center`);
    // Summed as the GPU does, in float32: the center once, each side twice.
    let total = Math.fround(glsl[0]);
    for (const weight of glsl.slice(1)) total = Math.fround(total + Math.fround(2 * Math.fround(weight)));
    assert.ok(Math.abs(total - 1) <= 4 * 2 ** -23, `${name} weights sum to ${total}`);
  }
  assert.deepEqual(gaussianBlurWeights(1, 2).map(weight => Number(weight.toFixed(6))), [0.451863, 0.274069]);
  assert.throws(() => gaussianBlurWeights(0, 3), { code: 'blur-kernel' });
  // The arithmetic the clamp prevents, as IEEE floats do it on the GPU.
  assert.ok(Number.isNaN(Infinity * 0));
  assert.ok(Number.isNaN(Infinity / Infinity));
  assert.ok(Number.isFinite(Math.min(Infinity, TRAIL_ENERGY_CEILING) * 0));
});
