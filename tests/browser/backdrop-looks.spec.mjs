/**
 * The baked backdrop looks (`Atelier`, `Nebula`, `Abyss`, `Aurora` in light
 * and dark; `rendering/backdrops/`) in the places a user reaches them.
 *
 * - Every look draws in a 3-D and a 2-D pane with finite state and no WebGL
 *   error, on a page colored exactly like the canvas, and the scene goes
 *   quiet once its bake has landed: no frame is drawn while nothing changes.
 * - In a two-pane grid each pane draws the look, and the panes go quiet.
 * - Below the Atelier floor the look still draws (the backlit paper).
 * - With reduced motion the look appears without a fade and ambient motion
 *   cannot start; without it, ambient motion runs at no more than 30 Hz and
 *   stops when switched off.
 * - A look fading in changes the layer under the highlights: while it fades,
 *   a pulse draws its panes whole every frame instead of over what they keep
 *   (`rendering/base-layer-cache.js`, `pulse-sample-mask.js`), and draws
 *   over it again once the look has faded in.
 * - A session carries a look out and back.
 * - Figure export redraws the look under the points, in PNG and in SVG, and
 *   of the sky it bakes the part the figure looks at, whole.
 * - A mote of the Abyss is as wide in CSS pixels on a 2× screen as on a 1×
 *   one, the widest too: the sizes the renderer's own draw gives its points,
 *   read back by transform feedback.
 */

import { expect, test } from './helpers/test.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { sceneQuietness } from './helpers/frame-scheduling.mjs';
import { installMultiDimensionFixture } from './helpers/multi-dimension-fixture.mjs';
import { showDimension } from './helpers/shown-map.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { BACKDROP_AMBIENT_MAX_HZ, BACKDROP_LOOKS, BACKDROP_LOOK_IDS } from '../../assets/js/rendering/backdrops/backdrop-looks.js';
import { clickSaveSession, clickLoadSession } from './helpers/session-buttons.mjs';
import { WITHOUT_NOTICES } from './helpers/what-pages-said.mjs';

// Bakes, several looks and multiview frames: the macOS Firefox runners render
// in software, so the file carries its own budget, like the other WebGL specs.
test.describe.configure({ timeout: 240_000 });

const ROOT = appUrl('/tests/browser/fixtures/generated-studio-dimensions/');
const DATASET_ID = 'studio-1d-2d-3d';
const DATASET_NAME = 'Studio dimensions fixture';

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => {
    errors.push(`page: ${error.stack || error.message}`);
  });
  return errors;
}

async function openFixture(page) {
  await installMultiDimensionFixture(page, {
    root: ROOT,
    datasetId: DATASET_ID,
    name: DATASET_NAME,
    cellCount: 3_000,
  });
  await page.goto(
    `/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET_ID}`,
    { waitUntil: 'domcontentloaded' },
  );
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(DATASET_NAME);
}

