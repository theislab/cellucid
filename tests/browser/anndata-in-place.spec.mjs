/**
 * "Save AnnData with this state…" into the Zarr folder the dataset was
 * opened from (`app/history/anndata-copy-save.js`, its in-place mode), as a
 * person walks it:
 *
 * - **Chromium**: Pancreas's folder (Zarr v2, consolidated) written into the
 *   origin-private file system and opened with Open… › Folder…, whose picker
 *   hands the page that folder's handle, as a local folder's (a real
 *   folder's read-write permission cannot be granted under automation; the
 *   browser's question is answered here, and the step itself is a contract
 *   test, `tests/history-anndata-copy-save.test.mjs`). A category of the
 *   folder's own `clusters` renamed, a column pushed, cells highlighted;
 *   Save: the dialog offers the folder, its question lists what it adds and
 *   what it leaves to a copy; Save into the folder asks leave to write inside
 *   that click; the folder then holds the new columns, each marked, its own
 *   `clusters` as it was, and opens with the app's opener as anndata reads
 *   it. A second save replaces only what the first wrote. A reload offers
 *   the folder back by its kept handle, and reopens it with the columns now
 *   its own. Another tab that opens a copy of the folder (the same dataset)
 *   leaves this tab's save writing into the folder this tab read.
 * - **Every engine**: Pancreas opened by its link: the folder's choice is
 *   disabled with one line saying why (Firefox and Safari: the browser;
 *   Chromium: a link is no folder of this computer), and the copy is saved.
 *
 * And what a save wrote is shown again though Pancreas's launch defaults
 * name its own columns (`obsKeys`): clustered by Compute and saved as a copy
 * (every engine) or into its folder (Chromium), the clustering stays listed,
 * opens again beside the columns the launch names, and colors the cells.
 *
 * The folder is removed from the private file system after each test.
 */
import path from 'node:path';

