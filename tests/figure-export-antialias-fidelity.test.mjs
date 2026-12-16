import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  assertFigureExportPayload,
} from '../assets/js/app/ui/modules/figure-export/figure-export-contract.js';
import {
  buildOverlayFidelityWarnings,
} from '../assets/js/app/exports/figure/overlay-fidelity.js';
import {
  buildRenderModeFidelityWarnings,
} from '../assets/js/app/exports/figure/render-mode.js';
import {
  buildViewerBackgroundFidelityWarnings,
} from '../assets/js/app/exports/figure/viewer-background.js';
import {
  scalePointDiameterToRaster,
} from '../assets/js/app/ui/modules/figure-export/utils/point-size.js';
import {
  rasterizePointsWebgl,
} from '../assets/js/app/ui/modules/figure-export/utils/webgl-point-rasterizer.js';
import { createSceneMsaaTarget } from '../assets/js/rendering/scene-msaa-target.js';
import { createFakeWebGl2, WEBGL2_CONSTANTS } from './helpers/fake-webgl2.mjs';
import { parsePage } from './helpers/parsed-page.mjs';

/**
 * Antialiasing is a viewer layer, not an export preference.
 *
 * The viewer multisamples or not by a live setting (its own multisampled
 * target, `rendering/scene-msaa-target.js`), a published property of the
 * frame the user is looking at — `viewer.getAntialiasing()`. The app's own control
 * measures the difference at 18% of pixels at the default point size and 32%
 * with ultra-light square points (`index.html`, the antialiasing tooltip), so a
 * figure rasterized with multisampling the screen does not have is a different
 * picture of the same data, which is exactly what this module exists to
 * prevent.
 *
 * The export therefore carries the granted value through the render state, the
 * same way it carries shader quality and fog, rather than requesting a fixed
 * `true` for every export.
 */

const IDENTITY = Float32Array.from([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

function renderState({ antialias = true } = {}) {
  return {
    antialias,
    backdrop: {
      centerY: 0,
      extentX: 1,
      extentY: 1,
      extentZ: 1,
      flat: false,
      floorY: -1.12,
      glowCenterX: 0,
      look: null,
      pixelRatio: 1,
      planarity: 0,
      stageX: 0,
      stageZ: 0,
    },
    bgColor: Float32Array.from([1, 1, 1]),
    cameraDistance: 3,
    // The sprite cap (rendering/point-sprite.js).
    pointSizeMax: 160,
    cameraPosition: [0, 0, 3],
    far: 100,
    fogColor: Float32Array.from([1, 1, 1]),
    fogDensity: 0,
    fogFar: 3.5,
    fogNear: 2.5,
    fov: Math.PI / 4,
    lightDir: Float32Array.from([0, 0, 1]),
    lightingStrength: 1,
    modelMatrix: new Float32Array(IDENTITY),
    mvpMatrix: new Float32Array(IDENTITY),
    near: 0.01,
    pointSize: 4,
    projectionMatrix: new Float32Array(IDENTITY),
    shaderQuality: 'full',
    ink: null,
    sizeAttenuation: 1,
    viewMatrix: new Float32Array(IDENTITY),
    viewportHeight: 100,
    viewportWidth: 100,
  };
}

/**
 * An OffscreenCanvas that records the context attributes and then declines.
 *
 * Declining is what keeps this a real exercise of the shipped path rather than
 * a source sweep: the rasterizer (which runs in the figure-export worker, on an
 * OffscreenCanvas) asks for its context exactly once, with the attributes it
 * decided on, before anything needs a GPU.
 */
function recordingOffscreenCanvas(record) {
  return class RecordingOffscreenCanvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
    }

    getContext(type, attributes) {
      record.push({ type, attributes });
      return null;
    }
  };
}

function rasterizeWith(state, Canvas) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas');
  globalThis.OffscreenCanvas = Canvas;
  try {
    rasterizePointsWebgl({
      positions: Float32Array.from([0, 0, 0]),
      dimension: 3,
      colors: Uint8Array.from([255, 255, 255, 255]),
      transparency: Uint8Array.from([1]),
      renderState: state,
      outputWidthPx: 8,
      outputHeightPx: 8,
      viewRect01: { x: 0, y: 0, width: 1, height: 1 },
      pointSizePx: 4,
    });
  } finally {
    if (previous === undefined) delete globalThis.OffscreenCanvas;
    else Object.defineProperty(globalThis, 'OffscreenCanvas', previous);
  }
}

