/**
 * The density ink as the point renderer draws it (`HighPerfRenderer`, quality
 * `ink`): the ink's passes and targets while the look is on, the person's
 * strength and mix, each view's coloring, and the positions of its cells on
 * the colour map on the GPU while its ink draws them.
 *
 * Its GPU memory exists only while the look is on: the targets (24 bytes a
 * drawing-buffer pixel, `InkPass`) are made on entering it and sized to the
 * frame, a view's positions (4 bytes a cell) when its ink first draws
 * values; all of it is deleted on leaving the look, and dropped unasked on
 * a lost context. The renderer counts it in its GPU total
 * (`reportAllocations`).
 *
 * Entering the look reads the context's answer at once, so a refusal
 * (`InkTargetsRefused`) is said to the person who asked for it. Targets made
 * again inside a frame (the canvas changed size) ask the context nothing
 * there: they are checked once the GPU has run that frame
 * (`deferFramebufferCheck`). Refused then, the memory the renderer keeps by
 * choice is let go and they are made once more; refused again, a frame at
 * that size throws the same refusal, and the viewer leaves the look for the
 * one before it, as it does when a restored context has no room for the ink
 * it is entered again on (`rendering/viewer.js` `leaveRefusedInk`).
 *
 * One pane is one `beginPane` / `endPane`: the renderer draws the pane's
 * points with the ink's program between them, each pass at the weight
 * `rendering/ink/ink-weights.js` gives it.
 *
 * @module rendering/high-perf/ink-look
 */

import { cancelDeferredWebGLErrorChecks, deferFramebufferCheck } from '../gl-errors.js';
import { deleteTextureTracked } from '../gl-utils.js';
import { glStateOf } from '../gl-state-shadow.js';
import { missingFloatAccumulation } from '../density/float-accumulation.js';
import { InkPass, inkTargetBytes } from '../ink/ink-pass.js';
import { INK_MIXES } from '../ink/ink-shaders.js';
import {
  CATEGORICAL_INK_COLORING,
  DEFAULT_INK_MIX,
  DEFAULT_INK_STRENGTH,
  inkMixOf,
  requireInkColoring,
  requireInkMix,
  requireInkStrength,
} from '../ink/ink-coloring.js';
import {
  allocateLinearTexture,
  planLinearTextureFor,
  setLinearLayoutUniform,
  writeLinearTextureRows,
} from '../linear-texture.js';
import { formatBytes, formatCountOf } from '../../utils/format-units.js';

/**
 * The texture units the ink's point program reads its cells' transparency,
 * slot map and colour-map positions from: clear of units 0 to 3, which the
 * ink's own passes bind (`rendering/ink/README.md`).
 */
export const INK_POINT_UNITS = Object.freeze({ alpha: 4, slots: 5, values: 6 });

/** The key of the live view's coloring (kept views are keyed by their ids). */
export const LIVE_INK_VIEW = Symbol('live view');

/**
 * The GPU refused the density ink's targets at a size, on entering the look
 * or after a frame: no frame at that size can be drawn in the look.
 */
export class InkTargetsRefused extends RangeError {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'InkTargetsRefused';
    this.code = 'ink-targets-refused';
  }
}

/**
 * @typedef {object} InkView
 * @property {Readonly<import('../ink/ink-coloring.js').InkColoring>} coloring
 * @property {WebGLTexture|null} texture - The positions on the colour map, R32F, while drawn.
 * @property {ReturnType<typeof planLinearTextureFor>|null} plan
 * @property {number} cells - The cells the texture holds.
 * @property {number} bytes
 */

/**
 * @typedef {object} InkPane
 * @property {keyof typeof INK_MIXES} mix
 * @property {Readonly<import('../ink/ink-coloring.js').InkColoring>} coloring
 */

