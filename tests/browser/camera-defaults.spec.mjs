import { expect, test } from './helpers/test.mjs';
import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { chooseNavigationMode } from './helpers/dataset-ready.mjs';
import { clickOnEdge } from './helpers/split-clicks.mjs';
import { showMap } from './helpers/shown-map.mjs';
import { drawBands, lodLadder } from '../../assets/js/rendering/high-perf/draw-order.js';
import { formatCountOf } from '../../assets/js/utils/format-units.js';

const SYNTHETIC_3D_ROOT = appUrl('/tests/browser/fixtures/generated-3d/');
const DATASET_ID = 'deterministic-orbit-3d';
const CELL_COUNT = 12;

function createDeterministic3dPositions() {
  const positions = new Float32Array(CELL_COUNT * 3);
  const points = [
    [0, 0, 0],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
    [0.7, 0.7, 0.7],
    [-0.7, -0.7, -0.7],
    [0.7, -0.7, 0.7],
    [-0.7, 0.7, -0.7],
    [0.7, 0.7, -0.7],
  ];
  for (let index = 0; index < CELL_COUNT; index++) {
    const point = points[index];
    for (let axis = 0; axis < point.length; axis++) {
      positions[(index * 3) + axis] = point[axis];
    }
  }
  return positions;
}

function createDeterministic2dPositions() {
  const positions3d = createDeterministic3dPositions();
  const positions2d = new Float32Array(CELL_COUNT * 2);
  for (let index = 0; index < CELL_COUNT; index++) {
    for (let axis = 0; axis < 2; axis++) {
      positions2d[(index * 2) + axis] = positions3d[(index * 3) + axis];
    }
  }
  return positions2d;
}

const positions2d = createDeterministic2dPositions();
const positions3d = createDeterministic3dPositions();

function observeProductErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', error => {
    errors.push(`page: ${error.stack || error.message}`);
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      errors.push(`http ${response.status()}: ${response.url()}`);
    }
  });
  return errors;
}

async function installSynthetic3dFixture(page) {
  await serveSyntheticCatalog(page, SYNTHETIC_3D_ROOT, {
    id: DATASET_ID,
    name: 'Deterministic 3-D orbit fixture',
    description: 'Exact synthetic browser fixture for fresh 3-D camera ownership',
    cells: CELL_COUNT,
    obsm: {
      X_umap_2d: { data: positions2d, columns: 2 },
      X_umap_3d: { data: positions3d, columns: 3 },
    },
  });
}

async function readTargetVisualCenter(page) {
  return page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const camera = viewer.getCameraState();
    const render = viewer.getRenderState();
    const matrix = render.mvpMatrix;
    const [x, y, z] = camera.orbit.target;
    const clipX =
      matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
    const clipW =
      matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
    const canvas = document.getElementById('glcanvas');
    const sidebar = document.getElementById('sidebar');
    const canvasRect = canvas.getBoundingClientRect();
    const sidebarRight = sidebar.offsetLeft + sidebar.offsetWidth;
    const visibleLeft = sidebar.classList.contains('hidden')
      ? canvasRect.left
      : Math.max(canvasRect.left, sidebarRight);
    return {
      camera,
      navigationMode: viewer.getNavigationMode(),
      projectedX:
        canvasRect.left + (((clipX / clipW) + 1) * canvasRect.width) / 2,
      expectedX: (visibleLeft + canvasRect.right) / 2,
      expectedY: (canvasRect.top + canvasRect.bottom) / 2,
      sidebarWidth: sidebar.offsetWidth,
    };
  });
}

async function waitForTargetVisualCenter(page, expectedSidebarWidth = null) {
  let settledSample = null;
  await expect.poll(async () => {
    const sample = await readTargetVisualCenter(page);
    const widthMatches =
      expectedSidebarWidth === null ||
      sample.sidebarWidth === expectedSidebarWidth;
    const centerMatches =
      Math.abs(sample.projectedX - sample.expectedX) < 1;
    if (widthMatches && centerMatches) {
      settledSample = sample;
      return true;
    }
    return false;
  }).toBe(true);
  return settledSample;
}

/** The farthest a cell of the view lies from the middle of the plot, as a share of the way to its edge. */
function farthestCellInPicture(page) {
  return page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const { mvpMatrix: m } = viewer.getRenderState();
    const [pane] = viewer.getPresentedLayout().panes;
    const canvas = document.getElementById('glcanvas').getBoundingClientRect();
    return viewer.withBorrowedViewData('live', ({ positions, pointCount }) => {
      let farthest = 0;
      for (let cell = 0; cell < pointCount; cell++) {
        const [x, y, z] = positions.subarray(cell * 3, cell * 3 + 3);
        const clip = row => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row];
        const px = ((clip(0) / clip(3) + 1) / 2) * canvas.width;
        const py = ((1 - clip(1) / clip(3)) / 2) * canvas.height;
        farthest = Math.max(
          farthest,
          Math.abs(px - pane.visibleCssLeft - pane.visibleCssWidth / 2) / (pane.visibleCssWidth / 2),
          Math.abs(py - pane.visibleCssTop - pane.visibleCssHeight / 2) / (pane.visibleCssHeight / 2),
        );
      }
      return farthest;
    });
  });
}

async function keepCurrentViewThroughUi(page) {
  await page.locator('#split-keep-view-btn').click();
  await expect.poll(() => page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    const snapshots = viewer.getSnapshotViews();
    if (snapshots.length !== 1) {
      return { snapshotCount: snapshots.length };
    }
    const snapshotId = snapshots[0].id;
    const layout = viewer.getViewLayout();
    return {
      snapshotCount: snapshots.length,
      snapshotId,
      activeId: state.getActiveViewId(),
      stateDimension: state.getViewDimensionLevel(snapshotId),
      viewerDimension: viewer.getViewDimension(snapshotId),
      layout,
      badgeCount: document.querySelectorAll('.split-badge').length,
    };
  })).toEqual({
    snapshotCount: 1,
    snapshotId: 'snap_1',
    activeId: 'snap_1',
    stateDimension: 3,
    viewerDimension: 3,
    layout: {
      mode: 'grid',
      activeId: 'snap_1',
      liveViewHidden: false,
    },
    badgeCount: 2,
  });
  return 'snap_1';
}

