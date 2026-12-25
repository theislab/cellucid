/**
 * What the point programs draw, read back from the GPU.
 *
 * - Every program that draws a cell's sprite (the Full and Sculpted pass, the
 *   Light and Ultra-light pass, the centroid markers, the highlight) draws it
 *   at `pointSpriteSize` of rendering/point-sprite.js: its perspective size,
 *   its plain size, the mix of the two, and the cap it is given, never a cap
 *   of its own. The highlight draws its ring at its dot's size times its
 *   scale, bounded only by the GPU's largest point.
 * - The highlight draws its dot in the highlight color and its ring in the
 *   ring color, in every quality's style: the torus (Full, Sculpted), the flat
 *   circle (Light, the ink) and the flat square (Ultra-light).
 * - A hidden cell draws nothing: every live point vertex shader moves it out
 *   of the view before it is drawn (a point of size 0 is drawn a pixel wide),
 *   and behind that, the fragment shaders of the passes that write depth
 *   discard it, leaving the depth they found.
 * - Each point fragment shader draws its disc and nothing past it: the depth
 *   passes discard the corners, the passes without depth write zero there,
 *   which the straight-alpha blend leaves as the destination it found;
 *   Ultra-light fills its square. Light draws the cell's own color and
 *   opacity; a sculpted sphere's center shows the legend color, and its depth
 *   pass antialiases through coverage (a mask when multisampled, the outer
 *   half of the rim discarded otherwise), never through a blended rim.
 *
 * - A point size counts CSS pixels: at the largest point size (the cap,
 *   `pointSpriteCap`) and below it (`u_pointPixelRatio`) the cells are as wide on
 *   a 2× screen as on a 1× one.
 *
 * A sprite of an even width whose center is a pixel corner covers exactly that
 * many pixels in a row, so each width is compared exactly; the colors are
 * written unblended and compared byte for byte. A sprite of an odd width at
 * the center of an odd window covers whole pixels, the middle one at the
 * sprite's center.
 */
import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { WITHOUT_NOTICES } from './helpers/what-pages-said.mjs';

const WEBGL_HARNESS = '/tests/browser/fixtures/webgl-harness.html';

/** A canvas of even size, so the center of the view is a pixel corner. */
const SIZE = 256;

/**
 * Draw one point at the center of the view at `eyeDepth`, with each program,
 * and read the row through its center. Runs in the page.
 */
