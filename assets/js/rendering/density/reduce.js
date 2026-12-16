/**
 * A float texture reduced to one texel on the GPU, so a pass reads a
 * statistic of a whole target without a read-back: the smoke build's largest
 * density (`max`), the density ink's sums over the pane (`sum`).
 *
 * Each fold pass writes one texel for every `REDUCTION_FOLD` × `REDUCTION_FOLD`
 * texels of its input, down to 1×1. The tree is fixed by the input's size, so
 * a sum is added in the same order every time and its bytes repeat; a
 * maximum is exact in any order. The levels are allocated once for the
 * largest input and reused for any smaller one (a pane of a larger frame).
 *
 * @module rendering/density/reduce
 */

import { createProgram, deleteProgramReleasingUse, deleteTextureTracked } from '../gl-utils.js';
import { FULL_PANE_VS } from './full-pane.js';

/** Texels per side a fold pass reads into one. */
export const REDUCTION_FOLD = 4;

/** How a fold combines its texels, by name, as GLSL over `result` and `value`. */
const COMBINE = Object.freeze({
  max: 'max(result, value)',
  sum: 'result + value',
});

/** The float formats a reduction keeps, with their bytes per texel. */
const LEVEL_FORMATS = Object.freeze({
  R32F: 4,
  RG32F: 8,
});

/**
 * The fragment stage of a fold pass combining by `op` (drawn with
 * `FULL_PANE_VS`).
 *
 * @param {keyof typeof COMBINE} op
 * @returns {string}
 */
export function reductionFoldSource(op) {
  return `#version 300 es
precision highp float;
precision highp sampler2D;

// The level below and the part of it in use (a level is allocated for the
// largest input, and a smaller one uses its lower-left corner).
uniform sampler2D u_input;
uniform ivec2 u_inputSize;

out vec4 o_folded;

void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * ${REDUCTION_FOLD};
  vec4 result = vec4(0.0);
  for (int y = 0; y < ${REDUCTION_FOLD}; y++) {
    for (int x = 0; x < ${REDUCTION_FOLD}; x++) {
      ivec2 at = base + ivec2(x, y);
      if (all(lessThan(at, u_inputSize))) {
        vec4 value = texelFetch(u_input, at, 0);
        result = ${COMBINE[op]};
      }
    }
  }
  o_folded = result;
}
`;
}

/**
 * The sizes of the levels a `width` × `height` input folds through, the last
 * 1×1; none for an input of one texel.
 *
 * @param {number} width
 * @param {number} height
 * @returns {{width: number, height: number}[]}
 */
function levelSizes(width, height) {
  const sizes = [];
  let levelWidth = width;
  let levelHeight = height;
  while (levelWidth > 1 || levelHeight > 1) {
    levelWidth = Math.ceil(levelWidth / REDUCTION_FOLD);
    levelHeight = Math.ceil(levelHeight / REDUCTION_FOLD);
    sizes.push({ width: levelWidth, height: levelHeight });
  }
  return sizes;
}

/**
 * The GPU bytes the levels of a reduction of a `width` × `height` input in
 * `format` hold: what `ReductionLevels` allocates for it, known before it is
 * made (a refusal names the bytes it could not get).
 *
 * @param {number} width
 * @param {number} height
 * @param {keyof typeof LEVEL_FORMATS} format
 * @returns {number}
 */
export function reductionLevelsBytes(width, height, format) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError(`A reduction's input is a whole number of texels each way, not ${width}×${height}.`);
  }
  if (!Object.hasOwn(LEVEL_FORMATS, format)) {
    throw new RangeError(`A reduction keeps ${Object.keys(LEVEL_FORMATS).join(' or ')}, not ${format}.`);
  }
  let bytes = 0;
  for (const size of levelSizes(width, height)) bytes += size.width * size.height * LEVEL_FORMATS[format];
  return bytes;
}

/**
 * The levels of one reduction: a texture and a framebuffer holding it for
 * each, made once. Making them asks the context nothing: their format is one
 * the context draws into, and the owner reads whether memory held them
 * (`InkPass.resize`). Owned by the caller, who deletes them.
 */
