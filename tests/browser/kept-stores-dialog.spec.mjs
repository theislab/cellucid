/**
 * Session › Stored and its dialog (`ui/modules/kept-stores-line.js`,
 * `ui/modules/kept-stores-dialog.js`).
 *
 * - The row is there before anything is kept: "Nothing stored yet", with
 *   Manage… off; what is kept later changes its words and moves nothing under
 *   it.
 * - The row sums up what is kept ("2 datasets · … kept"); Manage… opens the
 *   dialog, which lists each dataset by its file's name and host with a row
 *   per kind kept; a row an open tab uses can be ticked like any other, goes
 *   once that tab lets it go, and is listed as removed until then.
 * - Downloaded parts say what they save the next opening. The connection
 *   speeds remembered per host are one row with its own Remove, and Remove
 *   all forgets them too.
 * - A host whose requests a visit starts spaced apart (a kept pace,
 *   `data/host-link-memory.js`) is a row of its own with Forget, in every
 *   window; forgetting the connection speeds leaves it, Remove all forgets
 *   it.
 * - Ticked rows go with Remove selected, one dataset with its Remove; the
 *   row and the dialog follow. Escape closes the dialog and gives the focus
 *   back to Manage….
 * - Where it's kept names this site's private storage, the browser's figures
 *   and whether it keeps it when space is low.
 * - My datasets is one row, never a row per dataset
 *   (`my-datasets.spec.mjs`); Remove all forgets it too.
 * - What other code kept (a directory stamped with another code fingerprint)
 *   is never listed or counted, and the app removes it, of every kind, when
 *   its page idles after it starts; what this code kept stays.
 * - A dataset's computed data is one row; Results under it opens the table
 *   of its results, each removed on its own or with the row.
 * - A catalog on a web host: each dataset is named as the catalog names it,
 *   its file's name beside its host. What its listing read of a dataset not
 *   opened (the picker's counts) is "only listed", not counted on the row,
 *   and in use by no tab once the listing ends; the open one is.
 *
 * - Manage… opens the dialog at once; until what is kept is read it removes
 *   nothing.
 * - In Open…, a saved state asked about stays asked while another is deleted;
 *   the list says it is busy until that is done.
 * - While the browser's storage gives no answer, the dataset opens, and the
 *   Stored row, its dialog, My datasets and Open… say so, never that nothing
 *   is kept; each shows what is kept once the storage answers.
 *
 * What is kept is written as the keepers write it (`transcode/space.js`: a
 * directory with its manifest, and its record in the catalog of kept data,
 * `data/kept/catalog.js`), so the spec needs no large file.
 */

