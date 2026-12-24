/**
 * @fileoverview Strikingly beautiful 3D velocity flow visualization shaders.
 *
 * RENDERING ARCHITECTURE:
 * =======================
 * This implements a premium Windy.com-style visualization with:
 *
 * 1. 3D COMET PARTICLES - Velocity-aligned quads with head-to-tail gradients
 * 2. TEMPORAL PERSISTENCE - Chromatic frame fading for beautiful trail persistence
 * 3. MULTI-LAYER GLOW - Core + inner + outer + ambient glow layers
 * 4. ANAMORPHIC BLOOM - Cinematic horizontal-stretched bloom
 * 5. HDR COMPOSITING - Filmic tone mapping with advanced color grading
 *
 * The key insight: Trail beauty comes from temporal chromatic persistence,
 * particle beauty comes from velocity-aligned elongation and layered glow.
 *
 * PIPELINE:
 * 1. SIMULATION: Transform feedback advances particles with organic motion
 * 2. FADE: Chromatic multiply of previous frame (differential RGB decay)
 * 3. DRAW: Render velocity-aligned comet particles with layered glow
 * 4. BLOOM: Multi-pass anamorphic bloom for cinematic glow
 * 5. COMPOSITE: HDR tone mapping + color grading + film grain
 *
 * @module rendering/overlays/velocity/velocity-shaders
 */

// =============================================================================
// PASS 1: GPU PARTICLE SIMULATION (Transform Feedback)
// =============================================================================

/**
 * Vertex shader for GPU particle simulation with organic motion.
 * Each particle: position (vec3), velocity cache (vec3), age (float), cell index (uint)
 */
import { FOG_GLSL } from '../../shaders/fog-shaders.js';
import { LINEAR_TEXEL_GLSL } from '../../linear-texture.js';

/**
 * Below this vector length (render space) a particle is not drawn: its cell
 * shows no motion (`PARTICLE_RENDER_VS` discards it). A field whose every
 * vector is shorter shows nothing at all, which the loader says when it reads
 * one (`ensureVectorField`).
 */
export const VELOCITY_STILL_SPEED = 0.00001;

/**
 * The most energy a pass reads from the trail or the bloom. The trail
 * adds every particle drawn and keeps up to 0.995 of it a frame, so at the
 * dials' far ends (500K particles of size 30, intensity 1.5, glow 1, trail
 * persistence 0.995) a pixel's sum passes the half-float target's largest
 * value and becomes infinite, which turns NaN wherever it is multiplied by
 * zero or divided by itself. Every pass that reads the trail clamps it here
 * first; the tone curve is saturated far below (ACES is within 0.3 % of white
 * from 10), so a clamped pixel looks the same.
 */
export const TRAIL_ENERGY_CEILING = 1024;
const CEILING_GLSL = `vec4(${TRAIL_ENERGY_CEILING.toFixed(1)})`;

/**
 * The weights of a symmetric blur of `taps` taps a side (the center and
 * `taps - 1` on each side, one texel step apart) from one Gaussian of width
 * `sigma` taps, normalized so the center plus both sides sum to exactly one:
 * a blur pass neither adds nor removes light. Every blur here takes its
 * weights from this one definition, so no kernel drifts from a sum of one
 * (a hand-typed kernel summing to 1.0008 gains 0.08% a pass).
 *
 * @param {number} sigma - in taps
 * @param {number} taps - the center and one side
 * @returns {ReadonlyArray<number>}
 */
export function gaussianBlurWeights(sigma, taps) {
  if (!(sigma > 0) || !Number.isInteger(taps) || taps < 2) {
    throw Object.assign(new RangeError('A blur kernel needs a positive width and at least two taps.'), { code: 'blur-kernel' });
  }
  const raw = Array.from({ length: taps }, (_, i) => Math.exp(-(i * i) / (2 * sigma * sigma)));
  const total = raw[0] + 2 * raw.slice(1).reduce((sum, weight) => sum + weight, 0);
  return Object.freeze(raw.map(weight => weight / total));
}

/** The bloom's separable blur: 6 taps a side, σ = 1.25 taps. */
export const BLOOM_BLUR_WEIGHTS = gaussianBlurWeights(1.25, 6);
/** The anamorphic blur: 5 taps a side, σ = 1.8 taps, shared between its axes. */
export const ANAMORPHIC_BLUR_WEIGHTS = gaussianBlurWeights(1.8, 5);

/** A weight list as a GLSL `const float[]` (float32 literals; the sum stays one within float precision). */
function glslWeights(weights) {
  return `const float weights[${weights.length}] = float[${weights.length}](${weights.map(weight => Math.fround(weight).toPrecision(9)).join(', ')});`;
}

