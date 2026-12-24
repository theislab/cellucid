/**
 * The density ink around a point draw: the float targets the cells' ink is
 * summed into, and the passes that turn those sums into the picture. The
 * renderer (on screen) and the figure export's rasterizer (on the page and
 * in its worker) both draw through it, so the screen and a figure resolve
 * the same sums the same way.
 *
 *   const ink = new InkPass(gl);
 *   ink.resize(width, height, pixelRatio);  // the frame's size, inside the caller's GPU accounting
 *   // for each pane, with the pane's viewport set:
 *   ink.begin();                // the targets bound and cleared in the pane, additive blending
 *   //   ... draw the points with INK_VS / INK_FS (`ink-shaders.js`), u_inkWeight per pass,
 *   //   ... in the one draw order the look has (sums are order-exact only to the last bit)
 *   ink.end({ strength, readShare, zeroColor, unreadColor, neutralInk, mix, colorMap, tint });
 *   // the pane's ink is composited over the frame; the caller's state is as before begin()
 *
 * fp32 targets, not half-float: half-float sums lose small additions from
 * 512 up and saturate at 2,048, well within a dense view's range (measured:
 * 28_decisions_rendering_layers.md). For one draw order the sums repeat byte
 * for byte, on the page and in a worker alike.
 *
 * @module rendering/ink/ink-pass
 */

import { createProgram, deleteProgramReleasingUse, deleteTextureTracked } from '../gl-utils.js';
import { missingFloatAccumulation } from '../density/float-accumulation.js';
import { FullPaneTriangle, FULL_PANE_VS } from '../density/full-pane.js';
import { capturePipelineState, restorePipelineState } from '../density/pipeline-state.js';
import { ReductionChain, ReductionLevels, reductionLevelsBytes } from '../density/reduce.js';
import { ContractError } from '../../utils/errors.js';
import { INK_BLOCK_FS, INK_MIXES, INK_RESOLVE_FS, inkBlockTexels } from './ink-shaders.js';

/** Bytes per texel of the two accumulation targets: RGBA32F and RG32F. */
const TARGET_BYTES_PER_TEXEL = 16 + 8;
/** Bytes per texel of the block statistics (RG32F). */
const BLOCK_BYTES_PER_TEXEL = 8;
/**
 * The GPU bytes the targets of a frame of `width` × `height` pixels, at
 * `pixelRatio` of them per CSS pixel, hold (`InkPass.resize`): the two accumulation targets, the block statistics
 * and their reduction's levels. Known before they are made, so a refusal
 * names the bytes it could not get, and counted from here once they are.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} pixelRatio
 * @returns {number}
 */
export function inkTargetBytes(width, height, pixelRatio) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError(`The ink's targets are a whole number of pixels each way, not ${width}×${height}.`);
  }
  const block = inkBlockTexels(pixelRatio);
  const blockWidth = Math.ceil(width / block);
  const blockHeight = Math.ceil(height / block);
  return width * height * TARGET_BYTES_PER_TEXEL + blockWidth * blockHeight * BLOCK_BYTES_PER_TEXEL
    + reductionLevelsBytes(blockWidth, blockHeight, 'RG32F');
}

/** Bytes per stop of the colour map (RGBA32F). */
const STOP_BYTES = 16;
/** The texture unit the colour map is read from in the resolve. */
const COLOR_MAP_UNIT = 3;

/**
 * @typedef {object} InkResolve
 * @property {number} strength - The ink's strength: 1 puts the typical cell
 *   at `TYPICAL_INK`; finite and above 0.
 * @property {number} readShare - The share of the drawn cells that are read
 *   (1 when every cell is): the read cells' ink stands for every cell, so the
 *   typical density counts it at this share. From 0 to 1.
 * @property {ArrayLike<number>} zeroColor - The grey of the cells beneath
 *   (sRGB, 0..1), as the point looks draw it (`zeroCellColor`).
 * @property {ArrayLike<number>} unreadColor - The fade of the cells not read
 *   (`unreadCellColor`).
 * @property {ArrayLike<number>|null} neutralInk - The ink of cells no field
 *   colours (sRGB, 0..1), or null to ink the coloured cells by `mix`.
 * @property {keyof typeof INK_MIXES} mix - What the coloured cells were
 *   summed as (`INK_MIXES`, the same the point program was given).
 * @property {ArrayLike<ArrayLike<number>>|null} colorMap - For the mix of
 *   values, the colour map's stops (sRGB, 0..1, at least two, evenly spaced
 *   from 0 to 1, as `data/palettes.js` holds them); null for colours.
 * @property {ArrayLike<number>} tint - The tint while a highlight is shown
 *   (`HIGHLIGHT_TINT`): the background (sRGB, 0..1) and the share of the way
 *   to it every layer's colour is mixed, 0 for none; four numbers.
 */