import { closePageWithApplicationRetirement, expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { databasesAnswer, keptCollected, keptStoreDirectories, silenceDatabases, workersKeepFiles } from './helpers/origin-storage.mjs';
import { anndataZarrZip } from './helpers/anndata-zarr-zip.mjs';
import { readsKept, serveVersioned } from './helpers/versioned-host.mjs';
import { act } from './helpers/compute-rows.mjs';
import { addImportedDataset } from './helpers/my-datasets.mjs';
import { lookAt } from './helpers/walk.mjs';
import { pressAcross } from './helpers/press-across.mjs';
import { takeSteps, waitForHistory, whenHistoryKept } from './helpers/state-history.mjs';

const START_URL = `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=kept-stores-dialog`;

function collectBrowserErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/**
 * Hold the Stored row (a piece of the sidebar) or its dialog to the interface's rule, and picture it when a walk
 * is asked for (`helpers/walk.mjs`): the row's words and each line of a host's row are one line, nothing runs out.
 */
const lookAtStored = (page, testInfo, name, subject) => lookAt(page, testInfo, name, subject === '#kept-stores-dialog'
  ? { subject, box: subject, widths: 'as-is', oneLine: '.kept-pace .kept-dataset-name, .kept-pace .kept-dataset-facts' }
  : { subject, oneLine: '#kept-stores-text' });

/** Whether this window gives the site an origin private file system it can write from a page. */
async function pageWritesStorage(page) {
  return page.evaluate(async () => {
    try {
      const root = await navigator.storage.getDirectory();
      const folder = await root.getDirectoryHandle('kept-stores-dialog-probe', { create: true });
      const handle = await folder.getFileHandle('probe', { create: true });
      if (typeof handle.createWritable !== 'function') return false;
      const writable = await handle.createWritable();
      await writable.close();
      await root.removeEntry('kept-stores-dialog-probe', { recursive: true });
      return true;
    } catch {
      return false;
    }
  });
}

/** Remember two hosts' connection speeds as `data/host-link-memory.js` does. */
async function rememberHosts(page) {
  // Overwrites what opening the sample measured of its own host.
  await page.evaluate(() => {
    localStorage.setItem('cellucid:host-link:v1', JSON.stringify({
      'https://datasets.example.org': { latencyMs: 244, bytesPerMs: 1_572.864, evidenceBytes: 50_000_000, at: Date.now() },
      'http://127.0.0.1:8765': { latencyMs: 2, bytesPerMs: 104_857.6, evidenceBytes: 9_000_000, at: Date.now() - 1000 },
    }));
  });
}

/** Keep items as the keepers do: two datasets, one of them with three kinds, one row held by this tab. */
async function keepItems(page) {
  await page.evaluate(async () => {
    const space = await import('/assets/js/data/anndata/transcode/space.js');
    const { keptManifest } = await import('/assets/js/data/anndata/transcode/kept-format.js');
    const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
    const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle(space.TRANSCODED_DIRECTORY, { create: true });
    const atlas = { kind: 'remote', key: 'url:atlas', version: 'census:1' };
    const items = [
      // Kept by other code (another code fingerprint): never listed or counted.
      { dir: 'k0', identity: { kind: 'file', name: 'kept-by-other-code.rds', size: 1, lastModified: 1 }, about: { name: 'kept-by-other-code.rds', host: null }, bytes: 7 * 1_048_576, otherCode: true },
      { dir: 'k1', identity: { kind: 'file', name: 'pbmc3k.rds', size: 1, lastModified: 1 }, about: { name: 'pbmc3k.rds', host: null }, bytes: 3 * 1_048_576 },
      { dir: 'k2', kind: 'download', identity: { download: atlas }, source: 'c'.repeat(64), about: { name: 'atlas.h5ad', host: 'example.org' }, bytes: 5 * 1_048_576 },
      { dir: 'k3', kind: 'column-index', identity: { columnIndex: { file: atlas, element: 'X' } }, source: 'c'.repeat(64), about: { name: 'atlas.h5ad', host: 'example.org', matrix: 'X', order: { order: 'file' } }, bytes: 1_048_576 },
    ];
    for (const item of items) {
      const folder = await parent.getDirectoryHandle(item.dir, { create: true });
      const said = { ...(item.kind ? { kind: item.kind } : {}), whole: true, ...(item.source ? { source: item.source } : {}), about: item.about };
      const manifest = await keptManifest(said, item.identity, {
        // Each kind is stamped with its own code fingerprint (`space.js`
        // `codeFingerprintOf`): what is stamped otherwise is removed, not listed.
        codeFingerprint: item.otherCode ? 'other code' : space.codeFingerprintOf(said),
        persistent: true,
        tab: 'tab',
        blobs: { 'd.bin': item.bytes },
      });
      const writable = await (await folder.getFileHandle('manifest.json', { create: true })).createWritable();
      await writable.write(JSON.stringify(manifest));
      await writable.close();
      await keptCatalog().complete(space.recordOf(item.dir, manifest, { bytes: item.bytes }));
    }
    // Downloaded parts, kept as a reader worker keeps them (a journal,
    // `openKeptJournal`, written by a worker's synchronous access handles):
    // 2 MB on disk, sparing 2 MB of downloads next time.
    // On the page's machine, as the workers the app starts are (`helpers/device.mjs`).
    const machine = await window.__cellucidMachineHeld;
    const keeper = window.__keeper = new Worker(URL.createObjectURL(new Blob([`
      try {
        (await import('${location.origin}/assets/js/utils/machine.js')).holdMachine(${JSON.stringify(machine ?? null)});
        const space = await import('${location.origin}/assets/js/data/anndata/transcode/space.js');
        const identity = { parts: { kind: 'remote', key: 'url:atlas', version: 'census:1' }, size: 2 * 1048576 };
        const journal = await space.openKeptJournal(identity, { manifest: { kind: 'parts', source: '${'c'.repeat(64)}', about: { name: 'atlas.h5ad', host: 'example.org' }, size: 2 * 1048576 } });
        await journal.appendRange('', 0, new Uint8Array(2 * 1048576));
        await journal.close();
        journal.release();
        postMessage(journal.directory);
      } catch (error) {
        postMessage('failed: ' + error.message);
      }
    `], { type: 'text/javascript' })), { type: 'module' });
    const kept = await new Promise(resolve => {
      keeper.onmessage = event => resolve(event.data);
    });
    keeper.terminate();
    if (String(kept).startsWith('failed')) throw new Error(`The parts were not kept: ${kept}`);
    // The gene index is read by this tab: the row hears it.
    await space.holdTranscodedStore('k3');
    space.noteRead('k3');
  });
}

test('a host whose requests a visit starts spaced apart is a row of its own: the host, the spacing and when it was kept on one line, with its own Forget, which an agent has too', async ({ page }, testInfo) => {
  const errors = collectBrowserErrors(page);
  // What an earlier visit kept: a spacing for two hosts, a connection speed for another.
  await page.goto('/robots.txt');
  await page.evaluate(() => {
    localStorage.setItem('cellucid:host-pace:v1', JSON.stringify({
      'https://datasets.example.org': { paceMs: 1237, at: Date.now() - 2 * 60 * 60 * 1000 - 5000 },
      'https://mirror.example.org': { paceMs: 450, at: Date.now() - 26 * 60 * 60 * 1000 },
    }));
    localStorage.setItem('cellucid:host-link:v1', JSON.stringify({ 'https://other.example.org': { latencyMs: 244, bytesPerMs: 1_572.864, evidenceBytes: 50_000_000, at: Date.now() } }));
  });
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  // The Stored row counts it, so Manage… is there for it (a window whose storage does not last says that instead).
  await expect(page.locator('#kept-stores-line')).toBeVisible();
  const lasts = await page.evaluate(async () => (await (await import('/assets/js/data/anndata/transcode/space.js')).keptStoragePlace()).available);
  await expect(page.locator('#kept-stores-text')).toHaveAttribute('title', lasts ? /2 request spacings/ : '');
  await lookAtStored(page, testInfo, 'stored-row-counts-spacing', '#kept-stores-line');
  const manage = page.locator('#kept-stores-manage-btn');
  await manage.click();
  const dialog = page.locator('#kept-stores-dialog');
  await expect(dialog).toBeVisible();
  const pace = dialog.locator('.kept-pace');
  await expect(pace).toHaveCount(2);
  await lookAtStored(page, testInfo, 'stored-dialog-two-hosts', '#kept-stores-dialog');
  // An agent is told the hosts as the rows name them, and forgets one host's spacing by that name: the other
  // row, and the connection speeds, stay.
  const listed = (await act(page, 'stored.list')).request_spacing;
  expect(listed.map(each => each.host)).toEqual(await pace.locator('.kept-dataset-facts').evaluateAll(rows => rows.map(row => row.textContent.split(' · ')[0])));
  expect((await act(page, 'stored.remove', { request_spacing: ['nowhere.example.org'] })).refused).toBe('stored-no-such-spacing');
  await expect(pace).toHaveCount(2);
  const forgotten = await act(page, 'stored.remove', { request_spacing: ['mirror.example.org'] });
  expect(forgotten).toMatchObject({ request_spacing: 1, connection_speeds: 0, removed: 0 });
  await expect(page.locator('#kept-stores-status')).toHaveText(forgotten.said);
  await expect(dialog.locator('.kept-hosts')).toHaveCount(1);
  expect(Object.keys(await page.evaluate(() => JSON.parse(localStorage.getItem('cellucid:host-pace:v1'))))).toEqual(['https://datasets.example.org']);
  expect((await act(page, 'stored.list')).request_spacing.map(each => each.host)).toEqual(['datasets.example.org']);
  await expect(pace).toHaveCount(1);
  await expect(pace.locator('.kept-dataset-name')).toHaveText('Request spacing');
  await expect(pace.locator('.kept-dataset-facts')).toHaveText('datasets.example.org · 1.2 s apart · kept 2 hours ago');
  for (const part of ['.kept-dataset-name', '.kept-dataset-facts']) {
    expect(await pace.locator(part).evaluate(text => text.getClientRects().length), `${part} is one line`).toBe(1);
    expect(await pace.locator(part).evaluate(text => text.scrollWidth <= text.clientWidth), `${part} is not cut`).toBe(true);
  }
  await lookAtStored(page, testInfo, 'stored-dialog-one-host', '#kept-stores-dialog');
  // Forgetting the connection speeds leaves it.
  await dialog.locator('.kept-hosts').getByRole('button', { name: /^Forget the connection speeds of/ }).click();
  await expect(dialog.locator('.kept-hosts')).toHaveCount(0);
  await expect(pace).toHaveCount(1);
  // Its own Forget.
  await pace.getByRole('button', { name: 'Forget the spacing of requests to datasets.example.org' }).click();
  await expect(page.locator('#kept-stores-status')).toHaveText('Forgot the request spacing of 1 host.');
  await expect(pace).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('cellucid:host-pace:v1'))).toBeNull();
  await lookAtStored(page, testInfo, 'stored-dialog-after-forget', '#kept-stores-dialog');
  // Remove all forgets one kept since (found by a later visit), with the sample of My datasets, for which it asks.
  await page.keyboard.press('Escape');
  await page.evaluate(() => localStorage.setItem('cellucid:host-pace:v1', JSON.stringify({ 'https://datasets.example.org': { paceMs: 700, at: Date.now() } })));
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await expect(page.locator('#kept-stores-line')).toBeVisible();
  await manage.click();
  await expect(pace).toHaveCount(1);
  await page.locator('#kept-stores-remove-all').click();
  await page.getByRole('dialog', { name: /My datasets/ }).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.locator('#kept-stores-status')).toContainText('Forgot the request spacing of 1 host.');
  await expect(pace).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('cellucid:host-pace:v1'))).toBeNull();
  expect(errors).toEqual([]);
});

