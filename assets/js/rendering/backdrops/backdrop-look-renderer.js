/**
 * The GL owner of the backdrop looks (`backdrop-looks.js`).
 *
 * LIFECYCLE
 * - `setLook(id)` starts the look's bake in idle slices: its programs compile
 *   in parallel (KHR_parallel_shader_compile where available), then one band
 *   of one cube face (or of the tile) is rendered offscreen per slice, so no
 *   slice hands the GPU more than a few milliseconds of work. Nothing is drawn
 *   until the bake has landed; the pane shows the look's surface color
 *   meanwhile, then the look fades in over `BACKDROP_LOOK_FADE_SECONDS` (at
 *   once under reduced motion).
 * - Only the family on screen keeps its bake: choosing another family, or a
 *   background that is not a look, releases the rest. The light and dark
 *   twins of a family share their bake, so switching between them is instant.
 * - Per pane, derived data bakes (Atelier's contact shadow, the data tints)
 *   re-run in idle slices only when the pane's positions, visibility or
 *   colors change; never on a camera move. New tints apply at once: a
 *   crossfade would redraw every pane for its duration.
 *
 * COST WHILE STILL
 * Zero: no frame callback, no timers. Ambient motion (star twinkle, mote
 * drift) is off by default; when enabled it asks the viewer for a frame
 * (`requestFrame`, `motionCause`) at most `BACKDROP_AMBIENT_MAX_HZ` times a
 * second, and never while the tab is hidden or the user prefers reduced
 * motion (a change of that setting takes effect at once). Such a frame is an
 * ambient one, which the viewer paces like every animation that never ends
 * (`rendering/ambient-frame-pacing.js`).
 *
 * DRAW CONTRACT
 * `draw()` is a pure function of (look state, `version`, the pane's camera,
 * viewport and geometry): it reads baked textures and uniforms, renders one
 * opaque full-pane triangle (plus the Abyss motes) into the bound target,
 * and restores the GL state it touched. `version` changes whenever a bake
 * lands or the look, its fade or its tints change. Figure export draws with
 * a pane's frozen state (`getExportState()`) through `p.frozen`, mapped onto
 * the figure's plot rectangle by `p.ndcTransform`.
 */

import { glStateOf } from '../gl-state-shadow.js';
import { gpuPointSizeMax, pointSpriteCap } from '../point-sprite.js';
import { BACKDROP_LOOK_PROGRAMS } from './backdrop-look-shaders.js';
import { SKY_CELLS, SKY_PLACES, skyAreaOf, skyCellsRead } from './sky-cells.js';
import { awaitWithSignal, onAbort } from '../../utils/abort.js';
import { InternalError } from '../../utils/errors.js';
import { inNextFrame, pageDrawsFrames } from '../../utils/next-frame.js';
import { onReducedMotionChange } from '../../utils/reduced-motion.js';
import {
  deleteFence,
  deleteProgramReleasingUse,
  deleteTextureTracked,
  enableParallelCompile,
  fenceHasPassed,
  linkIsSettled,
  placeFence,
  readLinkStatus,
  startLink,
} from '../gl-utils.js';
import {
  ATELIER_KEY_LIGHT,
  ATELIER_PAPER_GAP,
  BACKDROP_AMBIENT_MAX_HZ,
  BACKDROP_LOOK_FADE_SECONDS,
  BACKDROP_LOOKS,
  SHADOW_FADE_BAND,
  SHADOW_MAP_SIZE,
  extractDominantColors,
  isBackdropLook,
  shapeBackdropTint,
} from './backdrop-looks.js';

/** Texture units the looks bind; the scene's own passes use units 0..5. */
const UNIT_SKY = 9;
const UNIT_TILE = 10;
const UNIT_SHADOW = 11;

const IDENTITY_NDC = Object.freeze([1, 1, 0, 0]);

/** Work done in one idle slice before yielding back to the page. */
const SLICE_BUDGET_MS = 8;

/**
 * A job yields this while it waits on the GPU (a fence, a compile, a query):
 * the slice ends at once instead of polling, and the next one runs later.
 */
const WAIT = Symbol('wait');

/**
 * Each cube face and the tile are baked in scissored bands of at most this
 * many texels, so no band hands the GPU more than a slice of work: a 1024²
 * face is eight bands. Once a level has measured the GPU, bands shrink so
 * that each costs about `BAKE_BAND_GPU_BUDGET_MS` of GPU time; before that, a
 * band has the texels of a face of the first level (`BAKE_FIRST_SIZE`).
 */
const BAKE_BAND_TEXELS = 131072;

/**
 * Cube faces are 1024² RGBA8 (25 MB): one texel is about 0.09° of sky, finer
 * than a pixel of a 4K or DPR-2 pane, so skies stay sharp; fine structure
 * below that comes from per-fragment detail in the draw shaders.
 *
 * A sky is baked progressively: first at `BAKE_FIRST_SIZE` (64 times fewer
 * texels, so the look appears after a small fraction of the full work), then
 * at each doubling up to `CUBE_SIZE` while the GPU keeps up. The level just
 * baked measures the GPU (milliseconds per texel, from each band's fence);
 * the next level, four times the texels, is baked only when that rate says
 * it will land within `BAKE_REFINE_BUDGET_MS`, in bands of at most
 * `BAKE_BAND_GPU_BUDGET_MS` of GPU time each, so the frames drawn between
 * bands are not held behind one. Hardware reaches 1024² in a few hundred
 * milliseconds; a software rasterizer stops at the level it can refine
 * without stalling the scene, and a very slow one shows the first level.
 *
 * A still's sky is no choice of the GPU's speed, or two figures of one view
 * would differ by what else the machine did: it is `CUBE_SIZE`, of the cells
 * the still looks up (`bakeStill`).
 */
const CUBE_SIZE = 1024;
const BAKE_FIRST_SIZE = 128;
const BAKE_BAND_GPU_BUDGET_MS = 16;
const BAKE_MEASURING_BANDS = 3;
const BAKE_REFINE_BUDGET_MS = 2000;
const TILE_SIZE = 512;
/** The side of the target a still tells its lookups through, part by part (`readPlacesSeen`), in pixels. */
const SEEN_SIZE = 512;
const MOTE_COUNT = 3200;
/** The widest a mote near the camera is drawn (soft bokeh), in CSS pixels. */
const MOTE_SPRITE_MAX_CSS_PX = 64;

/**
 * Per family: which bake program and which draw program, and what else it
 * holds while it is on screen: the drifting motes' vertex buffer (`motes`),
 * each pane's contact shadow map (`shadow`). Everything a family holds is let
 * go with it.
 */
const FAMILY_PROGRAMS = Object.freeze({
  nebula: { bake: 'bake:nebula', draw: 'draw:nebula', seen: 'seen:nebula', cube: 'byte', tile: true },
  atelier: { bake: null, draw: 'draw:atelier', cube: null, tile: false, shadow: true },
  abyss: { bake: 'bake:abyss', draw: 'draw:abyss', seen: 'seen:abyss', cube: 'byte', tile: true, motes: true },
  aurora: { bake: 'bake:aurora', draw: 'draw:aurora', seen: 'seen:aurora', cube: 'byte', tile: true },
});

function halfFromFloat(value) {
  // IEEE 754 binary16, round-to-nearest; inputs here are 0..1.
  const f32 = halfFromFloat.f32 ??= new Float32Array(1);
  const u32 = halfFromFloat.u32 ??= new Uint32Array(f32.buffer);
  f32[0] = value;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  let exponent = ((x >>> 23) & 0xff) - 127 + 15;
  let mantissa = x & 0x7fffff;
  if (exponent <= 0) {
    if (exponent < -10) return sign;
    mantissa = (mantissa | 0x800000) >> (1 - exponent);
    return sign | ((mantissa + 0x1000) >> 13);
  }
  if (exponent >= 31) return sign | 0x7c00;
  const rounded = mantissa + 0x1000;
  if (rounded & 0x800000) {
    exponent += 1;
    if (exponent >= 31) return sign | 0x7c00;
    return sign | (exponent << 10);
  }
  return sign | (exponent << 10) | (rounded >> 13);
}

/**
 * Separable box blur of one channel, in place, `passes` times. Yields every
 * `BLUR_LINES_PER_UNIT` rows or columns, so even its first, unoptimized run
 * never holds a slice for long.
 */
const BLUR_LINES_PER_UNIT = 64;
function* boxBlur(field, size, radius, passes, scratch) {
  if (radius < 1) return;
  const window = radius * 2 + 1;
  for (let pass = 0; pass < passes; pass++) {
    // Rows.
    for (let y = 0; y < size; y++) {
      const row = y * size;
      let sum = 0;
      for (let x = -radius; x <= radius; x++) sum += field[row + Math.min(size - 1, Math.max(0, x))];
      for (let x = 0; x < size; x++) {
        scratch[row + x] = sum / window;
        const add = Math.min(size - 1, x + radius + 1);
        const remove = Math.max(0, x - radius);
        sum += field[row + add] - field[row + remove];
      }
      if ((y + 1) % BLUR_LINES_PER_UNIT === 0) yield;
    }
    // Columns.
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let y = -radius; y <= radius; y++) sum += scratch[Math.min(size - 1, Math.max(0, y)) * size + x];
      for (let y = 0; y < size; y++) {
        field[y * size + x] = sum / window;
        const add = Math.min(size - 1, y + radius + 1);
        const remove = Math.max(0, y - radius);
        sum += scratch[add * size + x] - scratch[remove * size + x];
      }
      if ((x + 1) % BLUR_LINES_PER_UNIT === 0) yield;
    }
  }
}

