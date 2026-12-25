import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { comparePixels, pixelParityVerdict } from './helpers/pixel-parity.mjs';
import { pageRenderer, untilSame } from './helpers/settled-frame.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';

const PREPARED_DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=per-view-filtering-ci`;

const MEMORY_OWNERSHIP_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=view-memory-ownership-ci`;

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

test('side-by-side filters stay with one view and survive coloring changes', async ({ page }, testInfo) => {
  const productErrors = observeProductErrors(page);
  await page.goto(PREPARED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);

  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
  await expect(page.locator('#active-filter-scope-title')).toHaveText('Filters');
  await page.locator('#active-filter-scope-btn').click();
  await expect(page.locator('#active-filter-scope-tooltip')).toBeVisible();
  await expect(page.locator('#active-filter-scope-tooltip')).toContainText(
    'Filters belong to the view they were set in',
  );
  await page.keyboard.press('Escape');
  await expect(page.locator('#active-filter-scope-tooltip')).toBeHidden();

  await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
  await whenActionsDone(page);
  await expect(page.locator('.legend-item')).toHaveCount(3);
  await page.locator('#split-keep-view-btn').click();
  await expect(page.locator('.split-badge')).toHaveCount(2);
  await expect(page.locator('.split-badge.active')).toHaveCount(1);
  await expect(page.locator('#camera-lock-btn')).toBeEnabled();
  await expect(page.locator('#camera-lock-btn')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.locator('#camera-lock-btn').click();
  await expect(page.locator('#camera-lock-btn')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect.poll(
    () => page.evaluate(() => window._cellucidViewer.getCamerasLocked()),
  ).toBe(false);
  await page.locator('#camera-lock-btn').click();
  await expect(page.locator('#camera-lock-btn')).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  const alphaRow = page.locator('.legend-item', {
    has: page.locator('.legend-label-main', { hasText: /^alpha$/ }),
  });
  await expect(alphaRow).toHaveCount(1);
  await alphaRow.locator('.legend-checkbox').uncheck();
  await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');

  // The count and the checked option show before the coloring by score has
  // landed (its values are read first): the choice is waited for as itself.
  await page.locator('#continuous-field').selectOption({ label: 'score' });
  await whenActionsDone(page);
  await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');
  await expect(page.locator('#active-filters')).toContainText('cell_type: hiding alpha');
  await expect(page.locator('#continuous-field option:checked')).toHaveText('score');

  const liveBadge = page.locator('.split-badge').filter({
    has: page.locator('.split-badge-pill', { hasText: /^1$/ }),
  });
  await liveBadge.click();
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
  await expect(page.locator('#active-filters')).toHaveText('No filters active.');

  await page.locator('.split-badge').filter({
    has: page.locator('.split-badge-pill', { hasText: /^2$/ }),
  }).click();
  await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');
  await expect(page.locator('#continuous-field option:checked')).toHaveText('score');

  const screenshotPath = testInfo.outputPath('per-view-filtering.png');
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await testInfo.attach('per-view-filtering.png', {
    path: screenshotPath,
    contentType: 'image/png',
  });

  await page.locator('#split-clear-btn').click();
  await expect(page.locator('#split-view-badges-box')).toBeHidden();
  await expect(page.locator('.split-badge')).toHaveCount(1);
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');
  await expect(page.locator('#active-filters')).toHaveText('No filters active.');

  expect(productErrors).toEqual([]);
});

test('Viewer host visibility replay stays isolated across live and snapshot views', async ({ page }, testInfo) => {
  const productErrors = observeProductErrors(page);
  await page.goto(PREPARED_DATASET_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await page.locator('#split-keep-view-btn').click();
  await expect(page.locator('.split-badge')).toHaveCount(2);

  // A host's setVisibility is the `cells.visibility.set` action, dispatched
  // with origin host (`viewer-host/command-handler.js`): it hides cells in
  // the selected view only, and each view replays its own mask.
  const proof = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const actions = getActions();
    const state = window._cellucidState;
    const viewer = window._cellucidViewer;
    const kept = viewer.getSnapshotViews()[0].id;
    const asHost = { origin: 'host', host: 'python' };
    const firstCells = [0, 1, 2, 3];
    const sequence = [];
    const record = label => {
      sequence.push({
        label,
        viewId: state.getActiveViewId() === kept ? 'kept' : state.getActiveViewId(),
        mask: firstCells.map(cell => state.cellVisibilityMask[cell]),
        transparency: firstCells.map(cell => (state.categoryTransparency[cell] > 0 ? 1 : 0)),
        hidden: state.cellVisibilityMask.length - state.cellVisibilityMask.reduce((sum, value) => sum + value, 0),
      });
    };

    await actions.dispatch('view.focus', { view: 'View 2' });
    const hideKept = await actions.dispatch('cells.visibility.set', { cells: [0], visible: false }, asHost);
    record('kept view hides cell 0');

    await actions.dispatch('view.focus', { view: 'View 1' });
    record('live replay after kept-view command');

    const hideLive = await actions.dispatch('cells.visibility.set', { cells: [2], visible: false }, asHost);
    record('live hides cell 2');

    await actions.dispatch('view.focus', { view: 'View 2' });
    record('kept replay after live command');

    await actions.dispatch('view.focus', { view: 'View 1' });
    record('live final replay');

    return {
      outcomes: [hideKept.outcome, hideLive.outcome],
      sequence,
      contexts: {
        live: firstCells.map(cell => state.viewContexts.get('live').cellVisibilityMask[cell]),
        kept: firstCells.map(cell => state.viewContexts.get(kept).cellVisibilityMask[cell]),
      },
      // The active view's context shares the state's mask; the two views'
      // contexts never share one.
      independentBuffers: (
        state.cellVisibilityMask
          === state.viewContexts.get('live').cellVisibilityMask
        && state.viewContexts.get('live').cellVisibilityMask
          !== state.viewContexts.get(kept).cellVisibilityMask
      ),
      focus: viewer.getViewLayout(),
    };
  });

  expect(proof.outcomes).toEqual([{ cells: 1, not_open: 0 }, { cells: 1, not_open: 0 }]);
  expect(proof.sequence).toEqual([
    {
      label: 'kept view hides cell 0',
      viewId: 'kept',
      mask: [0, 1, 1, 1],
      transparency: [0, 1, 1, 1],
      hidden: 1,
    },
    {
      label: 'live replay after kept-view command',
      viewId: 'live',
      mask: [1, 1, 1, 1],
      transparency: [1, 1, 1, 1],
      hidden: 0,
    },
    {
      label: 'live hides cell 2',
      viewId: 'live',
      mask: [1, 1, 0, 1],
      transparency: [1, 1, 0, 1],
      hidden: 1,
    },
    {
      label: 'kept replay after live command',
      viewId: 'kept',
      mask: [0, 1, 1, 1],
      transparency: [0, 1, 1, 1],
      hidden: 1,
    },
    {
      label: 'live final replay',
      viewId: 'live',
      mask: [1, 1, 0, 1],
      transparency: [1, 1, 0, 1],
      hidden: 1,
    },
  ]);
  expect(proof.contexts).toEqual({
    live: [1, 1, 0, 1],
    kept: [0, 1, 1, 1],
  });
  expect(proof.independentBuffers).toBe(true);
  expect(proof.focus).toEqual({ mode: 'grid', activeId: 'live', liveViewHidden: false });

  await page.evaluate(result => {
    const card = document.createElement('section');
    card.setAttribute('aria-label', 'Viewer host multiview visibility proof');
    Object.assign(card.style, {
      position: 'fixed',
      inset: '24px 24px auto auto',
      zIndex: '2147483647',
      maxWidth: '520px',
      padding: '18px',
      border: '2px solid #35d07f',
      borderRadius: '12px',
      background: '#10221a',
      color: '#eafff2',
      boxShadow: '0 16px 40px rgba(0, 0, 0, 0.4)',
      font: '14px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace',
      whiteSpace: 'pre-wrap',
    });
    card.textContent = [
      'Viewer host multiview visibility replay: PASS',
      '',
      ...result.sequence.map(entry => (
        `${entry.viewId}: mask [${entry.mask.join(', ')}]`
      )),
      '',
      `Independent buffers: ${result.independentBuffers}`,
    ].join('\n');
    document.body.append(card);
  }, proof);

  const screenshotPath = testInfo.outputPath(
    'jupyter-multiview-visibility-isolation.png',
  );
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await testInfo.attach('jupyter-multiview-visibility-isolation.png', {
    path: screenshotPath,
    contentType: 'image/png',
  });

  expect(productErrors).toEqual([]);
});

/**
 * A kept view starts out sharing the per-cell arrays of the view it was kept
 * from and copies one only when it writes it. These checks run the real app
 * and prove the two halves of that contract: what is shared, and that a write
 * in one view never changes another view — not its published visibility, not
 * its colors, not a category selection over it, and not one byte of its
 * exported figure.
 */

/** Figure bytes with the export timestamps (the only clock input) removed. */
function exportFingerprint(bytes, format) {
  if (format === 'png') {
    const parts = [];
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const type = bytes.toString('ascii', offset + 4, offset + 8);
      if (type !== 'iTXt' && type !== 'tEXt') {
        parts.push(bytes.subarray(offset, offset + 12 + length));
      }
      offset += 12 + length;
    }
    return Buffer.concat(parts).toString('base64');
  }
  return bytes
    .toString('utf8')
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<time>');
}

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
  const bytes = await readFile(await download.path());
  // The SVG is compared as bytes; the PNG as pixels, so a failure says
  // where and by how much the two rasters differ.
  return format === 'png' ? decodePng(bytes) : exportFingerprint(bytes, format);
}