async function setControl(page, id, value) {
  await page.evaluate(([controlId, controlValue]) => {
    const element = document.getElementById(controlId);
    if (element === null) throw new Error(`no control #${controlId}`);
    element.value = String(controlValue);
    if (element.value !== String(controlValue)) {
      throw new Error(`#${controlId} has no option "${controlValue}"`);
    }
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, [id, value]);
}

async function setDimension(page, viewId, dimension) {
  await showDimension(page, dimension);
  await expect.poll(() => page.evaluate(
    id => window._cellucidViewer.getViewDimension(id),
    viewId,
  )).toBe(dimension);
}

/** Select a look and wait until it is baked, faded in and the scene is quiet. */
async function showLook(page, look) {
  await setControl(page, 'background-select', look);
  await expect.poll(() => page.evaluate(() => {
    const d = window._cellucidViewer.getBackdropLookDiagnostics();
    return { activeId: d.activeId, opacity: d.opacity, queued: d.jobsQueued };
  }), { timeout: 60_000 }).toEqual({ activeId: look, opacity: 1, queued: 0 });
  await expect.poll(() => sceneQuietness(page), { timeout: 60_000 }).toBe('quiet');
}

/**
 * Count the look passes drawn, and record any non-finite uniform handed to a
 * look program or a WebGL error. Look programs are recognized by their source.
 */
async function installLookProbe(page) {
  await page.evaluate(() => {
    const gl = window._cellucidViewer.getGLContext();
    const probe = { draws: 0, nonFinite: [] };
    const lookPrograms = new WeakMap();
    const lookIsCurrent = () => {
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      if (program === null) return false;
      if (!lookPrograms.has(program)) {
        const shaders = gl.getAttachedShaders(program) ?? [];
        lookPrograms.set(program, shaders.some(
          shader => (gl.getShaderSource(shader) ?? '').includes('virtualSkyRay'),
        ));
      }
      return lookPrograms.get(program);
    };
    // Wrapped on the prototype, for the viewer's context only: the draw
    // counters of helpers/frame-scheduling.mjs wrap and then delete the
    // context's own properties, which would remove an instance wrapper.
    const proto = Object.getPrototypeOf(gl);
    for (const name of ['uniform1f', 'uniform3f', 'uniform4f', 'uniform2f', 'uniformMatrix4fv']) {
      const original = proto[name];
      proto[name] = function probedUniform(location, ...values) {
        if (this === gl && lookIsCurrent()) {
          const numbers = values.flatMap(value => (
            ArrayBuffer.isView(value) || Array.isArray(value) ? Array.from(value) : [value]
          )).filter(value => typeof value === 'number');
          if (numbers.some(value => !Number.isFinite(value))) probe.nonFinite.push(name);
        }
        return Reflect.apply(original, this, [location, ...values]);
      };
    }
    const drawArrays = proto.drawArrays;
    proto.drawArrays = function probedDrawArrays(mode, ...rest) {
      if (this === gl && mode === gl.TRIANGLES && lookIsCurrent()) probe.draws += 1;
      return Reflect.apply(drawArrays, this, [mode, ...rest]);
    };
    window.__lookProbe = probe;
  });
}

/** Force one frame and return what the look passes did in it. */
async function lookFrame(page) {
  await page.evaluate(() => {
    window.__lookProbe.draws = 0;
    window.__lookProbe.nonFinite.length = 0;
  });
  // A real change (setters ignore an unchanged value), then two frames: the
  // viewer re-arms its frame first, so they contain the one it owes.
  await page.evaluate(() => new Promise(resolve => {
    const viewer = window._cellucidViewer;
    const size = viewer.getPresentedViewState('live').renderState.pointSize;
    viewer.setPointSize(size === 3 ? 3.5 : 3);
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  return page.evaluate(() => {
    const gl = window._cellucidViewer.getGLContext();
    return {
      draws: window.__lookProbe.draws,
      nonFinite: [...window.__lookProbe.nonFinite],
      glError: gl.getError(),
    };
  });
}

/**
 * The spread of the canvas corner (where the fixture draws no cell): a look
 * paints structure and grain there, a plain clear color paints none.
 */
async function cornerSpread(page) {
  const image = decodePng(await page.locator('#glcanvas').screenshot(WITHOUT_NOTICES));
  const { width, channels, pixels } = image;
  let min = 255;
  let max = 0;
  for (let y = 4; y < 44; y++) {
    for (let x = width - 44; x < width - 4; x++) {
      const at = (y * width + x) * channels;
      const value = (pixels[at] + pixels[at + 1] + pixels[at + 2]) / 3;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  return max - min;
}

// One opening: the looks are shown one after another, each in a 3-D and a
// 2-D pane, then the camera goes under the Atelier floor.
test('every look draws in 3-D and 2-D panes and the scene goes quiet; below the Atelier floor the look still draws', async ({ page }) => {
  test.setTimeout((BACKDROP_LOOK_IDS.length + 1) * 90_000);
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  await installLookProbe(page);
  for (const look of BACKDROP_LOOK_IDS) {
    await test.step(`the ${look} look draws in 3-D and 2-D panes and the scene goes quiet`, async () => {
      for (const dimension of [3, 2]) {
        await setDimension(page, 'live', dimension);
        await showLook(page, look);
        if (dimension === 3) {
          // Which level the sky reached and how the GPU measured: a CI cell on
          // a software rasterizer stops early, and the log says where.
          console.log(`[backdrop-looks] ${look}: ${await page.evaluate(() => {
            const d = window._cellucidViewer.getBackdropLookDiagnostics();
            const family = Object.entries(d.families).find(([, f]) => f.ready)?.[1] ?? null;
            return JSON.stringify(family === null ? null : {
              family: family.family, cubeSize: family.cubeSize, readyMs: Math.round(family.readyMs),
              wallMs: Math.round(family.wallMs), texelRateMs: family.texelRateMs,
              levels: (family.levels ?? []).map(l => ({ size: l.size, bands: l.bands, gpuMs: Math.round(l.gpuMs), wallMs: Math.round(l.wallMs) })),
            });
          })}`);
        }
        const frame = await lookFrame(page);
        expect(frame.nonFinite, `${look} ${dimension}-D: non-finite uniforms`).toEqual([]);
        expect(frame.glError, `${look} ${dimension}-D: WebGL error`).toBe(0);
        expect(frame.draws, `${look} ${dimension}-D: look passes drawn`).toBeGreaterThanOrEqual(1);
        await expect.poll(() => sceneQuietness(page)).toBe('quiet');
        expect(await cornerSpread(page), `${look} ${dimension}-D: the corner shows the look`)
          .toBeGreaterThan(0);
      }
      // The page behind the canvas is exactly the color the canvas clears to.
      const [r, g, b] = BACKDROP_LOOKS[look].surface;
      await expect.poll(() => page.evaluate(
        () => getComputedStyle(document.body).backgroundColor,
      )).toBe(`rgb(${r}, ${g}, ${b})`);
      expect(await page.evaluate(() => Array.from(
        window._cellucidViewer.getPresentedViewState('live').renderState.bgColor,
        channel => Math.round(channel * 255),
      ))).toEqual([r, g, b]);
      expect(productErrors).toEqual([]);
    });
  }

  await test.step('below the Atelier floor the look still draws', async () => {
    await setDimension(page, 'live', 3);
    await showLook(page, 'atelier');
    await page.evaluate(() => {
      const viewer = window._cellucidViewer;
      const camera = viewer.getCameraState();
      camera.navigationMode = 'orbit';
      // Well below the equator: the camera looks up from under the floor.
      camera.orbit.phi = 2.5;
      viewer.setCameraState(camera);
    });
    const eyeBelowFloor = await page.evaluate(() => {
      const state = window._cellucidViewer.getPresentedViewState('live').renderState;
      return state.cameraPosition[1] < state.backdrop.floorY;
    });
    expect(eyeBelowFloor).toBe(true);
    const frame = await lookFrame(page);
    expect(frame.glError).toBe(0);
    expect(frame.draws).toBeGreaterThanOrEqual(1);
    expect(await cornerSpread(page)).toBeGreaterThan(0);
    expect(productErrors).toEqual([]);
  });
});

test('every pane of a grid draws the look, and the grid goes quiet', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  await installLookProbe(page);
  await page.locator('#split-keep-view-btn').click();
  await expect(page.locator('.split-badge')).toHaveCount(2);
  await page.evaluate(() => {
    window._cellucidViewer.setViewLayout('grid', 'live');
    window._cellucidState.setActiveView('live');
  });
  await expect(page.locator('.view-title-chip')).toHaveCount(2);
  for (const look of ['nebula', 'atelier']) {
    await showLook(page, look);
    const frame = await lookFrame(page);
    expect(frame.glError).toBe(0);
    expect(frame.draws, `${look}: one look pass per pane`).toBeGreaterThanOrEqual(2);
    await expect.poll(() => sceneQuietness(page)).toBe('quiet');
  }
  // Leaving the looks releases their bakes; nothing keeps working.
  await setControl(page, 'background-select', 'white');
  await expect.poll(() => page.evaluate(
    () => window._cellucidViewer.getBackdropLookDiagnostics().jobsQueued,
  )).toBe(0);
  await expect.poll(() => sceneQuietness(page)).toBe('quiet');
  expect(productErrors).toEqual([]);
});

test('while a look fades in, a pulse draws its panes whole every frame, and draws over what they keep once the look has faded in', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  // Every tenth cell highlighted, as a person who names them does: the rings pulse.
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    await getActions().dispatch('highlight.cells', { cells: Array.from({ length: 300 }, (_, i) => i * 10), label: 'pulse' });
  });
  // Only the pulse is left once its frames draw over what the panes keep: a kept base reused (single-sampled),
  // or only the samples under the rings drawn again (antialiased; `rendering/pulse-sample-mask.js`). Pulse-only
  // frames are paced (`rendering/ambient-frame-pacing.js`): on a slow renderer they come many animation frames
  // apart, so the wait is for the next one, however many animation frames that takes, not for one within a count
  // of them.
  const keptAtStart = await page.evaluate(() => {
    const stats = window._cellucidViewer.getBaseLayerStats();
    return stats.basesReused + stats.panesMasked;
  });
  await expect.poll(() => page.evaluate(() => {
    const stats = window._cellucidViewer.getBaseLayerStats();
    return stats.basesReused + stats.panesMasked;
  })).toBeGreaterThan(keptAtStart);

  // From before the look is chosen, frame by frame: how far its fade is, and how the pulse drew.
  const frames = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const viewer = window._cellucidViewer;
    const kept = stats => stats.basesReused + stats.panesMasked;
    const seen = [];
    let done;
    const sampled = new Promise(resolve => { done = resolve; });
    const sample = () => {
      const look = viewer.getBackdropLookDiagnostics();
      seen.push({ ready: look.families.abyss?.ready === true, opacity: look.opacity, kept: kept(viewer.getBaseLayerStats()) });
      const faded = seen.findIndex(frame => frame.opacity === 1);
      // Until the pulse draws over what the panes keep again, after the fade.
      if (faded >= 0 && seen.at(-1).kept > seen[faded].kept) done(seen);
      else requestAnimationFrame(sample);
    };
    sample();
    await getActions().dispatch('setting.set', { setting: 'background-select', value: 'abyss' });
    return sampled;
  });
  const ready = frames.findIndex(frame => frame.ready);
  const faded = frames.findIndex(frame => frame.opacity === 1);
  expect(ready, 'the look\'s bake lands').toBeGreaterThanOrEqual(0);
  // The fade takes a time, not a count of frames: where a frame takes longer, the one after the last without the look
  // shows all of it, and the bake landed in between. No pulse drew over kept panes there either.
  const unseen = frames.findLastIndex((frame, i) => i < faded && frame.opacity === 0);
  expect(unseen, 'the look fades in').toBeGreaterThanOrEqual(0);
  // From the frame its bake landed in to the frame its fade ended in, every pane was drawn whole.
  const fading = frames.slice(Math.min(ready, unseen), faded + 1);
  expect(fading.at(-1).kept, JSON.stringify(fading)).toBe(fading[0].kept);
  expect(frames.at(-1).kept).toBeGreaterThan(frames[faded].kept);
  expect(productErrors).toEqual([]);
});

