/**
 * @fileoverview Strikingly beautiful 3D velocity flow visualization.
 *
 * ARCHITECTURE:
 * =============
 * This implements a premium Windy.com-style visualization with:
 *
 * 1. 3D COMET PARTICLES - Velocity-aligned with head-to-tail gradients
 * 2. TEMPORAL PERSISTENCE - Chromatic frame fading for beautiful trails
 * 3. MULTI-LAYER GLOW - Core + inner + outer + ambient glow layers
 * 4. ANAMORPHIC BLOOM - Cinematic horizontal-stretched bloom
 * 5. HDR COMPOSITING - Filmic tone mapping with advanced color grading
 *
 * RENDERING PIPELINE:
 * 1. SIMULATION: Transform feedback advances particles with curl noise
 * 2. FADE: Chromatic multiply of previous frame (differential RGB decay)
 * 3. DRAW: Render velocity-aligned comet particles with layered glow
 * 4. BLOOM: Multi-pass anamorphic bloom for cinematic glow
 * 5. OUTPUT: HDR tone mapping + color grading + film grain
 *
 * REDUCED MOTION: when the person asks for reduced motion (the overlay
 * context's `reducedMotion`, from `utils/reduced-motion.js`), nothing flows.
 * Steps 1-3 run once, in one frame, as a fixed trace from fixed seeds
 * (`stillFlowTrace`): a still picture of streaks showing the direction and
 * speed of the field. The trail holds it; it is traced again only when what
 * it shows changes (the camera, the table, the look), and it asks for no
 * frame (`needsContinuousFrames`). A change of the setting switches at once.
 *
 * @module rendering/overlays/velocity/velocity-overlay
 */

import { OverlayBase } from '../overlay-base.js';
import { writeFogUniforms } from '../../shaders/fog-shaders.js';
import {
  configureStraightAlphaBlending,
  createProgramBatch,
  deleteProgramReleasingUse,
  deleteTextureTracked,
  restorableTexture,
} from '../../gl-utils.js';
import { notices } from '../../../utils/notices.js';
import { getColormap } from '../../../data/palettes.js';
import {
  PARTICLE_UPDATE_VS,
  PARTICLE_UPDATE_FS,
  FULLSCREEN_VS,
  TRAIL_FADE_FS,
  PARTICLE_RENDER_VS,
  PARTICLE_RENDER_FS,
  BLUR_FS,
  COMPOSITE_FS,
  THRESHOLD_FS,
  ANAMORPHIC_BLUR_FS
} from './velocity-shaders.js';
import { createOrUpdatePackedFloatTexture } from '../shared/packed-texture.js';
import { setLinearLayoutUniform } from '../../linear-texture.js';
import { cancelDeferredWebGLErrorChecks, deferWebGLErrorCheck, requireLiveContext } from '../../gl-errors.js';
import { isProvenCellRows, requirePlacedOrUnplacedRows } from '../../../data/unplaced-cells.js';
import { positionsForGpu, vectorsForGpu } from '../../unplaced-positions.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { ContractError, InternalError } from '../../../utils/errors.js';
import { VelocityRenderTargetMethods } from './velocity-render-targets.js';
import { VelocitySpawnTableMethods } from './velocity-spawn-table.js';
import {
  TRANSPARENT_BLACK,
  requireNumber,
  appendFailure,
  throwCollectedFailures,
  requirePositiveSafeInteger,
  requireBoolean,
  requireViewId,
} from './velocity-contracts.js';
import { applyMixin } from '../../../utils/apply-mixin.js';

// =============================================================================
// CONFIGURATION
// =============================================================================

const CONFIG = Object.freeze({
  // Particle system
  particleCapacity: 500_000,
  particleCount: 15_000,       // Default to 15K (screenshot value)
  speedMultiplier: 3.0,        // Default to 3.0x (screenshot value)
  lifetime: 8.0,               // Default to 8.0s (screenshot value)

  // Respawn behavior (Windy.com style: slow particles drop faster)
  dropRate: 0.003,
  dropRateBump: 0.015,

  // Organic motion
  turbulence: 0.3,

  // Particle appearance
  particleSize: 1.0,
  minSize: 0.5,
  maxSize: 30.0,
  intensity: 0.25,             // LOW - prevents washout
  glowAmount: 0.3,             // Subtle glow
  coreSharpness: 0.7,
  cometStretch: 0.6,

  // Trail persistence (THE KEY PARAMETER!)
  // Higher = longer trails. 0.92-0.98 is good range.
  trailFade: 0.925,
  trailResolution: 1.0,
  // Bound all published trail/bloom targets across the active pane layout.
  // This is deliberately independent of particle/derived texture residency.
  renderTargetByteBudget: 256 * 1024 * 1024,
  chromaticFade: 0,

  // Camera motion compensation
  // When camera moves, fade trails faster to prevent smearing
  cameraMotionFade: 0.80,
  cameraMotionThreshold: 0.001,

  // HDR & Bloom
  bloomEnabled: true,
  bloomStrength: 0.08,         // VERY subtle bloom
  bloomThreshold: 0.75,        // Higher threshold - only brightest pixels bloom
  bloomBlurSize: 8.0,          // CSS pixels between the glow's blur samples
  bloomKnee: 0.3,
  anamorphicRatio: 1.2,
  exposure: 0.5,               // LOW exposure - key fix for washout
  contrast: 1.05,
  saturation: 1.15,
  gamma: 1.0,

  // Advanced color grading
  highlights: 0.85,            // Reduce highlights
  shadows: 1.05,
  colorTint: [1.0, 1.0, 1.0],

  // Cinematic effects
  vignette: 0,
  filmGrain: 0,
  chromaticAberration: 0,

  // Output
  opacity: 0.7,                // Slightly higher opacity for visibility

  // Colormap
  colormapId: 'viridis',      // Default to viridis (screenshot value)

  // System
  spawnTableSize: 65_536,
  syncWithLOD: true
});

export const DEFAULT_VELOCITY_PARTICLE_CAPACITY = CONFIG.particleCapacity;

// Particle data layout: position (vec3) + velocity (vec3) + age (float) + cellIndex (uint)
// = 3 + 3 + 1 + 1 = 8 floats worth (28 bytes with padding)
const FLOATS_PER_PARTICLE = 8;
const BYTES_PER_PARTICLE = FLOATS_PER_PARTICLE * 4;
const VELOCITY_PROGRAM_KEYS = Object.freeze([
  '_programUpdate',
  '_programRender',
  '_programFade',
  '_programThreshold',
  '_programBlur',
  '_programAnamorphic',
  '_programComposite',
]);
const VELOCITY_UNIFORM_KEYS = Object.freeze([
  '_uniformsUpdate',
  '_uniformsRender',
  '_uniformsFade',
  '_uniformsThreshold',
  '_uniformsBlur',
  '_uniformsAnamorphic',
  '_uniformsComposite',
]);

function getVelocityFrameScale(dt, key) {
  requireNumber(dt, key, 0, Number.MAX_VALUE);
  // Match the simulation shader's elapsed-time safety cap.
  return Math.min(dt, 0.05) * 60;
}

function normalizeVelocityDropChance(probabilityAt60Hz, frameScale) {
  const probability = Math.max(0, Math.min(1, probabilityAt60Hz));
  return 1 - Math.pow(1 - probability, frameScale);
}

/**
 * The trail's retention per 60 Hz frame for each channel (red, green, blue,
 * alpha): the fade, split by the chromatic fade so red lingers and blue
 * goes first. The moving flow's fade pass and the still picture's step
 * weights (`stillFlowTrace`) both read it.
 *
 * @param {number} fadeAt60Hz
 * @param {number} chromaticFade
 * @returns {[number, number, number, number]}
 */
export function trailChannelFades(fadeAt60Hz, chromaticFade) {
  return [
    Math.min(1, fadeAt60Hz * (1 + 0.025 * chromaticFade)),
    Math.min(1, fadeAt60Hz * (1 + 0.005 * chromaticFade)),
    Math.min(1, fadeAt60Hz * (1 - 0.035 * chromaticFade)),
    Math.min(1, fadeAt60Hz * (1 - 0.005 * chromaticFade)),
  ];
}

/** Steps of the still picture's trace (`stillFlowTrace`). */
export const STILL_FLOW_STEPS = 48;
/** Each step's simulated time, s: a 60 Hz frame of the moving flow. */
export const STILL_FLOW_STEP_SECONDS = 1 / 60;

/**
 * The still picture of the flow drawn under reduced motion: the
 * particles respawn from fixed seeds and advance `STILL_FLOW_STEPS` fixed
 * steps at fixed times, all in one frame, each step drawn into a cleared
 * trail with the fade the later steps would have applied in the moving flow
 * (`trailChannelFades`). Every particle leaves a streak from its cell along
 * the field: its direction (a bright head, a fading tail) and its speed (the
 * streak's length and color). Nothing in it depends on the clock or on how
 * many frames ran, so the same inputs draw the same picture every time.
 *
 * @param {{trailFade: number, chromaticFade: number}} config
 * @returns {ReadonlyArray<Readonly<{time: number, dt: number, forceRespawn: boolean, weight: Float32Array}>>}
 */
export function stillFlowTrace({ trailFade, chromaticFade }) {
  requireNumber(trailFade, 'trailFade', 0.5, 0.999);
  requireNumber(chromaticFade, 'chromaticFade', 0, 1);
  const fades = trailChannelFades(trailFade, chromaticFade);
  const steps = [];
  for (let step = 0; step < STILL_FLOW_STEPS; step++) {
    const later = STILL_FLOW_STEPS - 1 - step;
    steps.push(Object.freeze({
      time: step * STILL_FLOW_STEP_SECONDS,
      dt: STILL_FLOW_STEP_SECONDS,
      forceRespawn: step === 0,
      weight: Float32Array.from(fades, fade => Math.pow(fade, later)),
    }));
  }
  return Object.freeze(steps);
}

/**
 * The values a still picture depends on beyond its table and particles
 * (`_stillPictureOf`): three matrices, the camera position, ten scalars.
 */
const STILL_PICTURE_SIGNATURE_LENGTH = 61;

/** A particle draw of the moving flow adds its full light to the trail. */
const FULL_WEIGHT = new Float32Array([1, 1, 1, 1]);

function nextParticleCapacity(requested, maximum) {
  requirePositiveSafeInteger(requested, 'requested particle capacity');
  requirePositiveSafeInteger(maximum, 'maximum particle capacity');
  if (requested > maximum) {
    throw Object.assign(new RangeError(
      `VelocityOverlay requested particle capacity ${requested} exceeds ${maximum}.`
    ), { code: 'velocity-particle-capacity' });
  }
  let capacity = 1;
  while (capacity < requested && capacity < maximum) {
    capacity *= 2;
  }
  return Math.min(capacity, maximum);
}

function readNumberOption(options, key, min, max, integer = false) {
  if (!Object.hasOwn(options, key)) return CONFIG[key];
  return requireNumber(options[key], key, min, max, integer);
}

function readBooleanOption(options, key) {
  if (!Object.hasOwn(options, key)) return CONFIG[key];
  return requireBoolean(options[key], key);
}

function requireColorTint(value) {
  if (!Array.isArray(value) || value.length !== 3) {
    throw new ContractError('velocity-color-tint',
      'VelocityOverlay colorTint must be an exact three-number array.'
    );
  }
  for (const entry of value) {
    requireNumber(entry, 'colorTint channel', 0, 2);
  }
  return value.slice();
}

function readColorTintOption(options) {
  return Object.hasOwn(options, 'colorTint')
    ? requireColorTint(options.colorTint)
    : CONFIG.colorTint.slice();
}

function requireNonEmptyString(value, key) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.trim() !== value
  ) {
    throw new ContractError('velocity-text',
      `VelocityOverlay ${key} must be an exact non-empty trimmed string.`
    );
  }
  return value;
}

/**
 * Validate one public velocity-overlay configuration update without creating
 * an overlay or allocating GPU resources.
 *
 * @param {unknown} key
 * @param {unknown} value
 * @param {unknown} particleCapacity
 * @returns {{ key: string; value: unknown }}
 */
export function validateVelocityOverlayConfig(
  key,
  value,
  particleCapacity
) {
  const exactKey = requireNonEmptyString(key, 'configuration key');
  const exactCapacity = requireNumber(
    particleCapacity,
    'particleCapacity',
    1000,
    500_000,
    true
  );
  let exactValue;
  switch (exactKey) {
    case 'particleCount':
      exactValue = requireNumber(value, exactKey, 0, exactCapacity, true);
      break;
    case 'speedMultiplier':
      exactValue = requireNumber(value, exactKey, 0.05, 20);
      break;
    case 'lifetime':
      exactValue = requireNumber(value, exactKey, 0.1, 30);
      break;
    case 'dropRate':
    case 'dropRateBump':
      exactValue = requireNumber(value, exactKey, 0, 0.1);
      break;
    case 'turbulence':
      exactValue = requireNumber(value, exactKey, 0, 2);
      break;
    case 'particleSize':
      exactValue = requireNumber(value, exactKey, 0.5, 50);
      break;
    case 'minSize':
      exactValue = requireNumber(value, exactKey, 0.5, 10);
      break;
    case 'maxSize':
      exactValue = requireNumber(value, exactKey, 5, 100);
      break;
    case 'intensity':
      exactValue = requireNumber(value, exactKey, 0.05, 5);
      break;
    case 'glowAmount':
    case 'coreSharpness':
      exactValue = requireNumber(value, exactKey, 0, 1);
      break;
    case 'cometStretch':
      exactValue = requireNumber(value, exactKey, 0, 2);
      break;
    case 'trailFade':
      exactValue = requireNumber(value, exactKey, 0.5, 0.999);
      break;
    case 'trailResolution':
      exactValue = requireNumber(value, exactKey, 0.25, 2);
      break;
    case 'renderTargetByteBudget':
      exactValue = requireNumber(
        value,
        exactKey,
        1024 * 1024,
        Number.MAX_SAFE_INTEGER,
        true
      );
      break;
    case 'chromaticFade':
      exactValue = requireNumber(value, exactKey, 0, 1);
      break;
    case 'cameraMotionFade':
      exactValue = requireNumber(value, exactKey, 0.5, 1);
      break;
    case 'cameraMotionThreshold':
      exactValue = requireNumber(value, exactKey, 0.0001, 0.1);
      break;
    case 'bloomEnabled':
      exactValue = requireBoolean(value, exactKey);
      break;
    case 'bloomStrength':
      exactValue = requireNumber(value, exactKey, 0, 2);
      break;
    case 'bloomThreshold':
    case 'bloomKnee':
      exactValue = requireNumber(value, exactKey, 0, 1);
      break;
    case 'bloomBlurSize':
      exactValue = requireNumber(value, exactKey, 2, 32);
      break;
    case 'anamorphicRatio':
      exactValue = requireNumber(value, exactKey, 1, 3);
      break;
    case 'exposure':
      exactValue = requireNumber(value, exactKey, 0.1, 4);
      break;
    case 'contrast':
      exactValue = requireNumber(value, exactKey, 0.5, 2);
      break;
    case 'saturation':
      exactValue = requireNumber(value, exactKey, 0, 2);
      break;
    case 'gamma':
      exactValue = requireNumber(value, exactKey, 0.5, 2.5);
      break;
    case 'highlights':
      exactValue = requireNumber(value, exactKey, 0.5, 2);
      break;
    case 'shadows':
      exactValue = requireNumber(value, exactKey, 0.5, 2);
      break;
    case 'colorTint':
      exactValue = requireColorTint(value);
      break;
    case 'vignette':
      exactValue = requireNumber(value, exactKey, 0, 1);
      break;
    case 'filmGrain':
      exactValue = requireNumber(value, exactKey, 0, 0.5);
      break;
    case 'chromaticAberration':
      exactValue = requireNumber(value, exactKey, 0, 2);
      break;
    case 'opacity':
      exactValue = requireNumber(value, exactKey, 0, 1);
      break;
    case 'colormapId': {
      exactValue = requireNonEmptyString(value, exactKey);
      if (getColormap(exactValue).id !== exactValue) {
        throw Object.assign(new RangeError(
          `VelocityOverlay colormapId "${exactValue}" is unknown.`
        ), { code: 'velocity-colormap-unknown' });
      }
      break;
    }
    case 'spawnTableSize':
      exactValue = requireNumber(value, exactKey, 1024, 1_048_576, true);
      break;
    case 'syncWithLOD':
      exactValue = requireBoolean(value, exactKey);
      break;
    default:
      throw Object.assign(new RangeError(
        `VelocityOverlay configuration key "${exactKey}" is unknown.`
      ), { code: 'velocity-config-key-unknown' });
  }
  return { key: exactKey, value: exactValue };
}