/**
 * Null when a PNG exported now is `before`'s pixels, otherwise what differs.
 * `before` is the figure of the live view exported before a trip (a view kept
 * and diverged, the live view selected again). While the two differ both are
 * exported again as the figures they stand for (`untilSame`): the figure
 * exported again now, `tripAgain` taken, and the figure after it. The
 * rasterizer keeps its programs, but a software renderer may draw its first
 * figures otherwise than its later ones, so a figure from before the trip is
 * no fixed side; each round compares a trip with the figure exported just
 * before it. The test's budget grows by the bound and a round, three exports
 * as long as the first.
 */
async function samePngAs(page, before, label, tripAgain) {
  const timeout = test.info().config.metadata.expectTimeoutMs;
  const { verdict } = await untilSame({
    draw: async round => {
      const started = Date.now();
      if (round === 0) {
        const after = await exportFigure(page, 'png');
        test.setTimeout(test.info().timeout + timeout + 3 * (Date.now() - started));
        return [after, before];
      }
      const again = await exportFigure(page, 'png');
      await tripAgain();
      return [await exportFigure(page, 'png'), again];
    },
    compare: ([after, reference]) => (after.width !== reference.width || after.height !== reference.height
      ? `${label}: ${after.width}x${after.height}, not ${reference.width}x${reference.height}`
      : pixelParityVerdict(comparePixels(after.pixels, reference.pixels, after.width), label)),
    timeout,
    renderer: await pageRenderer(page),
  });
  return verdict;
}

