/**
 * The fixed-function state of a WebGL2 context, kept on the page so it can be
 * read without asking the GPU.
 *
 * A renderer that draws into another's frame (the backdrop look, a GPU pass,
 * the smoke density build, the edge upload) saves the state it changes and
 * puts it back. Reading that state from the context is free for bindings and
 * pixel-store parameters, which every engine keeps on the page, but not for
 * the rest: in Firefox and WebKit `isEnabled`, `getParameter` of
 * `ACTIVE_TEXTURE`, `VIEWPORT`, `SCISSOR_BOX`, `COLOR_WRITEMASK`, the blend
 * functions and equations and `COLOR_CLEAR_VALUE` are round trips to the GPU
 * process that first run every command queued before them, so a frame that
 * asks for a few of them waits for the GPU (a binding costs nothing)
 * (measured: 28_decisions_rendering_layers.md). Chromium answers
 * `getVertexAttrib(CURRENT_VERTEX_ATTRIB)` the same way, so a generic
 * attribute value is shadowed too (`genericAttribute`).
 *
 * The shadow is installed once per context: the context's setters for that
 * state are wrapped on the instance, so every change, by any caller, lands in
 * the shadow too. A value is read from the context once, the first time it is
 * asked for before any setter gave it (or all at once, `primeGlState`, where
 * the context is made); every later read is a property read.
 *
 * A context the browser loses and restores is the same object with every
 * value back at its initial one, as a new context has them. The wrapped
 * setters survive the loss; what the shadow knew does not: `primeGlState` on
 * the restored context forgets it and reads every value again. Without that
 * the shadow would go on answering the values from before the loss while the
 * context has its initial ones (a clear color of the old background where the
 * context's own is transparent black).
 *
 * The implementation limits targets and textures are sized by
 * (`MAX_TEXTURE_SIZE`, `MAX_VIEWPORT_DIMS`, ...) are kept the same way
 * (`limit`): read where the context is made, and again once it is restored.
 *
 * What it does not do: validate. A setter given a value WebGL refuses (an
 * unknown enum, which records an error and changes nothing) is recorded as if
 * it had been accepted; the renderers pass only valid values.
 *
 * @module rendering/gl-state-shadow
 */

/** Capabilities toggled with enable/disable that the shadow tracks. */
const CAPABILITY_NAMES = Object.freeze([
  'BLEND',
  'CULL_FACE',
  'DEPTH_TEST',
  'DITHER',
  'POLYGON_OFFSET_FILL',
  'RASTERIZER_DISCARD',
  'SAMPLE_ALPHA_TO_COVERAGE',
  'SAMPLE_COVERAGE',
  'SCISSOR_TEST',
  'STENCIL_TEST',
]);

/** The shadow's own reset, reachable only from this module. */
const FORGET = Symbol('forget');

/** @type {WeakMap<object, ReturnType<typeof createShadow>>} */
const shadows = new WeakMap();

