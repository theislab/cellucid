/**
 * Loom, 10x Cell Ranger and MuData opened in the browser, end to end: picked
 * with File…, dropped as a folder, read in place by the reader worker
 * through their layout views (`data/anndata/views/`).
 *
 * - a `.loom` and an `.h5mu` open like an `.h5ad`, the Dataset box naming
 *   their format;
 * - a multimodal file shows one Modality select in Data mapping; choosing
 *   another modality reads its features (a protein, NaN on the cells it was
 *   not measured on), and a session saved on a modality restores it; a
 *   file that opens with a modality of no matrix (mudata's null element in
 *   place of its X) opens with no expression until a modality with one is
 *   chosen;
 * - a 10x `.h5` alone has no embedding: it opens to the empty view, whose one
 *   line says so and offers to compute one, nothing drawn, and what needs
 *   positions (keeping a view, export, Select mode, a picture, the camera,
 *   the dimension keys) says why it is off; its cells are colored, filtered
 *   and highlighted as on any view, and a session saved there is told by
 *   the cells' obs names and loads back; the Cell Ranger `outs/` folder it
 *   came from opens with Cell Ranger's own projections;
 * - a file whose coordinates are a table, which nothing turns on by itself,
 *   offers them on the empty view's line, and one press draws them.
 *
 * Fixtures are the layout-view corpus (`tests/fixtures/{loom,tenx,mudata}/`,
 * `scripts/formats-corpus/`), unpacked for the page.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { createDrag, dragAndDrop, folderPayload } from './helpers/dataset-drop.mjs';
import { anndataZarrZip, fulfillFile } from './helpers/anndata-zarr-zip.mjs';
import { SAMPLE_ORIGIN } from './helpers/origins.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { removeUnpacked, unpackedCorpus } from './helpers/formats-corpus.mjs';
import { clickSaveSession, clickLoadSession } from './helpers/session-buttons.mjs';
import { sessionManifest } from './helpers/session-files.mjs';
import { lookAt } from './helpers/walk.mjs';
import { tabKey } from './helpers/dialog-keys.mjs';
import { expectPositionsOff, expectPositionsOn } from './helpers/positions.mjs';
import { MAKE_ONE, NO_EMBEDDING_ON, NO_EMBEDDING_YET, noEmbeddingTo, showStored } from '../../assets/js/app/compute/no-embedding.js';
import { embeddingHintOf } from '../../assets/js/data/anndata/views/refusal.js';
import { whenRecorded } from './helpers/dataset-ready.mjs';

// Cells to open, Genes read for and the data mapping are in the Session
// panel's sections, collapsed by default: open, as a viewer who opened them.
test.beforeEach(async ({ page }) => {
  await openSessionSectionsOnLoad(page);
});

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=layout-view-formats`;

// Every temporary directory unpacked here, removed once the file's tests are done.
const madeDirectories = [];
test.afterAll(() => removeUnpacked(madeDirectories));

/** One corpus file or folder written to a temporary directory: its path there. */
const unpacked = (folder, writer, inside) => unpackedCorpus(folder, writer, inside, madeDirectories);

function collectBrowserErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

async function openStart(page) {
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await openCollapsedPanels(page);
}

async function expectOpened(page, cells) {
  await expect(page.locator('#dataset-cells')).toHaveText(String(cells));
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
  await expect(page.locator('#dataset-info')).not.toHaveAttribute('data-state', 'loading');
}

async function openGenesSection(page) {
  const header = page.locator('#data-mapping-disclosure > .disclosure-header-row > .disclosure-header');
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
  const genes = page.locator('[data-mapping-section="genes"] .disclosure-header');
  if ((await genes.getAttribute('aria-expanded')) !== 'true') await genes.click();
}

