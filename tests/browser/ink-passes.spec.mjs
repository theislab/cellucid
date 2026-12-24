/**
 * The density ink's passes on a real GPU (`rendering/ink/`, `rendering/density/`):
 * the frame the renderer and the figure export both resolve through them.
 *
 * - A cloud drawn twice is the same bytes, in both mixes and in two panes of
 *   one frame: the float sums and their reduction repeat for one draw order,
 *   which the screen and a figure's pixel parity rest on.
 * - The resolved frame equals the CPU reference (`tests/helpers/ink-reference.mjs`,
 *   whose k rule `ink-k-rule-contract.test.mjs` pins), byte for byte, for
 *   three layers at a read share, the mix of values through a colour map,
 *   the neutral ink and two panes of different densities (each pane takes
 *   its own typical density, so their ink is the same). A fixture is only
 *   used where no reference value lies within a hundredth of a level of a
 *   rounding boundary, so the GPU's float32 cannot round the other way.
 * - A 2× screen inks a pane as a 1× one: the same picture at twice the drawn
 *   pixels is each pixel twice over, byte for byte.
 * - Each pane leaves the caller's state as it found it.
 * - The shared reduction folds a texture to its exact maximum and its exact
 *   sum (integers, so any order of addition is exact).
 *
 * An engine without float blending cannot draw the ink at all; each of the
 * three this suite runs in has it, so a missing extension fails here.
 */
import { expect, test } from './helpers/test.mjs';
import { INK_BLOCK_CSS_PX } from '../../assets/js/rendering/ink/ink-shaders.js';
import { REDUCTION_FOLD } from '../../assets/js/rendering/density/reduce.js';
import { linearOf, resolveInk } from '../helpers/ink-reference.mjs';

const WEBGL_HARNESS = '/tests/browser/fixtures/webgl-harness.html';
const HARNESS = '/tests/browser/fixtures/ink-harness.mjs';
const WIDTH = 96;
const HEIGHT = 64;
/** The deposit of a sprite of one pixel's diameter: its true area. */
const ONE_PIXEL_AREA = Math.PI / 4;
const ZERO = [0.83, 0.83, 0.83];
const FADE = [0.95, 0.95, 0.96];
const STOPS = [[0.267, 0.004, 0.329], [0.229, 0.322, 0.546], [0.128, 0.567, 0.551], [0.369, 0.789, 0.383], [0.993, 0.906, 0.144]];

/** A seeded generator in [0, 1). */
function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * A batch of one-pixel sprites, one at the centre of each pixel of `rect`
 * (pane pixels; every other one in a checkerboard when `checker`).
 */
function patch({ rect: [x0, y0, width, height], color, value = null, weight, checker = false }) {
  const pixels = [];
  for (let y = y0; y < y0 + height; y++) {
    for (let x = x0; x < x0 + width; x++) if (!checker || (x + y) % 2 === 0) pixels.push(x, y);
  }
  const count = pixels.length / 2;
  return {
    pixels,
    colors: Array.from({ length: count }, () => color).flat(),
    values: value === null ? null : new Array(count).fill(value),
    size: 1,
    weight,
  };
}

/** The targets' sums the batches of `panes` deposit, as the reference reads them. */
function fieldOf(panes) {
  const coloured = new Float64Array(WIDTH * HEIGHT * 4);
  const lower = new Float64Array(WIDTH * HEIGHT * 2);
  for (const { viewport, batches, resolve } of panes) {
    for (const batch of batches) {
      for (let i = 0; i < batch.pixels.length / 2; i++) {
        const at = (viewport[1] + batch.pixels[i * 2 + 1]) * WIDTH + viewport[0] + batch.pixels[i * 2];
        const w = batch.weight * ONE_PIXEL_AREA;
        const layer = batch.colors[i * 4 + 3];
        if (layer === 254) lower[at * 2] += w;
        else if (layer === 253) lower[at * 2 + 1] += w;
        else {
          for (let c = 0; c < 3; c++) {
            coloured[at * 4 + c] += resolve.mix === 'values'
              ? (c === 0 ? w * batch.values[i] : 0)
              : w * linearOf(batch.colors[i * 4 + c] / 255);
          }
          coloured[at * 4 + 3] += w;
        }
      }
    }
  }
  return { coloured, lower };
}

/**
 * The frame's bytes the reference resolves `panes` to over transparent, and
 * how many of its values lie within a hundredth of a level of a rounding
 * boundary.
 */