export const PARTICLE_UPDATE_VS = `#version 300 es
precision highp float;
precision highp int;

// Particle state
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_velocity;
layout(location = 2) in float a_age;
layout(location = 3) in uint a_cellIndex;

// Simulation parameters
uniform float u_dt;
uniform float u_time;
uniform float u_speedMultiplier;
uniform float u_lifetime;
uniform float u_dropChanceFast;
uniform float u_dropChanceSlow;
uniform float u_turbulence;
uniform bool u_forceRespawn;
uniform float u_velocityBlend;

// Per-cell linear textures (rendering/linear-texture.js), each with its
// layout: velocity field, cell positions (for spawning) and the spawn table
// (visibility-filtered indices).
uniform highp sampler2DArray u_velocityTex;
uniform ivec2 u_velocityLayout;
uniform highp sampler2DArray u_positionTex;
uniform ivec2 u_positionLayout;
uniform highp usampler2DArray u_spawnTableTex;
uniform ivec2 u_spawnTableLayout;
uniform int u_spawnTableSize;
${LINEAR_TEXEL_GLSL}

// Transform feedback outputs
out vec3 v_position;
out vec3 v_velocity;
out float v_age;
flat out uint v_cellIndex;

// High-quality PCG hash for randomness
uint pcgHash(uint x) {
  uint state = x * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float rand01(inout uint seed) {
  seed = pcgHash(seed);
  return float(seed) / 4294967296.0;
}

vec2 rand2(inout uint seed) {
  return vec2(rand01(seed), rand01(seed));
}

vec3 rand3(inout uint seed) {
  return vec3(rand01(seed), rand01(seed), rand01(seed));
}

// Simplex noise for organic turbulence
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0))
    + i.y + vec4(0.0, i1.y, i2.y, 1.0))
    + i.x + vec4(0.0, i1.x, i2.x, 1.0));

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

// Curl noise for divergence-free turbulence
vec3 curlNoise(vec3 p, float scale) {
  float eps = 0.0001;
  vec3 dx = vec3(eps, 0.0, 0.0);
  vec3 dy = vec3(0.0, eps, 0.0);
  vec3 dz = vec3(0.0, 0.0, eps);

  vec3 ps = p * scale;

  float x0 = snoise(ps + dy) - snoise(ps - dy);
  float x1 = snoise(ps + dz) - snoise(ps - dz);
  float y0 = snoise(ps + dz) - snoise(ps - dz);
  float y1 = snoise(ps + dx) - snoise(ps - dx);
  float z0 = snoise(ps + dx) - snoise(ps - dx);
  float z1 = snoise(ps + dy) - snoise(ps - dy);

  return vec3(x0 - x1, y0 - y1, z0 - z1) / (2.0 * eps);
}

uint sampleSpawnIndex(inout uint seed) {
  int size = u_spawnTableSize;
  if (size <= 0) return a_cellIndex;

  float r = rand01(seed);
  int flatIdx = clamp(int(floor(r * float(size))), 0, size - 1);
  return texelFetch(u_spawnTableTex, linearTexel(flatIdx, u_spawnTableLayout), 0).r;
}

vec3 fetchCellPosition(uint cellIndex) {
  return texelFetch(u_positionTex, linearTexel(int(cellIndex), u_positionLayout), 0).rgb;
}

vec3 fetchVelocity(uint cellIndex) {
  return texelFetch(u_velocityTex, linearTexel(int(cellIndex), u_velocityLayout), 0).rgb;
}

void main() {
  float dt = clamp(u_dt, 0.0, 0.05);
  float life = max(u_lifetime, 0.1);

  // Initialize random seed from vertex ID and time
  uint seed = uint(gl_VertexID) ^ pcgHash(uint(u_time * 10000.0));

  // Fetch current velocity
  vec3 velocity = fetchVelocity(a_cellIndex);
  float speed = length(velocity);

  // Windy.com-style: slow particles drop faster (creates visual density variation)
  float speedNorm = clamp(speed * 2.0, 0.0, 1.0);
  float dropChance = mix(
    u_dropChanceSlow,
    u_dropChanceFast,
    speedNorm
  );
  bool randomDrop = rand01(seed) < dropChance;

  // Age the particle
  float newAge = a_age + dt / life;
  bool expired = newAge >= 1.0;
  bool respawn = u_forceRespawn || expired || randomDrop;

  if (respawn) {
    // Respawn at a random visible cell
    uint newCell = sampleSpawnIndex(seed);
    vec3 newPos = fetchCellPosition(newCell);
    vec3 newVel = fetchVelocity(newCell);

    // Add tiny random offset to prevent clustering
    vec3 jitter = (rand3(seed) - 0.5) * 0.002;
    newPos += jitter;

    v_position = newPos;
    v_velocity = newVel;
    v_age = rand01(seed) * 0.1; // Stagger ages for natural look
    v_cellIndex = newCell;
  } else {
    // Add organic turbulence for more natural motion
    vec3 turbulenceOffset = vec3(0.0);
    if (u_turbulence > 0.0) {
      turbulenceOffset = curlNoise(a_position + u_time * 0.1, 3.0) * u_turbulence * 0.01;
    }

    // Advect along velocity field with smooth interpolation
    vec3 newPos = a_position + (velocity + turbulenceOffset) * dt * u_speedMultiplier;

    // The CPU normalizes this spatially uniform coefficient once per pane.
    vec3 newVel = mix(a_velocity, velocity, u_velocityBlend);

    v_position = newPos;
    v_velocity = newVel;
    v_age = newAge;
    v_cellIndex = a_cellIndex;
  }
}
`;