test('reduced motion: no fade and no ambient motion; otherwise ambient motion is capped', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openFixture(page);
  await setControl(page, 'background-select', 'nebula');
  // The look appears at full strength in the frame its bake lands in.
  await expect.poll(() => page.evaluate(() => {
    const d = window._cellucidViewer.getBackdropLookDiagnostics();
    return d.families.nebula?.ready === true;
  }), { timeout: 60_000 }).toBe(true);
  await expect.poll(() => page.evaluate(
    () => window._cellucidViewer.getBackdropLookDiagnostics().opacity,
  )).toBe(1);
  expect(await page.evaluate(() => {
    window._cellucidViewer.setBackdropAmbientMotion(true);
    return window._cellucidViewer.getBackdropLookDiagnostics().ambient;
  })).toBe(false);
  await expect.poll(() => sceneQuietness(page)).toBe('quiet');

  // The system setting changes: ambient motion may start, at most 30 Hz.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(() => page.evaluate(
    () => window._cellucidViewer.getBackdropLookDiagnostics().ambient,
  )).toBe(true);
  // Ambient motion draws: a look pass lands, however long a frame takes on
  // this renderer (a software rasterizer can need more than a second for
  // one), so the proof waits for a draw rather than a clock.
  await installLookProbe(page);
  await page.evaluate(() => { window.__lookProbe.draws = 0; });
  await expect.poll(
    () => page.evaluate(() => window.__lookProbe.draws),
    { timeout: 60_000 },
  ).toBeGreaterThan(0);
  // And at most `BACKDROP_AMBIENT_MAX_HZ` times a second, however fast the
  // display: what moves it is one timer of that rate's length at a time, and
  // each tick owes one frame and its settle frame (one look pass a frame: a
  // single pane), with the two the tick before the count may still owe.
  const TICKS = 30;
  const paced = await page.evaluate(([tickMs, ticks]) => new Promise(resolve => {
    const set = window.setTimeout;
    const seen = { ticks: 0, armed: 0, mostArmed: 0 };
    window.setTimeout = (callback, ms, ...args) => {
      if (ms !== tickMs) return set(callback, ms, ...args);
      seen.armed += 1;
      seen.mostArmed = Math.max(seen.mostArmed, seen.armed);
      return set(() => {
        seen.armed -= 1;
        seen.ticks += 1;
        // From the first tick armed here to the one after the last.
        if (seen.ticks === 1) window.__lookProbe.draws = 0;
        if (seen.ticks > ticks) {
          window.setTimeout = set;
          resolve({ mostArmed: seen.mostArmed, draws: window.__lookProbe.draws });
        }
        callback(...args);
      }, ms);
    };
  }), [1000 / BACKDROP_AMBIENT_MAX_HZ, TICKS]);
  expect(paced.mostArmed).toBe(1);
  expect(paced.draws).toBeLessThanOrEqual(2 * TICKS + 2);
  await page.evaluate(() => window._cellucidViewer.setBackdropAmbientMotion(false));
  await expect.poll(() => sceneQuietness(page)).toBe('quiet');
  expect(productErrors).toEqual([]);
});

