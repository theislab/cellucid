import {
  closeContextWithApplicationRetirement,
  expect,
  test,
} from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { workerScriptPattern } from './helpers/worker-scripts.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { expectDownloadNamed, watchDownloadNames } from './helpers/downloads.mjs';

const VIEWPORT = { width: 1440, height: 1000 };
const HARNESS_MODULE_PATH = '/assets/js/app/ui/modules/benchmark/index.js';
const PERFORMANCE_TRACKER_MODULE_PATH =
  '/assets/js/app/ui/modules/benchmark/performance-tracker.js';
const SUPPORT_MODULE_PATH = '/assets/js/dev/benchmark.js';
const PROCESS_INTENSIVE = Object.freeze({
  tag: '@browser-process-intensive',
});
const MINIMUM_SMOKE_COST_CONTROLS = Object.freeze([
  'cloud-resolution',
  'noise-resolution',
  'smoke-grid',
  'smoke-steps',
]);

test.describe.serial('GLB benchmark runtime publication', () => {
  let context = null;
  let page = null;
  let browserErrors = null;
  let workerRequested = null;
  let publishWorkerRequest = null;
  let resolveWorkerRelease = null;
  let workerReleased = false;
  let workerRequests = 0;
  let harnessModuleRequests = 0;
  let performanceTrackerModuleRequests = 0;
  let supportModuleRequests = 0;

  function releaseWorkerOnce() {
    if (workerReleased) return;
    workerReleased = true;
    resolveWorkerRelease?.();
  }

  test.beforeAll(async ({ browser }) => {
    // The benchmark sequence deliberately spans two independently timed user
    // operations while retaining the exact same live application and worker
    // route. No default context may exist beside that explicit owner.
    expect(browser.contexts()).toHaveLength(0);
    context = await browser.newContext({ viewport: VIEWPORT });
    await watchDownloadNames(context);
    page = await context.newPage();
    browserErrors = [];

    workerRequested = new Promise(resolve => {
      publishWorkerRequest = resolve;
    });
    const workerRelease = new Promise(resolve => {
      resolveWorkerRelease = resolve;
    });

    await page.route(workerScriptPattern('benchmarkGenerationWorker'), async route => {
      workerRequests += 1;
      publishWorkerRequest();
      await workerRelease;
      await route.continue();
    });
    page.on('request', request => {
      const pathname = new URL(request.url()).pathname;
      if (pathname === HARNESS_MODULE_PATH) {
        harnessModuleRequests += 1;
      } else if (pathname === PERFORMANCE_TRACKER_MODULE_PATH) {
        performanceTrackerModuleRequests += 1;
      } else if (pathname === SUPPORT_MODULE_PATH) {
        supportModuleRequests += 1;
      }
    });
    page.on('console', message => {
      if (message.type() === 'error') {
        browserErrors.push(`console: ${message.text()}`);
      }
    });
    page.on('pageerror', error => {
      browserErrors.push(`page: ${error.stack || error.message}`);
    });
    page.on('response', response => {
      if (response.status() >= 400) {
        browserErrors.push(`http ${response.status()}: ${response.url()}`);
      }
    });

    await page.goto(
      `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=benchmark-runtime-ci`,
      { waitUntil: 'domcontentloaded' }
    );
    await expectStarted(page);
    await openCollapsedPanels(page);
    await expect(page.locator('#filter-count')).toHaveText(
      'Showing all 120 cells'
    );
    // The filter count publishes dataset readiness before the linear bootstrap
    // reaches the benchmark listeners. Use the benchmark control's production
    // admission boundary before changing render mode; otherwise a slow native
    // GPU can make this test race initial publication with an unrelated user
    // operation that the test is not intended to cover.
    await expect(page.locator('#benchmark-run')).toBeEnabled();
    expect(harnessModuleRequests).toBe(0);
    expect(performanceTrackerModuleRequests).toBe(0);
    expect(supportModuleRequests).toBe(0);
    expect(
      await page.evaluate(() => typeof window._cellucidBenchmarkHarness)
    ).toBe('undefined');
  });

  test.afterAll(async () => {
    // If an assertion failed before the intercepted worker was released, do
    // not strand its route while the application is being retired.
    releaseWorkerOnce();
    if (context !== null) {
      await closeContextWithApplicationRetirement(context);
    }
  });

  test('the real benchmark panel becomes ready from smoke mode', PROCESS_INTENSIVE, async () => {
    if (page === null || browserErrors === null) {
      throw new Error('GLB benchmark runtime owner was not initialized.');
    }

    await page.evaluate(() => {
      const viewer = window._cellucidViewer;
      viewer.hasRendererStats = () => false;
      viewer.getRendererStats = () => {
        throw new Error('Renderer statistics are intentionally unavailable');
      };
    });
    // This is a module-publication contract, not a smoke throughput test. Use
    // every real minimum-cost control: grid size bounds density construction,
    // while ray steps and offscreen resolution bound the full-screen work that
    // otherwise monopolizes a software/native Firefox main thread. Grid size
    // alone does not reduce fragment count.
    await page.evaluate(controlIds => {
      for (const id of controlIds) {
        const input = document.getElementById(id);
        if (!(input instanceof HTMLInputElement)) {
          throw new Error(`Missing smoke cost control: ${id}`);
        }
        input.value = '0';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }, MINIMUM_SMOKE_COST_CONTROLS);
    for (const id of MINIMUM_SMOKE_COST_CONTROLS) {
      await expect(page.locator(`#${id}`)).toHaveValue('0');
    }
    await page.locator('#render-mode').selectOption('smoke');
    await expect(page.locator('#render-mode')).toHaveValue('smoke');
    await expect(page.locator('#smoke-controls')).toHaveClass(/visible/);
    await expect(page.locator('#points-controls')).not.toHaveClass(/visible/);
    await expect(page.locator('#split-keep-view-btn')).toBeDisabled();

    await page.locator('#benchmark-section > summary').click();
    await expect(page.locator('#benchmark-section')).toHaveAttribute('open', '');
    // Visible live statistics are the production readiness boundary. The
    // configuration-matrix harness must not hold this UI or synthetic
    // generation hostage while its larger graph is parsed: its publication is
    // awaited last. Its request still starts exactly once from the same
    // activation.
    await expect(page.locator('#benchmark-stats')).toBeVisible();
    await expect(page.locator('#bench-points')).toHaveText('120');
    await expect.poll(async () => ({
      browserErrors: [...browserErrors],
      harnessModuleRequests,
      performanceTrackerModuleRequests,
      supportModuleRequests,
    })).toEqual({
      browserErrors: [],
      harnessModuleRequests: 1,
      performanceTrackerModuleRequests: 1,
      supportModuleRequests: 0,
    });
    // The harness module that activation asked for is published on the page
    // once it has loaded.
    await expect
      .poll(() => page.evaluate(() => typeof window._cellucidBenchmarkHarness))
      .toBe('object');
  });

  test('GLB benchmark publishes one complete state generation', PROCESS_INTENSIVE, async ({}, testInfo) => {
    if (
      page === null ||
      browserErrors === null ||
      workerRequested === null
    ) {
      throw new Error('GLB benchmark publication owner was not initialized.');
    }

    // A count out of its range loads nothing: the box says which it takes.
    const count = page.locator('#benchmark-count');
    await count.fill('0');
    await page.locator('#benchmark-run').click();
    await expect(count).toBeFocused();
    expect(await count.evaluate(input => input.validationMessage)).toBe('Enter a whole number from 1 to 250,000,000.');
    await count.fill('1000');
    await page.locator('#benchmark-pattern').selectOption('glb');
    try {
      await page.locator('#benchmark-run').click();
      await workerRequested;
      expect(await page.evaluate(() => window._cellucidState.pointCount)).toBe(120);
      releaseWorkerOnce();

      await expect.poll(
        () => page.evaluate(() => window._cellucidState.pointCount)
      ).toBe(1000);
    } finally {
      releaseWorkerOnce();
    }

    await expect(page.locator('#render-mode')).toHaveValue('points');
    await expect(page.locator('#points-controls')).toHaveClass(/visible/);
    await expect(page.locator('#smoke-controls')).not.toHaveClass(/visible/);
    await expect(page.locator('#split-keep-view-btn')).toBeEnabled();
    await expect(page.locator('#view-layout-mode')).toBeEnabled();
    expect(workerRequests).toBe(1);
    expect(harnessModuleRequests).toBe(1);
    await expect(page.locator('#bench-points')).toHaveText('1K');
    // The readout appears only once the benchmark has measured more than one
    // frame (`stats.samples > 1`), so a number here proves frames were measured
    // and published — which is what a publication contract owes.
    //
    // The number is not required to be greater than zero: that is an
    // assertion about how fast the host renders, not about publication. The
    // reading is frames per second, so any host slower than one frame per second
    // publishes a truthful `0`. A hosted macOS Firefox runner, where
    // the VM has no GPU and the fragment stage runs on the CPU at 1440x1000, is
    // that slow.
    await expect.poll(async () => {
      const text = await page.locator('#bench-fps').textContent();
      const value = Number.parseFloat(text);
      return Number.isFinite(value) && value >= 0;
    }).toBe(true);
    await expect(page.locator('#bench-lod')).toHaveText('-');
    // This page's renderer statistics are unavailable (the first case): the
    // GPU memory readout is the estimate from the cell count, and says so.
    await expect(page.locator('#bench-memory')).toHaveText(/^~\d+\.\d MB \(estimate\)$/);

    const publication = await page.evaluate(() => {
      const state = window._cellucidState;
      const viewer = window._cellucidViewer;
      return {
        pointCount: state.pointCount,
        viewerPointCount: viewer.getPointCount(),
        positions: state.positionsArray.length,
        colors: state.colorsArray.length,
        transparency: state.categoryTransparency.length,
        visibility: state.cellVisibilityMask.length,
        highlights: state.highlightArray.length,
        highlightPages: state.highlightPages.length,
        viewContexts: state.viewContexts.size,
        dimension: state.getDimensionLevel(),
        navigationMode: document.getElementById('navigation-mode').value,
        // The pattern colors its own cells: no field does, and none is cleared.
        ownColors: new Set(Array.from({ length: state.pointCount }, (_, cell) => state.colorsArray.slice(cell * 4, cell * 4 + 3).join())).size > 1,
        webglError: document
          .getElementById('glcanvas')
          .getContext('webgl2')
          .getError()
      };
    });
    expect(publication).toEqual({
      pointCount: 1000,
      viewerPointCount: 1000,
      positions: 3000,
      colors: 4000,
      transparency: 1000,
      visibility: 1000,
      highlights: 1000,
      highlightPages: 1,
      viewContexts: 1,
      dimension: 3,
      navigationMode: 'orbit',
      ownColors: true,
      webglError: 0
    });

    // The cells drawn are no dataset: the menu invites a choice (as for a
    // file opened), the Dataset box names them, nothing of the dataset they
    // replaced is offered, and a figure of them is titled and named as the
    // box names them.
    await expect(page.locator('#dataset-name')).toHaveText('Synthetic · Model surface · 1K');
    await expect(page.locator('#dataset-summary')).toBeHidden();
    await expect(page.locator('#dataset-select')).toHaveValue('__dataset_unlisted__');
    await expect(page.locator('#dataset-select option:checked')).toHaveText('Choose a sample…');
    await expect(page.locator('#categorical-field option')).toHaveText(['None to choose']);
    await expect(page.locator('#continuous-field option')).toHaveText(['None to choose']);
    expect(new URL(page.url()).searchParams.get('dataset')).toBeNull();
    const figureSection = page.locator('#figure-export-section');
    if (await figureSection.getAttribute('open') === null) await figureSection.locator('> summary').click();
    await expect(page.locator('#figure-export-title')).toHaveValue('Synthetic · Model surface · 1K');
    const downloadGroup = page.getByRole('button', { name: /^Download\b/ });
    if (await downloadGroup.getAttribute('aria-expanded') !== 'true') await downloadGroup.click();
    await page.getByLabel('Download format').selectOption('png');
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#figure-export-btn').click();
    const download = await downloadPromise;
    expect(await download.failure()).toBeNull();
    await expectDownloadNamed(download, /^Synthetic_Model_surface_1K_[A-Za-z0-9._-]+\.png$/);

    await page.screenshot({
      path: testInfo.outputPath(
        `glb-benchmark-runtime-${testInfo.project.name}.png`
      ),
      fullPage: true
    });
    expect(browserErrors).toEqual([]);
  });

  test('a dataset opened after a synthetic run is the one the panel describes', PROCESS_INTENSIVE, async () => {
    if (page === null || browserErrors === null) {
      throw new Error('GLB benchmark runtime owner was not initialized.');
    }

    await expect(page.locator('#bench-points')).toHaveText('1K');
    await page.locator('#dataset-select').selectOption('__none__');
    await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount)).toBe(0);
    await expect(page.locator('#bench-points')).toHaveText('0');
    await expect(page.locator('#dataset-name')).toHaveText('No dataset open');
    await page.locator('#dataset-select').selectOption('dataset:local-demo:current-ui');
    await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
    await expect(page.locator('#bench-points')).toHaveText('120');
    expect(browserErrors).toEqual([]);
  });

  test('the automatic antialiasing is decided again for each dataset published', PROCESS_INTENSIVE, async () => {
    if (page === null || browserErrors === null) {
      throw new Error('GLB benchmark runtime owner was not initialized.');
    }
    const decided = () => page.evaluate(() => ({
      checked: document.getElementById('hp-antialias').checked,
      available: window._cellucidViewer.isAntialiasingAvailable(),
    }));
    // Nothing chosen by the person, so the dataset decides; a flat embedding
    // of more cells than the flat limit: off.
    const limits = await page.evaluate(async () => {
      const rule = await import('/assets/js/app/ui/core/antialias-preference.js');
      return { flat: rule.AUTOMATIC_ANTIALIAS_CELL_LIMIT_FLAT, stored: localStorage.getItem(rule.ANTIALIAS_STORAGE_KEY) };
    });
    expect(limits.stored).toBeNull();
    await page.locator('#benchmark-count').fill(String(limits.flat + 50_000));
    await page.locator('#benchmark-pattern').selectOption('flatumap');
    await page.locator('#benchmark-run').click();
    await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(limits.flat + 50_000);
    expect(await page.evaluate(() => window._cellucidState.getDimensionLevel())).toBe(2);
    await expect.poll(decided).toEqual({ checked: false, available: expect.any(Boolean) });
    // The 120-cell demo opened after it (the file path of publication): on, where the device can.
    await page.locator('#dataset-select').selectOption('dataset:local-demo:current-ui');
    await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
    await expect.poll(async () => {
      const { checked, available } = await decided();
      return checked === available;
    }).toBe(true);
    expect(browserErrors).toEqual([]);
  });
});

