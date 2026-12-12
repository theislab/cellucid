/**
 * One triangle that covers the viewport: what every per-texel density pass
 * draws (the smoke build's normalization and volume layers, a reduction's
 * folds, the ink's block statistics and resolve). Each fragment it shades
 * reads its own texels by `gl_FragCoord`, so the covering primitive changes
 * no value; one triangle has no shared diagonal to shade twice.
 *
 * @module rendering/density/full-pane
 */

/**
 * The vertex stage of a full-pane pass: the triangle's corners at location 0
 * (`a_position`, clip space).
 */
export const FULL_PANE_VS = `#version 300 es
layout(location = 0) in vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

/** Clip-space corners whose triangle holds the square [-1, 1]². */
const CORNERS = Object.freeze([-1, -1, 3, -1, -1, 3]);

/**
 * The triangle's buffer and vertex array on one context. Location 0 is fed
 * by a buffer rather than left disabled, so no engine emulates a disabled
 * attribute 0 for it.
 */
export class FullPaneTriangle {
  /**
   * Made with the context's vertex array and array buffer bindings left as
   * they were.
   *
   * @param {WebGL2RenderingContext} gl
   */
  constructor(gl) {
    this.gl = gl;
    this.deleted = false;
    const previousVertexArray = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const previousBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    /** @type {WebGLBuffer|null} */
    this.buffer = gl.createBuffer();
    /** @type {WebGLVertexArrayObject|null} */
    this.vertexArray = gl.createVertexArray();
    try {
      if (this.buffer === null || this.vertexArray === null) {
        throw new Error('The full-pane triangle could not be allocated.');
      }
      gl.bindVertexArray(this.vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(CORNERS), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    } catch (error) {
      this.delete();
      throw error;
    } finally {
      gl.bindVertexArray(previousVertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, previousBuffer);
    }
  }

  /** Draw the triangle with the current program; leaves its vertex array bound. */
  draw() {
    const gl = this.gl;
    gl.bindVertexArray(this.vertexArray);
    gl.drawArrays(gl.TRIANGLES, 0, CORNERS.length / 2);
  }

  /** Whether its objects belong to the context as it is (a restored context has none of them). */
  isLive() {
    const gl = this.gl;
    return !this.deleted && gl.isBuffer(this.buffer) && gl.isVertexArray(this.vertexArray);
  }

  delete() {
    const gl = this.gl;
    if (this.vertexArray !== null) gl.deleteVertexArray(this.vertexArray);
    if (this.buffer !== null) gl.deleteBuffer(this.buffer);
    this.vertexArray = null;
    this.buffer = null;
    this.deleted = true;
  }
}