test('a multisampled figure pass draws into the viewer\'s multisampled target, at its sample count, and resolves it as the viewer does', () => {
  // The `antialias` context attribute is a request a browser may grant with
  // other samples than the pane's (36_decisions_figure_export.md), and a
  // sprite's edge pixels are its share of samples inside the sprite: the
  // figure draws through the viewer's own target on a single-sampled context.
  const C = WEBGL2_CONSTANTS;
  const contexts = [];
  class FakeOffscreenCanvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
    }

    getContext(type, attributes) {
      if (type !== 'webgl2') return null;
      if (this.context === undefined) {
        this.context = createFakeWebGl2(this, { maxSamples: 8 });
        this.context.attributes = attributes;
        contexts.push(this.context);
      }
      return this.context.gl;
    }

    transferToImageBitmap() {
      return { width: this.width, height: this.height, close() {} };
    }
  }
  for (const antialias of [true, false]) {
    const from = contexts.at(-1)?.calls.length ?? 0;
    rasterizeWith(renderState({ antialias }), FakeOffscreenCanvas);
    assert.equal(contexts.length, 1, 'one context draws every pass');
    const [context] = contexts;
    assert.equal(context.attributes.antialias, false, 'the context is single-sampled, as the viewer\'s');
    const calls = context.calls.slice(from);
    const storages = calls.filter(([name]) => name === 'renderbufferStorageMultisample');
    // What each draw was drawn into, and which framebuffer holds the
    // multisampled colour.
    let drawFramebuffer = null;
    let boundRenderbuffer = null;
    let multisampledColour = null;
    let multisampledFramebuffer = null;
    const drawnInto = [];
    let resolve = null;
    for (const [name, ...args] of calls) {
      if (name === 'bindFramebuffer' && (args[0] === C.FRAMEBUFFER || args[0] === C.DRAW_FRAMEBUFFER)) drawFramebuffer = args[1];
      if (name === 'bindRenderbuffer') boundRenderbuffer = args[1];
      if (name === 'renderbufferStorageMultisample' && args[2] === C.RGBA8) multisampledColour = boundRenderbuffer;
      if (name === 'framebufferRenderbuffer' && args[3] === multisampledColour && multisampledColour !== null) multisampledFramebuffer = drawFramebuffer;
      if (name.startsWith('draw') && name !== 'drawBuffers') drawnInto.push(drawFramebuffer);
      if (name === 'blitFramebuffer') resolve = { args, drawnBefore: drawnInto.length };
    }
    assert.ok(drawnInto.length > 0, 'the pass draws');
    if (antialias) {
      const viewerSamples = createSceneMsaaTarget(createFakeWebGl2({ width: 1, height: 1 }, { maxSamples: 8 }).gl).getSampleCount();
      assert.deepEqual(
        storages.map(([, , samples, format, width, height]) => [samples, format, width, height]),
        [[viewerSamples, C.RGBA8, 8, 8], [viewerSamples, C.DEPTH24_STENCIL8, 8, 8]],
        'the viewer\'s samples and formats, at the raster\'s size',
      );
      assert.ok(multisampledFramebuffer !== null);
      assert.ok(drawnInto.every(framebuffer => framebuffer === multisampledFramebuffer), 'every draw lands in the multisampled target');
      assert.ok(resolve !== null && resolve.drawnBefore === drawnInto.length, 'resolved after the last draw');
      assert.deepEqual(resolve.args, [0, 0, 8, 8, 0, 0, 8, 8, C.COLOR_BUFFER_BIT, C.NEAREST]);
      assert.ok(!context.live.has(multisampledColour), 'the target is released after the pass');
    } else {
      assert.deepEqual(storages, [], 'a single-sampled pass allocates no samples');
      assert.ok(drawnInto.every(framebuffer => framebuffer === null), 'every draw lands in the canvas\'s buffer');
      assert.equal(resolve, null);
    }
  }
});

test('an export raster with no published antialiasing is a contract error', () => {
  for (const antialias of [undefined, null, 'true', 1, 0]) {
    const state = renderState();
    if (antialias === undefined) delete state.antialias;
    else state.antialias = antialias;
    const record = [];
    assert.throws(
      () => rasterizeWith(state, recordingOffscreenCanvas(record)),
      /renderState\.antialias must be an exact boolean/,
    );
    assert.equal(
      record.length,
      0,
      'the contract is checked before any context is requested',
    );
  }
});