/**
 * Fragment shader for simulation pass (outputs discarded - transform feedback only)
 */
export const PARTICLE_UPDATE_FS = `#version 300 es
precision highp float;
out vec4 fragColor;
void main() {
  fragColor = vec4(0.0);
}
`;

// =============================================================================
// PASS 2: CHROMATIC TRAIL FADE (The Secret to Beautiful Trails!)
// =============================================================================

/**
 * Fullscreen quad vertex shader for post-processing passes
 */
export const FULLSCREEN_VS = `#version 300 es
precision highp float;

layout(location = 0) in float a_vertexId;

out vec2 v_uv;

void main() {
  // Generate the fullscreen quad from an explicitly owned attribute. Firefox
  // desktop OpenGL requires attribute zero to affect the active program rather
  // than merely being enabled on the bound vertex array.
  vec2 positions[4] = vec2[4](
    vec2(-1.0, -1.0),
    vec2( 1.0, -1.0),
    vec2(-1.0,  1.0),
    vec2( 1.0,  1.0)
  );
  vec2 pos = positions[int(a_vertexId)];
  v_uv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

/**
 * CHROMATIC trail fade - different decay rates per channel for beautiful persistence!
 * Red fades slowest, blue fades fastest - creates warm-to-cool trail gradient.
 *
 * The pass is deliberately non-energy-injecting: particle rendering is the
 * sole source term, while elapsed-time-normalized channel retention creates
 * the warm-to-cool history gradient.
 */
export const TRAIL_FADE_FS = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_previousFrame;
uniform float u_fadeR;
uniform float u_fadeG;
uniform float u_fadeB;
uniform float u_fadeAlpha;
uniform float u_frameScale; // elapsed 60 Hz frames

out vec4 fragColor;

void main() {
  // Clamped: a sum past the target's range is kept finite (TRAIL_ENERGY_CEILING).
  vec4 prev = min(texture(u_previousFrame, v_uv), ${CEILING_GLSL});

  // A zero-delta frame is an exact identity operation, including values below
  // the normal trail-retirement cutoff.
  if (u_frameScale <= 0.0) {
    fragColor = prev;
    return;
  }

  // Early out for very dark pixels
  if (prev.a < 0.001) {
    fragColor = vec4(0.0);
    return;
  }

  // The fade pass has no energy source: every channel is multiplied by an
  // elapsed-time-normalized factor in [0, 1]. New particle draws are the sole
  // source of trail/HDR energy, preventing self-amplifying history at maximum
  // persistence while preserving the chromatic differential.
  fragColor = vec4(
    prev.r * u_fadeR,
    prev.g * u_fadeG,
    prev.b * u_fadeB,
    prev.a * u_fadeAlpha
  );
}
`;

// =============================================================================
// PASS 3: 3D COMET PARTICLE RENDERING (Velocity-Aligned Beauty)
// =============================================================================

/**
 * Vertex shader for rendering particles as glowing point sprites.
 * High-quality soft particles with velocity-based sizing.
 *
 * Enhanced with:
 * - Better perspective size attenuation matching the main renderer
 * - Smoother fog integration
 * - Improved age-based effects
 */