// One opening. The first two steps leave the renderer exactly as they found it; the observer
// step comes last because it switches the view to 2-D.
test('the viewer keeps its renderer whole: invalid calls and a failed GPU publication change nothing, adaptive LOD publishes complete resources, a throwing navigation observer does not undo a dimension switch', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  await installSynthetic3dFixture(page);

  await page.goto(
    `/?sampleCatalog=${encodeURIComponent(SYNTHETIC_3D_ROOT)}` +
      `&dataset=${DATASET_ID}&acceptance=viewer-renderer-contracts`,
    { waitUntil: 'domcontentloaded' },
  );
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Deterministic 3-D orbit fixture',
  );
  await showMap(page, 3);

  await test.step('public viewer controls reject invalid values before renderer mutation', async () => {
    const result = await page.evaluate(async () => {
      const { viewerData } = await import('/tests/browser/helpers/viewer-payloads.mjs');
      const viewer = window._cellucidViewer;
      const gl = viewer.getGLContext();
      const originalCreateShader = gl.createShader.bind(gl);
      let invalidCallShaderCreations = 0;
      gl.createShader = (...args) => {
        invalidCallShaderCreations += 1;
        return originalCreateShader(...args);
      };
      const livePositions = viewer.getPositions();
      const liveColors = viewer.getColors();
      const liveTransparency = viewer.getViewTransparency('live');
      const liveDimension = viewer.getViewDimension('live');
      const liveData = viewerData({
        positions: livePositions,
        colors: liveColors,
        transparency: liveTransparency,
        dimensionLevel: liveDimension,
        layoutKey: viewer.getViewLayoutKey('live'),
      });
      const before = {
        connectivityShown: viewer.getShowConnectivity(),
        connectivityLineWidth: viewer.getConnectivityLineWidth(),
        connectivityAlpha: viewer.getConnectivityAlpha(),
        connectivityColor: viewer.getConnectivityColor(),
        centroidFlags: viewer.getCentroidFlags('live'),
        liveViewLabel: viewer.getLiveViewLabel(),
        liveViewHidden: viewer.getLiveViewHidden(),
        viewLayout: viewer.getViewLayout(),
        edgeTarget: viewer.getEdgeSelectionStatsForView('live')?.shownCount ?? null,
        cellSelectionEnabled: viewer.getCellSelectionEnabled(),
        lassoEnabled: viewer.getLassoEnabled(),
        proximityEnabled: viewer.getProximityEnabled(),
        knnEnabled: viewer.getKnnEnabled(),
        positions: Array.from(livePositions),
        colors: Array.from(liveColors),
        transparency: Array.from(liveTransparency),
        pointCount: viewer.getPointCount(),
        dimension: liveDimension,
      };
      const invalidCalls = [
        ['setShowCentroidPoints', [0, 'live']],
        ['setShowCentroidLabels', [0, 'live']],
        ['setLookSensitivity', [1]],
        ['setMoveSpeed', [6]],
        ['setOrbitInvertRotation', ['false']],
        ['setOrbitInvertX', [1]],
        ['setPlanarZoomToCursor', ['true']],
        ['setPlanarInvertAxes', [null]],
        ['setOrbitKeySpeed', [3]],
        ['setPlanarPanSpeed', [0]],
        ['setPointerLockEnabled', ['false']],
        ['setPointerLockEnabled', [true]],
        ['setPointerLockChangeHandler', [42]],
        ['setProjectilesEnabled', ['false']],
        ['setProjectilesEnabled', [false, 42]],
        ['setShowOrbitAnchor', [1]],
        ['setViewportLeftOcclusionRatio', [-0.1]],
        ['setViewportLeftOcclusionRatio', [1.1]],
        ['setViewportLeftOcclusionRatio', ['0.2']],
        ['setShowConnectivity', ['false']],
        ['setConnectivityLineWidth', [100]],
        ['setConnectivityAlpha', [0]],
        ['setConnectivityColor', [12.5, 20, 30]],
        ['setEdgeVisibleTarget', [-1]],
        ['setViewFocusHandler', [42]],
        ['setNavigationModeChangeHandler', [42]],
        ['setLiveViewLabel', ['   ']],
        ['setLiveViewHidden', [1]],
        ['setLiveViewHidden', [true]],
        ['setCentroidLabels', [null, 'live']],
        [
          'setCentroids',
          [{
            positions: new Float32Array(),
            colors: new Uint8Array(),
            outlierQuantiles: new Float32Array(),
          }],
        ],
        [
          'setCentroids',
          [{
            positions: new Float32Array(3),
            colors: new Uint8Array(3),
          }],
        ],
        ['setVectorFieldOverlayEnabled', [1]],
        ['setVectorFieldConfig', ['', 1]],
        ['setVectorFieldConfig', ['unknown-setting', 1]],
        ['setVectorFieldConfig', ['particleCount', 1.5]],
        ['setActiveVectorField', ['  velocity  ']],
        [
          'setVectorFieldData',
          ['velocity', '3d', {
            vectors: new Float32Array([0, 0, Number.NaN]),
            components: 3,
            cellCount: 1,
            maxMagnitude: 1,
          }],
        ],
        ['hasVectorFieldForLayout', ['', '3d']],
        ['hasVectorFieldForLayout', ['velocity', '']],
        ['setViewEmbedding', ['live', { dimension: 3 }]],
        ['setViewEmbedding', ['live', { dimension: 3, layoutKey: '' }]],
        ['setAdaptiveLOD', [1]],
        ['setFrustumCulling', [1]],
        ['setForceLOD', [1.5]],
        ['setViewLayout', ['garbage', 'live']],
        ['setViewLayout', ['grid', 'ghost']],
        ['setEdgeVisibleTarget', ['4.9']],
        ['setViewFieldKindSource', ['categorical']],
        ['setCellSelectionEnabled', ['false']],
        ['setLassoEnabled', ['false']],
        ['setProximityEnabled', ['false']],
        ['setKnnEnabled', ['false']],
        ['setCellSelectionCallback', [42]],
        ['setSelectionStepCallback', [42]],
        ['setSelectionPreviewCallback', [42]],
        ['setLassoCallback', [42]],
        ['setLassoPreviewCallback', [42]],
        ['setLassoStepCallback', [42]],
        ['setProximityCallback', [42]],
        ['setProximityPreviewCallback', [42]],
        ['setProximityStepCallback', [42]],
        ['setKnnCallback', [42]],
        ['setKnnPreviewCallback', [42]],
        ['setKnnStepCallback', [42]],
        ['setKnnEdgeLoadCallback', [42]],
        ['setViewCameraState', ['ghost', viewer.getCameraState()]],
        ['setViewNavigationMode', ['ghost', 'orbit']],
        ['getCurrentLODLevel', ['ghost']],
        ['updatePositions', [Array.from(livePositions)]],
        [
          'updatePositions',
          [new Float32Array(livePositions.length - 3)],
        ],
        [
          'updatePositions',
          [Float32Array.from(livePositions, (value, index) =>
            index === 0 ? Number.NaN : value)],
        ],
        ['updateColors', [new Uint8Array(liveColors.length - 4)]],
        [
          'updateTransparency',
          [new Uint8Array(liveTransparency.length - 1)],
        ],
        [
          'updateTransparency',
          [Uint8Array.from(liveTransparency, (value, index) =>
            index === 0 ? 2 : value)],
        ],
        // Each a whole payload but for the one thing wrong, so its refusal is that thing's.
        [
          'setData',
          [{ ...liveData, positions: Array.from(livePositions) }],
        ],
        [
          'setData',
          [{ ...liveData, outlierQuantiles: new Float32Array(liveTransparency.length) }],
        ],
        [
          'setViewPositions',
          ['ghost', new Float32Array(viewer.getViewPositions('live').length)],
        ],
      ];
      const accepted = [];
      const rejected = [];
      for (const [method, args] of invalidCalls) {
        try {
          viewer[method](...args);
          accepted.push(method);
        } catch (error) {
          rejected.push({
            method,
            errorName: error?.name,
            message: error?.message,
          });
        }
      }
      gl.createShader = originalCreateShader;
      const validLabel = document.createElement('div');
      viewer.setCentroidLabels([
        {
          el: validLabel,
          position: [0, 0, 0],
          alpha: 0.5,
        },
      ], 'live');
      viewer.setCentroidLabels([], 'live');
      let ghostPositionsReadable = false;
      try {
        viewer.getViewPositions('ghost');
        ghostPositionsReadable = true;
      } catch {
        ghostPositionsReadable = false;
      }
      const after = {
        connectivityShown: viewer.getShowConnectivity(),
        connectivityLineWidth: viewer.getConnectivityLineWidth(),
        connectivityAlpha: viewer.getConnectivityAlpha(),
        connectivityColor: viewer.getConnectivityColor(),
        centroidFlags: viewer.getCentroidFlags('live'),
        liveViewLabel: viewer.getLiveViewLabel(),
        liveViewHidden: viewer.getLiveViewHidden(),
        viewLayout: viewer.getViewLayout(),
        edgeTarget: viewer.getEdgeSelectionStatsForView('live')?.shownCount ?? null,
        cellSelectionEnabled: viewer.getCellSelectionEnabled(),
        lassoEnabled: viewer.getLassoEnabled(),
        proximityEnabled: viewer.getProximityEnabled(),
        knnEnabled: viewer.getKnnEnabled(),
        positions: Array.from(viewer.getPositions()),
        colors: Array.from(viewer.getColors()),
        transparency: Array.from(viewer.getViewTransparency('live')),
        pointCount: viewer.getPointCount(),
        dimension: viewer.getViewDimension('live'),
      };
      return {
        accepted,
        rejected,
        before,
        after,
        ghostPositionsReadable,
        invalidCallShaderCreations,
        attempted: invalidCalls.length,
        removedMethodsAbsent:
          viewer.updateOutlierQuantiles === undefined &&
          viewer.clearViewDimensionState === undefined &&
          viewer.setEdgeLodLimit === undefined &&
          viewer.setEdgeDebugMode === undefined,
      };
    });

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toHaveLength(result.attempted);
    expect(result.after).toEqual(result.before);
    expect(result.ghostPositionsReadable).toBe(false);
    expect(result.invalidCallShaderCreations).toBe(0);
    expect(result.removedMethodsAbsent).toBe(true);
    expect(productErrors).toEqual([]);
  });

  await test.step('a failed GPU dataset publication preserves the complete live renderer', async () => {
    const result = await page.evaluate(async () => {
      const { viewerData } = await import('/tests/browser/helpers/viewer-payloads.mjs');
      const viewer = window._cellucidViewer;
      const gl = viewer.getGLContext();
      // The flat map's store, kept for a switch back, makes room for any publication: let go of before it is compared.
      viewer.getHPRenderer().evictRetainedGeometry(Infinity);
      const before = {
        pointCount: viewer.getPointCount(),
        dimension: viewer.getViewDimension('live'),
        positions: Array.from(viewer.getPositions()),
        colors: Array.from(viewer.getColors()),
        transparency: Array.from(viewer.getViewTransparency('live')),
        renderer: viewer.debugRendererStatus(),
      };
      const replacementCount = before.pointCount + 1;
      // A 2D publication: two position components per point.
      const replacement = viewerData({
        positions: new Float32Array(replacementCount * 2),
        colors: new Uint8Array(replacementCount * 4).fill(127),
        transparency: new Uint8Array(replacementCount).fill(1),
        dimensionLevel: 2,
        layoutKey: '2d',
      });
      const originalBufferData = gl.bufferData.bind(gl);
      let injected = false;
      gl.bufferData = (...args) => {
        if (!injected && args[0] === gl.ARRAY_BUFFER) {
          injected = true;
          throw new Error('synthetic candidate point-buffer upload failure');
        }
        return originalBufferData(...args);
      };
      let failure = null;
      try {
        viewer.setData(replacement);
      } catch (error) {
        failure = {
          name: error?.name,
          message: error?.message,
        };
      } finally {
        gl.bufferData = originalBufferData;
      }
      const after = {
        pointCount: viewer.getPointCount(),
        dimension: viewer.getViewDimension('live'),
        positions: Array.from(viewer.getPositions()),
        colors: Array.from(viewer.getColors()),
        transparency: Array.from(viewer.getViewTransparency('live')),
        renderer: viewer.debugRendererStatus(),
      };
      return {
        before,
        after,
        failure,
        injected,
        webglError: gl.getError(),
      };
    });

    expect(result.injected).toBe(true);
    expect(result.failure).toEqual({
      name: 'Error',
      message: 'synthetic candidate point-buffer upload failure',
    });
    expect(result.after).toEqual(result.before);
    expect(result.webglError).toBe(0);
    expect(productErrors).toEqual([]);
  });

  await test.step('adaptive LOD publishes complete dimension-owned GPU resources', async () => {
    const result = await page.evaluate(async () => {
      const viewer = window._cellucidViewer;
      viewer.setAdaptiveLOD(true);
      // The tree with its levels is built off the main thread: waited for
      // however long the build takes.
      while (!(viewer.debugRendererStatus().lodLevelCount > 0)) {
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      const status = viewer.debugRendererStatus();
      return {
        pointCount: status.pointCount,
        dimension: status.currentDimensionLevel,
        useAdaptiveLOD: status.useAdaptiveLOD,
        spatialIndicesCount: status.spatialIndicesCount,
        lodLevelCount: status.lodLevelCount,
        drawOrder: status.drawOrder,
        webglError: viewer.getGLContext().getError(),
      };
    });

    expect(result).toMatchObject({
      pointCount: CELL_COUNT,
      dimension: 3,
      useAdaptiveLOD: true,
      spatialIndicesCount: 1,
      webglError: 0,
    });
    // LOD keeps no GPU copy: its levels are prefixes of the one stored order,
    // the renderer's ladder for this many cells (twelve cells are below its
    // first rung, so their one level is every cell).
    expect(result.lodLevelCount).toBe(lodLadder(CELL_COUNT).length);
    // The live store holds the tree's whole order, in its fixed bands.
    expect(result.drawOrder.split(', ')[0]).toBe(formatCountOf(drawBands(CELL_COUNT).bandEnds.length, 'band'));
    expect(productErrors).toEqual([]);
  });

  await test.step('a navigation observer failure cannot enter dimension rollback', async () => {
    const result = await page.evaluate(async () => {
      const state = window._cellucidState;
      const viewer = window._cellucidViewer;
      const marker = 'synthetic navigation observer failure';
      const observedErrors = [];
      const onError = event => {
        observedErrors.push(event.error?.message ?? event.message);
        event.preventDefault();
      };
      window.addEventListener('error', onError);
      viewer.setNavigationModeChangeHandler(() => {
        throw new Error(marker);
      });

      let rejection = null;
      try {
        await state.showDefaultRepresentation('live', 2);
      } catch (error) {
        rejection = error instanceof Error ? error.message : String(error);
      }
      await new Promise(resolve => setTimeout(resolve, 0));
      window.removeEventListener('error', onError);

      return {
        observedErrors,
        rejection,
        navigationMode: viewer.getNavigationMode(),
        stateDimension: state.getViewDimensionLevel('live'),
        viewerDimension: viewer.getViewDimension('live'),
      };
    });

    expect(result).toEqual({
      observedErrors: ['synthetic navigation observer failure'],
      rejection: null,
      navigationMode: 'planar',
      stateDimension: 2,
      viewerDimension: 2,
    });
  });
});