test('an exported view must publish the antialiasing it was drawn with', () => {
  const view = {
    cameraState: {
      navigationMode: 'orbit',
      orbit: {
        radius: 3,
        targetRadius: 3,
        theta: 0,
        phi: Math.PI / 2,
        target: [0, 0, 0],
      },
      freefly: { position: [0, 0, 3], yaw: 0, pitch: 0 },
    },
    data: {
      centroidColors: null,
      centroidFlags: { labels: false, points: false },
      vectorField: null,
      paga: null,
      centroidLabelTexts: [],
      centroidPositions: null,
      colors: Uint8Array.from([255, 255, 255, 255]),
      pointCount: 1,
      positions: Float32Array.from([0, 0, 0]),
      transparency: Uint8Array.from([1]),
    },
    id: 'live',
    label: 'Live',
    name: null,
    renderState: renderState(),
    scientificState: {
      datasetGeneration: 7,
      dimensionLevel: 3,
      fieldKey: null,
      fieldKind: null,
      filters: [],
      geometryGeneration: 11,
      legendModel: null,
      lodMembership: null,
      drawOrder: null,
      lodSizeMultiplier: 1,
      pointLayers: { readScale: 1, readEveryLevel: true },
      normTransform: { center: [0, 0, 0], scale: 1 },
    },
  };
  const build = () => ({
    dpi: null,
    format: 'svg',
    height: 100,
    gridColumns: 1,
    meta: {
      views: [{
        fieldKey: null,
        fieldKind: null,
        filters: [],
        id: 'live',
        label: 'Live',
        name: null,
        vectorField: null,
        paga: null,
      }],
    },
    options: {
      axisLabelFontSizePx: 12,
      background: 'viewer',
      backgroundColor: '#ffffff',
      centroidLabelFontSizePx: 12,
      crop: null,
      depthSort3d: false,
      emphasizeSelection: false,
      fontFamily: 'Arial, sans-serif',
      fontSizePx: 12,
      height: 100,
      includeAxes: true,
      includeLegend: false,
      legendFontSizePx: 12,
      legendPosition: 'right',
      optimizedTargetCount: null,
      referenceGrid: null,
      selectionMutedOpacity: 0.15,
      showOrientation: true,
      strategy: 'full-vector',
      tickFontSizePx: 12,
      title: '',
      titleFontSizePx: 15,
      width: 100,
      xLabel: 'X',
      yLabel: 'Y',
    },
    selection: { highlightArray: null, pageName: null, totalCount: 0, visibleCount: 0 },
    title: '',
    views: [structuredClone(view)],
    width: 100,
  });

  const exact = build();
  assert.equal(assertFigureExportPayload(exact), exact);

  const missing = build();
  delete missing.views[0].renderState.antialias;
  assert.throws(() => assertFigureExportPayload(missing), /antialias/);

  const wrongType = build();
  wrongType.views[0].renderState.antialias = 'false';
  assert.throws(() => assertFigureExportPayload(wrongType), /antialias/);
});

// ---------------------------------------------------------------------------
// Every refusal must name the control that clears it
// ---------------------------------------------------------------------------

/**
 * The export blocker dialog offers one button, `Back`. There is no "export
 * anyway". So a blocker that states only what is wrong leaves the user to
 * guess which of the sidebar's controls to go and find, and two of the three
 * togglable causes live in accordions that are closed by default.
 *
 * The rule is therefore about the *remedy*, not about a phrase: a blocker
 * raised by a control the user can operate must quote that control's on-screen
 * label, and that label must be markup the shipped page really carries. The
 * only blockers exempt are the ones whose cause is the control being
 * unreadable — they cannot name a label they could not find, and they say so.
 *
 * Checking the label against `index.html` is what keeps this honest in both
 * directions: renaming the control in the page without updating the advice
 * fails here, and inventing advice for a control that does not exist fails too.
 */
function documentWith(elements) {
  return {
    getElementById(id) {
      return Object.hasOwn(elements, id) ? elements[id] : null;
    },
  };
}

/** A blocker that cannot name its control says so instead. */
const UNREADABLE_CONTROL = /could not be read/;

test('every export blocker names a control the shipped page carries', async () => {
  // What the shipped page says, as a reader of it reads it.
  const pageText = parsePage(await readFile(new URL('../index.html', import.meta.url), 'utf8')).textContent;

  // One case per togglable cause, each in the state a user can really reach.
  const cases = [
    {
      cause: 'connectivity edges drawn in the viewer',
      label: 'Show connectivity edges',
      warnings: buildOverlayFidelityWarnings({
        documentRef: documentWith({
          'velocity-overlay-enabled': { checked: false },
          'paga-overlay-enabled': { checked: false },
        }),
        connectivityVisible: true,
      }),
    },
    {
      cause: 'viewer drawing the volumetric smoke cloud',
      label: 'Render mode',
      warnings: buildRenderModeFidelityWarnings(
        documentWith({ 'render-mode': { value: 'smoke' } })
      ),
    },
  ];

  for (const { cause, label, warnings } of cases) {
    assert.equal(warnings.length, 1, `${cause} must raise exactly one blocker`);
    const [warning] = warnings;
    assert.ok(
      pageText.includes(label),
      `the advice for ${cause} names "${label}", which the page does not carry`
    );
    assert.ok(
      warning.detail.includes(label),
      `the blocker for ${cause} does not name the control that clears it; `
        + `it says: ${warning.detail}`
    );
  }
});