test('a Loom file opens like an .h5ad and has no Modality select', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openStart(page);
  await chooseFiles(page.locator('#user-data-file-input'), await unpacked('loom', 'loompy-3.0.8', 'basic.loom'));
  await expectOpened(page, 48);
  await expect(page.locator('#dataset-name')).toHaveText('basic');
  expect(await page.evaluate(() => window._cellucidState.getDataMapping().modality)).toBeUndefined();
  await openGenesSection(page);
  await expect(page.locator('#data-mapping-modality')).toBeHidden();
  await expect(page.locator('#data-mapping-expression')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a CITE-seq .h5mu shows one Modality select; choosing the proteins reads them, and a session saved on them restores them', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openStart(page);
  await chooseFiles(page.locator('#user-data-file-input'), await unpacked('mudata', 'mudata-0.4.1', 'citeseq-subset.h5mu'));
  await expectOpened(page, 44);
  expect(await page.evaluate(() => window._cellucidState.getDataMapping().modality)).toBe('rna');
  await openGenesSection(page);
  const modality = page.locator('#data-mapping-modality');
  await expect(modality).toBeVisible();
  await expect(modality.locator('option')).toHaveText(['prot · 5 features · 36 of 44 cells', 'rna · 28 features']);
  await modality.selectOption('prot');
  await page.locator('#data-mapping-apply').click();
  await expect.poll(() => page.evaluate(() => window._cellucidState.getDataMapping().modality)).toBe('prot');
  await expect.poll(() => page.evaluate(() => window._cellucidState.getVarAxisGeneCount())).toBe(5);

  await test.step('a session saved on another modality restores it', async () => {
    const applyModality = async name => {
      await modality.selectOption(name);
      await page.locator('#data-mapping-apply').click();
      await expect.poll(() => page.evaluate(() => window._cellucidState.getDataMapping().modality)).toBe(name);
    };
    // The proteins are the modality shown.
    const downloadPromise = page.waitForEvent('download');
    await clickSaveSession(page);
    const sessionPath = testInfo.outputPath('modality.cellucid-session');
    await (await downloadPromise).saveAs(sessionPath);

    await applyModality('rna');
    const chooserPromise = page.waitForEvent('filechooser');
    await clickLoadSession(page);
    await (await chooserPromise).setFiles(sessionPath);
    await expect.poll(() => page.evaluate(() => window._cellucidState.getDataMapping().modality)).toBe('prot');
    await expect.poll(() => page.evaluate(() => window._cellucidState.getVarAxisGeneCount())).toBe(5);
  });
  expect(errors).toEqual([]);
});

test('a .h5mu whose RNA has no matrix opens with no expression; choosing the modality that has one reads its features', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  await openStart(page);
  await chooseFiles(page.locator('#user-data-file-input'), await unpacked('mudata', 'mudata-0.4.1', 'rna-without-matrix.h5mu'));
  await expectOpened(page, 20);
  const mapping = () => page.evaluate(() => {
    const { modality, expression = null } = window._cellucidState.getDataMapping();
    return { modality, expression };
  });
  expect(await mapping()).toEqual({ modality: 'rna', expression: null });
  await openGenesSection(page);
  await page.locator('#data-mapping-modality').selectOption('atac');
  await page.locator('#data-mapping-apply').click();
  await expect.poll(mapping).toEqual({ modality: 'atac', expression: 'X' });
  await expect.poll(() => page.evaluate(() => window._cellucidState.getVarAxisGeneCount())).toBe(6);
  expect(errors).toEqual([]);
});

const SYNTHETIC_COUNTS = path.join(FIXTURES, 'compute', 'synthetic-counts.h5');
// As the Dataset box says it.
const SYNTHETIC_CELLS = '3K';

/** The live pane's frame: every pixel of the drawing buffer the same color (nothing drawn but the background). */
async function frameIsBackground(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getFrameScheduleState().settled)).toBe(true);
  return page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const pixels = new Uint8Array(width * height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let other = 0;
    for (let at = 4; at < pixels.length; at += 4) {
      if (pixels[at] !== pixels[0] || pixels[at + 1] !== pixels[1] || pixels[at + 2] !== pixels[2]) other++;
    }
    return { other, pixels: width * height };
  });
}

/** The empty view, as a person first sees it: its one line, the plot named for it, nothing drawn. */
async function expectEmptyView(page, testInfo, name) {
  const emptyView = page.locator('#empty-view');
  await expect(emptyView).toBeVisible();
  await expect(page.locator('#empty-view-text')).toHaveText(NO_EMBEDDING_YET);
  await expect(page.locator('#empty-view-show')).toBeHidden();
  await expect(page.locator('#empty-view-compute')).toHaveText(MAKE_ONE);
  await expect(page.locator('#glcanvas')).toHaveAttribute('aria-label', `View 1: ${NO_EMBEDDING_YET.toLowerCase()}`);
  // One line, never wrapped, at the sidebar's narrowest and widest widths.
  await lookAt(page, testInfo, name, {
    subject: '#empty-view', part: '.empty-view-line', box: '#empty-view',
    oneLine: '.empty-view-line', oneRow: '.empty-view-line', controls: '.empty-view-line button',
  });
  const frame = await frameIsBackground(page);
  expect(frame.other).toBe(0);
  expect(await page.evaluate(() => window._cellucidViewer.hasLayout('live'))).toBe(false);
}

