/**
 * A dataset dropped onto the viewer opens through the same path as the file
 * inputs, anything else is refused with a message, and a dropped file never
 * makes the browser leave the page.
 *
 * Drags are synthetic: each test builds a real `DataTransfer` holding real
 * fixture bytes and dispatches `dragenter`, `dragover` and `drop` on the
 * viewer. A synthetic drop carries no file-system entries, so the folder case
 * gives its one item the directory entry a real folder drop would carry,
 * built from the fixture files.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from './helpers/test.mjs';
import {
  H5AD,
  H5AD_PATH,
  START,
  ZARR_FOLDER,
  expectSettledOn,
  observePage,
  openStarted,
  readRecord,
  startUrl,
} from './helpers/dataset-loading.mjs';
import { callUpStart } from './helpers/welcome.mjs';
import {
  createDrag,
  dragAndDrop,
  filePayload,
  folderPayload,
} from './helpers/dataset-drop.mjs';

const OVERLAY = '#dataset-drop-overlay';

test('what can be dropped opens, what cannot is refused', async ({ page }) => {
  const productErrors = await openStarted(page);

  await test.step('the overlay leaves when the drag does', async () => {
    const drag = await createDrag(page, { files: [await filePayload(H5AD_PATH)] });
    const outcome = await dragAndDrop(page, drag, { drop: false });
    expect(outcome.overlayShown).toBe(true);
    // No more dragover: the pointer left the window or the drag was abandoned.
    await expect(page.locator(OVERLAY)).toBeHidden();
    await expectSettledOn(page, START);
  });

  for (const { title, payload, message } of [
    {
      title: 'a file that is not a dataset',
      payload: async () => ({
        files: [{ name: 'notes.txt', base64: Buffer.from('hello').toString('base64') }],
      }),
      message: /"notes\.txt" is not a file Cellucid can open/,
    },
    {
      title: 'two files that are not one dataset',
      payload: async () => ({
        files: [
          await filePayload(H5AD_PATH),
          await filePayload(H5AD_PATH, 'second.loom'),
        ],
      }),
      message: /2 items were dropped, and they do not open together\. Drop one of them\./,
    },
  ]) {
    await test.step(`${title} is refused with a message and nothing changes`, async () => {
      const drag = await createDrag(page, await payload());
      const outcome = await dragAndDrop(page, drag);
      expect(outcome.dropped.defaultPrevented).toBe(true);
      const refusal = page.locator('#notification-center .notification[data-type="error"]')
        .filter({ hasText: message });
      await expect(refusal).toHaveCount(1);
      await expect(page.locator(OVERLAY)).toBeHidden();
      await expectSettledOn(page, START);
      expect(productErrors).toEqual([]);
      // Read and dismissed: no failure is on screen when a dataset is dropped next.
      await refusal.locator('.notification-dismiss').click();
      await expect(refusal).toHaveCount(0);
    });
  }

  // Every failure announced so far is one of the two refusals above: an
  // opening adds none.
  const failuresAnnounced = async () => (await readRecord(page)).notifications
    .filter(entry => entry.type === 'error');
  const refusals = await failuresAnnounced();
  expect(refusals).toHaveLength(2);

  await test.step('a dropped .h5ad file opens like a picked one', async () => {
    const drag = await createDrag(page, { files: [await filePayload(H5AD_PATH)] });
    const outcome = await dragAndDrop(page, drag);
    expect(outcome.over.every(event => event.defaultPrevented)).toBe(true);
    expect(outcome.dropTargetReady).toBe(true);
    expect(outcome.overlayShown).toBe(true);
    expect(outcome.dropped.defaultPrevented).toBe(true);
    await expect(page.locator(OVERLAY)).toBeHidden();
    await expectSettledOn(page, H5AD);
    const { notifications } = await readRecord(page);
    expect(
      notifications.filter(entry => /Opened .+: 120 cells/.test(entry.text)),
    ).toHaveLength(1);
    expect(await failuresAnnounced()).toEqual(refusals);
    expect(productErrors).toEqual([]);
  });

  await test.step('two .h5ad files dropped at once open as one dataset, each a sample', async () => {
    // The same genes; the cells of the second are named otherwise, in as many letters.
    const other = Buffer.from((await readFile(H5AD_PATH)).toString('latin1').replace(/cell(?=_\d{3})/g, 'kell'), 'latin1');
    const drag = await createDrag(page, {
      files: [await filePayload(H5AD_PATH), { name: 'second.h5ad', base64: other.toString('base64') }],
    });
    await dragAndDrop(page, drag);
    await page.getByRole('button', { name: `Both as one dataset · ${2 * H5AD.cells} cells` }).click();
    await expectSettledOn(page, { ...H5AD, name: `${H5AD.name} + second`, cells: 2 * H5AD.cells });
    expect(await failuresAnnounced()).toEqual(refusals);
    expect(productErrors).toEqual([]);
  });

  await test.step('a dropped Zarr store folder opens like a picked one', async () => {
    // Every file of the store, its hidden metadata files (`.zgroup`,
    // `.zattrs`, `.zmetadata`) with the rest, as a real folder drop lists them.
    const files = await folderPayload(ZARR_FOLDER.path);
    expect(files.some(file => file.path.endsWith('/.zmetadata'))).toBe(true);
    const drag = await createDrag(page, {
      folder: { name: path.basename(ZARR_FOLDER.path), files },
    });
    await dragAndDrop(page, drag);
    await expectSettledOn(page, ZARR_FOLDER);
    expect(await failuresAnnounced()).toEqual(refusals);
    expect(productErrors).toEqual([]);
  });
});

test('before the data controls exist a dropped file is refused and never navigates; after, one dropped on the start window closes it', async ({
  page,
}) => {
  const productErrors = await observePage(page);
  // Hold the catalog, so the interface and its drop target are not built yet.
  let releaseCatalog = () => {};
  const catalogHeld = new Promise(resolve => {
    releaseCatalog = resolve;
  });
  await page.route(/\/demo-catalog\/datasets\.json/, async route => {
    await catalogHeld;
    await route.continue().catch(() => {});
  });
  await page.goto(startUrl(), { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#data-source-status')).toContainText(
    'Starting Cellucid',
  );
  const address = page.url();
  const drag = await createDrag(page, { files: [await filePayload(H5AD_PATH)] });
  const early = await dragAndDrop(page, drag);
  // Canceled at the document, offered as "none", and nothing opens.
  expect(early.over.every(event => event.defaultPrevented)).toBe(true);
  expect(early.dropTargetReady).toBe(false);
  expect(early.overlayShown).toBe(false);
  expect(early.dropped.defaultPrevented).toBe(true);
  expect(page.url()).toBe(address);

  releaseCatalog();
  await expectSettledOn(page, START);
  expect(page.url()).toBe(address);
  await callUpStart(page);
  const ready = await dragAndDrop(
    page,
    await createDrag(page, { files: [await filePayload(H5AD_PATH)] }),
  );
  expect(ready.dropTargetReady).toBe(true);
  expect(ready.overlayShown).toBe(true);
  // What the opening asks or tells would wait behind the window.
  await expect(page.locator('#welcome-modal')).toBeHidden();
  await expectSettledOn(page, H5AD);
  expect(productErrors).toEqual([]);
});
