import { expect, test } from './helpers/test.mjs';

/**
 * The edge layer gathers each shown edge's endpoint positions on the GPU
 * (rendering/connectivity-edge-layer.js), copying bits from a position
 * texture into the draw records the shader reads as attributes.
 * A frame must be the frame a CPU copy of the positions draws: on Metal, the
 * same vertex arithmetic on texture-fetched positions can rasterize some 3D
 * lines differently, which is why the draw keeps
 * attribute inputs. This draws one 3D graph both ways, through the same
 * shader program sources, with equal cameras and frame uniforms: the layer's
 * edges as vertices of indexed triangles, and the reference as one instance
 * of a four-vertex strip an edge, the form the layer takes past
 * `EDGES_AS_VERTICES`, so the two forms draw the same pixels.
 */
test('GPU-gathered edges draw exactly the pixels of CPU-gathered records', async ({ page }) => {
  await page.goto('/index.html', { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async timeout => {
    // An edge payload as the reader worker builds it (`viewer-payloads.mjs`).
    const { untilSame, rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const { pixelParityVerdict } = await import('/tests/browser/helpers/pixel-parity.mjs');
    const { edgePayloadOf } = await import('/tests/browser/helpers/viewer-payloads.mjs');
    const { createConnectivityEdgeLayer, CONNECTIVITY_DRAW_FLOATS } = await import(
      '/assets/js/rendering/connectivity-edge-layer.js'
    );
    const { createConnectivityEdgeOrder } = await import('/assets/js/rendering/connectivity-edge-selection.js');
    const { EDGE_LINE_FS_SOURCE, EDGE_LINE_VS_SOURCE } = await import(
      '/assets/js/rendering/shaders/edge-grid-shaders.js'
    );
    const { createProgram, configureStraightAlphaBlending } = await import('/assets/js/rendering/gl-utils.js');
    const { writeFogUniforms } = await import('/assets/js/rendering/shaders/fog-shaders.js');

    const width = 640;
    const height = 480;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });

    // A 3D graph: random cells in [-1, 1]^3, each linked to a few later cells.
    const cellCount = 20_000;
    let state = 11;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
    const positions = Float32Array.from({ length: cellCount * 3 }, () => random() * 2 - 1);
    const pairs = new Set();
    for (let cell = 0; cell < cellCount - 1; cell++) {
      for (let k = 0; k < 3; k++) {
        const other = Math.min(cellCount - 1, cell + 1 + Math.floor(random() * 40));
        pairs.add(cell * cellCount + other);
      }
    }
    const keys = Array.from(pairs).sort((a, b) => a - b);
    const nEdges = keys.length;
    const sources = Uint32Array.from(keys, key => Math.floor(key / cellCount));
    const destinations = Uint32Array.from(keys, key => key % cellCount);
    const strength = Float32Array.from(keys, (_key, edge) => (1 + (edge % 5)) / 5);
    // A filter: every third cell hidden.
    const transparency = Uint8Array.from({ length: cellCount }, (_value, cell) => (cell % 3 === 0 ? 0 : 1));

    // A perspective camera looking at the cloud from an angle.
    const f = 1 / Math.tan(0.45);
    const near = 0.1;
    const far = 40;
    const projection = [f * height / width, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
    const angle = 0.8;
    const view = [
      Math.cos(angle), 0.12, -Math.sin(angle), 0,
      0.04, 0.98, 0.17, 0,
      Math.sin(angle), -0.15, Math.cos(angle), 0,
      0.11, -0.05, -3.4, 1,
    ];
    const multiply = (a, b) => {
      const out = new Float32Array(16);
      for (let column = 0; column < 4; column++) {
        for (let row = 0; row < 4; row++) {
          let sum = 0;
          for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k];
          out[column * 4 + row] = sum;
        }
      }
      return out;
    };
    const frame = {
      mvpMatrix: multiply(projection, view),
      modelViewMatrix: Float32Array.from(view),
      widthPx: width,
      heightPx: height,
      lineWidth: 1,
      pixelRatio: 1,
      lineColor: Float32Array.of(0.1, 0.2, 0.3),
      lineAlpha: 0.6,
      fogDensity: 0.4,
      fogNear: 2,
      fogFar: 5,
    };
    const target = 20_000;

    const framebuffer = gl.createFramebuffer();
    const color = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, color);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
    gl.viewport(0, 0, width, height);
    const capture = draw => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      draw();
      const pixels = new Uint8Array(width * height * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };

    // The layer: selection, 12-byte records, GPU gather, draw.
    const layer = createConnectivityEdgeLayer({
      gl,
      getViewGeometry: () => ({ positions, dimension: 3, generation: 1 }),
      schedule: callback => setTimeout(callback, 0),
      cancel: handle => clearTimeout(handle),
    });
    layer.setGraph(edgePayloadOf(sources, destinations, strength, cellCount));
    layer.addView('live');
    layer.setVisibleTarget(target);
    layer.publishVisibility('live', { transparency, lodMembership: null });
    const shown = layer.refresh('live').shownCount;
    const drawLayer = () => capture(() => layer.draw('live', frame));

    // The reference: the same first K visible edges, gathered on the CPU into
    // 28-byte records, drawn with the same shader sources and uniforms.
    const order = createConnectivityEdgeOrder(nEdges);
    const records = new Float32Array(shown * CONNECTIVITY_DRAW_FLOATS);
    let written = 0;
    for (let rank = 0; rank < nEdges && written < shown; rank++) {
      const edge = order.at(rank);
      const s = sources[edge];
      const d = destinations[edge];
      if (!transparency[s] || !transparency[d]) continue;
      records.set(positions.subarray(s * 3, s * 3 + 3), written * 7);
      records.set(positions.subarray(d * 3, d * 3 + 3), written * 7 + 3);
      records[written * 7 + 6] = strength[edge];
      written++;
    }
    const program = createProgram(gl, EDGE_LINE_VS_SOURCE, EDGE_LINE_FS_SOURCE);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const instances = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instances);
    gl.bufferData(gl.ARRAY_BUFFER, records, gl.STATIC_DRAW);
    for (const [location, size, offset] of [[1, 3, 0], [2, 3, 12], [3, 1, 24]]) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 28, offset);
      gl.vertexAttribDivisor(location, 1);
    }
    gl.bindVertexArray(null);
    const drawReference = () => capture(() => {
      gl.useProgram(program);
      configureStraightAlphaBlending(gl);
      const at = name => gl.getUniformLocation(program, name);
      gl.uniformMatrix4fv(at('u_mvpMatrix'), false, frame.mvpMatrix);
      gl.uniformMatrix4fv(at('u_modelViewMatrix'), false, frame.modelViewMatrix);
      gl.uniform2f(at('u_viewportSize'), width, height);
      gl.uniform1f(at('u_lineWidth'), frame.lineWidth);
      gl.uniform1f(at('u_pixelRatio'), frame.pixelRatio);
      gl.uniform3fv(at('u_lineColor'), frame.lineColor);
      gl.uniform1f(at('u_lineAlpha'), frame.lineAlpha);
      writeFogUniforms(gl, at('u_fogNear'), at('u_fogScale'), frame.fogDensity, frame.fogNear, frame.fogFar);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, shown);
      gl.bindVertexArray(null);
    });

    // The layer's edges, then the reference. While the two differ both are
    // drawn again, until they are the same bytes or the suite's bound runs
    // out (`untilSame`): a software renderer may run a program's first draws on other
    // code than its later ones.
    // A pixel is lit where the reference is not the white it was cleared to.
    const measure = (layerPixels, referencePixels) => {
      let lit = 0;
      let mismatched = 0;
      let maxDelta = 0;
      const first = [];
      for (let index = 0; index < layerPixels.length; index += 4) {
        if (referencePixels[index] !== 255 || referencePixels[index + 1] !== 255 || referencePixels[index + 2] !== 255) lit++;
        let delta = 0;
        for (let channel = 0; channel < 4; channel++) {
          delta = Math.max(delta, Math.abs(layerPixels[index + channel] - referencePixels[index + channel]));
        }
        if (delta === 0) continue;
        mismatched++;
        maxDelta = Math.max(maxDelta, delta);
        if (first.length < 8) first.push([(index / 4) % width, Math.floor(index / 4 / width)]);
      }
      return { lit, mismatched, maxDelta, first };
    };
    let report = null;
    const { verdict } = await untilSame({
      draw: () => [drawLayer(), drawReference()],
      compare: ([layerPixels, referencePixels]) => pixelParityVerdict(report = measure(layerPixels, referencePixels), 'GPU gather vs CPU gather'),
      timeout,
      renderer: rendererOf(gl),
    });
    layer.dispose();
    return { shown, written, lit: report.lit, verdict, error: gl.getError() };
  }, test.info().config.metadata.expectTimeoutMs);
  expect(result.error).toBe(0);
  expect(result.shown).toBe(20_000);
  expect(result.written).toBe(result.shown);
  expect(result.lit).toBeGreaterThan(10_000);
  expect(result.verdict).toBeNull();
});