function readViewPublication(page) {
  return page.evaluate(() => {
    const state = window._cellucidState;
    const viewer = window._cellucidViewer;
    const transparency = viewer.getViewTransparency('live');
    const field = state.obsData.fields.find(item => item.key === 'cell_type');
    return {
      transparencyType: transparency.constructor.name,
      transparency: Array.from(transparency),
      colors: Array.from(viewer.getViewColors('live')),
      betaCells: Array.from(state.getCellIndicesForCategory(field, 1, transparency)),
    };
  });
}

test('a kept view shares per-cell memory until it writes, and its writes never reach another view', async ({ page }) => {
  test.setTimeout(240_000);
  const productErrors = observeProductErrors(page);
  await page.goto(MEMORY_OWNERSHIP_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#filter-count')).toHaveText('Showing all 120 cells');

  await page.locator('#categorical-field').selectOption({ label: 'cell_type' });
  await whenActionsDone(page);
  await expect(page.locator('.legend-item')).toHaveCount(3);
  const legendRow = name => page.locator('.legend-item', {
    has: page.locator('.legend-label-main', { hasText: new RegExp(`^${name}$`) }),
  });
  await legendRow('alpha').locator('.legend-checkbox').uncheck();
  await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');

  await page.locator('#figure-export-section > summary').click();
  await page.getByRole('button', { name: /^Framing\b/ }).click();
  // A small figure: the single-column width (89 mm), its height from the plot's shape.
  await page.getByLabel('Figure width preset').selectOption('single-column');
  await expect(page.getByLabel('Figure width (mm)')).toHaveValue('89');
  await page.getByRole('button', { name: /^Download\b/ }).click();

  const liveBefore = await readViewPublication(page);
  expect(liveBefore.transparencyType).toBe('Uint8Array');
  expect(liveBefore.transparency.every(value => value === 0 || value === 1)).toBe(true);
  expect(liveBefore.transparency.filter(value => value === 1)).toHaveLength(80);
  const svgBefore = await exportFigure(page, 'svg');
  const pngBefore = await exportFigure(page, 'png');

  // The trip: a view kept, then diverged, then the live view selected again.
  const keepView = async () => {
    const kept = await page.evaluate(() => window._cellucidViewer.getSnapshotViews().length);
    await page.locator('#split-keep-view-btn').click();
    await expect(page.locator('.split-badge')).toHaveCount(kept + 2);
  };
  // Another hidden category and another coloring.
  const divergeKeptView = async () => {
    await legendRow('gamma').locator('.legend-checkbox').uncheck();
    await expect(page.locator('#filter-count')).toHaveText('Showing 40 of 120 cells');
    await page.locator('#continuous-field').selectOption({ label: 'score' });
    await whenActionsDone(page);
    await expect(page.locator('#filter-count')).toHaveText('Showing 40 of 120 cells');
  };
  // Exports frame the selected pane, so the live view is compared in the
  // same single-pane layout it was exported from before the view was kept.
  const selectLiveView = async () => {
    await page.locator('.split-badge').filter({
      has: page.locator('.split-badge-pill', { hasText: /^1$/ }),
    }).click();
    await expect(page.locator('#filter-count')).toHaveText('Showing 80 of 120 cells');
    await page.locator('#view-layout-mode').selectOption('single');
    await whenActionsDone(page);
  };

  await keepView();

  const sharing = await page.evaluate(() => {
    const state = window._cellucidState;
    const viewer = window._cellucidViewer;
    const keptId = state.activeViewId;
    const live = state.viewContexts.get('live');
    const kept = state.viewContexts.get(keptId);
    return {
      keptIsActive: keptId !== 'live',
      transparencyShared: kept.categoryTransparency === live.categoryTransparency,
      maskShared: kept.cellVisibilityMask === live.cellVisibilityMask,
      // The kept view's colors are the live array until either view is
      // recolored: a filter writes visibility only, never colors.
      colorsShared: kept.colorsArray === live.colorsArray,
      types: [
        kept.categoryTransparency.constructor.name,
        kept.cellVisibilityMask.constructor.name,
        viewer.getViewTransparency(keptId).constructor.name,
      ],
      noOutlierCopy: !Object.hasOwn(kept, 'outlierQuantilesArray'),
    };
  });
  expect(sharing).toEqual({
    keptIsActive: true,
    transparencyShared: true,
    maskShared: true,
    colorsShared: true,
    types: ['Uint8Array', 'Uint8Array', 'Uint8Array'],
    noOutlierCopy: true,
  });

  await divergeKeptView();

  const diverged = await page.evaluate(() => {
    const state = window._cellucidState;
    const live = state.viewContexts.get('live');
    const kept = state.viewContexts.get(state.activeViewId);
    return {
      transparencyCopied: kept.categoryTransparency !== live.categoryTransparency,
      maskStillShared: kept.cellVisibilityMask === live.cellVisibilityMask,
      colorsCopied: kept.colorsArray !== live.colorsArray,
    };
  });
  expect(diverged).toEqual({
    transparencyCopied: true,
    maskStillShared: true,
    colorsCopied: true,
  });

  // The live view, selected again, is exactly what it was.
  await selectLiveView();
  const liveAfter = await readViewPublication(page);
  expect(liveAfter).toEqual(liveBefore);
  expect(await exportFigure(page, 'svg')).toBe(svgBefore);
  expect(await samePngAs(page, pngBefore, 'PNG export of the live view', async () => {
    await keepView();
    await divergeKeptView();
    await selectLiveView();
  })).toBeNull();

  expect(productErrors).toEqual([]);
});
