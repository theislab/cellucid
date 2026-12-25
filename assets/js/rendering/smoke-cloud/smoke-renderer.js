// SmokeRenderer - Volumetric Cloud Rendering Module
// =================================================
// Encapsulates all smoke/cloud rendering logic extracted from viewer.js
// Provides a clean API for volumetric cloud visualization

import {
  deferFramebufferCheck,
  pictureMemoryRefusal,
  requireCleanWebGLState,
  requirePictureDrawn,
  settleEarlierWebGLErrors,
} from '../gl-errors.js';
import { glStateOf } from '../gl-state-shadow.js';
import { createSceneMsaaTarget } from '../scene-msaa-target.js';
import { prefersReducedMotion } from '../../utils/reduced-motion.js';
import { deleteGlObject, deleteProgramReleasingUse, deleteTextureTracked, restorableTexture } from '../gl-utils.js';
import {
  SMOKE_COMPOSITE_FS,
  SMOKE_COMPOSITE_VS,
  SMOKE_FS_SOURCE,
  SMOKE_VS_SOURCE,
} from '../shaders/smoke-shaders.js';
import {
  buildDensityTextureGPU,
  buildDerivedVolumesGPU,
  disposeDensityPipelineResources,
  invalidateDensityPipelineResources,
} from './smoke-density.js';
import {
  MAX_SMOKE_GRID_SIZE,
  MAX_SMOKE_NOISE_RESOLUTION,
  MIN_SMOKE_NOISE_RESOLUTION,
  SmokeDensityBuildError,
  SmokeUnsupportedError,
} from './smoke-density-contract.js';
import { detectSmokeSupport } from './smoke-capabilities.js';
import {
  getResolutionScaleFactor,
  startCloudNoiseTextureGeneration,
} from './noise-textures.js';
import { notices } from '../../utils/notices.js';
import { ContractError, InternalError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';

const TRANSPARENT_BLACK = new Float32Array([0, 0, 0, 0]);
const NO_RESOURCE_FAILURES = Object.freeze([]);
const DEFAULT_SMOKE_NOISE_RESOLUTION = 128;

// Upper bound on rays per frame, whatever the canvas size, device pixel ratio
// and Render resolution. A ray-marched frame's cost is linear in its pixel
// count, and one frame that runs past the GPU watchdog (about two seconds on
// Windows and macOS) loses the whole WebGL context. 2560x1440 rays is the
// budget: a 4K/retina canvas at 1.0x is rendered at this size and upsampled.
export const MAX_SMOKE_TARGET_PIXELS = 2560 * 1440;

// Render resolution is a fraction of the canvas; above 1.0 the march would
// supersample a soft volume at up to four times the cost for no visible gain.
export const MIN_SMOKE_RESOLUTION_SCALE = 0.25;
export const MAX_SMOKE_RESOLUTION_SCALE = 1;

/**
 * A cloud a view shows, as a still of it is asked for (`viewer.getPresentedSmoke`).
 *
 * @typedef {object} SmokeOnScreen
 * @property {Float32Array} invViewProj - the pane's NDC to world
 * @property {Float32Array} eye
 * @property {number} time - the procedural time its last frame was drawn at
 * @property {boolean} multisampled - whether its frames are
 * @property {ReturnType<SmokeRenderer['getPicture']>} picture - what it is drawn from
 * @property {number} maxSide - the most pixels a still is wide or high
 */

/**
 * Size of the smoke target for a canvas of `width` x `height` at `scale`,
 * held to MAX_SMOKE_TARGET_PIXELS with its aspect ratio preserved.
 */
export function smokeTargetSize(width, height, scale) {
  let targetW = Math.max(1, Math.floor(width * scale));
  let targetH = Math.max(1, Math.floor(height * scale));
  const pixels = targetW * targetH;
  if (pixels > MAX_SMOKE_TARGET_PIXELS) {
    const shrink = Math.sqrt(MAX_SMOKE_TARGET_PIXELS / pixels);
    targetW = Math.max(1, Math.floor(targetW * shrink));
    targetH = Math.max(1, Math.floor(targetH * shrink));
  }
  return { width: targetW, height: targetH };
}

/**
 * The inverse view-projection a raster of part of a pane marches with: the
 * pane's `invViewProj` times the map from the raster's NDC to the pane's,
 * `ndcTransform` = [sx, sy, ox, oy] (pane NDC = raster NDC * [sx, sy] +
 * [ox, oy]), so each raster pixel's ray is the pane's ray through the point
 * it shows. [1, 1, 0, 0] is the whole pane, the same bits.
 *
 * @param {ArrayLike<number>} invViewProj - column-major, pane NDC to world
 * @param {ArrayLike<number>} ndcTransform
 * @returns {Float32Array}
 */
export function rasterInverseViewProjection(invViewProj, ndcTransform) {
  const [sx, sy, ox, oy] = ndcTransform;
  const out = new Float32Array(16);
  for (let row = 0; row < 4; row++) {
    out[row] = invViewProj[row] * sx;
    out[4 + row] = invViewProj[4 + row] * sy;
    out[8 + row] = invViewProj[8 + row];
    out[12 + row] = invViewProj[row] * ox + invViewProj[4 + row] * oy + invViewProj[12 + row];
  }
  return out;
}

function sameDirection(a, b) {
  return a !== null
    && a[0] === b[0]
    && a[1] === b[1]
    && a[2] === b[2];
}

function asError(value, message) {
  return value instanceof Error ? value : new Error(message);
}

function attempt(failures, operation, message) {
  try {
    operation();
  } catch (error) {
    failures.push(asError(error, message));
  }
}

function throwFailures(failures, message) {
  if (failures.length === 1) throw failures[0];
  throw new AggregateError(failures, message);
}

function releaseNoiseTextures(
  gl,
  textures,
  owner,
  pendingTextureDeletes = null
) {
  const failures = [];
  const owned = new Set([
    textures?.shape,
    textures?.detail,
    textures?.blueNoise,
  ]);
  owned.delete(null);
  owned.delete(undefined);
  for (const texture of owned) {
    try {
      deleteTextureTracked(gl, texture);
    } catch (error) {
      pendingTextureDeletes?.add(texture);
      failures.push(asError(
        error,
        `${owner} texture cleanup failed with a non-Error value.`
      ));
    }
  }
  if (failures.length > 0) {
    throwFailures(failures, `${owner} texture cleanup failed.`);
  }
}

function requireFiniteNumber(value, owner, minimum = -Infinity, maximum = Infinity) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ContractError('smoke-number', `${owner} must be an exact finite number.`);
  }
  if (value < minimum || value > maximum) {
    throw Object.assign(new RangeError(
      `${owner} must be between ${minimum} and ${maximum}; received ${value}.`
    ), { code: 'smoke-number-range' });
  }
  return value;
}

function requireVector3(value, owner) {
  if (
    !(Array.isArray(value) || value instanceof Float32Array) ||
    value.length !== 3 ||
    Array.from(value).some((entry) => !Number.isFinite(entry))
  ) {
    throw new ContractError('smoke-vector3', `${owner} must contain exactly three finite numbers.`);
  }
  return value;
}

/**
 * What a GPU density build read, kept without a copy: the parameters, the
 * arrays by weak reference (a later build reads the same arrays or another
 * build is due; nothing here keeps a replaced array alive), and how many
 * times their owner had handed the colors and the visibility out for
 * writing (`options.writes`, from `getSmokeDensitySource`), so an array
 * rewritten in place is told from the one built. Positions and outlier
 * quantiles are never written once published. A build whose caller names no
 * writes is never answered from the last.
 */
export function captureSmokeInputs(positions, options, summary) {
  const visibility = options.visibility ?? null;
  return {
    positions: referenceOf(positions),
    dimension: options.dimension,
    gridSize: options.gridSize,
    gamma: options.gamma,
    colors: referenceOf(options.colors ?? null),
    alpha: referenceOf(visibility?.alpha ?? null),
    outlierQuantiles: referenceOf(visibility?.outlierQuantiles ?? null),
    outlierThreshold: visibility?.outlierThreshold ?? null,
    layerColors: layerColorsKey(options),
    writes: writesOf(options),
    summary,
  };
}

/** The lower layers' colors a volume was built with, as one comparable string (a new background rebuilds it). */
function layerColorsKey(options) {
  const layerColors = options.layerColors ?? null;
  return layerColors === null ? null : `${Array.from(layerColors.zero)}/${Array.from(layerColors.unread)}`;
}

function referenceOf(array) {
  return array === null ? null : new WeakRef(array);
}

function isReferenceTo(reference, array) {
  return reference === null ? array === null : array !== null && reference.deref() === array;
}

/** The caller's write counts of the colors and the visibility, or null. */
function writesOf(options) {
  const writes = options.writes ?? null;
  if (writes === null) return null;
  if (!Number.isSafeInteger(writes.colors) || !Number.isSafeInteger(writes.alpha)) {
    throw new ContractError('smoke-density-writes', 'Smoke density writes must count the colors and the visibility writes.');
  }
  return { colors: writes.colors, alpha: writes.alpha };
}

