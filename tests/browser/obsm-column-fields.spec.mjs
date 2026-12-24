/**
 * The columns of an `obsm` element are fields of the cells (`X_pca[3]`,
 * `X_diffmap[1]`), in the real page, on the Pancreas sample (3,696 cells,
 * its stored 50-component `X_pca` and neighbor graph):
 *
 * - the Numeric fields menu lists each element's columns under one heading,
 *   after the columns of obs; a person colors by one there, and its legend,
 *   a range filter of it and a highlight made from a range follow, as for
 *   any column; Rename and Delete stay off for it, and an agent asked to
 *   rename or delete it is refused in one sentence; Duplicate makes a field
 *   of one's own;
 * - a diffusion map computed by an agent brings its columns; colored by one,
 *   a diffusion map of ten components computed under its key takes the last
 *   five of fifteen with it and the view stays colored by the column of the
 *   same name; undo brings the fifteen back;
 * - a session saved with the view colored by the computed column and a range
 *   filter of the stored one asks the dataset for the stored column alone,
 *   and opens in another browser colored and filtered as it was saved;
 * - a person's own field that holds the name of a column a diffusion map
 *   brings keeps the name: that column is not listed, and the Color by (i)
 *   names it first, with why;
 * - on a synthetic dataset, the columns of obs whose name starts with "_"
 *   (what a tool keeps for itself: scvi-tools' `_scvi_batch`) come after
 *   the other columns of obs, before the headings, in both menus.
 */
import { readFile } from 'node:fs/promises';

import { closeContextWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { act } from './helpers/compute-rows.mjs';
import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { serveDatasets, skipWithoutSample, stopServing } from './helpers/datasets-host.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { clickLoadSession, clickSaveSession } from './helpers/session-buttons.mjs';
import { sessionManifest } from './helpers/session-files.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { appUrl } from './helpers/origins.mjs';
import { lookAt } from './helpers/walk.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';

const CELLS = 3696;
const NAME = 'Pancreatic endocrinogenesis (scVelo)';

skipWithoutSample(test, 'pancreas');

/** Pancreas from the datasets' catalog, served from this machine, at rest with its panels open. */
async function openPancreas(page, catalog) {
  await openSessionSectionsOnLoad(page);
  await page.goto(`/?sampleCatalog=${encodeURIComponent(catalog)}&dataset=pancreas&acceptance=obsm-column-fields`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText(NAME, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(CELLS);
  await waitForHistory(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await openCollapsedPanels(page);
}

const settled = async page => {
  await whenActionsDone(page);
  await waitForPageAtRest(page);
};

/** The menu's headings, each with the options under it; the options under none as `''`. */
const menuOf = (page, id) => page.locator(`#${id}`).evaluate(select => {
  const out = {};
  for (const node of select.children) {
    if (node.tagName === 'OPTGROUP') out[node.label] = [...node.children].map(option => option.textContent);
    else (out[''] ??= []).push(node.textContent);
  }
  return out;
});

/** The field the focused view is colored by, with what its values are. */
const coloredBy = page => page.evaluate(() => {
  const field = window._cellucidState.getActiveField();
  if (field === null) return null;
  const values = Array.from(field.values ?? [], Number).filter(Number.isFinite);
  return { key: field.key, kind: field.kind, obsm: field.obsm ?? null, n: field.values?.length ?? 0, finite: values.length, spread: Math.max(...values) - Math.min(...values) };
});

/** How many cells the focused view shows. */
const shownCells = page => page.evaluate(() => {
  const visible = window._cellucidState.categoryTransparency;
  let n = 0;
  for (let cell = 0; cell < visible.length; cell++) if (visible[cell] > 0) n++;
  return n;
});

/** The Color by rows, the legend and the filters, held to the rule and pictured from the Color by rows (`walk.mjs`). */
const lookAtFields = (page, testInfo, name) => lookAt(page, testInfo, name, {
  subject: '#coloring-filtering-section', part: '#color-by-controls',
  oneLine: '#legend .section-title', oneRow: '.field-selector-row',
});

test('a person colors by a column of a stored obsm array, its legend, filter and highlight follow, and it is read, never renamed or deleted', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const server = await serveDatasets();
  try {
    await openPancreas(page, `http://127.0.0.1:${server.address().port}/`);
    const menu = await menuOf(page, 'continuous-field');
    expect(menu["obsm['X_pca']"]).toEqual(Array.from({ length: 50 }, (_, column) => `X_pca[${column}]`));
    // The columns of obs come first, under no heading; no column of obs is among the headings.
    expect(menu['']).toEqual(expect.arrayContaining(['None', 'G2M_score', 'S_score', 'total_counts']));
    expect(Object.keys(menu).filter(heading => heading !== '').every(heading => heading.startsWith('obsm['))).toBe(true);

    // Chosen in the menu, as a person chooses a field.
    await page.locator('#continuous-field').selectOption({ label: 'X_pca[3]' });
    await settled(page);
    const pc = await coloredBy(page);
    expect(pc).toMatchObject({ key: 'X_pca[3]', kind: 'continuous', obsm: { key: 'X_pca', column: 3 }, n: CELLS, finite: CELLS });
    expect(pc.spread).toBeGreaterThan(0);
    await expect(page.locator('#legend .colorbar-gradient')).toBeVisible();
    await expect(page.locator('#rename-continuous-field')).toBeDisabled();
    await expect(page.locator('#delete-continuous-field')).toBeDisabled();
    await expect(page.locator('#new-field-from-continuous')).toBeEnabled();
    await lookAtFields(page, testInfo, 'colored-by-pc');

    // An agent: renaming and deleting it are refused, and nothing changes.
    const field = { source: 'obs', key: 'X_pca[3]' };
    expect(await act(page, 'field.rename', { field, name: 'PC4' })).toEqual({ refused: 'field-obsm-column' });
    expect(await act(page, 'field.delete', { field })).toEqual({ refused: 'field-obsm-column' });
    expect((await coloredBy(page)).key).toBe('X_pca[3]');

    // A range filter of it hides the cells outside, and Active filters names it.
    const { min, max } = await page.evaluate(() => {
      const values = Array.from(window._cellucidState.getActiveField().values).sort((a, b) => a - b);
      return { min: values[Math.floor(values.length / 4)], max: values[Math.floor((3 * values.length) / 4)] };
    });
    await act(page, 'filter.continuous.range', { field, min, max });
    await settled(page);
    const kept = await shownCells(page);
    expect(kept).toBeGreaterThan(CELLS / 3);
    expect(kept).toBeLessThan(CELLS);
    await expect(page.locator('#active-filters-container')).toContainText('X_pca[3]');
    await lookAtFields(page, testInfo, 'filtered-by-pc');

    // A highlight made from a range of it holds the cells in the range.
    const highlighted = await act(page, 'highlight.range', { field, min, max });
    expect(highlighted.cells).toBe(kept);

    // Duplicated: a field of one's own, which is renamed as any.
    const copy = await act(page, 'field.duplicate', { field });
    expect(copy.name).toBe('X_pca[3] (copy)');
    expect(await act(page, 'field.rename', { field: { source: 'obs', key: copy.name }, name: 'PC4 mine' })).toEqual({ name: 'PC4 mine' });
    await settled(page);
  } finally {
    await stopServing(server);
  }
});

test('a computed diffusion map brings its columns as fields; one of fewer components under its key takes the last ones with it, and a session saved colored by one opens elsewhere as it was', async ({ page, browser }, testInfo) => {
  test.setTimeout(300_000);
  const server = await serveDatasets();
  const catalog = `http://127.0.0.1:${server.address().port}/`;
  try {
    await openPancreas(page, catalog);
    const columns = count => Array.from({ length: count }, (_, column) => `X_diffmap[${column}]`);

    // Fifteen components from the stored graph: fifteen fields under the element's heading.
    await act(page, 'compute.diffmap', { n_comps: 15 });
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    await settled(page);
    expect((await menuOf(page, 'continuous-field'))["obsm['X_diffmap']"]).toEqual(columns(15));

    // An agent colors by component 1, and component 14 is read too.
    expect(await act(page, 'color.by', { field: { source: 'obs', key: 'X_diffmap[1]' } })).not.toHaveProperty('refused');
    await settled(page);
    const first = await coloredBy(page);
    expect(first).toMatchObject({ key: 'X_diffmap[1]', obsm: { key: 'X_diffmap', column: 1 }, n: CELLS });
    expect(first.spread).toBeGreaterThan(0);
    await lookAtFields(page, testInfo, 'colored-by-diffusion-component');

    // Ten components under the key: the last five leave, the view stays colored by component 1 (of the new map).
    await act(page, 'compute.diffmap', { n_comps: 10 });
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    await settled(page);
    expect((await menuOf(page, 'continuous-field'))["obsm['X_diffmap']"]).toEqual(columns(10));
    expect((await coloredBy(page)).key).toBe('X_diffmap[1]');
    // Undone: the fifteen are back.
    await act(page, 'history.undo');
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    await settled(page);
    expect((await menuOf(page, 'continuous-field'))["obsm['X_diffmap']"]).toEqual(columns(15));
    expect((await coloredBy(page)).key).toBe('X_diffmap[1]');

    // A range filter of a stored column beside it (its middle half), and the session saved.
    const values = await page.evaluate(() => Array.from(window._cellucidState.getActiveField().values));
    const pc = { source: 'obs', key: 'X_pca[0]' };
    await act(page, 'color.by', { field: pc });
    await settled(page);
    const { min, max } = await page.evaluate(() => {
      const sorted = Array.from(window._cellucidState.getActiveField().values).sort((a, b) => a - b);
      return { min: sorted[Math.floor(sorted.length / 4)], max: sorted[Math.floor((3 * sorted.length) / 4)] };
    });
    await act(page, 'filter.continuous.range', { field: pc, min, max });
    await act(page, 'color.by', { field: { source: 'obs', key: 'X_diffmap[1]' } });
    await settled(page);
    const kept = await shownCells(page);
    expect(kept).toBeLessThan(CELLS);
    const downloadPromise = page.waitForEvent('download');
    await clickSaveSession(page);
    const bytes = await readFile(await (await downloadPromise).path());
    // The dataset is asked for the stored column; the computed one is the session's own.
    expect((await sessionManifest(bytes)).requires).toEqual({ obs: ['X_pca[0]'], var: [] });

    // Another browser, where nothing was computed: the session opens colored by the component and filtered.
    const context = await browser.newContext();
    try {
      const other = await context.newPage();
      await openPancreas(other, catalog);
      expect((await menuOf(other, 'continuous-field'))["obsm['X_diffmap']"]).toBeUndefined();
      const chooserPromise = other.waitForEvent('filechooser');
      await clickLoadSession(other);
      await (await chooserPromise).setFiles({ name: 'diffusion.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
      await expect.poll(() => other.evaluate(() => window._cellucidState.getActiveField()?.key ?? null), { timeout: 120_000 }).toBe('X_diffmap[1]');
      await other.evaluate(() => window._cellucidCompute.queue.whenIdle());
      await other.waitForFunction(n => window._cellucidState.getActiveField()?.values?.length === n, CELLS);
      await settled(other);
      expect(await other.evaluate(() => Array.from(window._cellucidState.getActiveField().values))).toEqual(values);
      expect(await shownCells(other)).toBe(kept);
      expect((await menuOf(other, 'continuous-field'))["obsm['X_diffmap']"]).toEqual(columns(15));
    } finally {
      await closeContextWithApplicationRetirement(context);
    }
  } finally {
    await stopServing(server);
  }
});

test('a person\'s field named as a column a computed element brings keeps its name: the column is not listed, and the Color by (i) names it with why', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const server = await serveDatasets();
  try {
    await openPancreas(page, `http://127.0.0.1:${server.address().port}/`);
    const note = page.locator('#color-by-unlisted');
    const info = page.locator('#color-by-info-btn');
    // Every column of the stored elements is listed: the (i) has no such line.
    await info.click();
    await expect(page.locator('#color-by-info-tooltip')).toBeVisible();
    await expect(note).toBeHidden();
    await page.keyboard.press('Escape');

    // The person's copy of a column, renamed to the name a diffusion map's third column will have.
    const copy = await act(page, 'field.duplicate', { field: { source: 'obs', key: 'total_counts' } });
    expect(await act(page, 'field.rename', { field: { source: 'obs', key: copy.name }, name: 'X_diffmap[2]' })).toEqual({ name: 'X_diffmap[2]' });
    await act(page, 'compute.diffmap', { n_comps: 5 });
    await page.evaluate(() => window._cellucidCompute.queue.whenIdle());
    await settled(page);
    // The menu lists the other columns under the element; the person's field keeps the name, among the columns of obs.
    const menu = await menuOf(page, 'continuous-field');
    expect(menu["obsm['X_diffmap']"]).toEqual(['X_diffmap[0]', 'X_diffmap[1]', 'X_diffmap[3]', 'X_diffmap[4]']);
    expect(menu['']).toContain('X_diffmap[2]');
    // The (i) names the column not listed, first under its title.
    await info.click();
    await expect(note).toBeVisible();
    await expect(note).toContainText("obsm['X_diffmap'] column 2");
    await expect(note).toContainText('X_diffmap[2]');
    await lookAt(page, testInfo, 'color-by-unlisted', { subject: '#coloring-filtering-section', part: '#color-by-info-tooltip' });
    await page.keyboard.press('Escape');
  } finally {
    await stopServing(server);
  }
});

test('the columns of obs whose name starts with "_" come after the other columns of obs, before the headings of obsm, in both menus', async ({ page }, testInfo) => {
  const root = appUrl('/tests/browser/fixtures/generated-field-order/');
  const cells = 40;
  const values = f => Float32Array.from({ length: cells }, (_, cell) => f(cell));
  const codes = Int8Array.from({ length: cells }, (_, cell) => cell % 2);
  // As scvi-tools writes them: its bookkeeping columns among the others, in the file's order.
  await serveSyntheticCatalog(page, root, {
    id: 'field-order',
    name: 'Field order fixture',
    cells,
    obs: {
      _scvi_batch: values(cell => cell % 2),
      cell_type: { categories: ['alpha', 'beta'], codes },
      _scvi_labels: { categories: ['0', '1'], codes },
      n_genes: values(cell => 100 + cell),
      total_counts: values(cell => 1000 + 3 * cell),
    },
    obsm: {
      X_umap: { data: Float32Array.from({ length: cells * 2 }, (_, i) => Math.sin(i) * 5), columns: 2 },
      X_scvi: { data: Float32Array.from({ length: cells * 3 }, (_, i) => Math.cos(i)), columns: 3 },
    },
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(root)}&dataset=field-order`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Field order fixture');
  await settled(page);
  await openCollapsedPanels(page);
  // Each menu's options in order, a heading as `[label]` before its options.
  const sequence = id => page.locator(`#${id}`).evaluate(select => [...select.children].flatMap(node => (node.tagName === 'OPTGROUP'
    ? [`[${node.label}]`, ...[...node.children].map(option => option.textContent)]
    : [node.textContent])));
  const continuous = await sequence('continuous-field');
  expect(continuous.slice(0, 4)).toEqual(['None', 'n_genes', 'total_counts', '_scvi_batch']);
  // After them only headings, each with its element's columns.
  const under = heading => {
    const rest = continuous.slice(continuous.indexOf(`[${heading}]`) + 1);
    const next = rest.findIndex(entry => entry.startsWith('['));
    return next === -1 ? rest : rest.slice(0, next);
  };
  expect(under("obsm['X_scvi']")).toEqual(['X_scvi[0]', 'X_scvi[1]', 'X_scvi[2]']);
  expect(continuous[4].startsWith('[')).toBe(true);
  expect(continuous.slice(4).every(entry => entry.startsWith('[') || /^X_(scvi|umap)\[\d\]$/.test(entry))).toBe(true);
  expect(await sequence('categorical-field')).toEqual(['None', 'cell_type', '_scvi_labels']);
  await lookAtFields(page, testInfo, 'field-order');
});