function referenceFrame(panes) {
  const field = fieldOf(panes);
  const bytes = new Uint8Array(WIDTH * HEIGHT * 4);
  let borderline = 0;
  for (const pane of panes) {
    const [x0, y0, width, height] = pane.viewport;
    const resolved = resolveInk({ width: WIDTH, ...field, region: [x0, y0, width, height], ...pane.resolve });
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let c = 0; c < 4; c++) {
          const level = resolved[(y * width + x) * 4 + c] * 255;
          if (Math.abs(level - Math.floor(level) - 0.5) < 0.01) borderline++;
          bytes[((y0 + y) * WIDTH + x0 + x) * 4 + c] = Math.round(level);
        }
      }
    }
  }
  return { bytes, borderline };
}

/** The first pixels at which two frames differ, for a failure's message. */
function differences(actual, expected) {
  const found = [];
  for (let i = 0; i < expected.length && found.length < 5; i += 4) {
    const a = actual.slice(i, i + 4);
    const e = Array.from(expected.slice(i, i + 4));
    if (a.some((value, c) => value !== e[c])) found.push({ pixel: [(i / 4) % WIDTH, Math.floor(i / 4 / WIDTH)], actual: a, expected: e });
  }
  return found;
}

const resolveWith = overrides => ({
  strength: 1,
  readShare: 1,
  zeroColor: ZERO,
  unreadColor: FADE,
  neutralInk: null,
  mix: 'colors',
  colorMap: null,
  // No highlight is shown: nothing is mixed toward the background.
  tint: [1, 1, 1, 0],
  ...overrides,
});

/** Three layers in one pane: two colours mixing, a sparse colour, the cells beneath and the cells not read. */
function layeredPane(mix) {
  const value = t => (mix === 'values' ? t : null);
  return {
    viewport: [5, 3, 70, 50],
    batches: [
      patch({ rect: [0, 0, 40, 30], color: [230, 25, 75, 255], value: value(0.1), weight: 3 }),
      patch({ rect: [20, 10, 40, 30], color: [60, 180, 75, 255], value: value(0.9), weight: 1.5 }),
      patch({ rect: [50, 0, 20, 50], color: [0, 130, 200, 255], value: value(0.55), weight: 7, checker: true }),
      patch({ rect: [0, 25, 70, 25], color: [211, 211, 211, 254], weight: 2 }),
      patch({ rect: [10, 0, 30, 50], color: [211, 211, 211, 253], weight: 0.8 }),
    ],
    resolve: resolveWith({ readShare: 0.5, strength: 0.87, mix, colorMap: mix === 'values' ? STOPS : null }),
  };
}

/**
 * The panes drawn on one ink canvas (`first`), and where `twice`, drawn again
 * (`second`) and whether the two are the same bytes (`repeated`, null when
 * they are). While they differ both are drawn again, until they are the same
 * bytes or the suite's bound runs out (`untilSame`): a software renderer may run a
 * program's first draws on other code than its later ones. At another
 * `pixelRatio` the canvas is as many CSS pixels, and the panes are given in
 * its drawn pixels.
 */