/** The density ink of one point renderer. */
export class InkLook {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {object} host - What the renderer lends it.
   * @param {(refusal: string, allocate: () => void) => void} host.allocateGpu -
   *   Runs an allocation and reads the context's answer (`_allocateGpu`).
   * @param {(alignment: number, owner: string, operation: () => void) => void} host.withUnpackState -
   *   Runs an upload with the neutral unpack state (`_withNeutralTextureUnpackState`).
   * @param {() => void} host.allocationsChanged - Told when what it holds on
   *   the GPU changed while a frame draws or a coloring changes, so the
   *   renderer's inventory counts it (`reportAllocations`); entering and
   *   leaving the look are counted by their caller.
   * @param {() => boolean} host.releaseKeptMemory - Lets go of the GPU memory
   *   the renderer keeps by choice; answers whether it held any.
   */
  constructor(gl, { allocateGpu, withUnpackState, allocationsChanged, releaseKeptMemory }) {
    this.gl = gl;
    this._allocateGpu = allocateGpu;
    this._withUnpackState = withUnpackState;
    this._allocationsChanged = allocationsChanged;
    this._releaseKeptMemory = releaseKeptMemory;
    /** The owner of its targets' checks (`deferFramebufferCheck`). */
    this._checkOwner = Object.freeze({ owner: 'density ink targets' });
    /** The size whose targets the GPU refused twice, and its words (null: none). */
    this._refused = null;
    /** The size made once more after kept memory was let go (0 while none). */
    this._retriedWidth = 0;
    this._retriedHeight = 0;
    /** The pass's bytes when last counted (its colour map grows them as it draws). */
    this._passBytes = 0;
    /** @type {InkPass|null} */
    this.pass = null;
    this.strength = DEFAULT_INK_STRENGTH;
    /** @type {keyof typeof INK_MIXES} */
    this.mix = DEFAULT_INK_MIX;
    /** @type {Map<string|symbol, InkView>} */
    this._views = new Map();
    /** The size the targets were made for (0 while the look is off). */
    this._width = 0;
    this._height = 0;
    this._pixelRatio = 0;
  }

  /** Whether the look is on (its passes exist). */
  isOn() {
    return this.pass !== null;
  }

  /**
   * Turn the look on: its passes, and its targets for a frame of `width` ×
   * `height` drawn at `pixelRatio` pixels per CSS pixel. Refuses in words
   * where the context cannot sum into float32 targets or cannot hold them, and
   * leaves nothing behind then.
   *
   * @param {number} width
   * @param {number} height
   * @param {number} pixelRatio
   */
  enter(width, height, pixelRatio) {
    if (this.pass !== null) return;
    const missing = missingFloatAccumulation(this.gl);
    if (missing !== null) {
      throw Object.assign(new RangeError(
        `Density ink cannot be drawn here: this browser's WebGL2 lacks ${missing.extension}, which summing ink needs.`
      ), { code: 'ink-float-targets' });
    }
    const pass = new InkPass(this.gl);
    this._refused = null;
    this._retriedWidth = 0;
    this._retriedHeight = 0;
    try {
      this._allocate(pass, width, height, pixelRatio);
    } catch (error) {
      pass.delete();
      throw error;
    }
    this.pass = pass;
    this._passBytes = pass.bytes;
  }

  /** Turn the look off: its passes, targets and every view's positions are deleted. */
  leave() {
    const pass = this.pass;
    if (pass === null) return;
    this.pass = null;
    this._width = 0;
    this._height = 0;
    cancelDeferredWebGLErrorChecks(this.gl, this._checkOwner);
    pass.delete();
    for (const view of this._views.values()) this._deleteValues(view);
  }

  /** The words of a refusal of the targets for `width` × `height`. */
  _refusal(width, height, pixelRatio) {
    return `The density ink's targets for ${width}×${height} pixels (${formatBytes(inkTargetBytes(width, height, pixelRatio))}) could not be allocated on the GPU`;
  }

  /**
   * Make the targets for `pass` through the renderer's accounting, which
   * reads the context's answer now (entering the look).
   *
   * @param {InkPass} pass
   * @param {number} width
   * @param {number} height
   * @param {number} pixelRatio
   */
  _allocate(pass, width, height, pixelRatio) {
    try {
      this._allocateGpu(this._refusal(width, height, pixelRatio), () => pass.resize(width, height, pixelRatio));
    } catch (error) {
      throw error?.code === 'gpu-allocation-refused' ? new InkTargetsRefused(error.message) : error;
    }
    this._width = width;
    this._height = height;
    this._pixelRatio = pixelRatio;
  }

  /**
   * Size the targets for `pass` inside a frame: made again only when the
   * size or the pixel ratio changes, and checked once the GPU has run the frame.
   *
   * @param {InkPass} pass
   * @param {number} width
   * @param {number} height
   * @param {number} pixelRatio
   * @returns {boolean} Whether the targets were made again.
   */
  _resize(pass, width, height, pixelRatio) {
    if (width === this._width && height === this._height && pixelRatio === this._pixelRatio) return false;
    const refused = this._refused;
    if (refused !== null && refused.width === width && refused.height === height) throw new InkTargetsRefused(refused.words);
    pass.resize(width, height, pixelRatio);
    this._width = width;
    this._height = height;
    this._pixelRatio = pixelRatio;
    const made = pass.framebuffers();
    deferFramebufferCheck(this.gl, {
      label: this._refusal(width, height, pixelRatio),
      owner: this._checkOwner,
      framebuffers: () => (this.pass === pass && pass.framebuffers()[0] === made[0] ? made : []),
      onError: error => this._targetsRefused(pass, made, width, height, pixelRatio, error),
    });
    // A context with no fences reads the check at once (`deferWebGLErrorCheck`),
    // and targets refused there are gone already.
    if (this._width === 0) throw new InkTargetsRefused(this._refused?.words ?? this._refusal(width, height, pixelRatio));
    return true;
  }