/**
 * @param {ArrayLike<number>} rgb
 * @param {string} label
 */
function requireRgb(rgb, label) {
  if (rgb === null || typeof rgb !== 'object' || rgb.length !== 3) {
    throw new TypeError(`The ink's ${label} is three channels from 0 to 1.`);
  }
  for (let channel = 0; channel < 3; channel++) {
    if (!(rgb[channel] >= 0 && rgb[channel] <= 1)) {
      throw new RangeError(`The ink's ${label} channel ${channel} is from 0 to 1, not ${rgb[channel]}.`);
    }
  }
  return rgb;
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {WebGLProgram} program
 * @param {string[]} names
 * @returns {Record<string, WebGLUniformLocation>}
 */
function requireUniforms(gl, program, names) {
  /** @type {Record<string, WebGLUniformLocation>} */
  const locations = {};
  for (const name of names) {
    const location = gl.getUniformLocation(program, name);
    if (location === null) throw new Error(`The ink program lacks its uniform ${name}.`);
    locations[name] = location;
  }
  return locations;
}

/**
 * A float32 texture read texel by texel (NEAREST: a float32 texture filters
 * only with OES_texture_float_linear, and nothing here filters).
 *
 * @param {WebGL2RenderingContext} gl
 * @param {number} internalFormat
 * @param {number} width
 * @param {number} height
 */
function floatTexture(gl, internalFormat, width, height) {
  const texture = gl.createTexture();
  if (texture === null) throw new Error('An ink target could not be allocated.');
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, internalFormat, width, height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/**
 * @typedef {object} InkTargets
 * @property {number} width
 * @property {number} height
 * @property {number} pixelRatio
 * @property {WebGLTexture} coloured
 * @property {WebGLTexture} lower
 * @property {WebGLFramebuffer} accumulation
 * @property {WebGLTexture} blocks
 * @property {WebGLFramebuffer} blockFramebuffer
 * @property {ReductionLevels} levels
 */

/** The density ink's programs and targets on one WebGL2 context. */
export class InkPass {
  /**
   * The programs, made now; the targets wait for `resize`. Throws where the
   * context cannot sum into float32 targets (`missingFloatAccumulation`,
   * which a caller asks first to refuse the look in words).
   *
   * @param {WebGL2RenderingContext} gl
   */
  constructor(gl) {
    const missing = missingFloatAccumulation(gl);
    if (missing !== null) {
      throw new Error(`The density ink needs the WebGL2 extension ${missing.extension}.`);
    }
    this.gl = gl;
    this.deleted = false;
    /** @type {InkTargets|null} */
    this._targets = null;
    /** @type {import('../density/pipeline-state.js').PipelineState|null} */
    this._outside = null;
    /** @type {WebGLProgram|null} */
    this._blockProgram = null;
    /** @type {WebGLProgram|null} */
    this._resolveProgram = null;
    /** @type {FullPaneTriangle|null} */
    this._fullPane = null;
    /** @type {ReductionChain|null} */
    this._sums = null;
    /**
     * The colour map's texture and the stops it holds (`_colorMapFor`).
     * @type {WebGLTexture|null}
     */
    this._colorMap = null;
    this._colorMapStops = new Float32Array(0);
    try {
      this._blockProgram = createProgram(gl, FULL_PANE_VS, INK_BLOCK_FS);
      this._blockUniforms = requireUniforms(gl, this._blockProgram, ['u_coloured', 'u_lower', 'u_region', 'u_readShare', 'u_blockTexels']);
      this._resolveProgram = createProgram(gl, FULL_PANE_VS, INK_RESOLVE_FS);
      this._resolveUniforms = requireUniforms(gl, this._resolveProgram, [
        'u_coloured', 'u_lower', 'u_typical', 'u_strength', 'u_zeroColor', 'u_unreadColor', 'u_neutral', 'u_neutralInk', 'u_tint',
        'u_inkMix', 'u_colorMap',
      ]);
      this._fullPane = new FullPaneTriangle(gl);
      this._sums = new ReductionChain(gl, 'sum', this._fullPane);
    } catch (error) {
      this.delete();
      throw error;
    }
  }

  /** GPU bytes its targets and colour map hold (0 before `resize`). */
  get bytes() {
    const targets = this._targets;
    const colorMap = (this._colorMapStops.length / 4) * STOP_BYTES;
    return targets === null ? colorMap : inkTargetBytes(targets.width, targets.height, targets.pixelRatio) + colorMap;
  }

  /**
   * The texture holding `stops`, written again only when they change (a
   * colour map is a few dozen stops). Binds it to the active unit.
   *
   * @param {ArrayLike<ArrayLike<number>>} stops
   * @returns {WebGLTexture}
   */
  _colorMapFor(stops) {
    const gl = this.gl;
    if (stops === null || typeof stops !== 'object' || !(stops.length >= 2)) {
      throw new TypeError('The ink\'s colour map is at least two stops.');
    }
    let same = this._colorMap !== null && this._colorMapStops.length === stops.length * 4;
    for (let stop = 0; stop < stops.length; stop++) {
      requireRgb(stops[stop], `colour map stop ${stop}`);
      for (let channel = 0; channel < 3 && same; channel++) {
        same = this._colorMapStops[stop * 4 + channel] === Math.fround(stops[stop][channel]);
      }
    }
    if (same) {
      gl.bindTexture(gl.TEXTURE_2D, this._colorMap);
      return /** @type {WebGLTexture} */ (this._colorMap);
    }
    const flat = new Float32Array(stops.length * 4);
    for (let stop = 0; stop < stops.length; stop++) {
      flat.set([stops[stop][0], stops[stop][1], stops[stop][2], 1], stop * 4);
    }
    if (this._colorMap !== null) deleteTextureTracked(gl, this._colorMap);
    this._colorMap = floatTexture(gl, gl.RGBA32F, stops.length, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, stops.length, 1, gl.RGBA, gl.FLOAT, flat);
    this._colorMapStops = flat;
    return this._colorMap;
  }

  /**
   * Size the targets for a frame of `width` × `height` pixels (the
   * framebuffer the points are drawn for) at `pixelRatio` drawn pixels per CSS
   * pixel, which sizes the blocks; nothing is made again at the size and ratio
   * they have. It asks the context nothing: the caller reads its answer, at
   * once (a figure, the look entered) or once the GPU has run the frame that
   * made them (`framebuffers`, `deferFramebufferCheck`). Their formats are
   * ones the context draws into (`missingFloatAccumulation`), so only memory
   * can refuse them. Leaves the texture and framebuffer bindings as they
   * were.
   *
   * @param {number} width
   * @param {number} height
   * @param {number} pixelRatio
   */
  resize(width, height, pixelRatio) {
    if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
      throw new RangeError(`The ink's targets are a whole number of pixels each way, not ${width}×${height}.`);
    }
    if (this._outside !== null) throw new Error('The ink cannot be resized between begin() and end().');
    const block = inkBlockTexels(pixelRatio);
    const held = this._targets;
    if (held !== null && held.width === width && held.height === height && held.pixelRatio === pixelRatio) return;
    this._deleteTargets();
    const gl = this.gl;
    const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const previousFramebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    /** @type {Partial<InkTargets>} */
    const made = { width, height, pixelRatio };
    try {
      made.coloured = floatTexture(gl, gl.RGBA32F, width, height);
      made.lower = floatTexture(gl, gl.RG32F, width, height);
      made.accumulation = this._framebuffer([made.coloured, made.lower]);
      const blockWidth = Math.ceil(width / block);
      const blockHeight = Math.ceil(height / block);
      made.blocks = floatTexture(gl, gl.RG32F, blockWidth, blockHeight);
      made.blockFramebuffer = this._framebuffer([made.blocks]);
      made.levels = new ReductionLevels(gl, blockWidth, blockHeight, 'RG32F');
      this._targets = /** @type {InkTargets} */ (made);
    } catch (error) {
      this._targets = /** @type {InkTargets} */ (made);
      this._deleteTargets();
      throw error;
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, previousTexture);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousFramebuffer);
    }
  }

  /**
   * A framebuffer drawing into `textures`, one colour attachment each.
   *
   * @param {WebGLTexture[]} textures
   * @returns {WebGLFramebuffer}
   */
  _framebuffer(textures) {
    const gl = this.gl;
    const framebuffer = gl.createFramebuffer();
    if (framebuffer === null) throw new Error('An ink framebuffer could not be allocated.');
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
    const attachments = textures.map((texture, index) => {
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + index, gl.TEXTURE_2D, texture, 0);
      return gl.COLOR_ATTACHMENT0 + index;
    });
    gl.drawBuffers(attachments);
    return framebuffer;
  }

  /** The framebuffers of its targets (none before `resize`). */
  framebuffers() {
    const targets = this._targets;
    if (targets === null) return [];
    return [targets.accumulation, targets.blockFramebuffer, ...targets.levels.framebuffers()];
  }

  /** Delete its targets: `resize` makes them again. */
  releaseTargets() {
    if (this._outside !== null) throw new Error('The ink cannot let its targets go between begin() and end().');
    this._deleteTargets();
  }

  /**
   * Start a pane: its region is the current viewport. Saves the caller's
   * state, binds the targets, clears them in the pane and leaves the scissor
   * on it (so no sprite's ink reaches another pane), with additive blending
   * and no depth test (sums need no order and no occlusion). The caller then
   * draws the pane's points with the ink program.
   */
  begin() {
    const targets = this._targets;
    if (targets === null) throw new Error('The ink has no targets: resize() comes first.');
    if (this._outside !== null) throw new Error('The ink began a pane twice without end().');
    const gl = this.gl;
    const outside = capturePipelineState(gl);
    const [x, y, width, height] = outside.viewport;
    if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > targets.width || y + height > targets.height) {
      throw new RangeError(`The pane ${width}×${height} at ${x},${y} lies outside the ink's ${targets.width}×${targets.height} targets.`);
    }
    this._outside = outside;
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.accumulation);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(x, y, width, height);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
  }

  /**
   * End a pane: take its typical density, composite its ink over the
   * framebuffer that was bound at `begin()` (in the pane), and put back the
   * caller's state as it was then.
   *
   * @param {InkResolve} resolve
   */
  end({ strength, readShare, zeroColor, unreadColor, neutralInk, mix, colorMap, tint }) {
    const outside = this._outside;
    const targets = this._targets;
    if (outside === null || targets === null) throw new Error('The ink ended a pane it did not begin.');
    if (!(Number.isFinite(strength) && strength > 0)) {
      throw new RangeError(`The ink's strength is a finite number above 0, not ${strength}.`);
    }
    if (!(readShare >= 0 && readShare <= 1)) {
      throw new RangeError(`The ink's read share is from 0 to 1, not ${readShare}.`);
    }
    requireRgb(zeroColor, 'grey for 0');
    requireRgb(unreadColor, 'colour of cells not read');
    if (neutralInk !== null) requireRgb(neutralInk, 'neutral ink');
    if (tint === null || typeof tint !== 'object' || tint.length !== 4
      || !(tint[0] >= 0 && tint[0] <= 1 && tint[1] >= 0 && tint[1] <= 1 && tint[2] >= 0 && tint[2] <= 1 && tint[3] >= 0 && tint[3] <= 1)) {
      throw new ContractError('ink-tint', 'The ink\'s tint is the background\'s three channels and a share, each from 0 to 1.');
    }
    if (!Object.hasOwn(INK_MIXES, mix)) {
      throw new RangeError(`The ink mixes ${Object.keys(INK_MIXES).join(' or ')}, not ${mix}.`);
    }
    if ((mix === 'values') !== (colorMap !== null)) {
      throw new TypeError('The ink\'s mix of values reads a colour map, and only it does.');
    }
    const gl = this.gl;
    const fullPane = /** @type {FullPaneTriangle} */ (this._fullPane);
    const [x, y, width, height] = outside.viewport;
    try {
      for (const capability of [gl.BLEND, gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.CULL_FACE, gl.STENCIL_TEST, gl.RASTERIZER_DISCARD]) {
        gl.disable(capability);
      }
      gl.colorMask(true, true, true, true);
      for (let unit = 0; unit <= COLOR_MAP_UNIT; unit++) gl.bindSampler(unit, null);

      // The pane's blocks, then their sums folded to one texel.
      const blockTexels = inkBlockTexels(targets.pixelRatio);
      const blockWidth = Math.ceil(width / blockTexels);
      const blockHeight = Math.ceil(height / blockTexels);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targets.blockFramebuffer);
      gl.viewport(0, 0, blockWidth, blockHeight);
      gl.useProgram(this._blockProgram);
      const block = this._blockUniforms;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, targets.coloured);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, targets.lower);
      gl.uniform1i(block.u_coloured, 0);
      gl.uniform1i(block.u_lower, 1);
      gl.uniform4i(block.u_region, x, y, width, height);
      gl.uniform1f(block.u_readShare, readShare);
      gl.uniform1i(block.u_blockTexels, blockTexels);
      fullPane.draw();
      const typical = /** @type {ReductionChain} */ (this._sums).reduce(targets.levels, targets.blocks, blockWidth, blockHeight);

      // The resolve, over the frame in the pane.
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, outside.drawFramebuffer);
      gl.viewport(x, y, width, height);
      gl.useProgram(this._resolveProgram);
      const uniforms = this._resolveUniforms;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, targets.coloured);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, targets.lower);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, typical);
      gl.activeTexture(gl.TEXTURE0 + COLOR_MAP_UNIT);
      if (colorMap === null) gl.bindTexture(gl.TEXTURE_2D, null);
      else this._colorMapFor(colorMap);
      gl.uniform1i(uniforms.u_coloured, 0);
      gl.uniform1i(uniforms.u_lower, 1);
      gl.uniform1i(uniforms.u_typical, 2);
      gl.uniform1i(uniforms.u_colorMap, COLOR_MAP_UNIT);
      gl.uniform1i(uniforms.u_inkMix, INK_MIXES[mix]);
      gl.uniform1f(uniforms.u_strength, strength);
      gl.uniform3f(uniforms.u_zeroColor, zeroColor[0], zeroColor[1], zeroColor[2]);
      gl.uniform3f(uniforms.u_unreadColor, unreadColor[0], unreadColor[1], unreadColor[2]);
      gl.uniform1i(uniforms.u_neutral, neutralInk === null ? 0 : 1);
      const neutral = neutralInk ?? zeroColor;
      gl.uniform3f(uniforms.u_neutralInk, neutral[0], neutral[1], neutral[2]);
      gl.uniform4f(uniforms.u_tint, tint[0], tint[1], tint[2], tint[3]);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      fullPane.draw();
    } finally {
      this._outside = null;
      restorePipelineState(gl, outside);
    }
  }

  /**
   * Give up a pane begun and not ended (its caller's draw failed): the
   * caller's state is put back as `begin()` found it, and nothing is drawn.
   */
  cancel() {
    const outside = this._outside;
    if (outside === null) return;
    this._outside = null;
    restorePipelineState(this.gl, outside);
  }

  /** Whether its programs belong to the context as it is (a restored context has none of them). */
  isLive() {
    const gl = this.gl;
    return !this.deleted && gl.isProgram(this._resolveProgram) && gl.isProgram(this._blockProgram)
      && /** @type {ReductionChain} */ (this._sums).isLive() && /** @type {FullPaneTriangle} */ (this._fullPane).isLive();
  }

  _deleteTargets() {
    const targets = this._targets;
    if (targets === null) return;
    const gl = this.gl;
    targets.levels?.delete();
    for (const framebuffer of [targets.accumulation, targets.blockFramebuffer]) {
      if (framebuffer) gl.deleteFramebuffer(framebuffer);
    }
    for (const texture of [targets.coloured, targets.lower, targets.blocks]) {
      if (texture) deleteTextureTracked(gl, texture);
    }
    this._targets = null;
  }

  /** Delete its programs and targets. */
  delete() {
    const gl = this.gl;
    this._deleteTargets();
    this._sums?.delete();
    this._fullPane?.delete();
    if (this._colorMap !== null) deleteTextureTracked(gl, this._colorMap);
    this._colorMap = null;
    this._colorMapStops = new Float32Array(0);
    deleteProgramReleasingUse(gl, this._blockProgram);
    deleteProgramReleasingUse(gl, this._resolveProgram);
    this._sums = null;
    this._fullPane = null;
    this._blockProgram = null;
    this._resolveProgram = null;
    this.deleted = true;
  }
}