/** What needs positions says why it is off, in the no-embedding words, and its action is refused. */
async function expectPositionsUnavailable(page) {
  await expectPositionsOff(page, 'no-embedding');
  // A dimension key does nothing to the view and says why.
  await page.locator('#glcanvas').focus();
  await page.keyboard.press('2');
  await expect(page.locator('#notification-center .notification').filter({ hasText: noEmbeddingTo('switch dimensions') })).toHaveCount(1);
  expect(await page.evaluate(() => window._cellucidViewer.hasLayout('live'))).toBe(false);
}

test('a 10x .h5 alone opens to the empty view, which says why and where to compute an embedding; its outs/ folder opens with Cell Ranger\'s projections', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openStart(page);
  await chooseFiles(page.locator('#user-data-file-input'), SYNTHETIC_COUNTS);
  await expectOpened(page, SYNTHETIC_CELLS);
  await expectEmptyView(page, testInfo, 'empty-view');
  // Opened, not refused: no failure is said.
  await expect(page.locator('#notification-center .notification[data-type="error"]')).toHaveCount(0);
  expect(await page.evaluate(() => window._cellucidState.getViewDimensionLevel('live'))).toBe(null);

  await test.step('the (i) says what still works, and where Cell Ranger keeps an embedding', async () => {
    await page.locator('#empty-view-info-btn').click();
    const tip = page.locator('#empty-view-info-tooltip');
    await expect(tip).toBeVisible();
    await expect(page.locator('#empty-view-notes')).toHaveText(embeddingHintOf({ format: 'tenx-h5' }));
    await expect(tip).toContainText('Its cells, fields and genes are all here');
    await lookAt(page, testInfo, 'empty-view-tip', {
      subject: '#empty-view', part: '.empty-view-line', box: '#empty-view', beside: '#empty-view-info-tooltip', widths: 'as-is',
    });
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
  });

  await test.step('what needs positions is off, and says why', async () => {
    await expectPositionsUnavailable(page);
  });

  await test.step('Make a UMAP opens the row that computes an embedding, and runs nothing', async () => {
    await page.locator('#empty-view-compute').click();
    await expect(page.locator('#analysis-panel-neighbors')).toBeVisible();
    expect(await page.evaluate(() => window._cellucidCompute.queue.state().runs.length)).toBe(0);
    await expect(page.locator('#empty-view')).toBeVisible();
  });

  await test.step('its outs/ folder opens with Cell Ranger\'s projections', async () => {
    const outs = await unpacked('tenx', 'tenx', 'v3-citeseq-outs');
    const drag = await createDrag(page, { folder: { name: path.basename(outs), files: await folderPayload(outs) } });
    await dragAndDrop(page, drag);
    await expectOpened(page, 40);
    await expect(page.locator('#empty-view')).toBeHidden();
    await expect(page.locator('#glcanvas')).toHaveAttribute('aria-label', 'Single-cell embedding plot');
    expect(await page.evaluate(() => window._cellucidState.getDataMapping().modality)).toBe('Gene Expression');
    await openGenesSection(page);
    await expect(page.locator('#data-mapping-modality option')).toHaveText(['Gene Expression · 30 features', 'Antibody Capture · 6 features']);
    await expectPositionsOn(page);
  });
  expect(errors).toEqual([]);
});