/** Whether a build of `positions` and `options` would read exactly what `built` read. */
export function sameSmokeInputs(built, positions, options) {
  const visibility = options.visibility ?? null;
  const writes = writesOf(options);
  return (
    writes !== null
    && built.writes !== null
    && built.writes.colors === writes.colors
    && built.writes.alpha === writes.alpha
    && isReferenceTo(built.positions, positions)
    && built.dimension === options.dimension
    && built.gridSize === options.gridSize
    && Object.is(built.gamma, options.gamma)
    && Object.is(built.outlierThreshold, visibility?.outlierThreshold ?? null)
    && built.layerColors === layerColorsKey(options)
    && isReferenceTo(built.colors, options.colors ?? null)
    && isReferenceTo(built.alpha, visibility?.alpha ?? null)
    && isReferenceTo(built.outlierQuantiles, visibility?.outlierQuantiles ?? null)
  );
}

export class SmokeRenderer {
  constructor(gl, createProgram) {
    if (!gl || typeof gl !== 'object') {
      throw new ContractError('webgl2-required', 'SmokeRenderer requires a WebGL2 rendering context.');
    }
    if (typeof createProgram !== 'function') {
      throw new ContractError('smoke-program-factory', 'SmokeRenderer requires the exact shader-program factory.');
    }
    this.gl = gl;
    // Programs and fullscreen vertex state are published on the first frame
    // that has a volume and its noise to draw (`_ensurePrograms`), so a
    // session that never shows smoke never compiles its shaders.
    this._createProgram = createProgram;
    this.smokeProgram = null;
    this.compositeProgram = null;
    this.smokeAttribLocations = null;
    this.compositeAttribLocations = null;
    this.smokeUniformLocations = null;
    this.compositeUniformLocations = null;
    this.quadBuffer = null;
    this.smokeVertexArray = null;
    this.compositeVertexArray = null;

    // === STATE ===
    this.textureInfo = null;
    this._builtInputs = null;
    // Lighting and occupancy volumes derived from textureInfo for one light
    // direction (buildDerivedVolumesGPU); rebuilt lazily when either changes.
    this.derivedVolumes = null;
    this._derivedVolumesSource = null;
    this._derivedVolumesDirection = null;
    this.volumeMin = new Float32Array([-1, -1, -1]);
    this.volumeMax = new Float32Array([1, 1, 1]);

    // Construction defaults; the sidebar publishes its own values on start.
    this.noiseResolution = DEFAULT_SMOKE_NOISE_RESOLUTION;
    this.density = 1.0;
    this.noiseScale = getResolutionScaleFactor(this.noiseResolution);
    this.warpStrength = 0.2;
    this.stepMultiplier = 1.5;
    this.animationSpeed = 1.0;
    this.detailLevel = 2.0;
    this.lightAbsorption = 1.0;
    this.scatterStrength = 1.0;
    this.edgeSoftness = 0.3;
    this.directLight = 1.0;

    // Resolution scaling
    this.resolutionScale = 0.5;
    this.framebuffer = null;
    this.colorTex = null;
    this.targetWidth = 0;
    this.targetHeight = 0;
    // The target size the GPU refused memory for (found once the GPU ran the
    // frame that made it), and the words of the refusal; null while none.
    this._refusedTarget = null;

    // Noise textures
    this.noiseTextures = null;
    this.noiseGenerationInProgress = false;
    this.noiseGenerationError = null;
    this.noiseGenerationToken = 0;
    this._noiseGenerationTransaction = null;
    /** Resolves as the last generation started ends, however it ends. @type {Promise<void>|null} */
    this._noiseMade = null;
    // Told when a noise generation settles (its textures published, or its
    // failure recorded), so the next frame shows it: the generation runs on
    // its own schedule and needs no viewer frames meanwhile.
    this._noiseSettledHandler = null;
    this.contextLost = false;
    this._pendingTextureDeletes = new Set();
    this._pendingFramebufferDeletes = new Set();
    this._pendingBufferDeletes = new Set();
    this._pendingVertexArrayDeletes = new Set();
    this._pendingProgramDeletes = new Set();
    this._pendingDensityPipelineDisposal = false;
    this._disposeStarted = false;
    this.disposed = false;

    // Animation: procedural time advances only while the smoke animates, so
    // pausing (speed 0) and resuming continues where the motion stopped.
    this.animationTime = 0;
    this._lastRenderTime = null;
    // Counts the changes of the cloud's settings (`getPicture`).
    this._settingsRevision = 0;
  }

  /**
   * What the cloud is drawn from now besides its camera and its time: the
   * volume, the noise and the count of its settings' changes, as one opaque
   * record. A still asked for with a record another change has outdated is
   * refused (`drawStill`).
   */
  getPicture() {
    return Object.freeze({
      volume: this.textureInfo,
      noise: this.noiseTextures,
      settings: this._settingsRevision,
    });
  }

  /**
   * Whether this context can run smoke at all (smoke-capabilities.js),
   * detected once from extension and limit queries.
   */
  getSupport() {
    this._support ??= detectSmokeSupport(this.gl);
    return this._support;
  }

  /**
   * Whether the next frame can differ from the last one with nothing else
   * changing: the cloud is drawn and drifts. A still cloud with a still camera
   * needs no frames at all, nor does a view waiting for the cloud's noise: it
   * draws the cells as points, the same at every frame, and the generation
   * wakes the viewer when it settles (`setNoiseSettledHandler`).
   */
  needsContinuousFrames() {
    if (this.contextLost || this.disposed || this._disposeStarted) return false;
    return this.textureInfo !== null && this.noiseTextures !== null && this._drifts();
  }

  /**
   * Whether the smoke drifts: a speed above zero and motion not reduced
   * (`utils/reduced-motion.js`; the viewer redraws when that setting
   * changes). Otherwise its procedural time holds and the cloud is still.
   */
  _drifts() {
    return this.animationSpeed > 0 && !prefersReducedMotion();
  }

  /**
   * @param {(() => void)|null} handler - Called once each noise generation
   *   settles; the viewer asks for a frame there.
   */
  setNoiseSettledHandler(handler) {
    if (handler !== null && typeof handler !== 'function') {
      throw new ContractError('smoke-noise-handler', 'Smoke noise settled handler must be a function or null.');
    }
    this._noiseSettledHandler = handler;
  }

  /** @private */
  _noiseSettled() {
    try {
      this._noiseSettledHandler?.();
    } catch (error) {
      queueMicrotask(() => { throw error; });
    }
  }