test('Orbit and Planar targets follow the sidebar-aware visual center, the sidebar toggled by a click on its edge', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  await installSynthetic3dFixture(page);

  await page.goto(
    `/?sampleCatalog=${encodeURIComponent(SYNTHETIC_3D_ROOT)}` +
      `&dataset=${DATASET_ID}&acceptance=sidebar-aware-camera-center`,
    { waitUntil: 'domcontentloaded' },
  );
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Deterministic 3-D orbit fixture',
  );
  await showMap(page, 3);

  const initial = await waitForTargetVisualCenter(page, 280);
  expect(initial.navigationMode).toBe('orbit');

  const resizeHandle = page.locator('#sidebar-resize-handle');
  const handleBox = await resizeHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(
    handleBox.x + handleBox.width / 2,
    handleBox.y + handleBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 80, handleBox.y + 20);
  await page.mouse.up();

  const resized = await waitForTargetVisualCenter(page);
  expect(resized.sidebarWidth).toBeGreaterThan(initial.sidebarWidth);
  expect(resized.camera).toEqual(initial.camera);

  // The toggle takes a click on its top edge, shown and hidden: its hover moves its look, never its box.
  await clickOnEdge(page, page.locator('#sidebar-toggle'), 'top');
  await expect(page.locator('#sidebar')).toHaveClass(/hidden/);
  const collapsed = await waitForTargetVisualCenter(page);
  expect(collapsed.camera).toEqual(initial.camera);

  await clickOnEdge(page, page.locator('#sidebar-toggle'), 'top');
  await expect(page.locator('#sidebar')).not.toHaveClass(/hidden/);
  // The target is centred in orbit too: the mode is waited for as applied.
  await chooseNavigationMode(page, 'planar');
  const planar = await waitForTargetVisualCenter(page);
  expect(planar.navigationMode).toBe('planar');

  // A drag carries the cells under the pointer with it: the point grabbed is under the pointer where it is let go.
  const onScreen = point => page.evaluate(([x, y, z]) => {
    const matrix = window._cellucidViewer.getRenderState().mvpMatrix;
    const clipX = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
    const clipY = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
    const clipW = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
    const rect = document.getElementById('glcanvas').getBoundingClientRect();
    return [rect.left + ((clipX / clipW + 1) * rect.width) / 2, rect.top + ((1 - clipY / clipW) * rect.height) / 2];
  }, point);
  const drawn = () => page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  const grabbed = planar.camera.orbit.target;
  const [fromX, fromY] = (await onScreen(grabbed)).map(Math.round);
  /** Drag from one point to another and say where the grabbed point is drawn before the drag is let go. */
  const drag = async ([startX, startY], [endX, endY]) => {
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(endX, endY, { steps: 5 });
    await drawn();
    const at = await onScreen(grabbed);
    await page.mouse.up();
    return at;
  };
  // A release soon after a move throws the camera on (`viewer.js` `releaseCameraDrag`), and the next frame moves it by
  // what was thrown. Under reduced motion that frame drops it (`updateInertia`) and a zoom arrives at once, so from
  // here on the camera is where the drags and the wheel put it, however soon each is let go.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  const [toX, toY] = await drag([fromX, fromY], [fromX + 150, fromY + 60]);
  expect(toX, 'the grabbed point moved as far as the pointer, across').toBeCloseTo(fromX + 150, 2);
  expect(toY, 'and down').toBeCloseTo(fromY + 60, 2);
  // And back: the cells are where they were.
  const [backX, backY] = await drag([fromX + 150, fromY + 60], [fromX, fromY]);
  expect(backX).toBeCloseTo(fromX, 2);
  expect(backY).toBeCloseTo(fromY, 2);
  const panned = await waitForTargetVisualCenter(page);

  await page.mouse.move(panned.expectedX, panned.expectedY);
  const beforeZoom = panned.camera;
  await page.mouse.wheel(0, -80);
  await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  const afterZoom = await readTargetVisualCenter(page);
  expect(afterZoom.camera.orbit.radius).toBeLessThan(
    beforeZoom.orbit.radius,
  );
  expect(afterZoom.camera.orbit.target).toEqual(beforeZoom.orbit.target);

  await page.locator('#sidebar-toggle').click();
  await expect(page.locator('#sidebar')).toHaveClass(/hidden/);
  const collapsedPlanar = await waitForTargetVisualCenter(page);
  expect(collapsedPlanar.camera).toEqual(afterZoom.camera);
  await page.locator('#sidebar-toggle').click();
  await expect(page.locator('#sidebar')).not.toHaveClass(/hidden/);

  const singlePick = await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const canvas = document.getElementById('glcanvas');
    const sidebar = document.getElementById('sidebar');
    const canvasRect = canvas.getBoundingClientRect();
    const sidebarRight = sidebar.offsetLeft + sidebar.offsetWidth;
    const visualCenterX =
      (Math.max(canvasRect.left, sidebarRight) + canvasRect.right) / 2;
    const centerY = (canvasRect.top + canvasRect.bottom) / 2;
    return viewer.pickCellAtScreen(visualCenterX, centerY);
  });
  expect(singlePick).toBeGreaterThanOrEqual(0);

  const snapshotId = await keepCurrentViewThroughUi(page);
  const snapshotPosition = await page.evaluate(({ id, cellIndex }) => {
    const viewer = window._cellucidViewer;
    const snapshotPositions = viewer.getPositions();
    const offset = cellIndex * 3;
    snapshotPositions[offset] += 0.005;
    snapshotPositions[offset + 1] += 0.004;
    snapshotPositions[offset + 2] += 0.003;
    viewer.setViewPositions(
      id,
      snapshotPositions,
      viewer.getViewDimension(id),
    );
    return {
      x: snapshotPositions[offset],
      y: snapshotPositions[offset + 1],
      z: snapshotPositions[offset + 2],
    };
  }, { id: snapshotId, cellIndex: singlePick });
  const interactionProof = await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const canvas = document.getElementById('glcanvas');
    const sidebar = document.getElementById('sidebar');
    const canvasRect = canvas.getBoundingClientRect();
    const sidebarRight = sidebar.offsetLeft + sidebar.offsetWidth;
    const centerY = (canvasRect.top + canvasRect.bottom) / 2;
    // Both grid cells lie in the canvas area right of the sidebar, each
    // half of it wide; a camera target sits at the center of its cell.
    const paneWidth = (canvasRect.right - Math.max(canvasRect.left, sidebarRight)) / 2;
    const leftPaneLeft = Math.max(canvasRect.left, sidebarRight);
    const leftX = leftPaneLeft + paneWidth / 2;
    const rightX = leftPaneLeft + paneWidth * 1.5;
    const leftRecord = viewer.pickCellRecordAtScreen(leftX, centerY);
    const rightRecord = viewer.pickCellRecordAtScreen(rightX, centerY);
    return {
      leftPick: viewer.pickCellAtScreen(leftX, centerY),
      rightPick: viewer.pickCellAtScreen(rightX, centerY),
      leftRecord,
      rightRecord,
      leftRecordFrozen: Object.isFrozen(leftRecord),
      rightRecordFrozen: Object.isFrozen(rightRecord),
      rightPositionFrozen: Object.isFrozen(rightRecord?.position),
      webglError: viewer.getGLContext().getError(),
    };
  });
  expect(interactionProof.leftPick).toBe(singlePick);
  expect(interactionProof.rightPick).toBe(singlePick);
  expect(interactionProof.leftRecord).toEqual({
    viewId: 'live',
    cellIndex: singlePick,
    position: await page.evaluate(
      cellIndex => window._cellucidViewer.getCellPosition(cellIndex, 'live'),
      singlePick,
    ),
  });
  expect(interactionProof.rightRecord).toEqual({
    viewId: snapshotId,
    cellIndex: singlePick,
    position: snapshotPosition,
  });
  expect(interactionProof.leftRecordFrozen).toBe(true);
  expect(interactionProof.rightRecordFrozen).toBe(true);
  expect(interactionProof.rightPositionFrozen).toBe(true);
  expect(interactionProof.webglError).toBe(0);

  expect(productErrors).toEqual([]);
});