/**
 * The gather writes each shown edge's draw record, once or once for each of
 * its four corners, by copying bits: the
 * positions of its two cells as the position texture holds them and the
 * strength's float32 bits, never through arithmetic. Run with the edge
 * layer's own gather program and position texture, its records are read back
 * and compared with a CPU copy, word for word, and with the records a figure
 * of the pane gathers from its own copy of the positions
 * (`figure-export/components/connectivity-figure.js`), which its point pass
 * and its vector lines draw.
 */
test('the gathered draw records are the CPU\'s copy of the positions and strengths, bit for bit, and a figure\'s', async ({ page }) => {
  await page.goto('/index.html', { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async () => {
    const { EDGE_GATHER_FS_SOURCE, EDGE_GATHER_VARYINGS, EDGE_GATHER_VARYINGS_PER_RECORD, EDGE_GATHER_VS_SOURCE } = await import('/assets/js/rendering/shaders/edge-grid-shaders.js');
    const { createTransformFeedbackProgram } = await import('/assets/js/rendering/gl-utils.js');
    const { allocateLinearTexture, planLinearTextureFor, setLinearLayoutUniform, writeLinearTextureRows } = await import('/assets/js/rendering/linear-texture.js');
    const { gatherConnectivityVertices } = await import('/assets/js/app/ui/modules/figure-export/components/connectivity-figure.js');
    const gl = document.createElement('canvas').getContext('webgl2');
    // Positions with every mantissa bit in use, over many magnitudes and both signs.
    const cellCount = 37;
    const positions = Float32Array.from({ length: cellCount * 3 }, (_, index) => ((index % 2 ? -1 : 1) * (index + 1) / 3) * 10 ** ((index % 9) - 4));
    const edges = [[0, 36], [5, 6], [36, 1], [17, 17], [20, 3]];
    const strengths = Float32Array.of(1 / 3, 2 ** -126, 1, 0.1, 0.7);
    const strengthBits = new Uint32Array(strengths.buffer);
    const selection = new Uint32Array(edges.length * 3);
    edges.forEach(([source, destination], edge) => selection.set([source, destination, strengthBits[edge]], edge * 3));

    const plan = planLinearTextureFor(gl, cellCount);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    allocateLinearTexture(gl, gl.RGB32F, plan);
    writeLinearTextureRows(gl, plan, gl.RGB, gl.FLOAT, positions, 3);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, selection, gl.STATIC_DRAW);
    for (const location of [0, 1, 2]) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribIPointer(location, 1, gl.UNSIGNED_INT, 12, location * 4);
    }
    const feedback = gl.createTransformFeedback();
    /** What the gather writes with `recordsPerEdge` records an edge, read back. */
    const gather = recordsPerEdge => {
      const captured = EDGE_GATHER_VARYINGS.slice(0, recordsPerEdge * EDGE_GATHER_VARYINGS_PER_RECORD);
      const program = createTransformFeedbackProgram(gl, EDGE_GATHER_VS_SOURCE, EDGE_GATHER_FS_SOURCE, captured);
      const records = gl.createBuffer();
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, records);
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, edges.length * recordsPerEdge * 28, gl.STATIC_READ);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, records);
      gl.useProgram(program);
      gl.uniform1i(gl.getUniformLocation(program, 'u_positions'), 0);
      setLinearLayoutUniform(gl, gl.getUniformLocation(program, 'u_positionsShape'), plan);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, edges.length);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      const gathered = new Uint32Array(edges.length * recordsPerEdge * 7);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, records);
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, gathered);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
      return Array.from(gathered);
    };
    const once = gather(1);
    const forEachCorner = gather(4);

    const positionBits = new Uint32Array(positions.buffer);
    const copied = edges.map(([source, destination], edge) => [
      ...positionBits.subarray(source * 3, source * 3 + 3),
      ...positionBits.subarray(destination * 3, destination * 3 + 3),
      strengthBits[edge],
    ]);
    const figure = new Uint32Array(gatherConnectivityVertices(selection, positions, 3).buffer);
    const error = gl.getError();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { error, once, forEachCorner, copied, figure: Array.from(figure) };
  });
  expect(result.error).toBe(0);
  expect(result.once).toEqual(result.copied.flat());
  expect(result.forEachCorner).toEqual(result.copied.flatMap(record => [record, record, record, record].flat()));
  expect(result.figure).toEqual(result.forEachCorner);
});