  /**
   * Compile and publish the smoke and composite programs with their shared
   * fullscreen-triangle buffer and vertex arrays, once. A failure rolls back
   * every staged resource and leaves nothing published, so the next frame
   * attempts the whole publication again.
   */
  _ensurePrograms() {
    if (this.smokeProgram !== null) return;
    const gl = this.gl;
    const createProgram = this._createProgram;
    settleEarlierWebGLErrors(gl, 'the smoke program publication');
    const previousVertexArray = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const previousArrayBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    let smokeProgram = null;
    let compositeProgram = null;
    let quadBuffer = null;
    let smokeVertexArray = null;
    let compositeVertexArray = null;
    let smokeAttribLocations = null;
    let compositeAttribLocations = null;
    let smokeUniformLocations = null;
    let compositeUniformLocations = null;
    const failures = [];
    try {
      smokeProgram = createProgram(
        gl,
        SMOKE_VS_SOURCE,
        SMOKE_FS_SOURCE
      );
      if (!smokeProgram) {
        throw new InternalError('gpu-program-creation', 'SmokeRenderer smoke-program creation failed.');
      }
      compositeProgram = createProgram(
        gl,
        SMOKE_COMPOSITE_VS,
        SMOKE_COMPOSITE_FS
      );
      if (!compositeProgram) {
        throw new InternalError('gpu-program-creation', 'SmokeRenderer composite-program creation failed.');
      }

      smokeAttribLocations = {
        position: gl.getAttribLocation(smokeProgram, 'a_position'),
      };
      compositeAttribLocations = {
        position: gl.getAttribLocation(compositeProgram, 'a_position'),
      };
      for (const [owner, location] of [
        ['smoke', smokeAttribLocations.position],
        ['composite', compositeAttribLocations.position],
      ]) {
        if (!Number.isInteger(location) || location < 0) {
          throw new InternalError('gpu-attribute-missing',
            `SmokeRenderer ${owner} shader is missing required a_position input.`
          );
        }
      }

      smokeUniformLocations = {
        invViewProj:       gl.getUniformLocation(smokeProgram, 'u_invViewProj'),
        cameraPos:         gl.getUniformLocation(smokeProgram, 'u_cameraPos'),
        volumeMin:         gl.getUniformLocation(smokeProgram, 'u_volumeMin'),
        volumeMax:         gl.getUniformLocation(smokeProgram, 'u_volumeMax'),
        densityTex3D:      gl.getUniformLocation(smokeProgram, 'u_densityTex3D'),
        lightTex3D:        gl.getUniformLocation(smokeProgram, 'u_lightTex3D'),
        occupancyTex3D:    gl.getUniformLocation(smokeProgram, 'u_occupancyTex3D'),
        gridSize:          gl.getUniformLocation(smokeProgram, 'u_gridSize'),
        shapeNoise:        gl.getUniformLocation(smokeProgram, 'u_shapeNoise'),
        detailNoise:       gl.getUniformLocation(smokeProgram, 'u_detailNoise'),
        blueNoise:         gl.getUniformLocation(smokeProgram, 'u_blueNoise'),
        lightDir:          gl.getUniformLocation(smokeProgram, 'u_lightDir'),
        time:              gl.getUniformLocation(smokeProgram, 'u_time'),
        densityMultiplier: gl.getUniformLocation(smokeProgram, 'u_densityMultiplier'),
        stepMultiplier:    gl.getUniformLocation(smokeProgram, 'u_stepMultiplier'),
        noiseScale:        gl.getUniformLocation(smokeProgram, 'u_noiseScale'),
        warpStrength:      gl.getUniformLocation(smokeProgram, 'u_warpStrength'),
        detailLevel:       gl.getUniformLocation(smokeProgram, 'u_detailLevel'),
        lightAbsorption:   gl.getUniformLocation(smokeProgram, 'u_lightAbsorption'),
        scatterStrength:   gl.getUniformLocation(smokeProgram, 'u_scatterStrength'),
        edgeSoftness:      gl.getUniformLocation(smokeProgram, 'u_edgeSoftness'),
        directLight:       gl.getUniformLocation(smokeProgram, 'u_directLightIntensity'),
      };
      compositeUniformLocations = {
        smokeTex:          gl.getUniformLocation(compositeProgram, 'u_smokeTex'),
        inverseResolution: gl.getUniformLocation(compositeProgram, 'u_inverseResolution'),
        intensity:         gl.getUniformLocation(compositeProgram, 'u_intensity'),
      };
      for (const [owner, locations] of [
        ['smoke', smokeUniformLocations],
        ['composite', compositeUniformLocations],
      ]) {
        for (const [name, location] of Object.entries(locations)) {
          if (location === null) {
            throw new InternalError('gpu-uniform-missing',
              `SmokeRenderer ${owner} shader is missing required ${name} uniform.`
            );
          }
        }
      }

      quadBuffer = gl.createBuffer();
      if (!quadBuffer) {
        throw new InternalError('gpu-buffer-creation', 'SmokeRenderer fullscreen-buffer allocation failed.');
      }
      smokeVertexArray = gl.createVertexArray();
      compositeVertexArray = gl.createVertexArray();
      if (!smokeVertexArray || !compositeVertexArray) {
        throw new InternalError('gpu-vertex-array-creation', 'SmokeRenderer fullscreen vertex-array allocation failed.');
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 3, -1, -1, 3]),
        gl.STATIC_DRAW
      );
      for (const [vertexArray, location] of [
        [smokeVertexArray, smokeAttribLocations.position],
        [compositeVertexArray, compositeAttribLocations.position],
      ]) {
        gl.bindVertexArray(vertexArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
      }
      requireCleanWebGLState(
        gl,
        'SmokeRenderer candidate program publication'
      );
    } catch (error) {
      failures.push(asError(
        error,
        'SmokeRenderer program publication failed with a non-Error value.'
      ));
    }
    attempt(
      failures,
      () => gl.bindVertexArray(previousVertexArray),
      'SmokeRenderer vertex-array restoration failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.bindBuffer(gl.ARRAY_BUFFER, previousArrayBuffer),
      'SmokeRenderer array-buffer restoration failed with a non-Error value.'
    );
    attempt(
      failures,
      () => requireCleanWebGLState(
        gl,
        'SmokeRenderer program settlement'
      ),
      'SmokeRenderer program settlement inspection failed with a non-Error value.'
    );
    if (failures.length > 0) {
      for (const vertexArray of [
        smokeVertexArray,
        compositeVertexArray,
      ]) {
        if (!vertexArray) continue;
        attempt(
          failures,
          () => gl.deleteVertexArray(vertexArray),
          'SmokeRenderer vertex-array rollback failed with a non-Error value.'
        );
      }
      if (quadBuffer) {
        attempt(
          failures,
          () => gl.deleteBuffer(quadBuffer),
          'SmokeRenderer fullscreen-buffer rollback failed with a non-Error value.'
        );
      }
      for (const program of [smokeProgram, compositeProgram]) {
        if (!program) continue;
        attempt(
          failures,
          () => deleteProgramReleasingUse(gl, program),
          'SmokeRenderer program rollback failed with a non-Error value.'
        );
      }
      attempt(
        failures,
        () => requireCleanWebGLState(
          gl,
          'SmokeRenderer program rollback'
        ),
        'SmokeRenderer program rollback inspection failed with a non-Error value.'
      );
      throwFailures(
        failures,
        'SmokeRenderer program publication and rollback failed.'
      );
    }
    this.smokeProgram = smokeProgram;
    this.compositeProgram = compositeProgram;
    this.smokeAttribLocations = smokeAttribLocations;
    this.compositeAttribLocations = compositeAttribLocations;
    this.smokeUniformLocations = smokeUniformLocations;
    this.compositeUniformLocations = compositeUniformLocations;
    this.quadBuffer = quadBuffer;
    this.smokeVertexArray = smokeVertexArray;
    this.compositeVertexArray = compositeVertexArray;
  }

  // === VOLUME MANAGEMENT ===

  /** Queue the derived volumes for deletion and forget them. */
  _retireDerivedVolumes() {
    const derived = this.derivedVolumes;
    this.derivedVolumes = null;
    this._derivedVolumesSource = null;
    this._derivedVolumesDirection = null;
    if (derived) {
      this._pendingTextureDeletes.add(derived.lightTexture);
      this._pendingTextureDeletes.add(derived.occupancyTexture);
    }
  }

  /**
   * Publish the lighting and occupancy volumes for the current density volume
   * and light direction, building them only when either changed.
   */
  _ensureDerivedVolumes(lightDir) {
    const source = this.textureInfo.texture;
    if (
      this.derivedVolumes !== null
      && this._derivedVolumesSource === source
      && sameDirection(this._derivedVolumesDirection, lightDir)
    ) {
      return;
    }
    this._retireDerivedVolumes();
    this._convergePendingDirectResources('Smoke derived-volume replacement');
    const direction = Array.from(lightDir);
    this.derivedVolumes = buildDerivedVolumesGPU(this.gl, source, {
      gridSize: this.textureInfo.gridSize,
      lightDir: direction,
    });
    this._derivedVolumesSource = source;
    this._derivedVolumesDirection = direction;
  }

  _assertMutableLifecycle(operation) {
    // Context loss also starts terminal disposal, but it is the authoritative
    // lifecycle cause and must retain its exact public diagnostic.
    if (this.contextLost) {
      throw new InternalError('smoke-context-lost',
        `SmokeRenderer cannot ${operation} after WebGL context loss.`
      );
    }
    if (this._disposeStarted || this.disposed) {
      throw new InternalError('smoke-disposed',
        `SmokeRenderer cannot ${operation} after disposal has started.`
      );
    }
  }

  _retirePendingResourceSet(
    pending,
    deleteMethod,
    inspectionMethod,
    owner
  ) {
    const failures = [];
    for (const resource of pending) {
      try {
        deleteGlObject(this.gl, deleteMethod, resource);
        pending.delete(resource);
      } catch (error) {
        if (typeof this.gl[inspectionMethod] === 'function') {
          try {
            if (this.gl[inspectionMethod](resource) === false) {
              pending.delete(resource);
              continue;
            }
          } catch (inspectionError) {
            failures.push(new AggregateError(
              [
                asError(error, `${owner} cleanup failed.`),
                asError(
                  inspectionError,
                  `${owner} ownership inspection failed.`
                ),
              ],
              `${owner} cleanup state could not be determined.`
            ));
            continue;
          }
        }
        failures.push(asError(
          error,
          `${owner} cleanup failed with a non-Error value.`
        ));
      }
    }
    return failures;
  }

  _flushPendingDirectResources() {
    if (
      this._pendingTextureDeletes.size === 0 &&
      this._pendingFramebufferDeletes.size === 0 &&
      this._pendingBufferDeletes.size === 0 &&
      this._pendingVertexArrayDeletes.size === 0 &&
      this._pendingProgramDeletes.size === 0
    ) {
      return NO_RESOURCE_FAILURES;
    }
    const failures = [];
    for (const [
      pending,
      deleteMethod,
      inspectionMethod,
      owner,
    ] of [
      [
        this._pendingTextureDeletes,
        'deleteTexture',
        'isTexture',
        'Smoke texture',
      ],
      [
        this._pendingFramebufferDeletes,
        'deleteFramebuffer',
        'isFramebuffer',
        'Smoke framebuffer',
      ],
      [
        this._pendingBufferDeletes,
        'deleteBuffer',
        'isBuffer',
        'Smoke buffer',
      ],
      [
        this._pendingVertexArrayDeletes,
        'deleteVertexArray',
        'isVertexArray',
        'Smoke vertex array',
      ],
      [
        this._pendingProgramDeletes,
        'deleteProgram',
        'isProgram',
        'Smoke program',
      ],
    ]) {
      failures.push(
        ...this._retirePendingResourceSet(
          pending,
          deleteMethod,
          inspectionMethod,
          owner
        )
      );
    }
    return failures;
  }

  _convergePendingDirectResources(owner) {
    this._initializePendingDisposalState();
    const failures = this._flushPendingDirectResources();
    if (failures.length > 0) {
      throwFailures(
        failures,
        `${owner} could not retire pending GPU resources.`
      );
    }
  }

  _convergeNoiseGenerationTransaction(owner) {
    const transaction = this._noiseGenerationTransaction ?? null;
    if (
      transaction === null
      || transaction.running
      || transaction.completed
    ) {
      return false;
    }
    try {
      transaction.dispose();
    } catch (error) {
      throw asError(
        error,
        `${owner} could not retire the GPU noise transaction.`
      );
    } finally {
      this.noiseGenerationInProgress = false;
      if (transaction.cleanupComplete) {
        this._noiseGenerationTransaction = null;
      }
    }
    return true;
  }

  _cancelNoiseGeneration(owner) {
    const transaction = this._noiseGenerationTransaction ?? null;
    this.noiseGenerationInProgress = false;
    if (transaction === null) return false;
    try {
      transaction.cancel(`${owner} canceled GPU cloud-noise generation.`);
    } catch (error) {
      throw asError(
        error,
        `${owner} GPU cloud-noise cancellation failed.`
      );
    } finally {
      if (transaction.cleanupComplete) {
        this._noiseGenerationTransaction = null;
      }
    }
    return true;
  }

  clearVolume() {
    this._assertMutableLifecycle('clear its volume');
    this._convergePendingDirectResources('Smoke volume clearing');
    const previousTexture = this.textureInfo?.texture ?? null;
    this.textureInfo = null;
    this._builtInputs = null;
    this._retireDerivedVolumes();
    if (previousTexture) {
      this._pendingTextureDeletes.add(previousTexture);
    }
    this._convergePendingDirectResources(
      'Smoke cleared-volume retirement'
    );
  }

  /**
   * Build the density volume of `positions`. `options` are the density
   * builder's (`buildDensityTextureGPU`) and `writes`, the caller's write
   * counts of the colors and the visibility (`captureSmokeInputs`).
   */
  buildVolumeGPU(positions, options = {}) {
    this._assertMutableLifecycle('build a density volume');
    this._convergePendingDirectResources(
      'GPU smoke density publication'
    );
    // A rebuild asked for inputs identical to the volume shown (a filter that
    // moved no cell, a repeated publication) would write the same volume:
    // it is answered without GPU work. Every change of the volume shown
    // forgets what it was built from (`_builtInputs`), so what is kept is
    // always the shown volume's.
    const built = this._builtInputs ?? null;
    if (built !== null && sameSmokeInputs(built, positions, options)) {
      return built.summary;
    }
    this._builtInputs = null;
    const gl = this.gl;
    // A device that cannot run smoke is refused before any work or progress
    // notification; its owner reports the human reason.
    const support = this.getSupport();
    if (!support.supported) throw new SmokeUnsupportedError(support);
    const notifications = notices;
    const notificationId = notifications.loading('Building the smoke volume', { category: 'render' });
    const previousTextureInfo = this.textureInfo;
    const previousBoundsMin = new Float32Array(this.volumeMin);
    const previousBoundsMax = new Float32Array(this.volumeMax);
    let candidate = null;
    let published = false;
    let summary = null;

    try {
      const densityOptions = { ...options };
      delete densityOptions.writes;
      candidate = buildDensityTextureGPU(gl, positions, densityOptions);
      if (candidate === null) {
        const gridSize = Object.hasOwn(options, 'gridSize')
          ? options.gridSize
          : 128;
        this.textureInfo = null;
        this.volumeMin.set([-1, -1, -1]);
        this.volumeMax.set([1, 1, 1]);
        published = true;
        summary = Object.freeze({
          empty: true,
          gridSize,
        });
        notifications.complete(notificationId, 'The smoke volume is empty: no cell is visible.', { line: 'No cell is visible' });
      } else {
        if (
          typeof candidate !== 'object'
          || Array.isArray(candidate)
          || !candidate.texture
          || !Number.isInteger(candidate.gridSize)
          || candidate.gridSize < 8
          || candidate.gridSize > MAX_SMOKE_GRID_SIZE
          || candidate.is3D !== true
        ) {
          throw new ContractError('smoke-density-builder-answer',
            'GPU smoke density builder must return null or one complete native 3D texture.'
          );
        }
        const boundsMin = requireVector3(
          candidate.boundsMin,
          'SmokeRenderer GPU boundsMin'
        );
        const boundsMax = requireVector3(
          candidate.boundsMax,
          'SmokeRenderer GPU boundsMax'
        );
        for (let axis = 0; axis < 3; axis++) {
          if (boundsMin[axis] >= boundsMax[axis]) {
            throw Object.assign(new RangeError(
              `SmokeRenderer GPU boundsMin[${axis}] must be smaller than boundsMax[${axis}].`
            ), { code: 'smoke-bounds-order' });
          }
        }
        this.textureInfo = {
          texture: candidate.texture,
          gridSize: candidate.gridSize,
          is3D: true,
        };
        this.volumeMin.set(boundsMin);
        this.volumeMax.set(boundsMax);
        published = true;
        summary = Object.freeze({
          boundsMax: Object.freeze(Array.from(boundsMax)),
          boundsMin: Object.freeze(Array.from(boundsMin)),
          gridSize: candidate.gridSize,
        });
        notifications.complete(notificationId, `The smoke volume is ready: a grid of ${candidate.gridSize}³.`);
      }
    } catch (error) {
      const failures = [asError(
        error,
        'GPU smoke density publication failed with a non-Error value.'
      )];
      if (published) {
        this.textureInfo = previousTextureInfo;
        this.volumeMin.set(previousBoundsMin);
        this.volumeMax.set(previousBoundsMax);
      }
      if (
        candidate?.texture
        && candidate.texture !== previousTextureInfo?.texture
      ) {
        this._pendingTextureDeletes.add(candidate.texture);
        try {
          this._convergePendingDirectResources(
            'GPU smoke density rollback'
          );
        } catch (cleanupError) {
          failures.push(asError(
            cleanupError,
            'GPU smoke density candidate rollback failed with a non-Error value.'
          ));
        }
      }
      try {
        // The headline is for the person using the app; the exact failure
        // travels on the thrown error and is logged by its owner.
        notifications.fail(
          notificationId,
          'Volumetric smoke could not be built. Points rendering works as usual.'
        );
      } catch (notificationError) {
        failures.push(asError(
          notificationError,
          'Smoke density failure notification rejected a non-Error value.'
        ));
      }
      const cause = failures.length === 1
        ? failures[0]
        : new AggregateError(
          failures,
          'GPU smoke density publication and rollback failed.'
        );
      throw new SmokeDensityBuildError(failures[0].message, cause);
    }

    const previousTexture = previousTextureInfo?.texture ?? null;
    if (
      previousTexture !== null
      && previousTexture !== candidate?.texture
    ) {
      this._retireDerivedVolumes();
      this._pendingTextureDeletes.add(previousTexture);
      this._convergePendingDirectResources(
        'GPU smoke prior-density retirement'
      );
    }
    if (candidate === null) {
      console.log('[SmokeRenderer] Cleared density texture (no visible cells)');
    } else {
      console.log(
        `[SmokeRenderer] Created 3D density texture (${candidate.gridSize}³)`
      );
    }
    this._builtInputs = captureSmokeInputs(positions, options, summary);
    return summary;
  }

  hasVolume() {
    return this.textureInfo !== null;
  }

  handleContextLost() {
    if (this.contextLost) return false;
    const hadDirectPublication = Boolean(
      this.textureInfo?.texture ||
      this.derivedVolumes?.lightTexture ||
      this.noiseTextures?.shape ||
      this.noiseTextures?.detail ||
      this.noiseTextures?.blueNoise ||
      this.framebuffer ||
      this.colorTex ||
      this.quadBuffer ||
      this.smokeVertexArray ||
      this.compositeVertexArray ||
      this.smokeProgram ||
      this.compositeProgram
    );
    this.contextLost = true;
    this._disposeStarted = true;
    this.noiseGenerationToken++;
    this.noiseGenerationInProgress = false;
    this.noiseGenerationError = null;
    const noiseTransaction = this._noiseGenerationTransaction ?? null;
    this._noiseGenerationTransaction = null;
    const transactionInvalidated = noiseTransaction?.invalidate() ?? false;
    this.textureInfo = null;
    this._builtInputs = null;
    this.derivedVolumes = null;
    this._derivedVolumesSource = null;
    this._derivedVolumesDirection = null;
    this.noiseTextures = null;
    this.framebuffer = null;
    this.colorTex = null;
    this.targetWidth = 0;
    this.targetHeight = 0;
    this.quadBuffer = null;
    this.smokeVertexArray = null;
    this.compositeVertexArray = null;
    this.smokeProgram = null;
    this.compositeProgram = null;
    this.smokeAttribLocations = null;
    this.compositeAttribLocations = null;
    this.smokeUniformLocations = null;
    this.compositeUniformLocations = null;
    this._pendingTextureDeletes?.clear();
    this._pendingFramebufferDeletes?.clear();
    this._pendingBufferDeletes?.clear();
    this._pendingVertexArrayDeletes?.clear();
    this._pendingProgramDeletes?.clear();
    this._pendingDensityPipelineDisposal = false;
    const densityInvalidated = invalidateDensityPipelineResources(this.gl);
    return (
      hadDirectPublication
      || transactionInvalidated
      || densityInvalidated
    );
  }

  // === PARAMETER SETTERS ===

  setParams(params) {
    this._assertMutableLifecycle('change parameters');
    if (
      params === null ||
      typeof params !== 'object' ||
      Array.isArray(params) ||
      Object.getPrototypeOf(params) !== Object.prototype
    ) {
      throw new ContractError('smoke-parameters-object',
        'SmokeRenderer parameters must be one exact plain object.'
      );
    }
    const validators = {
      density: (value) => ['density', requireFiniteNumber(value, 'SmokeRenderer density', 0)],
      noiseScale: (value) => ['noiseScale', requireFiniteNumber(value, 'SmokeRenderer noiseScale', Number.MIN_VALUE)],
      warpStrength: (value) => ['warpStrength', requireFiniteNumber(value, 'SmokeRenderer warpStrength', 0)],
      stepMultiplier: (value) => ['stepMultiplier', requireFiniteNumber(value, 'SmokeRenderer stepMultiplier', Number.MIN_VALUE)],
      animationSpeed: (value) => ['animationSpeed', requireFiniteNumber(value, 'SmokeRenderer animationSpeed', 0)],
      detailLevel: (value) => ['detailLevel', requireFiniteNumber(value, 'SmokeRenderer detailLevel', 0)],
      lightAbsorption: (value) => ['lightAbsorption', requireFiniteNumber(value, 'SmokeRenderer lightAbsorption', 0)],
      scatterStrength: (value) => ['scatterStrength', requireFiniteNumber(value, 'SmokeRenderer scatterStrength', 0)],
      edgeSoftness: (value) => ['edgeSoftness', requireFiniteNumber(value, 'SmokeRenderer edgeSoftness', 0)],
      directLightIntensity: (value) => [
        'directLight',
        requireFiniteNumber(
          value,
          'SmokeRenderer directLightIntensity',
          0,
          2
        )
      ],
    };
    const staged = {};
    for (const [key, value] of Object.entries(params)) {
      const validate = validators[key];
      if (!validate) {
        throw Object.assign(new RangeError(`SmokeRenderer parameter "${key}" is unknown.`), { code: 'smoke-parameter-unknown' });
      }
      const [ownedKey, exactValue] = validate(value);
      staged[ownedKey] = exactValue;
    }
    Object.assign(this, staged);
    this._settingsRevision += 1;
  }

  setResolutionScale(scale) {
    this._assertMutableLifecycle('change resolution scale');
    this._convergePendingDirectResources(
      'Smoke resolution-scale publication'
    );
    const exactScale = requireFiniteNumber(
      scale,
      'SmokeRenderer resolutionScale',
      MIN_SMOKE_RESOLUTION_SCALE,
      MAX_SMOKE_RESOLUTION_SCALE
    );
    if (exactScale === this.resolutionScale) return;
    this.resolutionScale = exactScale;
    this._settingsRevision += 1;
    this.targetWidth = 0;
    this.targetHeight = 0;
    // Native scale draws straight into the scene unless the canvas exceeds
    // the ray budget, in which case the next frame allocates a fresh target.
    if (exactScale === 1) this._releaseRenderTarget();
  }

  /** Release the offscreen target once frames are drawn without it. */
  _releaseRenderTarget() {
    const previousFramebuffer = this.framebuffer;
    const previousTexture = this.colorTex;
    this.framebuffer = null;
    this.colorTex = null;
    if (previousFramebuffer) {
      this._pendingFramebufferDeletes.add(previousFramebuffer);
    }
    if (previousTexture) {
      this._pendingTextureDeletes.add(previousTexture);
    }
    this.targetWidth = 0;
    this.targetHeight = 0;
    this._convergePendingDirectResources(
      'Native-resolution smoke target cleanup'
    );
  }

  getResolutionScale() {
    return this.resolutionScale;
  }

  setNoiseTextureResolution(size) {
    this._assertMutableLifecycle('change noise resolution');
    this._convergePendingDirectResources(
      'Smoke noise-resolution publication'
    );
    requireFiniteNumber(
      size,
      'SmokeRenderer noise resolution',
      MIN_SMOKE_NOISE_RESOLUTION,
      MAX_SMOKE_NOISE_RESOLUTION
    );
    if (!Number.isInteger(size)) {
      throw new ContractError('smoke-noise-resolution', 'SmokeRenderer noise resolution must be an integer.');
    }
    const newSize = size;
    if (newSize !== this.noiseResolution) {
      const previousSize = this.noiseResolution;
      const previousScale = getResolutionScaleFactor(previousSize);
      const newScale = getResolutionScaleFactor(newSize);
      const previousNoiseTextures = this.noiseTextures;
      this.noiseGenerationToken++;
      this.noiseGenerationError = null;
      this._cancelNoiseGeneration('Smoke noise-resolution change');
      this.noiseTextures = null;
      this.noiseResolution = newSize;
      this.noiseScale *= newScale / previousScale;
      if (previousNoiseTextures) {
        releaseNoiseTextures(
          this.gl,
          previousNoiseTextures,
          'Replaced smoke noise',
          this._pendingTextureDeletes
        );
      }
      console.log(`[SmokeRenderer] Noise resolution changed to ${newSize}³, will regenerate`);
    }
  }

  getNoiseTextureResolution() {
    return this.noiseResolution;
  }

  hasPendingNoiseGeneration() {
    return (this._noiseGenerationTransaction ?? null)?.running === true;
  }

  hasNoiseTextures() {
    return this.noiseTextures !== null;
  }

  /**
   * How far the noise textures are made, from 0 to 1, while the cloud waits
   * for them (`GPUCloudNoiseGenerationTransaction.progress`); 0 before their
   * generation starts, on the first smoke frame; null once they are made.
   */
  getNoisePreparation() {
    if (this.noiseTextures !== null) return null;
    return (this._noiseGenerationTransaction ?? null)?.progress ?? 0;
  }

  /**
   * Make the noise of the cloud that is shown now, rather than from its first
   * frame: a page that is hidden draws none. The generation itself runs there
   * too (`utils/next-frame.js` `inNextFrame`).
   *
   * @returns {Promise<void>|null} Resolves once the noise is made, failed (the
   *   next frame says so) or was given up; null when nothing is to be made
   */
  prepareNoise() {
    if (this.contextLost || this.disposed || this._disposeStarted) return null;
    if (this.textureInfo === null || this.noiseTextures !== null || this.noiseGenerationError !== null) return null;
    if ((this._noiseGenerationTransaction ?? null) === null) {
      try {
        this._startNoiseGeneration();
      } catch (error) {
        this.noiseGenerationError = error;
        return null;
      }
    }
    return this._noiseMade;
  }

  /** @private */
  _startNoiseGeneration() {
    const { gl } = this;
    const generationToken = ++this.noiseGenerationToken;
    const generationResolution = this.noiseResolution;
    console.log('[SmokeRenderer] Generating cloud noise textures...');

    let transaction;
    try {
      transaction = startCloudNoiseTextureGeneration(
        gl,
        generationResolution,
        generationResolution
      );
    } catch (error) {
      this.noiseGenerationInProgress = false;
      throw asError(
        error,
        'Smoke noise generation failed with a non-Error value.'
      );
    }
    this._noiseGenerationTransaction = transaction;
    this.noiseGenerationInProgress = transaction.running;
    this._noiseMade = transaction.completion.then((completedTransaction) => {
      if (
        generationToken !== this.noiseGenerationToken
        || completedTransaction !== this._noiseGenerationTransaction
        || this.disposed
        || this.contextLost
      ) {
        return;
      }
      let textures = null;
      try {
        textures = completedTransaction.takeTextures();
        if (
          !textures?.shape
          || !textures.detail
          || !textures.blueNoise
          || textures.shapeSize !== generationResolution
          || textures.detailSize !== generationResolution
          || textures.blueNoiseSize !== 128
        ) {
          throw Object.assign(new Error(
            'Smoke noise generation did not publish the complete exact-resolution GPU texture set.'
          ), { code: 'smoke-noise-textures' });
        }
      } catch (error) {
        const failures = [asError(
          error,
          'Smoke noise publication failed with a non-Error value.'
        )];
        try {
          if (textures !== null) {
            releaseNoiseTextures(
              gl,
              textures,
              'Incomplete smoke noise generation',
              this._pendingTextureDeletes
            );
          } else {
            completedTransaction.dispose();
          }
        } catch (cleanupError) {
          failures.push(asError(
            cleanupError,
            'Incomplete smoke noise cleanup failed with a non-Error value.'
          ));
        }
        throwFailures(
          failures,
          'Smoke noise publication and cleanup failed.'
        );
      }
      this.noiseTextures = textures;
      this._noiseGenerationTransaction = null;
      this.noiseGenerationInProgress = false;
      console.log('[SmokeRenderer] Cloud noise textures ready');
      this._noiseSettled();
    }).catch((error) => {
      if (
        generationToken !== this.noiseGenerationToken
        || transaction !== this._noiseGenerationTransaction
        || this.disposed
        || this.contextLost
      ) {
        return;
      }
      this.noiseGenerationInProgress = false;
      if (transaction.cleanupComplete) {
        this._noiseGenerationTransaction = null;
      }
      if (transaction.cancelled) return;
      this.noiseGenerationError = asError(
        error,
        'Smoke noise generation failed with a non-Error value.'
      );
      this._noiseSettled();
    });
  }

  cancelNoiseGeneration() {
    this._assertMutableLifecycle('cancel noise generation');
    this._convergePendingDirectResources(
      'Smoke noise-generation cancellation'
    );
    const transaction = this._noiseGenerationTransaction ?? null;
    if (transaction === null) return false;
    this.noiseGenerationToken++;
    this.noiseGenerationError = null;
    return this._cancelNoiseGeneration('Smoke render-mode switch');
  }

  // === FRAMEBUFFER MANAGEMENT ===

  /**
   * Make the offscreen target for a canvas of `w` × `h` (at the resolution
   * scale), at every change of its size. Making it asks the context nothing:
   * a side past MAX_TEXTURE_SIZE is refused from the limit read once, RGBA8
   * is drawn into everywhere, so only memory can refuse it, and that is read
   * once the GPU has run the frame that made it
   * (`deferFramebufferCheck`); a synchronous check here waited for every
   * frame queued before it (28_decisions_rendering_layers.md). A size refused
   * then fails the frames drawn at it in the words of the refusal, and the
   * viewer draws points instead.
   */
  ensureRenderTarget(w, h) {
    this._assertMutableLifecycle('publish a render target');
    this._convergePendingDirectResources(
      'Smoke render-target publication'
    );
    const gl = this.gl;
    requireFiniteNumber(w, 'SmokeRenderer target width', Number.MIN_VALUE);
    requireFiniteNumber(h, 'SmokeRenderer target height', Number.MIN_VALUE);
    const { width: targetW, height: targetH } =
      smokeTargetSize(w, h, this.resolutionScale);

    if (this.framebuffer && targetW === this.targetWidth && targetH === this.targetHeight) {
      return;
    }
    const refused = this._refusedTarget;
    if (refused !== null && refused.width === targetW && refused.height === targetH) {
      throw new InternalError('smoke-target-refused', refused.words);
    }
    // Read once a context (`glStateOf(gl).limit`).
    const maxTargetSide = glStateOf(gl).limit(gl.MAX_TEXTURE_SIZE);
    if (targetW > maxTargetSide || targetH > maxTargetSide) {
      throw Object.assign(new RangeError(
        `The smoke's ${targetW}×${targetH} target is past this GPU's largest `
          + `texture side (${formatCountOf(maxTargetSide, 'pixel')}).`
      ), { code: 'smoke-target-too-large' });
    }

    const previousDrawFramebufferBinding =
      gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const previousReadFramebufferBinding =
      gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    const previousPixelUnpackBufferBinding =
      gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING);
    const previousTextureBinding =
      gl.getParameter(gl.TEXTURE_BINDING_2D);
    const previousFramebuffer = this.framebuffer;
    const previousTexture = this.colorTex;
    let candidateTexture = null;
    let candidateFramebuffer = null;
    const failures = [];
    try {
      candidateTexture = gl.createTexture();
      if (!candidateTexture) {
        throw new InternalError('gpu-texture-creation',
          'SmokeRenderer target texture allocation failed.'
        );
      }
      gl.bindTexture(gl.TEXTURE_2D, candidateTexture);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        targetW,
        targetH,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null
      );
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        gl.LINEAR
      );
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MAG_FILTER,
        gl.LINEAR
      );
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_WRAP_S,
        gl.CLAMP_TO_EDGE
      );
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_WRAP_T,
        gl.CLAMP_TO_EDGE
      );

      candidateFramebuffer = gl.createFramebuffer();
      if (!candidateFramebuffer) {
        throw new InternalError('gpu-framebuffer-creation',
          'SmokeRenderer framebuffer allocation failed.'
        );
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, candidateFramebuffer);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        candidateTexture,
        0
      );
    } catch (error) {
      failures.push(asError(
        error,
        'Smoke render-target creation failed with a non-Error value.'
      ));
    }

    const publishCandidate = failures.length === 0;
    const targetDrawBinding = (
      publishCandidate
      && previousFramebuffer !== null
      && previousDrawFramebufferBinding === previousFramebuffer
    )
      ? candidateFramebuffer
      : previousDrawFramebufferBinding;
    const targetReadBinding = (
      publishCandidate
      && previousFramebuffer !== null
      && previousReadFramebufferBinding === previousFramebuffer
    )
      ? candidateFramebuffer
      : previousReadFramebufferBinding;
    const targetTextureBinding = (
      publishCandidate
      && previousTexture !== null
      && previousTextureBinding === previousTexture
    )
      ? candidateTexture
      : previousTextureBinding;
    attempt(
      failures,
      () => gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, targetDrawBinding),
      'Smoke draw-framebuffer restoration failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.bindFramebuffer(gl.READ_FRAMEBUFFER, targetReadBinding),
      'Smoke read-framebuffer restoration failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.bindBuffer(
        gl.PIXEL_UNPACK_BUFFER,
        previousPixelUnpackBufferBinding
      ),
      'Smoke pixel-unpack-buffer restoration failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.bindTexture(gl.TEXTURE_2D, restorableTexture(targetTextureBinding)),
      'Smoke target-texture restoration failed with a non-Error value.'
    );

    if (failures.length > 0) {
      attempt(
        failures,
        () => gl.bindFramebuffer(
          gl.DRAW_FRAMEBUFFER,
          previousDrawFramebufferBinding
        ),
        'Smoke draw-framebuffer rollback failed with a non-Error value.'
      );
      attempt(
        failures,
        () => gl.bindFramebuffer(
          gl.READ_FRAMEBUFFER,
          previousReadFramebufferBinding
        ),
        'Smoke read-framebuffer rollback failed with a non-Error value.'
      );
      attempt(
        failures,
        () => gl.bindBuffer(
          gl.PIXEL_UNPACK_BUFFER,
          previousPixelUnpackBufferBinding
        ),
        'Smoke pixel-unpack-buffer rollback failed with a non-Error value.'
      );
      attempt(
        failures,
        () => gl.bindTexture(gl.TEXTURE_2D, restorableTexture(previousTextureBinding)),
        'Smoke target-texture rollback failed with a non-Error value.'
      );
      if (candidateFramebuffer) {
        this._pendingFramebufferDeletes.add(candidateFramebuffer);
      }
      if (candidateTexture) {
        this._pendingTextureDeletes.add(candidateTexture);
      }
      failures.push(...this._flushPendingDirectResources());
      attempt(
        failures,
        () => requireCleanWebGLState(
          gl,
          'Smoke render-target rollback'
        ),
        'Smoke render-target rollback inspection failed with a non-Error value.'
      );
      throwFailures(
        failures,
        'Smoke render-target creation or restoration failed.'
      );
    }

    this.framebuffer = candidateFramebuffer;
    this.colorTex = candidateTexture;
    this.targetWidth = targetW;
    this.targetHeight = targetH;

    if (previousFramebuffer) {
      this._pendingFramebufferDeletes.add(previousFramebuffer);
    }
    if (previousTexture) {
      this._pendingTextureDeletes.add(previousTexture);
    }
    const cleanupFailures = this._flushPendingDirectResources();
    if (cleanupFailures.length > 0) {
      throwFailures(
        cleanupFailures,
        'Smoke render target published but previous target disposal failed.'
      );
    }
    const held = () => !this.contextLost && !this.disposed && this.framebuffer === candidateFramebuffer;
    const label = `The smoke's ${targetW}×${targetH} target`;
    deferFramebufferCheck(gl, {
      label,
      owner: this,
      framebuffers: () => (held() ? [candidateFramebuffer] : []),
      onError: error => {
        if (!held()) return;
        this._releaseRenderTarget();
        this._refusedTarget = {
          width: targetW,
          height: targetH,
          words: `${label} could not be allocated on the GPU (${error.message}).`,
        };
      },
    });
    // A context with no fences reads the check at once (`deferWebGLErrorCheck`),
    // and a target refused there is gone already.
    if (this.framebuffer !== candidateFramebuffer) throw new InternalError('smoke-target-refused', this._refusedTarget.words);
  }

  // === MAIN RENDER METHOD ===

  render({
    invViewProjMatrix,
    eye,
    lightDir,
    width,
    height,
    sceneFramebuffer = null,
  }) {
    if (this.contextLost) {
      throw new InternalError('smoke-context-lost', 'SmokeRenderer cannot render after WebGL context loss.');
    }
    if (this.disposed) {
      throw new InternalError('smoke-disposed', 'SmokeRenderer cannot render after disposal.');
    }
    if (this._disposeStarted) {
      throw new InternalError('smoke-disposed',
        'SmokeRenderer cannot render after disposal has started.'
      );
    }
    this._convergePendingDirectResources('Smoke rendering');
    this._convergeNoiseGenerationTransaction('Smoke rendering');
    if (!this.textureInfo) return;

    if (this.noiseGenerationError) {
      const error = this.noiseGenerationError;
      this.noiseGenerationError = null;
      throw error;
    }

    // Made on first use, unless `prepareNoise` began it.
    if (
      !this.noiseTextures
      && (this._noiseGenerationTransaction ?? null) === null
    ) {
      this._startNoiseGeneration();
      return;
    }

    // The existing scene remains visible while exact GPU noise generation finishes.
    if (!this.noiseTextures) {
      return;
    }
    this._ensurePrograms();
    this._ensureDerivedVolumes(lightDir);

    // Advance procedural time only while animating; a long pause between
    // frames (an idle, still view) does not make the motion jump. A frame
    // that fails publishes no time.
    const now = performance.now();
    const nextAnimationTime = this._lastRenderTime === null || !this._drifts()
      ? this.animationTime
      : this.animationTime + Math.min(
        0.1,
        (now - this._lastRenderTime) * 0.001
      ) * this.animationSpeed;
    this._drawCloud(
      { invViewProjMatrix, eye, lightDir, width, height, sceneFramebuffer },
      nextAnimationTime
    );
    this.animationTime = nextAnimationTime;
    this._lastRenderTime = now;
  }

  /**
   * The cloud at procedural `time`, composited over `sceneFramebuffer` at
   * `width` x `height`: marched straight into it, or, below full resolution
   * or past the ray budget, into the private target (`smokeTargetSize`) and
   * upsampled from there. The one draw of the screen's frames (`render`) and
   * of a figure's still (`drawStill`). Leaves `sceneFramebuffer` bound.
   */
  _drawCloud({ invViewProjMatrix, eye, lightDir, width, height, sceneFramebuffer }, time) {
    const gl = this.gl;
    const target = smokeTargetSize(width, height, this.resolutionScale);
    const needsOffscreen =
      target.width !== width || target.height !== height;
    if (!needsOffscreen && this.framebuffer !== null) {
      this._releaseRenderTarget();
    }
    let targetW = width, targetH = height;
    const failures = [];
    try {
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.disable(gl.SAMPLE_COVERAGE);
      gl.enable(gl.DITHER);
      gl.colorMask(true, true, true, true);
      gl.blendEquation(gl.FUNC_ADD);

      if (needsOffscreen) {
        this.ensureRenderTarget(width, height);
        targetW = this.targetWidth;
        targetH = this.targetHeight;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
        gl.viewport(0, 0, targetW, targetH);
        gl.disable(gl.BLEND);
        gl.clearBufferfv(gl.COLOR, 0, TRANSPARENT_BLACK);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFramebuffer);
        gl.viewport(0, 0, width, height);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }

      gl.useProgram(this.smokeProgram);
      gl.bindVertexArray(this.smokeVertexArray);

      gl.uniformMatrix4fv(
        this.smokeUniformLocations.invViewProj,
        false,
        invViewProjMatrix
      );
      gl.uniform3fv(this.smokeUniformLocations.cameraPos, eye);
      gl.uniform3fv(this.smokeUniformLocations.volumeMin, this.volumeMin);
      gl.uniform3fv(this.smokeUniformLocations.volumeMax, this.volumeMax);
      gl.uniform1f(
        this.smokeUniformLocations.gridSize,
        this.textureInfo.gridSize
      );
      gl.uniform3fv(this.smokeUniformLocations.lightDir, lightDir);
      gl.uniform1f(this.smokeUniformLocations.time, time);
      gl.uniform1f(
        this.smokeUniformLocations.densityMultiplier,
        this.density
      );
      gl.uniform1f(
        this.smokeUniformLocations.stepMultiplier,
        this.stepMultiplier
      );
      gl.uniform1f(this.smokeUniformLocations.noiseScale, this.noiseScale);
      gl.uniform1f(
        this.smokeUniformLocations.warpStrength,
        this.warpStrength
      );
      gl.uniform1f(
        this.smokeUniformLocations.detailLevel,
        this.detailLevel
      );
      gl.uniform1f(
        this.smokeUniformLocations.lightAbsorption,
        this.lightAbsorption
      );
      gl.uniform1f(
        this.smokeUniformLocations.scatterStrength,
        this.scatterStrength
      );
      gl.uniform1f(
        this.smokeUniformLocations.edgeSoftness,
        this.edgeSoftness
      );
      gl.uniform1f(
        this.smokeUniformLocations.directLight,
        this.directLight
      );

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_3D, this.textureInfo.texture);
      gl.uniform1i(this.smokeUniformLocations.densityTex3D, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, this.noiseTextures.shape);
      gl.uniform1i(this.smokeUniformLocations.shapeNoise, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_3D, this.noiseTextures.detail);
      gl.uniform1i(this.smokeUniformLocations.detailNoise, 2);

      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.noiseTextures.blueNoise);
      gl.uniform1i(this.smokeUniformLocations.blueNoise, 3);

      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_3D, this.derivedVolumes.lightTexture);
      gl.uniform1i(this.smokeUniformLocations.lightTex3D, 4);

      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_3D, this.derivedVolumes.occupancyTexture);
      gl.uniform1i(this.smokeUniformLocations.occupancyTex3D, 5);

      gl.drawArrays(gl.TRIANGLES, 0, 3);

      if (needsOffscreen) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFramebuffer);
        gl.viewport(0, 0, width, height);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        gl.useProgram(this.compositeProgram);
        gl.bindVertexArray(this.compositeVertexArray);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
        gl.uniform1i(this.compositeUniformLocations.smokeTex, 0);
        gl.uniform2f(
          this.compositeUniformLocations.inverseResolution,
          1 / targetW,
          1 / targetH
        );
        gl.uniform1f(this.compositeUniformLocations.intensity, 1.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    } catch (error) {
      failures.push(asError(
        error,
        'Smoke rendering failed with a non-Error value.'
      ));
    }

    attempt(
      failures,
      () => gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFramebuffer),
      'Smoke framebuffer settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.viewport(0, 0, width, height),
      'Smoke viewport settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.bindVertexArray(null),
      'Smoke vertex-array settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.bindBuffer(gl.ARRAY_BUFFER, null),
      'Smoke array-buffer settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.useProgram(null),
      'Smoke program settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.activeTexture(gl.TEXTURE0),
      'Smoke active-texture settlement failed with a non-Error value.'
    );
    for (const capability of [
      gl.CULL_FACE,
      gl.RASTERIZER_DISCARD,
      gl.SAMPLE_ALPHA_TO_COVERAGE,
      gl.SAMPLE_COVERAGE,
      gl.SCISSOR_TEST,
      gl.STENCIL_TEST,
    ]) {
      attempt(
        failures,
        () => gl.disable(capability),
        'Smoke capability settlement failed with a non-Error value.'
      );
    }
    attempt(
      failures,
      () => gl.enable(gl.DITHER),
      'Smoke dither settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.colorMask(true, true, true, true),
      'Smoke color-mask settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.depthMask(true),
      'Smoke depth-mask settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.enable(gl.DEPTH_TEST),
      'Smoke depth-test settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.enable(gl.BLEND),
      'Smoke blend settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.blendEquation(gl.FUNC_ADD),
      'Smoke blend-equation settlement failed with a non-Error value.'
    );
    attempt(
      failures,
      () => gl.blendFuncSeparate(
        gl.SRC_ALPHA,
        gl.ONE_MINUS_SRC_ALPHA,
        gl.ONE,
        gl.ONE_MINUS_SRC_ALPHA
      ),
      'Smoke blend-function settlement failed with a non-Error value.'
    );
    if (failures.length > 0) {
      throwFailures(failures, 'Smoke rendering or state settlement failed.');
    }
  }

  /** The most pixels a still (`drawStill`) is wide or high on this GPU. */
  maxStillSide() {
    return glStateOf(this.gl).limit(this.gl.MAX_RENDERBUFFER_SIZE);
  }

  /**
   * The cloud as one still picture, for a figure: the frame the screen
   * draws at procedural `time` through `invViewProjMatrix` from `eye`, or
   * the part of it `ndcTransform` names (`rasterInverseViewProjection`),
   * drawn at `width` x `height` over `paper`, or over nothing, by the
   * screen's own draw (`_drawCloud`: the same march, target size and
   * composite), into the scene's kind of multisampled target
   * (`scene-msaa-target.js`) where the frame is `multisample`d, since an
   * engine may round the 8-bit colour of one kind of target a code value
   * apart from another's. A frame that is not multisampled is drawn into the
   * canvas's own buffer, a kind no page can make beside it: its still may be
   * a code value apart at a few pixels. Returns its RGBA bytes, rows from the
   * bottom (`readPixels` order): opaque over a paper, premultiplied over
   * nothing. The screen's procedural time is left as it is, and every
   * binding it changes is restored; a private target sized here for the
   * still is let go, and the screen's next frame makes its own. A cloud of
   * no cell is the paper alone.
   *
   * A still whose targets the GPU has no memory for is refused in words
   * (`smoke-still-target`): it is read back at once, before the targets' own
   * checks are, and would otherwise be a blank picture.
   *
   * @param {object} options
   * @param {object} options.picture - `getPicture()` when the still was asked for: refused
   *   (`smoke-still-outdated`) once the cloud has changed since
   * @param {Float32Array} options.invViewProjMatrix - the pane's NDC to world
   * @param {number[]} options.ndcTransform - [sx, sy, ox, oy]: pane NDC = raster NDC * [sx, sy] + [ox, oy]
   * @param {ArrayLike<number>} options.eye
   * @param {ArrayLike<number>} options.lightDir
   * @param {number} options.width - pixels, a positive integer
   * @param {number} options.height
   * @param {number} options.time - the procedural time (`animationTime` of the frame shown)
   * @param {boolean} options.multisample - drawn multisampled, as the frame shown was
   * @param {ArrayLike<number>|null} options.paper - what lies beneath, as red, green and blue from 0 to 1, or null
   * @returns {Uint8Array}
   */
  drawStill({ picture, invViewProjMatrix, ndcTransform, eye, lightDir, width, height, time, multisample, paper }) {
    const gl = this.gl;
    if (this.contextLost) {
      throw new InternalError('smoke-context-lost', 'SmokeRenderer cannot draw a still after WebGL context loss.');
    }
    if (this.disposed || this._disposeStarted) {
      throw new InternalError('smoke-disposed', 'SmokeRenderer cannot draw a still after disposal.');
    }
    if (!(Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0)) {
      throw new ContractError('smoke-still-size', 'A smoke still is a positive whole number of pixels wide and high.');
    }
    requireFiniteNumber(time, 'Smoke still time', 0);
    if (
      !Array.isArray(ndcTransform) || ndcTransform.length !== 4
      || !ndcTransform.every(Number.isFinite) || !(ndcTransform[0] > 0 && ndcTransform[1] > 0)
    ) {
      throw new ContractError(
        'smoke-still-placement',
        'A smoke still names the part of the pane it shows as [sx, sy, ox, oy], its scales above zero.'
      );
    }
    if (typeof multisample !== 'boolean') {
      throw new ContractError('smoke-still-samples', 'A smoke still says whether it is multisampled.');
    }
    this._convergePendingDirectResources('Smoke still');
    this._convergeNoiseGenerationTransaction('Smoke still');
    if (this.noiseTextures === null) {
      throw new InternalError('smoke-not-ready', 'The smoke cloud has no noise to be drawn with yet.');
    }
    const now = this.getPicture();
    if (picture.volume !== now.volume || picture.noise !== now.noise || picture.settings !== now.settings) {
      throw new InternalError('smoke-still-outdated', 'The smoke cloud changed while its still was made. Ask for it again.');
    }
    const maxSide = this.maxStillSide();
    if (width > maxSide || height > maxSide) {
      throw Object.assign(new RangeError(
        `A ${width}×${height} smoke still is past this GPU's largest `
          + `renderbuffer side (${formatCountOf(maxSide, 'pixel')}).`
      ), { code: 'smoke-target-too-large' });
    }
    if (this.textureInfo !== null) {
      this._ensurePrograms();
      this._ensureDerivedVolumes(lightDir);
    }

    settleEarlierWebGLErrors(gl, 'the smoke still');
    const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const previousViewport = glStateOf(gl).viewport;
    const previousRenderbuffer = gl.getParameter(gl.RENDERBUFFER_BINDING);
    const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING);
    const renderbuffer = gl.createRenderbuffer();
    const framebuffer = gl.createFramebuffer();
    const samples = multisample ? createSceneMsaaTarget(gl) : null;
    const still = { picture: 'The figure\'s smoke cloud', width, height, code: 'smoke-still-target' };
    const { targetWidth: screenTargetWidth, targetHeight: screenTargetHeight } = this;
    const failures = [];
    let pixels = null;
    try {
      if (!renderbuffer || !framebuffer) {
        throw new InternalError('gpu-renderbuffer-creation', 'The smoke still\'s target could not be made.');
      }
      gl.bindRenderbuffer(gl.RENDERBUFFER, renderbuffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, renderbuffer);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw pictureMemoryRefusal(still);
      let sceneFramebuffer = framebuffer;
      if (samples !== null) {
        samples.setEnabled(true);
        samples.beginFrame(width, height);
        if (!samples.isMultisampledThisFrame()) throw pictureMemoryRefusal(still);
        sceneFramebuffer = samples.getSceneFramebuffer();
      }
      gl.viewport(0, 0, width, height);
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);
      gl.clearBufferfv(gl.COLOR, 0, paper === null
        ? TRANSPARENT_BLACK
        : new Float32Array([paper[0], paper[1], paper[2], 1]));
      if (this.textureInfo !== null) {
        this._drawCloud({
          invViewProjMatrix: rasterInverseViewProjection(invViewProjMatrix, ndcTransform),
          eye,
          lightDir,
          width,
          height,
          sceneFramebuffer,
        }, time);
      }
      if (samples !== null) samples.resolveFrame(width, height, framebuffer);
      pixels = new Uint8Array(width * height * 4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      requirePictureDrawn(gl, still);
    } catch (error) {
      const failure = asError(error, 'The smoke still failed with a non-Error value.');
      // The cloud's private target, refused at this size.
      failures.push(failure.code === 'smoke-target-refused' ? pictureMemoryRefusal(still) : failure);
    }
    if (this.framebuffer !== null && (this.targetWidth !== screenTargetWidth || this.targetHeight !== screenTargetHeight)) {
      attempt(failures, () => this._releaseRenderTarget(), 'Smoke still private-target release failed with a non-Error value.');
    }
    attempt(failures, () => gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer),
      'Smoke still framebuffer settlement failed with a non-Error value.');
    attempt(failures, () => gl.viewport(
      previousViewport[0], previousViewport[1], previousViewport[2], previousViewport[3]
    ), 'Smoke still viewport settlement failed with a non-Error value.');
    if (samples !== null) {
      attempt(failures, () => samples.dispose(), 'Smoke still samples release failed with a non-Error value.');
    }
    attempt(failures, () => gl.bindRenderbuffer(gl.RENDERBUFFER, previousRenderbuffer),
      'Smoke still renderbuffer settlement failed with a non-Error value.');
    attempt(failures, () => gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer),
      'Smoke still pack-buffer settlement failed with a non-Error value.');
    attempt(failures, () => gl.deleteFramebuffer(framebuffer),
      'Smoke still framebuffer release failed with a non-Error value.');
    attempt(failures, () => gl.deleteRenderbuffer(renderbuffer),
      'Smoke still renderbuffer release failed with a non-Error value.');
    if (failures.length > 0) {
      throwFailures(failures, 'The smoke still or its state settlement failed.');
    }
    return pixels;
  }

  // === CLEANUP ===

  _initializePendingDisposalState() {
    this._pendingTextureDeletes ??= new Set();
    this._pendingFramebufferDeletes ??= new Set();
    this._pendingBufferDeletes ??= new Set();
    this._pendingVertexArrayDeletes ??= new Set();
    this._pendingProgramDeletes ??= new Set();
    this._pendingDensityPipelineDisposal ??= false;
    this._noiseGenerationTransaction ??= null;
    this._disposeStarted ??= false;
  }

  _stageTerminalResourcesForDisposal() {
    const textures = new Set([
      this.textureInfo?.texture,
      this.derivedVolumes?.lightTexture,
      this.derivedVolumes?.occupancyTexture,
      this.noiseTextures?.shape,
      this.noiseTextures?.detail,
      this.noiseTextures?.blueNoise,
      this.colorTex,
    ]);
    textures.delete(null);
    textures.delete(undefined);
    for (const texture of textures) {
      this._pendingTextureDeletes.add(texture);
    }
    if (this.framebuffer) {
      this._pendingFramebufferDeletes.add(this.framebuffer);
    }
    if (this.quadBuffer) {
      this._pendingBufferDeletes.add(this.quadBuffer);
    }
    for (const vertexArray of [
      this.smokeVertexArray,
      this.compositeVertexArray,
    ]) {
      if (vertexArray) {
        this._pendingVertexArrayDeletes.add(vertexArray);
      }
    }
    for (const program of [
      this.smokeProgram,
      this.compositeProgram,
    ]) {
      if (program) {
        this._pendingProgramDeletes.add(program);
      }
    }
    this._pendingDensityPipelineDisposal = true;

    // Detach the complete live publication before the first fallible GL
    // operation. The pending sets remain the authoritative exact owners.
    this.textureInfo = null;
    this._builtInputs = null;
    this.derivedVolumes = null;
    this._derivedVolumesSource = null;
    this._derivedVolumesDirection = null;
    this.noiseTextures = null;
    this.framebuffer = null;
    this.colorTex = null;
    this.targetWidth = 0;
    this.targetHeight = 0;
    this.quadBuffer = null;
    this.smokeVertexArray = null;
    this.compositeVertexArray = null;
    this.smokeProgram = null;
    this.compositeProgram = null;
  }

  _flushPendingTerminalResources() {
    const gl = this.gl;
    const failures = this._flushPendingDirectResources();
    if (this._pendingDensityPipelineDisposal) {
      try {
        disposeDensityPipelineResources(gl);
        this._pendingDensityPipelineDisposal = false;
      } catch (error) {
        failures.push(asError(
          error,
          'Smoke density-pipeline disposal failed with a non-Error value.'
        ));
      }
    }
    return failures;
  }

  dispose() {
    if (this.disposed) return false;
    this._initializePendingDisposalState();
    const failures = [];
    let transactionAttempted = false;
    if (!this._disposeStarted) {
      this._disposeStarted = true;
      this.noiseGenerationToken++;
      this.noiseGenerationInProgress = false;
      this.noiseGenerationError = null;
      const transaction = this._noiseGenerationTransaction;
      if (transaction !== null) {
        transactionAttempted = true;
        try {
          transaction.cancel(
            'SmokeRenderer disposal canceled GPU cloud-noise generation.'
          );
        } catch (error) {
          failures.push(asError(
            error,
            'SmokeRenderer GPU noise cancellation failed with a non-Error value.'
          ));
        }
        if (transaction.cleanupComplete) {
          this._noiseGenerationTransaction = null;
        }
      }
      this._stageTerminalResourcesForDisposal();
    }

    if (this.contextLost) {
      this._noiseGenerationTransaction?.invalidate();
      this._noiseGenerationTransaction = null;
      this._pendingTextureDeletes.clear();
      this._pendingFramebufferDeletes.clear();
      this._pendingBufferDeletes.clear();
      this._pendingVertexArrayDeletes.clear();
      this._pendingProgramDeletes.clear();
      this._pendingDensityPipelineDisposal = false;
      invalidateDensityPipelineResources(this.gl);
      this.disposed = true;
      return true;
    }

    if (
      !transactionAttempted
      && this._noiseGenerationTransaction !== null
    ) {
      const transaction = this._noiseGenerationTransaction;
      try {
        transaction.dispose();
      } catch (error) {
        failures.push(asError(
          error,
          'SmokeRenderer GPU noise transaction disposal failed with a non-Error value.'
        ));
      }
      if (transaction.cleanupComplete) {
        this._noiseGenerationTransaction = null;
      }
    }
    failures.push(...this._flushPendingTerminalResources());
    if (failures.length > 0) {
      throwFailures(failures, 'SmokeRenderer disposal failed.');
    }
    this.disposed = true;
    return true;
  }
}