import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { DATASETS, SAMPLES, skipWithoutSample } from './helpers/datasets-host.mjs';
import { openPancreas } from './helpers/pancreas-sample.mjs';
import { openStarted } from './helpers/dataset-loading.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { takeSteps } from './helpers/state-history.mjs';
import { chooseCategoricalField, waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { act, move } from './helpers/computed.mjs';
import { saveAnnDataCopy } from './helpers/anndata-copy-file.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { chooseSave, openFolder, saveIntoFolder } from './helpers/private-folder.mjs';
import { answerFolderPicker, removeFolder, writeFolder } from './helpers/private-folder-page.mjs';

skipWithoutSample(test, 'pancreas');

// Chromium opens the folder from the private file system of a window that keeps it on the disk, as a folder of this
// computer lasts (`helpers/test.mjs` `persistentStorage`): a Chromium test context's own loses its files after ten
// minutes in which nothing uses it.
test.use({ persistentStorage: async ({ browserName }, use) => use(browserName === 'chromium') });

const FOLDER = SAMPLES.pancreas;
const NAME = 'Pancreatic endocrinogenesis (scVelo)';
const CELLS = 3696;
const BROWSER_LINE = 'Needs Chrome or Edge.';
const LINK_LINE = 'Only a Zarr folder opened from this computer.';
const PICKED = 'cellucid_highlight__QC__Picked';

/** What the folder in the private file system holds now, read with the app's opener as a picked folder is read. */
function readFolder(page, folder = FOLDER) {
  return page.evaluate(async folder => {
    const { readFolderHandle } = await import('/assets/js/data/local-folder.js');
    const { openDatasetStore } = await import('/assets/js/data/anndata/open.js');
    const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const listed = await readFolderHandle(handle);
    // By path below the folder, as a picked folder's files are read.
    const files = new Map(listed.map(file => [file.webkitRelativePath.split('/').slice(1).join('/'), file]));
    const { root } = await openDatasetStore({ source: { files, rootName: folder } }, { decodedChunkCacheBytes: 16 * 1024 * 1024 });
    const obs = root.get('obs');
    // A column the folder holds (null when none), with its mark and its largest value.
    const column = async name => {
      const node = obs.get(name) ?? null;
      if (node === null) return null;
      // Its largest value: the rows are the folder's own order, which a priority-ordered store keeps.
      return { mark: node.attrs['cellucid-in-place'] ?? null, largest: node.shape === undefined ? null : Math.max(...await node.read()) };
    };
    const cellucid = root.get('uns/cellucid');
    const text = async key => {
      const node = cellucid?.get(key) ?? null;
      if (node === null) return null;
      const value = await node.read();
      return typeof value === 'string' ? value : Array.from(value)[0];
    };
    const clusters = obs.get('clusters');
    return {
      order: obs.attrs['column-order'],
      pushed: await column('pushed_score'),
      picked: (await column('cellucid_highlight__QC__Picked'))?.mark ?? null,
      clusters: Array.from(await (clusters.get('categories')).read()),
      clustersMarked: clusters.attrs['cellucid-in-place'] ?? null,
      inPlace: JSON.parse(await text('in_place')),
      journal: files.has('.cellucid-in-place.json'),
      obsKeys: obs.keys(),
    };
  }, folder);
}

/** A walk's picture, kept with the run's output (`<name>.png` in the test's output folder). */
async function picture(page, locator, testInfo, name) {
  const at = testInfo.outputPath(`${name}.png`);
  await locator.screenshot({ path: at });
  await testInfo.attach(name, { path: at, contentType: 'image/png' });
}

test.afterEach(async ({ page }) => {
  await removeFolder(page, FOLDER);
});

/**
 * Pancreas opened from its folder in the private file system, with a category of its own renamed, a column pushed and
 * cells highlighted; `beforeOpen` runs once the folder is written, before it opens.
 */
async function openWithState(page, { beforeOpen = async () => {} } = {}) {
  await answerFolderPicker(page, FOLDER);
  await openStarted(page);
  await writeFolder(page, path.join(DATASETS, FOLDER), FOLDER);
  await beforeOpen();
  await openFolder(page, { name: NAME, cells: CELLS });
  const clusters = await page.evaluate(async () => {
    const state = window._cellucidState;
    const index = state.obsData.fields.findIndex(field => field?.key === 'clusters');
    const field = await state.ensureFieldLoaded(index, { silent: true });
    return field.categories.map(String);
  });
  await takeSteps(page, [
    ['category.rename', { field: { source: 'obs', key: 'clusters' }, category: clusters[0], name: 'Renamed here' }],
    ['field.push', pushedScore(8), { origin: 'host', host: 'python' }],
    ['highlight.cells', { cells: Array.from({ length: 40 }, (_, i) => 3 * i), label: 'Picked', page: 'QC' }],
  ]);
  return clusters;
}

/** A column pushed by a notebook: each cell's position divided by `by`. */
function pushedScore(by) {
  return { key: 'pushed_score', kind: 'continuous', categories: null, n_obs: CELLS, cells: null, values: Array.from({ length: CELLS }, (_, cell) => cell / by) };
}

test('a save into the folder: asked where and what it does, leave to write in that click, written beside the folder\'s own, reopened by its kept handle', async ({ page, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'Only Chromium writes into a folder of this computer: the other engines say so (the last test)');
  test.setTimeout(240_000);
  const clusters = await openWithState(page);

  // Where: the folder offered and chosen, the copy beside it.
  const where = await chooseSave(page);
  await expect(where.getByRole('radio', { name: `Into the folder ${FOLDER}` })).toBeChecked();
  await expect(where.getByRole('radio', { name: 'As a new file (.zarr.zip)' })).toBeEnabled();
  await expect(where.locator('.save-anndata-choice-line').first()).toHaveAttribute('data-state', 'offered');
  await picture(page, where, testInfo, 'where-chromium');
  await where.getByRole('button', { name: 'Save', exact: true }).click();

  // What it does: one line a group, the names behind a click; nothing asked of the browser yet.
  const question = page.locator('dialog.save-anndata-dialog[open]');
  await expect(question.locator('.confirm-dialog-title')).toHaveText(`Save into ${FOLDER}?`);
  const adds = question.locator('.save-anndata-group[data-group="adds"]');
  await expect(adds).toHaveCount(1);
  await adds.locator('summary').click();
  await expect(adds.getByRole('listitem').filter({ hasText: 'obs/pushed_score' })).toHaveCount(1);
  await expect(adds.getByRole('listitem').filter({ hasText: `obs/${PICKED}` })).toHaveCount(1);
  const copyOnly = question.locator('.save-anndata-group[data-group="copy-only"]');
  await expect(copyOnly).toHaveCount(1);
  await copyOnly.locator('summary').click();
  await expect(copyOnly.getByRole('listitem')).toHaveText([`renaming ${clusters[0]} to Renamed here in clusters`]);
  await picture(page, question, testInfo, 'into-folder-chromium');
  expect(await page.evaluate(() => window.__folderAsked)).toEqual([]);
  await question.getByRole('button', { name: 'Save into the folder' }).click();
  await expect(page.locator('.notification', { hasText: /Saved into pancreas\.zarr: 2 added/ })).toHaveCount(1, { timeout: 60_000 });
  expect(await page.evaluate(() => window.__folderAsked)).toEqual([{ mode: 'readwrite', inClick: true }]);

  // The folder: its own columns as they were, the new ones after them, each marked as the record names it.
  const written = await readFolder(page);
  expect(written.order.slice(-2)).toEqual(['pushed_score', PICKED]);
  expect(written.clusters).toEqual(clusters);
  expect(written.clustersMarked).toBeNull();
  expect(written.pushed.largest).toBe((CELLS - 1) / 8);
  const recorded = new Map(written.inPlace.map(entry => [entry.key, entry.id]));
  expect(written.pushed.mark).toBe(recorded.get('obs/pushed_score'));
  expect(written.picked).toBe(recorded.get(`obs/${PICKED}`));
  expect(written.journal).toBe(false);

  // A reload offers the folder back by its kept handle: kept again as it is now, it reopens with the columns its own.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  const reopen = page.locator('#notification-center .notification').filter({ hasText: `"${FOLDER}" was open in this tab before the page was reloaded.` });
  await expect(reopen).toHaveCount(1, { timeout: 60_000 });
  await reopen.getByRole('button', { name: `Reopen ${FOLDER}` }).click();
  await expect(page.locator('#dataset-name')).toHaveText(NAME, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(CELLS);
  // The folder as the reader reopened it (its columns as a copy of it would be planned against): the columns the
  // save wrote are its own, after its others.
  const reopened = await page.evaluate(async () => {
    const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
    const manager = getDataSourceManager();
    const adapter = manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter();
    return { source: manager.getCurrentSourceType(), columns: (await adapter.readCopyTarget([])).obsColumns, interrupted: adapter.openedStore().interruptedSave };
  });
  expect(reopened).toEqual({ source: 'local-user', columns: written.order, interrupted: false });
});

test('told what only a copy saves, the person takes the copy instead: its file dialog opens in that click, the folder untouched', async ({ page, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'Only Chromium writes into a folder of this computer: elsewhere the copy is the one choice');
  test.setTimeout(240_000);
  await openWithState(page);
  // The browser's save dialog answered with a file of the private file system, recording whether the click let it open.
  await page.evaluate(() => {
    window.__copyAsked = [];
    window.showSaveFilePicker = async ({ suggestedName }) => {
      window.__copyAsked.push({ name: suggestedName, inClick: navigator.userActivation.isActive });
      return (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true });
    };
  });
  await (await chooseSave(page)).getByRole('button', { name: 'Save', exact: true }).click();
  const question = page.locator('dialog.save-anndata-dialog[open]');
  await expect(question.locator('.save-anndata-group[data-group="copy-only"]').getByRole('listitem', { includeHidden: true })).toHaveCount(1);
  const instead = question.getByRole('button', { name: 'Save a copy instead' });
  await expect(instead).toBeVisible();
  await picture(page, question, testInfo, 'copy-instead-chromium');
  try {
    await instead.click();
    await expect(page.locator('.notification', { hasText: /Saved .*\.zarr\.zip/ })).toHaveCount(1, { timeout: 60_000 });
    expect(await page.evaluate(() => window.__copyAsked)).toEqual([{ name: `${NAME} with this state.zarr.zip`, inClick: true }]);
    expect(await page.evaluate(() => window.__folderAsked)).toEqual([]);
    const folder = await readFolder(page);
    expect({ pushed: folder.pushed, picked: folder.picked, inPlace: folder.inPlace, journal: folder.journal }).toEqual({ pushed: null, picked: null, inPlace: null, journal: false });
  } finally {
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      for await (const [name] of root.entries()) if (name.endsWith('.zarr.zip')) await root.removeEntry(name);
    });
  }
});

