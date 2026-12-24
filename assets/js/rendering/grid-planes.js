/**
 * @fileoverview The grid background: the six planes of a box around the data,
 * lined in model space. A plane is drawn while it stands behind the data as
 * the camera sees it, and fades as it turns edge on. The viewer says when it
 * is drawn, with which camera and in which colors and strength (`draw`).
 *
 * @module rendering/grid-planes
 */

import { configureStraightAlphaBlending, deleteProgramReleasingUse } from './gl-utils.js';
import { smoothstep } from './shade-math.js';

/** The box's planes stand this far from the middle, in model space. */
export const GRID_SIZE = 2.0;

/**
 * @typedef {object} GridFrame - What one pane's grid is drawn with
 * @property {Float32Array} mvpMatrix
 * @property {Float32Array} modelMatrix
 * @property {Float32Array} viewMatrix
 * @property {number[]} gridColor
 * @property {number[]} gridBgColor
 * @property {number} gridSpacing
 * @property {number} gridLineWidth
 * @property {number} gridOpacity
 * @property {number[]} axisXColor
 * @property {number[]} axisYColor
 * @property {number[]} axisZColor
 */

/**
 * @param {object} options
 * @param {WebGL2RenderingContext} options.gl
 * @param {WebGLProgram} options.program - The grid program, linked
 * @param {() => boolean} options.isContextLost
 */