test.describe('in a window whose storage lasts', () => {
  // WebKit's ephemeral test contexts give a page no private storage (`helpers/test.mjs` `persistentStorage`).
  test.use({ persistentStorage: true });

  test('the Stored row sums up what is kept, and its dialog lists it by dataset and removes what is chosen', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    // The dataset's file waits until the row was looked at: nothing is kept yet, not even the speed its opening measures.
    const held = [];
    let holding = true;
    const DATASET_FILE = '**/fixtures/catalog/current-ui.h5ad';
    await page.route(DATASET_FILE, route => (holding ? held.push(route) : route.continue()));
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    const line = page.locator('#kept-stores-line');
    const text = page.locator('#kept-stores-text');
    const manage = page.locator('#kept-stores-manage-btn');
    // Where the section under the row starts, from the row's top: the row keeps its height whatever it says.
    const below = () => page.evaluate(() => document.getElementById('reading-section').getBoundingClientRect().top - document.getElementById('kept-stores-line').getBoundingClientRect().top);
    // Nothing kept: the row is there from the start, says so, and Manage… has nothing to list.
    await expect(line).toBeVisible();
    await expect(text).toHaveText('Nothing stored yet');
    // Off, Manage… says why: the line beside it.
    await expect(manage).toHaveAccessibleDescription('Nothing stored yet');
    await expect(manage).toBeDisabled();
    const gap = await below();
    holding = false;
    for (const route of held.splice(0)) await route.continue();
    await page.unroute(DATASET_FILE);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    expect(await pageWritesStorage(page), 'a window whose storage lasts gives the page storage it can write').toBe(true);
    // Opened, no result is stored: the speed opening the sample may have measured of its host, and the decoder
    // choices it may have made, are none.
    await expect(text).toHaveText(/^(Nothing stored yet|No results stored)$/);
    expect(await below()).toBe(gap);
    await rememberHosts(page);
    // Written by hand below, without their keepers' locks: once the page's own idle collection has run.
    await keptCollected(page);
    await keepItems(page);
    await addImportedDataset(page);
    // One line beside Manage… naming the datasets; every kind in its title. Nothing under it moved.
    await expect(text).toHaveText('2 datasets · 11 MB kept');
    await expect(text).toHaveAttribute('title', '2 datasets · 11 MB · 2 connection speeds');
    expect(await text.evaluate(node => node.getClientRects().length)).toBe(1);
    expect(await below()).toBe(gap);

    await expect(manage).toBeEnabled();
    await manage.click();
    const dialog = page.locator('#kept-stores-dialog');
    await expect(dialog).toBeVisible();
    const sections = dialog.locator('.kept-dataset:not(.kept-hosts):not(.kept-library):not(.kept-pace)');
    await expect(sections).toHaveCount(2);
    await expect(dialog).not.toContainText('kept-by-other-code.rds');
    await expect(dialog.locator('.kept-library .kept-dataset-facts')).toHaveText('2 datasets opened in this browser');
    const atlas = sections.filter({ hasText: 'atlas.h5ad' });
    await expect(atlas.locator('.kept-dataset-facts')).toHaveText('example.org · 8.0 MB');
    await expect(atlas.locator('.select-item-name')).toHaveText(['Downloaded parts', 'Gene index (X, every cell)', 'Whole download']);
    await expect(atlas.locator('[data-item-id^="parts:"]')).toContainText('saves 2.0 MB next open');
    const indexRow = atlas.locator('[data-item-id^="gene-index:"]');
    await expect(indexRow.locator('input')).toBeEnabled();
    await expect(indexRow).toContainText('in use by this tab');
    await expect(sections.filter({ hasText: 'pbmc3k.rds' }).locator('.kept-dataset-facts')).toHaveText('this computer · 3.0 MB');

    // The hosts whose connection speed is remembered: one row, its own Remove.
    const hosts = dialog.locator('.kept-hosts');
    await expect(hosts.locator('.kept-dataset-name')).toHaveText('Connection speeds remembered (2 hosts)');
    await expect(hosts.locator('.kept-dataset-facts')).toHaveText('datasets.example.org, 127.0.0.1:8765');
    await expect(hosts.locator('.kept-dataset-facts')).toHaveAttribute('title', 'datasets.example.org: 244 ms round trip, 1.5 MB/s\n127.0.0.1:8765: 2 ms round trip, 100 MB/s');
    await hosts.getByRole('button', { name: 'Forget the connection speeds of 2 hosts' }).click();
    await expect(page.locator('#kept-stores-status')).toHaveText('Forgot the connection speeds of 2 hosts.');
    await expect(hosts).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('cellucid:host-link:v1'))).toBeNull();

    // Where it's kept: this site's private storage, the browser's figures.
    const where = page.locator('#kept-stores-where');
    const host = await page.evaluate(() => location.host);
    await expect(where.locator('dt:text-is("Place") + dd')).toHaveText(`this browser's private storage for ${host}`);
    await expect(where.locator('dt:text-is("Removed by") + dd')).toHaveText('this dialog, Clear site data, or the browser by itself');

    // Ticked rows go; the others stay.
    await expect(page.locator('#kept-stores-remove-selected')).toBeDisabled();
    await atlas.locator('[data-item-id]').filter({ hasText: 'Whole download' }).locator('input').check();
    await page.locator('#kept-stores-remove-selected').click();
    await expect(page.locator('#kept-stores-status')).toHaveText('Removed 1 item.');
    await expect(atlas.locator('[data-item-id]')).toHaveCount(2);
    await expect(page.locator('#kept-stores-text')).toHaveText('2 datasets · 6.0 MB kept');
    // One dataset's whole.
    await sections.filter({ hasText: 'pbmc3k.rds' }).getByRole('button', { name: 'Remove what is kept of pbmc3k.rds' }).click();
    await expect(sections).toHaveCount(1);
    // Remove all: everything, what a tab uses once that tab lets it go, and the connection speeds remembered since.
    await rememberHosts(page);
    await page.keyboard.press('Escape');
    await manage.click();
    await expect(hosts).toHaveCount(1);
    // My datasets goes with it, which nothing makes again: asked first.
    await page.locator('#kept-stores-remove-all').click();
    await page.getByRole('dialog', { name: /My datasets/ }).getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.locator('#kept-stores-status')).toHaveText('Removed 1 item. Forgot 2 datasets of My datasets. Forgot the connection speeds of 2 hosts. 1 item in use by an open tab stays until that tab closes.');
    await expect(dialog.locator('.kept-library')).toHaveCount(0);
    await expect(hosts).toHaveCount(0);
    await expect(atlas.locator('[data-item-id]')).toHaveCount(1);
    expect(await page.evaluate(() => localStorage.getItem('cellucid:host-link:v1'))).toBeNull();
    await expect(page.locator('#kept-stores-dialog .kept-dataset').getByRole('button', { name: /^Remove what is kept of/ })).toBeDisabled();
    // Focus stays in the dialog; Escape closes it and gives it back to Manage….
    await expect.poll(() => page.evaluate(() => document.getElementById('kept-stores-dialog').contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(manage).toBeFocused();
    expect(errors).toEqual([]);
  });

  test('a saved state is listed under its dataset\'s name, and removed when chosen', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    // A window that keeps nothing says so on the row instead (the request-spacing test above holds it).
    expect(await pageWritesStorage(page), 'a window whose storage lasts gives the page storage it can write').toBe(true);
    // The dataset's history has begun once it opened; a named save of it is kept at once.
    await waitForHistory(page);
    await page.evaluate(() => window._cellucidHistories.savedStates.saveAs('Probe'));
    // Heard by the row.
    await expect(page.locator('#kept-stores-text')).toHaveAttribute('title', /1 saved state/);
    await page.locator('#kept-stores-manage-btn').click();
    const saved = page.locator('#kept-stores-dialog .kept-saved-states');
    await expect(saved.locator('.kept-dataset-name')).toHaveText('Saved states');
    const row = saved.locator('[data-item-id^="saved:"]');
    await expect(row.locator('.select-item-name')).toHaveText('Current UI fixture');
    // What it is in the words of every list of saved states (`savedStateWords`), and when, as every
    // list of the app says it (`formatAgo`): saved a moment ago.
    await expect(row.locator('.select-item-meta')).toHaveText('"Probe" · 0 steps · saved just now');
    await expect(page.locator('#kept-stores-where dt:text-is("Holds") + dd')).toHaveText('files, saved states, My datasets, connection speeds');
    await row.locator('input').check();
    await page.locator('#kept-stores-remove-selected').click();
    await page.getByRole('dialog', { name: /1 saved state/ }).getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.locator('#kept-stores-status')).toHaveText('Removed 1 item.');
    await expect(saved).toHaveCount(0);
    expect(await page.evaluate(async () => (await import('/assets/js/app/history/autosave.js')).listSavedStates().then(list => list.length))).toBe(0);
    await expect(page.locator('#kept-stores-text')).not.toHaveAttribute('title', /saved state/);
    expect(errors).toEqual([]);
  });

  test('a saved state asked about in Open… stays asked while another is deleted, and the list says it is busy until that is done', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await waitForHistory(page);
    await page.evaluate(async () => {
      for (const name of ['First', 'Second']) await window._cellucidHistories.savedStates.saveAs(name);
    });
    await page.locator('#history-load-btn').click();
    const list = page.locator('#saved-states-list');
    const names = list.locator('.saved-state-name');
    await expect(names).toHaveCount(2);
    await expect(list).not.toHaveAttribute('aria-busy', /./);
    // A deletion asks first which tabs hold the saved state: answered when the test lets it, as a slow storage does.
    await page.evaluate(() => {
      const { query } = LockManager.prototype;
      const answer = new Promise(resolve => { window.__letDelete = resolve; });
      LockManager.prototype.query = async function queryInTime() {
        await answer;
        return query.call(this);
      };
    });
    await list.getByRole('button', { name: 'Delete First', exact: true }).click();
    await list.getByRole('button', { name: 'Delete First for good' }).click();
    await expect(page.locator('#saved-states-status')).toHaveText('Deleting First…');
    await expect(list).toHaveAttribute('aria-busy', 'true');
    await list.getByRole('button', { name: 'Delete Second', exact: true }).click();
    const question = list.getByRole('group', { name: 'Delete Second for good?' });
    await expect(question.getByRole('button', { name: 'Keep' })).toBeFocused();

    await page.evaluate(() => window.__letDelete());
    await expect(names).toHaveText(['Second']);
    await expect(list).not.toHaveAttribute('aria-busy', /./);
    await expect(question.getByRole('button', { name: 'Keep' })).toBeFocused();
    await question.getByRole('button', { name: 'Keep' }).click();
    await expect(list.getByRole('button', { name: 'Delete Second', exact: true })).toBeFocused();
    await expect(names).toHaveText(['Second']);
    expect(errors).toEqual([]);
  });

  test('a storage that gives no answer holds up no dataset, and no list says that nothing is kept; each shows what is once it answers', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await waitForHistory(page);
    await page.evaluate(() => window._cellucidHistories.savedStates.saveAs('Probe'));
    await addImportedDataset(page);

    await test.step('the Stored dialog is open from the press on, before anything of it is read: Escape closes it, and no answer brings it back', async () => {
      const dialog = page.locator('#kept-stores-dialog');
      const list = page.locator('#kept-stores-list');
      // The browser's figures of its storage, which the reading waits for, are held.
      await page.evaluate(() => {
        const { estimate } = StorageManager.prototype;
        const held = new Promise(resolve => { window.__figuresAnswer = resolve; });
        StorageManager.prototype.estimate = async function estimateInTime() {
          await held;
          return estimate.call(this);
        };
      });
      const manage = page.locator('#kept-stores-manage-btn');
      await manage.click();
      expect(await dialog.evaluate(element => element.open)).toBe(true);
      await expect(page.locator('#kept-stores-remove-all')).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(manage).toBeFocused();
      await page.locator('#history-load-btn').click();
      await page.evaluate(() => window.__figuresAnswer());
      await expect(list).toHaveAttribute('aria-busy', 'false');
      await expect(page.locator('#saved-states-dialog')).toBeVisible();
      await expect(dialog).toBeHidden();
      await page.keyboard.press('Escape');
      await manage.click();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.kept-saved-states [data-item-id^="saved:"]')).toHaveCount(1);
      await expect(page.locator('#kept-stores-remove-all')).toBeEnabled();
      await page.keyboard.press('Escape');
    });

    await silenceDatabases(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    const row = page.locator('#kept-stores-text');
    await expect(row).toHaveText('No answer from storage');
    // My datasets says it on its button: a line that came under it would move what stands below.
    const myDatasets = page.locator('#my-datasets-btn');
    await expect(myDatasets).toHaveText('No answer from storage');
    await expect(page.locator('#my-datasets-status')).toBeHidden();

    const NO_LIST = /^This browser's storage gives no answer, so what it keeps cannot be listed\./;
    await page.locator('#kept-stores-manage-btn').click();
    await expect(page.locator('#kept-stores-where dt:text-is("Place") + dd')).toHaveText('This browser\'s storage gives no answer');
    // The rows of what did answer are not all, and Remove all, which asks first about the saved states it lists, waits.
    const allListed = page.locator('#kept-stores-empty');
    const removeAll = page.locator('#kept-stores-remove-all');
    await expect(page.locator('#kept-stores-list')).toContainText('Connection speeds remembered');
    await expect(allListed).toHaveText('This browser\'s storage gives no answer, so not all it keeps is listed.');
    await expect(removeAll).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.locator('#my-datasets-btn').click();
    await page.locator('[data-my-datasets-all]').click();
    await expect(page.locator('#my-datasets-dialog-status')).toHaveText(NO_LIST);
    await expect(page.locator('#my-datasets-empty')).toBeHidden();
    await page.keyboard.press('Escape');
    await page.locator('#history-load-btn').click();
    // Said where the list goes: nothing under it moves for it.
    await expect(page.locator('#saved-states-empty')).toHaveText(NO_LIST);
    await expect(page.locator('#saved-states-status')).toBeHidden();

    // The answer lands while the button under the list is pressed: it stays under the pointer until the press is over, and acts.
    const chooser = page.waitForEvent('filechooser');
    await pressAcross(page, page.locator('#load-state-btn'), async () => {
      await databasesAnswer(page);
      await expect(row).toHaveAttribute('title', /1 saved state/);
    });
    // No file is chosen.
    await (await chooser).element().evaluate(input => { input.dispatchEvent(new Event('cancel')); });
    // The dialog, open again, shows the list it asked for, with no press of its own.
    await page.locator('#history-load-btn').click();
    await expect(page.locator('#saved-states-list .saved-state-name')).toHaveText(['Probe']);
    await expect(page.locator('#saved-states-empty')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(row).toHaveAttribute('title', /1 saved state/);
    await page.locator('#kept-stores-manage-btn').click();
    await expect(page.locator('#kept-stores-dialog .kept-saved-states [data-item-id^="saved:"]')).toHaveCount(1);
    await expect(allListed).toBeHidden();
    await expect(removeAll).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(myDatasets).toHaveText('Current UI fixture');
    await myDatasets.click();
    await expect(page.locator('#my-datasets-menu')).toContainText('Imported atlas');
    expect(errors).toEqual([]);
  });

  test('Remove all takes the history an open tab keeps too, once that tab closes; the next visit offers what was done there since, and nothing of what was removed', async ({ page, context }, testInfo) => {
    const errors = collectBrowserErrors(page);
    const savedStates = tab => tab.evaluate(async () => (await import('/assets/js/app/history/autosave.js')).listSavedStates());
    const colorBy = key => takeSteps(page, [['color.by', { field: { source: 'obs', key } }]]);
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await waitForHistory(page);
    // The fixture opens colored by cell_type: score is a step.
    await colorBy('score');
    // The tab's autosave is written.
    await whenHistoryKept(page);
    await expect.poll(async () => (await savedStates(page)).map(state => [state.kind, state.steps])).toEqual([['autosave', 1]]);
    const other = await context.newPage();
    const errorsOfOther = collectBrowserErrors(other);
    await other.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(other);
    await waitForHistory(other);
    let leaving = 0;
    for (const [tab, held] of [[other, 'in use by another tab'], [page, 'in use by this tab']]) {
      // The tab a person works in is the one in front; an engine may draw no frame of one behind it.
      await tab.bringToFront();
      // Beside it, a named save no tab writes.
      await page.evaluate(() => window._cellucidHistories.savedStates.saveAs('Probe'));
      await tab.locator('#kept-stores-manage-btn').click();
      const rows = tab.locator('#kept-stores-dialog .kept-saved-states [data-item-id^="saved:"]');
      await expect(rows).toHaveCount(leaving + 2);
      const autosave = rows.filter({ hasText: held });
      await expect(autosave).toHaveCount(1);
      await expect(autosave.locator('input')).toBeEnabled();
      await expect(rows.filter({ hasText: '"Probe"' }).locator('input')).toBeEnabled();
      await lookAtStored(tab, testInfo, `saved-state-${held.replaceAll(' ', '-')}`, '#kept-stores-dialog');
      // They go only once the person agrees: by the group's Remove as by Remove all.
      const question = tab.getByRole('dialog', { name: /2 saved states/ });
      for (const button of [tab.getByRole('button', { name: 'Remove 2 saved states' }), tab.locator('#kept-stores-remove-all')]) {
        await button.click();
        await expect(question).toContainText('"Probe"');
        await question.getByRole('button', { name: 'Cancel' }).click();
        await expect(question).toHaveCount(0);
        await expect(rows).toHaveCount(leaving + 2);
      }
      await tab.locator('#kept-stores-remove-all').click();
      await lookAt(tab, testInfo, `saved-state-asked-${held.replaceAll(' ', '-')}`, { subject: 'dialog.confirm-dialog', box: 'dialog.confirm-dialog', widths: 'as-is' });
      await question.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(tab.locator('#kept-stores-status')).toContainText(/in use by an open tab stays? until that tab closes/);
      leaving += 1;
      // What its tab still holds is listed, and cannot be removed again.
      await expect(rows).toHaveCount(leaving);
      await expect(rows.locator('input:enabled')).toHaveCount(0);
      await expect(tab.getByRole('button', { name: `Remove ${leaving} saved state` })).toBeDisabled();
      await lookAtStored(tab, testInfo, `saved-state-removed-${held.replaceAll(' ', '-')}`, '#kept-stores-dialog');
      await tab.keyboard.press('Escape');
      // The tab whose history it was says so, and keeps what is done there from here on, on its own.
      await page.bringToFront();
      const told = page.locator('.notification:not(.notification-exit)').filter({ hasText: 'Recently deleted until this tab closes' });
      await expect(told).toHaveCount(1);
      await lookAt(page, testInfo, `saved-state-told-${held.replaceAll(' ', '-')}`, { subject: '.notification', box: '.notification', widths: 'as-is' });
      await told.locator('.notification-dismiss').click();
      await expect(told).toHaveCount(0);
      await colorBy(tab === other ? 'cell_type' : 'score');
      await whenHistoryKept(page);
      await expect.poll(async () => (await savedStates(page)).map(state => state.steps)).toEqual([1]);
    }
    await closePageWithApplicationRetirement(other);
    await closePageWithApplicationRetirement(page);
    // The next visit offers what the first tab did after the last removal, and holds nothing else.
    const next = await context.newPage();
    const errorsOfNext = collectBrowserErrors(next);
    await next.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(next);
    await waitForHistory(next);
    const offer = next.locator('.notification:not(.notification-exit)').filter({ hasText: 'Continue where you left off?' });
    await expect(offer).toContainText('1 step');
    expect((await savedStates(next)).map(state => state.steps)).toEqual([1]);
    await next.locator('#kept-stores-manage-btn').click();
    await expect(next.locator('#kept-stores-dialog .kept-saved-states [data-item-id^="saved:"]')).toHaveCount(1);
    await closePageWithApplicationRetirement(next);
    expect([...errors, ...errorsOfOther, ...errorsOfNext]).toEqual([]);
  });

  test('what other code kept is removed when the page idles after the app starts, of every kind; what this code kept stays', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    expect(await pageWritesStorage(page), 'a window whose storage lasts gives the page storage it can write').toBe(true);
    // One kept directory of every kind as other code left it, and one of this code's: written once this
    // page's own idle collection has run, so that it is the next visit's that meets them.
    await keptCollected(page);
    await page.evaluate(async () => {
      const space = await import('/assets/js/data/anndata/transcode/space.js');
      const { keptManifest } = await import('/assets/js/data/anndata/transcode/kept-format.js');
      const { keptCatalog } = await import('/assets/js/data/kept/catalog.js');
      const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle(space.TRANSCODED_DIRECTORY, { create: true });
      const file = { kind: 'remote', key: 'url:theirs', version: 'census:1' };
      const keep = async (dir, said, identity, codeFingerprint) => {
        const folder = await parent.getDirectoryHandle(dir, { create: true });
        const manifest = await keptManifest({ ...said, source: 'e'.repeat(64), about: { name: `${dir}.h5ad`, host: null } }, identity, {
          codeFingerprint, persistent: true, tab: 'tab', ...(said.journal === true ? {} : { blobs: { 'd.bin': 1024 } }),
        });
        const writable = await (await folder.getFileHandle('manifest.json', { create: true })).createWritable();
        await writable.write(JSON.stringify(manifest));
        await writable.close();
        await keptCatalog().complete(space.recordOf(dir, manifest, { bytes: 1024 }));
      };
      for (const [dir, said, identity] of [
        ['other-store', { whole: true }, file],
        ['other-download', { kind: 'download', whole: true }, { download: file }],
        ['other-index', { kind: 'column-index' }, { columnIndex: { file, element: 'X' } }],
        ['other-parts', { kind: 'parts', journal: true }, { parts: file, size: 64 }],
      ]) {
        await keep(dir, said, identity, 'other code');
      }
      await keep('mine-store', { whole: true }, { kind: 'file', name: 'mine.rds', size: 1, lastModified: 1 }, space.codeFingerprintOf({}));
    });
    expect((await keptStoreDirectories(page)).filter(name => /^(other|mine)-/.test(name))).toEqual(['mine-store', 'other-download', 'other-index', 'other-parts', 'other-store']);
    // The next visit: once its first view is shown and the page idles, what other code kept is removed.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await expect.poll(async () => (await keptStoreDirectories(page)).filter(name => /^(other|mine)-/.test(name)), { timeout: 60_000 }).toEqual(['mine-store']);
    await expect(page.locator('#kept-stores-text')).toHaveText(/^1 dataset · 1\.0 KB kept/);
    expect(errors).toEqual([]);
  });
});

