/**
 * The density ink on a page's canvas, for `ink-passes.spec.mjs`: the ink's
 * point program (`INK_VS` / `INK_FS`) drawn between `InkPass.begin()` and
 * `end()` as the renderer and the figure export draw it, with the point
 * uniforms of a flat view (identity matrices, a constant sprite size, no fog,
 * no alpha texture), points placed by pixel in the pane.
 */
import { glStateOf } from '/assets/js/rendering/gl-state-shadow.js';
import { createProgram } from '/assets/js/rendering/gl-utils.js';
import {
  allocateLinearTexture,
  planLinearTextureFor,
  setLinearLayoutUniform,
  writeLinearTextureItems,
} from '/assets/js/rendering/linear-texture.js';
import { INK_FS, INK_MIXES, INK_VS } from '/assets/js/rendering/ink/ink-shaders.js';
import { InkPass } from '/assets/js/rendering/ink/ink-pass.js';

/** The units the point program's samplers read: clear of the four the ink's own passes bind. */
const ALPHA_UNIT = 4;
const SLOT_UNIT = 5;
const VALUE_UNIT = 6;

/**
 * A canvas of `width` × `height` with a WebGL2 context, its state shadow, the
 * ink and the ink's point program.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} [pixelRatio] - Drawn pixels per CSS pixel.
 */
export function createInkCanvas(width, height, pixelRatio = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  document.body.append(canvas);
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!(gl instanceof WebGL2RenderingContext)) throw new Error('No WebGL2 context.');
  glStateOf(gl);
  const ink = new InkPass(gl);
  ink.resize(width, height, pixelRatio);
  const program = createProgram(gl, INK_VS, INK_FS);
  const u = name => gl.getUniformLocation(program, name);
  gl.useProgram(program);
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  gl.uniformMatrix4fv(u('u_modelViewMatrix'), false, identity);
  gl.uniformMatrix4fv(u('u_projectionMatrix'), false, identity);
  gl.uniform1f(u('u_pointSizeMax'), 160);
  gl.uniform1f(u('u_pointPixelRatio'), 1);
  gl.uniform1f(u('u_sizeAttenuation'), 0);
  gl.uniform1f(u('u_pointScale'), 1);
  gl.uniform1f(u('u_fogNear'), 0);
  gl.uniform1f(u('u_fogScale'), 0);
  gl.uniform1i(u('u_useAlphaTex'), 0);
  gl.uniform1i(u('u_orderedSlots'), 0);
  gl.uniform1i(u('u_slotBase'), 0);
  gl.uniform1i(u('u_drawPass'), 0);
  gl.uniform1i(u('u_alphaTex'), ALPHA_UNIT);
  gl.uniform1i(u('u_lodIndexTex'), SLOT_UNIT);
  gl.uniform1i(u('u_valueTex'), VALUE_UNIT);
  gl.useProgram(null);
  return { canvas, gl, ink, program, u };
}

/**
 * One batch's points on the GPU: positions (clip space, at the centres of the
 * pane's pixels named), colours, and for the mix of values each cell's
 * position on the colour map in a linear texture.
 */
function uploadBatch(harness, viewport, batch) {
  const { gl } = harness;
  const count = batch.pixels.length / 2;
  const positions = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    positions[i * 2] = ((batch.pixels[i * 2] + 0.5) / viewport[2]) * 2 - 1;
    positions[i * 2 + 1] = ((batch.pixels[i * 2 + 1] + 0.5) / viewport[3]) * 2 - 1;
  }
  const vertexArray = gl.createVertexArray();
  gl.bindVertexArray(vertexArray);
  const buffers = [positions, batch.colors].map((data, location) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(location);
    if (location === 0) gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    else gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    return buffer;
  });
  gl.bindVertexArray(null);
  let values = null;
  if (batch.values !== null) {
    const plan = planLinearTextureFor(gl, count);
    gl.activeTexture(gl.TEXTURE0 + VALUE_UNIT);
    values = { plan, texture: gl.createTexture() };
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, values.texture);
    allocateLinearTexture(gl, gl.R32F, plan);
    writeLinearTextureItems(gl, plan, gl.RED, gl.FLOAT, new Float32Array(batch.values), 1, 0, count);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    gl.activeTexture(gl.TEXTURE0);
  }
  return { count, vertexArray, buffers, values };
}