test('on the empty view, coloring, filtering and highlighting by category work as on any view, by pointer and by keyboard', async ({ page, browserName }, testInfo) => {
  const errors = collectBrowserErrors(page);
  await openStart(page);
  await chooseFiles(page.locator('#user-data-file-input'), await unpacked('loom', 'loompy-3.0.8', 'no-embedding.loom'));
  await expectOpened(page, 48);
  await expectEmptyView(page, testInfo, 'empty-view-loom');
  const field = { source: 'obs', key: 'ClusterName' };
  const counts = await page.evaluate(async field => {
    const actions = window._cellucidActions;
    // A categorical field colored builds no centroid on a view with no layout.
    await actions.dispatch('color.by', { field });
    await actions.dispatch('filter.category.visibility', { field, categories: ['c1'], visible: false });
    await actions.dispatch('highlight.category', { field, categories: ['c2'] });
    const state = window._cellucidState;
    return {
      shown: state.filteredCount.shown,
      total: state.filteredCount.total,
      highlighted: state.getHighlightedCellCount(),
      centroids: state.centroidPositions,
    };
  }, field);
  const truth = { c0: 0, c1: 0, c2: 0, c3: 0 };
  for (const label of await page.evaluate(() => {
    const state = window._cellucidState;
    const cluster = state.obsData.fields.find(each => each.key === 'ClusterName');
    return [...cluster.codes].map(code => cluster.categories[code]);
  })) truth[label]++;
  expect(counts).toEqual({ shown: 48 - truth.c1, total: 48, highlighted: truth.c2, centroids: null });
  // The legend lists the field's categories, the hidden one marked so.
  await expect(page.locator('#legend')).toContainText('c0');
  await expect(page.locator('#legend')).toContainText('c3');
  // Still nothing drawn.
  expect((await frameIsBackground(page)).other).toBe(0);

  await test.step('a session saved on the empty view is told by the cells\' names, and loads back', async () => {
    const downloadPromise = page.waitForEvent('download');
    await clickSaveSession(page);
    const sessionPath = testInfo.outputPath('empty-view.cellucid-session');
    await (await downloadPromise).saveAs(sessionPath);
    const { cellOrder } = (await sessionManifest(await readFile(sessionPath))).datasetFingerprint;
    expect(cellOrder).toEqual({ embedding: null, dimension: null, digest: expect.stringMatching(/^[0-9a-f]{16}$/) });
    // Shown again: the filter put back and the session loaded over it.
    await page.evaluate(field => window._cellucidActions.dispatch('filter.category.visibility', { field, categories: ['c1'], visible: true }), field);
    await expect.poll(() => page.evaluate(() => window._cellucidState.filteredCount.shown)).toBe(48);
    const chooserPromise = page.waitForEvent('filechooser');
    await clickLoadSession(page);
    await (await chooserPromise).setFiles(sessionPath);
    await expect.poll(() => page.evaluate(() => window._cellucidState.filteredCount.shown)).toBe(48 - truth.c1);
    await expect(page.locator('#notification-center .notification[data-type="error"]')).toHaveCount(0);
    expect(await page.evaluate(() => window._cellucidViewer.hasLayout('live'))).toBe(false);
  });

  await test.step('by keyboard alone: Tab reaches Make a UMAP, and Enter opens its row', async () => {
    await page.locator('#glcanvas').focus();
    let reached = false;
    for (let presses = 0; presses < 40 && !reached; presses++) {
      await page.keyboard.press(tabKey(browserName));
      reached = await page.evaluate(() => document.activeElement?.id === 'empty-view-compute');
    }
    expect(reached).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.locator('#analysis-panel-neighbors')).toBeVisible();
    await page.locator('#empty-view-info-btn').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#empty-view-info-tooltip')).toBeVisible();
    await expect(page.locator('#empty-view-notes')).toHaveText(embeddingHintOf({ format: 'loom' }));
    await page.keyboard.press('Escape');
  });

  await test.step('at phone width the line stays one line', async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    // On a phone the panel is a sheet over the plot, closed until it is opened: its bar waits at the foot.
    await expect(page.locator('#phone-sheet-bar')).toBeVisible();
    await expect(page.locator('#empty-view')).toBeVisible();
    await lookAt(page, testInfo, 'empty-view-phone', {
      subject: '#empty-view', part: '.empty-view-line', box: '#empty-view',
      oneLine: '.empty-view-line', oneRow: '.empty-view-line', controls: '.empty-view-line button', widths: 'as-is',
    });
  });
  expect(errors).toEqual([]);
});

