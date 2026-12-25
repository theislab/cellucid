/**
 * Fixed-function WebGL state is read from the context's state shadow
 * (`rendering/gl-state-shadow.js`), never asked of the context on a path
 * that runs per frame or per change.
 *
 * In Firefox and WebKit, with a texture upload queued, `isEnabled` and
 * `getParameter` of ACTIVE_TEXTURE, VIEWPORT, SCISSOR_BOX, COLOR_WRITEMASK,
 * the blend functions and equations, COLOR_CLEAR_VALUE and the enable
 * capabilities wait for the GPU process to run every queued command, while
 * bindings and pixel-store parameters answer at once in every engine
 * (measured: 28_decisions_rendering_layers.md). The backdrop look would ask
 * three of the waiting kind per pane per frame, the GPU gather one per
 * draw-order change.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { glStateOf, primeGlState } from '../assets/js/rendering/gl-state-shadow.js';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { arraysMade } from './helpers/arrays-made.mjs';

function fakeContext() {
  const queries = [];
  const state = new Map([
    [0x0be2, false], // BLEND
    [0x0b71, true], // DEPTH_TEST
  ]);
  const gl = {
    BLEND: 0x0be2,
    DEPTH_TEST: 0x0b71,
    SCISSOR_TEST: 0x0c11,
    ACTIVE_TEXTURE: 0x84e0,
    TEXTURE0: 0x84c0,
    VIEWPORT: 0x0ba2,
    SCISSOR_BOX: 0x0c10,
    COLOR_WRITEMASK: 0x0c23,
    COLOR_CLEAR_VALUE: 0x0c22,
    BLEND_SRC_RGB: 0x80c9,
    BLEND_DST_RGB: 0x80c8,
    BLEND_SRC_ALPHA: 0x80cb,
    BLEND_DST_ALPHA: 0x80ca,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_VIEWPORT_DIMS: 0x0d3a,
    ONE: 1,
    ZERO: 0,
    isEnabled(capability) {
      queries.push(`isEnabled:${capability}`);
      return state.get(capability) ?? false;
    },
    getParameter(name) {
      queries.push(`getParameter:${name}`);
      if (name === this.ACTIVE_TEXTURE) return this.TEXTURE0;
      if (name === this.VIEWPORT || name === this.SCISSOR_BOX) return Int32Array.of(0, 0, 300, 150);
      if (name === this.COLOR_WRITEMASK) return [true, true, true, true];
      if (name === this.COLOR_CLEAR_VALUE) return Float32Array.of(0, 0, 0, 0);
      if (name === this.MAX_TEXTURE_SIZE) return 8192;
      if (name === this.MAX_VIEWPORT_DIMS) return Int32Array.of(8192, 8192);
      return this.ONE;
    },
    enable(capability) { state.set(capability, true); },
    disable(capability) { state.set(capability, false); },
    activeTexture() {},
    viewport() {},
    scissor() {},
    colorMask() {},
    clearColor() {},
    blendFunc() {},
    blendFuncSeparate() {},
    blendEquationSeparate() {},
    vertexAttrib4f() {},
  };
  return { gl, queries };
}

test('a value is asked of the context at most once (all at once where the context is made), and setters keep it after', () => {
  const { gl, queries } = fakeContext();
  primeGlState(gl);
  const shadow = glStateOf(gl);
  const installed = [...queries];
  assert.ok(installed.includes(`isEnabled:${gl.DEPTH_TEST}`), 'read where the context is made');
  assert.equal(shadow.isEnabled(gl.DEPTH_TEST), true);
  assert.equal(shadow.isEnabled(gl.DEPTH_TEST), true);
  assert.deepEqual(queries, installed, 'nothing is asked after');
  // A generic vertex attribute is never asked: the initial value, or the last set.
  assert.deepEqual([...shadow.genericAttribute(1)], [0, 0, 0, 1]);
  gl.vertexAttribI4ui?.(1, 0, 0, 0, 0);
  if (typeof gl.vertexAttribI4ui === 'function') assert.ok(shadow.genericAttribute(1) instanceof Uint32Array);

  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.activeTexture(gl.TEXTURE0 + 2);
  gl.viewport(1, 2, 30, 40);
  gl.blendFuncSeparate(gl.ONE, gl.ZERO, gl.ZERO, gl.ONE);
  assert.equal(shadow.isEnabled(gl.DEPTH_TEST), false);
  assert.equal(shadow.isEnabled(gl.BLEND), true);
  assert.equal(shadow.activeTexture, gl.TEXTURE0 + 2);
  assert.deepEqual([...shadow.viewport], [1, 2, 30, 40]);
  assert.deepEqual(shadow.blendFunc, { srcRgb: gl.ONE, dstRgb: gl.ZERO, srcAlpha: gl.ZERO, dstAlpha: gl.ONE });
  assert.deepEqual(queries, installed, 'nothing else was asked of the context');
  // A copy: the caller cannot change the shadow.
  shadow.viewport[0] = 99;
  assert.equal(shadow.viewport[0], 1);
  // One shadow per context.
  assert.equal(glStateOf(gl), shadow);
});

test('a limit is asked of the context once, where it is made, and again once it is restored', () => {
  const { gl, queries } = fakeContext();
  primeGlState(gl);
  const shadow = glStateOf(gl);
  assert.ok(queries.includes(`getParameter:${gl.MAX_TEXTURE_SIZE}`), 'read where the context is made');
  const installed = [...queries];
  assert.equal(shadow.limit(gl.MAX_TEXTURE_SIZE), 8192);
  assert.deepEqual([...shadow.limit(gl.MAX_VIEWPORT_DIMS)], [8192, 8192]);
  assert.deepEqual(queries, installed, 'nothing is asked after');
  // A copy: the caller cannot change the shadow.
  shadow.limit(gl.MAX_VIEWPORT_DIMS)[0] = 1;
  assert.equal(shadow.limit(gl.MAX_VIEWPORT_DIMS)[0], 8192);
  // A restored context (possibly another GPU's) answers again.
  queries.length = 0;
  primeGlState(gl);
  assert.ok(queries.includes(`getParameter:${gl.MAX_TEXTURE_SIZE}`));
});

test('a setter keeps its value in place: it makes no array, and a value read before it keeps what it read', () => {
  const { gl } = fakeContext();
  primeGlState(gl);
  const shadow = glStateOf(gl);
  const set = index => {
    gl.viewport(index, 2, 30, 40);
    gl.scissor(index, 3, 31, 41);
    gl.colorMask(true, index % 2 === 0, true, true);
    gl.clearColor(index / 10, 0, 0, 1);
    gl.blendFunc(gl.ONE, gl.ZERO);
    const odd = index % 2 === 1;
    gl.blendFuncSeparate(gl.ONE, gl.ZERO, odd ? gl.ONE : gl.ZERO, gl.ONE);
    gl.blendEquationSeparate(odd ? gl.ZERO : gl.ONE, gl.ZERO);
    gl.vertexAttrib4f(2, index, 0, 0, 1);
  };
  set(0);
  // Every pass of every frame calls these.
  assert.deepEqual(arraysMade(() => 'a setter', () => { for (let index = 1; index <= 8; index++) set(index); }), {});
  const read = {
    viewport: shadow.viewport,
    scissorBox: shadow.scissorBox,
    colorMask: shadow.colorMask,
    clearColor: shadow.clearColor,
    blendFunc: shadow.blendFunc,
    blendEquation: shadow.blendEquation,
    generic: shadow.genericAttribute(2),
  };
  const before = structuredClone(read);
  set(9);
  assert.deepEqual(read, before, 'what was read is the reader\'s');
  assert.deepEqual([...shadow.viewport], [9, 2, 30, 40]);
  assert.deepEqual([...shadow.scissorBox], [9, 3, 31, 41]);
  assert.deepEqual(shadow.colorMask, [true, false, true, true]);
  assert.deepEqual(shadow.clearColor, [Math.fround(0.9), 0, 0, 1]);
  assert.deepEqual(shadow.blendFunc, { srcRgb: gl.ONE, dstRgb: gl.ZERO, srcAlpha: gl.ONE, dstAlpha: gl.ONE });
  assert.deepEqual(shadow.blendEquation, { rgb: gl.ZERO, alpha: gl.ZERO });
  assert.deepEqual([...shadow.genericAttribute(2)], [9, 0, 0, 1]);
});

const RENDERING = fileURLToPath(new URL('../assets/js/rendering/', import.meta.url));

function sources(directory) {
  return readdirSync(directory).flatMap(name => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sources(full);
    return name.endsWith('.js') ? [full] : [];
  });
}

test('no renderer asks the context for state the shadow keeps', () => {
  const waiting = /(?<![\w.])(this\.)?gl\.isEnabled\(|(?<![\w.])(this\.)?gl\.getParameter\((this\.)?gl\.(ACTIVE_TEXTURE|VIEWPORT|SCISSOR_BOX|COLOR_WRITEMASK|COLOR_CLEAR_VALUE|BLEND\w*|DEPTH_TEST|DEPTH_WRITEMASK|CULL_FACE|SCISSOR_TEST|STENCIL_TEST|DITHER|RASTERIZER_DISCARD)\)/;
  const offenders = [];
  for (const file of sources(RENDERING)) {
    if (file.endsWith('gl-state-shadow.js')) continue;
    readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (waiting.test(line)) offenders.push(`${relativePath(RENDERING, file)}:${index + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, []);
});