/**
 * The edge draw reads each edge from its record alone (attributes,
 * no texture: on Metal the same vertex arithmetic on fetched positions can
 * rasterize a line differently), and draws its strength as its opacity:
 * the line's alpha times the edge's strength, unfogged. Its four corners make
 * one rectangle, every pixel of it covered once: added up, each pixel of the
 * edge holds one edge's opacity, and none outside it any. Its width counts
 * CSS pixels: the same view on a 2× screen (twice the pixels each way) draws
 * it twice as many pixels wide.
 */
test('an edge is drawn from its record, its strength as its opacity, as wide in CSS pixels on a 2× screen', async ({ page }) => {
  await page.goto('/index.html', { waitUntil: 'domcontentloaded' });
  const result = await page.evaluate(async () => {
    const { EDGE_LINE_FS_SOURCE, EDGE_LINE_VS_SOURCE } = await import('/assets/js/rendering/shaders/edge-grid-shaders.js');
    const { createProgram } = await import('/assets/js/rendering/gl-utils.js');
    const canvas = document.createElement('canvas');
    canvas.width = 66;
    canvas.height = 66;
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
    const program = createProgram(gl, EDGE_LINE_VS_SOURCE, EDGE_LINE_FS_SOURCE);
    const samplerTypes = new Set([
      gl.SAMPLER_2D, gl.SAMPLER_3D, gl.SAMPLER_CUBE, gl.SAMPLER_2D_ARRAY, gl.SAMPLER_2D_SHADOW,
      gl.INT_SAMPLER_2D, gl.INT_SAMPLER_3D, gl.INT_SAMPLER_2D_ARRAY,
      gl.UNSIGNED_INT_SAMPLER_2D, gl.UNSIGNED_INT_SAMPLER_3D, gl.UNSIGNED_INT_SAMPLER_2D_ARRAY,
    ]);
    const samplers = Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) }, (_, index) => gl.getActiveUniform(program, index))
      .filter(uniform => samplerTypes.has(uniform.type)).map(uniform => uniform.name);
    const attributes = Object.fromEntries(['a_quadPos', 'a_source', 'a_destination', 'a_strength'].map(name => [name, gl.getAttribLocation(program, name)]));

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(attributes.a_quadPos);
    gl.vertexAttribPointer(attributes.a_quadPos, 2, gl.FLOAT, false, 0, 0);
    const instance = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instance);
    for (const [name, components, offset] of [['a_source', 3, 0], ['a_destination', 3, 12], ['a_strength', 1, 24]]) {
      gl.enableVertexAttribArray(attributes[name]);
      gl.vertexAttribPointer(attributes[name], components, gl.FLOAT, false, 28, offset);
      gl.vertexAttribDivisor(attributes[name], 1);
    }
    const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    // One horizontal edge across the middle of a view `size` pixels square,
    // 3 CSS pixels wide at `pixelRatio` drawn pixels a CSS pixel.
    const drawEdge = (strength, added, { size, pixelRatio }) => {
      gl.bufferData(gl.ARRAY_BUFFER, Float32Array.of(-0.6, 0, 0, 0.6, 0, 0, strength), gl.STATIC_DRAW);
      gl.viewport(0, 0, size, size);
      if (added) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
      } else {
        gl.disable(gl.BLEND);
      }
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      const at = name => gl.getUniformLocation(program, name);
      gl.uniformMatrix4fv(at('u_mvpMatrix'), false, identity);
      gl.uniformMatrix4fv(at('u_modelViewMatrix'), false, identity);
      gl.uniform2f(at('u_viewportSize'), size, size);
      gl.uniform1f(at('u_lineWidth'), 3);
      gl.uniform1f(at('u_pixelRatio'), pixelRatio);
      gl.uniform3f(at('u_lineColor'), 1, 1, 1);
      gl.uniform1f(at('u_lineAlpha'), 1);
      gl.uniform1f(at('u_fogNear'), 0);
      gl.uniform1f(at('u_fogScale'), 0);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
      const pixels = new Uint8Array(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const oneX = { size: 33, pixelRatio: 1 };
    const center = ((oneX.size - 1) / 2) * (oneX.size + 1) * 4 + 3;
    const alphas = [1, 0.6, 0.25].map(strength => drawEdge(strength, false, oneX)[center]);
    // Added up, a pixel two of the edge's triangles cover holds twice its
    // opacity, and one none covers holds none. On a 1× screen the edge
    // covers columns 7 to 25 (x from 6.6 to 26.4) and rows 15 to 17 (y from
    // 15 to 18); on a 2× one columns 13 to 52 (x from 13.2 to 52.8) and rows
    // 30 to 35 (y from 30 to 36).
    const coverage = (screen, [left, right], [bottom, top]) => {
      const added = drawEdge(0.25, true, screen);
      const covered = {};
      for (let row = 0; row < screen.size; row++) {
        for (let column = 0; column < screen.size; column++) {
          const alpha = added[(row * screen.size + column) * 4 + 3];
          const inside = column >= left && column <= right && row >= bottom && row <= top;
          covered[alpha] = (covered[alpha] ?? 0) + 1;
          if (inside !== (alpha === 64)) covered.misplaced = (covered.misplaced ?? 0) + 1;
        }
      }
      return covered;
    };
    const covered = coverage(oneX, [7, 25], [15, 17]);
    const coveredTwoX = coverage({ size: 66, pixelRatio: 2 }, [13, 52], [30, 35]);
    const error = gl.getError();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { samplers, attributes, alphas, covered, coveredTwoX, error };
  });
  expect(result.error).toBe(0);
  expect(result.samplers).toEqual([]);
  // The record's layout as the edge layer writes it (`CONNECTIVITY_DRAW_FLOATS`): the quad corner on its own.
  expect(result.attributes).toEqual({ a_quadPos: 0, a_source: 1, a_destination: 2, a_strength: 3 });
  expect(result.alphas).toEqual([255, 153, 64]);
  expect(result.covered).toEqual({ 0: 33 * 33 - 19 * 3, 64: 19 * 3 });
  // Six drawn rows on the 2× screen: three CSS pixels, as on the 1× one.
  expect(result.coveredTwoX).toEqual({ 0: 66 * 66 - 40 * 6, 64: 40 * 6 });
});