test('a save an earlier one left, over a folder changed since, cannot be finished: the person removes its record and saves into the folder as it is', async ({ page, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', 'Only Chromium writes into a folder of this computer');
  test.setTimeout(240_000);
  // The record of a save cut short while it wrote, whose obs column list the folder no longer has.
  await openWithState(page, {
    beforeOpen: () => page.evaluate(async folder => {
      const handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
      const writable = await (await handle.getFileHandle('.cellucid-in-place.json', { create: true })).createWritable();
      await writable.write(JSON.stringify({
        cellucid: 'cellucid-in-place', version: 1, token: 't', zarr_format: 2, consolidated: true, stage: 'write',
        add: [], hide: [], listed: {}, frames: { obs: { order: ['gone'], hidden: ['gone'], shown: ['gone'] } }, rewrites: [], documents: null, records: null,
      }));
      await writable.close();
    }, FOLDER),
  });
  const where = await chooseSave(page);
  await expect(where.locator('.save-anndata-choice-line').first()).toHaveAttribute('data-state', 'interrupted');
  await where.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('dialog.save-anndata-dialog[open]').getByRole('button', { name: 'Save into the folder' }).click();
  const refused = page.locator('.notification[data-reason="INTERRUPTED_CHANGED"]');
  await expect(refused).toHaveCount(1, { timeout: 60_000 });
  const remove = refused.getByRole('button', { name: 'Remove the record' });
  await expect(remove).toBeVisible();
  await picture(page, refused, testInfo, 'remove-record-chromium');
  expect((await readFolder(page)).journal).toBe(true);
  await remove.click();
  await expect(page.locator('.notification[data-reason="record-removed"]')).toHaveCount(1);
  expect((await readFolder(page)).journal).toBe(false);
  // The folder no longer says a save into it was cut short, and a save writes into it as it is.
  await saveIntoFolder(page, FOLDER);
  await expect(page.locator('.notification', { hasText: /Saved into pancreas\.zarr: 2 added/ })).toHaveCount(1, { timeout: 60_000 });
  expect((await readFolder(page)).order.slice(-2)).toEqual(['pushed_score', PICKED]);
});

test('a save into the folder writes into the folder this tab opened, though another tab opened a copy of it since', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium writes into a folder of this computer');
  test.setTimeout(240_000);
  const COPY = 'pancreas copy.zarr';
  await openWithState(page);
  // Another tab opens a copy of the folder: the same dataset (its uns['cellucid']['id']), so the handle kept for the
  // dataset's reopen is the copy's now.
  const other = await page.context().newPage();
  try {
    await answerFolderPicker(other, COPY);
    await openStarted(other);
    await writeFolder(other, path.join(DATASETS, FOLDER), COPY);
    await openFolder(other, { name: NAME, cells: CELLS });
    await expect.poll(() => other.evaluate(async () => {
      const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
      const { keptLocalFile } = await import('/assets/js/app/library/local-file-handles.js');
      return (await keptLocalFile(getDataSourceManager().getCurrentDatasetId()))?.name ?? null;
    })).toBe(COPY);
  } finally {
    await closePageWithApplicationRetirement(other);
  }
  try {
    // This tab's save asks about, and writes into, the folder this tab read.
    await saveIntoFolder(page, FOLDER);
    await expect(page.locator('.notification', { hasText: /Saved into pancreas\.zarr: 2 added/ })).toHaveCount(1, { timeout: 60_000 });
    const written = await readFolder(page);
    expect(written.order.slice(-2)).toEqual(['pushed_score', PICKED]);
    const copy = await readFolder(page, COPY);
    expect({ pushed: copy.pushed, picked: copy.picked, inPlace: copy.inPlace, journal: copy.journal }).toEqual({ pushed: null, picked: null, inPlace: null, journal: false });
  } finally {
    await removeFolder(page, COPY);
  }
});