async function saveSession(page, testInfo, name) {
  const downloadPromise = page.waitForEvent('download');
  await clickSaveSession(page);
  const download = await downloadPromise;
  const sessionPath = testInfo.outputPath(name);
  await download.saveAs(sessionPath);
  return sessionPath;
}

async function loadSession(page, sessionPath) {
  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  const chooser = await chooserPromise;
  await chooser.setFiles(sessionPath);
}

test('a session carries a look out and back', async ({ page }, testInfo) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  for (const look of ['aurora-dark', 'atelier']) {
    await showLook(page, look);
    const sessionPath = await saveSession(page, testInfo, `${look}.cellucid-session`);
    await setControl(page, 'background-select', 'white');
    await expect(page.locator('#background-select')).toHaveValue('white');
    await loadSession(page, sessionPath);
    await expect(page.locator('#background-select')).toHaveValue(look);
    await expect.poll(() => page.evaluate(
      () => window._cellucidViewer.getBackdropLookDiagnostics().activeId,
    )).toBe(look);
  }
  expect(productErrors).toEqual([]);
});

async function exportFigure(page, format) {
  await page.getByLabel('Download format').selectOption(format);
  if (format === 'svg') {
    await page.getByLabel('Vector point strategy').selectOption('full-vector');
  }
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#figure-export-btn').click();
  const download = await downloadPromise;
  await expect(page.locator('#figure-export-btn')).toHaveText('Export');
  expect(await download.failure()).toBeNull();
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** Distinct colors on a 7-pixel lattice over the middle of a PNG's plot area. */
function plotAreaColors({ width, height, channels, pixels }) {
  const values = new Set();
  for (let y = Math.floor(height * 0.2); y < Math.floor(height * 0.8); y += 7) {
    for (let x = Math.floor(width * 0.2); x < Math.floor(width * 0.7); x += 7) {
      const at = (y * width + x) * channels;
      values.add((pixels[at] << 16) | (pixels[at + 1] << 8) | pixels[at + 2]);
    }
  }
  return values;
}

/**
 * The share of the same lattice darker than 192 (mean of R, G and B): on a
 * white paper the paper and its grid are lighter, the shaded spheres of the
 * point pass are not. A PNG with no point measures 0 here, while its blurred
 * grid can still pass a count of more than five colors, so the colors alone
 * do not show the points (measured: 28_decisions_rendering_layers.md).
 */
function plotAreaShadedShare({ width, height, channels, pixels }) {
  let samples = 0;
  let shaded = 0;
  for (let y = Math.floor(height * 0.2); y < Math.floor(height * 0.8); y += 7) {
    for (let x = Math.floor(width * 0.2); x < Math.floor(width * 0.7); x += 7) {
      const at = (y * width + x) * channels;
      samples += 1;
      if (pixels[at] + pixels[at + 1] + pixels[at + 2] < 3 * 192) shaded += 1;
    }
  }
  return shaded / samples;
}

/** Distinct colors of the look raster an SVG export embeds. */
function svgLookColors(svg) {
  const match = svg.match(
    /<image class="cellucid-backdrop-look" [^>]*href="data:image\/png;base64,([A-Za-z0-9+/=]+)"/,
  );
  if (match === null) return null;
  const look = decodePng(Buffer.from(match[1], 'base64'));
  const values = new Set();
  for (let y = 0; y < look.height; y += 7) {
    for (let x = 0; x < look.width; x += 7) {
      const at = (y * look.width + x) * look.channels;
      values.add((look.pixels[at] << 16) | (look.pixels[at + 1] << 8) | look.pixels[at + 2]);
    }
  }
  return values;
}

test('a mote of the Abyss is as wide in CSS pixels on a 2× screen as on a 1× one, the widest too', async ({ page }) => {
  await page.goto('/tests/browser/fixtures/webgl-harness.html');
  const { one, two, error } = await page.evaluate(async () => {
    const { createBackdropLookRenderer } = await import('/assets/js/rendering/backdrops/backdrop-look-renderer.js');
    const { BACKDROP_LOOK_PROGRAMS } = await import('/assets/js/rendering/backdrops/backdrop-look-shaders.js');
    const { resolveStudioPaneGeometry } = await import('/assets/js/rendering/studio-backdrop.js');
    const gl = document.createElement('canvas').getContext('webgl2', { antialias: false });
    const renderer = createBackdropLookRenderer(gl, {
      invalidate() {}, requestFrame() {}, prefersReducedMotion: () => true, readViewSource: () => null,
    });
    // The motes' own program, its point size captured.
    const sizer = gl.createProgram();
    const { vs, fs } = BACKDROP_LOOK_PROGRAMS['draw:motes'];
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(sizer, shader);
    }
    gl.transformFeedbackVaryings(sizer, ['gl_PointSize'], gl.SEPARATE_ATTRIBS);
    gl.linkProgram(sizer);
    if (!gl.getProgramParameter(sizer, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(sizer));
    const feedback = gl.createTransformFeedback();
    const held = gl.createBuffer();
    let sizes = null;
    // The renderer's draw of its points, drawn once more with the uniforms it set, into the buffer.
    const drawArrays = gl.drawArrays.bind(gl);
    gl.drawArrays = (mode, first, count) => {
      drawArrays(mode, first, count);
      if (mode !== gl.POINTS) return;
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      const uniforms = Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) }, (_, index) => {
        const { name, type } = gl.getActiveUniform(program, index);
        return { name, type, value: gl.getUniform(program, gl.getUniformLocation(program, name)) };
      });
      gl.useProgram(sizer);
      for (const { name, type, value } of uniforms) {
        const location = gl.getUniformLocation(sizer, name);
        if (type === gl.FLOAT) gl.uniform1f(location, value);
        else if (type === gl.FLOAT_VEC3) gl.uniform3fv(location, value);
        else if (type === gl.FLOAT_VEC4) gl.uniform4fv(location, value);
        else if (type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(location, false, value);
        else throw new Error(`${name}: a uniform type this test does not copy`);
      }
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, held);
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, count * 4, gl.STREAM_READ);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, held);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      drawArrays(gl.POINTS, first, count);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      sizes = new Float32Array(count);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, held);
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, sizes);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, null);
      gl.useProgram(program);
    };
    renderer.setLook('abyss-dark');
    await renderer.whenReady();
    renderer.advance(1);
    // The camera at the origin of the cloud, looking down -z at a quarter turn: motes near it and far.
    const [near, far, scale] = [0.01, 100, 2.4142135];
    const projection = Float32Array.from([
      scale / 1.6, 0, 0, 0, 0, scale, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0,
    ]);
    const inverse = Float32Array.from([
      1.6 / scale, 0, 0, 0, 0, 1 / scale, 0, 0, 0, 0, 0, (near - far) / (2 * far * near), 0, 0, -1, (far + near) / (2 * far * near),
    ]);
    const sizesAt = pixelRatio => {
      gl.canvas.width = 480 * pixelRatio;
      gl.canvas.height = 300 * pixelRatio;
      gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
      sizes = null;
      renderer.draw({
        viewId: 'live', mvp: projection, invMvp: inverse, projection, eye: new Float32Array(3), pixelRatio, glowCenterX: 0,
        viewportWidth: gl.canvas.width, viewportHeight: gl.canvas.height, planar: 0,
        geometry: resolveStudioPaneGeometry({ min: [-1, -1, -1], max: [1, 1, 1] }, 3, {}),
      });
      return Array.from(sizes);
    };
    return { one: sizesAt(1), two: sizesAt(2), error: gl.getError() };
  });
  expect(error).toBe(0);
  // The sizes are spread, and some motes near the camera are at the widest: 64 CSS pixels.
  expect(new Set(one).size).toBeGreaterThan(100);
  expect(Math.max(...one)).toBe(64);
  // Twice the pixel ratio is twice the drawn pixels: a power of two, so exact.
  expect(two.filter((size, index) => size !== 2 * one[index]).length, 'motes of another size on a 2× screen').toBe(0);
});