async function drawPoints(page, cases) {
  return page.evaluate(async ({ cases, size }) => {
    const shaders = await import('/assets/js/rendering/shaders/high-perf-shaders.js');
    const centroids = await import('/assets/js/rendering/shaders/centroid-shaders.js');
    const sprite = await import('/assets/js/rendering/point-sprite.js');
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    document.body.append(canvas);
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false, preserveDrawingBuffer: true });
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
    // The vertex shader alone decides the sprite: every fragment it covers is white.
    const SOLID = '#version 300 es\nprecision highp float;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }\n';
    const programs = {
      full: compile(shaders.HP_VS_FULL, SOLID),
      light: compile(shaders.HP_VS_LIGHT, SOLID),
      centroid: compile(centroids.CENTROID_VS, SOLID),
      highlightSprite: compile(shaders.HP_VS_HIGHLIGHT, SOLID),
      highlight: compile(shaders.HP_VS_HIGHLIGHT, shaders.HP_FS_HIGHLIGHT),
    };
    // One opaque cell at the origin.
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array([255, 255, 255, 255]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 4, 0);

    // Column-major: the view moves the cell `depth` in front of the eye; the
    // projection keeps x and y and puts every point at w = 1.
    const view = depth => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -depth, 1]);
    const flat = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

    const draw = ({ program: name, eyeDepth, sprite: uniforms, highlight = null }) => {
      const program = programs[name];
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, size, size);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.clearColor(0, 0, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      const at = uniform => gl.getUniformLocation(program, uniform);
      gl.uniformMatrix4fv(at('u_modelViewMatrix'), false, view(eyeDepth));
      gl.uniformMatrix4fv(at('u_projectionMatrix'), false, flat);
      gl.uniformMatrix4fv(at('u_viewMatrix'), false, view(eyeDepth));
      gl.uniformMatrix4fv(at('u_modelMatrix'), false, identity);
      gl.uniformMatrix4fv(at('u_mvpMatrix'), false, view(eyeDepth).map((value, index) => (index === 10 || index === 14 ? 0 : value)));
      gl.uniform1f(at('u_pointSize'), uniforms.pointSize);
      gl.uniform1f(at('u_pointScale'), uniforms.pointScale);
      gl.uniform1f(at('u_sizeAttenuation'), uniforms.sizeAttenuation);
      gl.uniform1f(at('u_pointSizeMax'), uniforms.pointSizeMax);
      gl.uniform1f(at('u_pointPixelRatio'), uniforms.pixelRatio);
      // The samplers of different kinds on units of their own, never sampled (no alpha texture).
      gl.uniform1i(at('u_alphaTex'), 0);
      gl.uniform1i(at('u_lodIndexTex'), 1);
      gl.uniform1i(at('u_useAlphaTex'), 0);
      gl.uniform1i(at('u_drawPass'), 0);
      gl.uniform1f(at('u_yieldDepth'), 0);
      gl.uniform1f(at('u_fogScale'), 0);
      gl.uniform1f(at('u_fogNear'), 0);
      if (highlight !== null) {
        gl.uniform1f(at('u_highlightScale'), highlight.scale);
        gl.uniform1f(at('u_gpuPointSizeMax'), highlight.gpuPointSizeMax);
        gl.uniform1f(at('u_pixelsPerScreenPixel'), highlight.pixelsPerScreenPixel ?? 1);
        gl.uniform3fv(at('u_highlightColor'), highlight.dot ?? [1, 1, 1]);
        gl.uniform3fv(at('u_highlightRingColor'), highlight.ring ?? [1, 1, 1]);
        gl.uniform1f(at('u_ringWidth'), highlight.ringWidth ?? 0);
        gl.uniform1f(at('u_ringStyle'), highlight.ringStyle ?? 0);
        // At rest: no pulse, no lighting, so each region is its color alone.
        gl.uniform1f(at('u_time'), 0);
        gl.uniform1f(at('u_glow'), 0);
        gl.uniform1f(at('u_lightingStrength'), 0);
        gl.uniform3f(at('u_lightDir'), 0, 0, 1);
        gl.uniform3f(at('u_halfDir'), 0, 0, 1);
      }
      gl.drawArrays(gl.POINTS, 0, 1);
      const row = new Uint8Array(size * 4);
      gl.readPixels(0, size / 2, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
      const error = gl.getError();
      // The row as runs of one color: [r, g, b, a, length].
      const runs = [];
      for (let x = 0; x < size; x++) {
        const color = Array.from(row.subarray(x * 4, x * 4 + 4));
        const last = runs.at(-1);
        if (last && last.slice(0, 4).every((value, index) => value === color[index])) last[4] += 1;
        else runs.push([...color, 1]);
      }
      return { error, runs };
    };
    return {
      gpuPointSizeMax: sprite.gpuPointSizeMax(gl),
      drawn: cases.map(each => ({ ...each, ...draw(each) })),
    };
  }, { cases, size: SIZE });
}

/** The pixels a white sprite covers in the center row: the runs between the blue background. */
function coveredWidth(runs) {
  const white = runs.filter(([r, g, b, a]) => r === 255 && g === 255 && b === 255 && a === 255);
  return white.length === 1 ? white[0][4] : white.map(run => run[4]);
}

test('every point program draws its sprite at the one shared size, the highlight at its dot\'s size times its scale', async ({ page }) => {
  const { pointSpriteSize } = await import('../../assets/js/rendering/point-sprite.js');
  await page.goto(WEBGL_HARNESS);
  // Each sprite of an even width, within the smallest largest-point of the engines (64 px).
  const sprites = [
    { what: 'perspective', eyeDepth: 2, sprite: { pointSize: 10, pointScale: 4, sizeAttenuation: 1, pointSizeMax: 160, pixelRatio: 1 } },
    { what: 'plain', eyeDepth: 2, sprite: { pointSize: 10, pointScale: 4, sizeAttenuation: 0, pointSizeMax: 160, pixelRatio: 1 } },
    { what: 'mixed', eyeDepth: 2, sprite: { pointSize: 12, pointScale: 4, sizeAttenuation: 0.5, pointSizeMax: 160, pixelRatio: 1 } },
    { what: 'capped', eyeDepth: 2, sprite: { pointSize: 60, pointScale: 4, sizeAttenuation: 1, pointSizeMax: 40, pixelRatio: 1 } },
    { what: 'at the eye', eyeDepth: 0.0001, sprite: { pointSize: 10, pointScale: 4, sizeAttenuation: 1, pointSizeMax: 48, pixelRatio: 1 } },
    // On a 2× screen the plain part is the point size in CSS pixels, twice as many drawn.
    { what: 'plain on a 2× screen', eyeDepth: 2, sprite: { pointSize: 10, pointScale: 4, sizeAttenuation: 0, pointSizeMax: 320, pixelRatio: 2 } },
    { what: 'mixed on a 2× screen', eyeDepth: 2, sprite: { pointSize: 12, pointScale: 8, sizeAttenuation: 0.5, pointSizeMax: 320, pixelRatio: 2 } },
  ];
  const cases = [
    ...['full', 'light', 'centroid'].flatMap(program => sprites.map(each => ({ ...each, program }))),
    // The ring: twice its dot; bounded by the GPU, not by the dot's cap.
    { what: 'ring', program: 'highlightSprite', eyeDepth: 2, sprite: sprites[0].sprite, highlight: { scale: 2, gpuPointSizeMax: 64 } },
    { what: 'ring past the dot\'s cap', program: 'highlightSprite', eyeDepth: 2, sprite: sprites[3].sprite, highlight: { scale: 1.5, gpuPointSizeMax: 64 } },
    { what: 'ring at the GPU\'s bound', program: 'highlightSprite', eyeDepth: 2, sprite: sprites[0].sprite, highlight: { scale: 2, gpuPointSizeMax: 30 } },
  ];
  const { gpuPointSizeMax, drawn } = await drawPoints(page, cases);
  expect(gpuPointSizeMax).toBeGreaterThanOrEqual(64);
  const widths = drawn.map(({ program, what, error, runs }) => ({ program, what, error, width: coveredWidth(runs) }));
  const expected = cases.map(({ program, what, eyeDepth, sprite, highlight }) => {
    const dot = pointSpriteSize(eyeDepth, sprite);
    const width = highlight ? Math.min(Math.max(dot * highlight.scale, 1), highlight.gpuPointSizeMax) : dot;
    return { program, what, error: 0, width };
  });
  expect(expected.map(({ width }) => width)).toEqual([
    ...[1, 2, 3].flatMap(() => [20, 10, 18, 40, 48, 20, 36]),
    40, 60, 30,
  ]);
  expect(widths).toEqual(expected);
});