/**
 * Move the view for so many of the page's frames. `readings`: the frames whose
 * statistics were written, and the most there may be in the time they took.
 * `everyFrame`: the elements of the page written in most of the frames.
 * `noteHeights`: the heights the line under the frame time had.
 */
const moveView = (page, frames = 60) => page.evaluate(async count => {
  const { _cellucidViewer: viewer } = window;
  const statistics = document.getElementById('benchmark-stats');
  const note = document.getElementById('bench-rendertime');
  const nextFrame = () => new Promise(resolve => { requestAnimationFrame(resolve); });
  const written = new Map(); const noteHeights = new Set();
  let records = [];
  const watch = new MutationObserver(seen => { records.push(...seen); });
  watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  const start = structuredClone(viewer.getCameraState());
  const from = await nextFrame(); let to = from; let readings = 0;
  watch.takeRecords(); records = [];
  for (let at = 1; at <= count; at += 1) {
    const camera = structuredClone(start);
    camera.orbit.target[0] = start.orbit.target[0] + start.orbit.radius * at / count / 4;
    viewer.setCameraState(camera);
    to = await nextFrame();
    const targets = new Set(records.map(({ target }) => target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement));
    records = [];
    if ([...targets].some(target => statistics.contains(target))) readings += 1;
    for (const target of targets) written.set(target, (written.get(target) ?? 0) + 1);
    noteHeights.add(note.offsetHeight);
  }
  watch.disconnect();
  viewer.setCameraState(start);
  return {
    readings, most: Math.floor((to - from) / 200) + 1,
    everyFrame: [...written].filter(([, times]) => times > count / 2).map(([element]) => element.id || element.className),
    noteHeights: [...noteHeights],
  };
}, frames);

test('the readings of a moving view are written a few times a second, and only while the section is open', PROCESS_INTENSIVE, async ({ page }) => {
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
  await expect(page.locator('#benchmark-run')).toBeEnabled();
  await page.locator('#benchmark-section > summary').click();
  // Thirty frames are measured once the timing details are there.
  await expect(page.locator('#bench-timing-details')).toBeVisible();

  const open = await moveView(page);
  expect(open.readings).toBeGreaterThan(0);
  expect(open.readings).toBeLessThanOrEqual(open.most);
  // A frame that took no measurable time empties the line and moves nothing.
  expect(open.noteHeights).toEqual([expect.any(Number)]);
  expect(open.noteHeights[0]).toBeGreaterThan(0);

  await page.locator('#benchmark-section > summary').click();
  await expect(page.locator('#benchmark-section')).not.toHaveAttribute('open');
  const closed = await moveView(page);
  expect(closed.readings).toBe(0);
  expect(closed.everyFrame).toEqual([]);
});