export const PARTICLE_RENDER_VS = `#version 300 es
precision highp float;
precision highp int;

// Particle attributes (from simulation buffer)
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_velocity;
layout(location = 2) in float a_age;
layout(location = 3) in uint a_cellIndex;

// Transform matrices
uniform mat4 u_mvpMatrix;
uniform mat4 u_viewMatrix;
uniform mat4 u_modelMatrix;

// Camera and viewport
uniform vec3 u_cameraPosition;
uniform float u_viewportHeight;
uniform float u_fov;
uniform float u_sizeAttenuation;
uniform float u_rasterScale;

// Particle appearance, in CSS pixels; u_pointPixelRatio is the drawn pixels
// per CSS pixel, so a particle is as wide on a 2x screen as on a 1x one
// (the cells' rule, rendering/point-sprite.js).
uniform float u_particleSize;
uniform float u_minSize;
uniform float u_maxSize;
uniform float u_pointPixelRatio;
uniform float u_cometStretch; // Velocity-based elongation amount

// Velocity normalization
uniform float u_invMaxMagnitude;

// Visibility texture (a linear texture, rendering/linear-texture.js)
uniform highp usampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
${LINEAR_TEXEL_GLSL}

${FOG_GLSL}
// Outputs to fragment shader
out float v_age;
out float v_speedNorm;
out float v_alpha;
out float v_fogFactor;
out float v_depth;
out vec3 v_velocity;
out float v_pointSize;

float fetchAlpha(uint cellIndex) {
  if (!u_useAlphaTex) return 1.0;
  return float(texelFetch(u_alphaTex, linearTexel(int(cellIndex), u_alphaLayout), 0).r);
}

void main() {
  // Calculate visibility
  v_alpha = fetchAlpha(a_cellIndex);

  // Calculate speed for coloring
  float speed = length(a_velocity);
  v_speedNorm = clamp(speed * u_invMaxMagnitude, 0.0, 1.0);
  v_age = a_age;
  v_velocity = a_velocity;

  // Discard invisible or extremely slow particles
  if (v_alpha < 0.01 || speed < ${VELOCITY_STILL_SPEED.toFixed(5)}) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    gl_PointSize = 0.0;
    v_pointSize = 0.0;
    return;
  }

  // Transform to view space for depth calculations
  vec4 worldPos = u_modelMatrix * vec4(a_position, 1.0);
  vec4 viewPos = u_viewMatrix * worldPos;

  // Transform to clip space
  gl_Position = u_mvpMatrix * vec4(a_position, 1.0);

  // Calculate depth
  float eyeDepth = -viewPos.z;
  v_depth = eyeDepth;

  // === FOG: the one model every fogged layer shares (fog-shaders.js) ===
  v_fogFactor = fogTransmittance(length(viewPos.xyz));

  // === DYNAMIC PARTICLE SIZING ===

  // Speed factor: faster particles are larger
  float speedFactor = 0.5 + 0.7 * v_speedNorm;

  // Age-based effects with smooth curves
  // Particles shrink as they age
  float ageFade = 1.0 - smoothstep(0.5, 1.0, a_age) * 0.5;

  // Birth burst: particles start larger and quickly shrink to normal
  float birthPhase = 1.0 - smoothstep(0.0, 0.12, a_age);
  float birthBurst = 1.0 + birthPhase * birthPhase * 0.4;

  // Combine factors
  float baseSize = u_particleSize * speedFactor * ageFade * birthBurst;

  // === PERSPECTIVE SIZE ATTENUATION ===
  // This matches the main point renderer's size calculation
  float tanHalfFov = tan(u_fov * 0.5);
  float projectionFactor = u_viewportHeight / (2.0 * tanHalfFov);

  // Convert to world-space size
  float worldSize = baseSize * 0.012; // Slightly larger scale factor

  // Calculate perspective size (objects shrink with distance)
  float perspectiveSize = (worldSize * projectionFactor) / max(eyeDepth, 0.001);

  // Blend between fixed screen-space size and perspective size, in drawn
  // pixels: the fixed size at the pixel ratio, the perspective size already
  // follows the drawn viewport height.
  // u_sizeAttenuation: 0 = fixed size, 1 = full perspective
  float finalSize = mix(baseSize * u_pointPixelRatio, perspectiveSize, u_sizeAttenuation);

  // Apply depth-based size boost for far particles
  // This helps maintain visibility of distant particles
  float depthBoost = mix(1.3, 1.0, v_fogFactor);
  finalSize *= depthBoost;

  // === VELOCITY-BASED STRETCHING ===
  // Comet effect: particles stretch along velocity direction
  float stretchFactor = 1.0 + v_speedNorm * u_cometStretch;
  // Square root preserves visual area while stretching
  finalSize *= sqrt(stretchFactor);

  // Apply min/max constraints
  gl_PointSize = clamp(finalSize, u_minSize * u_pointPixelRatio, u_maxSize * u_pointPixelRatio) * u_rasterScale;
  v_pointSize = gl_PointSize;
}
`;

/**
 * Fragment shader for stunning particle sprites with multi-layer glow.
 * Creates beautiful soft particles with depth-aware coloring.
 *
 * Enhanced with:
 * - 6-layer glow system for silky smooth falloff
 * - Physically-inspired energy distribution
 * - Enhanced comet shape with natural tail gradient
 * - Better color handling for vibrant trails
 */
