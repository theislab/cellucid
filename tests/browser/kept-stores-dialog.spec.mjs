/**
 * Session › Open data › Stored and its dialog (`ui/modules/kept-stores-line.js`,
 * `ui/modules/kept-stores-dialog.js`).
 *
 * - The row sums up what is kept ("2 datasets · … kept"); Manage… opens the
 *   dialog, which lists each dataset by its file's name and host with a row
 *   per kind kept; a row an open tab uses cannot be ticked.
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
 * - My datasets (the dataset the address opened is listed) is one row, never
 *   a row per dataset (`my-datasets.spec.mjs`); Remove all forgets it too.
 * - What other code kept (a directory stamped with another code fingerprint)
 *   is never listed or counted, and the app removes it, of every kind, when
 *   its page idles after it starts; what this code kept stays.
 * - A dataset's computed data is one row; Results under it opens the table
 *   of its results, each removed on its own or with the row.
 *
 * What is kept is written as the keepers write it (`transcode/space.js`: a
 * directory with its manifest, and its record in the catalog of kept data,
 * `data/kept/catalog.js`), so the spec needs no large file.
 */

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { keptCollected, keptStoreDirectories } from './helpers/origin-storage.mjs';
import { act } from './helpers/compute-rows.mjs';
import { lookAt } from './helpers/walk.mjs';
import { waitForHistory } from './helpers/state-history.mjs';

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
    const keeper = new Worker(URL.createObjectURL(new Blob([`
      try {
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
    // The gene index is in use by this tab: the row hears it.
    await space.holdTranscodedStore('k3');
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
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  // The Stored row counts it, so Manage… is there for it (a window whose storage does not last says that instead).
  await expect(page.locator('#kept-stores-line')).toBeVisible();
  const lasts = await page.evaluate(async () => (await (await import('/assets/js/data/anndata/transcode/space.js')).keptStoragePlace()).available);
  await expect(page.locator('#kept-stores-text')).toHaveAttribute('title', lasts ? /2 request spacings/ : 'Kept for this tab only');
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
  expect((await act(page, 'stored.remove', { request_spacing: ['nowhere.example.org'] })).refused).toBe('no-target');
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
  // Remove all forgets one kept since (found by a later visit: nothing else is kept, so the row was gone).
  await page.keyboard.press('Escape');
  await page.evaluate(() => localStorage.setItem('cellucid:host-pace:v1', JSON.stringify({ 'https://datasets.example.org': { paceMs: 700, at: Date.now() } })));
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await expect(page.locator('#kept-stores-line')).toBeVisible();
  await manage.click();
  await expect(pace).toHaveCount(1);
  await page.locator('#kept-stores-remove-all').click();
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
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    expect(await pageWritesStorage(page), 'a window whose storage lasts gives the page storage it can write').toBe(true);
    // Nothing kept yet: the row is hidden, or names only the speed opening the sample measured of its host.
    const measured = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('cellucid:host-link:v1') ?? '{}')).length);
    if (measured === 0) await expect(page.locator('#kept-stores-line')).toBeHidden();
    else await expect(page.locator('#kept-stores-text')).toHaveText(`${measured} connection speed${measured === 1 ? '' : 's'}`);
    await rememberHosts(page);
    // Written by hand below, without their keepers' locks: once the page's own idle collection has run.
    await keptCollected(page);
    await keepItems(page);
    await expect(page.locator('#kept-stores-line')).toBeVisible();
    // One line beside Manage… naming the datasets; every kind in its title.
    await expect(page.locator('#kept-stores-text')).toHaveText('2 datasets · 11 MB kept');
    await expect(page.locator('#kept-stores-text')).toHaveAttribute('title', '2 datasets · 11 MB · 2 connection speeds');
    expect(await page.locator('#kept-stores-text').evaluate(text => text.getClientRects().length)).toBe(1);

    const manage = page.locator('#kept-stores-manage-btn');
    await manage.click();
    const dialog = page.locator('#kept-stores-dialog');
    await expect(dialog).toBeVisible();
    const sections = dialog.locator('.kept-dataset:not(.kept-hosts):not(.kept-library):not(.kept-pace)');
    await expect(sections).toHaveCount(2);
    await expect(dialog).not.toContainText('kept-by-other-code.rds');
    await expect(dialog.locator('.kept-library .kept-dataset-facts')).toHaveText('1 dataset opened in this browser');
    const atlas = sections.filter({ hasText: 'atlas.h5ad' });
    await expect(atlas.locator('.kept-dataset-facts')).toHaveText('example.org · 8.0 MB');
    await expect(atlas.locator('.select-item-name')).toHaveText(['Downloaded parts', 'Gene index (X, every cell)', 'Whole download']);
    await expect(atlas.locator('[data-item-id^="parts:"]')).toContainText('saves 2.0 MB next open');
    const indexRow = atlas.locator('[data-item-id^="gene-index:"]');
    await expect(indexRow.locator('input')).toBeDisabled();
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
    await expect(where.locator('dt:text-is("Removed by") + dd')).toHaveText("this dialog, or the browser's Clear site data");

    // Ticked rows go; the row in use stays.
    await expect(page.locator('#kept-stores-remove-selected')).toBeDisabled();
    await atlas.locator('[data-item-id]').filter({ hasText: 'Whole download' }).locator('input').check();
    await page.locator('#kept-stores-remove-selected').click();
    await expect(page.locator('#kept-stores-status')).toHaveText('Removed 1 item.');
    await expect(atlas.locator('[data-item-id]')).toHaveCount(2);
    await expect(page.locator('#kept-stores-text')).toHaveText('2 datasets · 6.0 MB kept');
    // One dataset's whole.
    await sections.filter({ hasText: 'pbmc3k.rds' }).getByRole('button', { name: 'Remove what is kept of pbmc3k.rds' }).click();
    await expect(sections).toHaveCount(1);
    // Remove all: everything no tab uses, and the connection speeds remembered since.
    await rememberHosts(page);
    await page.keyboard.press('Escape');
    await manage.click();
    await expect(hosts).toHaveCount(1);
    await page.locator('#kept-stores-remove-all').click();
    await expect(page.locator('#kept-stores-status')).toHaveText('Removed 1 item. Forgot 1 dataset of My datasets. Forgot the connection speeds of 2 hosts. 1 item in use by an open tab stays until that tab closes.');
    await expect(dialog.locator('.kept-library')).toHaveCount(0);
    await expect(hosts).toHaveCount(0);
    await expect(atlas.locator('[data-item-id]')).toHaveCount(1);
    expect(await page.evaluate(() => localStorage.getItem('cellucid:host-link:v1'))).toBeNull();
    await expect(page.locator('#kept-stores-dialog .kept-dataset').getByRole('button', { name: /^Remove what is kept of/ })).toBeDisabled();
    // Focus stays in the dialog; Escape closes it and gives it back to Manage….
    expect(await page.evaluate(() => document.getElementById('kept-stores-dialog').contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(manage).toBeFocused();
    expect(errors).toEqual([]);
  });

  test('a saved state is listed under its dataset\'s name, and removed when chosen', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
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
    await expect(page.locator('#kept-stores-status')).toHaveText('Removed 1 item.');
    await expect(saved).toHaveCount(0);
    expect(await page.evaluate(async () => (await import('/assets/js/app/history/autosave.js')).listSavedStates().then(list => list.length))).toBe(0);
    await expect(page.locator('#kept-stores-text')).not.toHaveAttribute('title', /saved state/);
    expect(errors).toEqual([]);
  });

  test('what other code kept is removed when the page idles after the app starts, of every kind; what this code kept stays', async ({ page }) => {
    const errors = collectBrowserErrors(page);
    await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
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
    const keeper = new Worker(URL.createObjectURL(new Blob([`
      try {
        const { createComputedStore } = await import('${location.origin}/assets/js/data/kept/computed-store.js');
        const { keptCatalog } = await import('${location.origin}/assets/js/data/kept/catalog.js');
        const store = createComputedStore({ identity: { kind: 'file', name: 'tissue.h5ad', size: 10, lastModified: 5 }, opening: 'spec', about: { name: 'tissue.h5ad', host: null } });
        const make = async (id, method, element) => {
          const claim = await store.claim(id);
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
    await dismissWelcome(page);
    await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
    await keptCollected(page);
    const kept = await keepComputedResults(page);
    expect(kept, 'a window whose storage lasts gives a worker storage that lasts').not.toBeNull();
    expect(await computedFiles(page)).toEqual([`${'a'.repeat(32)}.bin`]);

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
    expect(await computedFiles(page)).toEqual([`${'a'.repeat(32)}.bin`]);
    // The row: every result of the dataset, and the file of the one that had one.
    await item.locator('input').first().check();
    await page.locator('#kept-stores-remove-selected').click();
    await expect(section).toHaveCount(0);
    expect(await computedFiles(page)).toEqual([]);
    expect(errors).toEqual([]);
  });
});