test('the highlight draws its dot in the highlight color and its ring in the ring color, in every quality\'s style', async ({ page }) => {
  const { HIGHLIGHT_STYLES_BY_QUALITY } = await import('../../assets/js/rendering/shaders/high-perf-shaders.js');
  await page.goto(WEBGL_HARNESS);
  // Colors whose bytes are exact: a green dot in a red ring, on blue.
  const dot = [0, 1, 0];
  const ring = [1, 0, 0];
  const cases = Object.entries(HIGHLIGHT_STYLES_BY_QUALITY).map(([quality, style]) => ({
    what: quality,
    program: 'highlight',
    eyeDepth: 2,
    sprite: { pointSize: 36, pointScale: 4, sizeAttenuation: 0, pointSizeMax: 160, pixelRatio: 1 },
    highlight: { ...style, gpuPointSizeMax: 256, dot, ring },
  }));
  const { drawn } = await drawPoints(page, cases);
  const BACKGROUND = [0, 0, 255, 255];
  const DOT = [0, 255, 0, 255];
  // The ring at 0.95 of the cell's opacity; the flat styles' bright center, the dot's color raised.
  const RING = [255, 0, 0, Math.round(0.95 * 255)];
  const CENTER = [Math.round(0.15 * 255), 255, Math.round(0.15 * 255), 255];
  const colors = ({ runs }) => runs.map(run => run.slice(0, 4));
  for (const entry of drawn) {
    expect(entry.error, entry.what).toBe(0);
    const torus = entry.highlight.ringStyle < 0.5;
    // The torus leaves the gap between its dot and its ring open; the flat styles fill it with the dot.
    const across = torus
      ? [BACKGROUND, RING, BACKGROUND, DOT, BACKGROUND, RING, BACKGROUND]
      : [BACKGROUND, RING, DOT, CENTER, DOT, RING, BACKGROUND];
    expect(colors(entry), entry.what).toEqual(across);
  }
  expect(drawn.map(entry => entry.what).sort()).toEqual(['full', 'ink', 'light', 'sculpted', 'ultralight']);

  // A dot of 2 CSS pixels has no ring, at any pixel ratio and in a figure's raster of any scale, nor one that rounding leaves a trace larger;
  // between 2 and 4 the ring is as faint as it is small.
  const small = await drawPoints(page, cases.flatMap(each => [
    { ...each, what: `${each.what}, 2 px`, sprite: { ...each.sprite, pointSize: 2 } },
    { ...each, what: `${each.what}, 2 px and a rounding`, sprite: { ...each.sprite, pointSize: 2.000001 } },
    { ...each, what: `${each.what}, 2 px at 9 times the screen of 2 drawn pixels a pixel`, sprite: { ...each.sprite, pointSize: 18, pixelRatio: 2 }, highlight: { ...each.highlight, pixelsPerScreenPixel: 9 } },
    { ...each, what: `${each.what}, 3 px at 12 times the screen`, highlight: { ...each.highlight, pixelsPerScreenPixel: 12 } },
  ]));
  for (const entry of small.drawn) {
    expect(entry.error, entry.what).toBe(0);
    const rings = colors(entry).filter(([red, green]) => red > 200 && green === 0);
    if (entry.what.includes('3 px')) expect(rings, entry.what).toEqual([1, 2].map(() => [255, 0, 0, Math.round(0.95 * 0.5 * 255)]));
    else expect(rings, entry.what).toEqual([]);
  }
});