test('a second save into the folder replaces only what the first wrote', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium writes into a folder of this computer');
  test.setTimeout(240_000);
  const clusters = await openWithState(page);
  await saveIntoFolder(page, FOLDER);
  await expect(page.locator('.notification', { hasText: /Saved into pancreas\.zarr: 2 added/ })).toHaveCount(1, { timeout: 60_000 });
  const first = await readFolder(page);
  // The column pushed again: the element the first save wrote is replaced; nothing else it holds is written.
  await takeSteps(page, [['field.push', pushedScore(2), { origin: 'host', host: 'python' }]]);
  await saveIntoFolder(page, FOLDER, {
    inspect: async question => {
      const replaces = question.locator('.save-anndata-group[data-group="replaces"]');
      await replaces.locator('summary').click();
      await expect(replaces.getByRole('listitem')).toHaveText(['obs/pushed_score']);
      await expect(question.locator('.save-anndata-group[data-group="adds"]')).toHaveCount(0);
    },
  });
  await expect(page.locator('.notification', { hasText: /Saved into pancreas\.zarr: 1 replaced/ })).toHaveCount(1, { timeout: 60_000 });
  const second = await readFolder(page);
  expect(second.pushed.largest).toBe((CELLS - 1) / 2);
  expect(second.order).toEqual(first.order);
  expect(second.picked).toBe(first.picked);
  expect(second.clusters).toEqual(clusters);
  expect(second.journal).toBe(false);
});

