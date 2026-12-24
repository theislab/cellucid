/**
 * What the velocity overlay's passes draw, read back from the GPU.
 *
 * - The full-screen passes place their quad by the vertex index they read from
 *   attribute zero, a buffer the overlay owns (desktop OpenGL in Firefox needs
 *   attribute zero to feed the program, not only to be enabled).
 * - Every pass that reads the trail or the bloom (the fade, the bloom's
 *   threshold, the composite) draws a texel past the finite ceiling
 *   (`TRAIL_ENERGY_CEILING`), an infinite one included, exactly as the
 *   ceiling: a half-float sum can overflow, and an infinite channel times a
 *   zero weight is NaN.
 * - Each blur's response to one lit texel is its weights (`BLOOM_BLUR_WEIGHTS`,
 *   `ANAMORPHIC_BLUR_WEIGHTS`, from one normalized Gaussian), every tap.
 * - The composite tone-maps the luminance and keeps the hue: a teal brighter
 *   than the display moves toward white along its own hue, where a curve
 *   applied channel by channel would hold its red at black and draw it cyan.
 * - A step of a still picture draws what a frame of the moving flow draws,
 *   times the step's weight (`u_weight`), channel by channel.
 * - A particle is as wide in CSS pixels on a 2× screen as on a 1× one: its
 *   size, read back from the particle vertex shader by transform feedback,
 *   is twice as many drawn pixels at twice the pixel ratio, at every size
 *   scaling and at its bounds.
 * - The glow of a picture is the same on a 2× screen as on a 1× one: the
 *   overlay's own bloom passes, over the same trails at each ratio, leave the
 *   same texels.
 *
 * Each pass is drawn unblended into a float target (an 8-bit one for the
 * composite, which writes display values) and compared exactly: the weights
 * of a still picture's steps are powers of two, so their products are exact.
 */
import { expect, test } from './helpers/test.mjs';
import { untilSame } from './helpers/settled-frame.mjs';

const WEBGL_HARNESS = '/tests/browser/fixtures/webgl-harness.html';

/** An odd target, so its middle texel is the center of the view. */
const SIZE = 33;