/** An odd window, so the center of the view is the center of a pixel and an odd sprite covers whole pixels. */
const WINDOW = 33;

/**
 * Draw cells at the center of a `WINDOW`-square target with a depth buffer,
 * each case on a fresh target cleared to blue (and depth 1), and read the
 * target back. Runs in the page.
 *
 * A case names its program: `vertex` a live point vertex shader with a
 * fragment shader that writes white and never discards (the vertex shader
 * alone decides what is drawn), or `fragment` a point fragment shader fed by
 * a vertex shader that hands it the cell as given, with no rejection of its
 * own (the fragment shader alone decides). Then, when `occluder` is set, a
 * green sprite twice the size is drawn behind the cell with the depth test
 * on: it shows wherever the cell left the depth it found.
 *
 * Each pixel comes back as `[r, g, b, a]`, row by row from the bottom.
 */
async function drawCells(page, cases) {
  return page.evaluate(async ({ cases, size }) => {
    const shaders = await import('/assets/js/rendering/shaders/high-perf-shaders.js');
    const centroids = await import('/assets/js/rendering/shaders/centroid-shaders.js');
    const { configureStraightAlphaBlending } = await import('/assets/js/rendering/gl-utils.js');
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const gl = canvas.getContext('webgl2', { antialias: false });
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
    const WHITE = '#version 300 es\nprecision highp float;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }\n';
    const GREEN = '#version 300 es\nprecision highp float;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(0.0, 1.0, 0.0, 1.0); }\n';
    // The cell as given, at the center and at a depth, for the point fragment
    // shaders' inputs, flat as every pass hands them. Unfogged.
    const GIVEN = `#version 300 es
precision highp float;
uniform float u_cellSize;
uniform float u_cellDepth;
uniform vec3 u_cellColor;
uniform float u_cellAlpha;
flat out vec3 v_color;
flat out float v_alpha;
flat out float v_radiusPx;
flat out float v_fogT;
flat out float v_fogOpacity;
flat out float v_ringOpacity;
void main() {
  gl_Position = vec4(0.0, 0.0, u_cellDepth, 1.0);
  gl_PointSize = u_cellSize;
  v_color = u_cellColor;
  v_alpha = u_cellAlpha;
  v_radiusPx = 0.5 * u_cellSize;
  v_fogT = 1.0;
  v_fogOpacity = 1.0;
  v_ringOpacity = 1.0;
}
`;
    const programs = {
      vertex: {
        full: compile(shaders.HP_VS_FULL, WHITE),
        light: compile(shaders.HP_VS_LIGHT, WHITE),
        highlight: compile(shaders.HP_VS_HIGHLIGHT, WHITE),
        centroid: compile(centroids.CENTROID_VS, WHITE),
      },
      fragment: {
        full: compile(GIVEN, shaders.HP_FS_FULL),
        fullNoDepth: compile(GIVEN, shaders.HP_FS_FULL_NO_DEPTH),
        sculpted: compile(GIVEN, shaders.HP_FS_SCULPTED),
        sculptedNoDepth: compile(GIVEN, shaders.HP_FS_SCULPTED_NO_DEPTH),
        light: compile(GIVEN, shaders.HP_FS_LIGHT),
        lightNoDepth: compile(GIVEN, shaders.HP_FS_LIGHT_NO_DEPTH),
        ultralight: compile(GIVEN, shaders.HP_FS_ULTRALIGHT),
        highlight: compile(GIVEN, shaders.HP_FS_HIGHLIGHT),
        centroid: compile(GIVEN, centroids.CENTROID_FS),
      },
    };
    const occluder = compile(GIVEN, GREEN);

    // One cell at the origin, for the live vertex shaders: its color's alpha byte is the case's.
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    const colorBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 4, 0);

    const target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    for (const [attachment, format] of [[gl.COLOR_ATTACHMENT0, gl.RGBA8], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]]) {
      const buffer = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, format, size, size);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer);
    }

    const view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -2, 1]);
    const flat = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const lightDir = [0.5, 0.7, 0.5].map(value => value / Math.hypot(0.5, 0.7, 0.5));
    const halfLength = Math.hypot(lightDir[0], lightDir[1], lightDir[2] + 1);
    const halfDir = [lightDir[0] / halfLength, lightDir[1] / halfLength, (lightDir[2] + 1) / halfLength];

    const draw = ({ stage, program: name, cell, blend = false, occluder: behind = false, uniforms = {} }) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(0, 0, size, size);
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.clearColor(0, 0, 1, 1);
      gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (blend) configureStraightAlphaBlending(gl);
      const program = programs[stage][name];
      gl.useProgram(program);
      const at = uniform => gl.getUniformLocation(program, uniform);
      if (stage === 'vertex') {
        gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array([...cell.color.map(channel => Math.round(channel * 255)), cell.alphaByte]), gl.STATIC_DRAW);
        gl.uniformMatrix4fv(at('u_modelViewMatrix'), false, view);
        gl.uniformMatrix4fv(at('u_projectionMatrix'), false, flat);
        gl.uniformMatrix4fv(at('u_viewMatrix'), false, view);
        gl.uniformMatrix4fv(at('u_modelMatrix'), false, identity);
        gl.uniformMatrix4fv(at('u_mvpMatrix'), false, flat);
        gl.uniform1f(at('u_pointSize'), cell.size);
        gl.uniform1f(at('u_pointScale'), 1);
        gl.uniform1f(at('u_sizeAttenuation'), 0);
        gl.uniform1f(at('u_pointSizeMax'), 160);
        gl.uniform1f(at('u_pointPixelRatio'), 1);
        gl.uniform1i(at('u_alphaTex'), 0);
        gl.uniform1i(at('u_lodIndexTex'), 1);
        gl.uniform1i(at('u_useAlphaTex'), 0);
        gl.uniform1f(at('u_highlightScale'), 1);
        gl.uniform1f(at('u_gpuPointSizeMax'), 160);
        gl.uniform1f(at('u_pixelsPerScreenPixel'), 1);
        gl.bindVertexArray(vao);
      } else {
        gl.uniform1f(at('u_cellSize'), cell.size);
        gl.uniform1f(at('u_cellDepth'), 0);
        gl.uniform3fv(at('u_cellColor'), cell.color);
        gl.uniform1f(at('u_cellAlpha'), cell.alpha);
        // Lit as the renderer lights it, its center normalized to the legend
        // color (`writePointShaderFrame`); the lighting at full strength.
        gl.uniform1f(at('u_lightingStrength'), uniforms.lightingStrength ?? 1);
        gl.uniform3fv(at('u_outlineColor'), [1, 1, 1]);
        gl.uniform3fv(at('u_lightDir'), lightDir);
        gl.uniform3fv(at('u_halfDir'), halfDir);
        gl.uniform1f(at('u_invCenterShade'), 1 / shaders.sculptedCenterShade(lightDir));
        gl.uniform3f(at('u_fogColor'), 0.5, 0.5, 0.5);
        gl.uniform1f(at('u_coverageFloor'), uniforms.coverageFloor ?? 0.5);
        // The highlight at rest: its ring and dot in the cell's color.
        gl.uniform3fv(at('u_highlightColor'), cell.color);
        gl.uniform3fv(at('u_highlightRingColor'), cell.color);
        gl.uniform1f(at('u_highlightScale'), 1);
        gl.uniform1f(at('u_ringStyle'), 1);
        gl.bindVertexArray(null);
      }
      gl.drawArrays(gl.POINTS, 0, 1);
      if (behind) {
        gl.disable(gl.BLEND);
        gl.useProgram(occluder);
        gl.uniform1f(gl.getUniformLocation(occluder, 'u_cellSize'), cell.size * 2 + 1);
        gl.uniform1f(gl.getUniformLocation(occluder, 'u_cellDepth'), 0.5);
        gl.uniform1f(gl.getUniformLocation(occluder, 'u_cellAlpha'), 1);
        gl.bindVertexArray(null);
        gl.drawArrays(gl.POINTS, 0, 1);
      }
      const bytes = new Uint8Array(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
      const pixels = [];
      for (let index = 0; index < bytes.length; index += 4) pixels.push(Array.from(bytes.subarray(index, index + 4)));
      return { error: gl.getError(), pixels };
    };
    const drawn = cases.map(each => ({ ...each, ...draw(each) }));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return drawn;
  }, { cases, size: WINDOW });
}