test('figure export redraws the look under the points', async ({ page }, testInfo) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  await page.locator('#figure-export-section > summary').click();
  await page.getByRole('button', { name: /^Download\b/ }).click();
  // Each exported file goes with a failure, so a PNG that lost a layer can be
  // looked at; the checks below each name the layer they read.
  const keep = (name, body, contentType) => testInfo.attach(name, { body, contentType });
  // The point pass on its own, on a plain paper: the plot area holds points, shaded as a 3D view's are.
  await setDimension(page, 'live', 3);
  await setControl(page, 'figure-export-background', 'white');
  const plainPngBytes = await exportFigure(page, 'png');
  await keep('plain.png', plainPngBytes, 'image/png');
  expect.soft(
    plotAreaShadedShare(decodePng(plainPngBytes)),
    'on white paper: the PNG plot area shows the shaded points',
  ).toBeGreaterThan(0.05);
  await setControl(page, 'figure-export-background', 'viewer');
  for (const [look, dimension] of [['nebula', 3], ['atelier', 2], ['abyss-dark', 3]]) {
    await setDimension(page, 'live', dimension);
    await showLook(page, look);
    const svg = (await exportFigure(page, 'svg')).toString('utf8');
    await keep(`${look}.svg`, Buffer.from(svg, 'utf8'), 'image/svg+xml');
    expect(svg, `${look}: the SVG embeds the look`).toMatch(
      /<image class="cellucid-backdrop-look" [^>]*href="data:image\/png;base64,/,
    );
    // Under the points: the image comes before the first point.
    expect(svg.indexOf('cellucid-backdrop-look')).toBeLessThan(svg.indexOf('<circle'));
    // The look raster on its own, as the SVG carries it: it has structure.
    expect.soft(svgLookColors(svg).size, `${look}: the look raster has structure`).toBeGreaterThan(20);
    const pngBytes = await exportFigure(page, 'png');
    await keep(`${look}.png`, pngBytes, 'image/png');
    // The plot area is not the plain surface: the look has structure there.
    expect(
      plotAreaColors(decodePng(pngBytes)).size,
      `${look}: the PNG plot area shows the look`,
    ).toBeGreaterThan(20);
  }
  // On a white paper the figure keeps the paper it was asked for.
  await setControl(page, 'figure-export-background', 'white');
  const plainSvg = (await exportFigure(page, 'svg')).toString('utf8');
  expect(plainSvg).not.toContain('cellucid-backdrop-look');
  expect(productErrors).toEqual([]);
});