/** The identity of the renderer behind the harness page's WebGL2 contexts (`settled-frame.mjs` `rendererOf`). */
function harnessRenderer(page) {
  return page.evaluate(async () => {
    const { rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const gl = document.createElement('canvas').getContext('webgl2');
    const identity = rendererOf(gl);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return identity;
  });
}

/**
 * Run `cases` in the page, each a pass drawn over a fresh target from an input
 * texture (`input`: [x, y, r, g, b, a] texels on black, float32) with the
 * uniforms given, and read the target back as floats (or bytes, for a `bytes`
 * case). Runs in the page.
 */
async function drawPasses(page, cases) {
  return page.evaluate(async ({ cases, size }) => {
    const velocity = await import('/assets/js/rendering/overlays/velocity/velocity-shaders.js');
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const gl = canvas.getContext('webgl2', { antialias: false });
    if (gl.getExtension('EXT_color_buffer_float') === null) throw new Error('no float color targets');
    const compile = (vertexSource, fragmentSource) => {
      const program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      return program;
    };
    const RED = '#version 300 es\nprecision highp float;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0, 0.0, 0.0, 1.0); }\n';
    // One particle at the center, as the particle vertex shader hands it to
    // the fragment shader: fresh, unfogged, at the speed and size given.
    const PARTICLE_VS = `#version 300 es
precision highp float;
uniform float u_size;
uniform float u_speed;
out float v_age;
out float v_speedNorm;
out float v_alpha;
out float v_fogFactor;
out float v_depth;
out vec3 v_velocity;
out float v_pointSize;
void main() {
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
  gl_PointSize = u_size;
  v_age = 0.3;
  v_speedNorm = u_speed;
  v_alpha = 1.0;
  v_fogFactor = 1.0;
  v_depth = 0.5;
  v_velocity = vec3(1.0, 0.5, 0.0);
  v_pointSize = u_size;
}
`;
    const programs = {
      quad: compile(velocity.FULLSCREEN_VS, RED),
      fade: compile(velocity.FULLSCREEN_VS, velocity.TRAIL_FADE_FS),
      threshold: compile(velocity.FULLSCREEN_VS, velocity.THRESHOLD_FS),
      blur: compile(velocity.FULLSCREEN_VS, velocity.BLUR_FS),
      anamorphic: compile(velocity.FULLSCREEN_VS, velocity.ANAMORPHIC_BLUR_FS),
      composite: compile(velocity.FULLSCREEN_VS, velocity.COMPOSITE_FS),
      particle: compile(PARTICLE_VS, velocity.PARTICLE_RENDER_FS),
    };
    // The full-screen passes' vertex indices, in the buffer attribute zero reads.
    const vertexIds = gl.createBuffer();
    const quad = gl.createVertexArray();
    gl.bindVertexArray(quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexIds);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const texture = (internalFormat, format, type, data, width = size, height = size) => {
      const made = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, made);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, data);
      for (const [name, value] of [
        [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ]) gl.texParameteri(gl.TEXTURE_2D, name, value);
      return made;
    };
    const inputOf = texels => {
      const data = new Float32Array(size * size * 4);
      for (const [x, y, ...rgba] of texels) data.set(rgba.map(Number), (y * size + x) * 4);
      return texture(gl.RGBA32F, gl.RGBA, gl.FLOAT, data);
    };
    // A two-texel colormap: slow blue, fast yellow.
    const colormap = texture(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([40, 60, 200, 255, 250, 230, 30, 255]), 2, 1);

    const floatTarget = texture(gl.RGBA32F, gl.RGBA, gl.FLOAT, null);
    const byteTarget = texture(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer();

    const draw = ({ program: name, input = [], bloom = [], uniforms = {}, vertexIdsGiven = [0, 1, 2, 3], bytes = false }) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bytes ? byteTarget : floatTarget, 0);
      gl.viewport(0, 0, size, size);
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const program = programs[name];
      gl.useProgram(program);
      const location = uniform => gl.getUniformLocation(program, uniform);
      const made = [inputOf(input), inputOf(bloom)];
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, made[0]);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, name === 'particle' ? colormap : made[1]);
      for (const sampler of ['u_previousFrame', 'u_source', 'u_trailTex']) gl.uniform1i(location(sampler), 0);
      for (const sampler of ['u_bloomTex', 'u_colormapTex']) gl.uniform1i(location(sampler), 1);
      for (const [uniform, value] of Object.entries(uniforms)) {
        if (Array.isArray(value)) gl[`uniform${value.length}fv`](location(uniform), value);
        else gl.uniform1f(location(uniform), value);
      }
      if (name === 'particle') {
        gl.bindVertexArray(null);
        gl.drawArrays(gl.POINTS, 0, 1);
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexIds);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertexIdsGiven), gl.STATIC_DRAW);
        gl.bindVertexArray(quad);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
      }
      const pixels = bytes ? new Uint8Array(size * size * 4) : new Float32Array(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, bytes ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
      for (const each of made) gl.deleteTexture(each);
      return { error: gl.getError(), pixels: Array.from(pixels, value => (Number.isFinite(value) ? value : String(value))) };
    };
    const drawn = cases.map(each => ({ what: each.what, ...draw(each) }));
    const attributeZero = gl.getAttribLocation(programs.quad, 'a_vertexId');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { drawn, attributeZero };
  }, { cases, size: SIZE });
}

const MIDDLE = (SIZE - 1) / 2;
/** The four channels of the texel at `x`, `y`. */
const texel = (pixels, x, y) => pixels.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 4);