const BLUE = [0, 0, 255, 255];
const GREEN = [0, 255, 0, 255];
const ZERO = [0, 0, 0, 0];
/** The pixel `dx`, `dy` from the center of the window. */
const at = (pixels, dx, dy) => pixels[((WINDOW - 1) / 2 + dy) * WINDOW + (WINDOW - 1) / 2 + dx];
/**
 * The pixels of an odd `size` sprite at the center, by the square of their
 * center's distance from the sprite's over its radius: inside the disc (under
 * 0.5, where the antialiased rim covers the whole pixel) and in its corners
 * (over 1.3, past the disc and past the half pixel the rim reaches beyond it,
 * `discCoverage`).
 */
function spritePixels(pixels, size) {
  const half = (size - 1) / 2;
  const inside = [];
  const corners = [];
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      const r2 = (dx * dx + dy * dy) / (size / 2) ** 2;
      if (r2 < 0.5) inside.push(at(pixels, dx, dy));
      else if (r2 > 1.3) corners.push(at(pixels, dx, dy));
    }
  }
  return { inside, corners };
}
const only = (pixels, color) => pixels.every(pixel => pixel.every((value, channel) => value === color[channel]));
const byte = value => Math.round(value * 255);

test('a hidden cell draws no pixel and leaves the depth it found, whatever its shaders', async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
  // Each live vertex shader moves a hidden cell out of the view before it is
  // drawn: with a fragment shader that writes every pixel it is given, not one
  // is written. A size of 0 alone would not do it: the driver draws a point
  // of the smallest size it has (one pixel) instead.
  const vertexCases = ['full', 'light', 'highlight', 'centroid'].flatMap(program => [
    { what: `${program} vertex shader, hidden`, stage: 'vertex', program, cell: { size: 9, color: [1, 1, 1], alphaByte: 0 } },
    { what: `${program} vertex shader, shown`, stage: 'vertex', program, cell: { size: 9, color: [1, 1, 1], alphaByte: 255 } },
  ]);
  // Behind that, the fragment shaders of the passes that write depth discard a
  // hidden cell: no color, and the depth left as it was (the green behind shows).
  const fragmentCases = ['full', 'sculpted', 'light', 'highlight', 'centroid'].map(program => (
    { what: `${program} fragment shader, hidden`, stage: 'fragment', program, occluder: true, cell: { size: 9, color: [1, 1, 1], alpha: 0.005 } }
  ));
  const drawn = await drawCells(page, [...vertexCases, ...fragmentCases]);
  for (const entry of drawn) {
    expect(entry.error, entry.what).toBe(0);
    // What the cell wrote: every pixel that is neither the background nor the
    // green behind it (which shows only where the cell left the depth it found).
    const is = color => pixel => color.every((value, channel) => value === pixel[channel]);
    const written = entry.pixels.filter(pixel => !is(BLUE)(pixel) && !is(GREEN)(pixel));
    const colors = [...new Set(written.map(pixel => pixel.join(',')))].join(' ');
    if (entry.what.endsWith('shown')) expect(written.length, `${entry.what}: ${colors}`).toBeGreaterThan(40);
    else expect(written.length, `${entry.what}: ${colors}`).toBe(0);
    if (entry.occluder) expect(entry.pixels.filter(is(GREEN)).length, `${entry.what}: the green behind shows whole`).toBe((entry.cell.size * 2 + 1) ** 2);
  }
});