test('coarse LOD picking follows the rendered live and snapshot prefixes', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  await installSynthetic3dFixture(page);

  await page.goto(
    `/?sampleCatalog=${encodeURIComponent(SYNTHETIC_3D_ROOT)}` +
      `&dataset=${DATASET_ID}&acceptance=coarse-lod-picking-prefix`,
    { waitUntil: 'domcontentloaded' },
  );
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Deterministic 3-D orbit fixture',
  );
  await showMap(page, 3);

  const proof = await page.evaluate(async () => {
    const { createInMemoryDimensionManager } = await import(
      '/assets/js/data/dimension-manager.js'
    );
    const { DEFAULT_CELL_PRIORITY } = await import(
      '/assets/js/data/cell-priority.js'
    );
    const { priorityOrderOf } = await import('/tests/helpers/priority-order.mjs');
    const { lodLadder } = await import(
      '/assets/js/rendering/high-perf/draw-order.js'
    );
    const { keptViewConfig } = await import('/tests/browser/helpers/viewer-payloads.mjs');
    const pointCount = 24_000;
    const positions = new Float32Array(pointCount * 3);
    const colors = new Uint8Array(pointCount * 4);

    // Both candidates lie on the exact planar-camera ray. The closer one is
    // almost one world unit nearer, but its priority rank (the scene's cells
    // are ranked under the default seed) is the first past the coarsest
    // level; the farther one is the first cell of that level.
    const order = priorityOrderOf(pointCount, DEFAULT_CELL_PRIORITY);
    const coarsestCount = lodLadder(pointCount)[0];
    const closer = order[coarsestCount];
    const farther = order[0];
    for (let cellIndex = 0; cellIndex < pointCount; cellIndex++) {
      const angle =
        (cellIndex * 2.399963229728653) % (Math.PI * 2);
      const positionOffset = cellIndex * 3;
      positions[positionOffset] = Math.cos(angle);
      positions[positionOffset + 1] = Math.sin(angle);
      positions[positionOffset + 2] =
        (cellIndex & 1) === 0 ? 1 : -1;
    }
    positions.set([-0.994, -0.994, 0], closer * 3);
    positions.set([-0.994, -0.994, -0.994], farther * 3);
    for (let cellIndex = 0; cellIndex < pointCount; cellIndex++) {
      const colorOffset = cellIndex * 4;
      colors[colorOffset] = 48;
      colors[colorOffset + 1] = 144;
      colors[colorOffset + 2] = 240;
      colors[colorOffset + 3] = 255;
    }

    const state = window._cellucidState;
    const viewer = window._cellucidViewer;
    const ui = window._cellucidUi;
    state.initSyntheticScene({
      colors,
      dimensionLevel: 3,
      dimensionManager: createInMemoryDimensionManager({
        positions,
        dimension: 3,
      }),
      positions,
    });
    viewer.setCamerasLocked(true);
    viewer.setFrustumCulling(false);
    viewer.setAdaptiveLOD(false);
    viewer.setForceLOD(-1);
    viewer.setCameraState({
      navigationMode: 'planar',
      orbit: {
        radius: 3,
        targetRadius: 3,
        theta: Math.PI / 4,
        phi: Math.PI / 4,
        target: [-0.994, -0.994, -0.994],
      },
      freefly: {
        position: [-0.994, -0.994, 2.006],
        yaw: -Math.PI / 2,
        pitch: 0,
      },
    });

    const waitForFrames = () => new Promise(resolve => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          requestAnimationFrame(resolve);
        });
      });
    });
    const getPaneCenters = () => {
      const canvas = document.getElementById('glcanvas');
      const sidebar = document.getElementById('sidebar');
      const canvasRect = canvas.getBoundingClientRect();
      const sidebarRight = sidebar.offsetLeft + sidebar.offsetWidth;
      const centerY = (canvasRect.top + canvasRect.bottom) / 2;
      // Single view and grid share the presented area right of the sidebar;
      // the grid splits it into two equal cells.
      const presentedLeft = Math.max(canvasRect.left, sidebarRight);
      const paneBoundary = (presentedLeft + canvasRect.right) / 2;
      return {
        centerY,
        liveX: (presentedLeft + paneBoundary) / 2,
        singleX: (presentedLeft + canvasRect.right) / 2,
        snapshotX: (paneBoundary + canvasRect.right) / 2,
      };
    };

    await waitForFrames();
    const singlePane = getPaneCenters();
    const fullDetailRecord = viewer.pickCellRecordAtScreen(
      singlePane.singleX,
      singlePane.centerY,
    );

    const snapshot = ui.publishSnapshotView(keptViewConfig(state.getSnapshotPayload(), viewer, {
      label: 'Coarse LOD picking snapshot',
      cameraState: viewer.getCameraState(),
    }));
    viewer.setViewLayout('grid', snapshot.id);
    viewer.setAdaptiveLOD(true);
    viewer.setForceLOD(0);
    // The levels are built off the main thread; draw until both panes have
    // them, however long the build takes.
    while (!(viewer.getCurrentLODLevel('live') >= 0 && viewer.getCurrentLODLevel(snapshot.id) >= 0)) {
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    await waitForFrames();

    const liveMembership = viewer.getCurrentLodMembership('live', 3);
    const snapshotMembership = viewer.getCurrentLodMembership(
      snapshot.id,
      3,
    );
    const paneCenters = getPaneCenters();
    const liveRecord = viewer.pickCellRecordAtScreen(
      paneCenters.liveX,
      paneCenters.centerY,
    );
    const snapshotRecord = viewer.pickCellRecordAtScreen(
      paneCenters.snapshotX,
      paneCenters.centerY,
    );
    // The LodMembership admission test (rendering/high-perf/renderer-contracts.js).
    const admits = (membership, cell) => (
      membership.admissionLevels === null
        ? cell < membership.count
        : membership.admissionLevels[cell] <= membership.lodLevel
    );
    const summarizeMembership = membership => ({
      count: membership.count,
      dimensionLevel: membership.dimensionLevel,
      includesCloser: admits(membership, closer),
      includesFarther: admits(membership, farther),
      lodLevel: membership.lodLevel,
      pointCount: membership.pointCount,
      frozen: Object.isFrozen(membership),
    });
    const summarizeStats = viewId => {
      const stats = viewer.getRendererStats(viewId);
      return {
        lodLevel: stats.lodLevel,
        visiblePoints: stats.visiblePoints,
      };
    };

    return {
      closer,
      farther,
      coarsestCount,
      fullDetail: {
        cellIndex: fullDetailRecord?.cellIndex ?? -1,
        viewId: fullDetailRecord?.viewId ?? null,
      },
      live: {
        cellIndex: liveRecord?.cellIndex ?? -1,
        currentLodLevel: viewer.getCurrentLODLevel('live'),
        membership: summarizeMembership(liveMembership),
        stats: summarizeStats('live'),
        viewId: liveRecord?.viewId ?? null,
      },
      snapshot: {
        cellIndex: snapshotRecord?.cellIndex ?? -1,
        currentLodLevel: viewer.getCurrentLODLevel(snapshot.id),
        membership: summarizeMembership(snapshotMembership),
        stats: summarizeStats(snapshot.id),
        viewId: snapshotRecord?.viewId ?? null,
      },
      snapshotId: snapshot.id,
      webglError: viewer.getGLContext().getError(),
    };
  });

  expect(proof.closer).not.toBe(proof.farther);
  expect(proof.fullDetail).toEqual({
    cellIndex: proof.closer,
    viewId: 'live',
  });
  for (const renderedView of [proof.live, proof.snapshot]) {
    expect(renderedView.cellIndex).toBe(proof.farther);
    expect(renderedView.currentLodLevel).toBe(0);
    expect(renderedView.membership).toMatchObject({
      dimensionLevel: 3,
      count: proof.coarsestCount,
      includesCloser: false,
      includesFarther: true,
      lodLevel: 0,
      pointCount: 24_000,
      frozen: true,
    });
    expect(renderedView.stats).toEqual({
      lodLevel: 0,
      visiblePoints: proof.coarsestCount,
    });
  }
  expect(proof.live.viewId).toBe('live');
  expect(proof.snapshot.viewId).toBe(proof.snapshotId);
  expect(proof.webglError).toBe(0);
  expect(productErrors).toEqual([]);
});