export function validateVelocityFieldId(fieldId) {
  return requireNonEmptyString(fieldId, 'fieldId');
}

export function validateActiveVelocityFieldId(fieldId) {
  return fieldId === null ? null : validateVelocityFieldId(fieldId);
}

function validateVelocityFieldData(
  fieldId,
  layoutKey,
  fieldData
) {
  const id = validateVelocityFieldId(fieldId);
  const key = requireLayoutKey(layoutKey);
  if (
    fieldData === null ||
    typeof fieldData !== 'object' ||
    Array.isArray(fieldData) ||
    Object.getPrototypeOf(fieldData) !== Object.prototype
  ) {
    // The fields read below are checked, not the set of keys: a producer
    // may carry more than the overlay reads.
    throw new ContractError('velocity-field-data',
      'VelocityOverlay fieldData must be an object of cellCount, components, maxMagnitude, and vectors.'
    );
  }
  const {
    vectors,
    components,
    cellCount,
    maxMagnitude
  } = fieldData;
  if (!(vectors instanceof Float32Array)) {
    throw new ContractError('velocity-vectors-type', 'VelocityOverlay vectors must be a Float32Array.');
  }
  if (components !== 1 && components !== 2 && components !== 3) {
    throw Object.assign(new RangeError(
      'VelocityOverlay components must be exactly 1, 2, or 3.'
    ), { code: 'velocity-components' });
  }
  requireNumber(cellCount, 'cellCount', 1, Number.MAX_SAFE_INTEGER, true);
  if (vectors.length !== cellCount * components) {
    throw Object.assign(new RangeError(
      `VelocityOverlay vectors must contain exactly ${formatCountOf(cellCount * components, 'value')}; received ${vectors.length}.`
    ), { code: 'velocity-vectors-length' });
  }
  // Vectors the reader worker checked arrive proven finite; any other is
  // scanned once. A cell with no vector (or no position) in this embedding
  // has NaN in every component (`unplaced-positions.js`): no arrow.
  if (!isProvenCellRows(vectors)) {
    requirePlacedOrUnplacedRows(vectors, components, 'VelocityOverlay vectors');
  }
  requireNumber(maxMagnitude, 'maxMagnitude', 0, Number.MAX_VALUE);
  return {
    id,
    layoutKey: key,
    vectors,
    components,
    cellCount,
    maxMagnitude
  };
}

function readStringOption(options, key) {
  return Object.hasOwn(options, key)
    ? requireNonEmptyString(options[key], key)
    : CONFIG[key];
}

function requireLayoutKey(value) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new ContractError('velocity-layout-key',
      'VelocityOverlay layoutKey must be a non-empty string.'
    );
  }
  return value;
}

function requireDimensionLevel(value) {
  if (!Number.isInteger(value) || value < 1 || value > 3) {
    throw Object.assign(new RangeError(
      `VelocityOverlay dimensionLevel must be exactly 1, 2, or 3; received ${String(value)}.`
    ), { code: 'velocity-dimension' });
  }
  return value;
}

// =============================================================================
// VELOCITY OVERLAY CLASS
// =============================================================================

export class VelocityOverlay extends OverlayBase {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {object} [options]
   */
  constructor(gl, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('velocity-options-object', 'VelocityOverlay options must be an object.');
    }
    super(gl, { id: 'velocity', layer: 'vector-field' });

    // Configuration
    const particleCapacity = readNumberOption(
      options,
      'particleCapacity',
      1000,
      500_000,
      true
    );
    const config = {
      particleCapacity,
      particleCount: readNumberOption(
        options,
        'particleCount',
        0,
        particleCapacity,
        true
      ),
      speedMultiplier: readNumberOption(options, 'speedMultiplier', 0.05, 20),
      lifetime: readNumberOption(options, 'lifetime', 0.1, 30),
      dropRate: readNumberOption(options, 'dropRate', 0, 0.1),
      dropRateBump: readNumberOption(options, 'dropRateBump', 0, 0.1),
      turbulence: readNumberOption(options, 'turbulence', 0, 2),

      particleSize: readNumberOption(options, 'particleSize', 0.5, 50),
      minSize: readNumberOption(options, 'minSize', 0.5, 10),
      maxSize: readNumberOption(options, 'maxSize', 5, 100),
      intensity: readNumberOption(options, 'intensity', 0.05, 5),
      glowAmount: readNumberOption(options, 'glowAmount', 0, 1),
      coreSharpness: readNumberOption(options, 'coreSharpness', 0, 1),
      cometStretch: readNumberOption(options, 'cometStretch', 0, 2),

      trailFade: readNumberOption(options, 'trailFade', 0.5, 0.999),
      trailResolution: readNumberOption(options, 'trailResolution', 0.25, 2),
      renderTargetByteBudget: readNumberOption(
        options,
        'renderTargetByteBudget',
        1024 * 1024,
        Number.MAX_SAFE_INTEGER,
        true
      ),
      chromaticFade: readNumberOption(options, 'chromaticFade', 0, 1),

      cameraMotionFade: readNumberOption(options, 'cameraMotionFade', 0.5, 1),
      cameraMotionThreshold: readNumberOption(
        options,
        'cameraMotionThreshold',
        0.0001,
        0.1
      ),

      bloomEnabled: readBooleanOption(options, 'bloomEnabled'),
      bloomStrength: readNumberOption(options, 'bloomStrength', 0, 2),
      bloomThreshold: readNumberOption(options, 'bloomThreshold', 0, 1),
      bloomBlurSize: readNumberOption(options, 'bloomBlurSize', 2, 32),
      bloomKnee: readNumberOption(options, 'bloomKnee', 0, 1),
      anamorphicRatio: readNumberOption(options, 'anamorphicRatio', 1, 3),
      exposure: readNumberOption(options, 'exposure', 0.1, 4),
      contrast: readNumberOption(options, 'contrast', 0.5, 2),
      saturation: readNumberOption(options, 'saturation', 0, 2),
      gamma: readNumberOption(options, 'gamma', 0.5, 2.5),

      highlights: readNumberOption(options, 'highlights', 0.5, 2),
      shadows: readNumberOption(options, 'shadows', 0.5, 2),
      colorTint: readColorTintOption(options),

      vignette: readNumberOption(options, 'vignette', 0, 1),
      filmGrain: readNumberOption(options, 'filmGrain', 0, 0.5),
      chromaticAberration: readNumberOption(options, 'chromaticAberration', 0, 2),

      opacity: readNumberOption(options, 'opacity', 0, 1),
      colormapId: readStringOption(options, 'colormapId'),
      spawnTableSize: readNumberOption(
        options,
        'spawnTableSize',
        1024,
        1_048_576,
        true
      ),
      syncWithLOD: readBooleanOption(options, 'syncWithLOD')
    };
    if (config.minSize > config.maxSize) {
      throw Object.assign(new RangeError(
        'VelocityOverlay minSize must be less than or equal to maxSize.'
      ), { code: 'velocity-size-order' });
    }
    this.config = config;

    // Vector field storage: fieldId -> layoutKey -> field data. A view shows a
    // field's vectors only for the exact layout its positions belong to.
    this._fieldsById = new Map();
    this._activeFieldId = null;

    // Position texture pool (shared across views). A texture no view uses
    // stays while the renderer holds a geometry over the same positions
    // (`setPositionRetention`), so switching back to a layout shown a moment
    // ago uploads nothing; published positions are never written, so the
    // texture of an array stays its exact snapshot.
    this._positionTexturePool = new Map();
    /** @type {(positions: Float32Array) => boolean} */
    this._positionRetained = () => false;
    this._positionsRefByView = new Map();
    this._pendingDerivedTextureDeletes = new Map();

    // Spawn table per view
    this._spawnByView = new Map();

    // Shader programs
    this._programUpdate = null;
    this._programRender = null;
    this._programFade = null;
    this._programThreshold = null;
    this._programBlur = null;
    this._programAnamorphic = null;
    this._programComposite = null;

    // Uniform caches
    this._uniformsUpdate = null;
    this._uniformsRender = null;
    this._uniformsFade = null;
    this._uniformsThreshold = null;
    this._uniformsBlur = null;
    this._uniformsAnamorphic = null;
    this._uniformsComposite = null;

    // Particle simulation is independent per rendered view. Buffers are
    // allocated lazily at the requested count instead of the 500K ceiling.
    this._particleByView = new Map();
    this._pendingParticleRetirements = new Set();
    this._residentParticleBytes = 0n;

    // Transform feedback
    this._transformFeedback = null;

    // Colormap texture
    this._colormapTexture = null;
    this._pendingColormapTextureDeletes = new Set();

    // FBOs per view
    this._fboByView = new Map();
    this._pendingFBORetirements = new Set();
    this._residentFBOBytes = 0n;
    this._activeRenderViewCount = 1;
    // The views the last frame presented (prepareFrame); work for any other
    // view never runs, so it never keeps frames going.
    this._presentedViewIds = new Set();

    // Texture format detection
    this._textureFormat = null;
    this._renderTargetLimits = null;
    // The trail target tiers the GPU refused memory for (their signatures,
    // `_buildRenderTargetQualityTiers`): found once the GPU ran the frame
    // that made them, and passed over from then on.
    this._refusedRenderTargetTiers = new Set();

    // Fullscreen passes use gl_VertexID, but Firefox desktop OpenGL still
    // requires an enabled attribute-zero array to avoid emulation.
    this._fullscreenVAO = null;
    this._fullscreenAttrib0Buffer = null;

