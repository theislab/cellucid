/**
 * A WebGL2 context that draws nothing and records what it is asked to do.
 *
 * The renderers and the viewer are driven in Node through it: every call is
 * accepted and answered as a conforming context with no errors answers it
 * (objects made, bound and deleted; the state the code reads back; shaders
 * that compile and programs that link; a uniform's location for a name the
 * linked program's shaders declare, and null for any other, as a browser
 * answers a name no shader declares; queries done, and fences passed unless
 * the test holds them, `setGpuBusy`), and
 * the calls are kept in order (`calls`) so a test asserts what was submitted
 * to the GPU. Nothing is rasterized: what a frame looks like is a browser
 * spec's question.
 *
 * The constants carry their values from the WebGL 2 specification, as the
 * DOM library of the type checker declares them (`typescript/lib/lib.dom.d.ts`),
 * so a constant compared with a number means what it means in a browser.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** @type {Readonly<Record<string, number>>} */
export const WEBGL2_CONSTANTS = (() => {
  const text = readFileSync(require.resolve('typescript/lib/lib.dom.d.ts'), 'utf8');
  /** @type {Record<string, number>} */
  const constants = {};
  for (const name of ['WebGLRenderingContextBase', 'WebGL2RenderingContextBase']) {
    const start = text.indexOf(`interface ${name} {`);
    const end = text.indexOf('\n}\n', start);
    for (const match of text.slice(start, end).matchAll(/readonly ([A-Z][A-Z0-9_]*): (0x[0-9A-Fa-f]+|\d+);/g)) {
      constants[match[1]] = Number(match[2]);
    }
  }
  return Object.freeze(constants);
})();

/**
 * The uniform names a GLSL source declares (`uniform highp float u_a, u_b;`,
 * an array by its name), its comments left out. A uniform block's members are
 * not looked up by name, and no source here declares one.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function declaredUniforms(source) {
  const code = source.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/\/\/.*$/gm, '');
  const names = [];
  for (const [, declarators] of code.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+([^;{]+);/g)) {
    for (const declarator of declarators.split(',')) names.push(declarator.trim().replace(/\s*\[[^\]]*\]$/, ''));
  }
  return names;
}

/** Extensions answered with these constants when a test turns them on. */
const EXTENSION_CONSTANTS = Object.freeze({
  EXT_disjoint_timer_query_webgl2: { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb, TIMESTAMP_EXT: 0x8e28, QUERY_COUNTER_BITS_EXT: 0x8864 },
  KHR_parallel_shader_compile: { COMPLETION_STATUS_KHR: 0x91b1 },
  WEBGL_debug_renderer_info: { UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246 },
});

/**
 * Make one context for `canvas`.
 *
 * @param {object} canvas The canvas it belongs to (its `width` and `height` are the drawing buffer's)
 * @param {{ extensions?: string[], maxSamples?: number, limits?: Record<string, number> }} [options]
 *   `extensions`: the extensions `getExtension` hands out (none by default).
 *   `limits`: limits this GPU reports in place of the defaults below, by
 *   constant name (`{ MAX_TEXTURE_SIZE: 64 }`), as a smaller GPU reports them.
 */