/**
 * Keep two computed results of one file as a reader worker keeps them
 * (`data/kept/computed-store.js`, whose one writer a worker is): an
 * embedding of megabytes (a file) that a saved state refers to, and a small
 * clustering (kept with its record). Resolves to their records, or null
 * where a worker has no storage that lasts.
 */
async function keepComputedResults(page) {
  return page.evaluate(async () => {
    // On the page's machine, as the workers the app starts are (`helpers/device.mjs`).
    const machine = await window.__cellucidMachineHeld;
    const keeper = window.__keeper = new Worker(URL.createObjectURL(new Blob([`
      try {
        (await import('${location.origin}/assets/js/utils/machine.js')).holdMachine(${JSON.stringify(machine ?? null)});
        const { createComputedStore } = await import('${location.origin}/assets/js/data/kept/computed-store.js');
        const { keptCatalog } = await import('${location.origin}/assets/js/data/kept/catalog.js');
        const { resultCode } = await import('${location.origin}/assets/js/data/kept/result-code.js');
        const store = createComputedStore({ identity: { kind: 'file', name: 'tissue.h5ad', size: 10, lastModified: 5 }, opening: 'spec', about: { name: 'tissue.h5ad', host: null } });
        const make = async (id, method, element) => {
          const claim = await store.claim(id, resultCode(method));
          await store.put(claim.write, element);
          return store.finish(claim.write, { recipe: { method }, method, made: { ms: 100 } });
        };
        const umap = await make('a'.repeat(64), 'umap', { slot: 'obsm', key: 'X_umap', role: 'final', array: { values: new Float32Array(600000), shape: [300000, 2] } });
        const leiden = await make('b'.repeat(64), 'leiden', { slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'categorical', codes: new Int32Array(1000), categories: ['0'], ordered: false } });
        if (umap.memory === true) postMessage(null);
        else {
          await keptCatalog().setRefs({ id: 'history:spec', kind: 'history', fileKey: umap.fileKey, address: null }, [umap.id]);
          await store.close();
          postMessage({ umap, leiden });
        }
      } catch (error) {
        postMessage('failed: ' + error.message);
      }
    `], { type: 'text/javascript' })), { type: 'module' });
    const kept = await new Promise(resolve => {
      keeper.onmessage = event => resolve(event.data);
    });
    keeper.terminate();
    if (String(kept).startsWith('failed')) throw new Error(`The results were not kept: ${kept}`);
    return kept;
  });
}

