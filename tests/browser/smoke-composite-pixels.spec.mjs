/**
 * What the smoke upsample composite draws, read back from the GPU.
 *
 * The composite smooths the ray march's dither without widening the smoke's
 * silhouette, and the silhouette it keeps is the data's, not the lighting's:
 * the offscreen target is premultiplied, so its rgb is alpha times a factor
 * the lighting sliders set. The same alpha with that factor at 0.005 and at 1
 * must composite to the same alpha, byte for byte.
 *
 * The input is a 16 x 16 target: empty on its left half, and on its right half
 * smoke whose alpha is dithered by two 8-bit steps in a checkerboard (160 and
 * 162). Every pixel is drawn once, unblended, into an 8-bit target of the same
 * size, and compared exactly. A pixel on the silhouette or the target's border
 * has fewer smoke taps, so it keeps more of its own dither; the smoothing is
 * asserted where all nine taps are smoke.
 */
import { expect, test } from './helpers/test.mjs';

const WEBGL_HARNESS = '/tests/browser/fixtures/webgl-harness.html';

/**
 * The composite of the input lit by each factor of `lightFactors`, as rows of
 * alpha, drawn with one program on one context, and whether the composites of
 * the first two are the same bytes. While those two differ both are drawn
 * again, until they are the same bytes or the suite's bound runs out
 * (`untilSame`): a software renderer may run a program's first draws on other code
 * than its later ones.
 */
async function composites(page, lightFactors) {
  return page.evaluate(async ({ lightFactors, timeout }) => {
    const { SMOKE_COMPOSITE_VS, SMOKE_COMPOSITE_FS } = await import('/assets/js/rendering/shaders/smoke-shaders.js');
    const { untilSame, rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const size = 16;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false });
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, SMOKE_COMPOSITE_VS], [gl.FRAGMENT_SHADER, SMOKE_COMPOSITE_FS]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, 'a_position');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));

    const source = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, source);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) gl.texParameteri(gl.TEXTURE_2D, name, value);

    const target = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    gl.bindTexture(gl.TEXTURE_2D, source);

    const quad = gl.createVertexArray();
    gl.bindVertexArray(quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.viewport(0, 0, size, size);
    gl.disable(gl.BLEND);
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'u_smokeTex'), 0);
    gl.uniform2f(gl.getUniformLocation(program, 'u_inverseResolution'), 1 / size, 1 / size);
    gl.uniform1f(gl.getUniformLocation(program, 'u_intensity'), 1);

    const composite = lightFactor => {
      const input = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++) {
        for (let x = size / 2; x < size; x++) {
          const alpha = (x + y) % 2 === 0 ? 160 : 162;
          const premultiplied = Math.round(alpha * lightFactor);
          input.set([premultiplied, premultiplied, premultiplied, alpha], (y * size + x) * 4);
        }
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, input);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      const output = new Uint8Array(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, output);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('the composite raised a WebGL error');
      const rows = [];
      for (let y = 0; y < size; y++) {
        rows.push(Array.from({ length: size }, (_, x) => output[(y * size + x) * 4 + 3]));
      }
      return rows;
    };
    const { verdict, captures } = await untilSame({
      draw: () => lightFactors.map(composite),
      compare: ([left, right]) => (JSON.stringify(left) === JSON.stringify(right)
        ? null
        : `the composite lit by ${lightFactors[0]} and by ${lightFactors[1]}: ${JSON.stringify(left)} vs ${JSON.stringify(right)}`),
      timeout,
      renderer: rendererOf(gl),
    });
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { verdict, rows: captures };
  }, { lightFactors, timeout: test.info().config.metadata.expectTimeoutMs });
}

test('the smoke composite smooths the dither, keeps the silhouette where the data puts it, whatever the light', async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
  const { verdict, rows: [dim] } = await composites(page, [0.005, 1]);

  // The light changes nothing the filter does to the geometry.
  expect(verdict).toBeNull();
  dim.forEach((row, y) => {
    // Nothing bleeds out of the smoke into the empty half.
    expect(row.slice(0, 8)).toEqual(Array(8).fill(0));
    // The empty half pulls nothing out of the smoke: every pixel of it, the
    // edge column too, keeps an alpha of the dither's range.
    expect(row.slice(8).every(alpha => alpha >= 160 && alpha <= 162)).toBe(true);
    // Where every tap is smoke, the two-step dither is smoothed to one alpha.
    if (y > 0 && y < 15) expect(row.slice(9, 15)).toEqual(Array(6).fill(161));
  });
});