test('each point fragment shader draws its disc and nothing past it: the depth passes discard, the passes without depth write zero, which the blend leaves as it found', async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
  const color = [0.2, 0.6, 1];
  const cell = alpha => ({ size: 11, color, alpha });
  const cases = [
    // With depth: the corners past the disc are discarded, so the green behind shows there.
    ...['full', 'sculpted', 'light', 'centroid'].map(program => ({ what: program, stage: 'fragment', program, occluder: true, cell: cell(1) })),
    // Without depth, unblended: every pixel of the sprite is written, the corners and a hidden cell with zero.
    ...['fullNoDepth', 'sculptedNoDepth', 'lightNoDepth'].flatMap(program => [
      { what: `${program} shown`, stage: 'fragment', program, cell: cell(1) },
      { what: `${program} hidden`, stage: 'fragment', program, cell: cell(0.005) },
      // Under the blend every point pass draws with, that zero leaves the destination as it was.
      { what: `${program} hidden, blended`, stage: 'fragment', program, blend: true, cell: cell(0.005) },
      { what: `${program} shown, blended`, stage: 'fragment', program, blend: true, cell: cell(1) },
    ]),
    // Ultra-light draws its whole square, the corners and a hidden cell too, in
    // the cell's color and opacity: only its vertex shader keeps a hidden cell off.
    { what: 'ultralight shown', stage: 'fragment', program: 'ultralight', cell: { size: 11, color, alpha: 0.6 } },
    { what: 'ultralight hidden', stage: 'fragment', program: 'ultralight', cell: { size: 11, color, alpha: 0.005 } },
    // A centroid of a view without depth: its category's color whole, in an outline.
    { what: 'centroid flat', stage: 'fragment', program: 'centroid', uniforms: { lightingStrength: 0 }, cell: { size: 31, color, alpha: 1 } },
    // Light draws the cell in its own color and opacity, where its disc covers the pixel.
    { what: 'light translucent', stage: 'fragment', program: 'light', cell: { size: 11, color, alpha: 0.6 } },
    { what: 'lightNoDepth translucent', stage: 'fragment', program: 'lightNoDepth', cell: { size: 11, color, alpha: 0.6 } },
  ];
  const drawn = await drawCells(page, cases);
  const result = Object.fromEntries(drawn.map(entry => [entry.what, { error: entry.error, ...spritePixels(entry.pixels, entry.cell.size) }]));
  for (const [what, { error, inside, corners }] of Object.entries(result)) {
    expect(error, what).toBe(0);
    expect(inside.length, what).toBeGreaterThan(40);
    if (what !== 'centroid flat') expect(corners.length, what).toBe(12);
  }
  for (const program of ['full', 'sculpted', 'light', 'centroid']) {
    expect(only(result[program].corners, GREEN), `${program}: its corners keep the depth they found`).toBe(true);
    expect(result[program].inside.some(pixel => !GREEN.every((value, channel) => value === pixel[channel])), program).toBe(true);
  }
  for (const program of ['fullNoDepth', 'sculptedNoDepth', 'lightNoDepth']) {
    expect(only(result[`${program} shown`].corners, ZERO), `${program}: its corners are written as zero, not discarded`).toBe(true);
    expect(only([...result[`${program} hidden`].inside, ...result[`${program} hidden`].corners], ZERO), `${program}: a hidden cell is written as zero`).toBe(true);
    expect(only([...result[`${program} hidden, blended`].inside, ...result[`${program} hidden, blended`].corners], BLUE), `${program}: blended, a hidden cell leaves the destination`).toBe(true);
    expect(only(result[`${program} shown, blended`].corners, BLUE), `${program}: blended, its corners leave the destination`).toBe(true);
  }
  expect(only(result['centroid flat'].inside, [...color.map(byte), 255]), 'a flat centroid is the color its legend row shows').toBe(true);
  const rim = drawn.find(entry => entry.what === 'centroid flat').pixels;
  expect([at(rim, 15, 0), at(rim, 0, -15)].map(pixel => pixel.slice(0, 3)), 'its outline lies inside its disc').toEqual([[255, 255, 255], [255, 255, 255]]);
  const translucent = [...color.map(byte), byte(0.6)];
  expect(only([...result['ultralight shown'].inside, ...result['ultralight shown'].corners], translucent), 'ultralight fills its square').toBe(true);
  expect(only([...result['ultralight hidden'].inside, ...result['ultralight hidden'].corners], [...color.map(byte), byte(0.005)]), 'ultralight discards nothing').toBe(true);
  expect(only(result['light translucent'].inside, translucent), 'light: the cell\'s color and opacity').toBe(true);
  expect(only(result['lightNoDepth translucent'].inside, translucent), 'lightNoDepth: the cell\'s color and opacity').toBe(true);
});