async function drawInPage(page, panes, { twice = false, pixelRatio = 1 } = {}) {
  return page.evaluate(async ({ harnessUrl, panes, width, height, pixelRatio, twice, timeout }) => {
    const { createInkCanvas, drawInk } = await import(harnessUrl);
    const { untilSame, rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    const harness = createInkCanvas(width, height, pixelRatio);
    let first = drawInk(harness, panes);
    let second = null;
    let repeated = null;
    if (twice) {
      const drawn = await untilSame({
        draw: round => [round === 0 ? first : drawInk(harness, panes), drawInk(harness, panes)],
        compare: ([left, right]) => {
          const differing = left.bytes.filter((byte, index) => byte !== right.bytes[index]).length;
          return differing === 0 ? null : `the cloud drawn twice: ${differing} bytes differ`;
        },
        timeout,
        renderer: rendererOf(harness.gl),
      });
      [first, second] = drawn.captures;
      repeated = drawn.verdict;
    }
    const live = harness.ink.isLive();
    harness.ink.delete();
    return { first, second, repeated, live, deleted: harness.ink.isLive() };
  }, { harnessUrl: HARNESS, panes, width: WIDTH * pixelRatio, height: HEIGHT * pixelRatio, pixelRatio, twice, timeout: test.info().config.metadata.expectTimeoutMs });
}

test.beforeEach(async ({ page }) => {
  await page.goto(WEBGL_HARNESS);
});

test('a cloud of ink drawn twice is the same bytes, in both mixes and in two panes of a frame', async ({ page }) => {
  const random = seeded(7);
  const cloud = (width, height, count) => {
    const batches = [];
    for (const [size, layer] of [[0.5, 255], [3, 255], [14, 255], [2, 254], [5, 253]]) {
      const pixels = [];
      const colors = [];
      const values = [];
      for (let i = 0; i < count; i++) {
        pixels.push(random() * width - 0.5, random() * height - 0.5);
        colors.push(Math.floor(random() * 256), Math.floor(random() * 256), Math.floor(random() * 256), layer);
        values.push(random());
      }
      batches.push({ pixels, colors, values, size, weight: 0.25 + random() });
    }
    return batches;
  };
  const panes = [
    { viewport: [0, 0, 60, 64], batches: cloud(60, 64, 8000), resolve: resolveWith({ readShare: 0.7 }) },
    { viewport: [60, 0, 36, 64], batches: cloud(36, 64, 6000), resolve: resolveWith({ mix: 'values', colorMap: STOPS, strength: 2.5 }) },
  ];
  const { first, second, repeated, live, deleted } = await drawInPage(page, panes, { twice: true });
  expect(first.error).toBe(0);
  expect(second.error).toBe(0);
  expect(first.states).toEqual([[], []]);
  let inked = 0;
  for (let i = 3; i < first.bytes.length; i += 4) if (first.bytes[i] > 0) inked++;
  expect(inked).toBeGreaterThan(WIDTH * HEIGHT * 0.9);
  expect(repeated).toBeNull();
  expect(live).toBe(true);
  expect(deleted).toBe(false);
});

const REFERENCE_CASES = [
  ['three layers at a read share', () => [layeredPane('colors')]],
  ['the mix of values through a colour map', () => [layeredPane('values')]],
  ['the neutral ink', () => [{ ...layeredPane('colors'), resolve: resolveWith({ neutralInk: [0.15, 0.15, 0.17] }) }]],
  ['two panes at densities three to one', () => [0, 48].map((x, index) => ({
    viewport: [x, 0, 48, 64],
    batches: [
      patch({ rect: [4, 6, 30, 40], color: [245, 130, 48, 255], weight: index === 0 ? 2 : 6 }),
      patch({ rect: [20, 30, 25, 30], color: [145, 30, 180, 255], weight: index === 0 ? 0.5 : 1.5 }),
    ],
    resolve: resolveWith({ strength: 0.5 }),
  }))],
];

for (const [name, make] of REFERENCE_CASES) {
  test(`the ink's frame equals its CPU reference: ${name}`, async ({ page }) => {
    const panes = make();
    const expected = referenceFrame(panes);
    expect(expected.borderline, 'a reference value lies on a rounding boundary: move the fixture').toBe(0);
    const { first } = await drawInPage(page, panes);
    expect(first.error).toBe(0);
    expect(first.states.every(changed => changed.length === 0)).toBe(true);
    expect(differences(first.bytes, expected.bytes)).toEqual([]);
  });
}

test('two panes of one field at densities three to one ink alike', async ({ page }) => {
  const panes = REFERENCE_CASES[3][1]();
  const { first } = await drawInPage(page, panes);
  for (let y = 0; y < HEIGHT; y++) {
    const left = first.bytes.slice(y * WIDTH * 4, (y * WIDTH + 48) * 4);
    const right = first.bytes.slice((y * WIDTH + 48) * 4, (y + 1) * WIDTH * 4);
    expect(right).toEqual(left);
  }
});

test('a 2× screen inks a pane as a 1× one, each pixel twice over', async ({ page }) => {
  const panesAt = ratio => [0, 48].map((x, index) => ({
    viewport: [x, 0, 48, 64].map(value => value * ratio),
    batches: [
      patch({ rect: [4, 6, 30, 40].map(value => value * ratio), color: [245, 130, 48, 255], weight: index === 0 ? 2 : 6 }),
      patch({ rect: [20, 30, 25, 30].map(value => value * ratio), color: [145, 30, 180, 255], weight: index === 0 ? 0.5 : 1.5 }),
    ],
    resolve: resolveWith({ strength: 0.5 }),
  }));
  // Four times the texels a block are added in another order, so its sum may end in another last bit.
  expect(referenceFrame(panesAt(1)).borderline, 'a value lies on a rounding boundary: move the fixture').toBe(0);
  const { first: one } = await drawInPage(page, panesAt(1));
  const { first: two } = await drawInPage(page, panesAt(2), { pixelRatio: 2 });
  expect([one.error, two.error]).toEqual([0, 0]);
  const doubled = [];
  for (let y = 0; y < HEIGHT * 2; y++) {
    for (let x = 0; x < WIDTH * 2; x++) {
      const at = ((y >> 1) * WIDTH + (x >> 1)) * 4;
      doubled.push(one.bytes[at], one.bytes[at + 1], one.bytes[at + 2], one.bytes[at + 3]);
    }
  }
  expect(doubled.some(value => value > 0)).toBe(true);
  expect(two.bytes.filter((byte, index) => byte !== doubled[index]).length, 'bytes that differ').toBe(0);
});

test('the ink holds its targets\' bytes, and the shared reduction folds to the exact maximum and sum', async ({ page }) => {
  const cases = [
    { op: 'max', format: 'R32F', levels: [37, 23], input: [37, 23] },
    { op: 'sum', format: 'RG32F', levels: [50, 31], input: [45, 29] },
    { op: 'sum', format: 'RG32F', levels: [1, 1], input: [1, 1] },
  ];
  const random = seeded(11);
  const inputs = cases.map(({ format, levels: [width, height] }) => (
    Array.from({ length: width * height * (format === 'R32F' ? 1 : 2) }, () => Math.floor(random() * 4096))
  ));
  const result = await page.evaluate(async ({ cases, inputs, harnessUrl, width, height }) => {
    const { createInkCanvas } = await import(harnessUrl);
    const { FullPaneTriangle } = await import('/assets/js/rendering/density/full-pane.js');
    const { ReductionChain, ReductionLevels } = await import('/assets/js/rendering/density/reduce.js');
    const harness = createInkCanvas(width, height);
    const inkBytes = harness.ink.bytes;
    const { gl } = harness;
    const fullPane = new FullPaneTriangle(gl);
    const folded = cases.map(({ op, format, levels: [levelsWidth, levelsHeight], input: [inputWidth, inputHeight] }, index) => {
      const chain = new ReductionChain(gl, op, fullPane);
      const levels = new ReductionLevels(gl, levelsWidth, levelsHeight, format);
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl[format], levelsWidth, levelsHeight);
      // A float32 texture is read unfiltered, as every density target is (filtered, it reads 0).
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, levelsWidth, levelsHeight, format === 'R32F' ? gl.RED : gl.RG, gl.FLOAT, new Float32Array(inputs[index]));
      const reduced = chain.reduce(levels, texture, inputWidth, inputHeight);
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, reduced, 0);
      const texel = new Float32Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, texel);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      const live = chain.isLive();
      const bytes = levels.bytes;
      levels.delete();
      chain.delete();
      return { texel: Array.from(texel), live, bytes, gone: chain.isLive() };
    });
    const triangleLive = fullPane.isLive();
    fullPane.delete();
    return { inkBytes, folded, triangleLive, triangleGone: fullPane.isLive(), error: gl.getError() };
  }, { cases, inputs, harnessUrl: HARNESS, width: WIDTH, height: HEIGHT });

  expect(result.error).toBe(0);
  const levelBytes = (width, height, bytesPerTexel) => {
    let bytes = 0;
    while (width > 1 || height > 1) {
      width = Math.ceil(width / REDUCTION_FOLD);
      height = Math.ceil(height / REDUCTION_FOLD);
      bytes += width * height * bytesPerTexel;
    }
    return bytes;
  };
  const blocks = [Math.ceil(WIDTH / INK_BLOCK_CSS_PX), Math.ceil(HEIGHT / INK_BLOCK_CSS_PX)];
  expect(result.inkBytes).toBe(WIDTH * HEIGHT * 24 + blocks[0] * blocks[1] * 8 + levelBytes(blocks[0], blocks[1], 8));
  cases.forEach(({ op, format, levels: [levelsWidth], input: [inputWidth, inputHeight] }, index) => {
    const channels = format === 'R32F' ? 1 : 2;
    const expected = [0, 0];
    for (let y = 0; y < inputHeight; y++) {
      for (let x = 0; x < inputWidth; x++) {
        for (let c = 0; c < channels; c++) {
          const value = inputs[index][(y * levelsWidth + x) * channels + c];
          expected[c] = op === 'max' ? Math.max(expected[c], value) : expected[c] + value;
        }
      }
    }
    const { texel, live, bytes, gone } = result.folded[index];
    expect(texel.slice(0, channels)).toEqual(expected.slice(0, channels));
    expect(bytes).toBe(levelBytes(cases[index].levels[0], cases[index].levels[1], channels * 4));
    expect([live, gone]).toEqual([true, false]);
  });
  expect([result.triangleLive, result.triangleGone]).toEqual([true, false]);
});