test('unlocked mixed-mode panes render orbit anchors only in Orbit panes', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  await installSynthetic3dFixture(page);

  await page.goto(
    `/?sampleCatalog=${encodeURIComponent(SYNTHETIC_3D_ROOT)}` +
      `&dataset=${DATASET_ID}&acceptance=per-pane-orbit-anchor`,
    { waitUntil: 'domcontentloaded' },
  );
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Deterministic 3-D orbit fixture',
  );
  await showMap(page, 3);

  const snapshotId = await keepCurrentViewThroughUi(page);
  await page.locator('#camera-lock-btn').click();
  await expect(page.locator('#camera-lock-btn')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect.poll(
    () => page.evaluate(() => window._cellucidViewer.getCamerasLocked()),
  ).toBe(false);

  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const drawElements = gl.drawElements.bind(gl);
    window.__orbitAnchorViewportXs = [];
    gl.drawElements = (mode, count, type, offset) => {
      if (mode === gl.TRIANGLES && type === gl.UNSIGNED_SHORT) {
        window.__orbitAnchorViewportXs.push(
          gl.getParameter(gl.VIEWPORT)[0],
        );
      }
      return drawElements(mode, count, type, offset);
    };
    viewer.setShowOrbitAnchor(true);
  });

  const readAnchorPaneXs = () => page.evaluate(() => (
      [...new Set(window.__orbitAnchorViewportXs)].sort((a, b) => a - b)
  ));

  await page.evaluate(id => {
    const viewer = window._cellucidViewer;
    viewer.setViewNavigationMode('live', 'orbit');
    viewer.setViewNavigationMode(id, 'planar');
    window.__orbitAnchorViewportXs.length = 0;
    viewer.setShowOrbitAnchor(false);
    viewer.setShowOrbitAnchor(true);
  }, snapshotId);
  // Grid cells are laid out right of the sidebar; each anchor is drawn in its
  // own pane's framebuffer viewport.
  const [livePaneX, snapshotPaneX] = await page.evaluate(() => (
    window._cellucidViewer.getPresentedLayout().panes.map(pane => pane.viewportX)
  ));
  expect(livePaneX).toBeGreaterThan(0);
  expect(snapshotPaneX).toBeGreaterThan(livePaneX);
  await expect.poll(readAnchorPaneXs).toEqual([livePaneX]);
  const orbitFocusedPaneXs = await readAnchorPaneXs();
  expect(orbitFocusedPaneXs).toEqual([livePaneX]);

  await page.evaluate(id => {
    const viewer = window._cellucidViewer;
    viewer.setViewNavigationMode('live', 'planar');
    viewer.setViewNavigationMode(id, 'orbit');
    window.__orbitAnchorViewportXs.length = 0;
    viewer.setShowOrbitAnchor(false);
    viewer.setShowOrbitAnchor(true);
  }, snapshotId);
  await expect.poll(readAnchorPaneXs).toEqual([snapshotPaneX]);

  const webglError = await page.evaluate(
    () => window._cellucidViewer.getGLContext().getError(),
  );
  expect(webglError).toBe(0);
  expect(productErrors).toEqual([]);
});

