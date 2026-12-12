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
 *
 * A sprite of an even width whose center is a pixel corner covers exactly that
 * many pixels in a row, so each width is compared exactly; the colors are
 * written unblended and compared byte for byte.
 */
import { expect, test } from './helpers/test.mjs';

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
      // The samplers of different kinds on units of their own, never sampled (no alpha texture).
      gl.uniform1i(at('u_alphaTex'), 0);
      gl.uniform1i(at('u_lodIndexTex'), 1);
      gl.uniform1i(at('u_useAlphaTex'), 0);
      gl.uniform1i(at('u_drawPass'), 0);
      gl.uniform1i(at('u_yieldDepth'), 0);
      gl.uniform1f(at('u_fogScale'), 0);
      gl.uniform1f(at('u_fogNear'), 0);
      if (highlight !== null) {
        gl.uniform1f(at('u_highlightScale'), highlight.scale);
        gl.uniform1f(at('u_gpuPointSizeMax'), highlight.gpuPointSizeMax);
        gl.uniform3fv(at('u_highlightColor'), highlight.dot ?? [1, 1, 1]);
        gl.uniform3fv(at('u_highlightRingColor'), highlight.ring ?? [1, 1, 1]);
        gl.uniform1f(at('u_ringWidth'), highlight.ringWidth ?? 0);
        gl.uniform1f(at('u_haloStrength'), highlight.haloStrength ?? 0);
        gl.uniform1f(at('u_haloShape'), highlight.haloShape ?? 0);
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
    { what: 'perspective', eyeDepth: 2, sprite: { pointSize: 10, pointScale: 4, sizeAttenuation: 1, pointSizeMax: 160 } },
    { what: 'plain', eyeDepth: 2, sprite: { pointSize: 10, pointScale: 4, sizeAttenuation: 0, pointSizeMax: 160 } },
    { what: 'mixed', eyeDepth: 2, sprite: { pointSize: 12, pointScale: 4, sizeAttenuation: 0.5, pointSizeMax: 160 } },
    { what: 'capped', eyeDepth: 2, sprite: { pointSize: 60, pointScale: 4, sizeAttenuation: 1, pointSizeMax: 40 } },
    { what: 'at the eye', eyeDepth: 0.0001, sprite: { pointSize: 10, pointScale: 4, sizeAttenuation: 1, pointSizeMax: 48 } },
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
  expect(expected.map(({ width }) => width)).toEqual([20, 10, 18, 40, 48, 20, 10, 18, 40, 48, 20, 10, 18, 40, 48, 40, 60, 30]);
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
    sprite: { pointSize: 36, pointScale: 4, sizeAttenuation: 0, pointSizeMax: 160 },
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
});