test('the full-screen passes place their quad by the vertex index attribute zero holds', async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
  const { drawn, attributeZero } = await drawPasses(page, [
    { what: 'indices', program: 'quad', bytes: true },
    // Every vertex reads index 0: the quad collapses to one corner and draws nothing.
    { what: 'one index', program: 'quad', bytes: true, vertexIdsGiven: [0, 0, 0, 0] },
  ]);
  expect(attributeZero).toBe(0);
  const [indices, oneIndex] = drawn;
  expect(indices.error).toBe(0);
  expect(oneIndex.error).toBe(0);
  const red = [255, 0, 0, 255];
  for (let index = 0; index < SIZE * SIZE; index++) {
    expect(indices.pixels.slice(index * 4, index * 4 + 4)).toEqual(red);
  }
  expect(oneIndex.pixels.every(value => value === 0)).toBe(true);
});

test('every pass that reads the trail or the bloom draws a texel past the ceiling, an infinite one too, as the ceiling', async ({ page }) => {
  const { TRAIL_ENERGY_CEILING } = await import('../../assets/js/rendering/overlays/velocity/velocity-shaders.js');
  await page.goto(WEBGL_HARNESS);
  const ceiling = TRAIL_ENERGY_CEILING;
  const fade = { u_fadeR: 0.75, u_fadeG: 0.5, u_fadeB: 0.25, u_fadeAlpha: 0.5, u_frameScale: 1 };
  const threshold = { u_threshold: 0.8, u_softness: 0.5, u_knee: 0.5, u_taps: 1, u_texel: [1 / SIZE, 1 / SIZE] };
  // A neutral grade: what the composite draws is its tone curve and its bloom.
  const composite = {
    u_opacity: 1, u_gamma: 1, u_bloomStrength: 0.5, u_exposure: 1, u_contrast: 1, u_saturation: 1, u_time: 0,
    u_vignette: 0, u_filmGrain: 0, u_chromaticAberration: 0, u_colorTint: [1, 1, 1], u_highlights: 1, u_shadows: 1,
  };
  // Every color channel at or past the ceiling, so each is drawn as the ceiling.
  const at = value => [[MIDDLE, MIDDLE, value, value, value, 1]];
  const cases = [];
  for (const [program, uniforms, bytes] of [['fade', fade, false], ['threshold', threshold, false], ['composite', composite, true]]) {
    for (const value of ['Infinity', 4 * ceiling, ceiling]) {
      cases.push({ what: `${program} ${value}`, program, uniforms, bytes, input: at(value), bloom: at(value) });
    }
  }
  const { drawn } = await drawPasses(page, cases);
  for (let index = 0; index < drawn.length; index += 3) {
    const [infinite, past, at] = drawn.slice(index, index + 3);
    for (const entry of [infinite, past, at]) expect(entry.error, entry.what).toBe(0);
    const drawnAt = texel(at.pixels, MIDDLE, MIDDLE);
    expect(drawnAt.every(value => typeof value === 'number'), at.what).toBe(true);
    expect(drawnAt.some(value => value > 0), at.what).toBe(true);
    expect(texel(infinite.pixels, MIDDLE, MIDDLE), infinite.what).toEqual(drawnAt);
    expect(texel(past.pixels, MIDDLE, MIDDLE), past.what).toEqual(drawnAt);
  }
});