test('responsive sidebar CSS remains live and republishes the target center', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  await page.setViewportSize({ width: 800, height: 720 });
  await installSynthetic3dFixture(page);

  await page.goto(
    `/?sampleCatalog=${encodeURIComponent(SYNTHETIC_3D_ROOT)}` +
      `&dataset=${DATASET_ID}&acceptance=responsive-sidebar-camera-center`,
    { waitUntil: 'domcontentloaded' },
  );
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Deterministic 3-D orbit fixture',
  );
  await showMap(page, 3);

  const compact = await waitForTargetVisualCenter(page, 280);
  const resizeHandle = page.locator('#sidebar-resize-handle');
  await expect(resizeHandle).toBeHidden();
  const hiddenDragResult = await page.evaluate(() => {
    const handle = document.getElementById('sidebar-resize-handle');
    const root = document.documentElement;
    handle.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true,
      button: 0,
      clientX: 280,
    }));
    document.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true,
      clientX: 600,
    }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return root.style.getPropertyValue('--sidebar-user-width');
  });
  expect(hiddenDragResult).toBe('');

  await page.setViewportSize({ width: 1000, height: 720 });
  const wide = await waitForTargetVisualCenter(page, 280);
  expect(wide.camera).toEqual(compact.camera);

  await expect(resizeHandle).toBeVisible();
  const handleBox = await resizeHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(
    handleBox.x + handleBox.width / 2,
    handleBox.y + handleBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 120, handleBox.y + 20);
  await page.mouse.up();
  const userSizedWide = await waitForTargetVisualCenter(page, 400);
  expect(userSizedWide.camera).toEqual(compact.camera);

  await page.setViewportSize({ width: 800, height: 720 });
  const compactAgain = await waitForTargetVisualCenter(page, 280);
  expect(compactAgain.camera).toEqual(compact.camera);

  await page.setViewportSize({ width: 700, height: 720 });
  await expect.poll(async () => (
    await readTargetVisualCenter(page)
  ).sidebarWidth).toBe(700);
  const mobile = await readTargetVisualCenter(page);
  expect(mobile.camera).toEqual(compact.camera);
  await page.setViewportSize({ width: 1000, height: 720 });
  const userSizedWideAgain = await waitForTargetVisualCenter(page, 400);
  expect(userSizedWideAgain.camera).toEqual(compact.camera);

  // The panel, closed while the window was a phone's, slides back in beside the plot.
  await expect.poll(() => page.locator('#sidebar').evaluate(sidebar => sidebar.getAnimations().length)).toBe(0);
  const resumedHandleBox = await resizeHandle.boundingBox();
  expect(resumedHandleBox).not.toBeNull();
  await page.mouse.move(
    resumedHandleBox.x + resumedHandleBox.width / 2,
    resumedHandleBox.y + resumedHandleBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    resumedHandleBox.x + resumedHandleBox.width / 2 + 20,
    resumedHandleBox.y + 20,
  );
  await expect.poll(() => page.evaluate(
    () => document.documentElement.style.getPropertyValue('--sidebar-user-width'),
  )).toBe('420px');
  await page.setViewportSize({ width: 800, height: 720 });
  await expect(resizeHandle).toBeHidden();
  await expect.poll(() => page.evaluate(() => ({
    resizing: document.getElementById('sidebar').classList.contains('resizing'),
    cursor: document.body.style.cursor,
    userSelect: document.body.style.userSelect,
    userWidth: document.documentElement.style.getPropertyValue(
      '--sidebar-user-width',
    ),
  }))).toEqual({
    resizing: false,
    cursor: '',
    userSelect: '',
    userWidth: '420px',
  });
  await page.mouse.move(700, 200);
  await page.mouse.up();
  expect(await page.evaluate(
    () => document.documentElement.style.getPropertyValue('--sidebar-user-width'),
  )).toBe('420px');
  await page.setViewportSize({ width: 1000, height: 720 });
  const finalWide = await waitForTargetVisualCenter(page, 420);
  expect(finalWide.camera).toEqual(compact.camera);
  expect(productErrors).toEqual([]);
});