test('a blocker that cannot read its control says so instead of advising a toggle', () => {
  const blind = documentWith({});
  const unreadable = [
    ...buildRenderModeFidelityWarnings(blind),
    ...buildViewerBackgroundFidelityWarnings(blind),
    ...buildOverlayFidelityWarnings({
      documentRef: blind,
      connectivityVisible: false,
    }),
  ];
  // The render mode, the background, and the velocity and PAGA switches.
  assert.equal(unreadable.length, 4);
  for (const warning of unreadable) {
    assert.match(warning.detail, UNREADABLE_CONTROL);
    assert.match(warning.title, /unavailable/);
  }
});

// ---------------------------------------------------------------------------
// The raster point size is the scaled one, never a floored one
// ---------------------------------------------------------------------------

/**
 * `u_pointSize` is a scale, not a pixel count, and the rendered size is linear
 * in it. So a raster `s` times the on-screen viewport reproduces the screen
 * exactly when the point diameter is multiplied by `s` and by nothing else.
 *
 * A floor of one on that product would inflate: the viewer's default point size
 * is 0.75 and the default export is half the viewport, so a 150-DPI PNG asks
 * for 0.586 and a floor draws 1 — every cell 1.7x too large, and 5.1x at the
 * smallest point size the slider offers. The PNG and the hybrid-SVG renderers
 * apply no floor, so one view exported twice agrees with itself.
 *
 * The minimum that genuinely keeps a point visible is the shaders'
 * `clamp(gl_PointSize, 0.5, 128.0)`, applied to the rendered size.
 */
test('the raster point diameter is the exact scaled diameter', () => {
  // Default viewer point size, default "Screen (half)" preset, 150 DPI.
  assert.equal(
    scalePointDiameterToRaster(0.75, 0.5 * (150 / 96)),
    0.75 * 0.78125,
  );
  assert.ok(
    scalePointDiameterToRaster(0.75, 0.5 * (150 / 96)) < 1,
    'the case a one-pixel floor used to inflate must stay below one',
  );
  // Linearity is the whole contract: twice the raster, twice the diameter.
  assert.equal(
    scalePointDiameterToRaster(0.75, 2 * 0.78125),
    2 * scalePointDiameterToRaster(0.75, 0.78125),
  );
  // The point size at slider position zero, at the same export.
  assert.equal(scalePointDiameterToRaster(0.25, 0.78125), 0.1953125);

  for (const diameter of [0, -1, NaN, Infinity, '1']) {
    assert.throws(
      () => scalePointDiameterToRaster(diameter, 1),
      /point diameter must be a finite positive number/,
    );
  }
  for (const scale of [0, -1, NaN, Infinity, '1']) {
    assert.throws(
      () => scalePointDiameterToRaster(1, scale),
      /viewport scale must be a finite positive number/,
    );
  }
});

test('an export blocked only by layers a switch turns off names the switch, so the dialog unblocks it in one step', () => {
  const documentWith = controls => ({ getElementById: id => controls[id] ?? null });
  const edges = buildOverlayFidelityWarnings({
    documentRef: documentWith({ 'velocity-overlay-enabled': { checked: true }, 'paga-overlay-enabled': { checked: true } }),
    connectivityVisible: true,
  });
  // The vector field (arrows on a grid) and the PAGA graph are drawn: only the edges block.
  assert.deepEqual(edges.map(warning => warning.fix), [
    { label: 'edges', controlId: 'toggle-connectivity' },
  ]);
  // A cause no switch turns off (an unreadable control) carries no fix: the dialog offers only Back.
  const unknown = buildOverlayFidelityWarnings({ documentRef: null, connectivityVisible: false });
  assert.deepEqual(unknown.map(warning => warning.title), ['Velocity overlay state unavailable', 'PAGA overlay state unavailable']);
  assert.deepEqual(unknown.map(warning => warning.fix), [undefined, undefined]);
});