test('each blur answers one lit texel with its weights, every tap', async ({ page }) => {
  const { ANAMORPHIC_BLUR_WEIGHTS, BLOOM_BLUR_WEIGHTS } = await import('../../assets/js/rendering/overlays/velocity/velocity-shaders.js');
  await page.goto(WEBGL_HARNESS);
  const lit = [[MIDDLE, MIDDLE, 1, 1, 1, 1]];
  const { drawn } = await drawPasses(page, [
    { what: 'bloom', program: 'blur', input: lit, uniforms: { u_blurStep: [1 / SIZE, 0] } },
    { what: 'anamorphic', program: 'anamorphic', input: lit, uniforms: { u_anamorphicRatio: 1, u_blurStep: [1 / SIZE, 1 / SIZE] } },
  ]);
  const [bloom, anamorphic] = drawn;
  expect(bloom.error).toBe(0);
  expect(anamorphic.error).toBe(0);
  // As float32, as the shader holds them and multiplies them.
  const f = Math.fround;
  const row = (pixels, y) => Array.from({ length: SIZE }, (_, x) => texel(pixels, x, y)[0]);
  const expectedBloom = Array.from({ length: SIZE }, (_, x) => {
    const tap = Math.abs(x - MIDDLE);
    return tap < BLOOM_BLUR_WEIGHTS.length ? f(BLOOM_BLUR_WEIGHTS[tap]) : 0;
  });
  expect(row(bloom.pixels, MIDDLE)).toEqual(expectedBloom);
  expect(row(bloom.pixels, MIDDLE - 1).every(value => value === 0), 'a horizontal pass reads no other row').toBe(true);
  // The anamorphic pass: 0.7 of each tap along the row, 0.3 along the column.
  const along = share => Array.from({ length: SIZE }, (_, at) => {
    const tap = Math.abs(at - MIDDLE);
    if (tap === 0) return f(ANAMORPHIC_BLUR_WEIGHTS[0]);
    return tap < ANAMORPHIC_BLUR_WEIGHTS.length ? f(f(ANAMORPHIC_BLUR_WEIGHTS[tap]) * f(share)) : 0;
  });
  expect(row(anamorphic.pixels, MIDDLE)).toEqual(along(0.7));
  expect(Array.from({ length: SIZE }, (_, y) => texel(anamorphic.pixels, MIDDLE, y)[0])).toEqual(along(0.3));
});

test('the composite keeps a color\'s hue: a teal past the display\'s range moves toward white, never through cyan', async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
  const grade = {
    u_opacity: 1, u_gamma: 1, u_bloomStrength: 0, u_exposure: 1, u_saturation: 1, u_time: 0,
    u_vignette: 0, u_filmGrain: 0, u_chromaticAberration: 0, u_colorTint: [1, 1, 1], u_highlights: 1, u_shadows: 1,
  };
  const teal = brightness => [[MIDDLE, MIDDLE, 0, brightness, brightness, 1]];
  const { drawn } = await drawPasses(page, [
    { what: 'dim', program: 'composite', bytes: true, input: teal(0.1), uniforms: { ...grade, u_contrast: 1 } },
    { what: 'bright', program: 'composite', bytes: true, input: teal(3), uniforms: { ...grade, u_contrast: 1 } },
    // The contrast curve works on display values, after the tone curve: it bends no hue either.
    { what: 'bright, contrast', program: 'composite', bytes: true, input: teal(3), uniforms: { ...grade, u_contrast: 1.5 } },
  ]);
  for (const entry of drawn) expect(entry.error, entry.what).toBe(0);
  const [dim, ...bright] = drawn.map(entry => texel(entry.pixels, MIDDLE, MIDDLE));
  // A teal within the display's range stays teal: its red is the tone curve's lift of black.
  expect(dim[0]).toBeLessThan(dim[1] / 4);
  for (const [r, g, b] of bright) {
    // Green and blue alike, whatever the curve does to them: the hue holds.
    expect(g).toBe(b);
    // Past the display's range it moves toward white along its hue: the red
    // rises with the luminance. Channel by channel, red would stay near black.
    expect(r).toBeGreaterThan(g / 2);
  }
});

