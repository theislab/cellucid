/**
 * The pipeline state a density pass changes inside another's frame, saved
 * before it and put back after it: the smoke density build and its derived
 * volumes, and the density ink's reduction and resolve. Whoever drew before
 * the pass draws on as if it had not run.
 *
 * Bindings are read from the context (every engine answers them on the
 * page); the rest from its state shadow (`rendering/gl-state-shadow.js`),
 * since asking the context for them waits for every queued command in
 * Firefox and WebKit. A density pass uses texture units 0 to 3 (and whichever
 * unit is active), which are the units saved.
 *
 * @module rendering/density/pipeline-state
 */

import { glStateOf } from '../gl-state-shadow.js';
import { restorableTexture } from '../gl-utils.js';

/**
 * @typedef {object} PipelineState
 * @property {number} activeTexture
 * @property {WebGLBuffer|null} arrayBuffer
 * @property {boolean} blend
 * @property {number} blendDstAlpha
 * @property {number} blendDstRgb
 * @property {number} blendEquationAlpha
 * @property {number} blendEquationRgb
 * @property {number} blendSrcAlpha
 * @property {number} blendSrcRgb
 * @property {number[]} clearColor
 * @property {boolean[]} colorMask
 * @property {boolean} cullFace
 * @property {boolean} depthTest
 * @property {boolean} dither
 * @property {WebGLFramebuffer|null} drawFramebuffer
 * @property {WebGLProgram|null} program
 * @property {boolean} rasterizerDiscard
 * @property {WebGLFramebuffer|null} readFramebuffer
 * @property {number[]} scissorBox
 * @property {boolean} scissorTest
 * @property {boolean} stencilTest
 * @property {{unit: number, sampler: WebGLSampler|null, texture2D: WebGLTexture|null, texture3D: WebGLTexture|null}[]} textureBindings
 * @property {WebGLVertexArrayObject|null} vertexArray
 * @property {number[]} viewport
 */

/** The texture units a density pass binds. */
const DENSITY_TEXTURE_UNITS = 4;

/**
 * @param {WebGL2RenderingContext} gl
 */
function captureTextureBindings(gl) {
  const activeTexture = glStateOf(gl).activeTexture;
  const units = [];
  for (let unit = 0; unit < DENSITY_TEXTURE_UNITS; unit++) units.push(gl.TEXTURE0 + unit);
  if (!units.includes(activeTexture)) units.push(activeTexture);
  const bindings = [];
  for (const unit of units) {
    gl.activeTexture(unit);
    bindings.push({
      unit,
      sampler: gl.getParameter(gl.SAMPLER_BINDING),
      texture2D: gl.getParameter(gl.TEXTURE_BINDING_2D),
      texture3D: gl.getParameter(gl.TEXTURE_BINDING_3D),
    });
  }
  gl.activeTexture(activeTexture);
  return { activeTexture, bindings };
}

/**
 * The state a density pass may change, as it is now.
 *
 * @param {WebGL2RenderingContext} gl
 * @returns {PipelineState}
 */
export function capturePipelineState(gl) {
  const textures = captureTextureBindings(gl);
  const shadow = glStateOf(gl);
  const blendFunc = shadow.blendFunc;
  const blendEquation = shadow.blendEquation;
  return {
    activeTexture: textures.activeTexture,
    arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    blend: shadow.isEnabled(gl.BLEND),
    blendDstAlpha: blendFunc.dstAlpha,
    blendDstRgb: blendFunc.dstRgb,
    blendEquationAlpha: blendEquation.alpha,
    blendEquationRgb: blendEquation.rgb,
    blendSrcAlpha: blendFunc.srcAlpha,
    blendSrcRgb: blendFunc.srcRgb,
    clearColor: shadow.clearColor,
    colorMask: shadow.colorMask,
    cullFace: shadow.isEnabled(gl.CULL_FACE),
    depthTest: shadow.isEnabled(gl.DEPTH_TEST),
    dither: shadow.isEnabled(gl.DITHER),
    drawFramebuffer: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    rasterizerDiscard: shadow.isEnabled(gl.RASTERIZER_DISCARD),
    readFramebuffer: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
    scissorBox: Array.from(shadow.scissorBox),
    scissorTest: shadow.isEnabled(gl.SCISSOR_TEST),
    stencilTest: shadow.isEnabled(gl.STENCIL_TEST),
    textureBindings: textures.bindings,
    vertexArray: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    viewport: Array.from(shadow.viewport),
  };
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {number} capability
 * @param {boolean} enabled
 */
function restoreCapability(gl, capability, enabled) {
  if (enabled) gl.enable(capability);
  else gl.disable(capability);
}

/**
 * Put back the state `capturePipelineState` saved.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {PipelineState} state
 */
export function restorePipelineState(gl, state) {
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, state.drawFramebuffer);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, state.readFramebuffer);
  const [x, y, width, height] = state.viewport;
  gl.viewport(x, y, width, height);
  const [scissorX, scissorY, scissorWidth, scissorHeight] = state.scissorBox;
  gl.scissor(scissorX, scissorY, scissorWidth, scissorHeight);
  const [red, green, blue, alpha] = state.clearColor;
  gl.clearColor(red, green, blue, alpha);
  const [maskRed, maskGreen, maskBlue, maskAlpha] = state.colorMask;
  gl.colorMask(maskRed, maskGreen, maskBlue, maskAlpha);
  gl.blendFuncSeparate(
    state.blendSrcRgb,
    state.blendDstRgb,
    state.blendSrcAlpha,
    state.blendDstAlpha
  );
  gl.blendEquationSeparate(
    state.blendEquationRgb,
    state.blendEquationAlpha
  );
  restoreCapability(gl, gl.BLEND, state.blend);
  restoreCapability(gl, gl.CULL_FACE, state.cullFace);
  restoreCapability(gl, gl.DEPTH_TEST, state.depthTest);
  restoreCapability(gl, gl.DITHER, state.dither);
  restoreCapability(gl, gl.RASTERIZER_DISCARD, state.rasterizerDiscard);
  restoreCapability(gl, gl.SCISSOR_TEST, state.scissorTest);
  restoreCapability(gl, gl.STENCIL_TEST, state.stencilTest);
  gl.useProgram(state.program);
  gl.bindVertexArray(state.vertexArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, state.arrayBuffer);
  for (const binding of state.textureBindings) {
    gl.activeTexture(binding.unit);
    // A binding saved before the pass may name a texture deleted since:
    // it is not restored (gl-utils.js `restorableTexture`).
    gl.bindTexture(gl.TEXTURE_2D, restorableTexture(binding.texture2D));
    gl.bindTexture(gl.TEXTURE_3D, restorableTexture(binding.texture3D));
    gl.bindSampler(binding.unit - gl.TEXTURE0, binding.sampler);
  }
  gl.activeTexture(state.activeTexture);
}