export const PARTICLE_RENDER_FS = `#version 300 es
precision highp float;

in float v_age;
in float v_speedNorm;
in float v_alpha;
in float v_fogFactor;
in float v_depth;
in vec3 v_velocity;
in float v_pointSize;

uniform sampler2D u_colormapTex;
uniform float u_intensity;
uniform float u_glowAmount;
uniform float u_coreSharpness;
uniform float u_cometStretch;
// What this draw contributes to the trail, per channel: 1 for a frame of the
// flow; for a step of a still picture, the trail fade the steps after it
// would have applied (VelocityOverlay stillFlowTrace).
uniform vec4 u_weight;

out vec4 fragColor;

// Soft exponential falloff for natural glow
float softGlow(float dist, float falloff) {
  return exp(-dist * dist * falloff);
}

// Smooth hermite for butter-smooth transitions
float smoothFalloff(float x, float edge0, float edge1) {
  float t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

void main() {
  if (v_alpha < 0.01) discard;

  // Distance from center of point sprite
  vec2 coord = gl_PointCoord * 2.0 - 1.0;

  // === VELOCITY-ALIGNED COMET SHAPE ===
  // More sophisticated velocity direction calculation
  vec3 velNorm = v_velocity;
  float velLen = length(velNorm);
  if (velLen > 0.0001) velNorm /= velLen;

  vec2 velDir2D = normalize(velNorm.xy + vec2(0.00001));
  float stretch = 1.0 + v_speedNorm * u_cometStretch * 1.5;

  // Transform to velocity-aligned space
  float alongVel = dot(coord, velDir2D);
  float perpVel = dot(coord, vec2(-velDir2D.y, velDir2D.x));

  // Enhanced comet shape with asymmetric falloff
  // Head is round, tail is elongated
  float tailStretch = 1.0 + max(0.0, -alongVel) * v_speedNorm * u_cometStretch * 0.8;
  vec2 cometCoord = vec2(
    alongVel / (stretch * tailStretch),
    perpVel * mix(stretch * 0.6, stretch * 0.4, max(0.0, -alongVel))
  );
  float dist = length(cometCoord);

  // Head-to-tail gradient with smooth falloff
  float headTail = smoothstep(-0.8, 0.6, alongVel);
  float tailFade = 1.0 - smoothstep(0.0, 1.5, -alongVel) * 0.6;

  // Discard outside with soft edge
  if (dist > 1.4) discard;

  // === PREMIUM 6-LAYER GLOW SYSTEM ===
  // Inspired by real light physics - energy drops off exponentially

  // Layer 1: Super-hot plasma core (very sharp, very bright)
  float coreSize = mix(0.12, 0.05, u_coreSharpness);
  float plasmaCore = 1.0 - smoothFalloff(dist, 0.0, coreSize);
  plasmaCore = plasmaCore * plasmaCore * plasmaCore; // Cubic for sharp falloff

  // Layer 2: Hot inner core (bright center)
  float hotCore = softGlow(dist, 12.0);

  // Layer 3: Inner bright glow
  float innerGlow = softGlow(dist, 5.0) * 0.8;

  // Layer 4: Medium energy glow
  float midGlow = softGlow(dist, 2.2) * 0.5;

  // Layer 5: Soft outer glow
  float outerGlow = softGlow(dist, 0.9) * 0.25;

  // Layer 6: Atmospheric halo (very soft, very wide)
  float halo = softGlow(dist, 0.35) * 0.12;

  // Combine layers with artistic weighting
  float coreEnergy = plasmaCore + hotCore;
  float glowEnergy = innerGlow + midGlow + outerGlow + halo;

  // Blend based on glow amount parameter
  float totalGlow = coreEnergy + glowEnergy * u_glowAmount;

  // Apply head-to-tail gradient for natural comet look
  totalGlow *= mix(0.25, 1.3, headTail) * tailFade;

  // Speed-based energy boost (faster = more energetic)
  totalGlow *= 0.7 + 0.5 * v_speedNorm;

  // === BEAUTIFUL VELOCITY-BASED COLORING ===
  vec3 baseColor = texture(u_colormapTex, vec2(v_speedNorm, 0.5)).rgb;

  // Vibrance boost - more saturated colors
  float luma = dot(baseColor, vec3(0.299, 0.587, 0.114));
  float vibrance = 1.6;
  vec3 vibrantColor = mix(vec3(luma), baseColor, vibrance);
  vibrantColor = clamp(vibrantColor, 0.0, 1.0);

  // === WHITE-HOT CORE EFFECT ===
  // Core glows white-hot, fading to colormap color at edges
  float coreWhiteness = (plasmaCore + hotCore * 0.5) * (0.6 + 0.5 * v_speedNorm);
  vec3 whiteHot = vec3(1.0, 0.98, 0.94); // Slightly warm white
  vec3 particleColor = mix(vibrantColor, whiteHot, coreWhiteness);

  // High-speed particles shift towards pure white
  particleColor = mix(particleColor, vec3(1.0), v_speedNorm * plasmaCore * 0.4);

  // === AGE-BASED COLOR EVOLUTION ===
  // Fresh particles are warm, old particles cool down
  float ageFactor = smoothstep(0.0, 1.0, v_age);

  // Brightness fades as particle ages
  float ageBrightness = 1.0 - smoothstep(0.4, 1.0, v_age) * 0.5;

  // Color temperature shifts cooler with age
  vec3 coolerColor = particleColor * vec3(0.88, 0.93, 1.08);
  particleColor = mix(particleColor, coolerColor, ageFactor * 0.4);

  // Slight desaturation with age
  float ageLuma = dot(particleColor, vec3(0.299, 0.587, 0.114));
  particleColor = mix(particleColor, vec3(ageLuma), ageFactor * 0.2);

  // === DEPTH-BASED ATMOSPHERIC EFFECTS ===
  // Fog affects both brightness and color temperature
  float depthBrightness = mix(0.35, 1.0, v_fogFactor);

  // Distant particles have slightly boosted intensity to remain visible
  float depthBoost = mix(1.4, 1.0, v_fogFactor);

  // === FINAL INTENSITY CALCULATION ===
  float intensity = totalGlow * u_intensity * v_alpha * ageBrightness * depthBrightness * depthBoost;

  // Soft HDR curve - prevents harsh clipping while allowing bright peaks
  intensity = intensity * (1.0 + intensity * 0.4);

  // Final output - premultiplied alpha for additive blending. Fog has already
  // dimmed the intensity with distance (depthBrightness above), which fades a
  // particle toward whatever is behind it; no fog color is mixed in.
  fragColor = vec4(particleColor * intensity, intensity) * u_weight;
}
`;

