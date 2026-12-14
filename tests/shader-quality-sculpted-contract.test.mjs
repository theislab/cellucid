/**
 * The `sculpted` shader quality: soft studio-lit, antialiased sphere
 * impostors whose center shows the legend color, drawn opaque so the edge can
 * be a multisample coverage mask with depth on, and a selection that holds
 * still.
 *
 * The pixels are checked in the browser suite (`point-sprite-pixels.spec`:
 * the center's color, the rim through coverage); this file pins the contracts
 * around them that a refactor could break without changing a pixel on the
 * machine it was run on.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  enterOpaquePointBlending,
  restorePointDrawBaseline,
} from '../assets/js/rendering/high-perf/gl-point-draw-state.js';
import { HighlightRenderer } from '../assets/js/rendering/highlight-renderer.js';
import {
  DEFAULT_SHADER_QUALITY,
  describeShaderQualities,
  isShaderQuality,
  SHADER_QUALITIES,
  SHADER_QUALITY_TRAITS,
} from '../assets/js/rendering/shader-quality.js';
import {
  HIGHLIGHT_STYLES_BY_QUALITY,
  HP_FS_SCULPTED,
  HP_FS_SCULPTED_NO_DEPTH,
  sculptedCenterShade,
  writePointShaderFrame,
} from '../assets/js/rendering/shaders/high-perf-shaders.js';

test('one list names every quality, the default first and unchanged', () => {
  assert.deepEqual(SHADER_QUALITIES, ['full', 'sculpted', 'light', 'ultralight', 'ink']);
  assert.equal(DEFAULT_SHADER_QUALITY, 'full');
  assert.equal(SHADER_QUALITIES[0], DEFAULT_SHADER_QUALITY);
  assert.ok(isShaderQuality('sculpted'));
  assert.ok(!isShaderQuality('studio'));
  assert.equal(
    describeShaderQualities(),
    '"full", "sculpted", "light", "ultralight", or "ink"'
  );
  assert.deepEqual(Object.keys(SHADER_QUALITY_TRAITS).sort(), [...SHADER_QUALITIES].sort());
  // The density ink is the one look summed rather than drawn point over
  // point; it draws no sphere (the orbit anchor is flat).
  assert.deepEqual(SHADER_QUALITIES.filter(quality => SHADER_QUALITY_TRAITS[quality].ink), ['ink']);
  assert.equal(SHADER_QUALITY_TRAITS.ink.sphere, false);
  assert.deepEqual(Object.keys(HIGHLIGHT_STYLES_BY_QUALITY).sort(), [...SHADER_QUALITIES].sort());
});

test('a sculpted sphere centre shows exactly the legend color', () => {
  // The fragment shader multiplies its lighting by u_invCenterShade, which
  // writePointShaderFrame derives from the same constants the shader is built
  // from, so the lighting is exactly one at the normal (0, 0, 1).
  const frame = {
    modelView: new Float32Array(16),
    halfDir: new Float32Array(3),
    invCenterShade: 0,
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const length = Math.hypot(0.5, 0.7, 0.5);
  const lightDir = [0.5 / length, 0.7 / length, 0.5 / length];
  writePointShaderFrame(frame, identity, identity, lightDir, 800, 1);
  assert.equal(frame.invCenterShade, 1 / sculptedCenterShade(lightDir));
  // That the shader then draws the legend color at the center, and its rim
  // through coverage, is read back from the GPU (`point-sprite-pixels.spec`).
});

test('the sculpted gloss fades in from the sprite radius, never from screen-space derivatives', () => {
  // A derivative (fwidth, dFdx, dFdy) is computed from the neighbours of a
  // 2 x 2 block of fragments, and along a sprite's edge those neighbours lie
  // outside the sprite: GLSL ES 3.00 leaves the value undefined there. A
  // driver may draw it right on one GPU and wrong on another, so no picture
  // can show it, and this is checked in the shaders' text.
  for (const source of [HP_FS_SCULPTED, HP_FS_SCULPTED_NO_DEPTH]) {
    assert.doesNotMatch(source, /\bfwidth\(|\bdFd[xy]\(/);
  }
});

function recordingGl() {
  const calls = [];
  const gl = {
    BLEND: 0x0be2,
    FUNC_ADD: 0x8006,
    ONE: 1,
    ZERO: 0,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    SAMPLE_ALPHA_TO_COVERAGE: 0x809e,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE_2D: 0x0de1,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    calls,
  };
  for (const name of [
    'enable', 'disable', 'blendEquation', 'blendFuncSeparate',
    'bindBuffer', 'bindVertexArray', 'activeTexture', 'bindTexture',
  ]) {
    gl[name] = (...args) => calls.push([name, ...args]);
  }
  return gl;
}

test('the opaque pass state is entered per draw and fully undone after it', () => {
  for (const multisampled of [true, false]) {
    const gl = recordingGl();
    enterOpaquePointBlending(gl, multisampled);
    assert.deepEqual(gl.calls, [
      ['enable', gl.BLEND],
      ['blendEquation', gl.FUNC_ADD],
      ['blendFuncSeparate', gl.ONE, gl.ZERO, gl.ONE, gl.ONE_MINUS_SRC_ALPHA],
      [multisampled ? 'enable' : 'disable', gl.SAMPLE_ALPHA_TO_COVERAGE],
    ]);
  }

  const gl = recordingGl();
  restorePointDrawBaseline(gl, false, true);
  assert.deepEqual(gl.calls.slice(0, 4), [
    ['disable', gl.SAMPLE_ALPHA_TO_COVERAGE],
    ['enable', gl.BLEND],
    ['blendEquation', gl.FUNC_ADD],
    ['blendFuncSeparate', gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA],
  ]);

  // Every other program leaves the blend state alone.
  const untouched = recordingGl();
  restorePointDrawBaseline(untouched, false, false);
  assert.ok(!untouched.calls.some(([name]) => name.startsWith('blend')));
});

test('only an animated highlight style keeps the viewer drawing', () => {
  const renderer = Object.assign(Object.create(HighlightRenderer.prototype), {
    _styleGeneration: 0,
    _totalHighlightedCount: 5,
    highlightStylesByQuality: HIGHLIGHT_STYLES_BY_QUALITY,
  });
  const animated = {};
  for (const quality of SHADER_QUALITIES) {
    renderer.setQuality(quality);
    animated[quality] = renderer.isAnimated();
  }
  // `sculpted` draws the same 3-D torus as `full`, held still.
  assert.deepEqual(animated, {
    full: true,
    sculpted: false,
    light: false,
    ultralight: false,
    ink: false,
  });
  assert.equal(
    HIGHLIGHT_STYLES_BY_QUALITY.sculpted.ringStyle,
    HIGHLIGHT_STYLES_BY_QUALITY.full.ringStyle
  );

  renderer._totalHighlightedCount = 0;
  renderer.setQuality('full');
  assert.equal(renderer.isAnimated(), false, 'nothing highlighted, nothing to animate');
});