test('where a save into the folder cannot be, the dialog says why in one line and the copy is saved', async ({ page, browserName }, testInfo) => {
  test.setTimeout(180_000);
  const server = await openPancreas(page, 'anndata-in-place', CELLS);
  try {
    const where = await chooseSave(page);
    const folder = where.getByRole('radio', { name: 'Into the folder' });
    await expect(folder).toBeDisabled();
    await expect(where.getByRole('radio', { name: 'As a new file (.zarr.zip)' })).toBeChecked();
    await expect(where.locator('.save-anndata-choice-line').first()).toHaveText(browserName === 'chromium' ? LINK_LINE : BROWSER_LINE);
    await picture(page, where, testInfo, `not-offered-${browserName}`);
    // Its (i): what a save into the folder writes, and why only Chrome and Edge can.
    const tip = where.getByRole('button', { name: 'About saving AnnData with this state' });
    await tip.click();
    const said = page.locator('.info-tooltip:visible', { hasText: 'Only Chrome and Edge can write into a folder on this computer' });
    await expect(said).toHaveCount(1);
    await picture(page, page.locator('body'), testInfo, `tip-${browserName}`);
    // Escape closes the tip, not the dialog under it.
    await page.keyboard.press('Escape');
    await expect(said).toHaveCount(0);
    await expect(where).toBeVisible();
    // The copy: a file the person names where the browser has the save dialog, else a download.
    const named = await page.evaluate(() => typeof window.showSaveFilePicker === 'function');
    if (named) {
      await page.evaluate(() => {
        window.showSaveFilePicker = async ({ suggestedName }) => (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true });
      });
    }
    const downloaded = named ? null : page.waitForEvent('download');
    await where.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.notification', { hasText: /Saved .*\.zarr\.zip/ })).toHaveCount(1, { timeout: 60_000 });
    if (named) {
      await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        for await (const [name] of root.entries()) if (name.endsWith('.zarr.zip')) await root.removeEntry(name);
      });
    } else {
      expect((await downloaded).suggestedFilename()).toMatch(/\.zarr\.zip$/);
    }
  } finally {
    await server.close();
  }
});

/** Leiden on Pancreas's graph, as Compute runs it: the clustering's key and its categories. */
async function clustered(page) {
  const outcome = await act(page, 'compute.leiden', {});
  expect(outcome.refused, outcome.refused).toBeUndefined();
  expect(outcome.arrays[0]).toEqual({ slot: 'obs', key: 'leiden' });
  await whenActionsDone(page);
  return page.evaluate(async () => {
    const state = window._cellucidState;
    const index = state.obsData.fields.findIndex(field => field?.key === 'leiden');
    return (await state.ensureFieldLoaded(index, { silent: true })).categories.map(String);
  });
}