test('the resize handle shown after the window widens takes a drag and a width before the browser re-evaluates the media query lists it keeps', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  // A kept MediaQueryList changes its `matches` at the browser's rendering update, which WebKit holds back on a
  // busy page while the layout already shows the wide window. The hold keeps every list made before it at the
  // answer it had, as WebKit's are until that update; a list made during it is evaluated as it is made.
  await page.addInitScript(() => {
    const make = window.matchMedia.bind(window);
    const live = Object.getOwnPropertyDescriptor(MediaQueryList.prototype, 'matches').get;
    const lists = [];
    const held = new Map();
    window.matchMedia = query => {
      const list = make(query);
      lists.push(list);
      Object.defineProperty(list, 'matches', { get: () => (held.has(list) ? held.get(list) : live.call(list)) });
      return list;
    };
    window.__holdMediaLists = () => {
      for (const list of lists) held.set(list, live.call(list));
    };
    window.__releaseMediaLists = () => held.clear();
  });
  await page.setViewportSize({ width: 800, height: 720 });
  await installSynthetic3dFixture(page);
  await page.goto(
    `/?sampleCatalog=${encodeURIComponent(SYNTHETIC_3D_ROOT)}` +
      `&dataset=${DATASET_ID}&acceptance=responsive-sidebar-held-media`,
    { waitUntil: 'domcontentloaded' },
  );
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Deterministic 3-D orbit fixture');
  await showMap(page, 3);
  await waitForTargetVisualCenter(page, 280);
  const resizeHandle = page.locator('#sidebar-resize-handle');
  await expect(resizeHandle).toBeHidden();

  await page.evaluate(() => window.__holdMediaLists());
  await page.setViewportSize({ width: 1000, height: 720 });
  await waitForTargetVisualCenter(page, 280);
  await expect(resizeHandle).toBeVisible();
  expect(await page.evaluate(() => window.matchMedia('(max-width: 900px)').matches), 'a list made now says the wide window').toBe(false);

  // The person drags the handle the page shows.
  const box = await resizeHandle.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + 20);
  await page.mouse.up();
  await waitForTargetVisualCenter(page, 400);

  // An action sets a width on the wide window too.
  const outcome = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    try {
      await getActions().dispatch('layout.sidebar.width', { width: 360 });
      return 'set';
    } catch (error) {
      return `refused: ${error.message}`;
    }
  });
  expect(outcome).toBe('set');
  await waitForTargetVisualCenter(page, 360);
  await page.evaluate(() => window.__releaseMediaLists());
  expect(productErrors).toEqual([]);
});