/** The files under the computed results' folder, by name. */
async function computedFiles(page) {
  return page.evaluate(async () => {
    const names = [];
    try {
      const parent = await (await navigator.storage.getDirectory()).getDirectoryHandle('cellucid-computed');
      for await (const [, folder] of parent.entries()) for await (const [name] of folder.entries()) names.push(name);
    } catch {
      // No result was ever a file here.
    }
    return names.sort();
  });
}

test.describe('computed results, in a window whose storage lasts', () => {
  test.use({ persistentStorage: true });

  test('a dataset\'s computed data is one row; its results open under it, and one is removed on its own', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await keptCollected(page);
    const kept = await keepComputedResults(page);
    expect(kept, 'a window whose storage lasts gives a worker storage that lasts').not.toBeNull();
    expect(await computedFiles(page)).toEqual([kept.umap.path.split('/').at(-1)]);

    await page.locator('#kept-stores-manage-btn').click();
    const dialog = page.locator('#kept-stores-dialog');
    const section = dialog.locator('.kept-dataset').filter({ hasText: 'tissue.h5ad' });
    const item = section.locator('[data-item-id^="computed:"]');
    await expect(item.locator('.select-item-name')).toHaveText(/2 results/);
    // The results are behind a click: closed, none of them shows.
    const results = section.locator('[data-item-id^="result:"]');
    const header = section.getByRole('button', { name: /Results/ });
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await expect(results.first()).toBeHidden();
    await header.click();
    await expect(results).toHaveCount(2);
    await expect(results.first()).toBeVisible();
    const umap = results.filter({ hasText: 'X_umap' });
    const leiden = results.filter({ hasText: 'leiden' });
    await expect(umap.locator('.select-item-meta')).toContainText('1 saved state');
    await expect(leiden.locator('.select-item-meta')).not.toContainText('saved state');
    // Nothing of the dialog is wider than it: no row wraps or is cut by a scroll bar.
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);

    // One result alone: the other stays, its file with it, and the table stays open.
    await leiden.locator('input').check();
    await page.locator('#kept-stores-remove-selected').click();
    await expect(results).toHaveCount(1);
    await expect(item.locator('.select-item-name')).toHaveText(/1 result/);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(await computedFiles(page)).toEqual([kept.umap.path.split('/').at(-1)]);
    // The row: every result of the dataset, and the file of the one that had one.
    await item.locator('input').first().check();
    await page.locator('#kept-stores-remove-selected').click();
    await expect(section).toHaveCount(0);
    await expect.poll(() => computedFiles(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test.describe('a linked catalog, in a window whose storage lasts', () => {
  test.use({ persistentStorage: true });

  /** The catalog's host: a remote one, so what is read of its files is kept (`helpers/versioned-host.mjs`). */
  const CATALOG = 'https://data.kept-stores.test/catalog/';
  const DATASETS = [
    { id: 'heart', name: 'Developing heart (A)' },
    { id: 'lung', name: 'Developing lung (B)' },
  ];

  /**
   * Serve the catalog and its two files, each a `.zarr.zip` that states its version, of about 1 MB: a listing reads
   * the last 256 KiB of one, so an opening always fetches bytes of its own and keeps them. Of a file the listing
   * read whole, an opening that begins before the listing's copy is closed reads the page's memory and keeps nothing.
   */
  async function serveCatalog(page) {
    const cells = 30_000;
    const files = new Map(DATASETS.map(({ id, name }) => [`${id}.zarr.zip`, anndataZarrZip({
      cells,
      genes: ['g0', 'g1', 'g2'],
      obsm: { X_umap: { data: Float32Array.from({ length: 2 * cells }, (_, i) => Math.sin(i) * 10), columns: 2 } },
      uns: { cellucid: { schema: 1, id, name } },
    })]));
    const catalog = JSON.stringify({ schema: 2, default: 'heart', datasets: DATASETS.map(({ id, name }) => ({ id, name, path: `${id}.zarr.zip` })) });
    const counter = { heads: 0, gets: 0, bytes: 0 };
    await page.route(`${CATALOG}**`, route => {
      const relative = new URL(route.request().url()).pathname.slice(new URL(CATALOG).pathname.length);
      if (relative === 'datasets.json') {
        return route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json; charset=utf-8', body: catalog });
      }
      const bytes = files.get(relative);
      if (bytes !== undefined) return serveVersioned(route, bytes, counter);
      return route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'text/plain', body: `Unexpected request: ${relative}\n` });
    });
    return counter;
  }

  test('each dataset is named as the catalog names it; what the listing read of the one not opened is only listed, uncounted and in use by no tab', async ({ page }, testInfo) => {
    const errors = collectBrowserErrors(page);
    const counter = await serveCatalog(page);
    await page.goto(`/?data=${encodeURIComponent(CATALOG)}&dataset=heart`, { waitUntil: 'domcontentloaded' });
    await expectStarted(page);
    await expect(page.locator('#dataset-name')).toHaveText('Developing heart (A)');
    const keeps = await workersKeepFiles(page);
    await readsKept(page, counter);
    // The listing read the other dataset's file for the picker's counts; once it ends, no tab holds what it kept.
    const parts = () => page.evaluate(async () => {
      const { listKeptStores } = await import('/assets/js/data/anndata/transcode/space.js');
      return (await listKeptStores()).filter(item => item.kind === 'parts').map(item => `${item.name}: ${item.title} · ${item.listed ? 'listed' : 'opened'} · ${item.held}`).sort();
    });
    if (!keeps) {
      // No storage the reader worker can write: nothing of the files is kept.
      expect(await parts()).toEqual([]);
      expect(errors).toEqual([]);
      return;
    }
    await expect.poll(parts, { timeout: 60_000 }).toEqual([
      'heart.zarr.zip: Developing heart (A) · opened · this-tab',
      'lung.zarr.zip: Developing lung (B) · listed · none',
    ]);

    // The row counts the dataset opened; the one only listed is named in its title.
    const text = page.locator('#kept-stores-text');
    await expect(text).toHaveText(/^1 dataset · .+ kept$/);
    await expect(text).toHaveAttribute('title', /^1 dataset · [^·]+ · 1 dataset only listed( · |$)/);
    await lookAtStored(page, testInfo, 'catalog-stored-row', '#kept-stores-line');

    await page.locator('#kept-stores-manage-btn').click();
    const dialog = page.locator('#kept-stores-dialog');
    await expect(dialog).toBeVisible();
    const heart = dialog.locator('.kept-dataset').filter({ hasText: 'Developing heart (A)' });
    const lung = dialog.locator('.kept-dataset').filter({ hasText: 'Developing lung (B)' });
    await expect(heart).toContainText('heart.zarr.zip · data.kept-stores.test');
    await expect(lung).toContainText('lung.zarr.zip · data.kept-stores.test');
    await expect(heart.locator('.select-item-meta')).toContainText('in use by this tab');
    await expect(heart.locator('.select-item-meta')).not.toContainText('only listed');
    await expect(lung.locator('.select-item-meta')).toHaveText(/^only listed · /);
    await expect(lung.locator('.select-item-meta')).not.toContainText('in use');
    // Not in use, so it can be chosen and removed.
    await expect(lung.locator('input[type="checkbox"]')).toBeEnabled();
    await lookAtStored(page, testInfo, 'catalog-stored-dialog', '#kept-stores-dialog');
    expect(errors).toEqual([]);
  });
});