/** The cells colored by `leiden` from the Categorical obs menu, as a person picks it: its legend, one row a category. */
async function colorByLeiden(page, categories) {
  await chooseCategoricalField(page, NAME, 'leiden');
  await expect(page.locator('.legend-item')).toHaveCount(categories.length);
  expect(await page.evaluate(() => {
    const active = window._cellucidState.getActiveField();
    return { key: active.key, categories: active.categories.map(String) };
  })).toEqual({ key: 'leiden', categories });
}

test('Pancreas clustered and saved as a copy: the copy opens with the clustering beside the columns its launch names, and colors by it', async ({ page, browserName }) => {
  test.setTimeout(240_000);
  const server = await openPancreas(page, 'anndata-in-place-copy', CELLS);
  try {
    const categories = await clustered(page);
    const bytes = await saveAnnDataCopy(page, browserName);
    // Opened again from disk: Pancreas's launch defaults, which name its own columns, came with it; the clustering is the person's.
    const linked = await page.evaluate(() => window._cellucidState.getDatasetGeneration());
    await chooseFiles(page.locator('#user-data-file-input'), { name: 'pancreas with this state.zarr.zip', mimeType: 'application/zip', buffer: bytes });
    await expect.poll(() => page.evaluate(() => window._cellucidState.getDatasetGeneration()), { timeout: 120_000 }).toBeGreaterThan(linked);
    await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(CELLS);
    await whenActionsDone(page);
    await waitForPageAtRest(page);
    await colorByLeiden(page, categories);
  } finally {
    await server.close();
  }
});

test('Pancreas clustered and saved into its folder: the clustering stays listed, and the folder reopens with it beside the columns its launch names', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium writes into a folder of this computer');
  test.setTimeout(240_000);
  await answerFolderPicker(page, FOLDER);
  await openStarted(page);
  await writeFolder(page, path.join(DATASETS, FOLDER), FOLDER);
  await openFolder(page, { name: NAME, cells: CELLS });
  const categories = await clustered(page);
  await saveIntoFolder(page, FOLDER);
  await expect(page.locator('.notification', { hasText: /Saved into pancreas\.zarr: \d+ added/ })).toHaveCount(1, { timeout: 60_000 });
  // The clustering is the folder's own now: still listed, and it colors the cells.
  await colorByLeiden(page, categories);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  const reopen = page.locator('#notification-center .notification').filter({ hasText: `"${FOLDER}" was open in this tab before the page was reloaded.` });
  await expect(reopen).toHaveCount(1, { timeout: 60_000 });
  await reopen.getByRole('button', { name: `Reopen ${FOLDER}` }).click();
  await expect(page.locator('#dataset-name')).toHaveText(NAME, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(CELLS);
  await colorByLeiden(page, categories);
});

/** The labels of the page's obs field `key`, a cell each, as the page reads them. */
function pageLabels(page, key) {
  return page.evaluate(async name => {
    const state = window._cellucidState;
    const index = state.obsData.fields.findIndex(field => field?.key === name);
    const field = await state.ensureFieldLoaded(index, { silent: true });
    return Array.from(field.codes, code => String(field.categories[code]));
  }, key);
}

/** Refine `category` of `field` (a sub-clustering, written under `leiden_R`); the page's labels of `leiden_R` after it. */
async function refined(page, field, category) {
  const outcome = await act(page, 'compute.leiden', { restrict_to: { field, categories: [category] } });
  expect(outcome.refused, outcome.refused).toBeUndefined();
  await whenActionsDone(page);
  return pageLabels(page, 'leiden_R');
}

