// The smoke ray march reads every mipmapped sampler at an explicit level.
//
// This is the one rule here that no picture can check: GLSL ES 3.00 leaves an
// implicit level in non-uniform control flow undefined, so a driver may draw it
// right on one GPU and wrong on the next. What the levels and the texel
// addressing produce is measured end to end in
// tests/browser/smoke-volume-reconstruction.spec.mjs, and the upsample
// composite in tests/browser/smoke-composite-pixels.spec.mjs.

import assert from 'node:assert/strict';
import test from 'node:test';

import { SMOKE_FS_SOURCE } from '../assets/js/rendering/shaders/smoke-shaders.js';

// Every sampler the ray march reads is minified through a mip chain:
// smoke-density.js builds the density volume LINEAR_MIPMAP_LINEAR for the
// empty-space skip, and gpu-noise-generator.js does the same for both noise
// volumes. The march loop is nothing but non-uniform control flow -- it breaks
// on transmittance and continues on empty space -- so an implicit level there
// is an undefined level.
const MIPMAPPED_SAMPLERS = ['u_densityTex3D', 'u_shapeNoise', 'u_detailNoise'];

/** The sampler calls of a GLSL source, as [function, first argument]. */
function samplerCalls(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  return [...withoutComments.matchAll(/(?<![A-Za-z0-9_])(texture\w*)\s*\(\s*(\w+)/g)]
    .map(([, name, sampler]) => [name, sampler]);
}

test('the smoke ray march never selects a mip level implicitly', () => {
  const calls = samplerCalls(SMOKE_FS_SOURCE);
  assert.deepEqual(
    calls.filter(([name]) => name === 'texture'),
    [],
    'the ray march must read every sampler with textureLod',
  );
  for (const sampler of MIPMAPPED_SAMPLERS) {
    assert.ok(
      calls.some(([name, read]) => name === 'textureLod' && read === sampler),
      `${sampler} is not read with an explicit level`,
    );
  }
});