test('sidebar drag coalesces camera geometry without synchronous layout reads', async ({
  page,
}) => {
  const productErrors = observeProductErrors(page);
  await page.addInitScript(() => {
    const getBoundingClientRect = Element.prototype.getBoundingClientRect;
    window.__cellucidCanvasRectReads = 0;
    Element.prototype.getBoundingClientRect = function (...args) {
      if (this.id === 'glcanvas') {
        window.__cellucidCanvasRectReads += 1;
      }
      return getBoundingClientRect.apply(this, args);
    };
  });
  await installSynthetic3dFixture(page);
  await page.goto(
    `/?sampleCatalog=${encodeURIComponent(SYNTHETIC_3D_ROOT)}` +
      `&dataset=${DATASET_ID}&acceptance=sidebar-resize-performance`,
    { waitUntil: 'domcontentloaded' },
  );
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText(
    'Deterministic 3-D orbit fixture',
  );
  await showMap(page, 3);

  const burst = await page.evaluate(() => {
    const sidebar = document.getElementById('sidebar');
    const handle = document.getElementById('sidebar-resize-handle');
    const startX = sidebar.offsetLeft + sidebar.offsetWidth;
    window.__cellucidCanvasRectReads = 0;
    handle.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true,
      button: 0,
      clientX: startX,
    }));
    for (let delta = 1; delta <= 120; delta += 1) {
      document.dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true,
        clientX: startX + delta,
      }));
    }
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    return {
      readsDuringBurst: window.__cellucidCanvasRectReads,
      userWidth: document.documentElement.style.getPropertyValue(
        '--sidebar-user-width',
      ),
    };
  });
  expect(burst).toEqual({
    readsDuringBurst: 0,
    userWidth: '400px',
  });
  const readsAfterSettlement = await page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve(window.__cellucidCanvasRectReads));
    });
  }));
  expect(readsAfterSettlement).toBeGreaterThanOrEqual(1);
  expect(readsAfterSettlement).toBeLessThanOrEqual(2);

  await waitForTargetVisualCenter(page, 400);
  expect(productErrors).toEqual([]);
});

test('a 3-D dataset opens with every open cell in the picture, from any side and in a window of any shape, and Reset gives that back', async ({ page }) => {
  const productErrors = observeProductErrors(page);
  // The corners of the box every layout is scaled to: the cloud that reaches farthest.
  const corners = Float32Array.from({ length: 8 * 3 }, (_, at) => ((Math.floor(at / 3) >> (at % 3)) & 1 ? 1 : -1));
  await serveSyntheticCatalog(page, SYNTHETIC_3D_ROOT, {
    id: DATASET_ID, name: 'Corners of the box', cells: 8, obsm: { X_umap_3d: { data: corners, columns: 3 } },
  });
  await page.goto(
    `/?sampleCatalog=${encodeURIComponent(SYNTHETIC_3D_ROOT)}&dataset=${DATASET_ID}`,
    { waitUntil: 'domcontentloaded' },
  );
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Corners of the box');
  await waitForTargetVisualCenter(page);
  expect(await farthestCellInPicture(page)).toBeLessThan(1);

  const turned = () => page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const camera = viewer.getCameraState();
    viewer.setCameraState({ ...camera, orbit: { ...camera.orbit, theta: camera.orbit.theta + 1.1, phi: 1.2 } });
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  for (const viewport of [{ width: 1440, height: 700 }, { width: 900, height: 1000 }]) {
    await page.setViewportSize(viewport);
    await waitForTargetVisualCenter(page);
    await expect.poll(() => farthestCellInPicture(page), JSON.stringify(viewport)).toBeLessThan(1);
    await turned();
    expect(await farthestCellInPicture(page), `turned, ${JSON.stringify(viewport)}`).toBeLessThan(1);
  }

  const opened = await page.evaluate(() => window._cellucidViewer.getDefaultCameraState('live').orbit.radius);
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const camera = viewer.getCameraState();
    viewer.setCameraState({ ...camera, orbit: { ...camera.orbit, radius: 1, targetRadius: 1 } });
    document.activeElement?.blur();
  });
  expect(await farthestCellInPicture(page), 'close up, cells lie outside').toBeGreaterThan(1);
  await page.keyboard.press('r');
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getCameraState().orbit.radius)).toBeCloseTo(opened, 6);
  expect(await farthestCellInPicture(page)).toBeLessThan(1);
  expect(productErrors).toEqual([]);
});