// =============================================================================
// PASS 4: ANAMORPHIC BLOOM (Cinematic Horizontal-Stretched Glow)
// =============================================================================

/**
 * Soft threshold extraction with luminance-preserving algorithm.
 *
 * One texel here covers `2 * u_taps` trail texels each way: `u_taps` ×
 * `u_taps` bilinear samples, each at the corner of four trail texels, are
 * their mean, so the glow of a trail is the same picture at every pixel ratio
 * (a texel of it is a fixed number of CSS pixels, velocity-overlay.js).
 */
export const THRESHOLD_FS = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_source;
uniform float u_threshold;
uniform float u_softness;
uniform float u_knee;
uniform float u_taps;
// This texel's width and height, as shares of the pane.
uniform vec2 u_texel;

out vec4 fragColor;

void main() {
  vec4 color = vec4(0.0);
  for (float y = 0.5; y < u_taps; y++) {
    for (float x = 0.5; x < u_taps; x++) {
      vec2 at = v_uv + (vec2(x, y) / u_taps - 0.5) * u_texel;
      // Clamped before any arithmetic (TRAIL_ENERGY_CEILING): the bloom is never infinite.
      color += min(texture(u_source, at), ${CEILING_GLSL});
    }
  }
  color /= u_taps * u_taps;

  // Calculate perceptual luminance
  float luma = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));

  // Soft knee threshold for natural-looking bloom
  float knee = u_threshold * u_knee;
  float soft = luma - u_threshold + knee;
  soft = clamp(soft * soft / (4.0 * knee + 0.00001), 0.0, 1.0);

  float contribution = max(soft, luma - u_threshold) / max(luma, 0.00001);
  contribution = clamp(contribution, 0.0, 1.0);

  // Preserve color while applying threshold
  fragColor = vec4(color.rgb * contribution, color.a * contribution);
}
`;

/**
 * High-quality separable Gaussian blur with configurable kernel
 */
export const BLUR_FS = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_source;
// From one tap to the next, as a share of the pane.
uniform vec2 u_blurStep;

out vec4 fragColor;

void main() {
  // 11-tap Gaussian (BLOOM_BLUR_WEIGHTS, gaussianBlurWeights): normalized to
  // one, no zero tap (a zero tap times an infinite texel is NaN).
  ${glslWeights(BLOOM_BLUR_WEIGHTS)}

  vec4 result = texture(u_source, v_uv) * weights[0];

  for (int i = 1; i < ${BLOOM_BLUR_WEIGHTS.length}; i++) {
    vec2 offsetI = u_blurStep * float(i);
    result += texture(u_source, v_uv + offsetI) * weights[i];
    result += texture(u_source, v_uv - offsetI) * weights[i];
  }

  fragColor = result;
}
`;

/**
 * Anamorphic blur - horizontal stretch for cinematic look
 */
export const ANAMORPHIC_BLUR_FS = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_source;
uniform float u_anamorphicRatio; // > 1.0 = more horizontal stretch
// From one tap to the next before the stretch, as a share of the pane.
uniform vec2 u_blurStep;

out vec4 fragColor;

void main() {
  // Anamorphic: stretch horizontally more than vertically
  vec2 offset = u_blurStep * vec2(u_anamorphicRatio, 1.0 / u_anamorphicRatio);

  // 9-tap Gaussian (ANAMORPHIC_BLUR_WEIGHTS, gaussianBlurWeights), split 0.7
  // horizontal / 0.3 vertical: the pass still sums to one.
  ${glslWeights(ANAMORPHIC_BLUR_WEIGHTS)}

  vec4 result = texture(u_source, v_uv) * weights[0];

  for (int i = 1; i < ${ANAMORPHIC_BLUR_WEIGHTS.length}; i++) {
    // Horizontal samples (more weight)
    vec2 offsetH = vec2(offset.x * float(i), 0.0);
    result += texture(u_source, v_uv + offsetH) * weights[i] * 0.7;
    result += texture(u_source, v_uv - offsetH) * weights[i] * 0.7;

    // Vertical samples (less weight for anamorphic look)
    vec2 offsetV = vec2(0.0, offset.y * float(i));
    result += texture(u_source, v_uv + offsetV) * weights[i] * 0.3;
    result += texture(u_source, v_uv - offsetV) * weights[i] * 0.3;
  }

  fragColor = result;
}
`;

// =============================================================================
// PASS 5: HDR COMPOSITE WITH CINEMATIC COLOR GRADING
// =============================================================================

/**
 * Final composite shader with premium HDR tone mapping and film-inspired color grading.
 * Includes vignette, film grain, and chromatic aberration options.
 *
 * Enhanced with:
 * - Smoother ACES tone mapping variant
 * - Better bloom integration
 * - Enhanced color grading pipeline
 * - Subtle lens effects for cinematic feel
 */
export const COMPOSITE_FS = `#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_trailTex;
uniform sampler2D u_bloomTex;
uniform float u_opacity;
uniform float u_gamma;
uniform float u_bloomStrength;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_time;