test('a step of a still picture draws what a frame of the flow draws, times its weight, channel by channel', async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
  const particle = weight => ({
    what: `weight ${weight}`, program: 'particle',
    uniforms: { u_size: 15, u_speed: 0.7, u_intensity: 1.3, u_glowAmount: 0.6, u_coreSharpness: 0.5, u_cometStretch: 0.8, u_weight: weight },
  });
  // Powers of two, so each product is exact.
  const weight = [0.5, 0.25, 0.125, 0.0625];
  // The frame and the step, drawn in turn in one context: on a software
  // renderer a round draws them once more before the pair compared, until
  // they agree (`helpers/settled-frame.mjs`).
  const { verdict, captures: [flow, step] } = await untilSame({
    draw: async round => (await drawPasses(page, Array.from({ length: round + 1 }, () => [particle([1, 1, 1, 1]), particle(weight)]).flat())).drawn.slice(-2),
    compare: ([frame, still]) => {
      const differ = still.pixels.filter((value, index) => value !== frame.pixels[index] * weight[index % 4]).length;
      return differ === 0 ? null : `${differ} channels of the step differ from the frame times its weight`;
    },
    timeout: test.info().config.metadata.expectTimeoutMs,
    renderer: await harnessRenderer(page),
  });
  expect(flow.error).toBe(0);
  expect(step.error).toBe(0);
  expect(flow.pixels.filter(value => value > 0).length, 'the particle is drawn').toBeGreaterThan(100);
  expect(verdict).toBeNull();
});

test('a particle is as wide in CSS pixels on a 2× screen as on a 1× one, at every size scaling and at its bounds', async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
  const measured = await page.evaluate(async () => {
    const velocity = await import('/assets/js/rendering/overlays/velocity/velocity-shaders.js');
    const gl = document.createElement('canvas').getContext('webgl2');
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, velocity.PARTICLE_RENDER_VS], [gl.FRAGMENT_SHADER, velocity.PARTICLE_RENDER_FS]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.transformFeedbackVaryings(program, ['v_pointSize'], gl.SEPARATE_ATTRIBS);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const u = name => gl.getUniformLocation(program, name);
    // Samplers of two types may not share a unit, even unread.
    gl.uniform1i(u('u_alphaTex'), 1);
    gl.uniform1i(u('u_colormapTex'), 2);
    // One particle at the origin, 4 units in front of the eye, at half the
    // field's largest speed, aged past its birth burst and before its fade.
    // Attribute zero from a buffer (desktop OpenGL in Firefox needs it fed).
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.vertexAttrib3f(1, 0.6, 0.8, 0);
    gl.vertexAttrib1f(2, 0.3);
    gl.vertexAttribI4ui(3, 0, 0, 0, 0);
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const out = gl.createBuffer();
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
    gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, 4, gl.STREAM_READ);
    gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
    const feedback = gl.createTransformFeedback();
    const sizeAt = ({ ratio, sizeAttenuation, particleSize }) => {
      gl.uniformMatrix4fv(u('u_mvpMatrix'), false, identity);
      gl.uniformMatrix4fv(u('u_viewMatrix'), false, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -4, 1]);
      gl.uniformMatrix4fv(u('u_modelMatrix'), false, identity);
      gl.uniform3f(u('u_cameraPosition'), 0, 0, 4);
      gl.uniform1f(u('u_viewportHeight'), 480 * ratio);
      gl.uniform1f(u('u_fov'), 1);
      gl.uniform1f(u('u_sizeAttenuation'), sizeAttenuation);
      gl.uniform1f(u('u_rasterScale'), 1);
      // As the particle pass hands them: sizes in CSS pixels and the ratio
      // (point-sprite-contract.test.mjs holds the pass to it).
      gl.uniform1f(u('u_particleSize'), particleSize);
      gl.uniform1f(u('u_minSize'), 0.5);
      gl.uniform1f(u('u_maxSize'), 30);
      gl.uniform1f(u('u_pointPixelRatio'), ratio);
      gl.uniform1f(u('u_cometStretch'), 0);
      gl.uniform1f(u('u_invMaxMagnitude'), 0.5);
      gl.uniform1i(u('u_useAlphaTex'), 0);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, 1);
      gl.endTransformFeedback();
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.disable(gl.RASTERIZER_DISCARD);
      const size = new Float32Array(1);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, size);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
      return size[0];
    };
    // Within its bounds at each size scaling; above its largest and below its
    // smallest with none.
    const looks = [
      { name: 'fixed', sizeAttenuation: 0, particleSize: 3 },
      { name: 'half perspective', sizeAttenuation: 0.5, particleSize: 3 },
      { name: 'perspective', sizeAttenuation: 1, particleSize: 3 },
      { name: 'at the largest', sizeAttenuation: 0, particleSize: 60 },
      { name: 'at the smallest', sizeAttenuation: 0, particleSize: 0.2 },
    ];
    const sizes = looks.map(look => ({
      name: look.name,
      one: sizeAt({ ...look, ratio: 1 }),
      two: sizeAt({ ...look, ratio: 2 }),
    }));
    return { sizes, error: gl.getError() };
  });
  expect(measured.error).toBe(0);
  for (const { name, one, two } of measured.sizes) {
    expect(one, `${name}: drawn`).toBeGreaterThan(0);
    // Twice the pixel ratio is twice the drawn pixels: a power of two, so exact.
    expect(two, `${name}: ${one} drawn px at 1×, ${two} at 2×`).toBe(2 * one);
  }
  // The fixed size is the particle size times its speed factor (0.85 at half the largest speed), in CSS pixels.
  expect(measured.sizes[0].one).toBeCloseTo(3 * 0.85, 5);
  expect(measured.sizes[3].one).toBe(30);
  expect(measured.sizes[4].one).toBe(0.5);
});