/**
 * The contact shadow's channels: the sharp shadow low cells cast and the
 * soft one high cells cast (both along the light), and the occlusion under
 * every cell (straight down). A cell is splatted onto the texels beside its
 * point (one texel on at most), then each channel is blurred by
 * `SHADOW_BLUR_PASSES` box passes of its radius: `share` of a unit, in
 * texels, and at least `least`.
 */
const SHADOW_CHANNELS = Object.freeze({
  sharp: Object.freeze({ share: 0.035, least: 1, cast: true }),
  soft: Object.freeze({ share: 0.11, least: 2, cast: true }),
  occlusion: Object.freeze({ share: 0.16, least: 3, cast: false }),
});
const SHADOW_BLUR_PASSES = 3;

/** A channel's blur radius on a map of `texelsPerUnit`. */
const shadowBlurRadius = (channel, texelsPerUnit) => Math.max(channel.least, Math.round(texelsPerUnit * channel.share));

/**
 * The half size of the contact shadow's square window, centred on the
 * stage, that holds every shadow the stage's cells make, short of the band
 * the draw fades out (`SHADOW_FADE_BAND`): on each axis, the farthest a
 * cell's point lies from the centre (its half-extent, and for a cast
 * channel the light's whole reach from the highest cell too), plus the
 * texels its splat and blur spread it by. The blur's radius is a whole
 * number of texels of the map the window makes, so the spread is bounded
 * by both of its cases (the least radius, and the share rounded up).
 *
 * @param {{extent: [number, number], reach: [number, number], size: number}} stage -
 *   the half-extents and the cast reach along the map's two axes, in data units
 * @returns {number}
 */
function shadowWindowHalf({ extent, reach, size }) {
  const room = (0.5 - SHADOW_FADE_BAND) * size;
  let half = 0;
  for (const channel of Object.values(SHADOW_CHANNELS)) {
    for (const axis of [0, 1]) {
      const far = extent[axis] + (channel.cast ? reach[axis] : 0);
      // Texels per unit the window can have: `far * scale + 1 + passes * radius` within `room`.
      const scale = Math.min(
        (room - 1 - SHADOW_BLUR_PASSES * channel.least) / far,
        (room - 1 - SHADOW_BLUR_PASSES * 0.5) / (far + SHADOW_BLUR_PASSES * channel.share),
      );
      half = Math.max(half, size / (2 * scale));
    }
  }
  return half;
}

