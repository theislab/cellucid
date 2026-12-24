/**
 * The backdrop looks: their table, the data-derived tints,
 * the readability band, the contact shadow's window, and the idle-cost rules
 * the renderer must keep.
 *
 * Every assertion is about produced numbers or what the GL owner asks of
 * the viewer, never about a function merely running.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BACKDROP_LOOKS,
  BACKDROP_LOOK_FADE_SECONDS,
  BACKDROP_LOOK_IDS,
  SHADOW_FADE_BAND,
  extractDominantColors,
  linearLuminance,
  shapeBackdropTint,
} from '../assets/js/rendering/backdrops/backdrop-looks.js';
import { createFakeWebGl2 } from './helpers/fake-webgl2.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';
import { BACKDROP_LOOK_PROGRAMS } from '../assets/js/rendering/backdrops/backdrop-look-shaders.js';
import { prefersReducedMotion } from '../assets/js/utils/reduced-motion.js';
import { createBackdropLookRenderer } from '../assets/js/rendering/backdrops/backdrop-look-renderer.js';
import { createFrameClock } from '../assets/js/rendering/frame-clock.js';
import { resolveStudioPaneGeometry } from '../assets/js/rendering/studio-backdrop.js';
import { LOOK_VIEWER_BACKGROUNDS } from '../assets/js/rendering/viewer-backgrounds.js';
import { getCategoryColor } from '../assets/js/data/palettes.js';
import {
  figureDrawsBackdropLook,
} from '../assets/js/app/ui/modules/figure-export/components/backdrop-look-export.js';
import { createPlotPlacement, figureSourceRect, paneNdcTransform } from '../assets/js/app/ui/modules/figure-export/utils/plot-fit.js';

/** Large areas of a dark look stay at or below this CIE L*, those of a light look at or above the other. */
const DARK_BAND_MAX_LSTAR = 24;
const LIGHT_BAND_MIN_LSTAR = 86;

/** CIE L* of an sRGB 0..1 triple. */
function lstarOfSrgb(rgb) {
  const linear = rgb.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const y = linearLuminance(linear);
  return y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y;
}

test('six looks: three families, each with a light and a dark twin', () => {
  assert.deepEqual([...BACKDROP_LOOK_IDS].sort(), [...LOOK_VIEWER_BACKGROUNDS].sort());
  assert.equal(BACKDROP_LOOK_IDS.length, 6);
  const families = new Map();
  for (const id of BACKDROP_LOOK_IDS) {
    const look = BACKDROP_LOOKS[id];
    assert.equal(look.id, id);
    if (!families.has(look.family)) families.set(look.family, []);
    families.get(look.family).push(look.tone);
  }
  assert.deepEqual([...families.keys()].sort(), ['abyss', 'atelier', 'aurora']);
  for (const tones of families.values()) assert.deepEqual(tones.sort(), ['dark', 'light']);
});

test('every surface keeps out of the category palettes\' lightness band', () => {
  const palette = Array.from({ length: 24 }, (_, i) => lstarOfSrgb(getCategoryColor(i)));
  const bandMin = Math.min(...palette);
  const bandMax = Math.max(...palette);
  assert.ok(bandMin > DARK_BAND_MAX_LSTAR, 'dark looks sit below every category color');
  for (const id of BACKDROP_LOOK_IDS) {
    const look = BACKDROP_LOOKS[id];
    const lstar = lstarOfSrgb(look.surface.map((c) => c / 255));
    if (look.tone === 'dark') assert.ok(lstar <= DARK_BAND_MAX_LSTAR, `${id} L* ${lstar}`);
    else assert.ok(lstar >= LIGHT_BAND_MIN_LSTAR, `${id} L* ${lstar}`);
  }
  assert.ok(bandMax < 92);
});

test('dominant colors: distinct, weighted by visibility, blind to filtered cells', () => {
  const count = 3000;
  const colors = new Uint8Array(count * 4);
  const visibility = new Uint8Array(count).fill(1);
  for (let i = 0; i < count; i++) {
    // 60% orange, 30% teal, 10% violet; the last 1000 cells are filtered.
    const rgb = i < 1800 ? [255, 153, 0] : i < 2700 ? [0, 183, 131] : [173, 80, 224];
    colors.set([...rgb, 255], i * 4);
  }
  const all = extractDominantColors(colors, visibility, 3);
  assert.equal(all.colors.length, 3);
  assert.ok(Math.abs(all.colors[0][0] - 1) < 0.02 && Math.abs(all.colors[0][1] - 0.6) < 0.02);
  assert.ok(all.weights[0] > all.weights[1] && all.weights[1] > all.weights[2]);
  for (let i = 2000; i < count; i++) visibility[i] = 0;
  const filtered = extractDominantColors(colors, visibility, 3);
  // Only orange and teal remain visible.
  assert.equal(filtered.colors.length, 2);
  assert.equal(filtered.sampled, 2000);
});