test('the glow of a picture is the same on a 2× screen as on a 1× one', async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
  const glows = await page.evaluate(async () => {
    const { VelocityOverlay } = await import('/assets/js/rendering/overlays/velocity/velocity-overlay.js');
    // A pane of 64 × 64 CSS pixels: a one-pixel trail, a wide one and a spot, brighter than the glow's threshold.
    const side = 64;
    const lit = [[20, 10, 1, 30, [4, 2, 1]], [34, 40, 12, 3, [1, 4, 2]], [44, 18, 4, 4, [8, 8, 2]]];
    return [1, 2].map(ratio => {
      const gl = document.createElement('canvas').getContext('webgl2', { antialias: false });
      const overlay = new VelocityOverlay(gl, {});
      overlay.init();
      const drawn = side * ratio;
      const fbos = overlay._ensureFBOs('live', drawn, drawn, ratio);
      const trail = new Float32Array(drawn * drawn * 4);
      for (const [left, bottom, width, height, rgb] of lit) {
        for (let y = bottom * ratio; y < (bottom + height) * ratio; y++) {
          for (let x = left * ratio; x < (left + width) * ratio; x++) trail.set([...rgb, 1], (y * drawn + x) * 4);
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, fbos.trail[0]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, drawn, drawn, gl.RGBA, gl.FLOAT, trail);
      overlay._passBloom(fbos, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos.bloomFramebuffers[fbos.glowIdx]);
      const texels = new Float32Array(fbos.bloomWidth * fbos.bloomHeight * 4);
      gl.readPixels(0, 0, fbos.bloomWidth, fbos.bloomHeight, gl.RGBA, gl.FLOAT, texels);
      const error = gl.getError();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return { size: [fbos.bloomWidth, fbos.bloomHeight], texels: Array.from(texels), error };
    });
  });
  const [one, two] = glows;
  expect([one.error, two.error]).toEqual([0, 0]);
  expect(two.size).toEqual(one.size);
  // The glow reaches past what is lit: more texels than the lit ones cover.
  expect(one.texels.filter((value, index) => index % 4 === 1 && value > 0).length).toBeGreaterThan(200);
  expect(two.texels.filter((value, index) => value !== one.texels[index]).length, 'channels that differ').toBe(0);
});