/**
 * Draw `panes` (each its viewport, its batches and its resolve) over a
 * transparent canvas, and answer the canvas's bytes (rows from the bottom)
 * and, for each pane, the names of the state its ink did not leave as it
 * found it.
 *
 * @param {ReturnType<typeof createInkCanvas>} harness
 * @param {{viewport: number[], batches: {pixels: number[], colors: number[], values: number[]|null, size: number, weight: number}[],
 *   resolve: object}[]} panes
 */
export function drawInk(harness, panes) {
  const { gl, ink, program, u, canvas } = harness;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.disable(gl.SCISSOR_TEST);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  const states = [];
  for (const pane of panes) {
    const uploads = pane.batches.map(batch => uploadBatch(harness, pane.viewport, {
      ...batch, colors: new Uint8Array(batch.colors),
    }));
    // A frame's state as a renderer leaves it before its points.
    gl.viewport(pane.viewport[0], pane.viewport[1], pane.viewport[2], pane.viewport[3]);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, canvas.width, canvas.height);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0.25, 0.5, 0.75, 1);
    gl.useProgram(program);
    const before = stateOf(gl);
    ink.begin();
    gl.uniform1i(u('u_inkMix'), INK_MIXES[pane.resolve.mix]);
    for (const [index, batch] of pane.batches.entries()) {
      const upload = uploads[index];
      gl.uniform1f(u('u_pointSize'), batch.size);
      gl.uniform1f(u('u_inkWeight'), batch.weight);
      if (upload.values !== null) {
        gl.activeTexture(gl.TEXTURE0 + VALUE_UNIT);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, upload.values.texture);
        gl.activeTexture(gl.TEXTURE0);
        setLinearLayoutUniform(gl, u('u_valueLayout'), upload.values.plan);
      }
      gl.bindVertexArray(upload.vertexArray);
      gl.drawArrays(gl.POINTS, 0, upload.count);
    }
    gl.bindVertexArray(null);
    ink.end(pane.resolve);
    const after = stateOf(gl);
    states.push(Object.keys(before).filter(key => !sameValue(before[key], after[key])));
    for (const upload of uploads) {
      gl.deleteVertexArray(upload.vertexArray);
      for (const buffer of upload.buffers) gl.deleteBuffer(buffer);
      if (upload.values !== null) gl.deleteTexture(upload.values.texture);
    }
  }
  const bytes = new Uint8Array(canvas.width * canvas.height * 4);
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  const error = gl.getError();
  return { bytes: Array.from(bytes), states, error };
}

/** Whether two values of `stateOf` are the same (objects by identity, lists item by item). */
function sameValue(a, b) {
  if (Array.isArray(a)) return a.length === b.length && a.every((item, index) => item === b[index]);
  return a === b;
}

/** The state a pane's ink must leave as it found it, read from the context. */
function stateOf(gl) {
  const units = [0, 1, 2, 3].map(unit => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    return gl.getParameter(gl.TEXTURE_BINDING_2D);
  });
  gl.activeTexture(gl.TEXTURE0);
  return {
    framebuffer: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
    viewport: Array.from(gl.getParameter(gl.VIEWPORT)),
    scissorTest: gl.isEnabled(gl.SCISSOR_TEST),
    scissorBox: Array.from(gl.getParameter(gl.SCISSOR_BOX)),
    blend: gl.isEnabled(gl.BLEND),
    blendSrcRgb: gl.getParameter(gl.BLEND_SRC_RGB),
    blendDstAlpha: gl.getParameter(gl.BLEND_DST_ALPHA),
    clearColor: Array.from(gl.getParameter(gl.COLOR_CLEAR_VALUE)),
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    vertexArray: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    units,
  };
}