test('a column a save into the folder wrote, refined again, is what the page shows; undone, the folder\'s again', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium writes into a folder of this computer');
  test.setTimeout(240_000);
  await answerFolderPicker(page, FOLDER);
  await openStarted(page);
  await writeFolder(page, path.join(DATASETS, FOLDER), FOLDER);
  await openFolder(page, { name: NAME, cells: CELLS });
  const first = await refined(page, 'clusters', 'Ductal');
  await saveIntoFolder(page, FOLDER);
  await expect(page.locator('.notification', { hasText: /Saved into pancreas\.zarr: \d+ added/ })).toHaveCount(1, { timeout: 60_000 });

  // Refined again: the cells of the part cut are parted under it, every other cell keeps its label of the folder's.
  const cut = first.find(label => label.startsWith('Ductal,'));
  const second = await refined(page, 'leiden_R', cut);
  const parts = new Set(second.filter((label, cell) => first[cell] === cut && label !== cut));
  expect([...parts].every(part => part.startsWith(`${cut},`)), [...parts].join(', ')).toBe(true);
  expect(parts.size, `${cut} is parted in two or more`).toBeGreaterThanOrEqual(2);
  expect(second.filter((label, cell) => first[cell] !== cut && label !== first[cell]), 'every other cell keeps its label').toEqual([]);
  // Undone: the folder's column is under the key again, listed and read as saved; redone, the refinement.
  await move(page, 'undo');
  expect(await pageLabels(page, 'leiden_R')).toEqual(first);
  await move(page, 'redo');
  expect(await pageLabels(page, 'leiden_R')).toEqual(second);
  // And it colors the cells: a legend row a category of the refinement.
  await chooseCategoricalField(page, NAME, 'leiden_R');
  await expect(page.locator('.legend-item')).toHaveCount(new Set(second).size);
});

/** Whether the page lists the obs column `key` among its fields. */
function listed(page, key) {
  return page.evaluate(name => window._cellucidState.obsData.fields.some(field => field?.key === name), key);
}

test('a save into the folder that fails while it removes a column an earlier save wrote is undone: the column, gone from the folder, is gone from the page too', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium writes into a folder of this computer');
  test.setTimeout(240_000);
  await answerFolderPicker(page, FOLDER);
  await openStarted(page);
  await writeFolder(page, path.join(DATASETS, FOLDER), FOLDER);
  await openFolder(page, { name: NAME, cells: CELLS });
  await refined(page, 'clusters', 'Ductal');
  await saveIntoFolder(page, FOLDER);
  await expect(page.locator('.notification', { hasText: /Saved into pancreas\.zarr: \d+ added/ })).toHaveCount(1, { timeout: 60_000 });
  // The result removed from the state: the folder's column is still listed, and the next save removes it.
  const removed = await act(page, 'compute.remove', { result: 'obs/leiden_R' });
  expect(removed.refused, removed.refused).toBeUndefined();
  await whenActionsDone(page);
  expect(await listed(page, 'leiden_R')).toBe(true);
  // The disk fails once the save began removing the column (its second file): the save is undone, and what it began
  // removing cannot be shown again.
  const reader = page.workers().find(worker => /anndata-reader-worker/.test(worker.url()));
  await reader.evaluate(() => {
    const remove = FileSystemDirectoryHandle.prototype.removeEntry;
    let removals = 0;
    FileSystemDirectoryHandle.prototype.removeEntry = function removeEntry(name, options) {
      if (this.name === 'leiden_R' && ++removals === 2) return Promise.reject(new DOMException('The disk is full.', 'QuotaExceededError'));
      return remove.call(this, name, options);
    };
  });
  await saveIntoFolder(page, FOLDER, {
    inspect: async question => {
      const removes = question.locator('.save-anndata-group[data-group="removes"]');
      await removes.locator('summary').click();
      await expect(removes.getByRole('listitem')).toContainText(['obs/leiden_R']);
    },
  });
  await expect(page.locator('.notification', { hasText: /disk is full/ })).toHaveCount(1, { timeout: 60_000 });
  const folder = await readFolder(page);
  expect(folder.journal, 'the save undone').toBe(false);
  expect(folder.obsKeys, 'the column gone from the folder').not.toContain('leiden_R');
  // The page followed the folder as the undoing left it before the failure was said: the column is no longer listed.
  expect(await listed(page, 'leiden_R')).toBe(false);
});