  /**
   * The targets made at `width` × `height` were refused (found in a later
   * frame): they go, and are made once more after the renderer's kept memory
   * is let go, or the size is refused.
   *
   * @param {InkPass} pass
   * @param {WebGLFramebuffer[]} made
   * @param {number} width
   * @param {number} height
   * @param {number} pixelRatio
   * @param {Error} error
   */
  _targetsRefused(pass, made, width, height, pixelRatio, error) {
    // Left, lost, or made again at another size since: nothing of these is held.
    if (this.pass !== pass || pass.framebuffers()[0] !== made[0]) return;
    pass.releaseTargets();
    this._width = 0;
    this._height = 0;
    this._passBytes = pass.bytes;
    this._allocationsChanged();
    const retried = this._retriedWidth === width && this._retriedHeight === height;
    if (!retried && this._releaseKeptMemory()) {
      this._retriedWidth = width;
      this._retriedHeight = height;
      return;
    }
    this._refused = { width, height, words: `${this._refusal(width, height, pixelRatio)} (${error.message}).` };
  }

  /** @param {unknown} strength */
  setStrength(strength) {
    this.strength = requireInkStrength(strength);
  }

  /** @param {unknown} mix */
  setMix(mix) {
    this.mix = requireInkMix(mix);
  }

  /**
   * What colours a view's cells (`rendering/ink/ink-coloring.js`). Its
   * positions on the GPU, if any, are read again when next drawn.
   *
   * @param {string|symbol} key
   * @param {unknown} coloring
   */
  setColoring(key, coloring) {
    const exact = requireInkColoring(coloring);
    const view = this._views.get(key);
    // The same record: its positions, if uploaded, still hold.
    if (view?.coloring === exact) return;
    if (view !== undefined && this._deleteValues(view)) this._allocationsChanged();
    this._views.set(key, { coloring: exact, texture: null, plan: null, cells: 0, bytes: 0 });
  }

  /**
   * Forget a view's coloring and delete its positions (a kept view deleted,
   * the live cells replaced).
   *
   * @param {string|symbol} key
   */
  forget(key) {
    const view = this._views.get(key);
    if (view === undefined) return;
    this._views.delete(key);
    if (this._deleteValues(view)) this._allocationsChanged();
  }

  /**
   * @param {InkView} view
   * @returns {boolean} Whether it held positions on the GPU.
   */
  _deleteValues(view) {
    const held = view.texture !== null;
    if (held) deleteTextureTracked(this.gl, view.texture);
    view.texture = null;
    view.plan = null;
    view.cells = 0;
    view.bytes = 0;
    return held;
  }

  /**
   * A view's positions on the colour map on the GPU, read from its coloring
   * and uploaded when first drawn.
   *
   * @param {InkView} view
   * @param {number} cells
   */
  _valuesOf(view, cells) {
    if (view.texture !== null && view.cells === cells) return view;
    this._deleteValues(view);
    const coloring = /** @type {{readValues: () => Float32Array}} */ (view.coloring);
    const values = coloring.readValues();
    if (!(values instanceof Float32Array) || values.length !== cells) {
      throw new TypeError(
        `A view's positions on its colour map are one Float32 a cell (${formatCountOf(cells, 'cell')}), not ${values?.length ?? String(values)}.`
      );
    }
    const gl = this.gl;
    const plan = planLinearTextureFor(gl, cells);
    const texture = gl.createTexture();
    if (texture === null) throw new Error('The ink\'s colour-map positions could not be allocated.');
    try {
      gl.activeTexture(gl.TEXTURE0 + INK_POINT_UNITS.values);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      this._allocateGpu(
        `The colour-map positions of ${formatCountOf(cells, 'cell')} (${formatBytes(plan.texels * 4)}) could not be stored on the GPU`,
        () => allocateLinearTexture(gl, gl.R32F, plan)
      );
      this._withUnpackState(4, 'The ink\'s colour-map positions', () => {
        writeLinearTextureRows(gl, plan, gl.RED, gl.FLOAT, values, 1);
      });
    } catch (error) {
      deleteTextureTracked(gl, texture);
      throw error;
    } finally {
      gl.activeTexture(gl.TEXTURE0);
    }
    view.texture = texture;
    view.plan = plan;
    view.cells = cells;
    view.bytes = plan.texels * 4;
    this._allocationsChanged();
    return view;
  }