export function createFakeWebGl2(canvas, { extensions = [], maxSamples = 4, limits: reported = {} } = {}) {
  const C = WEBGL2_CONSTANTS;
  /** Every call, in order: `[name, ...args]`. */
  const calls = [];
  let nextId = 1;
  const live = new Set();
  // Whether the GPU is still running what was submitted: fences do not pass.
  let gpuBusy = false;
  const made = kind => {
    const handle = { kind, id: nextId++ };
    live.add(handle);
    return handle;
  };
  const bindings = new Map();
  const textureUnits = new Map();
  let activeTexture = C.TEXTURE0;
  const capabilities = new Map([[C.DITHER, true]]);
  const state = new Map([
    [C.VIEWPORT, new Int32Array([0, 0, canvas.width, canvas.height])],
    [C.SCISSOR_BOX, new Int32Array([0, 0, canvas.width, canvas.height])],
    [C.COLOR_CLEAR_VALUE, new Float32Array(4)],
    [C.COLOR_WRITEMASK, new Array(4).fill(true)],
    [C.DEPTH_WRITEMASK, true],
    [C.BLEND_SRC_RGB, C.ONE], [C.BLEND_SRC_ALPHA, C.ONE], [C.BLEND_DST_RGB, C.ZERO], [C.BLEND_DST_ALPHA, C.ZERO],
    [C.BLEND_EQUATION_RGB, C.FUNC_ADD], [C.BLEND_EQUATION_ALPHA, C.FUNC_ADD],
    [C.DEPTH_FUNC, C.LESS], [C.CULL_FACE_MODE, C.BACK], [C.FRONT_FACE, C.CCW],
    [C.UNPACK_ALIGNMENT, 4], [C.PACK_ALIGNMENT, 4], [C.UNPACK_ROW_LENGTH, 0], [C.UNPACK_IMAGE_HEIGHT, 0],
    [C.UNPACK_SKIP_ROWS, 0], [C.UNPACK_SKIP_PIXELS, 0], [C.UNPACK_SKIP_IMAGES, 0],
    [C.UNPACK_FLIP_Y_WEBGL, false], [C.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false],
    [C.UNPACK_COLORSPACE_CONVERSION_WEBGL, C.BROWSER_DEFAULT_WEBGL],
    [C.DEPTH_CLEAR_VALUE, 1], [C.LINE_WIDTH, 1],
  ]);
  const limits = new Map([
    [C.MAX_TEXTURE_SIZE, 16384], [C.MAX_3D_TEXTURE_SIZE, 2048], [C.MAX_ARRAY_TEXTURE_LAYERS, 2048],
    [C.MAX_RENDERBUFFER_SIZE, 16384], [C.MAX_SAMPLES, maxSamples], [C.MAX_VIEWPORT_DIMS, new Int32Array([16384, 16384])],
    [C.ALIASED_POINT_SIZE_RANGE, new Float32Array([1, 1024])], [C.ALIASED_LINE_WIDTH_RANGE, new Float32Array([1, 1])],
    [C.MAX_VERTEX_ATTRIBS, 16], [C.MAX_TEXTURE_IMAGE_UNITS, 16], [C.MAX_COMBINED_TEXTURE_IMAGE_UNITS, 32],
    [C.MAX_VERTEX_TEXTURE_IMAGE_UNITS, 16], [C.MAX_DRAW_BUFFERS, 8], [C.MAX_COLOR_ATTACHMENTS, 8],
    [C.MAX_ELEMENT_INDEX, 4294967295], [C.MAX_ELEMENTS_VERTICES, 1 << 20], [C.MAX_UNIFORM_BLOCK_SIZE, 65536],
    [C.MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS, 4], [C.DEPTH_BITS, 24], [C.STENCIL_BITS, 8],
    [C.RED_BITS, 8], [C.GREEN_BITS, 8], [C.BLUE_BITS, 8], [C.ALPHA_BITS, 8],
    [C.VERSION, 'WebGL 2.0 (fake)'], [C.SHADING_LANGUAGE_VERSION, 'WebGL GLSL ES 3.00 (fake)'],
    [C.VENDOR, 'fake'], [C.RENDERER, 'fake'],
  ]);
  for (const [name, value] of Object.entries(reported)) {
    if (!limits.has(C[name])) throw new TypeError(`The fake context reports no limit ${name}.`);
    limits.set(C[name], value);
  }
  const bindingOf = target => ({
    [C.ARRAY_BUFFER]: C.ARRAY_BUFFER_BINDING,
    [C.ELEMENT_ARRAY_BUFFER]: C.ELEMENT_ARRAY_BUFFER_BINDING,
    [C.COPY_READ_BUFFER]: C.COPY_READ_BUFFER_BINDING,
    [C.COPY_WRITE_BUFFER]: C.COPY_WRITE_BUFFER_BINDING,
    [C.PIXEL_PACK_BUFFER]: C.PIXEL_PACK_BUFFER_BINDING,
    [C.PIXEL_UNPACK_BUFFER]: C.PIXEL_UNPACK_BUFFER_BINDING,
    [C.UNIFORM_BUFFER]: C.UNIFORM_BUFFER_BINDING,
    [C.TRANSFORM_FEEDBACK_BUFFER]: C.TRANSFORM_FEEDBACK_BUFFER_BINDING,
    [C.RENDERBUFFER]: C.RENDERBUFFER_BINDING,
  })[target];
  const textureBindingOf = target => ({
    [C.TEXTURE_2D]: C.TEXTURE_BINDING_2D,
    [C.TEXTURE_3D]: C.TEXTURE_BINDING_3D,
    [C.TEXTURE_2D_ARRAY]: C.TEXTURE_BINDING_2D_ARRAY,
    [C.TEXTURE_CUBE_MAP]: C.TEXTURE_BINDING_CUBE_MAP,
  })[target];
  const extensionObjects = new Map();
  // Each buffer's store size, as `bufferData` gave it.
  const bufferSizes = new Map();

  const base = {
    canvas,
    get drawingBufferWidth() { return canvas.width; },
    get drawingBufferHeight() { return canvas.height; },
    drawingBufferColorSpace: 'srgb',
    getContextAttributes: () => ({ alpha: true, antialias: false, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' }),
    isContextLost: () => false,
    getError: () => C.NO_ERROR,
    getSupportedExtensions: () => [...extensions],
    getExtension(name) {
      if (!extensions.includes(name)) return null;
      if (!extensionObjects.has(name)) {
        const extension = { ...(EXTENSION_CONSTANTS[name] ?? {}) };
        if (name === 'WEBGL_multi_draw') {
          for (const method of ['multiDrawArraysWEBGL', 'multiDrawElementsWEBGL', 'multiDrawArraysInstancedWEBGL', 'multiDrawElementsInstancedWEBGL']) {
            const draw = drawWith(method);
            extension[method] = (...args) => { record(method, args); draw(...args); };
          }
        }
        extensionObjects.set(name, extension);
      }
      return extensionObjects.get(name);
    },
    getParameter(pname) {
      if (limits.has(pname)) return limits.get(pname);
      if (state.has(pname)) {
        // A browser answers an array-valued parameter with a new array each time.
        const value = state.get(pname);
        if (ArrayBuffer.isView(value)) return value.slice();
        return Array.isArray(value) ? [value[0], value[1], value[2], value[3]] : value;
      }
      if (pname === C.ACTIVE_TEXTURE) return activeTexture;
      if (pname === C.TEXTURE_BINDING_2D || pname === C.TEXTURE_BINDING_3D || pname === C.TEXTURE_BINDING_2D_ARRAY || pname === C.TEXTURE_BINDING_CUBE_MAP) {
        return textureUnits.get(`${activeTexture}:${pname}`) ?? null;
      }
      if (pname === 0x9246 || pname === 0x9245) return 'fake';
      return bindings.get(pname) ?? null;
    },
    getShaderParameter: (_shader, pname) => (pname === C.SHADER_TYPE ? C.VERTEX_SHADER : true),
    getProgramParameter: (_program, pname) => (pname === C.ACTIVE_UNIFORMS || pname === C.ACTIVE_ATTRIBUTES || pname === C.ATTACHED_SHADERS ? 0 : true),
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
    getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
    // A name the linked program declares, an element of a declared array
    // (`u_a[2]`) included; null for any other, and for a program not linked.
    getUniformLocation: (program, name) => (
      linkedUniforms.get(program)?.has(String(name).replace(/\[\d+\]$/, '')) ? { kind: 'uniform', program, name } : null
    ),
    getAttribLocation: (_program, name) => attributeIndex(name),
    getUniformBlockIndex: () => 0,
    getFragDataLocation: () => 0,
    getActiveUniform: () => null,
    getActiveAttrib: () => null,
    getUniform: () => null,
    getVertexAttrib: () => new Float32Array(4),
    getBufferParameter: (target, pname) => (pname === C.BUFFER_SIZE ? bufferSizes.get(bindings.get(bindingOf(target)) ?? null) ?? 0 : 0),
    getTexParameter: () => 0,
    getFramebufferAttachmentParameter: () => null,
    getRenderbufferParameter: () => 0,
    getInternalformatParameter: () => new Int32Array([maxSamples]),
    checkFramebufferStatus: () => C.FRAMEBUFFER_COMPLETE,
    isEnabled: capability => capabilities.get(capability) === true,
    fenceSync: () => made('sync'),
    clientWaitSync: () => (gpuBusy ? C.TIMEOUT_EXPIRED : C.ALREADY_SIGNALED),
    getSyncParameter: (_sync, pname) => (pname === C.SYNC_STATUS ? (gpuBusy ? C.UNSIGNALED : C.SIGNALED) : 0),
    getQueryParameter: (_query, pname) => (pname === C.QUERY_RESULT_AVAILABLE ? true : 0),
    getQuery: () => null,
    readPixels() {},
    getBufferSubData() {},
  };
  const attributeNames = new Map();
  const attributeIndex = name => {
    if (!attributeNames.has(name)) attributeNames.set(name, attributeNames.size % 16);
    return attributeNames.get(name);
  };
  for (const kind of ['Buffer', 'Texture', 'Framebuffer', 'Renderbuffer', 'VertexArray', 'Program', 'Shader', 'Query', 'Sampler', 'TransformFeedback']) {
    base[`create${kind}`] = () => made(kind);
    base[`delete${kind}`] = handle => { live.delete(handle); };
    base[`is${kind}`] = handle => live.has(handle);
  }
  base.deleteSync = handle => { live.delete(handle); };
  base.isSync = handle => live.has(handle);
  base.bindBuffer = (target, buffer) => { bindings.set(bindingOf(target), buffer); };
  base.bufferData = (target, sizeOrData) => {
    const size = typeof sizeOrData === 'number' ? sizeOrData : sizeOrData?.byteLength ?? 0;
    bufferSizes.set(bindings.get(bindingOf(target)) ?? null, size);
  };
  base.bindBufferBase = (target, _index, buffer) => { bindings.set(bindingOf(target), buffer); };
  base.bindBufferRange = (target, _index, buffer) => { bindings.set(bindingOf(target), buffer); };
  base.bindFramebuffer = (target, framebuffer) => {
    if (target === C.FRAMEBUFFER || target === C.DRAW_FRAMEBUFFER) bindings.set(C.DRAW_FRAMEBUFFER_BINDING, framebuffer);
    if (target === C.FRAMEBUFFER || target === C.READ_FRAMEBUFFER) bindings.set(C.READ_FRAMEBUFFER_BINDING, framebuffer);
  };
  base.bindRenderbuffer = (target, renderbuffer) => { bindings.set(bindingOf(target), renderbuffer); };
  base.bindVertexArray = vao => { bindings.set(C.VERTEX_ARRAY_BINDING, vao); };
  // The attribute state each vertex array records (null: the default one):
  // which attributes are enabled, and the buffer and layout each reads.
  const attributeStates = new Map();
  const attributesOf = vao => {
    if (!attributeStates.has(vao)) attributeStates.set(vao, { enabled: new Set(), pointers: new Map(), divisors: new Map() });
    return attributeStates.get(vao);
  };
  // Every change of attribute state: which vertex array it went into, and
  // the program bound when it was made.
  const attributeWrites = [];
  const boundAttributes = (name, index) => {
    const vertexArray = bindings.get(C.VERTEX_ARRAY_BINDING) ?? null;
    attributeWrites.push({ name, index, vertexArray, program: bindings.get(C.CURRENT_PROGRAM) ?? null });
    return attributesOf(vertexArray);
  };
  base.enableVertexAttribArray = index => { boundAttributes('enableVertexAttribArray', index).enabled.add(index); };
  base.disableVertexAttribArray = index => { boundAttributes('disableVertexAttribArray', index).enabled.delete(index); };
  const pointerWith = (name, integer) => (index, size, type, ...layout) => {
    boundAttributes(name, index).pointers.set(index, { buffer: bindings.get(C.ARRAY_BUFFER_BINDING) ?? null, size, type, integer, layout: layout.join(',') });
  };
  base.vertexAttribPointer = pointerWith('vertexAttribPointer', false);
  base.vertexAttribIPointer = pointerWith('vertexAttribIPointer', true);
  base.vertexAttribDivisor = (index, divisor) => { boundAttributes('vertexAttribDivisor', index).divisors.set(index, divisor); };
  base.bindTransformFeedback = (_target, feedback) => { bindings.set(C.TRANSFORM_FEEDBACK_BINDING, feedback); };
  base.bindSampler = (_unit, sampler) => { bindings.set(C.SAMPLER_BINDING, sampler); };
  base.useProgram = program => { bindings.set(C.CURRENT_PROGRAM, program); };
  base.activeTexture = unit => { activeTexture = unit; };
  base.bindTexture = (target, texture) => { textureUnits.set(`${activeTexture}:${textureBindingOf(target)}`, texture); };
  base.enable = capability => { capabilities.set(capability, true); };
  base.disable = capability => { capabilities.set(capability, false); };
  // The setters write the state they keep in place: a call allocates nothing
  // a test of what the code allocates would count.
  const setFour = (pname, a, b, c, d) => {
    const value = state.get(pname);
    value[0] = a; value[1] = b; value[2] = c; value[3] = d;
  };
  base.viewport = (x, y, width, height) => { setFour(C.VIEWPORT, x, y, width, height); };
  base.scissor = (x, y, width, height) => { setFour(C.SCISSOR_BOX, x, y, width, height); };
  base.clearColor = (r, g, b, a) => { setFour(C.COLOR_CLEAR_VALUE, r, g, b, a); };
  base.colorMask = (r, g, b, a) => { setFour(C.COLOR_WRITEMASK, r, g, b, a); };
  // What each program is linked from, so a test names a draw by its shaders.
  const shaderSources = new Map();
  const attachedShaders = new Map();
  base.shaderSource = (shader, source) => { shaderSources.set(shader, source); };
  base.attachShader = (program, shader) => {
    if (!attachedShaders.has(program)) attachedShaders.set(program, []);
    attachedShaders.get(program).push(shader);
  };
  // The uniforms each program declares, as its shaders said them when it was linked.
  const linkedUniforms = new Map();
  base.linkProgram = program => {
    linkedUniforms.set(program, new Set((attachedShaders.get(program) ?? []).flatMap(shader => declaredUniforms(shaderSources.get(shader) ?? ''))));
  };
  // Copied as a literal: what the fake keeps is no array a test counts.
  const four = value => [value[0], value[1], value[2], value[3]];
  // Every draw, with the state it ran under.
  const draws = [];
  const drawWith = name => (...args) => {
    draws.push({
      name,
      args,
      program: bindings.get(C.CURRENT_PROGRAM) ?? null,
      vertexArray: bindings.get(C.VERTEX_ARRAY_BINDING) ?? null,
      framebuffer: bindings.get(C.DRAW_FRAMEBUFFER_BINDING) ?? null,
      viewport: four(state.get(C.VIEWPORT)),
      scissor: capabilities.get(C.SCISSOR_TEST) === true ? four(state.get(C.SCISSOR_BOX)) : null,
      depthTest: capabilities.get(C.DEPTH_TEST) === true,
      rasterizerDiscard: capabilities.get(C.RASTERIZER_DISCARD) === true,
    });
  };
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
    base[name] = drawWith(name);
  }
  base.depthMask = flag => { state.set(C.DEPTH_WRITEMASK, flag); };
  base.depthFunc = func => { state.set(C.DEPTH_FUNC, func); };
  base.blendFunc = (source, destination) => { base.blendFuncSeparate(source, destination, source, destination); };
  base.blendFuncSeparate = (srcRgb, dstRgb, srcAlpha, dstAlpha) => {
    state.set(C.BLEND_SRC_RGB, srcRgb); state.set(C.BLEND_DST_RGB, dstRgb);
    state.set(C.BLEND_SRC_ALPHA, srcAlpha); state.set(C.BLEND_DST_ALPHA, dstAlpha);
  };
  base.blendEquation = mode => { base.blendEquationSeparate(mode, mode); };
  base.blendEquationSeparate = (rgb, alpha) => { state.set(C.BLEND_EQUATION_RGB, rgb); state.set(C.BLEND_EQUATION_ALPHA, alpha); };
  base.pixelStorei = (pname, value) => { state.set(pname, value); };

  /** Keep one call as `[name, ...args]`, made without an array method or an iterator. */
  const record = (name, args) => {
    const entry = [name];
    for (let index = 0; index < args.length; index++) entry[index + 1] = args[index];
    calls.push(entry);
  };
  const recorded = new Map();
  const gl = new Proxy(base, {
    get(target, property, receiver) {
      if (typeof property !== 'string') return Reflect.get(target, property, receiver);
      if (Object.hasOwn(target, property) || property in target) {
        const value = Reflect.get(target, property, receiver);
        if (typeof value !== 'function') return value;
        if (!recorded.has(property) || recorded.get(property).inner !== value) {
          const call = function (...args) {
            record(property, args);
            return Reflect.apply(value, this === gl ? target : this, args);
          };
          recorded.set(property, { inner: value, call });
        }
        return recorded.get(property).call;
      }
      if (Object.hasOwn(C, property)) return C[property];
      if (/^[a-z]/.test(property)) {
        // Every other method of the context: accepted, recorded, no answer.
        const call = (...args) => { record(property, args); };
        target[property] = (..._args) => undefined;
        recorded.set(property, { inner: target[property], call });
        return call;
      }
      return undefined;
    },
    set(target, property, value) {
      // A caller that wraps a method on the instance (the GL state shadow) wraps the recorded one.
      target[property] = value;
      recorded.delete(property);
      if (typeof value === 'function') recorded.set(property, { inner: value, call: value });
      return true;
    },
  });
  return {
    gl,
    calls,
    draws,
    attributeWrites,
    /**
     * The attribute state vertex array `vao` records (null: the default one),
     * as a value that compares with `deepEqual`.
     */
    attributeState(vao = null) {
      const state = attributesOf(vao);
      return {
        enabled: [...state.enabled].sort((a, b) => a - b),
        pointers: [...state.pointers].sort((a, b) => a[0] - b[0]),
        divisors: [...state.divisors].sort((a, b) => a[0] - b[0]),
      };
    },
    /** The vertex array bound now. */
    boundVertexArray: () => bindings.get(C.VERTEX_ARRAY_BINDING) ?? null,
    /** The uniform names a program declares, as it was linked (empty for one never linked). */
    programUniforms(program) {
      return [...(linkedUniforms.get(program) ?? [])].sort();
    },
    /** The sources a program was linked from, in the order attached. */
    programSources(program) {
      return (attachedShaders.get(program) ?? []).map(shader => shaderSources.get(shader) ?? '');
    },
    /** The objects made and not deleted. */
    live,
    /** Hold every fence unpassed (the GPU still runs the frames), or let them pass. */
    setGpuBusy(busy) { gpuBusy = busy; },
  };
}

/**
 * The uniform values each draw of `context` since call `from` was given,
 * by uniform name, as `{ program, values: Map<name, number[]> }` a draw:
 * what was set on the draw's program before it, copied when set.
 *
 * @param {ReturnType<typeof createFakeWebGl2>} context
 * @param {number} [from]
 */
export function drawUniforms(context, from = 0) {
  const byProgram = new Map();
  let program = null;
  const draws = [];
  for (const [name, ...args] of context.calls.slice(from)) {
    if (name === 'useProgram') {
      program = args[0];
    } else if (name.startsWith('uniform') && args[0]?.program !== undefined) {
      const location = args[0];
      if (!byProgram.has(location.program)) byProgram.set(location.program, new Map());
      const value = name.startsWith('uniformMatrix') ? args[2] : name.endsWith('v') ? args[1] : args.slice(1);
      byProgram.get(location.program).set(location.name, Array.from(value));
    } else if (name.startsWith('draw') && program !== null) {
      draws.push({ program, values: new Map(byProgram.get(program) ?? []) });
    }
  }
  return draws;
}