    this._contextLost = false;
    this._disposePending = false;
    this._failureHandler = null;
    // A count of configuration changes: a still picture is of one
    // configuration (any setting can change the trace, its bloom or its look).
    this._configGeneration = 0;
  }

  // ===========================================================================
  // PUBLIC API
  // ===========================================================================

  setActiveField(fieldId) {
    this._assertMutableLifecycle('set the active velocity field');
    const nextFieldId = validateActiveVelocityFieldId(fieldId);
    if (nextFieldId === this._activeFieldId) {
      if (nextFieldId === null) {
        // A prior attempt may have detached ownership but failed one or more
        // WebGL/DOM deletions. A repeated null publication is the explicit
        // convergence point for those retry queues.
        this._releaseDisabledResources(true);
      }
      return;
    }
    this._activeFieldId = nextFieldId;

    const viewIds = new Set([
      ...this._spawnByView.keys(),
      ...this._particleByView.keys(),
      ...this._fboByView.keys(),
    ]);
    if (nextFieldId !== null) {
      const nextFieldByLayout = this._fieldsById.get(nextFieldId);
      for (const [viewId, spawn] of this._spawnByView) {
        const nextField = typeof spawn.layoutKey === 'string'
          ? nextFieldByLayout?.get(spawn.layoutKey)
          : null;
        // Spawn indices and exact visibility are independent of vector values.
        // Preserve a ready generation whenever the next field has the same
        // cell ownership; only the particles/trails need a new generation.
        if (
          nextField &&
          Number.isSafeInteger(spawn.cellCount) &&
          spawn.cellCount !== nextField.cellCount
        ) {
          spawn.dirty = true;
          spawn.version++;
          spawn.ready = false;
        }
        viewIds.add(viewId);
      }
    }

    let failures = null;
    for (const viewId of viewIds) {
      try {
        this._invalidateViewGeneration(viewId);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    if (nextFieldId === null) {
      try {
        this._releaseDisabledResources(true);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    throwCollectedFailures(
      'velocity-active-field',
      failures,
      'VelocityOverlay active-field transition was incomplete.'
    );
  }

  setFailureHandler(handler) {
    this._assertMutableLifecycle('set a failure handler');
    if (typeof handler !== 'function') {
      throw new ContractError('velocity-failure-handler',
        'VelocityOverlay failure handler must be an exact function.'
      );
    }
    this._failureHandler = handler;
  }

  setVectorFieldData(fieldId, layoutKey, fieldData) {
    this._assertMutableLifecycle('publish vector-field data');
    const validated = validateVelocityFieldData(
      fieldId,
      layoutKey,
      fieldData
    );
    this.init();

    let perField = this._fieldsById.get(validated.id);
    if (!perField) {
      perField = new Map();
    }

    const existing = perField.get(validated.layoutKey);
    const replacedBinding =
      existing !== undefined &&
      this.gl.getParameter(this.gl.TEXTURE_BINDING_2D_ARRAY) === existing.texture;
    const textureInfo = createOrUpdatePackedFloatTexture(this.gl, {
      texture: null,
      data: vectorsForGpu(validated.vectors, validated.components),
      itemCount: validated.cellCount,
      components: validated.components
    });
    this._checkWritesLater(`The vector field "${validated.id}"`);
    if (existing?.texture) {
      try {
        this._queueDerivedTextureDelete(
          existing,
          existing.components * 4
        );
      } catch (error) {
        let cleanupFailures = null;
        try {
          this._queueDerivedTextureDelete(
            textureInfo,
            textureInfo.components * 4
          );
        } catch (cleanupError) {
          cleanupFailures = appendFailure(
            cleanupFailures,
            cleanupError
          );
        }
        const deletionFailures =
          this._flushPendingDerivedTextureDeletes();
        if (deletionFailures !== null) {
          for (const cleanupError of deletionFailures) {
            cleanupFailures = appendFailure(
              cleanupFailures,
              cleanupError
            );
          }
        }
        if (cleanupFailures !== null) {
          throw Object.assign(new AggregateError(
            [error, ...cleanupFailures],
            'VelocityOverlay field staging and cleanup were incomplete.'
          ), { code: 'velocity-field-staging-cleanup' });
        }
        throw error;
      }
    }

    perField.set(validated.layoutKey, {
      ...textureInfo,
      cellCount: validated.cellCount,
      maxMagnitude: validated.maxMagnitude
    });
    this._fieldsById.set(validated.id, perField);
    if (existing?.texture) {
      let retirementFailures = null;
      if (replacedBinding) {
        try {
          this.gl.bindTexture(
            this.gl.TEXTURE_2D_ARRAY,
            textureInfo.texture
          );
        } catch (error) {
          retirementFailures = appendFailure(
            retirementFailures,
            error
          );
        }
      }
      const deletionFailures =
        this._flushPendingDerivedTextureDeletes();
      if (deletionFailures !== null) {
        for (const error of deletionFailures) {
          retirementFailures = appendFailure(
            retirementFailures,
            error
          );
        }
      }
      this._reportDerivedRetirementFailures(
        'velocity-layout-retirement',
        retirementFailures,
        `VelocityOverlay field "${validated.id}" layout "${validated.layoutKey}" retirement was incomplete.`
      );
    }

    if (this._activeFieldId === null) {
      this.setActiveField(validated.id);
    } else if (this._activeFieldId === validated.id) {
      this._invalidateActiveFieldLayout(
        validated.layoutKey,
        validated.cellCount
      );
    }
  }

  /**
   * What this overlay draws in a view showing `layoutKey`: the active
   * field's id and its color scheme, while it is on and the field is bound
   * there; else null (`viewer.js` compares it before and after a change).
   *
   * @param {string|null} layoutKey
   * @returns {string|null}
   */
  drawnIn(layoutKey) {
    if (!this.enabled || this._activeFieldId === null || typeof layoutKey !== 'string') return null;
    if (this._fieldsById.get(this._activeFieldId)?.has(layoutKey) !== true) return null;
    return `${this._activeFieldId}\u0000${this.config.colormapId}`;
  }

  hasFieldForLayout(fieldId, layoutKey) {
    const id = validateVelocityFieldId(fieldId);
    const key = requireLayoutKey(layoutKey);
    const fields = this._fieldsById.get(id);
    return fields !== undefined && fields.has(key);
  }

  markVisibilityDirty(viewId) {
    this._assertMutableLifecycle('invalidate visibility');
    const key = requireViewId(viewId);
    const state = this._spawnByView.get(key);
    if (state) {
      state.dirty = true;
      state.version++;
      state.ready = false;
    }
    this._invalidateViewGeneration(key);
  }

  markLayoutDirty(viewId) {
    this._assertMutableLifecycle('invalidate a layout');
    const key = requireViewId(viewId);
    const state = this._spawnByView.get(key);
    if (state) {
      state.dirty = true;
      state.version++;
      state.ready = false;
    }
    // Layout/sampling transitions can change visibility and LOD ownership,
    // but the renderer-owned position snapshot remains reusable when its exact
    // Float32 identity is unchanged.
    this._invalidateViewGeneration(key);
  }

  markGeometryDirty(viewId) {
    this._assertMutableLifecycle('invalidate geometry');
    const key = requireViewId(viewId);
    const positionEntry = this._positionsRefByView.get(key);
    if (positionEntry) {
      this._positionsRefByView.delete(key);
      // The view now shows other positions; the texture of these stays
      // pooled while the renderer holds their geometry.
      this._reportDerivedRetirementFailures(
        'velocity-position-retirement',
        this._releasePositionTexture(positionEntry),
        `VelocityOverlay view "${key}" position retirement was incomplete.`
      );
      this._prunePositionTextures();
    }
    const spawn = this._spawnByView.get(key);
    if (spawn) {
      spawn.dirty = true;
      spawn.version++;
      spawn.ready = false;
    }
    this._invalidateViewGeneration(key);
  }

  setEnabled(enabled) {
    const nextEnabled = requireBoolean(enabled, 'enabled');
    if (
      this._disposeRequested ||
      this._disposed ||
      this._disposePending
    ) {
      throw new InternalError('velocity-disposed',
        'VelocityOverlay cannot change enabled state while disposal-pending or disposed.'
      );
    }
    if (nextEnabled === this.enabled) {
      if (!nextEnabled) {
        // A failed WebGL deletion remains explicitly owned and retryable.
        this._releaseDisabledResources(false);
      }
      return;
    }
    if (!nextEnabled) {
      this.enabled = false;
      this._releaseDisabledResources(true);
      return;
    }
    if (this._disposed || this._disposePending) {
      throw new InternalError('velocity-disposed',
        'VelocityOverlay cannot enable a disposed or disposal-pending instance.'
      );
    }
    try {
      this.init();
    } catch (error) {
      this.enabled = false;
      // _doInit owns transactional cleanup. Keep a transiently failed overlay
      // registered and retryable instead of poisoning it with `_disposed`.
      throw error;
    }
    if (!this._initialized) {
      throw new InternalError('velocity-not-ready',
        'VelocityOverlay initialization did not publish a ready instance.'
      );
    }
    // Do not re-enable while an earlier disable still owns undeleted derived
    // textures. The retry either converges or leaves the overlay safely off.
    this._releaseDisabledResources(false);
    this.enabled = true;
    this._invalidateAllViewGenerations({ spawnDirty: true });
  }

  /**
   * Publish the exact views that will render in this frame. Dormant heavyweight
   * particle and trail targets are retired before a newly focused view can
   * allocate its generation. Active panes receive deterministic equal shares
   * of the global render-target byte budget.
   *
   * @param {string[]} viewIds
   */
  prepareFrame(viewIds) {
    if (
      this._disposeRequested ||
      this._disposed ||
      this._disposePending
    ) {
      return;
    }
    if (!Array.isArray(viewIds)) {
      throw new ContractError('velocity-view-ids',
        'VelocityOverlay prepareFrame requires an exact array of view IDs.'
      );
    }
    for (let index = 0; index < viewIds.length; index++) {
      requireViewId(viewIds[index]);
      if (viewIds.indexOf(viewIds[index]) !== index) {
        throw new InternalError('velocity-view-ids',
          `VelocityOverlay prepareFrame received duplicate view "${viewIds[index]}".`
        );
      }
    }
    if (this._contextLost) return;
    this._activeRenderViewCount = Math.max(1, viewIds.length);
    this._presentedViewIds = new Set(viewIds);

    let failures = null;
    for (const key of this._fboByView.keys()) {
      if (viewIds.includes(key)) continue;
      try {
        this._disposeFBOs(key);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    for (const key of this._particleByView.keys()) {
      if (viewIds.includes(key)) continue;
      try {
        this._disposeParticleState(key);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    throwCollectedFailures(
      'velocity-dormant-view-retirement',
      failures,
      'VelocityOverlay dormant view retirement was incomplete.'
    );
  }

  /**
   * Let go of every held still picture, so the next frame traces each one
   * again (`stillFlowTrace`): the same picture, drawn again from its inputs
   * (`viewer.redrawScene`).
   */
  forgetStillPictures() {
    for (const fbos of this._fboByView.values()) fbos.stillPicture = null;
  }

  /**
   * Frames are needed while particles flow in a presented view, or while a
   * presented view's spawn table is being built or must be rebuilt (the next
   * frame starts or adopts it). With no field for the layout, nothing
   * visible, particles off at this level of detail, or in smoke mode (no view
   * presented), the overlay draws nothing and the scene settles. Under
   * reduced motion the flow is a still picture: once drawn it asks for none.
   * @returns {boolean}
   */
  needsContinuousFrames() {
    if (!super.needsContinuousFrames() || this._contextLost || this._disposePending) {
      return false;
    }
    for (const viewId of this._presentedViewIds) {
      // A particle state flows, is a still picture not drawn yet, or is owed
      // the update that settles it (a table emptied by a filter disposes it
      // there).
      const particles = this._particleByView.get(viewId);
      if (particles !== undefined && !this._holdsStillPicture(viewId, particles)) {
        return true;
      }
      const spawn = this._spawnByView.get(viewId);
      // A table serves frames only while its view wants particles (a field
      // for the layout, a particle count above 0): one being
      // built, one to rebuild, or one just published whose particles the
      // next update creates.
      if (spawn === undefined || !(spawn.targetCount > 0)) continue;
      if (spawn.building || spawn.dirty) return true;
      if (particles === undefined && spawn.ready && spawn.tableSize > 0) return true;
    }
    return false;
  }

  /**
   * Of the frames `needsContinuousFrames` asks for, the owed ones: a
   * presented view's particle state owed the update that settles it (none
   * flows: a table emptied by a filter disposes it there), or its spawn
   * table being built, to rebuild, or published and not yet taken up by its
   * particles (none made, another count, an earlier generation). Particles
   * flowing from the table of every presented view that wants them owe
   * nothing: their frames animate without end and are paced
   * (`rendering/ambient-frame-pacing.js`). A still picture not drawn yet
   * (reduced motion) is owed: it is drawn once and holds.
   * @returns {boolean}
   */
  needsOwedFrames() {
    for (const viewId of this._presentedViewIds) {
      if (this.owesFramesTo(viewId)) return true;
    }
    return false;
  }

  /**
   * Whether one view is owed such frames (`needsOwedFrames`): its flow is not
   * yet the one its field, its cells and the settings make. A view not on
   * screen is owed none.
   * @param {string} viewId
   * @returns {boolean}
   */
  owesFramesTo(viewId) {
    if (!super.needsContinuousFrames() || this._contextLost || this._disposePending) return false;
    if (!this._presentedViewIds.has(viewId)) return false;
    const particles = this._particleByView.get(viewId);
    if (particles !== undefined) {
      if (!(particles.activeParticleCount > 0)) return true;
      if (particles.still === true && !this._holdsStillPicture(viewId, particles)) return true;
    }
    const spawn = this._spawnByView.get(viewId);
    if (spawn === undefined || !(spawn.targetCount > 0)) return false;
    if (spawn.building || spawn.dirty) return true;
    return spawn.ready && spawn.tableSize > 0
      && (particles === undefined
        || particles.activeParticleCount !== spawn.targetCount
        || particles.readyGeneration !== spawn.generation);
  }

  handleContextLost() {
    if (this._contextLost) return;
    if (this._disposed) return;
    this._contextLost = true;
    this._disposeRequested = true;
    this.enabled = false;
    const notifications = notices;
    let failures = null;
    for (const state of this._spawnByView.values()) {
      state.version++;
      state.ready = false;
      state.dirty = true;
      state.building = false;
      state.buildToken = null;
      state.tableSize = 0;
      state.textureInfo = null;
      state.visibilityTextureInfo = null;
      if (state.notificationId !== null) {
        const notificationId = state.notificationId;
        state.notificationId = null;
        try {
          notifications.dismiss(notificationId);
        } catch (error) {
          failures = appendFailure(failures, error);
        }
      }
    }
    // A lost WebGL context invalidates every object without requiring (or
    // permitting) explicit deletion. Pending idle callbacks are fenced by the
    // context-lost flag and version increments above.
    this._particleByView.clear();
    this._pendingParticleRetirements.clear();
    this._fboByView.clear();
    this._pendingFBORetirements.clear();
    this._positionTexturePool.clear();
    this._positionsRefByView.clear();
    this._pendingDerivedTextureDeletes.clear();
    this._colormapTexture = null;
    this._getPendingColormapTextureDeletes().clear();
    this._fieldsById?.clear();
    this._spawnByView.clear();
    this._activeFieldId = null;
    this._transformFeedback = null;
    this._fullscreenVAO = null;
    this._fullscreenAttrib0Buffer = null;
    for (const name of VELOCITY_PROGRAM_KEYS) this[name] = null;
    for (const name of VELOCITY_UNIFORM_KEYS) this[name] = null;
    this._failureHandler = null;
    this._residentParticleBytes = 0n;
    this._residentFBOBytes = 0n;
    this.gl = null;
    throwCollectedFailures(
      'velocity-context-loss-cleanup',
      failures,
      'VelocityOverlay context-loss notification cleanup was incomplete.'
    );
  }

  disposeView(viewId) {
    if (
      this._disposeRequested ||
      this._disposed ||
      this._disposePending
    ) {
      return;
    }
    const key = requireViewId(viewId);
    const spawn = this._spawnByView.get(key);
    this._spawnByView.delete(key);
    const positionEntry = this._positionsRefByView.get(key);
    this._positionsRefByView.delete(key);
    if (spawn) {
      spawn.version++;
      spawn.ready = false;
    }

    let failures = null;
    const attempt = operation => {
      try {
        operation();
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    };
    if (spawn && spawn.notificationId !== null) {
      const notificationId = spawn.notificationId;
      spawn.notificationId = null;
      attempt(() => notices.dismiss(notificationId));
    }
    if (spawn?.textureInfo?.texture) {
      attempt(() => this._queueDerivedTextureDelete(
        spawn.textureInfo,
        4
      ));
    }
    if (spawn?.visibilityTextureInfo?.texture) {
      attempt(() => this._queueDerivedTextureDelete(
        spawn.visibilityTextureInfo,
        1
      ));
    }
    if (positionEntry) {
      try {
        const releaseFailures =
          this._releasePositionTexture(positionEntry);
        if (releaseFailures !== null) {
          for (const error of releaseFailures) {
            failures = appendFailure(failures, error);
          }
        }
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    const derivedFailures = this._flushPendingDerivedTextureDeletes();
    if (derivedFailures !== null) {
      for (const error of derivedFailures) {
        failures = appendFailure(failures, error);
      }
    }

    attempt(() => this._disposeParticleState(key));
    attempt(() => this._disposeFBOs(key));
    throwCollectedFailures(
      'velocity-view-disposal',
      failures,
      `VelocityOverlay view "${key}" disposal was incomplete.`
    );
  }

  setConfig(key, value) {
    this._assertMutableLifecycle('change configuration');
    const validated = validateVelocityOverlayConfig(
      key,
      value,
      this.config.particleCapacity
    );
    if (
      validated.key === 'minSize' &&
      validated.value > this.config.maxSize
    ) {
      throw Object.assign(new RangeError(
        'VelocityOverlay minSize must be less than or equal to maxSize.'
      ), { code: 'velocity-size-order' });
    }
    if (
      validated.key === 'maxSize' &&
      validated.value < this.config.minSize
    ) {
      throw Object.assign(new RangeError(
        'VelocityOverlay maxSize must be greater than or equal to minSize.'
      ), { code: 'velocity-size-order' });
    }
    this.init();

    const cfg = this.config;
    const previousValue = cfg[validated.key];
    if (Object.is(validated.value, previousValue)) {
      if (
        validated.key === 'colormapId' &&
        this._getPendingColormapTextureDeletes().size > 0
      ) {
        this._reportDerivedRetirementFailures(
          'velocity-colormap-retirement',
          this._flushPendingColormapTextureDeletes(),
          'VelocityOverlay pending colormap retirement was incomplete.'
        );
      }
      return;
    }
    cfg[validated.key] = validated.value;
    this._configGeneration += 1;
    if (
      validated.key === 'trailResolution' ||
      validated.key === 'renderTargetByteBudget'
    ) {
      // The next render stages a correctly sized generation before retiring
      // the current one. Repeated slider input therefore coalesces to the final
      // requested resolution without synchronous GPU allocation churn.
    } else if (validated.key === 'colormapId') {
      try {
        this._updateColormap();
      } catch (error) {
        cfg[validated.key] = previousValue;
        throw error;
      }
      this._scheduleAllTrailClears();
    } else if (
      validated.key === 'spawnTableSize' ||
      validated.key === 'syncWithLOD'
    ) {
      this._invalidateAllViewGenerations({ spawnDirty: true });
    } else if (
      validated.key === 'particleCount' &&
      validated.value !== previousValue
    ) {
      if (validated.value === 0) {
        this._releaseAllRenderResources();
      } else {
        // A larger count can expose zero-filled tail slots in an existing
        // capacity. Reset the complete generation so every newly active slot
        // is initialized through the force-respawn simulation pass, and clear
        // trails so a density change is published atomically.
        this._invalidateAllViewGenerations({ spawnDirty: false });
      }
    } else if (
      validated.key === 'particleSize' ||
      validated.key === 'minSize' ||
      validated.key === 'maxSize' ||
      validated.key === 'intensity' ||
      validated.key === 'glowAmount' ||
      validated.key === 'coreSharpness' ||
      validated.key === 'cometStretch'
    ) {
      this._scheduleAllTrailClears();
    }
  }

  // ===========================================================================
  // OVERLAY LIFECYCLE
  // ===========================================================================

  _doInit() {
    const gl = this.gl;
    // A prior failed cleanup can retain exact handles for retry. Converge that
    // ownership before publishing another initialization attempt.
    this._releaseInitializationResources();

    try {
      // The simulation (transform feedback) and every render program, in one
      // batch: the fullscreen vertex shader is compiled once for five, and
      // the driver overlaps the work instead of finishing each in turn.
      [
        this._programUpdate,
        this._programRender,
        this._programFade,
        this._programThreshold,
        this._programBlur,
        this._programAnamorphic,
        this._programComposite,
      ] = createProgramBatch(gl, [
        {
          label: 'velocity simulation',
          vs: PARTICLE_UPDATE_VS,
          fs: PARTICLE_UPDATE_FS,
          varyings: ['v_position', 'v_velocity', 'v_age', 'v_cellIndex'],
        },
        { label: 'velocity particles', vs: PARTICLE_RENDER_VS, fs: PARTICLE_RENDER_FS },
        { label: 'velocity trail fade', vs: FULLSCREEN_VS, fs: TRAIL_FADE_FS },
        { label: 'velocity bloom threshold', vs: FULLSCREEN_VS, fs: THRESHOLD_FS },
        { label: 'velocity bloom blur', vs: FULLSCREEN_VS, fs: BLUR_FS },
        { label: 'velocity anamorphic blur', vs: FULLSCREEN_VS, fs: ANAMORPHIC_BLUR_FS },
        { label: 'velocity composite', vs: FULLSCREEN_VS, fs: COMPOSITE_FS },
      ]);

      this._cacheUniforms();

      this._transformFeedback = gl.createTransformFeedback();
      if (this._transformFeedback === null) {
        throw new InternalError('gpu-transform-feedback-creation',
          'VelocityOverlay could not allocate transform-feedback ownership.'
        );
      }

      this._updateColormap();
      this._createFullscreenGeometry();
      this._bindSamplers();
    } catch (error) {
      try {
        this._releaseInitializationResources();
      } catch (cleanupError) {
        throw Object.assign(new AggregateError(
          [error, cleanupError],
          'VelocityOverlay initialization and cleanup were incomplete.'
        ), { code: 'velocity-init-cleanup' });
      }
      throw error;
    }
  }

  _doUpdate(dt, ctx) {
    if (!ctx || typeof ctx !== 'object') {
      throw new ContractError('velocity-update-context', 'VelocityOverlay update context is required.');
    }
    requireNumber(dt, 'update delta', 0, Number.MAX_VALUE);
    if (this._contextLost) return;
    const viewId = requireViewId(ctx.viewId);
    const frameId = ctx.frameId;
    if (!Number.isSafeInteger(frameId) || frameId < 0) {
      throw Object.assign(new RangeError(
        'VelocityOverlay context frameId must be a non-negative safe integer.'
      ), { code: 'velocity-frame-id' });
    }
    const dim = requireDimensionLevel(ctx.dimensionLevel);
    // Reduced motion: the flow is a still picture (`stillFlowTrace`).
    const still = requireBoolean(ctx.reducedMotion, 'context reducedMotion');
    const field = this._activeFieldId && typeof ctx.layoutKey === 'string'
      ? this._fieldsById.get(this._activeFieldId)?.get(ctx.layoutKey)
      : null;

    if (!field) {
      // No field for this layout: nothing this view's table could draw.
      const dormantSpawn = this._spawnByView.get(viewId);
      if (dormantSpawn !== undefined) dormantSpawn.targetCount = 0;
      this._invalidateViewGeneration(viewId);
      this._disposeParticleState(viewId);
      this._disposeFBOs(viewId);
      return;
    }
    this.visible = true;

    // LOD-aware particle count
    let targetCount = this.config.particleCount;
    if (this.config.syncWithLOD) {
      if (typeof ctx.getLodLevel !== 'function') {
        throw new ContractError('velocity-context-method', 'VelocityOverlay context getLodLevel() is required.');
      }
      const lod = ctx.getLodLevel();
      if (!Number.isInteger(lod) || lod < -1) {
        throw Object.assign(new RangeError(
          'VelocityOverlay context LOD level must be an integer greater than or equal to -1.'
        ), { code: 'velocity-lod-level' });
      }
      if (lod >= 0) {
        // Coarseness is measured from full detail, not from zero: LOD level 0
        // is the coarsest level and the last level is full detail. The least is
        // a quarter: a flow that was asked for is always drawn, since where the
        // level is chosen by the page nothing would say why there is none.
        if (typeof ctx.getLodLevelCount !== 'function') {
          throw new ContractError('velocity-context-method',
            'VelocityOverlay context getLodLevelCount() is required.'
          );
        }
        const levelCount = ctx.getLodLevelCount();
        if (!Number.isInteger(levelCount) || levelCount < 1) {
          throw Object.assign(new RangeError(
            'VelocityOverlay context LOD level count must be a positive integer.'
          ), { code: 'velocity-lod-level-count' });
        }
        const stepsBelowFullDetail = levelCount - 1 - lod;
        const factor = stepsBelowFullDetail >= 3 ? 0.25 : stepsBelowFullDetail >= 1 ? 0.5 : 1.0;
        targetCount = Math.ceil(targetCount * factor);
      }
    }
    if (targetCount === 0) {
      // A particle count of 0.
      const idleSpawn = this._spawnByView.get(viewId);
      if (idleSpawn !== undefined) idleSpawn.targetCount = 0;
      this._disposeParticleState(viewId);
      this._disposeFBOs(viewId);
      return;
    }

    if (typeof ctx.getViewPositions !== 'function') {
      throw new ContractError('velocity-context-method', 'VelocityOverlay context getViewPositions() is required.');
    }
    // A view's positions carry exactly its dimension's components per cell.
    const positions = ctx.getViewPositions();
    if (
      !(positions instanceof Float32Array) ||
      positions.length !== field.cellCount * dim
    ) {
      throw new ContractError('velocity-positions',
        `VelocityOverlay positions for view "${viewId}" must be a Float32Array with exactly ${formatCountOf(dim, 'value')} for each field cell.`
      );
    }

    const posTexture = this._ensurePositionTexture(viewId, positions, dim);
    const spawnState = this._ensureSpawnTable(viewId, ctx, field.cellCount, positions, dim);
    // The particle count this view's table serves, read by
    // needsContinuousFrames.
    if (spawnState) spawnState.targetCount = targetCount;
    if (
      !spawnState?.ready ||
      spawnState.dirty ||
      !spawnState.textureInfo ||
      !spawnState.visibilityTextureInfo ||
      spawnState.tableSize <= 0
    ) {
      const existing = this._particleByView.get(viewId);
      if (spawnState?.ready && !spawnState.dirty) {
        // A published empty visibility generation cannot become useful without
        // another invalidation, so release both heavyweight particle storage
        // and the prior trail/bloom generation immediately.
        this._disposeParticleState(viewId);
        this._disposeFBOs(viewId);
      } else if (existing) {
        existing.activeParticleCount = 0;
        existing.forceRespawn = true;
      }
      return;
    }

    const particleState = this._ensureParticleState(viewId, targetCount);
    const identityChanged =
      particleState.fieldId !== this._activeFieldId ||
      particleState.layoutKey !== ctx.layoutKey ||
      particleState.positionsRef !== positions ||
      particleState.readyGeneration !== spawnState.generation;
    if (identityChanged) {
      particleState.fieldId = this._activeFieldId;
      particleState.layoutKey = ctx.layoutKey;
      particleState.positionsRef = positions;
      particleState.readyGeneration = spawnState.generation;
      particleState.forceRespawn = true;
      particleState.lastAdvancedFrameId = -1;
      particleState.lastCameraPosition = null;
      particleState.lastViewMatrix = null;
      particleState.cameraMotionAmount = 0;
      this._scheduleTrailClear(viewId);
    }
    if (
      !identityChanged &&
      particleState.activeParticleCount !== targetCount
    ) {
      particleState.forceRespawn = true;
      particleState.lastAdvancedFrameId = -1;
      particleState.lastCameraPosition = null;
      particleState.lastViewMatrix = null;
      particleState.cameraMotionAmount = 0;
      this._scheduleTrailClear(viewId);
    }
    particleState.activeParticleCount = targetCount;
    particleState.positionTexture = posTexture;
    if (particleState.still !== still) {
      // Between the moving flow and the still picture the camera history
      // starts over: the flow goes on from the picture without a smear.
      particleState.still = still;
      particleState.lastCameraPosition = null;
      particleState.lastViewMatrix = null;
      particleState.cameraMotionAmount = 0;
    }
    // A still picture is traced when it is drawn, and only when what it
    // shows changed (`_renderFlow`); nothing advances from frame to frame.
    if (still) return;
    this._updateCameraMotion(ctx, particleState, dt);
    this._simulate(
      dt,
      ctx,
      field,
      posTexture,
      spawnState,
      particleState
    );
  }

  _doRender(ctx) {
    if (!ctx || typeof ctx !== 'object') {
      throw new ContractError('velocity-render-context', 'VelocityOverlay render context is required.');
    }
    if (this._contextLost) return;
    const viewId = requireViewId(ctx.viewId);
    requireDimensionLevel(ctx.dimensionLevel);
    const field = this._activeFieldId && typeof ctx.layoutKey === 'string'
      ? this._fieldsById.get(this._activeFieldId)?.get(ctx.layoutKey)
      : null;
    const particleState = this._particleByView.get(viewId);
    const spawnState = this._spawnByView.get(viewId);
    if (
      !field ||
      !particleState ||
      particleState.activeParticleCount <= 0 ||
      particleState.readyGeneration !== spawnState?.generation ||
      !spawnState.ready ||
      spawnState.dirty ||
      spawnState.tableSize <= 0 ||
      !spawnState.textureInfo ||
      !spawnState.visibilityTextureInfo
    ) {
      return;
    }
    this._renderFlow(ctx, field, viewId, particleState, spawnState);
  }

  _getPendingColormapTextureDeletes() {
    if (!(this._pendingColormapTextureDeletes instanceof Set)) {
      this._pendingColormapTextureDeletes = new Set();
    }
    return this._pendingColormapTextureDeletes;
  }

  _flushPendingColormapTextureDeletes() {
    let failures = null;
    const pending = this._getPendingColormapTextureDeletes();
    for (const texture of pending) {
      try {
        deleteTextureTracked(this.gl, texture);
        pending.delete(texture);
      } catch (error) {
        // Instrumented WebGL wrappers can delete successfully and then throw.
        // Only retain the handle when liveness is still confirmed (or cannot
        // be determined), otherwise a retry could loop forever on a texture
        // whose WebGL ownership has already ended.
        if (typeof this.gl.isTexture === 'function') {
          try {
            if (this.gl.isTexture(texture) === false) {
              pending.delete(texture);
              continue;
            }
          } catch (inspectionError) {
            failures = appendFailure(
              failures,
              Object.assign(new AggregateError(
                [error, inspectionError],
                'VelocityOverlay colormap texture retirement state could not be determined.'
              ), { code: 'velocity-colormap-retirement-unknown' })
            );
            continue;
          }
        }
        failures = appendFailure(failures, error);
      }
    }
    return failures;
  }

  _releaseInitializationResources() {
    const gl = this.gl;
    let failures = null;

    if (this._transformFeedback) {
      try {
        gl.deleteTransformFeedback(this._transformFeedback);
        this._transformFeedback = null;
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    for (const name of VELOCITY_PROGRAM_KEYS) {
      const program = this[name];
      if (!program) continue;
      try {
        deleteProgramReleasingUse(gl, program);
        this[name] = null;
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    if (this._colormapTexture) {
      this._getPendingColormapTextureDeletes().add(
        this._colormapTexture
      );
      this._colormapTexture = null;
    }
    const colormapFailures =
      this._flushPendingColormapTextureDeletes();
    if (colormapFailures !== null) {
      for (const error of colormapFailures) {
        failures = appendFailure(failures, error);
      }
    }
    if (this._fullscreenVAO) {
      try {
        gl.deleteVertexArray(this._fullscreenVAO);
        this._fullscreenVAO = null;
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    if (this._fullscreenAttrib0Buffer) {
      try {
        gl.deleteBuffer(this._fullscreenAttrib0Buffer);
        this._fullscreenAttrib0Buffer = null;
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    for (const name of VELOCITY_UNIFORM_KEYS) this[name] = null;

    throwCollectedFailures(
      'velocity-init-resource-retirement',
      failures,
      'VelocityOverlay initialization-resource retirement was incomplete.'
    );
  }

  _doDispose() {
    this.enabled = false;
    this._disposePending = true;
    if (this.gl) cancelDeferredWebGLErrorChecks(this.gl, this);
    // Fence every scheduled spawn publication before releasing ownership.
    for (const state of this._spawnByView.values()) {
      state.version++;
      state.ready = false;
    }

    if (this._contextLost) {
      this._particleByView.clear();
      this._pendingParticleRetirements.clear();
      this._fboByView.clear();
      this._pendingFBORetirements.clear();
      this._fieldsById.clear();
      this._positionTexturePool.clear();
      this._positionsRefByView.clear();
      this._pendingDerivedTextureDeletes.clear();
      this._spawnByView.clear();
      this._residentParticleBytes = 0n;
      this._residentFBOBytes = 0n;
      this._transformFeedback = null;
      this._colormapTexture = null;
      this._getPendingColormapTextureDeletes().clear();
      this._fullscreenVAO = null;
      this._fullscreenAttrib0Buffer = null;
      for (const name of VELOCITY_PROGRAM_KEYS) this[name] = null;
      for (const name of VELOCITY_UNIFORM_KEYS) this[name] = null;
      this._activeFieldId = null;
      this._failureHandler = null;
      return;
    }

    let failures = null;
    const attempt = operation => {
      try {
        operation();
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    };

    for (const key of Array.from(this._particleByView.keys())) {
      attempt(() => this._disposeParticleState(key));
    }
    for (const key of Array.from(this._fboByView.keys())) {
      attempt(() => this._disposeFBOs(key));
    }
    attempt(() => this._flushPendingParticleRetirements());
    attempt(() => this._flushPendingFBORetirements());
    attempt(() => this._releaseInitializationResources());

    for (const perField of this._fieldsById.values()) {
      for (const entry of perField.values()) {
        if (!entry?.texture) continue;
        try {
          this._queueDerivedTextureDelete(
            entry,
            entry.components * 4
          );
          entry.texture = null;
        } catch (error) {
          failures = appendFailure(failures, error);
        }
      }
    }

    const positionEntries = new Set([
      ...this._positionTexturePool.values(),
      ...this._positionsRefByView.values(),
    ]);
    let positionOwnershipDetached = true;
    for (const entry of positionEntries) {
      if (entry?.textureInfo?.texture) {
        try {
          this._queueDerivedTextureDelete(
            entry.textureInfo,
            entry.textureInfo.components * 4
          );
        } catch (error) {
          positionOwnershipDetached = false;
          failures = appendFailure(failures, error);
        }
      }
    }
    if (positionOwnershipDetached) {
      this._positionTexturePool.clear();
      this._positionsRefByView.clear();
    }

    const notifications = notices;
    let spawnOwnershipDetached = true;
    for (const state of this._spawnByView.values()) {
      if (state.notificationId !== null) {
        const notificationId = state.notificationId;
        try {
          notifications.dismiss(notificationId);
          state.notificationId = null;
        } catch (error) {
          spawnOwnershipDetached = false;
          failures = appendFailure(failures, error);
        }
      }
      if (state.textureInfo?.texture) {
        try {
          this._queueDerivedTextureDelete(state.textureInfo, 4);
          state.textureInfo = null;
        } catch (error) {
          spawnOwnershipDetached = false;
          failures = appendFailure(failures, error);
        }
      } else {
        state.textureInfo = null;
      }
      if (state.visibilityTextureInfo?.texture) {
        try {
          this._queueDerivedTextureDelete(
            state.visibilityTextureInfo,
            1
          );
          state.visibilityTextureInfo = null;
        } catch (error) {
          spawnOwnershipDetached = false;
          failures = appendFailure(failures, error);
        }
      } else {
        state.visibilityTextureInfo = null;
      }
    }
    if (spawnOwnershipDetached) this._spawnByView.clear();
    const derivedFailures = this._flushPendingDerivedTextureDeletes();
    if (derivedFailures !== null) {
      for (const error of derivedFailures) {
        failures = appendFailure(failures, error);
      }
    }

    throwCollectedFailures(
      'velocity-disposal',
      failures,
      'VelocityOverlay disposal was incomplete.'
    );
    this._fieldsById.clear();
    this._activeFieldId = null;
    this._positionTexturePool.clear();
    this._positionsRefByView.clear();
    this._spawnByView.clear();
    this._failureHandler = null;
  }

  // ===========================================================================
  // PARTICLE BUFFER MANAGEMENT
  // ===========================================================================

  _createFullscreenGeometry() {
    const gl = this.gl;
    if (
      this._fullscreenVAO !== null ||
      this._fullscreenAttrib0Buffer !== null
    ) {
      throw new InternalError('velocity-fullscreen-twice',
        'VelocityOverlay fullscreen geometry is already initialized.'
      );
    }
    const previousVAO = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const previousArrayBuffer =
      gl.getParameter(gl.ARRAY_BUFFER_BINDING);

    const vao = gl.createVertexArray();
    if (vao === null) {
      throw new InternalError('gpu-vertex-array-creation',
        'VelocityOverlay could not allocate the fullscreen vertex array.'
      );
    }
    this._fullscreenVAO = vao;
    const buffer = gl.createBuffer();
    if (buffer === null) {
      throw new InternalError('gpu-buffer-creation',
        'VelocityOverlay could not allocate the fullscreen attribute-zero buffer.'
      );
    }
    this._fullscreenAttrib0Buffer = buffer;

    let setupFailure;
    try {
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([0, 1, 2, 3]),
        gl.STATIC_DRAW
      );
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0);
    } catch (error) {
      setupFailure = error;
    }

    let failures = setupFailure === undefined
      ? null
      : [setupFailure];
    for (const restore of [
      () => gl.bindVertexArray(previousVAO),
      () => gl.bindBuffer(gl.ARRAY_BUFFER, previousArrayBuffer),
    ]) {
      try {
        restore();
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    throwCollectedFailures(
      'velocity-fullscreen-geometry',
      failures,
      'VelocityOverlay fullscreen geometry setup or state restoration was incomplete.'
    );
  }

  _createParticleGeneration(capacity) {
    const gl = this.gl;
    requirePositiveSafeInteger(capacity, 'particle buffer capacity');
    const bufferSize = capacity * BYTES_PER_PARTICLE;
    if (!Number.isSafeInteger(bufferSize) || bufferSize <= 0) {
      throw Object.assign(new RangeError('VelocityOverlay particle buffer size is invalid.'), { code: 'velocity-particle-buffer' });
    }

    const previousVAO = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    const previousArrayBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    requireLiveContext(gl, 'VelocityOverlay particle allocation');
    const buffers = [null, null];
    const vaos = [null, null];
    const bufferBytes = [0n, 0n];
    const candidate = {
      activeParticleCount: 0,
      bufferBytes,
      buffers,
      bytes: 0n,
      cameraMotionAmount: 0,
      capacity,
      currentBuffer: 0,
      fieldId: null,
      layoutKey: null,
      forceRespawn: true,
      lastAdvancedFrameId: -1,
      lastCameraPosition: null,
      lastViewMatrix: null,
      positionsRef: null,
      // The view's position texture of the last update, which the still
      // picture's trace reads when it is drawn (`_renderFlow`).
      positionTexture: null,
      readyGeneration: -1,
      // Whether the flow is drawn as a still picture (reduced motion): set
      // by each update from the context.
      still: false,
      vaos,
    };
    let allocationFailure;
    try {
      for (let index = 0; index < 2; index++) {
        const buffer = gl.createBuffer();
        if (buffer === null) {
          throw new InternalError('gpu-buffer-creation',
            `VelocityOverlay could not allocate particle buffer ${index}.`
          );
        }
        buffers[index] = buffer;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        // WebGL zero-initializes sized allocations. The update shader's exact
        // force-respawn generation initializes every active particle on first use.
        gl.bufferData(gl.ARRAY_BUFFER, bufferSize, gl.DYNAMIC_COPY);
        bufferBytes[index] = BigInt(bufferSize);

        const vao = gl.createVertexArray();
        if (vao === null) {
          throw new InternalError('gpu-vertex-array-creation',
            `VelocityOverlay could not allocate particle vertex array ${index}.`
          );
        }
        vaos[index] = vao;
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(
          0, 3, gl.FLOAT, false, BYTES_PER_PARTICLE, 0
        );
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(
          1, 3, gl.FLOAT, false, BYTES_PER_PARTICLE, 12
        );
        gl.enableVertexAttribArray(2);
        gl.vertexAttribPointer(
          2, 1, gl.FLOAT, false, BYTES_PER_PARTICLE, 24
        );
        gl.enableVertexAttribArray(3);
        gl.vertexAttribIPointer(
          3, 1, gl.UNSIGNED_INT, BYTES_PER_PARTICLE, 28
        );
      }
      // Checked once the GPU has run it, for both buffers
      // (`_checkWritesLater`): nothing a frame waits on reads back.
      requireLiveContext(gl, 'VelocityOverlay particle buffer storage');
    } catch (error) {
      allocationFailure = error;
    }

    let failures = allocationFailure === undefined
      ? null
      : [allocationFailure];
    for (const restore of [
      () => gl.bindVertexArray(previousVAO),
      () => gl.bindBuffer(gl.ARRAY_BUFFER, previousArrayBuffer),
    ]) {
      try {
        restore();
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    if (allocationFailure !== undefined || failures !== null) {
      try {
        this._deleteParticleGeneration(candidate);
      } catch (error) {
        failures = appendFailure(failures, error);
        this._retainFailedParticleCandidate(candidate);
      }
      if (failures.length === 1) throw failures[0];
      throw Object.assign(new AggregateError(
        failures,
        'VelocityOverlay particle allocation and cleanup were incomplete.'
      ), { code: 'velocity-particles-cleanup' });
    }

    candidate.bytes = 2n * BigInt(bufferSize);
    this._checkWritesLater('The particles');
    return candidate;
  }

  _ensureParticleState(viewId, requestedCount) {
    const key = requireViewId(viewId);
    requirePositiveSafeInteger(requestedCount, 'active particle count');
    const existing = this._particleByView.get(key);
    if (existing?.capacity >= requestedCount) return existing;

    const capacity = nextParticleCapacity(
      requestedCount,
      this.config.particleCapacity
    );
    const candidate = this._createParticleGeneration(capacity);
    this._particleByView.set(key, candidate);
    this._residentParticleBytes += candidate.bytes;
    if (existing) {
      this._pendingParticleRetirements.add(existing);
      this._flushPendingParticleRetirements();
    }
    return candidate;
  }

  _deleteParticleGeneration(state) {
    const gl = this.gl;
    let failures = null;
    for (let index = 0; index < state.vaos.length; index++) {
      const vao = state.vaos[index];
      if (!vao) continue;
      try {
        gl.deleteVertexArray(vao);
        state.vaos[index] = null;
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    for (let index = 0; index < state.buffers.length; index++) {
      const buffer = state.buffers[index];
      if (!buffer) continue;
      try {
        gl.deleteBuffer(buffer);
        state.buffers[index] = null;
        if (Array.isArray(state.bufferBytes)) {
          state.bufferBytes[index] = 0n;
        }
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    throwCollectedFailures(
      'velocity-particle-retirement',
      failures,
      'VelocityOverlay particle generation retirement was incomplete.'
    );
  }

  _retainFailedParticleCandidate(state) {
    if (this._pendingParticleRetirements.has(state)) return;
    let bytes = 0n;
    if (Array.isArray(state.bufferBytes)) {
      for (let index = 0; index < state.buffers.length; index++) {
        if (state.buffers[index]) bytes += state.bufferBytes[index];
      }
    } else {
      bytes = state.bytes;
    }
    state.bytes = bytes;
    this._pendingParticleRetirements.add(state);
    this._residentParticleBytes += bytes;
  }

  _flushPendingParticleRetirements() {
    let failures = null;
    for (const state of this._pendingParticleRetirements) {
      try {
        this._deleteParticleGeneration(state);
        this._pendingParticleRetirements.delete(state);
        this._residentParticleBytes -= state.bytes;
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    throwCollectedFailures(
      'velocity-particle-retirement',
      failures,
      'VelocityOverlay pending particle retirement was incomplete.'
    );
  }

  _disposeParticleState(viewId) {
    const key = requireViewId(viewId);
    const state = this._particleByView.get(key);
    if (!state) return;
    this._particleByView.delete(key);
    this._pendingParticleRetirements.add(state);
    this._flushPendingParticleRetirements();
  }

  // ===========================================================================
  // GPU SIMULATION
  // ===========================================================================

  _simulate(dt, ctx, field, posTexture, spawnState, particleState) {
    if (particleState.lastAdvancedFrameId === ctx.frameId) return;
    this._advanceParticles(
      dt,
      ctx.time,
      field,
      posTexture,
      spawnState,
      particleState
    );
    particleState.lastAdvancedFrameId = ctx.frameId;
  }

  /**
   * One simulation step of every active particle (transform feedback): a
   * respawn when `particleState.forceRespawn` is set, else the advance by
   * `dt` at time `time` (the shader's seeds and turbulence read it).
   */
  _advanceParticles(dt, time, field, posTexture, spawnState, particleState) {
    const gl = this.gl;
    const readIdx = particleState.currentBuffer;
    const writeIdx = 1 - readIdx;

    // Bind textures
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, field.texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, posTexture.texture);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, spawnState.textureInfo.texture);

    // Set uniforms
    const u = this._uniformsUpdate;
    const frameScale = getVelocityFrameScale(
      dt,
      'particle simulation delta'
    );
    gl.useProgram(this._programUpdate);
    gl.uniform1f(u.u_dt, dt);
    gl.uniform1f(u.u_time, time);
    gl.uniform1f(u.u_speedMultiplier, this.config.speedMultiplier);
    gl.uniform1f(u.u_lifetime, this.config.lifetime);
    gl.uniform1f(
      u.u_dropChanceFast,
      normalizeVelocityDropChance(this.config.dropRate, frameScale)
    );
    gl.uniform1f(
      u.u_dropChanceSlow,
      normalizeVelocityDropChance(
        this.config.dropRate + this.config.dropRateBump,
        frameScale
      )
    );
    gl.uniform1f(u.u_turbulence, this.config.turbulence);
    gl.uniform1i(u.u_forceRespawn, particleState.forceRespawn ? 1 : 0);
    gl.uniform1f(
      u.u_velocityBlend,
      1 - Math.pow(0.75, frameScale)
    );
    setLinearLayoutUniform(gl, u.u_velocityLayout, field.plan);
    setLinearLayoutUniform(gl, u.u_positionLayout, posTexture.plan);
    setLinearLayoutUniform(gl, u.u_spawnTableLayout, spawnState.textureInfo.plan);
    gl.uniform1i(u.u_spawnTableSize, spawnState.tableSize);

    let transformFeedbackActive = false;
    let simulationFailure;
    try {
      // Run transform feedback. Every binding is inside the cleanup boundary
      // so a failed setup call cannot leak the previous particle generation.
      gl.bindVertexArray(particleState.vaos[readIdx]);
      gl.bindTransformFeedback(
        gl.TRANSFORM_FEEDBACK,
        this._transformFeedback
      );
      gl.bindBufferBase(
        gl.TRANSFORM_FEEDBACK_BUFFER,
        0,
        particleState.buffers[writeIdx]
      );
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      transformFeedbackActive = true;
      gl.drawArrays(gl.POINTS, 0, particleState.activeParticleCount);
      gl.endTransformFeedback();
      transformFeedbackActive = false;
    } catch (error) {
      simulationFailure = error;
    }

    let restorationFailures = null;
    if (transformFeedbackActive) {
      try {
        gl.endTransformFeedback();
      } catch (error) {
        restorationFailures = appendFailure(restorationFailures, error);
      }
    }
    try {
      gl.disable(gl.RASTERIZER_DISCARD);
    } catch (error) {
      restorationFailures = appendFailure(restorationFailures, error);
    }
    try {
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    } catch (error) {
      restorationFailures = appendFailure(restorationFailures, error);
    }
    try {
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    } catch (error) {
      restorationFailures = appendFailure(restorationFailures, error);
    }
    try {
      gl.bindVertexArray(null);
    } catch (error) {
      restorationFailures = appendFailure(restorationFailures, error);
    }

    if (simulationFailure !== undefined) {
      if (restorationFailures !== null) {
        throw Object.assign(new AggregateError(
          [simulationFailure, ...restorationFailures],
          'Velocity simulation failed and WebGL state restoration was incomplete.'
        ), { code: 'velocity-simulation-state-restore' });
      }
      throw simulationFailure;
    }
    if (restorationFailures?.length === 1) {
      throw restorationFailures[0];
    }
    if (restorationFailures !== null) {
      throw Object.assign(new AggregateError(
        restorationFailures,
        'Velocity simulation WebGL state restoration was incomplete.'
      ), { code: 'velocity-simulation-state-restore' });
    }

    particleState.currentBuffer = writeIdx;
    particleState.forceRespawn = false;
  }

  // ===========================================================================
  // RENDERING PIPELINE
  // ===========================================================================

  _renderFlow(ctx, field, viewId, particleState, spawnState) {
    const gl = this.gl;
    let flowFailure;
    let fbos = null;
    let writeIdx = -1;
    let picture = null;
    try {
      // Pane scissor coordinates are canvas-relative and must never leak into
      // pane-sized offscreen targets.
      gl.disable(gl.SCISSOR_TEST);
      gl.colorMask(true, true, true, true);
      gl.blendEquation(gl.FUNC_ADD);
      fbos = this._ensureFBOs(
        viewId,
        ctx.viewportWidth,
        ctx.viewportHeight,
        ctx.devicePixelRatio
      );
      // Under reduced motion the trail holds a still picture, traced again
      // only when what it shows changed (the camera, the table, the look).
      picture = particleState.still
        ? this._stillPictureOf(ctx, field, fbos, particleState, spawnState)
        : null;
      if (picture !== null && this._isStillPictureHeld(fbos, picture)) {
        // PASSES 1-4 are the held picture and its bloom.
        writeIdx = fbos.trailIdx;
      } else {
        writeIdx = 1 - fbos.trailIdx;
        if (picture !== null) {
          // PASSES 1 & 2: the still picture, traced at once into a cleared
          // trail (`stillFlowTrace`).
          this._clearTrailWriteTarget(fbos, writeIdx);
          this._traceStillFlow(
            ctx,
            field,
            fbos,
            writeIdx,
            particleState,
            spawnState
          );
        } else {
          // PASS 1: Chromatic fade previous frame (creates trail
          // persistence), or consume one coalesced history clear after an
          // appearance/generation transition without reallocating the
          // full-resolution targets.
          if (fbos.trailClearPending) {
            this._clearTrailWriteTarget(fbos, writeIdx);
          } else {
            this._passFade(fbos, writeIdx, particleState, ctx.deltaTime);
          }

          // PASS 2: Render particles to trail buffer
          this._passRenderParticles(
            ctx,
            field,
            fbos,
            writeIdx,
            particleState,
            spawnState,
            FULL_WEIGHT
          );
        }

        // PASS 3 & 4: Anamorphic Bloom (if enabled)
        if (fbos.bloomEnabled) {
          this._passBloom(fbos, writeIdx);
        }
      }

      // PASS 5: Final composite with HDR and color grading
      gl.bindFramebuffer(gl.FRAMEBUFFER, ctx.outputFramebuffer);
      gl.viewport(
        ctx.viewportX,
        ctx.viewportY,
        ctx.viewportWidth,
        ctx.viewportHeight
      );
      if (ctx.scissorEnabled) {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(
          ctx.viewportX,
          ctx.viewportY,
          ctx.viewportWidth,
          ctx.viewportHeight
        );
      } else {
        gl.disable(gl.SCISSOR_TEST);
      }
      this._passComposite(ctx, fbos, writeIdx, picture === null ? ctx.time : 0);
    } catch (error) {
      flowFailure = error;
    }

    const restorationFailures = this._restoreRenderFlowBaseline(ctx);

    if (flowFailure !== undefined) {
      if (restorationFailures !== null) {
        throw Object.assign(new AggregateError(
          [flowFailure, ...restorationFailures],
          'Velocity flow failed and WebGL state restoration was incomplete.'
        ), { code: 'velocity-flow-state-restore' });
      }
      throw flowFailure;
    }
    throwCollectedFailures(
      'velocity-flow-state-restore',
      restorationFailures,
      'Velocity flow WebGL state restoration was incomplete.'
    );
    fbos.trailIdx = writeIdx;
    fbos.trailClearPending = false;
    fbos.stillPicture = picture;
  }

  /**
   * What a still picture drawn now would show: the camera and the pane's
   * drawing inputs (`signature`), the field, the spawn table (its generation
   * and which of its fills), the particle count and the configuration. Equal
   * descriptions draw equal pictures (`stillFlowTrace`).
   */
  _stillPictureOf(ctx, field, fbos, particleState, spawnState) {
    const signature = new Float64Array(STILL_PICTURE_SIGNATURE_LENGTH);
    signature.set(ctx.mvpMatrix, 0);
    signature.set(ctx.viewMatrix, 16);
    signature.set(ctx.modelMatrix, 32);
    signature.set(ctx.cameraPosition, 48);
    signature[51] = ctx.viewportHeight;
    signature[52] = ctx.fov;
    signature[53] = ctx.sizeAttenuation;
    signature[54] = ctx.devicePixelRatio;
    signature[55] = ctx.fogDensity;
    signature[56] = ctx.fogNear;
    signature[57] = ctx.fogFar;
    signature[58] = fbos.rasterScale;
    signature[59] = fbos.width;
    signature[60] = fbos.height;
    return {
      configGeneration: this._configGeneration,
      count: particleState.activeParticleCount,
      field,
      generation: spawnState.generation,
      signature,
      tableEpoch: spawnState.tableEpoch,
    };
  }

  /** Whether the trail already holds `picture` (drawn, nothing cleared it). */
  _isStillPictureHeld(fbos, picture) {
    const held = fbos.stillPicture;
    if (
      held === null ||
      held === undefined ||
      fbos.trailClearPending ||
      held.configGeneration !== picture.configGeneration ||
      held.count !== picture.count ||
      held.field !== picture.field ||
      held.generation !== picture.generation ||
      held.tableEpoch !== picture.tableEpoch
    ) {
      return false;
    }
    for (let index = 0; index < STILL_PICTURE_SIGNATURE_LENGTH; index++) {
      if (!Object.is(held.signature[index], picture.signature[index])) return false;
    }
    return true;
  }

  /**
   * Whether a view's flow is a still picture already drawn for its current
   * table and particles: it asks for no frame (a camera move draws one
   * anyway, and traces the picture again for the new camera).
   */
  _holdsStillPicture(viewId, particles) {
    if (particles.still !== true) return false;
    const fbos = this._fboByView.get(viewId);
    const spawn = this._spawnByView.get(viewId);
    const held = fbos?.stillPicture;
    return (
      held !== null &&
      held !== undefined &&
      !fbos.trailClearPending &&
      spawn !== undefined &&
      spawn.ready === true &&
      !spawn.dirty &&
      !spawn.building &&
      particles.activeParticleCount > 0 &&
      particles.activeParticleCount === spawn.targetCount &&
      particles.readyGeneration === spawn.generation &&
      held.configGeneration === this._configGeneration &&
      held.count === particles.activeParticleCount &&
      held.generation === spawn.generation &&
      held.tableEpoch === spawn.tableEpoch
    );
  }

  /**
   * Trace the still picture into the cleared trail target `writeIdx`: each
   * step of `stillFlowTrace` advances the particles and draws them with its
   * weight.
   */
  _traceStillFlow(ctx, field, fbos, writeIdx, particleState, spawnState) {
    const posTexture = particleState.positionTexture;
    if (posTexture === null || typeof posTexture !== 'object') {
      throw new InternalError('velocity-still-flow-texture',
        'VelocityOverlay still flow requires the position texture of its update.'
      );
    }
    for (const step of stillFlowTrace(this.config)) {
      particleState.forceRespawn = step.forceRespawn;
      this._advanceParticles(
        step.dt,
        step.time,
        field,
        posTexture,
        spawnState,
        particleState
      );
      this._passRenderParticles(
        ctx,
        field,
        fbos,
        writeIdx,
        particleState,
        spawnState,
        step.weight
      );
    }
  }

  _clearTrailWriteTarget(fbos, writeIdx) {
    const gl = this.gl;
    gl.bindFramebuffer(
      gl.FRAMEBUFFER,
      fbos.trailFramebuffers[writeIdx]
    );
    gl.viewport(0, 0, fbos.width, fbos.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.clearBufferfv(gl.COLOR, 0, TRANSPARENT_BLACK);
  }

  _restoreRenderFlowBaseline(ctx) {
    const gl = this.gl;
    let failures = null;
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, ctx.outputFramebuffer);
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      gl.viewport(
        ctx.viewportX,
        ctx.viewportY,
        ctx.viewportWidth,
        ctx.viewportHeight
      );
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      if (ctx.scissorEnabled) {
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(
          ctx.viewportX,
          ctx.viewportY,
          ctx.viewportWidth,
          ctx.viewportHeight
        );
      } else {
        gl.disable(gl.SCISSOR_TEST);
      }
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      gl.bindVertexArray(null);
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      gl.depthMask(true);
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      gl.colorMask(true, true, true, true);
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      gl.enable(gl.BLEND);
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      gl.blendEquation(gl.FUNC_ADD);
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      gl.blendFuncSeparate(
        gl.SRC_ALPHA,
        gl.ONE_MINUS_SRC_ALPHA,
        gl.ONE,
        gl.ONE_MINUS_SRC_ALPHA
      );
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      gl.enable(gl.DEPTH_TEST);
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    return failures;
  }

  _passFade(fbos, writeIdx, particleState, dt) {
    const gl = this.gl;

    const readIdx = fbos.trailIdx;
    gl.bindFramebuffer(
      gl.FRAMEBUFFER,
      fbos.trailFramebuffers[writeIdx]
    );

    gl.viewport(0, 0, fbos.width, fbos.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    gl.useProgram(this._programFade);
    const frameScale = getVelocityFrameScale(dt, 'trail frame delta');
    const fadeAt60Hz = this._getEffectiveTrailFadeAt60Hz(
      particleState
    );
    const [fadeR, fadeG, fadeB, fadeAlpha] = trailChannelFades(
      fadeAt60Hz,
      this.config.chromaticFade
    );
    // Spatially uniform powers belong on the CPU. Evaluating these four
    // factors per fragment is prohibitive for full-resolution 4K trails.
    gl.uniform1f(this._uniformsFade.u_fadeR, Math.pow(fadeR, frameScale));
    gl.uniform1f(this._uniformsFade.u_fadeG, Math.pow(fadeG, frameScale));
    gl.uniform1f(this._uniformsFade.u_fadeB, Math.pow(fadeB, frameScale));
    gl.uniform1f(
      this._uniformsFade.u_fadeAlpha,
      Math.pow(fadeAlpha, frameScale)
    );
    gl.uniform1f(this._uniformsFade.u_frameScale, frameScale);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fbos.trail[readIdx]);
    gl.uniform1i(this._uniformsFade.u_previousFrame, 0);

    gl.bindVertexArray(this._fullscreenVAO);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  _passRenderParticles(
    ctx,
    field,
    fbos,
    writeIdx,
    particleState,
    spawnState,
    weight
  ) {
    const gl = this.gl;

    gl.bindFramebuffer(
      gl.FRAMEBUFFER,
      fbos.trailFramebuffers[writeIdx]
    );

    gl.viewport(0, 0, fbos.width, fbos.height);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE); // Additive blending

    gl.useProgram(this._programRender);
    const u = this._uniformsRender;

    // Matrices
    gl.uniformMatrix4fv(u.u_mvpMatrix, false, ctx.mvpMatrix);
    gl.uniformMatrix4fv(u.u_viewMatrix, false, ctx.viewMatrix);
    gl.uniformMatrix4fv(u.u_modelMatrix, false, ctx.modelMatrix);

    // Camera
    gl.uniform3fv(u.u_cameraPosition, ctx.cameraPosition);
    gl.uniform1f(u.u_viewportHeight, ctx.viewportHeight);
    gl.uniform1f(u.u_fov, ctx.fov);
    gl.uniform1f(u.u_sizeAttenuation, ctx.sizeAttenuation);
    gl.uniform1f(u.u_rasterScale, fbos.rasterScale);

    // Particle appearance
    gl.uniform1f(u.u_particleSize, this.config.particleSize);
    gl.uniform1f(u.u_minSize, this.config.minSize);
    gl.uniform1f(u.u_maxSize, this.config.maxSize);
    gl.uniform1f(u.u_pointPixelRatio, ctx.devicePixelRatio);
    gl.uniform1f(u.u_intensity, this.config.intensity);
    gl.uniform1f(u.u_glowAmount, this.config.glowAmount);
    gl.uniform1f(u.u_coreSharpness, this.config.coreSharpness);
    gl.uniform1f(u.u_cometStretch, this.config.cometStretch);
    gl.uniform4fv(u.u_weight, weight);

    // Velocity normalization
    gl.uniform1f(
      u.u_invMaxMagnitude,
      field.maxMagnitude === 0 ? 0 : 1.0 / field.maxMagnitude
    );

    // Visibility
    gl.uniform1i(u.u_useAlphaTex, 1);
    setLinearLayoutUniform(
      gl,
      u.u_alphaLayout,
      spawnState.visibilityTextureInfo.plan
    );

    // Fog
    writeFogUniforms(
      gl,
      u.u_fogNear,
      u.u_fogScale,
      ctx.fogDensity,
      ctx.fogNear,
      ctx.fogFar
    );

    // Bind textures
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(
      gl.TEXTURE_2D_ARRAY,
      spawnState.visibilityTextureInfo.texture
    );
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this._colormapTexture);

    // Draw particles
    gl.bindVertexArray(particleState.vaos[particleState.currentBuffer]);
    gl.drawArrays(
      gl.POINTS,
      0,
      particleState.activeParticleCount
    );
    gl.bindVertexArray(null);
  }

  /**
   * The glow: the trail's bright parts, blurred. Every length here is in CSS
   * pixels, handed to the shaders as a share of the pane (`stepX`, `stepY`),
   * so the glow is as wide on a 2× screen as on a 1× one, at any resolution of
   * the trail. The two targets take turns; `fbos.glowIdx` is the one that
   * holds the finished glow.
   */
  _passBloom(fbos, trailIdx) {
    const gl = this.gl;
    const step = this.config.bloomBlurSize * fbos.pixelRatio;
    const stepX = step / fbos.sourceViewportWidth;
    const stepY = step / fbos.sourceViewportHeight;

    // Extract bright areas with soft knee threshold
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.bloomFramebuffers[0]);
    gl.viewport(0, 0, fbos.bloomWidth, fbos.bloomHeight);
    gl.disable(gl.BLEND);

    gl.useProgram(this._programThreshold);
    gl.uniform1f(this._uniformsThreshold.u_threshold, this.config.bloomThreshold);
    gl.uniform1f(this._uniformsThreshold.u_softness, 0.1);
    gl.uniform1f(this._uniformsThreshold.u_knee, this.config.bloomKnee);
    gl.uniform1f(this._uniformsThreshold.u_taps, fbos.bloomTaps);
    gl.uniform2f(
      this._uniformsThreshold.u_texel,
      1 / fbos.bloomWidth,
      1 / fbos.bloomHeight
    );

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fbos.trail[trailIdx]);
    gl.uniform1i(this._uniformsThreshold.u_source, 0);

    gl.bindVertexArray(this._fullscreenVAO);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Horizontal blur
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.bloomFramebuffers[1]);

    gl.useProgram(this._programBlur);
    gl.uniform2f(this._uniformsBlur.u_blurStep, stepX, 0.0);

    gl.bindTexture(gl.TEXTURE_2D, fbos.bloom[0]);
    gl.uniform1i(this._uniformsBlur.u_source, 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Vertical blur
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.bloomFramebuffers[0]);

    gl.uniform2f(this._uniformsBlur.u_blurStep, 0.0, stepY);
    gl.bindTexture(gl.TEXTURE_2D, fbos.bloom[1]);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    fbos.glowIdx = 0;

    // Anamorphic pass for cinematic horizontal stretch
    if (this.config.anamorphicRatio > 1.0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.bloomFramebuffers[1]);

      gl.useProgram(this._programAnamorphic);
      gl.uniform1f(this._uniformsAnamorphic.u_anamorphicRatio, this.config.anamorphicRatio);
      gl.uniform2f(this._uniformsAnamorphic.u_blurStep, stepX * 0.5, stepY * 0.5);

      gl.bindTexture(gl.TEXTURE_2D, fbos.bloom[0]);
      gl.uniform1i(this._uniformsAnamorphic.u_source, 0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      fbos.glowIdx = 1;
    }

    gl.bindVertexArray(null);
  }

  _passComposite(ctx, fbos, trailIdx, time) {
    const gl = this.gl;

    gl.viewport(
      ctx.viewportX,
      ctx.viewportY,
      ctx.viewportWidth,
      ctx.viewportHeight
    );
    configureStraightAlphaBlending(gl);
    gl.depthMask(false);

    gl.useProgram(this._programComposite);
    const u = this._uniformsComposite;

    gl.uniform1f(u.u_opacity, this.config.opacity);
    gl.uniform1f(u.u_gamma, this.config.gamma);
    gl.uniform1f(
      u.u_bloomStrength,
      fbos.bloomEnabled ? this.config.bloomStrength : 0
    );
    gl.uniform1f(u.u_exposure, this.config.exposure);
    gl.uniform1f(u.u_contrast, this.config.contrast);
    gl.uniform1f(u.u_saturation, this.config.saturation);
    gl.uniform1f(u.u_time, time);

    // Advanced color grading
    gl.uniform1f(u.u_highlights, this.config.highlights);
    gl.uniform1f(u.u_shadows, this.config.shadows);
    gl.uniform3fv(u.u_colorTint, this.config.colorTint);

    // Cinematic effects
    gl.uniform1f(u.u_vignette, this.config.vignette);
    gl.uniform1f(u.u_filmGrain, this.config.filmGrain);
    // One grain a CSS pixel.
    gl.uniform2f(
      u.u_grainCells,
      ctx.viewportWidth / ctx.devicePixelRatio,
      ctx.viewportHeight / ctx.devicePixelRatio
    );
    gl.uniform1f(u.u_chromaticAberration, this.config.chromaticAberration);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, fbos.trail[trailIdx]);
    gl.uniform1i(u.u_trailTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(
      gl.TEXTURE_2D,
      fbos.bloomEnabled ? fbos.bloom[fbos.glowIdx] : null
    );
    gl.uniform1i(u.u_bloomTex, 1);

    gl.bindVertexArray(this._fullscreenVAO);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);

    gl.depthMask(true);
  }

  /**
   * Check what the overlay just wrote into new storage (a vector field, cell
   * positions, a spawn table, particle buffers, the colormap) once the GPU
   * has run it and every frame (`deferWebGLErrorCheck`): turning the overlay
   * on, or choosing another field, reads nothing back while the person waits,
   * since the read waits for every frame queued before it
   * (28_decisions_rendering_layers.md). A texture cannot be asked what it
   * holds, so an error no other check names is this write's: the overlay is
   * turned off and the person told why (`_failureHandler`), as when one of
   * its frames fails.
   *
   * @param {string} label - What was written, for the person.
   */
  _checkWritesLater(label) {
    const gl = this.gl;
    deferWebGLErrorCheck(gl, {
      label,
      owner: this,
      onError: error => {
        if (this.gl !== gl || this._disposePending) return;
        const failure = Object.assign(new Error(`${label} could not be held on the graphics card (${error.message})`, { cause: error }), { code: 'gpu-allocation-refused' });
        if (typeof this._failureHandler === 'function') this._failureHandler(failure);
        else queueMicrotask(() => { throw failure; });
      },
    });
  }

  // ===========================================================================
  // INTERNAL UTILITIES
  // ===========================================================================

  _getPackedTextureBytes(textureInfo, bytesPerPixel) {
    if (
      !textureInfo ||
      typeof textureInfo !== 'object' ||
      !textureInfo.texture ||
      !Number.isSafeInteger(textureInfo.plan?.texels) ||
      textureInfo.plan.texels <= 0 ||
      !Number.isSafeInteger(bytesPerPixel) ||
      bytesPerPixel <= 0
    ) {
      throw new InternalError('velocity-texture-ownership',
        'VelocityOverlay derived texture byte ownership is invalid.'
      );
    }
    return BigInt(textureInfo.plan.texels) * BigInt(bytesPerPixel);
  }

  _queueDerivedTextureDelete(textureInfo, bytesPerPixel) {
    const bytes = this._getPackedTextureBytes(
      textureInfo,
      bytesPerPixel
    );
    if (!this._pendingDerivedTextureDeletes.has(textureInfo.texture)) {
      this._pendingDerivedTextureDeletes.set(textureInfo.texture, bytes);
    }
  }

  _flushPendingDerivedTextureDeletes() {
    let failures = null;
    for (const texture of this._pendingDerivedTextureDeletes.keys()) {
      try {
        deleteTextureTracked(this.gl, texture);
        this._pendingDerivedTextureDeletes.delete(texture);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    return failures;
  }

  _reportDerivedRetirementFailures(code, failures, message) {
    if (failures === null) return;
    const diagnostic = failures.length === 1
      ? failures[0]
      : Object.assign(new AggregateError(failures, message), { code });
    // The replacement/visibility generation has already committed. Preserve
    // the retry queue as authoritative ownership and report cleanup separately
    // instead of making callers roll the published generation back.
    try {
      console.error(diagnostic);
    } catch {
      // Optional diagnostics cannot replace committed GPU resource state.
    }
  }

  _releaseDerivedViewTextures(fenceBuilds) {
    requireBoolean(fenceBuilds, 'derived texture build fence');
    let failures = null;
    const notifications = notices;
    const positionEntries = new Set([
      ...this._positionTexturePool.values(),
      ...this._positionsRefByView.values(),
    ]);
    let positionOwnershipDetached = true;
    for (const entry of positionEntries) {
      if (!entry?.textureInfo?.texture) continue;
      try {
        this._queueDerivedTextureDelete(
          entry.textureInfo,
          entry.textureInfo.components * 4
        );
      } catch (error) {
        positionOwnershipDetached = false;
        failures = appendFailure(failures, error);
      }
    }
    if (positionOwnershipDetached) {
      this._positionTexturePool.clear();
      this._positionsRefByView.clear();
    }

    for (const state of this._spawnByView.values()) {
      if (fenceBuilds) {
        state.version++;
        state.building = false;
        state.buildToken = null;
      }
      state.dirty = true;
      state.ready = false;
      state.generation = -1;
      state.tableSize = 0;

      if (state.notificationId !== null) {
        const notificationId = state.notificationId;
        try {
          notifications.dismiss(notificationId);
          state.notificationId = null;
        } catch (error) {
          failures = appendFailure(failures, error);
        }
      }

      const spawnTextureInfo = state.textureInfo;
      const visibilityTextureInfo = state.visibilityTextureInfo;
      if (spawnTextureInfo?.texture) {
        try {
          this._queueDerivedTextureDelete(spawnTextureInfo, 4);
          state.textureInfo = null;
        } catch (error) {
          failures = appendFailure(failures, error);
        }
      } else {
        state.textureInfo = null;
      }
      if (visibilityTextureInfo?.texture) {
        try {
          this._queueDerivedTextureDelete(
            visibilityTextureInfo,
            1
          );
          state.visibilityTextureInfo = null;
        } catch (error) {
          failures = appendFailure(failures, error);
        }
      } else {
        state.visibilityTextureInfo = null;
      }
    }

    const deletionFailures = this._flushPendingDerivedTextureDeletes();
    if (deletionFailures !== null) {
      for (const error of deletionFailures) {
        failures = appendFailure(failures, error);
      }
    }
    throwCollectedFailures(
      'velocity-view-texture-retirement',
      failures,
      'VelocityOverlay derived view-texture retirement was incomplete.'
    );
  }

  _releaseDisabledResources(fenceBuilds) {
    let failures = null;
    try {
      this._releaseAllRenderResources();
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      this._releaseDerivedViewTextures(fenceBuilds);
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    throwCollectedFailures(
      'velocity-disabled-resource-retirement',
      failures,
      'VelocityOverlay disabled-resource retirement was incomplete.'
    );
  }

  _invalidateActiveFieldLayout(layoutKey, cellCount) {
    const key = requireLayoutKey(layoutKey);
    requirePositiveSafeInteger(cellCount, 'active field cellCount');
    const viewIds = new Set();
    for (const [viewId, spawn] of this._spawnByView) {
      if (spawn.layoutKey !== key) continue;
      if (
        Number.isSafeInteger(spawn.cellCount) &&
        spawn.cellCount !== cellCount
      ) {
        spawn.dirty = true;
        spawn.version++;
        spawn.ready = false;
      }
      viewIds.add(viewId);
    }
    for (const [viewId, particle] of this._particleByView) {
      if (particle.layoutKey === key) viewIds.add(viewId);
    }

    let failures = null;
    for (const viewId of viewIds) {
      try {
        this._invalidateViewGeneration(viewId);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    throwCollectedFailures(
      'velocity-field-invalidation',
      failures,
      `VelocityOverlay layout "${key}" field publication invalidation was incomplete.`
    );
  }

  _invalidateViewGeneration(viewId) {
    const key = requireViewId(viewId);
    const particleState = this._particleByView.get(key);
    if (particleState) {
      particleState.activeParticleCount = 0;
      particleState.forceRespawn = true;
      particleState.readyGeneration = -1;
      particleState.lastAdvancedFrameId = -1;
      particleState.lastCameraPosition = null;
      particleState.lastViewMatrix = null;
      particleState.cameraMotionAmount = 0;
    }
    this._scheduleTrailClear(key);
  }

  _scheduleTrailClear(viewId) {
    const key = requireViewId(viewId);
    const fbos = this._fboByView.get(key);
    if (fbos) fbos.trailClearPending = true;
  }

  _scheduleAllTrailClears() {
    for (const fbos of this._fboByView.values()) {
      fbos.trailClearPending = true;
    }
  }

  _invalidateAllViewGenerations({ spawnDirty }) {
    requireBoolean(spawnDirty, 'spawnDirty');
    const viewIds = new Set([
      ...this._spawnByView.keys(),
      ...this._particleByView.keys(),
      ...this._fboByView.keys(),
    ]);
    for (const [key, spawn] of this._spawnByView) {
      if (spawnDirty) {
        spawn.dirty = true;
        spawn.version++;
        spawn.ready = false;
      }
      viewIds.add(key);
    }
    let failures = null;
    for (const key of viewIds) {
      try {
        this._invalidateViewGeneration(key);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    throwCollectedFailures(
      'velocity-view-invalidation',
      failures,
      'VelocityOverlay view-generation invalidation was incomplete.'
    );
  }

  _releaseAllRenderResources() {
    let failures = null;
    for (const key of Array.from(this._fboByView.keys())) {
      try {
        this._disposeFBOs(key);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    for (const key of Array.from(this._particleByView.keys())) {
      try {
        this._disposeParticleState(key);
      } catch (error) {
        failures = appendFailure(failures, error);
      }
    }
    try {
      this._flushPendingFBORetirements();
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    try {
      this._flushPendingParticleRetirements();
    } catch (error) {
      failures = appendFailure(failures, error);
    }
    throwCollectedFailures(
      'velocity-render-resource-release',
      failures,
      'VelocityOverlay render-resource release was incomplete.'
    );
  }

  _cacheUniforms() {
    const gl = this.gl;

    this._uniformsUpdate = {
      u_dt: gl.getUniformLocation(this._programUpdate, 'u_dt'),
      u_time: gl.getUniformLocation(this._programUpdate, 'u_time'),
      u_speedMultiplier: gl.getUniformLocation(this._programUpdate, 'u_speedMultiplier'),
      u_lifetime: gl.getUniformLocation(this._programUpdate, 'u_lifetime'),
      u_dropChanceFast: gl.getUniformLocation(
        this._programUpdate,
        'u_dropChanceFast'
      ),
      u_dropChanceSlow: gl.getUniformLocation(
        this._programUpdate,
        'u_dropChanceSlow'
      ),
      u_turbulence: gl.getUniformLocation(this._programUpdate, 'u_turbulence'),
      u_forceRespawn: gl.getUniformLocation(this._programUpdate, 'u_forceRespawn'),
      u_velocityBlend: gl.getUniformLocation(
        this._programUpdate,
        'u_velocityBlend'
      ),
      u_velocityTex: gl.getUniformLocation(this._programUpdate, 'u_velocityTex'),
      u_velocityLayout: gl.getUniformLocation(this._programUpdate, 'u_velocityLayout'),
      u_positionTex: gl.getUniformLocation(this._programUpdate, 'u_positionTex'),
      u_positionLayout: gl.getUniformLocation(this._programUpdate, 'u_positionLayout'),
      u_spawnTableTex: gl.getUniformLocation(this._programUpdate, 'u_spawnTableTex'),
      u_spawnTableLayout: gl.getUniformLocation(this._programUpdate, 'u_spawnTableLayout'),
      u_spawnTableSize: gl.getUniformLocation(this._programUpdate, 'u_spawnTableSize')
    };

    this._uniformsRender = {
      u_mvpMatrix: gl.getUniformLocation(this._programRender, 'u_mvpMatrix'),
      u_viewMatrix: gl.getUniformLocation(this._programRender, 'u_viewMatrix'),
      u_modelMatrix: gl.getUniformLocation(this._programRender, 'u_modelMatrix'),
      u_cameraPosition: gl.getUniformLocation(this._programRender, 'u_cameraPosition'),
      u_viewportHeight: gl.getUniformLocation(this._programRender, 'u_viewportHeight'),
      u_fov: gl.getUniformLocation(this._programRender, 'u_fov'),
      u_sizeAttenuation: gl.getUniformLocation(this._programRender, 'u_sizeAttenuation'),
      u_rasterScale: gl.getUniformLocation(this._programRender, 'u_rasterScale'),
      u_particleSize: gl.getUniformLocation(this._programRender, 'u_particleSize'),
      u_minSize: gl.getUniformLocation(this._programRender, 'u_minSize'),
      u_maxSize: gl.getUniformLocation(this._programRender, 'u_maxSize'),
      u_pointPixelRatio: gl.getUniformLocation(this._programRender, 'u_pointPixelRatio'),
      u_intensity: gl.getUniformLocation(this._programRender, 'u_intensity'),
      u_glowAmount: gl.getUniformLocation(this._programRender, 'u_glowAmount'),
      u_coreSharpness: gl.getUniformLocation(this._programRender, 'u_coreSharpness'),
      u_cometStretch: gl.getUniformLocation(this._programRender, 'u_cometStretch'),
      u_weight: gl.getUniformLocation(this._programRender, 'u_weight'),
      u_invMaxMagnitude: gl.getUniformLocation(this._programRender, 'u_invMaxMagnitude'),
      u_alphaTex: gl.getUniformLocation(this._programRender, 'u_alphaTex'),
      u_alphaLayout: gl.getUniformLocation(this._programRender, 'u_alphaLayout'),
      u_useAlphaTex: gl.getUniformLocation(this._programRender, 'u_useAlphaTex'),
      u_colormapTex: gl.getUniformLocation(this._programRender, 'u_colormapTex'),
      u_fogNear: gl.getUniformLocation(this._programRender, 'u_fogNear'),
      u_fogScale: gl.getUniformLocation(this._programRender, 'u_fogScale')
    };

    this._uniformsFade = {
      u_previousFrame: gl.getUniformLocation(this._programFade, 'u_previousFrame'),
      u_fadeR: gl.getUniformLocation(this._programFade, 'u_fadeR'),
      u_fadeG: gl.getUniformLocation(this._programFade, 'u_fadeG'),
      u_fadeB: gl.getUniformLocation(this._programFade, 'u_fadeB'),
      u_fadeAlpha: gl.getUniformLocation(this._programFade, 'u_fadeAlpha'),
      u_frameScale: gl.getUniformLocation(this._programFade, 'u_frameScale')
    };

    this._uniformsThreshold = {
      u_source: gl.getUniformLocation(this._programThreshold, 'u_source'),
      u_threshold: gl.getUniformLocation(this._programThreshold, 'u_threshold'),
      u_softness: gl.getUniformLocation(this._programThreshold, 'u_softness'),
      u_knee: gl.getUniformLocation(this._programThreshold, 'u_knee'),
      u_taps: gl.getUniformLocation(this._programThreshold, 'u_taps'),
      u_texel: gl.getUniformLocation(this._programThreshold, 'u_texel')
    };

    this._uniformsBlur = {
      u_source: gl.getUniformLocation(this._programBlur, 'u_source'),
      u_blurStep: gl.getUniformLocation(this._programBlur, 'u_blurStep')
    };

    this._uniformsAnamorphic = {
      u_source: gl.getUniformLocation(this._programAnamorphic, 'u_source'),
      u_anamorphicRatio: gl.getUniformLocation(this._programAnamorphic, 'u_anamorphicRatio'),
      u_blurStep: gl.getUniformLocation(this._programAnamorphic, 'u_blurStep')
    };

    this._uniformsComposite = {
      u_trailTex: gl.getUniformLocation(this._programComposite, 'u_trailTex'),
      u_bloomTex: gl.getUniformLocation(this._programComposite, 'u_bloomTex'),
      u_opacity: gl.getUniformLocation(this._programComposite, 'u_opacity'),
      u_gamma: gl.getUniformLocation(this._programComposite, 'u_gamma'),
      u_bloomStrength: gl.getUniformLocation(this._programComposite, 'u_bloomStrength'),
      u_exposure: gl.getUniformLocation(this._programComposite, 'u_exposure'),
      u_contrast: gl.getUniformLocation(this._programComposite, 'u_contrast'),
      u_saturation: gl.getUniformLocation(this._programComposite, 'u_saturation'),
      u_time: gl.getUniformLocation(this._programComposite, 'u_time'),
      u_vignette: gl.getUniformLocation(this._programComposite, 'u_vignette'),
      u_filmGrain: gl.getUniformLocation(this._programComposite, 'u_filmGrain'),
      u_grainCells: gl.getUniformLocation(this._programComposite, 'u_grainCells'),
      u_chromaticAberration: gl.getUniformLocation(this._programComposite, 'u_chromaticAberration'),
      u_colorTint: gl.getUniformLocation(this._programComposite, 'u_colorTint'),
      u_highlights: gl.getUniformLocation(this._programComposite, 'u_highlights'),
      u_shadows: gl.getUniformLocation(this._programComposite, 'u_shadows')
    };
  }

  _bindSamplers() {
    const gl = this.gl;
    const previousProgram = gl.getParameter(gl.CURRENT_PROGRAM);
    let setupFailure;
    try {
      gl.useProgram(this._programUpdate);
      gl.uniform1i(this._uniformsUpdate.u_velocityTex, 0);
      gl.uniform1i(this._uniformsUpdate.u_positionTex, 1);
      gl.uniform1i(this._uniformsUpdate.u_spawnTableTex, 2);

      gl.useProgram(this._programRender);
      gl.uniform1i(this._uniformsRender.u_alphaTex, 1);
      gl.uniform1i(this._uniformsRender.u_colormapTex, 3);
    } catch (error) {
      setupFailure = error;
    }
    let restorationFailure;
    try {
      gl.useProgram(previousProgram);
    } catch (error) {
      restorationFailure = error;
    }
    if (setupFailure !== undefined) {
      if (restorationFailure !== undefined) {
        throw Object.assign(new AggregateError(
          [setupFailure, restorationFailure],
          'VelocityOverlay sampler setup and program restoration were incomplete.'
        ), { code: 'velocity-sampler-restore' });
      }
      throw setupFailure;
    }
    if (restorationFailure !== undefined) throw restorationFailure;
  }

  /**
   * Detect camera motion by comparing current position/orientation with previous frame.
   * Camera history is owned by one exact view generation.
   */
  _updateCameraMotion(ctx, state, dt) {
    const camPos = ctx.cameraPosition;
    const viewMatrix = ctx.viewMatrix;
    const frameScale = getVelocityFrameScale(dt, 'camera-motion delta');

    let motion = 0;

    // Check camera position change
    if (state.lastCameraPosition) {
      const dx = camPos[0] - state.lastCameraPosition[0];
      const dy = camPos[1] - state.lastCameraPosition[1];
      const dz = camPos[2] - state.lastCameraPosition[2];
      const posDelta = Math.sqrt(dx * dx + dy * dy + dz * dz);

      // Normalize by camera distance for scale-independent motion detection
      motion = ctx.cameraDistance > 0
        ? posDelta / ctx.cameraDistance
        : posDelta;
    }

    // Check view matrix rotation change (use first row to detect rotation)
    if (state.lastViewMatrix) {
      let rotDelta = 0;
      for (let i = 0; i < 9; i++) {
        // Check 3x3 rotation part of view matrix
        const row = Math.floor(i / 3);
        const col = i % 3;
        const idx = col * 4 + row; // Column-major
        const diff = viewMatrix[idx] - state.lastViewMatrix[idx];
        rotDelta += diff * diff;
      }
      motion = Math.max(motion, Math.sqrt(rotDelta) * 0.5);
    }

    // Smooth the motion amount with temporal filtering
    const motionAt60Hz = frameScale > 0 ? motion / frameScale : 0;
    const targetMotion =
      motionAt60Hz > this.config.cameraMotionThreshold ? 1.0 : 0.0;
    const retention = Math.pow(0.7, frameScale);
    state.cameraMotionAmount =
      state.cameraMotionAmount * retention +
      targetMotion * (1 - retention);

    // Store current values for next frame comparison
    if (!state.lastCameraPosition) {
      state.lastCameraPosition = new Float32Array(3);
    }
    state.lastCameraPosition[0] = camPos[0];
    state.lastCameraPosition[1] = camPos[1];
    state.lastCameraPosition[2] = camPos[2];
    if (!state.lastViewMatrix) {
      state.lastViewMatrix = new Float32Array(16);
    }
    state.lastViewMatrix.set(viewMatrix);
  }

  /**
   * Calculate effective trail fade based on camera motion.
   * Returns a lower fade value (faster decay) when camera is moving.
   */
  _getEffectiveTrailFadeAt60Hz(state) {
    const baseFade = this.config.trailFade;
    const motionFade = this.config.cameraMotionFade;
    const motion = state.cameraMotionAmount;
    return baseFade * (1.0 - motion * (1.0 - motionFade));
  }

  _updateColormap() {
    const gl = this.gl;
    const colormap = getColormap(this.config.colormapId);
    const size = 256;
    const data = new Uint8Array(size * 3);

    for (let i = 0; i < size; i++) {
      const t = i / (size - 1);
      const rgb = colormap.sample(t);
      const base = i * 3;
      data[base] = Math.round(Math.max(0, Math.min(255, rgb[0] * 255)));
      data[base + 1] = Math.round(Math.max(0, Math.min(255, rgb[1] * 255)));
      data[base + 2] = Math.round(Math.max(0, Math.min(255, rgb[2] * 255)));
    }

    requireLiveContext(gl, 'VelocityOverlay colormap upload');
    const existing = this._colormapTexture;
    const previousBinding = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const previousAlignment = gl.getParameter(gl.UNPACK_ALIGNMENT);
    const previousPixelUnpackBuffer = gl.getParameter(
      gl.PIXEL_UNPACK_BUFFER_BINDING
    );
    const candidate = gl.createTexture();
    if (candidate === null) {
      throw new InternalError('gpu-texture-creation',
        'VelocityOverlay could not allocate its colormap texture.'
      );
    }
    const restoreBinding = previousBinding === existing
      ? candidate
      : previousBinding;

    try {
      gl.bindTexture(gl.TEXTURE_2D, candidate);
      // A typed-array upload is only legal when no pixel-unpack buffer owns
      // the source pointer overload.
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGB8,
        size,
        1,
        0,
        gl.RGB,
        gl.UNSIGNED_BYTE,
        data
      );
      requireLiveContext(gl, 'VelocityOverlay colormap upload');
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, previousAlignment);
      gl.bindBuffer(
        gl.PIXEL_UNPACK_BUFFER,
        previousPixelUnpackBuffer
      );
      gl.bindTexture(gl.TEXTURE_2D, restorableTexture(restoreBinding));
    } catch (error) {
      let cleanupFailures = null;
      for (const cleanup of [
        () => gl.pixelStorei(gl.UNPACK_ALIGNMENT, previousAlignment),
        () => gl.bindBuffer(
          gl.PIXEL_UNPACK_BUFFER,
          previousPixelUnpackBuffer
        ),
        () => gl.bindTexture(gl.TEXTURE_2D, restorableTexture(previousBinding)),
      ]) {
        try {
          cleanup();
        } catch (cleanupError) {
          cleanupFailures = appendFailure(
            cleanupFailures,
            cleanupError
          );
        }
      }
      this._getPendingColormapTextureDeletes().add(candidate);
      const deletionFailures =
        this._flushPendingColormapTextureDeletes();
      if (deletionFailures !== null) {
        for (const cleanupError of deletionFailures) {
          cleanupFailures = appendFailure(
            cleanupFailures,
            cleanupError
          );
        }
      }
      if (cleanupFailures !== null) {
        throw Object.assign(new AggregateError(
          [error, ...cleanupFailures],
          'VelocityOverlay colormap upload and cleanup were incomplete.'
        ), { code: 'velocity-colormap-cleanup' });
      }
      throw error;
    }

    this._colormapTexture = candidate;
    this._checkWritesLater('The colormap');
    if (existing !== null) {
      this._getPendingColormapTextureDeletes().add(existing);
      this._reportDerivedRetirementFailures(
        'velocity-colormap-retirement',
        this._flushPendingColormapTextureDeletes(),
        'VelocityOverlay replaced-colormap retirement was incomplete.'
      );
    }
  }

  /**
   * One float channel per embedding axis (R32F, RG32F or RGB32F); the
   * shader's `.rgb` read receives 0 for the axes a 1-D or 2-D view lacks.
   */
  _ensurePositionTexture(viewId, positions, dimension) {
    const key = requireViewId(viewId);
    const prev = this._positionsRefByView.get(key);
    this._prunePositionTextures();

    if (prev?.source === positions) {
      if (!prev.textureInfo) {
        throw new InternalError('velocity-texture-ownership',
          `VelocityOverlay position texture ownership is invalid for view "${key}".`
        );
      }
      return prev.textureInfo;
    }

    let entry = this._positionTexturePool.get(positions);
    if (!entry) {
      const textureInfo = createOrUpdatePackedFloatTexture(this.gl, {
        texture: null,
        data: positionsForGpu(positions, dimension),
        itemCount: positions.length / dimension,
        components: dimension
      });
      this._checkWritesLater('The vector field\'s cell positions');
      entry = { source: positions, textureInfo, refs: 0 };
      this._positionTexturePool.set(positions, entry);
    }
    this._positionsRefByView.set(key, entry);
    entry.refs++;
    if (prev) {
      this._reportDerivedRetirementFailures(
        'velocity-position-retirement',
        this._releasePositionTexture(prev),
        `VelocityOverlay view "${key}" replaced-position retirement was incomplete.`
      );
    }
    return entry.textureInfo;
  }

  _releasePositionTexture(entry) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      !(entry.source instanceof Float32Array) ||
      !Number.isSafeInteger(entry.refs) ||
      entry.refs <= 0
    ) {
      throw new InternalError('velocity-texture-ownership',
        'VelocityOverlay position texture reference ownership is invalid.'
      );
    }
    entry.refs--;
    if (entry.refs > 0 || (
      this._positionTexturePool.get(entry.source) === entry &&
      this._isPositionRetained(entry.source)
    )) {
      return this._flushPendingDerivedTextureDeletes();
    }

    if (this._positionTexturePool.get(entry.source) === entry) {
      this._positionTexturePool.delete(entry.source);
    }
    if (entry.textureInfo?.texture) {
      this._queueDerivedTextureDelete(
        entry.textureInfo,
        entry.textureInfo.components * 4
      );
    }
    return this._flushPendingDerivedTextureDeletes();
  }
  /**
   * Keep the position texture of a layout no view shows while `retained`
   * says the renderer still holds a geometry over the same positions.
   *
   * @param {(positions: Float32Array) => boolean} retained
   */
  setPositionRetention(retained) {
    if (typeof retained !== 'function') {
      throw new ContractError('velocity-position-retention', 'VelocityOverlay position retention must be a function.');
    }
    this._positionRetained = retained;
  }

  /** Whether the renderer still holds a geometry over `positions` (`setPositionRetention`). @private */
  _isPositionRetained(positions) {
    return this._positionRetained?.(positions) === true;
  }

  /** Delete the pooled textures no view uses whose geometry the renderer let go. @private */
  _prunePositionTextures() {
    for (const entry of [...this._positionTexturePool.values()]) {
      if (entry.refs !== 0 || this._isPositionRetained(entry.source)) continue;
      this._positionTexturePool.delete(entry.source);
      if (entry.textureInfo?.texture) {
        this._queueDerivedTextureDelete(entry.textureInfo, entry.textureInfo.components * 4);
      }
    }
  }
}

applyMixin(VelocityOverlay.prototype, VelocityRenderTargetMethods.prototype);
applyMixin(VelocityOverlay.prototype, VelocitySpawnTableMethods.prototype);
