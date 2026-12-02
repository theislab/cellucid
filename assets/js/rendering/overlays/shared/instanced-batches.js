/**
 * @fileoverview An instanced program of the overlays and the batches it
 * draws: one shape (a few corners on the GPU, drawn for every instance) and
 * one interleaved record an instance, written on the CPU and uploaded when it
 * changes, never per frame. The disc program (`disc-program.js`) and the
 * PAGA graph's edge program (`../paga/paga-edge-program.js`) are each their
 * shaders and their record over this, so how a batch is made, uploaded,
 * drawn, deleted and forgotten on a lost context is said once.
 *
 * A program here draws into the pane bound now, with the pane's matrices
 * (`u_mvpMatrix`), its framebuffer's size in device pixels
 * (`u_viewportSize`) and the device pixels a CSS pixel (`u_pixelRatio`);
 * with straight-alpha blending, no depth test, and in instance order. It
 * leaves the state every pass after an overlay starts from: straight-alpha
 * blending, the depth test on, no vertex array bound.
 *
 * @module rendering/overlays/shared/instanced-batches
 */

import { configureStraightAlphaBlending, createProgram, deleteProgramReleasingUse } from '../../gl-utils.js';
import { formatCountOf } from '../../../utils/format-units.js';

/**
 * The records of `capacity` instances of `bytesEach` bytes, on one buffer:
 * the floats and the bytes are two views of it.
 *
 * @param {number} capacity
 * @param {number} bytesEach - A multiple of 4
 * @param {string} noun - What an instance is, for a refusal ("disc")
 * @returns {{ capacity: number, floats: Float32Array, bytes: Uint8Array }}
 */
export function createInstanceRecords(capacity, bytesEach, noun) {
  if (!Number.isSafeInteger(capacity) || capacity < 0) {
    throw new RangeError(`An array of ${noun}s holds a non-negative whole number of them.`);
  }
  const buffer = new ArrayBuffer(capacity * bytesEach);
  return { capacity, floats: new Float32Array(buffer), bytes: new Uint8Array(buffer) };
}

/**
 * One attribute of an instance's record: its location in the vertex shader,
 * its size, and its offset in bytes; `bytes` reads four unsigned bytes as
 * normalized numbers (a color), otherwise it reads floats.
 *
 * @typedef {{location: number, size: number, offset: number, bytes?: boolean}} InstanceAttribute
 */

/**
 * A batch: the vertex array reading the shape and the batch's records, its
 * buffer, the bytes the buffer holds, and the instances uploaded.
 *
 * @typedef {object} InstanceBatch
 * @property {WebGLVertexArrayObject|null} vao
 * @property {WebGLBuffer|null} buffer
 * @property {number} bufferBytes
 * @property {number} count
 */

/**
 * The program on `gl`, and the batches it draws.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {object} spec
 * @param {string} spec.noun - What an instance is ("disc", "PAGA edge"), for the words of a refusal
 * @param {string} spec.vertexSource - Reads the shape's corner at location 0
 * @param {string} spec.fragmentSource
 * @param {Float32Array} spec.corners - The shape: `cornerSize` floats a corner
 * @param {number} spec.cornerSize
 * @param {'TRIANGLE_STRIP'|'TRIANGLES'} spec.mode - How the corners are drawn
 * @param {number} spec.instanceBytes - Bytes of one instance's record
 * @param {ReadonlyArray<InstanceAttribute>} spec.attributes - Of an instance's record
 */