// Advanced options
uniform float u_vignette;
uniform float u_filmGrain;
// The pane's grains each way: its size in CSS pixels, so a grain is as large
// on a 2× screen as on a 1× one.
uniform vec2 u_grainCells;
uniform float u_chromaticAberration;
uniform vec3 u_colorTint; // RGB multiplier for color grading
uniform float u_highlights;
uniform float u_shadows;

out vec4 fragColor;

// Enhanced ACES Filmic Tone Mapping with better shadow detail preservation
vec3 ACESFilmEnhanced(vec3 x) {
  // More nuanced ACES approximation that preserves shadow detail
  float a = 2.51;
  float b = 0.03;
  float c = 2.43;
  float d = 0.59;
  float e = 0.14;
  vec3 result = (x * (a * x + b)) / (x * (c * x + d) + e);

  // Subtle shadow lift to prevent crushing blacks
  float shadowBoost = 0.02;
  result = result + shadowBoost * (1.0 - result) * (1.0 - result);

  return clamp(result, 0.0, 1.0);
}

// Hue-preserving tone mapping. The trail is an HDR sum of the particles'
// colors; mapped channel by channel, a saturated color's largest channels
// would reach white first and its smallest lag, so a purple flow (viridis's
// slow end: G near 0) would turn magenta before white and a teal one cyan.
// The luminance is mapped instead and the color scaled with it, keeping
// its hue; a color brighter than the display shows moves toward white along
// its own hue, as far as its brightest channel needs.
const vec3 TONE_LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 toneMapPreservingHue(vec3 color) {
  float lumIn = dot(color, TONE_LUMA);
  if (!(lumIn > 0.0)) return vec3(0.0);
  float lumOut = ACESFilmEnhanced(vec3(lumIn)).x;
  vec3 mapped = color * (lumOut / lumIn);
  float peak = max(mapped.r, max(mapped.g, mapped.b));
  if (peak > 1.0) {
    mapped = mix(mapped, vec3(lumOut), clamp((peak - 1.0) / max(peak - lumOut, 1e-6), 0.0, 1.0));
  }
  return mapped;
}

// Soft S-curve for contrast - more filmic than linear
vec3 softContrast(vec3 color, float amount) {
  // Centered at 0.5, uses smooth hermite interpolation
  vec3 t = clamp(color, 0.0, 1.0);
  vec3 curved = t * t * (3.0 - 2.0 * t); // Hermite curve
  return mix(color, mix(vec3(0.5), curved, 1.5), (amount - 1.0) * 0.5);
}

// High-quality hash for film grain
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Film grain with temporal stability
float filmGrainNoise(vec2 uv, float time) {
  // Slower time variation for more subtle grain
  float t = floor(time * 24.0) / 24.0; // 24fps-like grain refresh
  vec2 seed = floor(uv * u_grainCells) + t * 100.0;
  float noise = hash12(seed) * 2.0 - 1.0;
  // Softer Gaussian-like distribution
  noise = sign(noise) * pow(abs(noise), 0.6);
  return noise;
}

// Cinematic vignette with natural falloff
float vignetteEffect(vec2 uv, float strength) {
  vec2 center = uv - 0.5;
  float dist = length(center) * 1.2; // Adjusted for wider coverage
  // Smooth polynomial falloff
  float vig = 1.0 - dist * dist * strength * 1.5;
  return clamp(vig, 0.0, 1.0);
}

// Subtle lens glow at edges (anamorphic-style)
vec3 lensGlow(vec2 uv, vec3 color, float strength) {
  vec2 center = uv - 0.5;
  float dist = length(center);
  // Soft blue-ish edge glow
  vec3 glowColor = vec3(0.4, 0.6, 1.0);
  float glow = smoothstep(0.3, 0.8, dist) * strength * 0.15;
  float luma = dot(color, vec3(0.299, 0.587, 0.114));
  return color + glowColor * glow * luma;
}

