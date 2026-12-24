/**
 * @fileoverview The centroid points: one large point at the middle of each
 * category, in the live view and in each kept one. The live view's are
 * uploaded on every publication; a kept view's stand in a buffer of their
 * own, made again only when the view publishes others. The viewer says when
 * they are drawn and with which camera (`draw`); the projectiles are drawn
 * with the same program (`program`, `attribLocations`, `uniformLocations`).
 *
 * @module rendering/centroid-points
 */

import { configureStraightAlphaBlending, deleteProgramReleasingUse } from './gl-utils.js';
import { deferWebGLErrorCheck, requireLiveContext } from './gl-errors.js';
import { pointScaleFor } from './point-sprite.js';
import { centroidOutlineColorFor } from './shaders/centroid-shaders.js';
import { assertCentroidPayload, assertNonEmptyTrimmedString } from './viewer/viewer-contracts.js';
import { notices } from '../utils/notices.js';
import { ContractError } from '../utils/errors.js';
import { formatCount, formatCountOf } from '../utils/format-units.js';

/**
 * Certify that one centroid VAO was built from the exact immutable snapshot
 * owners currently published by a view. Identity is the publication boundary:
 * it is complete, O(1), and detects color-only replacement without sampling
 * dataset values or allocating a per-frame fingerprint.
 */
export function centroidSnapshotBufferOwnsData(
  record,
  positions,
  colors
) {
  return (
    record !== null &&
    record !== undefined &&
    record.positionsOwner === positions &&
    record.colorsOwner === colors &&
    record.count === positions.length / 3 &&
    colors.length === record.count * 4
  );
}

/**
 * @typedef {object} CentroidFrame - What one pane's centroids are drawn with
 * @property {Float32Array} mvpMatrix
 * @property {Float32Array} viewMatrix
 * @property {Float32Array} modelMatrix
 * @property {number} basePointSize - The size of the pane's cells
 * @property {number} sizeAttenuation
 * @property {number} viewportHeight - Drawn pixels
 * @property {number} fov
 * @property {number} pointSizeMax
 * @property {number} pixelRatio - Drawn pixels per CSS pixel
 * @property {number} lightingStrength - The pane's cells' lighting, 0 flat to 1
 * @property {ArrayLike<number>} background - The pane's background, RGB from 0 to 1
 */

/**
 * @param {object} options
 * @param {WebGL2RenderingContext} options.gl
 * @param {WebGLProgram} options.program - The centroid program, linked
 * @param {() => void} options.invalidateFrame
 * @param {() => boolean} options.isDisposed
 * @param {() => boolean} options.isContextLost
 * @param {(failures: unknown[], message: string) => void} options.reportCommittedRetirementFailures
 */