export function createInstancedProgram(gl, { noun, vertexSource, fragmentSource, corners, cornerSize, mode, instanceBytes, attributes }) {
  const vertices = corners.length / cornerSize;
  /** @type {WebGLProgram|null} */
  let program = createProgram(gl, vertexSource, fragmentSource);
  const uniforms = {
    mvpMatrix: gl.getUniformLocation(program, 'u_mvpMatrix'),
    viewportSize: gl.getUniformLocation(program, 'u_viewportSize'),
    pixelRatio: gl.getUniformLocation(program, 'u_pixelRatio'),
  };
  /** @type {WebGLBuffer|null} */
  let shapeBuffer = gl.createBuffer();
  if (shapeBuffer === null) {
    deleteProgramReleasingUse(gl, program);
    throw new Error(`The ${noun} program could not allocate its shape.`);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  /** @type {Set<InstanceBatch>} */
  const batches = new Set();

  function requireProgram(label) {
    if (program === null) throw new Error(`${label}: the ${noun} program is gone.`);
  }

  function requireBatch(batch, label) {
    if (!batches.has(batch)) throw new Error(`${label}: the batch is not one of this program's.`);
  }

  return {
    /** An empty batch. @returns {InstanceBatch} */
    createBatch() {
      requireProgram(`A ${noun} batch`);
      const vao = gl.createVertexArray();
      const buffer = gl.createBuffer();
      if (vao === null || buffer === null) {
        if (vao !== null) gl.deleteVertexArray(vao);
        if (buffer !== null) gl.deleteBuffer(buffer);
        throw new Error(`A ${noun} batch could not allocate its buffers.`);
      }
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, cornerSize, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      for (const { location, size, offset, bytes = false } of attributes) {
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, bytes ? gl.UNSIGNED_BYTE : gl.FLOAT, bytes, instanceBytes, offset);
        gl.vertexAttribDivisor(location, 1);
      }
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      /** @type {InstanceBatch} */
      const batch = { vao, buffer, bufferBytes: 0, count: 0 };
      batches.add(batch);
      return batch;
    },

    /**
     * Put the first `count` records of `instances` in `batch`: in place when
     * its storage holds them, else in new storage of exactly their size.
     *
     * @param {InstanceBatch} batch
     * @param {{ capacity: number, bytes: Uint8Array }} instances
     * @param {number} count
     */
    uploadBatch(batch, instances, count) {
      requireBatch(batch, `A ${noun} upload`);
      if (!Number.isSafeInteger(count) || count < 0 || count > instances.capacity) {
        throw new RangeError(`A ${noun} upload takes up to ${formatCountOf(instances.capacity, noun)}; received ${count}.`);
      }
      const bytes = count * instanceBytes;
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer);
      if (bytes > batch.bufferBytes) {
        gl.bufferData(gl.ARRAY_BUFFER, instances.bytes, gl.DYNAMIC_DRAW, 0, bytes);
        batch.bufferBytes = bytes;
      } else if (bytes > 0) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, instances.bytes, 0, bytes);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      batch.count = count;
    },

    /**
     * Draw `batch` into the pane bound now.
     *
     * @param {InstanceBatch} batch
     * @param {{ mvpMatrix: Float32Array, viewportWidth: number, viewportHeight: number, devicePixelRatio: number }} frame
     * @returns {number} Instances drawn
     */
    drawBatch(batch, frame) {
      requireBatch(batch, `A ${noun} draw`);
      requireProgram(`A ${noun} draw`);
      if (batch.count === 0) return 0;
      gl.useProgram(program);
      configureStraightAlphaBlending(gl);
      gl.disable(gl.DEPTH_TEST);
      gl.uniformMatrix4fv(uniforms.mvpMatrix, false, frame.mvpMatrix);
      gl.uniform2f(uniforms.viewportSize, frame.viewportWidth, frame.viewportHeight);
      gl.uniform1f(uniforms.pixelRatio, frame.devicePixelRatio);
      gl.bindVertexArray(batch.vao);
      gl.drawArraysInstanced(gl[mode], 0, vertices, batch.count);
      gl.bindVertexArray(null);
      gl.enable(gl.DEPTH_TEST);
      return batch.count;
    },

    /** @param {InstanceBatch} batch */
    deleteBatch(batch) {
      requireBatch(batch, `A ${noun} batch's deletion`);
      batches.delete(batch);
      if (batch.vao !== null) gl.deleteVertexArray(batch.vao);
      if (batch.buffer !== null) gl.deleteBuffer(batch.buffer);
      batch.vao = null;
      batch.buffer = null;
      batch.bufferBytes = 0;
      batch.count = 0;
    },

    /** Delete the program, its shape and every batch. */
    dispose() {
      for (const batch of [...batches]) this.deleteBatch(batch);
      if (shapeBuffer !== null) gl.deleteBuffer(shapeBuffer);
      shapeBuffer = null;
      if (program !== null) deleteProgramReleasingUse(gl, program);
      program = null;
    },

    /**
     * The context is lost: every handle is dead and none may be deleted.
     * Forget them; the owner makes the program again on the restored context.
     */
    handleContextLost() {
      for (const batch of batches) {
        batch.vao = null;
        batch.buffer = null;
        batch.bufferBytes = 0;
        batch.count = 0;
      }
      batches.clear();
      shapeBuffer = null;
      program = null;
    },
  };
}