export function createGridPlanes({ gl, program, isContextLost }) {
  // === GRID PROGRAM ===
  let gridProgram = program;
  const gridAttribLocations = {
    position: gl.getAttribLocation(gridProgram, 'a_position'),
  };
  const gridUniformLocations = {
    mvpMatrix:    gl.getUniformLocation(gridProgram, 'u_mvpMatrix'),
    modelMatrix:  gl.getUniformLocation(gridProgram, 'u_modelMatrix'),
    gridColor:    gl.getUniformLocation(gridProgram, 'u_gridColor'),
    bgColor:      gl.getUniformLocation(gridProgram, 'u_bgColor'),
    gridSpacing:  gl.getUniformLocation(gridProgram, 'u_gridSpacing'),
    gridLineWidth: gl.getUniformLocation(gridProgram, 'u_gridLineWidth'),
    gridOpacity:  gl.getUniformLocation(gridProgram, 'u_gridOpacity'),
    planeAlpha:   gl.getUniformLocation(gridProgram, 'u_planeAlpha'),
    planeType:    gl.getUniformLocation(gridProgram, 'u_planeType'),
    axisXColor:   gl.getUniformLocation(gridProgram, 'u_axisXColor'),
    axisYColor:   gl.getUniformLocation(gridProgram, 'u_axisYColor'),
    axisZColor:   gl.getUniformLocation(gridProgram, 'u_axisZColor'),
    gridSize:     gl.getUniformLocation(gridProgram, 'u_gridSize'),
  };

  // Grid plane buffers - 6 sides (complete box)
  const gridPlaneBuffers = {
    bottom: gl.createBuffer(),  // XZ plane at y=-s (floor)
    top: gl.createBuffer(),     // XZ plane at y=+s (ceiling)
    back: gl.createBuffer(),    // XY plane at z=-s
    front: gl.createBuffer(),   // XY plane at z=+s
    left: gl.createBuffer(),    // YZ plane at x=-s
    right: gl.createBuffer(),   // YZ plane at x=+s
  };

  function initGridPlanes(s) {
    // Bottom floor (XZ plane at y=-s)
    gl.bindBuffer(gl.ARRAY_BUFFER, gridPlaneBuffers.bottom);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -s, -s, -s,  s, -s, -s,  s, -s, s,
      -s, -s, -s,  s, -s, s,  -s, -s, s
    ]), gl.STATIC_DRAW);

    // Top ceiling (XZ plane at y=+s)
    gl.bindBuffer(gl.ARRAY_BUFFER, gridPlaneBuffers.top);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -s, s, -s,  s, s, -s,  s, s, s,
      -s, s, -s,  s, s, s,  -s, s, s
    ]), gl.STATIC_DRAW);

    // Back wall (XY plane at z=-s)
    gl.bindBuffer(gl.ARRAY_BUFFER, gridPlaneBuffers.back);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -s, -s, -s,  s, -s, -s,  s, s, -s,
      -s, -s, -s,  s, s, -s,  -s, s, -s
    ]), gl.STATIC_DRAW);

    // Front wall (XY plane at z=+s)
    gl.bindBuffer(gl.ARRAY_BUFFER, gridPlaneBuffers.front);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -s, -s, s,  s, -s, s,  s, s, s,
      -s, -s, s,  s, s, s,  -s, s, s
    ]), gl.STATIC_DRAW);

    // Left wall (YZ plane at x=-s)
    gl.bindBuffer(gl.ARRAY_BUFFER, gridPlaneBuffers.left);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -s, -s, -s,  -s, -s, s,  -s, s, s,
      -s, -s, -s,  -s, s, s,  -s, s, -s
    ]), gl.STATIC_DRAW);

    // Right wall (YZ plane at x=+s)
    gl.bindBuffer(gl.ARRAY_BUFFER, gridPlaneBuffers.right);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      s, -s, -s,  s, -s, s,  s, s, s,
      s, -s, -s,  s, s, s,  s, s, -s
    ]), gl.STATIC_DRAW);
  }
  initGridPlanes(GRID_SIZE);
  const gridPlaneDescriptors = Object.freeze([
    Object.freeze({
      bufferKey: 'bottom',
      normalX: 0,
      normalY: -1,
      normalZ: 0,
      type: 1,
    }),
    Object.freeze({
      bufferKey: 'top',
      normalX: 0,
      normalY: 1,
      normalZ: 0,
      type: 1,
    }),
    Object.freeze({
      bufferKey: 'back',
      normalX: 0,
      normalY: 0,
      normalZ: -1,
      type: 0,
    }),
    Object.freeze({
      bufferKey: 'front',
      normalX: 0,
      normalY: 0,
      normalZ: 1,
      type: 0,
    }),
    Object.freeze({
      bufferKey: 'left',
      normalX: -1,
      normalY: 0,
      normalZ: 0,
      type: 2,
    }),
    Object.freeze({
      bufferKey: 'right',
      normalX: 1,
      normalY: 0,
      normalZ: 0,
      type: 2,
    }),
  ]);

  /**
   * The program's locations and the planes again on a restored context (each
   * uniform is `u_<key>`).
   */
  function restore(nextProgram) {
    gridProgram = nextProgram;
    gridAttribLocations.position = gl.getAttribLocation(gridProgram, 'a_position');
    for (const key of Object.keys(gridUniformLocations)) {
      gridUniformLocations[key] = gl.getUniformLocation(gridProgram, `u_${key}`);
    }
    for (const key of Object.keys(gridPlaneBuffers)) gridPlaneBuffers[key] = gl.createBuffer();
    initGridPlanes(GRID_SIZE);
  }

  /** The context is lost: forget every handle, without a call to it. */
  function abandon() {
    gridProgram = null;
    for (const key of Object.keys(gridUniformLocations)) {
      gridUniformLocations[key] = null;
    }
    for (const key of Object.keys(gridPlaneBuffers)) {
      gridPlaneBuffers[key] = null;
    }
  }

  /**
   * Draw one pane's grid.
   * @param {GridFrame} frame
   */
  function draw(frame) {
    const {
      mvpMatrix, modelMatrix, viewMatrix, gridColor, gridBgColor, gridSpacing, gridLineWidth, gridOpacity,
      axisXColor, axisYColor, axisZColor,
    } = frame;
    gl.useProgram(gridProgram);
    gl.uniformMatrix4fv(gridUniformLocations.mvpMatrix, false, mvpMatrix);
    gl.uniformMatrix4fv(gridUniformLocations.modelMatrix, false, modelMatrix);
    gl.uniform3fv(gridUniformLocations.gridColor, gridColor);
    gl.uniform3fv(gridUniformLocations.bgColor, gridBgColor);
    gl.uniform1f(gridUniformLocations.gridSpacing, gridSpacing);
    gl.uniform1f(gridUniformLocations.gridLineWidth, gridLineWidth);
    gl.uniform1f(gridUniformLocations.gridOpacity, gridOpacity);
    gl.uniform1f(gridUniformLocations.gridSize, GRID_SIZE);

    // Scientific axis colors (RGB for XYZ)
    gl.uniform3fv(gridUniformLocations.axisXColor, axisXColor);
    gl.uniform3fv(gridUniformLocations.axisYColor, axisYColor);
    gl.uniform3fv(gridUniformLocations.axisZColor, axisZColor);

    configureStraightAlphaBlending(gl);

    try {
      gl.depthMask(false);

      // Extract view direction from view matrix (works correctly in multiview unlocked camera mode)
      // The view matrix's third row (column-major indices 2, 6, 10) gives the camera's forward axis
      // This is the direction from camera toward target, which is what we need for plane visibility
      const viewDirX = -viewMatrix[2];
      const viewDirY = -viewMatrix[6];
      const viewDirZ = -viewMatrix[10];
      // The view matrix's rotation part is orthonormal, so viewDir is already normalized

      // Plane normals (outward facing from box center) are generation-owned by
      // gridPlaneDescriptors so multiview frames allocate no transient records.
      // We want to show planes that are "behind" the data (facing away from camera)
      // A plane is visible when dot(viewDir, planeNormal) > 0 (camera looking toward plane)

      // Render planes with smooth alpha based on viewing angle
      for (
        let planeIndex = 0;
        planeIndex < gridPlaneDescriptors.length;
        planeIndex++
      ) {
        const plane = gridPlaneDescriptors[planeIndex];
        // Dot product: positive = camera looking toward this plane (plane is visible)
        const dot =
          viewDirX * plane.normalX +
          viewDirY * plane.normalY +
          viewDirZ * plane.normalZ;

        // Smooth transition: show grid planes as much as possible while behind data.
        // Only hide when the plane clearly blocks the camera's view of the data.
        // Negative fadeStart keeps planes visible slightly past perpendicular.
        const fadeStart = -0.2;  // Keep showing a bit past perpendicular
        const fadeEnd = 0.05;    // Reach full opacity quickly once facing camera
        const alpha = smoothstep(fadeStart, fadeEnd, dot);

        // Skip fully transparent planes
        if (alpha < 0.01) continue;

        gl.uniform1f(gridUniformLocations.planeAlpha, alpha);
        gl.uniform1i(gridUniformLocations.planeType, plane.type);
        gl.bindBuffer(
          gl.ARRAY_BUFFER,
          gridPlaneBuffers[plane.bufferKey]
        );
        gl.enableVertexAttribArray(gridAttribLocations.position);
        gl.vertexAttribPointer(gridAttribLocations.position, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    } finally {
      // Depth writes are a viewer-owned baseline even when a grid uniform,
      // buffer publication, or draw fails partway through a pane.
      gl.depthMask(true);
    }
  }

  /**
   * Release the planes and the program, each a step of the viewer's disposal
   * (`attempt`), which a retried disposal does not repeat.
   */
  function dispose(attempt) {
    for (const key of Object.keys(gridPlaneBuffers)) {
      attempt(`grid buffer ${key}`, () => {
        const buffer = gridPlaneBuffers[key];
        if (buffer !== null) {
          gl.deleteBuffer(buffer);
          gridPlaneBuffers[key] = null;
        }
      });
    }
    attempt('grid program', () => {
      if (!isContextLost() && gridProgram) {
        deleteProgramReleasingUse(gl, gridProgram);
      }
      gridProgram = null;
      for (const key of Object.keys(gridUniformLocations)) {
        gridUniformLocations[key] = null;
      }
    });
  }

  return { draw, restore, abandon, dispose };
}