void main() {
  vec2 uv = v_uv;

  // === CHROMATIC ABERRATION (Enhanced) ===
  vec4 trail, bloom;
  if (u_chromaticAberration > 0.0) {
    vec2 center = uv - 0.5;
    float dist = length(center);
    vec2 dir = normalize(center + 0.0001);

    // Non-linear aberration - stronger at edges
    float aberration = u_chromaticAberration * 0.008 * dist * dist;

    // Sample each channel with offset
    trail.r = texture(u_trailTex, uv + dir * aberration * 1.1).r;
    trail.g = texture(u_trailTex, uv).g;
    trail.b = texture(u_trailTex, uv - dir * aberration).b;
    trail.a = texture(u_trailTex, uv).a;

    // Bloom gets slightly more aberration for dreamy effect
    bloom.r = texture(u_bloomTex, uv + dir * aberration * 1.8).r;
    bloom.g = texture(u_bloomTex, uv).g;
    bloom.b = texture(u_bloomTex, uv - dir * aberration * 1.5).b;
    bloom.a = texture(u_bloomTex, uv).a;
  } else {
    trail = texture(u_trailTex, uv);
    bloom = texture(u_bloomTex, uv);
  }
  // Clamped before any arithmetic (TRAIL_ENERGY_CEILING): an infinite channel
  // would turn NaN in the tone curve and draw as a colored rim.
  trail = min(trail, ${CEILING_GLSL});
  bloom = min(bloom, ${CEILING_GLSL});

  // Early discard for empty pixels
  float totalAlpha = trail.a + bloom.a * u_bloomStrength;
  if (totalAlpha < 0.001) discard;

  // === BLOOM INTEGRATION ===
  // Soft blend bloom with additive + screen mix for natural look
  vec3 bloomColor = bloom.rgb * u_bloomStrength;
  vec3 color = trail.rgb;

  // Screen blend for bloom (prevents over-brightening). The screen term is
  // for display values: past 1 it is zero, where (1 - color) turned negative
  // and flipped the sign of the bloom per channel.
  vec3 screenBlend = 1.0 - (1.0 - min(color, vec3(1.0))) * (1.0 - bloomColor * 0.5);
  color = color + bloomColor * 0.7 + (screenBlend - min(color, vec3(1.0))) * 0.3;

  // === EXPOSURE ===
  color *= u_exposure;

  // === SHADOWS / HIGHLIGHTS (Improved) ===
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));

  // Smoother shadow/highlight masking
  float shadowMask = 1.0 - smoothstep(0.0, 0.4, luma);
  shadowMask = shadowMask * shadowMask; // Quadratic for softer blend
  float highlightMask = smoothstep(0.4, 0.9, luma);

  // Apply shadow/highlight adjustments
  vec3 shadowAdjust = color * u_shadows;
  vec3 highlightAdjust = color * u_highlights;
  color = mix(color, shadowAdjust, shadowMask * 0.4);
  color = mix(color, highlightAdjust, highlightMask * 0.25);

  // === TONE MAPPING (hue-preserving) ===
  color = toneMapPreservingHue(color);

  // === CONTRAST (Soft S-curve) ===
  // On display values: an S-curve clamps its input to [0, 1], so on HDR
  // values it pulled each channel past 1 toward 1.25 and bent the hue.
  color = softContrast(color, u_contrast);

  // === COLOR TINT ===
  color *= u_colorTint;

  // === SATURATION (with vibrance) ===
  luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  // Vibrance-style saturation - boosts less saturated colors more
  float sat = max(max(color.r, color.g), color.b) - min(min(color.r, color.g), color.b);
  float vibranceWeight = 1.0 - sat; // Less saturated = more boost
  float effectiveSat = mix(u_saturation, u_saturation * 1.2, vibranceWeight * 0.3);
  color = mix(vec3(luma), color, effectiveSat);

  // === GAMMA CORRECTION ===
  color = pow(max(color, 0.0), vec3(1.0 / u_gamma));

  // === LENS EFFECTS ===
  if (u_vignette > 0.0) {
    // Vignette
    color *= vignetteEffect(uv, u_vignette);

    // Subtle edge glow (anamorphic look)
    color = lensGlow(uv, color, u_vignette);
  }

  // === FILM GRAIN ===
  if (u_filmGrain > 0.0) {
    float grain = filmGrainNoise(uv, u_time) * u_filmGrain * 0.08;
    // Apply grain weighted by luminance (more visible in midtones)
    luma = dot(color, vec3(0.299, 0.587, 0.114));
    float grainMask = smoothstep(0.0, 0.3, luma) * (1.0 - smoothstep(0.7, 1.0, luma));
    color += grain * grainMask;
  }

  // === FINAL OUTPUT ===
  // Subtle highlight compression for smooth clipping
  color = color - max(vec3(0.0), color - 0.95) * 0.5;

  float alpha = clamp(totalAlpha * u_opacity, 0.0, 1.0);

  fragColor = vec4(clamp(color, 0.0, 1.0), alpha);
}
`;