export class ReductionLevels {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {number} width - The largest input's width.
   * @param {number} height
   * @param {keyof typeof LEVEL_FORMATS} format
   */
  constructor(gl, width, height, format) {
    const bytes = reductionLevelsBytes(width, height, format);
    this.gl = gl;
    this.deleted = false;
    this.width = width;
    this.height = height;
    /** @type {{width: number, height: number, texture: WebGLTexture, framebuffer: WebGLFramebuffer}[]} */
    this.levels = [];
    /** GPU bytes the levels hold (`reductionLevelsBytes`), once made. */
    this.bytes = 0;
    const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const previousFramebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    try {
      for (const size of levelSizes(width, height)) {
        const texture = gl.createTexture();
        const framebuffer = gl.createFramebuffer();
        if (texture === null || framebuffer === null) {
          if (texture !== null) deleteTextureTracked(gl, texture);
          if (framebuffer !== null) gl.deleteFramebuffer(framebuffer);
          throw new Error('A reduction level could not be allocated.');
        }
        this.levels.push({ ...size, texture, framebuffer });
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl[format], size.width, size.height);
        // A float32 texture filters only with OES_texture_float_linear;
        // a fold reads it texel by texel and needs no filtering.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      }
      this.bytes = bytes;
    } catch (error) {
      this.delete();
      throw error;
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, previousTexture);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousFramebuffer);
    }
  }

  /** The framebuffer of each level. */
  framebuffers() {
    return this.levels.map(level => level.framebuffer);
  }

  delete() {
    const gl = this.gl;
    for (const level of this.levels) {
      gl.deleteFramebuffer(level.framebuffer);
      deleteTextureTracked(gl, level.texture);
    }
    this.levels = [];
    this.bytes = 0;
    this.deleted = true;
  }
}

/**
 * The fold program of one combining operation, drawn with a full-pane
 * triangle its owner lends (`full-pane.js`).
 */
export class ReductionChain {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {keyof typeof COMBINE} op
   * @param {import('./full-pane.js').FullPaneTriangle} fullPane
   */
  constructor(gl, op, fullPane) {
    if (!Object.hasOwn(COMBINE, op)) {
      throw new RangeError(`A reduction combines by ${Object.keys(COMBINE).join(' or ')}, not ${op}.`);
    }
    this.gl = gl;
    this.deleted = false;
    this.fullPane = fullPane;
    /** @type {WebGLProgram|null} */
    this.program = createProgram(gl, FULL_PANE_VS, reductionFoldSource(op));
    const input = gl.getUniformLocation(this.program, 'u_input');
    const inputSize = gl.getUniformLocation(this.program, 'u_inputSize');
    if (input === null || inputSize === null) {
      this.delete();
      throw new Error('The reduction program lacks its input uniforms.');
    }
    this.uniforms = { input, inputSize };
  }

  /**
   * Fold the lower-left `width` × `height` texels of `input` (unit 0) down to
   * one texel, through `levels`, and answer the texture holding it (`input`
   * itself when it is one texel). Draws with blending, scissor, depth,
   * stencil, culling and rasterizer discard off, every colour channel
   * written: the caller has set them so and saved its own state
   * (`pipeline-state.js`). Leaves the last level's framebuffer, this
   * program, the triangle and `input`'s last level bound.
   *
   * @param {ReductionLevels} levels - Allocated for at least this input.
   * @param {WebGLTexture} input
   * @param {number} width
   * @param {number} height
   * @returns {WebGLTexture}
   */
  reduce(levels, input, width, height) {
    if (width > levels.width || height > levels.height || width < 1 || height < 1) {
      throw new RangeError(`A reduction for ${levels.width}×${levels.height} cannot fold ${width}×${height}.`);
    }
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniform1i(this.uniforms.input, 0);
    gl.activeTexture(gl.TEXTURE0);
    let source = input;
    let sourceWidth = width;
    let sourceHeight = height;
    for (const level of levels.levels) {
      if (sourceWidth === 1 && sourceHeight === 1) break;
      const nextWidth = Math.ceil(sourceWidth / REDUCTION_FOLD);
      const nextHeight = Math.ceil(sourceHeight / REDUCTION_FOLD);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, level.framebuffer);
      gl.viewport(0, 0, nextWidth, nextHeight);
      gl.bindTexture(gl.TEXTURE_2D, source);
      gl.uniform2i(this.uniforms.inputSize, sourceWidth, sourceHeight);
      this.fullPane.draw();
      source = level.texture;
      sourceWidth = nextWidth;
      sourceHeight = nextHeight;
    }
    return source;
  }

  /** Whether its program belongs to the context as it is. */
  isLive() {
    return !this.deleted && this.gl.isProgram(this.program);
  }

  /** Deletes the program; the triangle is its owner's. */
  delete() {
    deleteProgramReleasingUse(this.gl, this.program);
    this.program = null;
    this.deleted = true;
  }
}