/** A cheap content signature of a visibility array (positions + filter). */
function visibilitySignature(visibility) {
  if (!(visibility instanceof Uint8Array)) return 0;
  const words = new Uint32Array(visibility.buffer, visibility.byteOffset, visibility.byteLength >>> 2);
  let hash = 2166136261 ^ visibility.length;
  for (let i = 0; i < words.length; i++) {
    hash = Math.imul(hash ^ words[i], 16777619);
  }
  for (let i = words.length * 4; i < visibility.length; i++) {
    hash = Math.imul(hash ^ visibility[i], 16777619);
  }
  return hash >>> 0;
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {object} options
 * @param {() => void} options.invalidate - asks the viewer for one frame
 * @param {() => void} options.requestFrame - asks the viewer for a frame
 *   without changing the scene: the viewer reads `motionCause()`
 * @param {() => boolean} options.prefersReducedMotion
 * @param {(viewId: string) => null | {
 *   positions: Float32Array; dimension: number; colors: Uint8Array|null;
 *   visibility: Uint8Array|null; generation: number }} options.readViewSource
 * @param {(error: unknown) => void} [options.onBakeFailed] - told why the look
 *   cannot be drawn where nobody waits for it (`whenReady`): the panes keep
 *   its plain surface
 * @param {boolean} [options.stills] - it draws stills (figure export): each
 *   asks for the sky it needs (`bakeStill`) and none is baked beside that
 */
export function createBackdropLookRenderer(gl, { invalidate, requestFrame, prefersReducedMotion, readViewSource, onBakeFailed = () => {}, stills = false }) {
  const now = () => performance.now();
  const parallelCompile = enableParallelCompile(gl);
  const gpuPointMax = gpuPointSizeMax(gl);
  /** The motes' cap at `pixelRatio` drawn pixels per CSS pixel. */
  const moteCap = pixelRatio => pointSpriteCap(gpuPointMax, pixelRatio, MOTE_SPRITE_MAX_CSS_PX);

  let disposed = false;
  let activeId = null;
  let opacity = 0;
  let version = 1;
  let ambientEnabled = false;
  let ambientTimer = null;
  let ambientClock = 0;
  let ambientLastWall = 0;
  // A step of the ambient motion not drawn yet.
  let motionOwed = false;
  let textureBytes = 0;

  /** program key -> { program, shaders, ready, failed, uniforms: Map } */
  const programs = new Map();
  /** family -> { cube, tile, ready, job, stats } */
  const families = new Map();
  /** viewId -> per-pane derived state */
  const panes = new Map();

  // -------------------------------------------------------------------------
  // Idle-slice queue
  // -------------------------------------------------------------------------
  const jobs = [];
  const jobHistory = [];
  /** Stops the slice that is to come, or null while none is. @type {(() => void)|null} */
  let stopSlice = null;
  const sliceStats = { slices: 0, maxSliceMs: 0, totalMs: 0 };

  function sliceAfter(ms) {
    const timer = setTimeout(runSlice, ms);
    stopSlice = () => clearTimeout(timer);
  }

  function scheduleSlice() {
    if (stopSlice !== null || disposed) return;
    if (!pageDrawsFrames()) {
      // No frame to leave room for, and a browser gives such a page few idle moments and slow timers.
      stopSlice = inNextFrame(runSlice);
    } else if (typeof requestIdleCallback === 'function') {
      const idle = requestIdleCallback(runSlice, { timeout: 120 });
      stopSlice = () => cancelIdleCallback(idle);
    } else {
      sliceAfter(4);
    }
  }

  function cancelSlice() {
    stopSlice?.();
    stopSlice = null;
  }

  function runSlice() {
    stopSlice = null;
    if (disposed || jobs.length === 0) return;
    const start = now();
    let waiting = false;
    while (jobs.length > 0) {
      const job = jobs[0];
      const unitStart = now();
      let step;
      try {
        step = job.iterator.next();
      } catch (error) {
        // Still the first, unless its own failure let it go (`bakeFailed`).
        if (jobs[0] === job) jobs.shift();
        console.error(`[backdrop-looks] ${job.name} failed:`, error);
        continue;
      }
      const unitMs = now() - unitStart;
      job.cpuMs += unitMs;
      job.units += 1;
      if (unitMs > job.maxUnitMs) {
        job.maxUnitMs = unitMs;
        job.maxUnitStage = job.stage;
      }
      if (!step.done && step.value === WAIT) {
        waiting = true;
        break;
      }
      if (step.done) {
        jobs.shift();
        job.doneAt = now();
        jobHistory.push({
          name: job.name,
          units: job.units,
          cpuMs: +job.cpuMs.toFixed(2),
          maxUnitMs: +job.maxUnitMs.toFixed(2),
          maxUnitStage: job.maxUnitStage,
          wallMs: +(job.doneAt - job.startedAt).toFixed(1),
        });
        if (jobHistory.length > 40) jobHistory.shift();
      }
      if (now() - start >= SLICE_BUDGET_MS) break;
    }
    const spent = now() - start;
    sliceStats.slices += 1;
    sliceStats.totalMs += spent;
    sliceStats.maxSliceMs = Math.max(sliceStats.maxSliceMs, spent);
    if (jobs.length > 0) {
      if (waiting && pageDrawsFrames()) {
        // Let the GPU work: look again shortly, without spinning.
        sliceAfter(1);
      } else {
        scheduleSlice();
      }
    }
  }

  function enqueue(name, generatorFactory, priority = false) {
    // `stage` names the part of the job running, for the diagnostics;
    // `fence`, the fence it waits on, deleted when the job is cancelled.
    const job = { name, iterator: null, cpuMs: 0, units: 0, maxUnitMs: 0, maxUnitStage: null, stage: 'start', startedAt: now(), doneAt: null, cancelled: false, fence: null };
    job.iterator = generatorFactory(job);
    if (priority) jobs.unshift(job);
    else jobs.push(job);
    scheduleSlice();
    return job;
  }

  function cancelJob(job) {
    if (job === null || job === undefined) return;
    job.cancelled = true;
    deleteFence(gl, job.fence);
    job.fence = null;
    const index = jobs.indexOf(job);
    if (index >= 0) jobs.splice(index, 1);
  }

  // -------------------------------------------------------------------------
  // GL state helpers
  // -------------------------------------------------------------------------
  const triangleVao = gl.createVertexArray();
  const triangleBuffer = gl.createBuffer();
  gl.bindVertexArray(triangleVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, triangleBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  /**
   * The motes' seeds as a vertex buffer, held by the family that draws them
   * and deleted with its bakes (`releaseMotes`). The seeds are the same each
   * time they are made.
   */
  function createMotes() {
    const seeds = new Float32Array(MOTE_COUNT * 4);
    let s = 1234567;
    const random = () => {
      s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909);
      s ^= s >>> 16;
      return (s >>> 0) / 4294967296;
    };
    for (let i = 0; i < MOTE_COUNT; i++) {
      seeds[i * 4] = random() * 2 - 1;
      seeds[i * 4 + 1] = random() * 2 - 1;
      seeds[i * 4 + 2] = random() * 2 - 1;
      seeds[i * 4 + 3] = random();
    }
    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    textureBytes += seeds.byteLength;
    return { vao, buffer, bytes: seeds.byteLength };
  }

  function releaseMotes(state) {
    if (state.motes === null) return;
    gl.deleteVertexArray(state.motes.vao);
    gl.deleteBuffer(state.motes.buffer);
    textureBytes -= state.motes.bytes;
    state.motes = null;
  }

  // Bindings from the context; the rest from its state shadow
  // (`gl-state-shadow.js`): asking the context for them waits for every
  // queued command in Firefox and WebKit.
  const glState = glStateOf(gl);

  function saveState() {
    return {
      framebuffer: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
      viewport: glState.viewport,
      program: gl.getParameter(gl.CURRENT_PROGRAM),
      vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
      blend: glState.isEnabled(gl.BLEND),
      depth: glState.isEnabled(gl.DEPTH_TEST),
      scissor: glState.isEnabled(gl.SCISSOR_TEST),
      scissorBox: glState.scissorBox,
      cull: glState.isEnabled(gl.CULL_FACE),
      activeTexture: glState.activeTexture,
    };
  }

  function restoreState(state) {
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, state.framebuffer);
    gl.viewport(state.viewport[0], state.viewport[1], state.viewport[2], state.viewport[3]);
    gl.useProgram(state.program);
    gl.bindVertexArray(state.vao);
    (state.blend ? gl.enable : gl.disable).call(gl, gl.BLEND);
    (state.depth ? gl.enable : gl.disable).call(gl, gl.DEPTH_TEST);
    (state.scissor ? gl.enable : gl.disable).call(gl, gl.SCISSOR_TEST);
    gl.scissor(state.scissorBox[0], state.scissorBox[1], state.scissorBox[2], state.scissorBox[3]);
    (state.cull ? gl.enable : gl.disable).call(gl, gl.CULL_FACE);
    gl.activeTexture(state.activeTexture);
  }

  // -------------------------------------------------------------------------
  // Programs
  // -------------------------------------------------------------------------
  function startProgram(key) {
    let record = programs.get(key);
    if (record && !record.failed) return record;
    if (record) deleteProgram(record);
    const source = BACKDROP_LOOK_PROGRAMS[key];
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, source.vs);
    gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, source.fs);
    gl.compileShader(fs);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, key === 'draw:motes' ? 'a_seed' : 'a_corner');
    startLink(gl, program);
    record = { key, program, vs, fs, ready: false, failed: false, uniforms: new Map(), startedAt: now(), readyAt: 0 };
    programs.set(key, record);
    return record;
  }

  function deleteProgram(record) {
    deleteProgramReleasingUse(gl, record.program);
    gl.deleteShader(record.vs);
    gl.deleteShader(record.fs);
  }

  /** True once the program is settled (ready or failed); a program that failed is started again by the next bake that needs it. */
  function pollProgram(record) {
    if (record.ready || record.failed) return true;
    if (!linkIsSettled(gl, record.program)) return false;
    if (!readLinkStatus(gl, record.program)) {
      record.failed = true;
      console.error(
        `[backdrop-looks] ${record.key} failed to link:`,
        gl.getProgramInfoLog(record.program),
        gl.getShaderInfoLog(record.vs),
        gl.getShaderInfoLog(record.fs)
      );
      return true;
    }
    const count = gl.getProgramParameter(record.program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(record.program, i);
      const name = info.name.replace(/\[0\]$/, '');
      record.uniforms.set(name, gl.getUniformLocation(record.program, info.name));
    }
    record.ready = true;
    record.readyAt = now();
    return true;
  }

  function* awaitPrograms(keys) {
    const records = keys.map(startProgram);
    while (!records.every(pollProgram)) yield WAIT;
    return records;
  }

  // -------------------------------------------------------------------------
  // Family bakes
  // -------------------------------------------------------------------------
  function createTexture(target, unit) {
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, texture);
    return texture;
  }

  function familyState(family) {
    let state = families.get(family);
    if (!state) {
      state = {
        family,
        cube: null,
        cubeSize: 0,
        // The next level while it bakes; deleted with the family if cancelled.
        candidateCube: null,
        tile: null,
        ready: false,
        job: null,
        framebuffer: null,
        // The motes' vertex buffer, for a family that draws them (`createMotes`).
        motes: null,
        // Of a still's sky: the cells baked, by `sky-cells.js`, the stills that lack none (`stillKey`), and what the lookups are told through.
        cells: null,
        whole: null,
        seen: null,
        stats: null,
      };
      families.set(family, state);
    }
    return state;
  }

  /**
   * Estimate the GPU time of a band from its fence: the fence signaled
   * between the previous poll and this one, so the midpoint of that interval
   * (from the issue for the first poll). A band that signals at its first
   * poll on fast hardware is thereby counted as half the poll's wait, not as
   * the timer latency the wait was. A fence put in the band's place
   * (`fenceHasPassed`) passes no earlier, so the estimate only grows, and the
   * next band is cut smaller.
   */
  function* awaitFence(fence, issuedAt, job) {
    let previous = issuedAt;
    job.stage = 'band-wait';
    job.fence = fence;
    for (;;) {
      const passed = fenceHasPassed(gl, fence);
      const polled = now();
      if (passed) {
        deleteFence(gl, fence);
        job.fence = null;
        job.stage = 'bands';
        return (previous - issuedAt) + (polled - previous) / 2;
      }
      previous = polled;
      yield WAIT;
    }
  }

  /**
   * Bake areas of one texture (cube faces 0..5, or the tile where `face` is
   * -1) of `size` texels a side, in bands of at most `texelsPerBand()`, each
   * waited for before the next is issued. A band is of whole rows of an area,
   * and of several areas where they are small. Adds to `level` what the GPU
   * did, and tells `onBand` how many of the areas are whole. False when the
   * job was cancelled part way.
   */
  function* bakeAreas(state, bake, texture, size, areas, texelsPerBand, job, level, onBand = (_whole) => {}) {
    let area = 0;
    let row = 0;
    while (area < areas.length) {
      if (job.cancelled) return false;
      const most = texelsPerBand();
      const issuedAt = now();
      const saved = saveState();
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, state.framebuffer);
      gl.viewport(0, 0, size, size);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.SCISSOR_TEST);
      gl.useProgram(bake.program);
      gl.uniform1f(bake.uniforms.get('u_size'), size);
      gl.bindVertexArray(triangleVao);
      let texels = 0;
      while (area < areas.length) {
        const { face, x, y, width, height } = areas[area];
        const room = Math.floor((most - texels) / width);
        if (room < 1 && texels > 0) break;
        const rows = Math.max(1, Math.min(height - row, room));
        const target = face >= 0 ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + face : gl.TEXTURE_2D;
        gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, target, texture, 0);
        gl.scissor(x, y + row, width, rows);
        gl.uniform1i(bake.uniforms.get('u_face'), face);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        texels += width * rows;
        row += rows;
        if (row === height) {
          area += 1;
          row = 0;
        }
      }
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      if (texture === state.tile && area === areas.length) {
        gl.activeTexture(gl.TEXTURE0 + UNIT_TILE);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      const fence = placeFence(gl);
      restoreState(saved);
      level.issueMs += now() - issuedAt;
      const gpuMs = yield* awaitFence(fence, issuedAt, job);
      level.gpuMs += gpuMs;
      level.maxBandMs = Math.max(level.maxBandMs, gpuMs);
      bandRatesOf.get(level).push(gpuMs / texels);
      level.texels += texels;
      level.bands += 1;
      onBand(area);
    }
    return true;
  }

  /**
   * A face of the sky, or the tile (`face` -1), whole, in columns: a software
   * rasterizer shares a draw out among its threads by rows, so a band of few
   * rows, as one across the whole of a face is, is the work of one.
   */
  const wholeOf = (face, size) => Array.from({ length: size / BAKE_FIRST_SIZE }, (_, column) => (
    { face, x: column * BAKE_FIRST_SIZE, y: 0, width: BAKE_FIRST_SIZE, height: size }
  ));

  /** What the GPU does for one sky or tile of `size` texels a side. */
  function newLevel(size) {
    const level = { size, bands: 0, gpuMs: 0, maxBandMs: 0, issueMs: 0, texels: 0, wallMs: 0 };
    bandRatesOf.set(level, []);
    return level;
  }

  /**
   * A level's GPU time per texel: the median of its bands'. A band's fence
   * also waits for the work queued on the GPU before it (a frame the page
   * drew as the bake began, a software renderer's first draw with a new
   * program), which is not the band's cost; the median leaves such a band
   * out, and with bands that each pass alone it is their rate. Each band's
   * rate is kept beside the level's record (`bandRatesOf`), not in it.
   */
  const bandRatesOf = new WeakMap();
  function texelRateOf(level, bands = Infinity) {
    const rates = bandRatesOf.get(level).slice(0, bands).sort((a, b) => a - b);
    const middle = rates.length >> 1;
    return rates.length % 2 === 1 ? rates[middle] : (rates[middle - 1] + rates[middle]) / 2;
  }

  /** Texels per band so a band costs about the GPU budget at `rate` ms/texel. */
  function texelsPerBandAt(rate) {
    return rate === null ? BAKE_FIRST_SIZE ** 2 : Math.min(BAKE_BAND_TEXELS, BAKE_BAND_GPU_BUDGET_MS / rate);
  }

  /**
   * The same for a level nothing was measured before, by its first bands
   * alone. Small ones say less of the GPU's speed and more of how long a page
   * takes to look at a fence: measured by them, bands would shrink and shrink.
   */
  const texelsPerBandIn = level => texelsPerBandAt(level.bands < BAKE_MEASURING_BANDS ? null : texelRateOf(level, BAKE_MEASURING_BANDS));

  function createCube(size) {
    const cube = createTexture(gl.TEXTURE_CUBE_MAP, UNIT_SKY);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 1, gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return cube;
  }

  /** The periodic tile, whole, in bands at `rate`, or at its own where nothing has measured one. False when cancelled. */
  function* bakeTile(state, bake, rate, job) {
    const saved = saveState();
    state.tile = createTexture(gl.TEXTURE_2D, UNIT_TILE);
    gl.texStorage2D(gl.TEXTURE_2D, Math.log2(TILE_SIZE) + 1, gl.RGBA8, TILE_SIZE, TILE_SIZE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    restoreState(saved);
    yield;
    job.stage = 'bands';
    const level = newLevel(TILE_SIZE);
    const start = now();
    const perBand = () => (rate === null ? texelsPerBandIn(level) : texelsPerBandAt(rate));
    const done = yield* bakeAreas(state, bake, state.tile, TILE_SIZE, wholeOf(-1, TILE_SIZE), perBand, job, level);
    level.wallMs = now() - start;
    state.stats.tile = level;
    return done;
  }

  /**
   * Where on the sky the pixels of a still look, asked of its own draw shader
   * (`SKY_SEEN`, `backdrop-look-shaders.js`): 1 for each place of
   * `sky-cells.js`, over the still's every pixel and every lookup it makes.
   * The still is told part by part, each read back before the next.
   *
   * The pixels say themselves when none of them looks once more. Were that
   * all, a graphics card that answers wrongly would be asked for ever, so no
   * pixel is asked for more lookups than the sky has cells.
   */
  function* readPlacesSeen(state, record, look, p, { width, height }) {
    const places = new Uint8Array(6 * SKY_PLACES * SKY_PLACES);
    const pixels = new Uint32Array(SEEN_SIZE * SEEN_SIZE);
    const { frozen } = p;
    for (let lookup = 0, looked = true; looked; lookup++) {
      if (lookup === state.cells.length) throw new InternalError('backdrop-look-lookups', `The ${state.family} background looks at its sky without an end.`);
      looked = false;
      for (let y = 0; y < height; y += SEEN_SIZE) {
        for (let x = 0; x < width; x += SEEN_SIZE) {
          const columns = Math.min(SEEN_SIZE, width - x);
          const rows = Math.min(SEEN_SIZE, height - y);
          const saved = saveState();
          gl.bindFramebuffer(gl.FRAMEBUFFER, state.framebuffer);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, state.seen);
          gl.viewport(-x, -y, width, height);
          gl.disable(gl.BLEND);
          gl.disable(gl.DEPTH_TEST);
          gl.disable(gl.CULL_FACE);
          gl.disable(gl.SCISSOR_TEST);
          useLookProgram(record, look, p, { tints: frozen.tints, opacity: 1, clock: frozen.time, ambient: frozen.ambient });
          gl.uniform1i(record.uniforms.get('u_lookup'), lookup);
          gl.bindVertexArray(triangleVao);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          // A read the context refuses, as a lost one does, writes nothing: it shows no lookup, not those of the read before.
          pixels.fill(0);
          gl.readPixels(0, 0, columns, rows, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(pixels.buffer));
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, null);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
          restoreState(saved);
          // Neighbors mostly look at one place.
          let last = 0;
          for (let at = 0; at < columns * rows; at++) {
            if (pixels[at] === last) continue;
            last = pixels[at];
            if (last === 0) continue;
            places[last & 0xffffff] = 1;
            looked = true;
          }
          yield;
        }
      }
    }
    return places;
  }

  /**
   * What says where a still looks at the sky: its look, its size and its pane.
   * The look's frozen state, its ambient clock, tints and shadow, moves no
   * lookup (`skyAt`, `backdrop-look-shaders.js`).
   */
  const stillKey = (p, { width, height }) => JSON.stringify(
    [p.frozen.id, width, height, p], (name, value) => (value === p.frozen ? undefined : value)
  );

  /** Bake the cells of the sky a still looks up that no still before it has (`bakeStill`). False when cancelled. */
  function* bakeSkySeen(state, p, size, job) {
    const spec = FAMILY_PROGRAMS[state.family];
    job.stage = 'seen';
    const places = yield* readPlacesSeen(state, programs.get(spec.seen), BACKDROP_LOOKS[p.frozen.id], p, size);
    const missing = [...skyCellsRead(places).entries()].filter(([cell, read]) => read === 1 && state.cells[cell] === 0).map(([cell]) => cell);
    const areas = missing.map(cell => skyAreaOf(cell, CUBE_SIZE));
    job.stage = 'bands';
    const level = newLevel(CUBE_SIZE);
    let kept = 0;
    return yield* bakeAreas(state, programs.get(spec.bake), state.cube, CUBE_SIZE, areas, () => texelsPerBandIn(level), job, level, (whole) => {
      for (; kept < whole; kept++) state.cells[missing[kept]] = 1;
    });
  }

  function* bakeFamily(family, job) {
    const spec = FAMILY_PROGRAMS[family];
    const state = familyState(family);
    const stats = {
      family,
      startedAt: job.startedAt,
      programsReadyMs: 0,
      // One record per level baked: size, bands, GPU and issue time, texels.
      levels: [],
      cubeSize: 0,
      texelRateMs: null,
      readyMs: 0,
      wallMs: 0,
      cpuMs: 0,
      bytes: 0,
    };
    state.stats = stats;
    const keys = [spec.draw];
    if (spec.bake) keys.push(spec.bake);
    if (spec.seen && stills) keys.push(spec.seen);
    if (spec.motes) keys.push('draw:motes');
    job.stage = 'compile';
    const records = yield* awaitPrograms(keys);
    job.stage = 'allocate';
    stats.programsReadyMs = now() - job.startedAt;
    const failed = records.filter((record) => record.failed);
    if (failed.length > 0) {
      throw new InternalError('backdrop-look-program', `The background look's ${failed.map(record => record.key).join(', ')} did not link.`);
    }
    if (spec.motes) {
      state.motes ??= createMotes();
      stats.motesBytes = state.motes.bytes;
    }
    const tileBytes = Math.round(TILE_SIZE * TILE_SIZE * 4 * 4 / 3);
    if (spec.bake && stills) {
      // Of the sky only its room: each still bakes the cells it looks up.
      state.framebuffer ??= gl.createFramebuffer();
      const saved = saveState();
      state.cube = createCube(CUBE_SIZE);
      state.seen = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, state.seen);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, SEEN_SIZE, SEEN_SIZE);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      restoreState(saved);
      state.cells = new Uint8Array(6 * SKY_CELLS * SKY_CELLS);
      state.whole = new Set();
      state.cubeSize = CUBE_SIZE;
      stats.cubeSize = CUBE_SIZE;
      stats.bytes = CUBE_SIZE * CUBE_SIZE * 6 * 4 + SEEN_SIZE * SEEN_SIZE * 4 + tileBytes;
      textureBytes += stats.bytes;
      const done = yield* bakeTile(state, programs.get(spec.bake), null, job);
      if (!done) return;
    } else if (spec.bake) {
      const bake = programs.get(spec.bake);
      let rate = null;
      state.framebuffer ??= gl.createFramebuffer();

      // The first sky level: small enough to land soon everywhere, and the
      // measurement every later decision rests on.
      let size = BAKE_FIRST_SIZE;
      const saved = saveState();
      let candidate = createCube(size);
      state.candidateCube = candidate;
      restoreState(saved);
      yield;
      job.stage = 'bands';
      let level = newLevel(size);
      const levelStart = now();
      for (let face = 0; face < 6; face++) {
        const done = yield* bakeAreas(state, bake, candidate, size, wholeOf(face, size), () => texelsPerBandAt(rate), job, level);
        if (!done) return;
      }
      level.wallMs = now() - levelStart;
      stats.levels.push(level);
      rate = texelRateOf(level);
      stats.texelRateMs = rate;
      state.cube = candidate;
      state.candidateCube = null;
      state.cubeSize = size;
      stats.cubeSize = size;
      stats.bytes = size * size * 6 * 4 + tileBytes;
      textureBytes += stats.bytes;

      // The tile, banded by what the sky just measured.
      const tileDone = yield* bakeTile(state, bake, rate, job);
      if (!tileDone) return;

      // The look can show: the fade starts, the viewer draws one frame.
      stats.readyMs = now() - job.startedAt;
      state.ready = true;
      version += 1;
      invalidate();
      notifyReady();

      // Refine while the next level (four times the texels) is expected to
      // land within the budget at the rate the last one measured.
      while (size < CUBE_SIZE) {
        const next = size * 2;
        const predictedMs = rate * next * next * 6;
        if (predictedMs > BAKE_REFINE_BUDGET_MS) break;
        const savedNext = saveState();
        candidate = createCube(next);
        restoreState(savedNext);
        state.candidateCube = candidate;
        yield;
        level = newLevel(next);
        const start = now();
        let complete = true;
        for (let face = 0; face < 6 && complete; face++) {
          complete = yield* bakeAreas(state, bake, candidate, next, wholeOf(face, next), () => texelsPerBandAt(rate), job, level);
        }
        if (!complete) return;
        level.wallMs = now() - start;
        stats.levels.push(level);
        rate = texelRateOf(level);
        stats.texelRateMs = rate;
        // Swap between frames: the next frame samples the sharper sky.
        deleteTextureTracked(gl, state.cube);
        state.cube = candidate;
        state.candidateCube = null;
        textureBytes += next * next * 6 * 4 - size * size * 6 * 4;
        stats.bytes += next * next * 6 * 4 - size * size * 6 * 4;
        size = next;
        state.cubeSize = size;
        stats.cubeSize = size;
        version += 1;
        invalidate();
      }
      stats.wallMs = now() - job.startedAt;
      stats.cpuMs = job.cpuMs;
      state.job = null;
      notifyReady();
      return;
    }
    stats.wallMs = now() - job.startedAt;
    stats.cpuMs = job.cpuMs;
    state.ready = true;
    state.job = null;
    version += 1;
    invalidate();
    notifyReady();
  }

  function ensureFamily(family) {
    const state = familyState(family);
    if (state.ready || state.job !== null) return state;
    state.job = enqueue(`bake ${family}`, function* (job) {
      try {
        yield* bakeFamily(family, job);
      } catch (error) {
        bakeFailed(state, error);
        throw error;
      }
    }, true);
    return state;
  }

  /**
   * A bake failed. A look that shows already keeps the sky it has; any other
   * lets go of what it made, whoever waits for it is told (`whenReady`), else
   * the viewer (`onBakeFailed`), and the next one to ask for the look bakes it
   * again.
   */
  function bakeFailed(state, error) {
    if (state.ready) {
      state.job = null;
      releaseCandidate(state);
      notifyReady();
      return;
    }
    releaseFamily(state);
    if (readyWaiters.size === 0) onBakeFailed(error);
    for (const waiter of readyWaiters) waiter.reject(error);
    readyWaiters.clear();
  }

  /** The level being baked, not shown yet. */
  function releaseCandidate(state) {
    if (state.candidateCube) deleteTextureTracked(gl, state.candidateCube);
    state.candidateCube = null;
  }

  /** Everything a family holds: its baked textures and its motes. A bake still running is ended. */
  function releaseFamily(state) {
    cancelJob(state.job);
    state.job = null;
    if (state.cube || state.tile) textureBytes -= state.stats?.bytes ?? 0;
    if (state.cube) deleteTextureTracked(gl, state.cube);
    releaseCandidate(state);
    if (state.tile) deleteTextureTracked(gl, state.tile);
    if (state.framebuffer) gl.deleteFramebuffer(state.framebuffer);
    if (state.seen) gl.deleteRenderbuffer(state.seen);
    releaseMotes(state);
    state.cube = null;
    state.cubeSize = 0;
    state.cells = null;
    state.whole = null;
    state.seen = null;
    state.tile = null;
    state.framebuffer = null;
    state.ready = false;
  }

  /**
   * Release everything each family holds except `keep`'s (null: every
   * family's): its baked textures, its motes, and the panes' contact shadow
   * maps when `keep` draws none. Only the look on screen (and its twin, which
   * shares the bake) stays resident.
   */
  function evictFamiliesExcept(keep) {
    for (const [family, state] of families) {
      if (family !== keep) releaseFamily(state);
    }
    if (keep === null || !FAMILY_PROGRAMS[keep].shadow) releaseShadows();
  }

  const readyWaiters = new Set();
  function notifyReady() {
    for (const waiter of [...readyWaiters]) {
      if (waiter.check()) {
        readyWaiters.delete(waiter);
        waiter.resolve();
      }
    }
  }

  // -------------------------------------------------------------------------
  // Per-pane derived bakes: tints and the contact shadow
  // -------------------------------------------------------------------------
  function paneState(viewId) {
    let pane = panes.get(viewId);
    if (!pane) {
      pane = {
        generation: -1,
        tints: null,
        tintLook: null,
        tintJob: null,
        shadowKey: null,
        checkedKey: null,
        shadowJob: null,
        shadowTexture: null,
        shadowSpare: null,
        shadowPacked: null,
        shadowWindow: [0, 0, 1],
        shadowStats: null,
      };
      panes.set(viewId, pane);
    }
    return pane;
  }

  function lookTintsLinear(look) {
    return look.defaultTints.map((srgb) => shapeBackdropTint(srgb, 0.85));
  }

  function* computeTints(viewId, source, look, job) {
    const pane = paneState(viewId);
    let tints = lookTintsLinear(look);
    if (source !== null && source.colors instanceof Uint8Array && source.colors.length > 0) {
      const dominant = extractDominantColors(source.colors, source.visibility, 3, 65536);
      yield;
      if (job.cancelled) return;
      if (dominant.colors.length > 0) {
        const saturation = look.tone === 'dark' ? 0.8 : 0.6;
        tints = [0, 1, 2].map((i) => shapeBackdropTint(
          dominant.colors[Math.min(i, dominant.colors.length - 1)],
          saturation
        ));
      }
    }
    // Tints change at once: a crossfade would redraw every pane of the scene
    // for its whole duration.
    pane.tints = tints;
    pane.tintLook = look.id;
    pane.tintJob = null;
    notifyReady();
    version += 1;
    invalidate();
  }

  function currentTints(pane, look) {
    if (pane.tints === null || pane.tintLook !== look.id) return null;
    return pane.tints;
  }

  function* bakeShadow(viewId, source, geometry, planar, key, job) {
    const pane = paneState(viewId);
    const started = now();
    const size = SHADOW_MAP_SIZE;
    job.stage = 'shadow-allocate';
    const sharp = new Float32Array(size * size);
    const soft = new Float32Array(size * size);
    const ao = new Float32Array(size * size);
    const scratch = new Float32Array(size * size);
    const { positions, dimension, visibility } = source;
    const count = Math.floor(positions.length / dimension);
    // The floor (3-D) or the paper behind the data (planar).
    let centerU;
    let centerV;
    let half;
    let lightU;
    let lightV;
    let paperZ = 0;
    const heightRange = planar
      ? Math.max(geometry.extentZ * 2 + ATELIER_PAPER_GAP, ATELIER_PAPER_GAP)
      : Math.max(geometry.extentY * 2 + 0.12, 0.12);
    if (planar) {
      // Toward the light: up-left and toward the viewer, so the data's
      // shadow falls down-right on the paper.
      const paperLight = [-0.45, 0.55, 0.70];
      lightU = -paperLight[0] / paperLight[2];
      lightV = -paperLight[1] / paperLight[2];
      paperZ = geometry.stageZ - geometry.extentZ - ATELIER_PAPER_GAP;
      centerU = geometry.stageX;
      centerV = geometry.centerY;
      half = shadowWindowHalf({
        extent: [geometry.extentX, geometry.extentY], reach: [Math.abs(lightU) * heightRange, Math.abs(lightV) * heightRange], size,
      });
    } else {
      lightU = -ATELIER_KEY_LIGHT[0] / ATELIER_KEY_LIGHT[1];
      lightV = -ATELIER_KEY_LIGHT[2] / ATELIER_KEY_LIGHT[1];
      centerU = geometry.stageX;
      centerV = geometry.stageZ;
      half = shadowWindowHalf({
        extent: [geometry.extentX, geometry.extentZ], reach: [Math.abs(lightU) * heightRange, Math.abs(lightV) * heightRange], size,
      });
    }
    const scale = size / (2 * half);
    const originU = centerU - half;
    const originV = centerV - half;
    // At most ~2M splats: stride larger data.
    const stride = Math.max(1, Math.floor(count / 2_000_000));
    const chunk = 40_000;
    let visible = 0;
    job.stage = 'shadow-splat';
    for (let begin = 0; begin < count; begin += chunk * stride) {
      const end = Math.min(count, begin + chunk * stride);
      for (let i = begin; i < end; i += stride) {
        // Point transparency is exactly 0 (filtered out) or 1 (shown).
        const weight = visibility === null || visibility[i] !== 0 ? 1 : 0;
        if (weight <= 0) continue;
        const base = i * dimension;
        const x = positions[base];
        const y = dimension > 1 ? positions[base + 1] : 0;
        const z = dimension > 2 ? positions[base + 2] : 0;
        let u;
        let v;
        let h;
        let groundU;
        let groundV;
        if (planar) {
          h = z - paperZ;
          groundU = x;
          groundV = y;
        } else {
          h = y - geometry.floorY;
          groundU = x;
          groundV = z;
        }
        u = groundU + lightU * h;
        v = groundV + lightV * h;
        visible += weight;
        const lift = Math.min(1, Math.max(0, h / heightRange));
        // Cast shadow, split by height so high cells cast softer shadows.
        let fu = (u - originU) * scale - 0.5;
        let fv = (v - originV) * scale - 0.5;
        let iu = Math.floor(fu);
        let iv = Math.floor(fv);
        if (iu >= 0 && iv >= 0 && iu < size - 1 && iv < size - 1) {
          const tu = fu - iu;
          const tv = fv - iv;
          const index = iv * size + iu;
          const wSharp = weight * (1 - lift);
          const wSoft = weight * lift;
          const w00 = (1 - tu) * (1 - tv);
          const w10 = tu * (1 - tv);
          const w01 = (1 - tu) * tv;
          const w11 = tu * tv;
          sharp[index] += wSharp * w00; sharp[index + 1] += wSharp * w10;
          sharp[index + size] += wSharp * w01; sharp[index + size + 1] += wSharp * w11;
          soft[index] += wSoft * w00; soft[index + 1] += wSoft * w10;
          soft[index + size] += wSoft * w01; soft[index + size + 1] += wSoft * w11;
        }
        // Ambient occlusion: straight down, strongest for cells near the floor.
        fu = (groundU - originU) * scale;
        fv = (groundV - originV) * scale;
        iu = fu | 0;
        iv = fv | 0;
        if (iu >= 0 && iv >= 0 && iu < size && iv < size) {
          ao[iv * size + iu] += weight * Math.exp(-lift * 2.2);
        }
      }
      yield;
      if (job.cancelled) return;
    }
    // Blur: a near-Gaussian from three box passes per channel.
    job.stage = 'shadow-blur';
    yield* boxBlur(sharp, size, shadowBlurRadius(SHADOW_CHANNELS.sharp, scale), SHADOW_BLUR_PASSES, scratch);
    if (job.cancelled) return;
    yield* boxBlur(soft, size, shadowBlurRadius(SHADOW_CHANNELS.soft, scale), SHADOW_BLUR_PASSES, scratch);
    if (job.cancelled) return;
    yield* boxBlur(ao, size, shadowBlurRadius(SHADOW_CHANNELS.occlusion, scale), SHADOW_BLUR_PASSES, scratch);
    if (job.cancelled) return;
    // Normalize each channel to a high percentile of its own density, so the
    // shadow's darkness does not depend on the cell count.
    // The 97th percentile of a field's positive values, from a histogram:
    // linear time, no sort.
    const percentile = (field) => {
      let max = 0;
      for (let i = 0; i < field.length; i++) if (field[i] > max) max = field[i];
      if (!(max > 0)) return 1;
      const bins = new Uint32Array(1024);
      let positive = 0;
      for (let i = 0; i < field.length; i++) {
        const value = field[i];
        if (value > 0) {
          bins[Math.min(1023, Math.floor((value / max) * 1024))] += 1;
          positive += 1;
        }
      }
      let target = positive * 0.97;
      for (let bin = 0; bin < 1024; bin++) {
        target -= bins[bin];
        if (target <= 0) return ((bin + 1) / 1024) * max;
      }
      return max;
    };
    for (let i = 0; i < sharp.length; i++) sharp[i] += soft[i] * 0.8;
    job.stage = 'shadow-normalise';
    const shadowRef = percentile(sharp);
    yield;
    const aoRef = percentile(ao);
    yield;
    // Half-float packing, a band of rows per unit: one slice never holds it.
    const packed = new Uint16Array(size * size * 2);
    const rowsPerUnit = 64;
    job.stage = 'shadow-pack';
    for (let row = 0; row < size; row += rowsPerUnit) {
      const end = Math.min(size, row + rowsPerUnit) * size;
      for (let i = row * size; i < end; i++) {
        packed[i * 2] = halfFromFloat(1 - Math.exp(-1.4 * sharp[i] / shadowRef));
        packed[i * 2 + 1] = halfFromFloat(1 - Math.exp(-1.2 * ao[i] / aoRef));
      }
      yield;
      if (job.cancelled) return;
    }
    if (job.cancelled) return;
    job.stage = 'shadow-upload';
    // Into the pane's spare map, in bands of rows (no single upload waits on
    // a busy transfer buffer for long); the spare becomes the drawn map only
    // once complete, so a frame never shows half an old and half a new map.
    let target = pane.shadowSpare;
    if (target === null) {
      const saved = saveState();
      target = createTexture(gl.TEXTURE_2D, UNIT_SHADOW);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG16F, size, size);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      restoreState(saved);
      textureBytes += size * size * 4;
      pane.shadowSpare = target;
      yield;
    }
    for (let row = 0; row < size; row += rowsPerUnit) {
      if (job.cancelled) return;
      const rows = Math.min(rowsPerUnit, size - row);
      const saved = saveState();
      gl.activeTexture(gl.TEXTURE0 + UNIT_SHADOW);
      gl.bindTexture(gl.TEXTURE_2D, target);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texSubImage2D(
        gl.TEXTURE_2D, 0, 0, row, size, rows, gl.RG, gl.HALF_FLOAT,
        packed.subarray(row * size * 2, (row + rows) * size * 2)
      );
      restoreState(saved);
      yield;
    }
    if (job.cancelled) return;
    pane.shadowSpare = pane.shadowTexture;
    pane.shadowTexture = target;
    pane.shadowWindow = [centerU, centerV, half];
    pane.shadowPacked = packed;
    pane.shadowKey = key;
    notifyReady();
    pane.shadowJob = null;
    pane.shadowStats = {
      points: count,
      visible: Math.round(visible),
      stride,
      wallMs: now() - started,
      cpuMs: job.cpuMs,
    };
    version += 1;
    invalidate();
  }

  /**
   * Bring a pane's derived bakes up to date with its data. Called from
   * draw(), and from `follow` where no frame is waited for; only compares
   * keys and, on a change, queues idle work.
   */
  function syncPane(viewId, look, geometry, planar) {
    const pane = paneState(viewId);
    const source = readViewSource(viewId);
    const generation = source === null ? 0 : source.generation;
    if ((generation !== pane.generation || pane.tintLook !== look.id) && pane.tintJob === null) {
      pane.generation = generation;
      pane.tintJob = enqueue(`tints ${viewId}`, (job) => computeTints(viewId, source, look, job));
    }
    if (FAMILY_PROGRAMS[look.program].shadow && source !== null && source.positions.length > 0) {
      // A representation switch publishes a new positions array.
      if (pane.positionsRef !== source.positions) {
        pane.positionsRef = source.positions;
        pane.positionsEpoch = (pane.positionsEpoch ?? 0) + 1;
      }
      const base = [
        pane.positionsEpoch,
        source.positions.length,
        source.dimension,
        planar ? 1 : 0,
        geometry.floorY.toFixed(5),
        geometry.stageX.toFixed(5),
        geometry.stageZ.toFixed(5),
      ].join('|');
      // The draw path only compares this key. A change queues an idle check
      // that hashes the visibility: a filter moves the shadow, a recolor
      // (which bumps the same generation) does not.
      const checkKey = `${base}|${generation}`;
      if (checkKey !== pane.checkedKey) {
        pane.checkedKey = checkKey;
        cancelJob(pane.shadowJob);
        const geometryCopy = { ...geometry };
        pane.shadowJob = enqueue(`shadow ${viewId}`, function* (job) {
          job.stage = 'shadow-signature';
          const fullKey = `${base}|${visibilitySignature(source.visibility)}`;
          yield;
          if (job.cancelled) return;
          if (fullKey === pane.shadowKey) {
            pane.shadowJob = null;
            return;
          }
          yield* bakeShadow(viewId, source, geometryCopy, planar, fullKey, job);
        });
      }
    }
    return pane;
  }

  // -------------------------------------------------------------------------
  // Ambient motion
  // -------------------------------------------------------------------------
  function ambientWanted() {
    return ambientEnabled
      && activeId !== null
      && !prefersReducedMotion()
      && (typeof document === 'undefined' || document.visibilityState !== 'hidden')
      && (activeId === 'nebula' || activeId === 'aurora-dark' || activeId.startsWith('abyss'));
  }

  function tickAmbient() {
    ambientTimer = null;
    if (!ambientWanted()) return;
    const wall = now();
    ambientClock += Math.min(0.1, (wall - ambientLastWall) / 1000);
    ambientLastWall = wall;
    version += 1;
    motionOwed = true;
    requestFrame();
    ambientTimer = setTimeout(tickAmbient, 1000 / BACKDROP_AMBIENT_MAX_HZ);
  }

  function syncAmbient() {
    if (ambientWanted()) {
      if (ambientTimer === null) {
        ambientLastWall = now();
        ambientTimer = setTimeout(tickAmbient, 1000 / BACKDROP_AMBIENT_MAX_HZ);
      }
    } else if (ambientTimer !== null) {
      clearTimeout(ambientTimer);
      ambientTimer = null;
    }
  }

  const onVisibility = () => syncAmbient();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  // A change of the system's reduced-motion setting takes effect at once:
  // ambient motion stops (or may resume) without waiting for another event.
  const onReducedMotion = () => {
    syncAmbient();
    if (prefersReducedMotion() && opacity < 1 && isLookReady()) {
      opacity = 1;
      version += 1;
      invalidate();
    }
  };
  const stopReducedMotionWatch = onReducedMotionChange(onReducedMotion);

  // -------------------------------------------------------------------------
  // Public surface
  // -------------------------------------------------------------------------
  function setLook(id) {
    const next = id === null ? null : id;
    if (next !== null && !isBackdropLook(next)) throw new TypeError(`Unknown backdrop look "${id}".`);
    if (next === activeId) return;
    const previousFamily = activeId === null ? null : BACKDROP_LOOKS[activeId].program;
    activeId = next;
    version += 1;
    if (next !== null) {
      const family = BACKDROP_LOOKS[next].program;
      evictFamiliesExcept(family);
      const state = ensureFamily(family);
      // A look whose bake is already resident appears at once when only
      // the tone changes inside its family; otherwise it fades in.
      opacity = state.ready && previousFamily === family ? 1 : 0;
    } else {
      // No look on screen: nothing stays resident or keeps baking.
      evictFamiliesExcept(null);
      opacity = 0;
    }
    syncAmbient();
  }

  function isLookReady() {
    if (activeId === null) return false;
    const state = families.get(BACKDROP_LOOKS[activeId].program);
    return state !== undefined && state.ready;
  }

  /**
   * Advance the fade-in by `dt` seconds of wall time, uncapped (the frame's
   * transition time, `rendering/frame-clock.js`), so it lasts
   * BACKDROP_LOOK_FADE_SECONDS on any renderer; at once under reduced motion.
   */
  function advance(dt) {
    // The frame being drawn shows the motion's latest step.
    motionOwed = false;
    if (activeId === null) return;
    if (isLookReady() && opacity < 1) {
      opacity = prefersReducedMotion() ? 1 : Math.min(1, opacity + dt / BACKDROP_LOOK_FADE_SECONDS);
      version += 1;
    }
  }

  /** The time-driven change still owed to the next frame, or null. */
  function frameCause() {
    if (activeId === null) return null;
    if (isLookReady() && opacity < 1) return 'backdrop-fade';
    return null;
  }

  /**
   * 'backdrop-motion' while a step of the ambient motion is not drawn yet,
   * else null: an animation that never ends, whose frames the viewer paces.
   */
  function motionCause() {
    return motionOwed && ambientTimer !== null ? 'backdrop-motion' : null;
  }

  /** Whether a job goes on: one that ended, failed or was cancelled is in the queue no more. */
  const isMaking = job => job !== null && jobs.includes(job);

  /** Whether the look on screen is still baked for the first time: nothing of it shows. A sky baked again finer is there already. */
  function isBaking() {
    const family = activeId === null ? undefined : families.get(BACKDROP_LOOKS[activeId].program);
    return family !== undefined && !family.ready && isMaking(family.job);
  }

  /**
   * Begin to make what the look makes of a view's cells (its tints, the
   * shadow they cast), if they are others than it is made of: what the
   * view's next frame would begin.
   */
  function follow(viewId, geometry, planarity) {
    if (!disposed && activeId !== null) syncPane(viewId, BACKDROP_LOOKS[activeId], geometry, planarity === 1);
  }

  /** Whether what the look makes of a view's own cells is being made, of the cells it was last told of (`draw`, `follow`). */
  function isBakingFor(viewId) {
    const pane = panes.get(viewId);
    return activeId !== null && pane !== undefined && (isMaking(pane.tintJob) || isMaking(pane.shadowJob));
  }

  function setUniform3(program, name, value) {
    const location = program.uniforms.get(name);
    if (location !== undefined) gl.uniform3f(location, value[0], value[1], value[2]);
  }
  function setUniform1(program, name, value) {
    const location = program.uniforms.get(name);
    if (location !== undefined) gl.uniform1f(location, value);
  }
  function setUniform4(program, name, value) {
    const location = program.uniforms.get(name);
    if (location !== undefined) gl.uniform4f(location, value[0], value[1], value[2], value[3]);
  }

  // Figure export draws with the screen's own shadow map, uploaded once, counted, and let go with the look's
  // family (`releaseShadows`).
  let frozenShadowTexture = null;
  let frozenShadowPacked = null;
  let frozenShadowBytes = 0;
  function releaseFrozenShadow() {
    if (frozenShadowTexture !== null) deleteTextureTracked(gl, frozenShadowTexture);
    textureBytes -= frozenShadowBytes;
    frozenShadowTexture = null;
    frozenShadowPacked = null;
    frozenShadowBytes = 0;
  }
  function frozenShadow(shadow) {
    if (shadow === null) return { texture: null, window: [0, 0, 1], ready: false };
    if (frozenShadowPacked !== shadow.packed) {
      if (frozenShadowTexture === null) {
        frozenShadowTexture = createTexture(gl.TEXTURE_2D, UNIT_SHADOW);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } else {
        gl.activeTexture(gl.TEXTURE0 + UNIT_SHADOW);
        gl.bindTexture(gl.TEXTURE_2D, frozenShadowTexture);
      }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, shadow.size, shadow.size, 0, gl.RG, gl.HALF_FLOAT, shadow.packed);
      frozenShadowPacked = shadow.packed;
      textureBytes += shadow.size * shadow.size * 4 - frozenShadowBytes;
      frozenShadowBytes = shadow.size * shadow.size * 4;
    }
    return { texture: frozenShadowTexture, window: shadow.window, ready: true };
  }

  /** The draw shader of a look, in use, with everything a pane's picture is drawn from but its textures. */
  function useLookProgram(program, look, p, { tints, opacity: drawOpacity, clock, ambient }) {
    const g = p.geometry;
    const [red, green, blue] = look.surface;
    gl.useProgram(program.program);
    gl.uniformMatrix4fv(program.uniforms.get('u_invMvp'), false, p.invMvp);
    setUniform3(program, 'u_eye', p.eye);
    setUniform1(program, 'u_pixelRatio', p.pixelRatio);
    const viewportLocation = program.uniforms.get('u_viewport');
    if (viewportLocation !== undefined) gl.uniform2f(viewportLocation, p.viewportWidth, p.viewportHeight);
    setUniform1(program, 'u_glowCenterX', p.glowCenterX);
    setUniform1(program, 'u_opacity', drawOpacity);
    setUniform4(program, 'u_ndcTransform', p.ndcTransform ?? IDENTITY_NDC);
    setUniform3(program, 'u_surface', [red / 255, green / 255, blue / 255]);
    setUniform1(program, 'u_planar', p.planar);
    setUniform3(program, 'u_stageCenter', [g.stageX, g.centerY, g.stageZ]);
    setUniform3(program, 'u_stageExtent', [g.extentX, g.extentY, g.extentZ]);
    setUniform1(program, 'u_floorY', g.floorY);
    setUniform1(program, 'u_time', clock);
    setUniform1(program, 'u_ambient', ambient);
    setUniform1(program, 'u_dark', look.tone === 'dark' ? 1 : 0);
    setUniform3(program, 'u_tint0', tints[0]);
    setUniform3(program, 'u_tint1', tints[1]);
    setUniform3(program, 'u_tint2', tints[2]);
  }

  /**
   * Draw the active look into the bound target for one pane.
   *
   * @param {object} p
   * @param {string} p.viewId
   * @param {Float32Array} p.invMvp
   * @param {Float32Array} p.mvp
   * @param {Float32Array} p.projection
   * @param {Float32Array} p.eye
   * @param {number} p.pixelRatio
   * @param {number} p.glowCenterX
   * @param {number} p.viewportWidth
   * @param {number} p.viewportHeight
   * @param {0|1} p.planar
   * @param {object} p.geometry - resolveStudioPaneGeometry() record
   * @param {number[]} [p.ndcTransform] - pane NDC = target NDC * xy + zw
   *   (figure export); the identity on screen
   * @param {object} [p.frozen] - figure export: the screen's exact state for
   *   this pane (`getExportState`) instead of this renderer's own
   * @returns {boolean} whether anything was drawn
   */
  function draw(p) {
    if (disposed || activeId === null) return false;
    const look = BACKDROP_LOOKS[activeId];
    const familyKey = look.program;
    const family = families.get(familyKey);
    const spec = FAMILY_PROGRAMS[familyKey];
    const frozen = p.frozen ?? null;
    const pane = frozen === null ? syncPane(p.viewId, look, p.geometry, p.planar === 1) : null;
    const drawOpacity = frozen === null ? opacity : 1;
    if (!family || !family.ready || drawOpacity <= 0) return false;
    const program = programs.get(spec.draw);
    if (!program || !program.ready) return false;
    const ndc = p.ndcTransform ?? IDENTITY_NDC;
    const clock = frozen === null ? ambientClock : frozen.time;

    const tints = frozen !== null
      ? frozen.tints
      : (currentTints(pane, look) ?? lookTintsLinear(look));
    // Read every frame a look is drawn: from the shadow, never the context.
    const blend = glState.isEnabled(gl.BLEND);
    const depth = glState.isEnabled(gl.DEPTH_TEST);
    const activeTexture = glState.activeTexture;
    const g = p.geometry;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    const ambient = frozen === null ? (ambientTimer !== null ? 1 : 0) : frozen.ambient;
    useLookProgram(program, look, p, { tints, opacity: drawOpacity, clock, ambient });
    if (family.cube) {
      gl.activeTexture(gl.TEXTURE0 + UNIT_SKY);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, family.cube);
      const location = program.uniforms.get('u_sky');
      if (location !== undefined) gl.uniform1i(location, UNIT_SKY);
    }
    if (family.tile) {
      gl.activeTexture(gl.TEXTURE0 + UNIT_TILE);
      gl.bindTexture(gl.TEXTURE_2D, family.tile);
      const location = program.uniforms.get('u_tile');
      if (location !== undefined) gl.uniform1i(location, UNIT_TILE);
    }
    if (spec.shadow) {
      const shadow = frozen === null
        ? { texture: pane.shadowTexture, window: pane.shadowWindow, ready: pane.shadowTexture !== null && pane.shadowKey !== null }
        : frozenShadow(frozen.shadow);
      gl.activeTexture(gl.TEXTURE0 + UNIT_SHADOW);
      gl.bindTexture(gl.TEXTURE_2D, shadow.texture);
      const location = program.uniforms.get('u_shadow');
      if (location !== undefined) gl.uniform1i(location, UNIT_SHADOW);
      setUniform3(program, 'u_shadowWindow', shadow.window);
      setUniform1(program, 'u_shadowReady', shadow.ready ? 1 : 0);
      setUniform3(program, 'u_keyLight', ATELIER_KEY_LIGHT);
      setUniform1(program, 'u_paperGap', ATELIER_PAPER_GAP);
    }
    gl.bindVertexArray(triangleVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    let savedBlendFunc = null;
    if (spec.motes && family.motes !== null) {
      const motes = programs.get('draw:motes');
      if (motes && motes.ready) {
        const blendFunc = glState.blendFunc;
        savedBlendFunc = [blendFunc.srcRgb, blendFunc.dstRgb, blendFunc.srcAlpha, blendFunc.dstAlpha];
        gl.useProgram(motes.program);
        gl.enable(gl.BLEND);
        if (look.tone === 'dark') gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
        else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
        gl.uniformMatrix4fv(motes.uniforms.get('u_mvp'), false, p.mvp);
        setUniform3(motes, 'u_eye', p.eye);
        setUniform3(motes, 'u_stageCenter', [g.stageX, g.centerY, g.stageZ]);
        setUniform3(motes, 'u_stageExtent', [g.extentX, g.extentY, g.extentZ]);
        setUniform1(motes, 'u_projScale', p.projection[5]);
        setUniform1(motes, 'u_viewportHeight', p.viewportHeight);
        setUniform1(motes, 'u_pixelRatio', p.pixelRatio);
        setUniform1(motes, 'u_time', clock);
        setUniform4(motes, 'u_ndcTransform', ndc);
        setUniform1(motes, 'u_planar', p.planar);
        setUniform1(motes, 'u_dark', look.tone === 'dark' ? 1 : 0);
        setUniform1(motes, 'u_opacity', drawOpacity);
        setUniform1(motes, 'u_maxPointSize', moteCap(p.pixelRatio));
        setUniform3(motes, 'u_tint0', tints[0]);
        setUniform3(motes, 'u_tint1', tints[1]);
        gl.bindVertexArray(family.motes.vao);
        gl.drawArrays(gl.POINTS, 0, MOTE_COUNT);
      }
    }

    gl.bindVertexArray(null);
    gl.depthMask(true);
    (blend ? gl.enable : gl.disable).call(gl, gl.BLEND);
    if (savedBlendFunc !== null) gl.blendFuncSeparate(...savedBlendFunc);
    (depth ? gl.enable : gl.disable).call(gl, gl.DEPTH_TEST);
    gl.activeTexture(activeTexture);
    return true;
  }

  /**
   * Let a pane's contact shadow go: its maps, its packed copy (figure
   * export's) and the bake under way. A look that draws one bakes it again
   * from the pane's cells (`syncPane`).
   */
  function releaseShadow(viewId, pane) {
    cancelJob(pane.shadowJob);
    pane.shadowJob = null;
    for (const texture of [pane.shadowTexture, pane.shadowSpare]) {
      if (texture === null) continue;
      deleteTextureTracked(gl, texture);
      textureBytes -= SHADOW_MAP_SIZE * SHADOW_MAP_SIZE * 4;
    }
    pane.shadowTexture = null;
    pane.shadowSpare = null;
    pane.shadowPacked = null;
    pane.shadowKey = null;
    pane.checkedKey = null;
    pane.positionsRef = null;
    pane.shadowStats = null;
    exportStateCache.delete(viewId);
  }

  /** Every pane's contact shadow, and figure export's upload of one: no look on screen draws them. */
  function releaseShadows() {
    for (const [viewId, pane] of panes) releaseShadow(viewId, pane);
    releaseFrozenShadow();
  }

  function forgetView(viewId) {
    const pane = panes.get(viewId);
    if (!pane) return;
    cancelJob(pane.tintJob);
    releaseShadow(viewId, pane);
    panes.delete(viewId);
  }

  function teardown(deleteObjects) {
    if (disposed) return;
    disposed = true;
    cancelSlice();
    const outstanding = jobs.splice(0);
    if (ambientTimer !== null) clearTimeout(ambientTimer);
    ambientTimer = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    stopReducedMotionWatch();
    for (const waiter of readyWaiters) waiter.reject(new Error('Backdrop look renderer disposed.'));
    readyWaiters.clear();
    if (!deleteObjects) return;
    for (const job of outstanding) deleteFence(gl, job.fence);
    for (const record of programs.values()) deleteProgram(record);
    for (const state of families.values()) {
      if (state.cube) deleteTextureTracked(gl, state.cube);
      if (state.candidateCube) deleteTextureTracked(gl, state.candidateCube);
      if (state.tile) deleteTextureTracked(gl, state.tile);
      if (state.framebuffer) gl.deleteFramebuffer(state.framebuffer);
      if (state.seen) gl.deleteRenderbuffer(state.seen);
      releaseMotes(state);
    }
    for (const pane of panes.values()) {
      if (pane.shadowTexture) deleteTextureTracked(gl, pane.shadowTexture);
      if (pane.shadowSpare) deleteTextureTracked(gl, pane.shadowSpare);
    }
    if (frozenShadowTexture) deleteTextureTracked(gl, frozenShadowTexture);
    gl.deleteVertexArray(triangleVao);
    gl.deleteBuffer(triangleBuffer);
  }

  function getDiagnostics() {
    const familyStats = {};
    for (const [key, state] of families) {
      familyStats[key] = { ready: state.ready, ...(state.stats ?? {}) };
    }
    const paneStats = {};
    for (const [viewId, pane] of panes) paneStats[viewId] = pane.shadowStats;
    return {
      activeId,
      opacity,
      version,
      textureBytes,
      jobsQueued: jobs.length,
      jobHistory: jobHistory.slice(),
      slices: { ...sliceStats },
      families: familyStats,
      shadows: paneStats,
      ambient: ambientTimer !== null,
      parallelCompile,
      programs: [...programs.values()].map((r) => ({
        key: r.key,
        ready: r.ready,
        failed: r.failed,
        compileMs: r.readyAt ? r.readyAt - r.startedAt : null,
      })),
    };
  }

  /**
   * Everything figure export needs to draw this pane's look exactly as the
   * screen shows it, frozen: the look, its data tints, the ambient clock and
   * (Atelier) the baked contact-shadow map. Null without an active look.
   */
  function getExportState(viewId) {
    if (activeId === null) return null;
    const look = BACKDROP_LOOKS[activeId];
    const pane = panes.get(viewId) ?? null;
    const tints = (pane && currentTints(pane, look)) ?? null;
    const packed = look.program === 'atelier' ? (pane?.shadowPacked ?? null) : null;
    const ambient = ambientTimer !== null ? 1 : 0;
    // Cached, so a caller that asks every frame allocates nothing.
    const cache = exportStateCache.get(viewId);
    if (
      cache !== undefined
      && cache.id === activeId
      && cache.tintsRef === tints
      && cache.packed === packed
      && cache.state.time === ambientClock
      && cache.state.ambient === ambient
    ) {
      return cache.state;
    }
    const resolvedTints = tints ?? lookTintsLinear(look);
    const state = Object.freeze({
      id: activeId,
      tints: Object.freeze(resolvedTints.map((t) => Object.freeze([t[0], t[1], t[2]]))),
      time: ambientClock,
      ambient,
      shadow: packed === null
        ? null
        : Object.freeze({ packed, window: Object.freeze([...pane.shadowWindow]), size: SHADOW_MAP_SIZE }),
    });
    exportStateCache.set(viewId, { id: activeId, tintsRef: tints, packed, state });
    return state;
  }
  const exportStateCache = new Map();

  /**
   * Resolves once the active look can show, a sky at its first level, and
   * rejects with what stopped it. A look whose bake failed before is baked
   * again.
   */
  function whenReady() {
    return onceLook(isLookReady);
  }

  /**
   * With `stills`: resolves once everything the active look draws in one
   * still is baked, its sky at the finest size where the still looks it up,
   * and rejects as `whenReady` does. What stills looked up before is not
   * baked again, and a still of the size and view of one before it is not
   * asked where it looks. `signal` ends the bake; what it had made stays.
   *
   * @param {Parameters<typeof draw>[0]} p - as `draw` is given it, with `frozen`
   * @param {{width: number, height: number, signal?: AbortSignal|null}} still - the target's pixels
   */
  async function bakeStill(p, { width, height, signal = null }) {
    await awaitWithSignal(whenReady(), signal);
    const state = families.get(BACKDROP_LOOKS[p.frozen.id].program);
    if (state.cells === null) return;
    const still = stillKey(p, { width, height });
    if (state.whole.has(still)) return;
    let job = null;
    const baked = new Promise((resolve, reject) => {
      job = enqueue(`still ${state.family}`, function* (own) {
        try {
          if (yield* bakeSkySeen(state, p, { width, height }, own)) state.whole.add(still);
        } catch (error) {
          releaseFamily(state);
          reject(error);
          throw error;
        }
        resolve(undefined);
      });
    });
    const stopWaiting = onAbort(signal, () => cancelJob(job));
    try {
      await awaitWithSignal(baked, signal);
    } finally {
      stopWaiting();
    }
  }

  function onceLook(check) {
    if (check()) return Promise.resolve();
    if (activeId !== null) ensureFamily(BACKDROP_LOOKS[activeId].program);
    return new Promise((resolve, reject) => readyWaiters.add({ check, resolve, reject }));
  }

  /**
   * The largest raster scale (raster pixels per pane pixel) at which every
   * sprite a look draws in a pane at `pixelRatio` still fits the GPU's
   * largest point: above it a mote at its cap would be drawn narrower than
   * the pane shows it. A GPU that does not say allows no zoom.
   */
  function spriteScaleLimit(id, pixelRatio) {
    if (!FAMILY_PROGRAMS[BACKDROP_LOOKS[id].program].motes) return Infinity;
    return gpuPointMax === null ? 1 : Math.max(1, gpuPointMax / moteCap(pixelRatio));
  }

  return {
    setLook,
    spriteScaleLimit,
    advance,
    getExportState,
    whenReady,
    bakeStill,
    frameCause,
    isBaking,
    isBakingFor,
    follow,
    motionCause,
    draw,
    forgetView,
    dispose: () => teardown(true),
    abandon: () => teardown(false),
    isActive: () => activeId !== null,
    setAmbientMotion(enabled) {
      ambientEnabled = enabled === true;
      syncAmbient();
    },
    getDiagnostics,
  };
}