function createShadow(gl) {
  // Each value is read from the context the first time it is asked for, and
  // kept from then on by the wrapped setters; a value set before it is first
  // asked for is known without a read.
  const capabilities = new Map();
  const tracked = new Set();
  for (const name of CAPABILITY_NAMES) {
    if (Number.isInteger(gl[name])) tracked.add(gl[name]);
  }
  const known = new Map();
  /** Forget every value: the next read of each asks the context again. */
  const forget = () => {
    capabilities.clear();
    known.clear();
  };
  const read = (key, query) => {
    if (!known.has(key)) known.set(key, query());
    return known.get(key);
  };

  const wrap = (name, record) => {
    const original = gl[name];
    if (typeof original !== 'function') return;
    gl[name] = function shadowedSetter(...args) {
      const result = Reflect.apply(original, gl, args);
      record(...args);
      return result;
    };
  };
  wrap('enable', capability => {
    if (tracked.has(capability)) capabilities.set(capability, true);
  });
  wrap('disable', capability => {
    if (tracked.has(capability)) capabilities.set(capability, false);
  });
  wrap('activeTexture', unit => { known.set('activeTexture', unit); });
  // The setters run in every pass of every frame, so each writes the value
  // it keeps in place and allocates nothing (`rendering/README.md`); the
  // getters answer copies, so no reader holds a kept value.
  const kept = (key, make) => {
    let value = known.get(key);
    if (value === undefined) {
      value = make();
      known.set(key, value);
    }
    return value;
  };
  const writeFour = (value, a, b, c, d) => {
    value[0] = a;
    value[1] = b;
    value[2] = c;
    value[3] = d;
  };
  wrap('viewport', (x, y, width, height) => {
    writeFour(kept('viewport', () => new Int32Array(4)), x, y, width, height);
  });
  wrap('scissor', (x, y, width, height) => {
    writeFour(kept('scissorBox', () => new Int32Array(4)), x, y, width, height);
  });
  wrap('colorMask', (red, green, blue, alpha) => {
    writeFour(kept('colorMask', () => new Array(4)), Boolean(red), Boolean(green), Boolean(blue), Boolean(alpha));
  });
  wrap('clearColor', (red, green, blue, alpha) => {
    writeFour(kept('clearColor', () => new Array(4)), Math.fround(red), Math.fround(green), Math.fround(blue), Math.fround(alpha));
  });
  const writeBlendFunc = (srcRgb, dstRgb, srcAlpha, dstAlpha) => {
    const value = kept('blendFunc', () => ({ srcRgb: 0, dstRgb: 0, srcAlpha: 0, dstAlpha: 0 }));
    value.srcRgb = srcRgb;
    value.dstRgb = dstRgb;
    value.srcAlpha = srcAlpha;
    value.dstAlpha = dstAlpha;
  };
  wrap('blendFunc', (source, destination) => { writeBlendFunc(source, destination, source, destination); });
  wrap('blendFuncSeparate', writeBlendFunc);
  const writeBlendEquation = (rgb, alpha) => {
    const value = kept('blendEquation', () => ({ rgb: 0, alpha: 0 }));
    value.rgb = rgb;
    value.alpha = alpha;
  };
  wrap('blendEquation', mode => { writeBlendEquation(mode, mode); });
  wrap('blendEquationSeparate', writeBlendEquation);
  wrap('depthMask', flag => { known.set('depthMask', Boolean(flag)); });
  // Generic (constant) vertex attribute values, as `getVertexAttrib(location,
  // CURRENT_VERTEX_ATTRIB)` answers them: typed by the setter that gave them.
  const writeGeneric = (Type, location, x, y, z, w) => {
    const key = `generic${location}`;
    let value = known.get(key);
    if (!(value instanceof Type)) {
      value = new Type(4);
      known.set(key, value);
    }
    writeFour(value, x, y, z, w);
  };
  wrap('vertexAttrib4f', (location, x, y, z, w) => { writeGeneric(Float32Array, location, x, y, z, w); });
  wrap('vertexAttribI4i', (location, x, y, z, w) => { writeGeneric(Int32Array, location, x, y, z, w); });
  wrap('vertexAttribI4ui', (location, x, y, z, w) => { writeGeneric(Uint32Array, location, x, y, z, w); });

  const shadow = Object.freeze({
    /** @private Used by `primeGlState` only. */
    [FORGET]: forget,
    /** Whether a tracked capability is on, as `gl.isEnabled` answers. */
    isEnabled(capability) {
      if (!tracked.has(capability)) {
        throw new RangeError(`The WebGL state shadow does not track capability 0x${Number(capability).toString(16)}.`);
      }
      if (!capabilities.has(capability)) capabilities.set(capability, gl.isEnabled(capability) === true);
      return capabilities.get(capability);
    },
    get activeTexture() {
      return read('activeTexture', () => gl.getParameter(gl.ACTIVE_TEXTURE));
    },
    /** A copy, as `getParameter(VIEWPORT)` returns one. */
    get viewport() {
      return Int32Array.from(read('viewport', () => Int32Array.from(gl.getParameter(gl.VIEWPORT))));
    },
    get scissorBox() {
      return Int32Array.from(read('scissorBox', () => Int32Array.from(gl.getParameter(gl.SCISSOR_BOX))));
    },
    get colorMask() {
      return [...read('colorMask', () => Array.from(gl.getParameter(gl.COLOR_WRITEMASK), Boolean))];
    },
    get clearColor() {
      return [...read('clearColor', () => Array.from(gl.getParameter(gl.COLOR_CLEAR_VALUE)))];
    },
    get blendFunc() {
      return { ...read('blendFunc', () => ({
        srcRgb: gl.getParameter(gl.BLEND_SRC_RGB),
        dstRgb: gl.getParameter(gl.BLEND_DST_RGB),
        srcAlpha: gl.getParameter(gl.BLEND_SRC_ALPHA),
        dstAlpha: gl.getParameter(gl.BLEND_DST_ALPHA),
      })) };
    },
    get blendEquation() {
      return { ...read('blendEquation', () => ({
        rgb: gl.getParameter(gl.BLEND_EQUATION_RGB),
        alpha: gl.getParameter(gl.BLEND_EQUATION_ALPHA),
      })) };
    },
    get depthMask() {
      return read('depthMask', () => gl.getParameter(gl.DEPTH_WRITEMASK) === true);
    },
    /**
     * The generic value of vertex attribute `location`, a copy as
     * `getVertexAttrib(location, CURRENT_VERTEX_ATTRIB)` returns it. Only the
     * four-component setters are shadowed; the renderers set no other. One
     * no setter gave is the context's initial value, float (0, 0, 0, 1)
     * (the OpenGL ES 3.0 initial value), which is not asked for: the shadow is installed
     * where the context is made, before any setter runs.
     */
    genericAttribute(location) {
      const value = known.get(`generic${location}`) ?? Float32Array.of(0, 0, 0, 1);
      return new value.constructor(value);
    },
    /**
     * An implementation limit (`MAX_TEXTURE_SIZE`, `MAX_VIEWPORT_DIMS`, ...)
     * as `getParameter(name)` answers it, read once: no setter changes it,
     * and a restored context, possibly on another GPU, reads it again
     * (`primeGlState`). An Int32Array answer (`MAX_VIEWPORT_DIMS`) is
     * returned as a copy.
     */
    limit(name) {
      const value = read(`limit${name}`, () => gl.getParameter(name));
      return value instanceof Int32Array ? Int32Array.from(value) : value;
    },
  });
  return shadow;
}