test('a sculpted sphere\'s center shows the legend color; its depth pass antialiases through coverage, never a blended rim', async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
  // Colors whose display value squared and lit by exactly one at the center
  // round-trip through the shader's square root to their own bytes. A sprite
  // of 3 px shows no gloss (it fades in from a radius of 2 px).
  const legend = [[0.2, 0.6, 1], [1, 0.5, 0], [0.1, 0.1, 0.1], [0.85, 0.85, 0.3]].map(color => color.map(channel => byte(channel) / 255));
  const centers = legend.flatMap(color => ['sculpted', 'sculptedNoDepth'].map(program => (
    { what: `${program} ${color}`, stage: 'fragment', program, cell: { size: 3, color, alpha: 1 } }
  )));
  // A larger sprite, single-sampled (coverage floor 0.5) and multisampled (floor 0).
  const rims = [0.5, 0].map(coverageFloor => (
    { what: `floor ${coverageFloor}`, stage: 'fragment', program: 'sculpted', occluder: true, uniforms: { coverageFloor }, cell: { size: 15, color: [0.2, 0.6, 1], alpha: 1 } }
  ));
  const drawn = await drawCells(page, [...centers, ...rims]);
  for (const entry of drawn.slice(0, centers.length)) {
    expect(entry.error, entry.what).toBe(0);
    expect(at(entry.pixels, 0, 0), entry.what).toEqual([...entry.cell.color.map(byte), 255]);
  }
  const [hard, soft] = drawn.slice(centers.length).map(entry => {
    expect(entry.error, entry.what).toBe(0);
    // What the cell wrote: every pixel where the green behind does not show.
    return entry.pixels.map((pixel, index) => [index, pixel]).filter(([, pixel]) => !GREEN.every((value, channel) => value === pixel[channel]));
  });
  // Single-sampled, the outer half of the rim is discarded and the rest written at full alpha.
  expect(hard.length).toBeGreaterThan(100);
  expect(hard.every(([, pixel]) => pixel[3] === 255)).toBe(true);
  // With a coverage mask the alpha is the coverage: a soft rim, over the same disc and more.
  const softAt = new Map(soft);
  expect(hard.every(([index]) => softAt.has(index))).toBe(true);
  expect(soft.length).toBeGreaterThan(hard.length);
  expect(soft.some(([, pixel]) => pixel[3] > 0 && pixel[3] < 255)).toBe(true);
});