  /**
   * Begin a pane (the viewport set to it, the ink's point program in use and
   * its other uniforms set): its targets cover the frame, its mix is chosen,
   * the view's positions are bound where it draws values, and its ink is
   * cleared. Answers what `endPane` needs.
   *
   * @param {Record<string, WebGLUniformLocation|null>} uniforms - The ink program's.
   * @param {string|symbol} key - The view drawn.
   * @param {number} cells - The view's cells.
   * @param {WebGLTexture|null} alpha - A texture of the transparency's type
   *   (sampler2DArray, float), bound for the positions' sampler when the
   *   pane draws colours: a sampler reads a complete texture of its type.
   * @param {number} pixelRatio - Drawn pixels per CSS pixel.
   * @returns {InkPane}
   */
  beginPane(uniforms, key, cells, alpha, pixelRatio) {
    const pass = /** @type {InkPass} */ (this.pass);
    const gl = this.gl;
    // The frame the panes are drawn into is the drawing buffer; a viewport
    // reaching past it (a frame drawn into a larger target) grows them.
    const [x, y, width, height] = glStateOf(gl).viewport;
    const resized = this._resize(pass, Math.max(gl.drawingBufferWidth, x + width), Math.max(gl.drawingBufferHeight, y + height), pixelRatio);
    if (resized) {
      this._passBytes = pass.bytes;
      this._allocationsChanged();
    }
    const view = this._views.get(key);
    const coloring = view?.coloring ?? CATEGORICAL_INK_COLORING;
    const mix = inkMixOf(coloring, this.mix, cells);
    const values = mix === 'values' ? this._valuesOf(/** @type {InkView} */ (view), cells) : null;
    gl.activeTexture(gl.TEXTURE0 + INK_POINT_UNITS.values);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, values !== null ? values.texture : alpha);
    gl.activeTexture(gl.TEXTURE0);
    if (uniforms.u_valueTex !== null) gl.uniform1i(uniforms.u_valueTex, INK_POINT_UNITS.values);
    if (values !== null) setLinearLayoutUniform(gl, uniforms.u_valueLayout, /** @type {object} */ (values.plan));
    if (uniforms.u_inkMix !== null) gl.uniform1i(uniforms.u_inkMix, INK_MIXES[mix]);
    pass.begin();
    return { mix, coloring };
  }

  /**
   * End a pane: its ink resolved over the frame (`InkPass.end`).
   *
   * @param {InkPane} pane
   * @param {object} layers
   * @param {number} layers.readShare
   * @param {ArrayLike<number>} layers.zeroColor
   * @param {ArrayLike<number>} layers.unreadColor
   * @param {ArrayLike<number>} layers.neutralInk - The ink of cells no field colours.
   * @param {ArrayLike<number>} layers.tint - The background and the share of
   *   the way to it the pane is tinted (`InkResolve.tint`).
   */
  endPane({ mix, coloring }, { readShare, zeroColor, unreadColor, neutralInk, tint }) {
    const pass = /** @type {InkPass} */ (this.pass);
    pass.end({
      strength: this.strength,
      readShare,
      zeroColor,
      unreadColor,
      neutralInk: coloring.field === 'none' ? neutralInk : null,
      mix,
      colorMap: mix === 'values' && coloring.field === 'continuous' ? coloring.colorMap : null,
      tint,
    });
    // A colour map's stops are uploaded by the resolve that first reads them.
    if (pass.bytes !== this._passBytes) {
      this._passBytes = pass.bytes;
      this._allocationsChanged();
    }
  }

  /** Give up a pane begun whose draw failed (`InkPass.cancel`). */
  cancelPane() {
    this.pass?.cancel();
  }

  /**
   * Report its GPU allocations to the renderer's inventory.
   *
   * @param {(handle: unknown, byteLength: number) => void} add
   */
  reportAllocations(add) {
    if (this.pass !== null) add(this.pass, this.pass.bytes);
    for (const view of this._views.values()) {
      if (view.texture !== null) add(view.texture, view.bytes);
    }
  }

  /** The context was lost: every handle died with it; drop them without a GL call. */
  handleContextLost() {
    this.pass = null;
    this._width = 0;
    this._height = 0;
    this._refused = null;
    for (const view of this._views.values()) {
      view.texture = null;
      view.plan = null;
      view.cells = 0;
      view.bytes = 0;
    }
  }
}