export function createCentroidPoints({
  gl,
  program,
  invalidateFrame,
  isDisposed,
  isContextLost,
  reportCommittedRetirementFailures,
}) {
  // === CENTROID PROGRAM (simple WebGL2 shader for small centroid count) ===
  let centroidProgram = program;
  const centroidAttribLocations = {
    position: gl.getAttribLocation(centroidProgram, 'a_position'),
    color: gl.getAttribLocation(centroidProgram, 'a_color'), // RGBA uint8 normalized
  };
  const centroidUniformLocations = {
    mvpMatrix: gl.getUniformLocation(centroidProgram, 'u_mvpMatrix'),
    viewMatrix: gl.getUniformLocation(centroidProgram, 'u_viewMatrix'),
    modelMatrix: gl.getUniformLocation(centroidProgram, 'u_modelMatrix'),
    pointSize: gl.getUniformLocation(centroidProgram, 'u_pointSize'),
    sizeAttenuation: gl.getUniformLocation(centroidProgram, 'u_sizeAttenuation'),
    // Point sprite (rendering/point-sprite.js)
    pointScale: gl.getUniformLocation(centroidProgram, 'u_pointScale'),
    pointSizeMax: gl.getUniformLocation(centroidProgram, 'u_pointSizeMax'),
    pointPixelRatio: gl.getUniformLocation(centroidProgram, 'u_pointPixelRatio'),
    lightingStrength: gl.getUniformLocation(centroidProgram, 'u_lightingStrength'),
    outlineColor: gl.getUniformLocation(centroidProgram, 'u_outlineColor'),
  };

  // Centroid buffers (small count, separate from main points)
  // Color buffer now stores RGBA as uint8 (alpha packed in)
  let centroidPositionBuffer = null;
  let centroidColorBuffer = null; // RGBA uint8
  // The live centroid pass owns its vertex array, so its attribute state never
  // lands on whichever vertex array another pass left bound.
  let centroidVao = null;
  function createCentroidBuffers() {
    centroidPositionBuffer = gl.createBuffer();
    centroidColorBuffer = gl.createBuffer();
    centroidVao = gl.createVertexArray();
    if (!centroidPositionBuffer || !centroidColorBuffer || !centroidVao) {
      if (centroidPositionBuffer) gl.deleteBuffer(centroidPositionBuffer);
      if (centroidColorBuffer) gl.deleteBuffer(centroidColorBuffer);
      if (centroidVao) gl.deleteVertexArray(centroidVao);
      throw Object.assign(new Error(
        'Viewer could not allocate the required centroid buffers.'
      ), { code: 'gpu-buffer-creation' });
    }
  }
  createCentroidBuffers();
  // Centroid snapshot buffers - pre-uploaded GPU buffers for each snapshot view
  // Eliminates per-frame CPU→GPU uploads in multiview mode
  const centroidSnapshotBuffers = new Map(); // viewId -> { vao, buffer, count }
  const pendingCentroidSnapshotRetirements = new Set();
  let centroidCount = 0;
  // The live centroids last published (`setCentroids`).
  let liveCentroidPayload = null;
  // Bytes the live centroid buffers hold: a publication that fits is written
  // in place, with no allocation and so no error read (a GPU round trip).
  let centroidPositionCapacity = 0;
  let centroidColorCapacity = 0;

  /**
   * The program's locations and the live buffers again on a restored context
   * (each uniform is `u_<key>`).
   */
  function restore(nextProgram) {
    centroidProgram = nextProgram;
    centroidAttribLocations.position = gl.getAttribLocation(centroidProgram, 'a_position');
    centroidAttribLocations.color = gl.getAttribLocation(centroidProgram, 'a_color');
    for (const key of Object.keys(centroidUniformLocations)) {
      centroidUniformLocations[key] = gl.getUniformLocation(centroidProgram, `u_${key}`);
    }
    createCentroidBuffers();
  }

  /** The context is lost: forget every handle, without a call to it. */
  function abandon() {
    centroidPositionBuffer = null;
    centroidColorBuffer = null;
    centroidPositionCapacity = 0;
    centroidColorCapacity = 0;
    centroidVao = null;
    centroidCount = 0;
    centroidProgram = null;
    for (const key of Object.keys(centroidUniformLocations)) {
      centroidUniformLocations[key] = null;
    }
    centroidSnapshotBuffers.clear();
    pendingCentroidSnapshotRetirements.clear();
  }

  /**
   * Upload the live centroids (`setCentroids`, and again on a restored
   * context, `restoreLostGraphics`).
   */
  function publishLiveCentroids(payload) {
    const {
      positions,
      colors,
      count: nextCentroidCount
    } = assertCentroidPayload(payload);
    // Kept (the arrays are small) to draw them again on a restored context.
    liveCentroidPayload = payload;
    // The buffers keep their storage when a field has no centroids: the next
    // field's usually fit, and drawing reads only `centroidCount` points.
    if (nextCentroidCount === 0) {
      centroidCount = 0;
      return;
    }
    if (
      positions.byteLength <= centroidPositionCapacity &&
      colors.byteLength <= centroidColorCapacity
    ) {
      // Writes into accepted storage allocate nothing: only a lost context
      // refuses them, so no error is read back.
      requireLiveContext(gl, 'Viewer centroid publication');
      gl.bindBuffer(gl.ARRAY_BUFFER, centroidPositionBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, positions);
      gl.bindBuffer(gl.ARRAY_BUFFER, centroidColorBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, colors);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      requireLiveContext(gl, 'Viewer centroid publication');
      centroidCount = nextCentroidCount;
      return;
    }
    requireLiveContext(gl, 'Viewer centroid publication');
    let candidatePositions = null;
    let candidateColors = null;
    try {
      candidatePositions = gl.createBuffer();
      candidateColors = gl.createBuffer();
      if (!candidatePositions || !candidateColors) {
        throw Object.assign(new Error(
          'Viewer could not allocate candidate centroid buffers.'
        ), { code: 'gpu-buffer-creation' });
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, candidatePositions);
      gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, candidateColors);
      gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    } catch (error) {
      const rollbackFailures = [];
      try {
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
      } catch (rollbackError) {
        rollbackFailures.push(rollbackError);
      }
      queueCentroidSnapshotRetirement({
        buffer: candidatePositions,
      });
      queueCentroidSnapshotRetirement({
        buffer: candidateColors,
      });
      rollbackFailures.push(
        ...drainCentroidSnapshotRetirements()
      );
      if (rollbackFailures.length > 0) {
        throw new AggregateError(
          [error, ...rollbackFailures],
          'Viewer centroid publication failed and rollback was incomplete.'
        );
      }
      throw error;
    }

    const previousPositions = centroidPositionBuffer;
    const previousColors = centroidColorBuffer;
    centroidPositionBuffer = candidatePositions;
    centroidColorBuffer = candidateColors;
    centroidPositionCapacity = positions.byteLength;
    centroidColorCapacity = colors.byteLength;
    centroidCount = nextCentroidCount;
    queueCentroidSnapshotRetirement({
      buffer: previousPositions,
    });
    queueCentroidSnapshotRetirement({
      buffer: previousColors,
    });
    reportCommittedRetirementFailures(
      drainCentroidSnapshotRetirements(),
      'Live centroid prior generation could not be fully retired.'
    );
    checkCentroidBuffersLater(
      () => (centroidPositionBuffer === candidatePositions
        ? [[candidatePositions, positions.byteLength], [candidateColors, colors.byteLength]]
        : []),
      () => {
        centroidCount = 0;
        centroidPositionCapacity = 0;
        centroidColorCapacity = 0;
      }
    );
  }

  /**
   * Check centroid buffers made for a publication once the GPU has run it
   * (`deferWebGLErrorCheck`): a person's change of field reads nothing back,
   * since the read waits for every frame queued before it. Asked then, a
   * buffer the driver refused holds fewer bytes than its centroids; they are
   * not drawn (`drop`), and the person is told.
   *
   * @param {() => Array<[WebGLBuffer, number]>} held - The buffers still drawn
   *   from, each with the bytes it must hold.
   * @param {() => void} drop
   */
  function checkCentroidBuffersLater(held, drop) {
    deferWebGLErrorCheck(gl, {
      label: 'Centroid publication',
      diagnose() {
        const buffers = held();
        if (buffers.length === 0 || isDisposed() || isContextLost()) return;
        const bound = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        try {
          for (const [buffer, bytes] of buffers) {
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            const size = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE);
            if (size < bytes) throw Object.assign(new RangeError(`The centroids were refused by the graphics card (${formatCount(size)} of ${formatCountOf(bytes, 'byte')} held)`), { code: 'centroids-too-large' });
          }
        } finally {
          gl.bindBuffer(gl.ARRAY_BUFFER, bound);
        }
      },
      onError(error) {
        if (held().length === 0 || isDisposed() || isContextLost()) return;
        drop();
        notices.error(
          'The centroids could not be held on the graphics card, so they are not drawn. Choosing the field again tries once more.',
          { category: 'render', details: error.message }
        );
        invalidateFrame();
      },
    });
  }

  /**
   * The centroid program, with everything a pane's centroids are drawn with.
   *
   * @param {CentroidFrame} frame
   */
  function useCentroidProgram({
    mvpMatrix, viewMatrix, modelMatrix, basePointSize, sizeAttenuation, viewportHeight, fov, pointSizeMax, pixelRatio,
    lightingStrength, background,
  }) {
    gl.useProgram(centroidProgram);
    gl.uniformMatrix4fv(centroidUniformLocations.mvpMatrix, false, mvpMatrix);
    gl.uniformMatrix4fv(centroidUniformLocations.viewMatrix, false, viewMatrix);
    gl.uniformMatrix4fv(centroidUniformLocations.modelMatrix, false, modelMatrix);
    // Make centroids stand out by rendering them much larger than regular points
    gl.uniform1f(centroidUniformLocations.pointSize, basePointSize * 4.0);
    gl.uniform1f(centroidUniformLocations.sizeAttenuation, sizeAttenuation);
    // Point sprite: the cap of the pane's points.
    gl.uniform1f(centroidUniformLocations.pointScale, pointScaleFor(viewportHeight, fov));
    gl.uniform1f(centroidUniformLocations.pointSizeMax, pointSizeMax);
    gl.uniform1f(centroidUniformLocations.pointPixelRatio, pixelRatio);
    gl.uniform1f(centroidUniformLocations.lightingStrength, lightingStrength);
    gl.uniform3fv(centroidUniformLocations.outlineColor, centroidOutlineColorFor(background));
  }

  function drawCentroids(numPoints, frame) {
    if (numPoints === 0) return;
    useCentroidProgram(frame);

    // The live buffers are replaced on every centroid publication, so the
    // pointers are re-recorded into the pass's own vertex array per draw.
    gl.bindVertexArray(centroidVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, centroidPositionBuffer);
    gl.enableVertexAttribArray(centroidAttribLocations.position);
    gl.vertexAttribPointer(centroidAttribLocations.position, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, centroidColorBuffer);
    gl.enableVertexAttribArray(centroidAttribLocations.color);
    gl.vertexAttribPointer(centroidAttribLocations.color, 4, gl.UNSIGNED_BYTE, true, 0, 0); // RGBA uint8 normalized

    configureStraightAlphaBlending(gl);
    gl.drawArrays(gl.POINTS, 0, numPoints);
    gl.bindVertexArray(null);
  }

  function queueCentroidSnapshotRetirement(record) {
    const retirement = {
      buffer: record?.buffer ?? null,
      vao: record?.vao ?? null,
    };
    if (retirement.buffer !== null || retirement.vao !== null) {
      pendingCentroidSnapshotRetirements.add(retirement);
    }
  }

  function drainCentroidSnapshotRetirements() {
    const failures = [];
    for (
      const retirement of
      Array.from(pendingCentroidSnapshotRetirements)
    ) {
      if (retirement.vao !== null) {
        try {
          gl.deleteVertexArray(retirement.vao);
          retirement.vao = null;
        } catch (error) {
          failures.push(error);
        }
      }
      if (retirement.buffer !== null) {
        try {
          gl.deleteBuffer(retirement.buffer);
          retirement.buffer = null;
        } catch (error) {
          failures.push(error);
        }
      }
      if (retirement.vao === null && retirement.buffer === null) {
        pendingCentroidSnapshotRetirements.delete(retirement);
      }
    }
    return failures;
  }

  /**
   * Create or update a centroid snapshot buffer for a view.
   * @param {string} viewId - View identifier
   * @param {Float32Array} positions - Centroid positions
   * @param {Uint8Array} colors - Centroid colors (RGBA)
   */
  function createCentroidSnapshotBuffer(viewId, positions, colors) {
    assertNonEmptyTrimmedString(viewId, 'Centroid snapshot view id');
    if (
      !(positions instanceof Float32Array) ||
      positions.length % 3 !== 0 ||
      !(colors instanceof Uint8Array) ||
      colors.length !== (positions.length / 3) * 4
    ) {
      throw new ContractError('centroid-snapshot-data',
        'Centroid snapshot data requires exact Float32 XYZ positions and Uint8 RGBA colors.'
      );
    }
    const count = positions.length / 3;
    const vid = viewId;
    if (count === 0) {
      const previous = centroidSnapshotBuffers.get(vid) ?? null;
      centroidSnapshotBuffers.delete(vid);
      if (previous !== null) {
        queueCentroidSnapshotRetirement(previous);
      }
      const retirementFailures =
        drainCentroidSnapshotRetirements();
      reportCommittedRetirementFailures(
        retirementFailures,
        `Empty centroid snapshot for view "${vid}" committed with pending prior-generation retirement.`
      );
      return true;
    }

    // Build interleaved buffer: 16 bytes per point (12 pos + 4 color)
    const STRIDE = 16;
    const buffer = new ArrayBuffer(count * STRIDE);
    const posView = new Float32Array(buffer);
    const colorView = new Uint8Array(buffer);

    for (let i = 0; i < count; i++) {
      const floatOffset = i * 4;
      const byteOffset = i * STRIDE + 12;

      posView[floatOffset] = positions[i * 3];
      posView[floatOffset + 1] = positions[i * 3 + 1];
      posView[floatOffset + 2] = positions[i * 3 + 2];

      colorView[byteOffset] = colors[i * 4];
      colorView[byteOffset + 1] = colors[i * 4 + 1];
      colorView[byteOffset + 2] = colors[i * 4 + 2];
      colorView[byteOffset + 3] = colors[i * 4 + 3];
    }

    const existing = centroidSnapshotBuffers.get(vid) ?? null;
    if (existing !== null && buffer.byteLength <= existing.byteCapacity) {
      // Accepted storage that holds the new centroids is written in place:
      // no allocation, so only a lost context refuses it and no error is
      // read back (a GPU round trip). Its vertex array still describes it.
      requireLiveContext(gl, 'Centroid snapshot publication');
      gl.bindBuffer(gl.ARRAY_BUFFER, existing.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      requireLiveContext(gl, 'Centroid snapshot publication');
      existing.count = count;
      existing.colorsOwner = colors;
      existing.positionsOwner = positions;
      return true;
    }

    // Create GPU buffer (STATIC_DRAW - uploaded once)
    requireLiveContext(gl, 'Centroid snapshot publication');
    let glBuffer = null;
    let vao = null;
    try {
      glBuffer = gl.createBuffer();
      vao = gl.createVertexArray();
      if (!glBuffer || !vao) {
        throw Object.assign(new Error(
          'Viewer could not allocate candidate centroid snapshot resources.'
        ), { code: 'gpu-buffer-creation' });
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, glBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, buffer, gl.STATIC_DRAW);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, glBuffer);
      gl.enableVertexAttribArray(centroidAttribLocations.position);
      gl.vertexAttribPointer(
        centroidAttribLocations.position,
        3,
        gl.FLOAT,
        false,
        STRIDE,
        0
      );
      gl.enableVertexAttribArray(centroidAttribLocations.color);
      gl.vertexAttribPointer(
        centroidAttribLocations.color,
        4,
        gl.UNSIGNED_BYTE,
        true,
        STRIDE,
        12
      );
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    } catch (error) {
      const rollbackFailures = [];
      for (const operation of [
        () => gl.bindVertexArray(null),
        () => gl.bindBuffer(gl.ARRAY_BUFFER, null),
      ]) {
        try {
          operation();
        } catch (rollbackError) {
          rollbackFailures.push(rollbackError);
        }
      }
      queueCentroidSnapshotRetirement({
        vao,
        buffer: glBuffer,
      });
      rollbackFailures.push(
        ...drainCentroidSnapshotRetirements()
      );
      if (rollbackFailures.length > 0) {
        throw new AggregateError(
          [error, ...rollbackFailures],
          `Centroid snapshot "${vid}" publication failed and rollback was incomplete.`
        );
      }
      throw error;
    }

    const candidate = {
      vao,
      buffer: glBuffer,
      byteCapacity: buffer.byteLength,
      count,
      colorsOwner: colors,
      positionsOwner: positions,
    };
    const previous = existing;
    centroidSnapshotBuffers.set(vid, candidate);
    if (previous) {
      queueCentroidSnapshotRetirement(previous);
      const retirementFailures =
        drainCentroidSnapshotRetirements();
      if (retirementFailures.length > 0) {
        reportCommittedRetirementFailures(
          retirementFailures,
          `Centroid snapshot prior generation for view "${vid}" could not be fully retired.`
        );
      }
    }
    checkCentroidBuffersLater(
      () => (centroidSnapshotBuffers.get(vid) === candidate ? [[glBuffer, buffer.byteLength]] : []),
      () => {
        candidate.count = 0;
        candidate.byteCapacity = 0;
      }
    );
    return true;
  }

  function deleteCentroidSnapshotBuffer(viewId) {
    const vid = String(viewId);
    const existing = centroidSnapshotBuffers.get(vid);
    if (existing) {
      centroidSnapshotBuffers.delete(vid);
      queueCentroidSnapshotRetirement(existing);
    }
    const failures = drainCentroidSnapshotRetirements();
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        `Centroid snapshot "${vid}" was detached with pending retirement failures.`
      );
    }
  }

  /**
   * Check whether the exact immutable centroid data owners lack a matching VAO.
   * @param {string} viewId - View identifier
   * @param {Float32Array} positions - Exact published position owner
   * @param {Uint8Array} colors - Exact published color owner
   * @returns {boolean} True if buffer needs to be (re)created
   */
  function centroidBufferNeedsUpdate(viewId, positions, colors) {
    const vid = String(viewId);
    const existing = centroidSnapshotBuffers.get(vid);
    return !centroidSnapshotBufferOwnsData(
      existing,
      positions,
      colors
    );
  }

  /** Recreate a view's centroid buffer only when its publication changed. */
  function ensureCentroidSnapshotBuffer(view) {
    if (
      view.centroidPositions?.length > 0 &&
      view.centroidColors &&
      centroidBufferNeedsUpdate(
        view.id,
        view.centroidPositions,
        view.centroidColors
      )
    ) {
      createCentroidSnapshotBuffer(
        view.id,
        view.centroidPositions,
        view.centroidColors
      );
    }
  }

  function drawCentroidsWithSnapshot(viewId, frame) {
    const snapshot = centroidSnapshotBuffers.get(String(viewId));
    if (!snapshot || snapshot.count === 0) return;
    useCentroidProgram(frame);

    // Single VAO bind - no per-frame buffer uploads!
    gl.bindVertexArray(snapshot.vao);
    configureStraightAlphaBlending(gl);
    gl.drawArrays(gl.POINTS, 0, snapshot.count);
    gl.bindVertexArray(null);
  }

  /** Draw one pane's centroids: the view's own buffer where it has one (no upload a frame), else the live one. */
  function draw(viewId, count, frame) {
    if (centroidSnapshotBuffers.has(viewId)) drawCentroidsWithSnapshot(viewId, frame);
    else drawCentroids(count, frame);
  }

  /** Release every kept view's buffers, and what earlier ones still wait to release. */
  function retireViewBuffers() {
    const centroidFailures = [];
    for (const viewId of Array.from(centroidSnapshotBuffers.keys())) {
      try {
        deleteCentroidSnapshotBuffer(viewId);
      } catch (error) {
        centroidFailures.push(error);
      }
    }
    centroidFailures.push(
      ...drainCentroidSnapshotRetirements()
    );
    if (centroidFailures.length > 0) {
      throw new AggregateError(
        centroidFailures,
        'Viewer centroid snapshot retirement was incomplete.'
      );
    }
  }

  /**
   * Release the program and the live buffers, each a step of the viewer's
   * disposal (`attempt`), which a retried disposal does not repeat.
   */
  function dispose(attempt) {
    attempt('centroid program', () => {
      if (!isContextLost() && centroidProgram) {
        deleteProgramReleasingUse(gl, centroidProgram);
      }
      centroidProgram = null;
      for (const key of Object.keys(centroidUniformLocations)) {
        centroidUniformLocations[key] = null;
      }
    });
    attempt('centroid position buffer', () => {
      if (centroidPositionBuffer) {
        gl.deleteBuffer(centroidPositionBuffer);
        centroidPositionBuffer = null;
      }
      centroidPositionCapacity = 0;
      centroidColorCapacity = 0;
    });
    attempt('centroid color buffer', () => {
      if (centroidColorBuffer) {
        gl.deleteBuffer(centroidColorBuffer);
        centroidColorBuffer = null;
      }
    });
    attempt('centroid vertex array', () => {
      if (centroidVao) {
        gl.deleteVertexArray(centroidVao);
        centroidVao = null;
      }
    });
  }

  return {
    /** The program projectiles are drawn with too; null while the context is lost. */
    get program() { return centroidProgram; },
    attribLocations: centroidAttribLocations,
    uniformLocations: centroidUniformLocations,
    /** How many live centroids there are. */
    get count() { return centroidCount; },
    publishLive: publishLiveCentroids,
    /** The live centroids last published, uploaded again on a restored context. */
    republishLive() {
      if (liveCentroidPayload !== null) publishLiveCentroids(liveCentroidPayload);
    },
    /** Draw no live centroid until the next publication. */
    forgetLive() { centroidCount = 0; },
    publishView: createCentroidSnapshotBuffer,
    ensureView: ensureCentroidSnapshotBuffer,
    deleteView: deleteCentroidSnapshotBuffer,
    getViewIds: () => Array.from(centroidSnapshotBuffers.keys()),
    drainRetirements: drainCentroidSnapshotRetirements,
    draw,
    restore,
    abandon,
    retireViewBuffers,
    dispose,
  };
}