// A figure bakes only the cells of the sky its own pixels say they look up. What one lacks would be black, and there
// once figures that look beside it have baked theirs.
test('the sky of a figure lacks nothing where the figure looks: it is the same, to the pixel, after figures that looked all round it', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await openFixture(page);
  await setDimension(page, 'live', 3);
  await showLook(page, 'abyss-dark');
  const told = await page.evaluate(async (looks) => {
    // A context of its own, which no figure has drawn with.
    const { renderBackdropLookRaster } = await import('/assets/js/rendering/backdrops/backdrop-look-raster.js?figures=beside-each-other');
    const { renderState } = window._cellucidViewer.getPresentedViewState('live');
    const { backdrop, projectionMatrix: projection, cameraPosition: eye } = renderState;
    /** The view from the eye along `ahead`, as the viewer's own matrices are laid. */
    const along = (ahead) => {
      const unit = v => v.map(part => part / Math.hypot(...v));
      const cross = (a, b) => [0, 1, 2].map(i => a[(i + 1) % 3] * b[(i + 2) % 3] - a[(i + 2) % 3] * b[(i + 1) % 3]);
      const back = unit(ahead).map(part => -part);
      const right = unit(cross([0, 1, 0], back));
      const rows = [right, cross(back, right), back].map(row => [...row, -(row[0] * eye[0] + row[1] * eye[1] + row[2] * eye[2])]).concat([[0, 0, 0, 1]]);
      return Float32Array.from({ length: 16 }, (_, at) => {
        const [column, row] = [at >> 2, at & 3];
        return [0, 1, 2, 3].reduce((sum, k) => sum + projection[k * 4 + row] * rows[k][column], 0);
      });
    };
    // Toward a corner of the cube, where three of its faces meet; and a planar pane.
    const panes = [[1, 1, 1], null].map(ahead => ({
      ...renderState, mvpMatrix: along(ahead ?? [0, 0, -1]), backdrop: { ...backdrop, planarity: ahead === null ? 1 : 0 },
    }));
    const answers = {};
    for (const id of looks) {
      for (const [at, pane] of panes.entries()) {
        const drawn = async (x, y) => {
          const raster = await renderBackdropLookRaster({
            renderState: { ...pane, backdrop: { ...pane.backdrop, look: { ...backdrop.look, id } } },
            width: 480, height: 360, ndcTransform: [0.5, 0.5, x, y], pixelScale: 960 / pane.viewportWidth,
          });
          return new Uint32Array(raster.getContext('2d').getImageData(0, 0, 480, 360).data.buffer);
        };
        const apart = (a, b) => a.reduce((count, pixel, i) => count + (pixel === b[i] ? 0 : 1), 0);
        const alone = await drawn(0, 0);
        const beside = [];
        for (const [x, y] of [[0.2, 0.2], [-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2]]) beside.push(apart(alone, await drawn(x, y)) > 10_000);
        answers[`${id} ${at === 0 ? 'in 3-D' : 'in a plane'}`] = { beside, colors: new Set(alone).size > 20, changed: apart(alone, await drawn(0, 0)) };
      }
    }
    return answers;
  }, ['nebula', 'abyss-dark', 'aurora-dark']);
  expect(told).toEqual(Object.fromEntries(Object.keys(told).map(key => [key, { beside: [true, true, true, true], colors: true, changed: 0 }])));
  expect(Object.keys(told)).toHaveLength(6);
  expect(productErrors).toEqual([]);
});