/** The columns and rows of a CSS-scale canvas picture that hold any non-white pixel. */
function inkedSpan(image) {
  let left = image.width;
  let right = -1;
  let top = image.height;
  let bottom = -1;
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const at = (y * image.width + x) * image.channels;
      if (image.pixels[at] === 255 && image.pixels[at + 1] === 255 && image.pixels[at + 2] === 255) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return { width: right - left + 1, height: bottom - top + 1 };
}

/**
 * The looks the 2× test draws: the slider's end in full perspective scaling,
 * where every disc is drawn at the cap, and a point size of 40 CSS pixels
 * without perspective scaling, where every disc is the point size itself.
 */
const SCREEN_LOOKS = [
  { name: 'at the cap', pointSize: 100, sizeAttenuation: 100 },
  { name: 'below the cap', pointSize: 78.5, sizeAttenuation: 0 },
];

for (const look of SCREEN_LOOKS) {
  test(`cells are as wide in CSS pixels on a 2× screen as on a 1× one, ${look.name}`, async ({ browser }) => {
    const spans = [];
    for (const deviceScaleFactor of [1, 2]) {
      const context = await browser.newContext({ deviceScaleFactor, viewport: { width: 1100, height: 700 } });
      const page = await context.newPage();
      try {
        await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=point-sprite-cap-css`, { waitUntil: 'domcontentloaded' });
        await expectStarted(page);
        await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
        // The plot alone: the sidebar hidden, its slide finished.
        await page.locator('#sidebar-toggle').click();
        await expect(page.locator('#sidebar')).toHaveClass(/\bhidden\b/);
        await expect.poll(() => page.evaluate(() => document.getElementById('sidebar').getAnimations().length)).toBe(0);
        const pointSize = await page.evaluate(async ({ pointSize, sizeAttenuation }) => {
          const { getActions } = await import('/assets/js/app/actions/index.js');
          const { sliderPositionToPointSize } = await import('/assets/js/rendering/point-size-scale.js');
          const dispatch = async (type, params) => {
            const outcome = await getActions().dispatch(type, params);
            if (outcome.error) throw new Error(outcome.error);
          };
          // The plain white background, the look's point size and scaling,
          // and the camera back far enough that the cells and their discs
          // fit the middle of the plot, still near enough that every disc is
          // drawn at the cap where the look asks for it.
          await dispatch('setting.set', { setting: 'background-select', value: 'white' });
          await dispatch('setting.set', { setting: 'point-size', value: pointSize });
          await dispatch('setting.set', { setting: 'size-attenuation', value: sizeAttenuation });
          const camera = window._cellucidViewer.getCameraState();
          await dispatch('camera.set', { view: 'View 1', camera: { ...camera, orbit: { ...camera.orbit, radius: 6, targetRadius: 6 } } });
          return sliderPositionToPointSize(pointSize);
        }, look);
        await whenActionsDone(page);
        await waitForPageAtRest(page);
        expect(await page.evaluate(() => window.devicePixelRatio)).toBe(deviceScaleFactor);
        // The GPU's largest point bounds the cap where it is smaller (a real
        // limit: Mesa's software renderer draws at most 256 px).
        const gpuMax = await page.evaluate(() => {
          const gl = document.createElement('canvas').getContext('webgl2');
          return gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1];
        });
        // The middle 600 × 600 CSS pixels, clear of the controls at the edges.
        const middle = { x: 250, y: 50, width: 600, height: 600 };
        const span = inkedSpan(decodePng(await page.screenshot({ clip: middle, scale: 'css', ...WITHOUT_NOTICES })));
        const disc = look.sizeAttenuation === 0 ? pointSize : 160;
        spans.push({ ...span, disc: Math.min(disc, gpuMax / deviceScaleFactor) });
      } finally {
        await closeContextWithApplicationRetirement(context);
      }
    }
    // The cells' centers fall at the same CSS place on both screens, so the
    // inked span is the data's extent plus one cell's width: the same number
    // of CSS pixels on both, where the GPU draws a point that large (counted
    // in device pixels, the cap made the 2× disc 80 CSS pixels narrower, and
    // a point size 20). Each edge may land one CSS pixel apart where the 2×
    // screen's antialiased rim covers half of one.
    const [one, two] = spans;
    for (const side of ['width', 'height']) {
      expect(one[side], `${side}: the cells and their discs inside the middle`).toBeLessThan(600);
      expect(one[side], `${side}: wider than one disc`).toBeGreaterThan(one.disc);
      const expected = one[side] - one.disc + two.disc;
      expect(Math.abs(two[side] - expected), `${side}: ${one[side]} at 1×, ${two[side]} at 2× (discs ${one.disc}, ${two.disc} CSS px)`).toBeLessThanOrEqual(2);
    }
  });
}