test('a tint keeps its hue at unit luminance, whatever the data color', () => {
  for (const srgb of [[1, 0.6, 0], [0, 0.47, 0.78], [0.1, 0.1, 0.1], [1, 1, 1]]) {
    const tint = shapeBackdropTint(srgb, 0.8);
    assert.ok(Math.abs(linearLuminance(tint) - 1) < 1e-6);
    assert.ok(tint.every((c) => c >= 0));
  }
  const grey = shapeBackdropTint([1, 0.6, 0], 0);
  for (const c of grey) assert.ok(Math.abs(c - 1) < 1e-6);
});

test('every draw program declares the uniforms the renderer binds', () => {
  for (const key of ['draw:nebula', 'draw:atelier', 'draw:abyss', 'draw:aurora']) {
    const fs = BACKDROP_LOOK_PROGRAMS[key].fs;
    for (const name of ['u_invMvp', 'u_eye', 'u_opacity', 'u_surface', 'u_planar', 'u_tint0']) {
      assert.match(fs, new RegExp(`uniform [a-z0-9]+ ${name};`), `${key} lacks ${name}`);
    }
    // Linear light out to sRGB, then dithered.
    assert.match(fs, /fragColor = finish\(/);
  }
  for (const key of ['bake:nebula', 'bake:abyss', 'bake:aurora']) {
    assert.match(BACKDROP_LOOK_PROGRAMS[key].fs, /uniform int u_face;/);
  }
});

test('figure export maps every raster pixel to the pane NDC it shows', () => {
  // A 200 × 100 pane drawn whole: every raster edge is the pane's own edge, nothing past it, no band.
  const renderState = { viewportWidth: 200, coveredLeft: 0, viewportHeight: 100 };
  const paneOf = (crop, cx, cy) => {
    const [sx, sy, ox, oy] = paneNdcTransform(figureSourceRect({ renderState, crop }));
    return [cx * sx + ox, cy * sy + oy];
  };
  assert.deepEqual(paneNdcTransform(figureSourceRect({ renderState })), [1, 1, 0, 0]);
  // A crop: the right half's lower three quarters. The pane's y is down in a crop and up in NDC.
  const crop = { enabled: true, x: 0.5, y: 0.25, width: 0.5, height: 0.75 };
  assert.deepEqual(paneOf(crop, -1, 1), [0, 0.5], 'the raster\'s top left');
  assert.deepEqual(paneOf(crop, 1, -1), [1, -1], 'the raster\'s bottom right');
  // A plot of another aspect is a caller error: a figure is never letterboxed.
  assert.throws(
    () => createPlotPlacement({ renderState, plotRect: { x: 0, y: 0, width: 300, height: 300 } }),
    { code: 'plot-fit-aspect' }
  );
});

test('a figure draws the look only on the viewer\'s own paper', () => {
  const renderState = { backdrop: { look: { id: 'nebula' } } };
  const look = { kind: 'look', mode: 'nebula' };
  assert.equal(figureDrawsBackdropLook(look, { viewerPaper: true }, renderState), true);
  assert.equal(figureDrawsBackdropLook(look, { viewerPaper: false }, renderState), false);
  assert.equal(figureDrawsBackdropLook({ kind: 'studio' }, { viewerPaper: true }, renderState), false);
  assert.equal(figureDrawsBackdropLook(look, { viewerPaper: true }, { backdrop: { look: null } }), false);
});

/**
 * The person's reduced-motion preference as the platform states it
 * (`utils/reduced-motion.js` reads `matchMedia`): `set` changes it and
 * announces the change, as the system setting does; `listeners` says who
 * still listens.
 */
function reducedMotionMedia() {
  const listeners = new Set();
  const media = {
    matches: false,
    addEventListener: (type, listener) => { if (type === 'change') listeners.add(listener); },
    removeEventListener: (type, listener) => { if (type === 'change') listeners.delete(listener); },
  };
  return {
    media,
    listeners,
    set(reduced) {
      media.matches = reduced;
      for (const listener of [...listeners]) listener({ matches: reduced });
    },
  };
}

/** A pane of `source`'s cells as the viewer hands it to `draw` (`viewer.js`). */
function paneOf(bounds, dimensionLevel) {
  return {
    viewId: 'live', invMvp: new Float32Array(16), mvp: new Float32Array(16), projection: new Float32Array(16),
    eye: new Float32Array(3), pixelRatio: 1, glowCenterX: 0, viewportWidth: 1, viewportHeight: 1,
    planar: dimensionLevel < 3 ? 1 : 0, geometry: resolveStudioPaneGeometry(bounds, dimensionLevel, {}),
  };
}

test('a look asks for frames while it fades in and for none for its tints or its pane bakes; only the family on screen keeps what it holds', async () => {
  const preference = reducedMotionMedia();
  const platformMatchMedia = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  globalThis.matchMedia = () => preference.media;
  // Cells of three colors on a cube: the data the tints and Atelier's contact shadow are baked from.
  const cells = 64;
  const positions = Float32Array.from({ length: cells * 3 }, (_, i) => ((i * 37) % 19) / 9.5 - 1);
  const colors = new Uint8Array(cells * 4);
  for (let cell = 0; cell < cells; cell++) colors.set(cell % 3 === 0 ? [255, 153, 0, 255] : cell % 3 === 1 ? [0, 183, 131, 255] : [173, 80, 224, 255], cell * 4);
  const source = { positions, dimension: 3, visibility: new Float32Array(cells).fill(1), colors, generation: 1 };
  const asked = { frames: 0, ambient: 0 };
  /** Wakes a wait below: whatever lands asks the viewer for one frame. */
  let landed = () => {};
  const renderer = createBackdropLookRenderer(quietGl(), {
    invalidate: () => { asked.frames++; landed(); },
    requestFrame: () => { asked.ambient++; },
    prefersReducedMotion,
    readViewSource: () => source,
  });
  const listening = preference.listeners.size;
  const until = async (done) => {
    while (!done()) await new Promise(resolve => { landed = resolve; });
  };
  const diagnostics = () => renderer.getDiagnostics();
  try {
    assert.equal(listening, 1, 'the renderer listens for a change of the reduced-motion setting');

    // Nothing is drawn of a look until its bake lands, so nothing fades and no frame is owed meanwhile.
    renderer.setLook('atelier');
    assert.equal(renderer.frameCause(), null, 'a look baking owes no frame');
    renderer.advance(1);
    assert.equal(diagnostics().opacity, 0, 'a look does not fade in before its bake lands');
    await renderer.whenReady();
    assert.ok(asked.frames > 0, 'the bake landing asks for a frame');
    // Then it fades in over BACKDROP_LOOK_FADE_SECONDS, owing every frame of the fade and none after it.
    const step = BACKDROP_LOOK_FADE_SECONDS / 2;
    assert.equal(renderer.frameCause(), 'backdrop-fade');
    renderer.advance(step);
    assert.equal(diagnostics().opacity, 0.5);
    assert.equal(renderer.frameCause(), 'backdrop-fade');
    renderer.advance(step);
    assert.equal(diagnostics().opacity, 1);
    assert.equal(renderer.frameCause(), null, 'a look faded in owes no frame');

    // A pane's tints and Atelier's contact shadow are baked from its cells in idle slices: each landing asks for
    // one frame (the tints apply at once, with no crossfade), and none of them makes the look owe frames.
    const before = asked.frames;
    const pane = paneOf({ min: [-1, -1, -1], max: [1, 1, 1] }, 3);
    renderer.draw(pane);
    assert.equal(renderer.frameCause(), null);
    const defaultTints = renderer.getExportState('live').tints;
    await until(() => renderer.getExportState('live').shadow !== null && renderer.getExportState('live').tints !== defaultTints);
    assert.notDeepEqual(renderer.getExportState('live').tints, defaultTints, 'the tints are the cells\' colors');
    assert.equal(renderer.frameCause(), null, 'a landed tint or shadow owes no frame of its own');
    assert.ok(asked.frames > before);
    assert.equal(asked.ambient, 0, 'no frame is asked for without ambient motion');

    // Another family: Atelier's bake is let go with the pane's contact shadow maps, and the next look bakes and
    // fades in.
    assert.ok(diagnostics().textureBytes > 0, 'the contact shadow is held while Atelier is on screen');
    renderer.setLook('abyss');
    assert.equal(diagnostics().families.atelier.ready, false, 'the family off screen keeps no bake');
    assert.equal(diagnostics().textureBytes, 0, 'nor the pane\'s shadow maps');
    assert.equal(renderer.getExportState('live').shadow, null);
    await renderer.whenReady();
    assert.equal(renderer.frameCause(), 'backdrop-fade');
    renderer.advance(BACKDROP_LOOK_FADE_SECONDS);
    assert.equal(renderer.frameCause(), null);
    // Its twin shares the bake: it appears at once, with nothing baked again and nothing to fade.
    // The bake may still be refining its sky (a look shows at its first level and sharpens while the next is
    // expected to fit the budget, as fast as this machine measured): the twin queues nothing of its own.
    const bakes = diagnostics().jobHistory.filter(job => job.name === 'bake abyss').length;
    const queued = diagnostics().jobsQueued;
    renderer.setLook('abyss-dark');
    assert.equal(diagnostics().opacity, 1);
    assert.equal(renderer.frameCause(), null);
    assert.equal(diagnostics().jobsQueued, queued);
    assert.equal(diagnostics().jobHistory.filter(job => job.name === 'bake abyss').length, bakes);

    // The reduced-motion setting turned on while a look fades: the look is shown whole at once, owing no frame.
    // Abyss's sky and its motes' vertex buffer are let go with its family: their bytes are no longer held.
    const abyssBytes = diagnostics().families.abyss.bytes;
    const motesBytes = diagnostics().families.abyss.motesBytes;
    const withAbyss = diagnostics().textureBytes;
    assert.ok(abyssBytes > 0);
    assert.ok(motesBytes > 0, 'the motes hold a vertex buffer');
    assert.equal(withAbyss, abyssBytes + motesBytes, 'Abyss holds its sky, its tile and its motes, and nothing else is held');
    renderer.setLook('aurora');
    assert.equal(diagnostics().families.abyss.ready, false);
    assert.equal(diagnostics().textureBytes, withAbyss - abyssBytes - motesBytes);
    await renderer.whenReady();
    assert.equal(renderer.frameCause(), 'backdrop-fade');
    const beforeReduced = asked.frames;
    preference.set(true);
    assert.equal(diagnostics().opacity, 1);
    assert.equal(renderer.frameCause(), null);
    assert.equal(asked.frames, beforeReduced + 1, 'the change asks for the one frame that shows it');
    // And a look chosen under it appears in the first frame drawn once its bake lands.
    renderer.setLook('nebula');
    await renderer.whenReady();
    renderer.advance(1 / 240);
    assert.equal(diagnostics().opacity, 1);
    assert.equal(renderer.frameCause(), null);

    // No look on screen: everything every look held is let go.
    const nebulaBytes = diagnostics().families.nebula.bytes;
    assert.ok(nebulaBytes > 0);
    assert.equal(diagnostics().textureBytes, nebulaBytes);
    renderer.setLook(null);
    assert.ok(Object.values(diagnostics().families).every(family => family.ready === false));
    assert.equal(diagnostics().textureBytes, 0, 'leaving the looks holds nothing');

    // Atelier again bakes the pane's shadow again from its cells; the shadow map goes with its pane.
    renderer.setLook('atelier');
    await renderer.whenReady();
    renderer.draw(pane);
    await until(() => renderer.getExportState('live').shadow !== null);
    assert.ok(diagnostics().textureBytes > 0);
    renderer.forgetView('live');
    assert.equal(diagnostics().textureBytes, 0, 'the shadow map goes with its pane');
  } finally {
    renderer.dispose();
    preference.set(false);
    if (platformMatchMedia === undefined) delete globalThis.matchMedia;
    else Object.defineProperty(globalThis, 'matchMedia', platformMatchMedia);
  }
  assert.equal(preference.listeners.size, listening - 1, 'a disposed renderer stops listening');
});

test('a look fades in for its time on any renderer: frames slower than the camera\'s step end the fade in the frame after it, and a fade asked for after stillness starts from its beginning', async () => {
  for (const loopRuns of [true, false]) {
    // The viewer's frame loop as it times a fade (`viewer.js` `render`, `ensureFrameScheduled`): a request arms
    // the loop unless it is armed; a drawn frame arms the next before it draws, and advances the fade by the
    // clock's transition step.
    let clockAt = 0;
    let armed = false;
    const clock = createFrameClock({ maxMotionSeconds: 0.25, now: () => clockAt });
    const ask = () => {
      if (armed) return;
      armed = true;
      clock.asked(clockAt);
    };
    const renderer = createBackdropLookRenderer(quietGl(), {
      invalidate: ask,
      requestFrame: ask,
      prefersReducedMotion: () => false,
      readViewSource: () => null,
    });
    const drawFrameAt = at => {
      clockAt = at;
      clock.callbackStarted();
      armed = false;
      ask();
      renderer.advance(clock.drawn(at).transitionSeconds);
      return renderer.getDiagnostics().opacity;
    };
    try {
      clockAt = 9_946;
      if (loopRuns) {
        // Another animation (a highlight's pulse) draws frames: the last before the landing 54 ms before it.
        drawFrameAt(9_946);
      } else {
        // The page is still: the loop's last animation frame drew nothing, ten seconds before the landing.
        clock.callbackStarted();
        clock.stopped(0);
      }
      clockAt = 10_000;
      renderer.setLook('nebula');
      await renderer.whenReady();
      const firstAt = loopRuns ? 10_000 : 10_016;
      const elapsed = loopRuns ? 0.054 : 0.016;
      // The first frame of the fade shows the time since the frame before, or since the landing asked for it.
      const first = drawFrameAt(firstAt);
      assert.ok(Math.abs(first - elapsed / BACKDROP_LOOK_FADE_SECONDS) < 1e-9, `loop running ${loopRuns}: the first frame of the fade shows ${first}`);
      assert.equal(renderer.frameCause(), 'backdrop-fade');
      // A renderer that takes 18 s a frame (Firefox on a hosted Mac's Apple Software Renderer): the next frame,
      // drawn long after the fade's time, shows the look whole, and no frame is owed after it.
      assert.equal(drawFrameAt(firstAt + 18_000), 1, `loop running ${loopRuns}: the frame after the fade's time`);
      assert.equal(renderer.frameCause(), null, 'a look faded in owes no frame');
    } finally {
      renderer.dispose();
    }
  }
  // Camera motion keeps its cap: a stall advances it by at most the cap, so the camera never leaps on resume.
  const clock = createFrameClock({ maxMotionSeconds: 0.25, now: () => 0 });
  assert.equal(clock.drawn(60_000).motionSeconds, 0.25);
  assert.equal(clock.drawn(60_016).motionSeconds, 0.016);
});

/**
 * A WebGL2 context that draws nothing: each constant is a number of its own,
 * each call answers as a working context does (programs link with the
 * uniforms named, none unless told, a fence has passed), so the renderer runs
 * its CPU bakes in Node.
 *
 * @param {{ pointSizeMax?: number, uniforms?: string[], set?: Map<string, number> }} [options]
 *   `pointSizeMax`: the GPU's largest point; `set`: takes the last value each
 *   scalar uniform named is given.
 */
function quietGl({ pointSizeMax = 64, uniforms = [], set = new Map() } = {}) {
  const constants = new Map();
  const answers = {
    getExtension: () => null,
    getParameter: name => {
      if (name === gl.ALIASED_POINT_SIZE_RANGE) return [1, pointSizeMax];
      if (name === gl.VIEWPORT || name === gl.SCISSOR_BOX) return [0, 0, 1, 1];
      if (name === gl.COLOR_WRITEMASK) return [true, true, true, true];
      if (name === gl.COLOR_CLEAR_VALUE) return [0, 0, 0, 0];
      return 0;
    },
    getProgramParameter: (_program, name) => (name === gl.ACTIVE_UNIFORMS ? uniforms.length : true),
    getActiveUniform: (_program, index) => ({ name: uniforms[index], size: 1 }),
    getUniformLocation: (_program, name) => ({ name }),
    uniform1f: (location, value) => { if (location !== undefined) set.set(location.name, value); },
    getShaderParameter: () => true,
    clientWaitSync: () => gl.ALREADY_SIGNALED,
    isEnabled: () => false,
    getVertexAttrib: () => new Float32Array(4),
  };
  const own = {};
  const gl = new Proxy(own, {
    get(object, key) {
      if (key in object) return object[key];
      if (typeof key !== 'string') return undefined;
      if (/^[A-Z0-9_]+$/.test(key)) {
        if (!constants.has(key)) constants.set(key, 0x1000 + constants.size);
        return constants.get(key);
      }
      return answers[key] ?? (() => ({}));
    },
    set(object, key, value) {
      object[key] = value;
      return true;
    },
  });
  return gl;
}

test('a mote of the Abyss is at most 64 CSS pixels wide at every pixel ratio, within the GPU\'s largest point, and a figure is drawn no larger than its motes fit', async () => {
  for (const [pointSizeMax, caps, scales] of [
    [1024, [[1, 64], [1.5, 96], [2, 128], [3, 192]], [[1, 16], [2, 8]]],
    // A GPU whose largest point is under the cap draws that, and its figures at the pane's own size.
    [100, [[1, 64], [2, 100]], [[1, 100 / 64], [2, 1]]],
  ]) {
    const set = new Map();
    const renderer = createBackdropLookRenderer(quietGl({ pointSizeMax, uniforms: ['u_maxPointSize'], set }), {
      invalidate() {}, requestFrame() {}, prefersReducedMotion: () => true, readViewSource: () => null,
    });
    try {
      renderer.setLook('abyss');
      await renderer.whenReady();
      renderer.advance(BACKDROP_LOOK_FADE_SECONDS);
      for (const [pixelRatio, cap] of caps) {
        assert.equal(renderer.draw({ ...paneOf({ min: [-1, -1, -1], max: [1, 1, 1] }, 3), pixelRatio }), true);
        assert.equal(set.get('u_maxPointSize'), cap, `ratio ${pixelRatio} on a GPU of ${pointSizeMax} px`);
      }
      for (const [pixelRatio, scale] of scales) {
        assert.equal(renderer.spriteScaleLimit('abyss', pixelRatio), scale, `ratio ${pixelRatio} on a GPU of ${pointSizeMax} px`);
        assert.equal(renderer.spriteScaleLimit('nebula', pixelRatio), Infinity, 'a look without motes draws no sprite');
      }
    } finally {
      renderer.dispose();
    }
  }
});

/**
 * The Atelier contact shadow a pane of these cells bakes (`bakeShadow`): its
 * export state's map and window, and the geometry it was baked for.
 */
async function bakedShadow({ positions, dimension, visibility, bounds, dimensionLevel }) {
  const source = { positions, dimension, visibility, colors: null, generation: 1 };
  /** Wakes the wait below: the renderer asks for a frame whenever a bake lands. */
  let landed = () => {};
  const renderer = createBackdropLookRenderer(quietGl(), {
    invalidate: () => landed(), requestFrame() {}, prefersReducedMotion: () => true, readViewSource: () => source,
  });
  try {
    renderer.setLook('atelier');
    const pane = paneOf(bounds, dimensionLevel);
    const { geometry } = pane;
    // A draw queues the pane's bakes, which run in idle slices, each asking for a frame as it lands.
    renderer.draw(pane);
    for (;;) {
      const shadow = renderer.getExportState('live')?.shadow ?? null;
      if (shadow !== null) return { shadow, geometry };
      await new Promise(resolve => { landed = resolve; });
    }
  } finally {
    renderer.dispose();
  }
}

test('the contact shadow\'s map is centered on the stage and holds the whole shadow of every cell, the highest too, short of the band the draw fades', async () => {
  const shapes = [
    // A cube, a wide low cloud and a tall narrow one off the origin: the highest cells cast the longest shadows.
    [{ min: [-1, -1, -1], max: [1, 1, 1] }, 3],
    [{ min: [-1, -0.3, -1], max: [1, 0.3, 1] }, 3],
    [{ min: [0.2, -1.6, -0.9], max: [0.6, 1.4, -0.5] }, 3],
    // Flat embeddings: the shadow falls on the paper behind them.
    [{ min: [-2.5, 0.4, 0], max: [1.5, 1.2, 0] }, 2],
    [{ min: [-1, -1, 0], max: [1, 1, 0] }, 2],
  ];
  for (const [bounds, dimension] of shapes) {
    // A cell at each corner of the stage, shown one at a time.
    const corners = [];
    for (const x of [bounds.min[0], bounds.max[0]]) {
      for (const y of [bounds.min[1], bounds.max[1]]) {
        for (const z of dimension === 3 ? [bounds.min[2], bounds.max[2]] : [0]) corners.push(dimension === 3 ? [x, y, z] : [x, y]);
      }
    }
    const positions = new Float32Array(corners.flat());
    for (const [shown, corner] of corners.entries()) {
      const visibility = new Float32Array(corners.length);
      visibility[shown] = 1;
      const { shadow, geometry } = await bakedShadow({ positions, dimension, visibility, bounds, dimensionLevel: dimension });
      const what = `${dimension}-D, the cell at ${corner.join(', ')} of ${JSON.stringify(bounds)}`;
      assert.deepEqual(shadow.window.slice(0, 2), dimension === 3 ? [geometry.stageX, geometry.stageZ] : [geometry.stageX, geometry.centerY], `${what}: centered on the stage`);
      let cast = 0;
      for (let i = 0; i < shadow.size * shadow.size; i++) if (shadow.packed[i * 2] !== 0) cast++;
      assert.ok(cast > 0, `${what}: its cast shadow is on the map`);
      // Whole: nothing of the cast shadow or the occlusion lies in the band at the map's edges the draw fades out.
      const inside = index => {
        const st = (index + 0.5) / shadow.size;
        return st >= SHADOW_FADE_BAND && st <= 1 - SHADOW_FADE_BAND;
      };
      let cut = 0;
      for (let row = 0; row < shadow.size; row++) {
        for (let column = 0; column < shadow.size; column++) {
          const at = (row * shadow.size + column) * 2;
          if ((shadow.packed[at] !== 0 || shadow.packed[at + 1] !== 0) && !(inside(row) && inside(column))) cut++;
        }
      }
      assert.equal(cut, 0, `${what}: texels of its shadow in the faded band`);
    }
  }
});

/**
 * A viewer with a look, and the raster a figure draws it with on a canvas and
 * a GPU of its own (`own`). `background()` draws one, the look's programs
 * linking and its bakes made on the page's frames and timers.
 */
async function figureBackgrounds(t) {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(100, 3);
  viewer.setBackground('abyss-dark');
  viewer.start();
  for (let frame = 0; frame < 60; frame++) {
    harness.frame();
    await harness.tasks();
  }
  let own = null;
  const createElement = document.createElement;
  document.createElement = tag => {
    const element = createElement(tag);
    if (tag !== 'canvas' || own !== null) return element;
    own = { canvas: element, ...createFakeWebGl2(element) };
    element.getContext = () => own.gl;
    return element;
  };
  // The raster keeps its context for the page's life: this page's own.
  const { renderBackdropLookRaster } = await import(`../assets/js/rendering/backdrops/backdrop-look-raster.js?page=${t.name}`);
  const { renderState } = viewer.getPresentedViewState('live');
  const background = async ({ width = 3000, height = 2000, state = renderState, signal = null } = {}) => {
    let ended = false;
    const raster = renderBackdropLookRaster({ renderState: state, width, height, ndcTransform: [1, 1, 0, 0], pixelScale: 1, signal })
      .finally(() => { ended = true; });
    raster.catch(() => {});
    for (let frame = 0; frame < 200 && !ended; frame++) {
      harness.frame();
      await harness.tasks();
    }
    assert.equal(ended, true, 'the background is drawn or refused');
    return raster;
  };
  return { background, renderState, own: () => own };
}

test('a figure\'s background the GPU has no memory for is refused in words, and none leaves a figure-sized buffer', async t => {
  const { background, own } = await figureBackgrounds(t);
  const drawn = await background();
  const { canvas, gl } = own();
  assert.deepEqual([drawn.width, drawn.height], [3000, 2000]);
  assert.deepEqual([canvas.width, canvas.height], [1, 1], 'its buffer goes with its picture');
  // The browser gives the buffer it asks for, and the GPU raises for it.
  const errors = [gl.OUT_OF_MEMORY];
  gl.getError = () => errors.shift() ?? gl.NO_ERROR;
  await assert.rejects(background(), { code: 'backdrop-look-memory' });
  assert.deepEqual([canvas.width, canvas.height], [1, 1]);
  // Or gives a smaller one, and raises nothing.
  Object.defineProperty(gl, 'drawingBufferWidth', { configurable: true, get: () => Math.min(canvas.width, 1024) });
  await assert.rejects(background(), { code: 'backdrop-look-memory' });
  assert.equal((await background({ width: 1000, height: 800 })).width, 1000, 'a smaller figure is drawn');
});

test('a figure\'s background whose look cannot be made is refused in words, never waited for, and made afresh by the next figure', async t => {
  const logged = t.mock.method(console, 'error', () => {});
  const { background, renderState, own } = await figureBackgrounds(t);
  assert.equal((await background({ width: 100, height: 80 })).width, 100);
  const { gl } = own();
  const aurora = { ...renderState, backdrop: { ...renderState.backdrop, look: { ...renderState.backdrop.look, id: 'aurora-dark' } } };
  const { getProgramParameter, drawArrays } = gl;
  // A program the driver does not link, then a bake that throws part way.
  gl.getProgramParameter = (program, pname) => (pname === gl.LINK_STATUS ? false : Reflect.apply(getProgramParameter, gl, [program, pname]));
  await assert.rejects(background({ state: aurora }), error => error.code === 'backdrop-look-failed' && error.cause?.code === 'backdrop-look-program');
  gl.getProgramParameter = getProgramParameter;
  let draws = 0;
  gl.drawArrays = (...args) => {
    draws += 1;
    if (draws > 3) throw new Error('the GPU refused the bake');
    return Reflect.apply(drawArrays, gl, args);
  };
  await assert.rejects(background({ state: aurora }), { code: 'backdrop-look-failed' });
  gl.drawArrays = drawArrays;
  assert.ok(logged.mock.callCount() > 0);
  assert.equal((await background({ width: 120, height: 80, state: aurora })).width, 120);
  // Cancelled while its look is made: the figure ends at once.
  const cancel = new AbortController();
  const cancelledPicture = background({ signal: cancel.signal });
  cancel.abort(new DOMException('Cancelled.', 'AbortError'));
  await assert.rejects(cancelledPicture, { name: 'AbortError' });
});

test('a background the screen cannot draw is told once with why; choosing it again tries again', async t => {
  t.mock.method(console, 'error', () => {});
  const harness = await viewerInNode(t);
  const { viewer, gl } = harness;
  harness.publishCells(100, 3);
  const told = [];
  viewer.setBackdropLookFailureHandler(error => told.push(error.code));
  const frames = async () => {
    for (let frame = 0; frame < 120; frame++) {
      harness.frame();
      await harness.tasks();
    }
  };
  const { getProgramParameter } = gl;
  gl.getProgramParameter = (program, pname) => (pname === gl.LINK_STATUS ? false : Reflect.apply(getProgramParameter, gl, [program, pname]));
  viewer.setBackground('aurora-dark');
  viewer.start();
  await frames();
  assert.deepEqual(told, ['backdrop-look-program']);
  gl.getProgramParameter = getProgramParameter;
  viewer.setBackground('white');
  viewer.setBackground('aurora-dark');
  await frames();
  assert.deepEqual(told, ['backdrop-look-program']);
  assert.equal(viewer.getBackdropLookDiagnostics().families.aurora.ready, true);
});

test('two backgrounds asked for at once are each drawn in their own look', async t => {
  const { background, renderState, own } = await figureBackgrounds(t);
  const looked = id => ({ ...renderState, backdrop: { ...renderState.backdrop, look: { ...renderState.backdrop.look, id } } });
  await Promise.all([
    background({ width: 100, height: 80, state: looked('abyss-dark') }),
    background({ width: 200, height: 80, state: looked('aurora-dark') }),
  ]);
  const { calls, draws } = own();
  const sourceOf = new Map(calls.filter(([name]) => name === 'shaderSource').map(([, shader, source]) => [shader, source]));
  const drawnWith = width => {
    // Into the canvas (a bake is drawn into a framebuffer), at the picture's size.
    const draw = draws.find(each => each.framebuffer === null && each.viewport[2] === width);
    const shaders = calls.filter(([name, program]) => name === 'attachShader' && program === draw.program).map(([, , shader]) => sourceOf.get(shader));
    return Object.keys(BACKDROP_LOOK_PROGRAMS).find(key => shaders.includes(BACKDROP_LOOK_PROGRAMS[key].fs));
  };
  assert.deepEqual([drawnWith(100), drawnWith(200)], ['draw:abyss', 'draw:aurora']);
});