test('a file whose coordinates are a table offers them on the empty view: one press draws them, by keyboard alone, and Undo empties it again', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const cells = 60;
  const axis = turn => Float32Array.from({ length: cells }, (_, cell) => (turn === 0 ? cell % 10 : Math.floor(cell / 10)));
  const stored = obsm => ({ name: 'tissue.zarr.zip', mimeType: 'application/zip', buffer: anndataZarrZip({ cells, genes: ['g0', 'g1'], obsm }) });
  const line = {
    subject: '#empty-view', part: '.empty-view-line', box: '#empty-view',
    oneLine: '.empty-view-line', oneRow: '.empty-view-line', controls: '.empty-view-line button',
  };
  await openStart(page);
  await chooseFiles(page.locator('#user-data-file-input'), stored({ coords: { table: { x: axis(0), y: axis(1) } } }));
  await expectOpened(page, cells);
  const show = page.locator('#empty-view-show');
  await expect(page.locator('#empty-view-text')).toHaveText(NO_EMBEDDING_ON);
  await expect(show).toHaveText(showStored('coords'));
  await expect(page.locator('#empty-view-compute')).toHaveText(MAKE_ONE);
  await lookAt(page, testInfo, 'empty-view-stored', line);

  await show.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#empty-view')).toBeHidden();
  await expect(page.locator('#glcanvas')).toBeFocused();
  await expectPositionsOn(page);
  expect(await page.evaluate(() => window._cellucidState.getDataMapping().embeddings)).toEqual({
    enabled: [{ key: 'coords', columns: [0, 1] }],
    defaults: { '1d': null, '2d': { key: 'coords', columns: [0, 1] }, '3d': null },
  });
  await expect.poll(async () => (await frameIsBackground(page)).other).toBeGreaterThan(0);

  // The press's step is there to undo once it is recorded, after the plot shows it.
  await whenRecorded(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(show).toBeVisible();
  await expect(show).toHaveText(showStored('coords'));
  expect(await page.evaluate(() => window._cellucidViewer.hasLayout('live'))).toBe(false);

  await test.step('a long name gives way on a phone, and nothing else does', async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(page.locator('#phone-sheet-bar')).toBeVisible();
    // The line's room grows as the sidebar slides away.
    await expect.poll(() => show.locator('span').evaluate(words => words.scrollWidth <= words.clientWidth), 'the offer is whole').toBe(true);
    await lookAt(page, testInfo, 'empty-view-stored-phone', { ...line, widths: 'as-is' });
    await page.locator('#phone-sheet-bar').click();
    await chooseFiles(page.locator('#user-data-file-input'), stored({ registered_to_the_reference_tissue: { table: { x: axis(0), y: axis(1) } } }));
    await expect(show).toHaveAttribute('title', /registered_to_the_reference_tissue/);
    if (await page.locator('#sidebar-toggle').isVisible()) await page.locator('#sidebar-toggle').click();
    await expect(page.locator('#phone-sheet-bar')).toBeVisible();
    await lookAt(page, testInfo, 'empty-view-stored-long', { ...line, widths: 'as-is' });
  });
  expect(errors).toEqual([]);
});

test('a 10x .h5 linked at startup opens to the empty view, saying it was opened from a link; Compute one pressed before the analysis tools are here opens its row once they are', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  const url = `${SAMPLE_ORIGIN}/formats/filtered_feature_bc_matrix.h5`;
  const tools = '**/assets/js/app/analysis/comparison-module.js?v=*';
  const held = [];
  await page.route(tools, route => { held.push(route); });
  const bytes = await readFile(await unpacked('tenx', 'tenx', 'v3-gex.h5'));
  await page.route(url, route => fulfillFile(route, bytes));
  await page.goto(`/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&data=${encodeURIComponent(url)}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
  await expect(page.locator('.opening-overlay[data-state="failed"]')).toHaveCount(0);
  await expectEmptyView(page, testInfo, 'empty-view-link');
  await page.locator('#empty-view-info-btn').click();
  // From a link, which brings one file and no folder: the outs/ folder is downloaded first.
  await expect(page.locator('#empty-view-notes')).toBeVisible();
  await expect(page.locator('#empty-view-notes')).toHaveText(embeddingHintOf({ format: 'tenx-h5', fromLink: true }));
  await page.keyboard.press('Escape');

  await expect.poll(() => held.length).toBeGreaterThan(0);
  await page.locator('#empty-view-compute').click();
  await expect(page.locator('#analysis-panel-neighbors')).toHaveCount(0);
  await page.unroute(tools);
  await Promise.all(held.splice(0).map(route => route.fallback()));
  await expect(page.locator('#analysis-panel-neighbors')).toBeVisible();
  expect(errors).toEqual([]);
});