/**
 * Read every value of `gl`'s shadow from the context now (`glStateOf`),
 * forgetting what it knew: where the context is made and nothing is queued
 * yet, instead of the first time a pass asks for one (a first read during a
 * frame of a large view waits for that whole frame, measured in a 100M-point
 * adoption: 28_decisions_rendering_layers.md),
 * and again where the browser restores a lost context, whose every value is
 * back at its initial one.
 *
 * @param {WebGL2RenderingContext} gl
 */
export function primeGlState(gl) {
  const shadow = glStateOf(gl);
  shadow[FORGET]();
  for (const name of CAPABILITY_NAMES) {
    if (Number.isInteger(gl[name])) shadow.isEnabled(gl[name]);
  }
  for (const name of ['activeTexture', 'viewport', 'scissorBox', 'colorMask', 'clearColor', 'blendFunc', 'blendEquation', 'depthMask']) {
    void shadow[name];
  }
  for (const name of READ_AT_CREATION) {
    if (Number.isInteger(gl[name])) shadow.limit(gl[name]);
  }
}

/** The limits the renderers size targets and textures by, read where the context is made. */
const READ_AT_CREATION = Object.freeze(['MAX_TEXTURE_SIZE', 'MAX_RENDERBUFFER_SIZE', 'MAX_ARRAY_TEXTURE_LAYERS', 'MAX_3D_TEXTURE_SIZE', 'MAX_VIEWPORT_DIMS']);

/**
 * The state shadow of `gl`, installed on first use (see the module overview).
 * Install it where the context is created, so no setter call is missed.
 *
 * @param {WebGL2RenderingContext} gl
 */
export function glStateOf(gl) {
  let shadow = shadows.get(gl);
  if (shadow === undefined) {
    shadow = createShadow(gl);
    shadows.set(gl, shadow);
  }
  return shadow;
}
