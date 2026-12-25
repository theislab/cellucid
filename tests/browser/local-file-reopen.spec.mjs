/**
 * A file or folder opened from this computer reopens with one click, where the
 * browser hands the page a handle of it (Chromium): after
 * a reload, from the empty viewer, and when a session saved on it is
 * loaded. The click is what lets the browser ask for leave to read it again;
 * what the browser already lets be read opens without one: by itself behind
 * the window, and for a session saved on it. Firefox and WebKit give no
 * handle: the file inputs are used, no handle is kept, and the window says
 * that the file is chosen again.
 *
 * File… is answered with a file of the origin-private file system holding
 * the fixture (`helpers/local-file-pickers.mjs`). Leave to read it is the
 * browser's to give. Chromium keeps it across a reload of the tab (a real dropped folder's handle is `granted` after a reload); here it is
 * withheld after the reload, as in a new browser session, so it is asked for
 * in the click, granted, and recorded with whether the page had the click's
 * user activation then. A dropped folder is a real directory drop
 * (Chromium's `Input.dispatchDragEvent`), whose real handle is read again.
 * The handles kept are listed by My datasets (`my-datasets.spec.mjs`).
 */
import path from 'node:path';
import { expect, test } from './helpers/test.mjs';
import {
  H5AD,
  H5AD_PATH,
  NONE,
  START,
  ZARR_FOLDER,
  expectNoFailureAnnounced,
  expectSettledOn,
  observePage,
  openStarted,
  chooseSessionFile,
  readRecord,
} from './helpers/dataset-loading.mjs';
import { expectStarted, holdStart, publishSite, startWays, visitSite } from './helpers/start.mjs';
import { openCollapsedPanels, openSessionSectionsOnLoad } from './helpers/panels.mjs';
import { answerPickers as answerPickersWith, pickWithFileItem } from './helpers/local-file-pickers.mjs';
import { appUrl } from './helpers/origins.mjs';
import { clickSaveSession } from './helpers/session-buttons.mjs';
import { databasesAnswer, silenceDatabases } from './helpers/origin-storage.mjs';

// Cells to open, Genes read for and the data mapping are in the Session
// panel's sections, collapsed by default: open, as a viewer who opened them.
test.beforeEach(async ({ page }) => {
  await openSessionSectionsOnLoad(page);
});

const CHROMIUM_ONLY = 'Only Chromium gives a page handles of the files it opens';
const WITHOUT_HANDLES = 'Chromium gives handles: its own tests cover it';
const NAME = path.basename(H5AD_PATH);
const SESSION_OFFER = `This session was saved on "${NAME}", opened from this computer.`;

/** File… answered with the fixture's file of the origin-private file system. */
function answerPickers(page) {
  return answerPickersWith(page, { name: NAME, url: appUrl('/tests/browser/fixtures/current-ui-smoke.h5ad') });
}

async function reload(page) {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expectSettledOn(page, START);
}

/** The handles kept (`listLocalFiles`): the files of this computer reopened with one click. */
function keptHandles(page) {
  return page.evaluate(async () => (await import('/assets/js/app/library/local-file-handles.js')).listLocalFiles());
}

/** One handle is kept, and My datasets lists its file, to reopen with one click. */
async function expectFileToReopen(page) {
  await expect.poll(async () => (await keptHandles(page)).length).toBe(1);
  await expect.poll(() => page.evaluate(async () => {
    const { listMyDatasets } = await import('/assets/js/app/library/my-datasets.js');
    return (await listMyDatasets()).filter(entry => entry.source.kind === 'file').map(entry => entry.source.name);
  })).toHaveLength(1);
}

/** The dataset `name` is the last opened that My datasets keeps: what the next visit starts from. */
async function expectKeptAsLast(page, name) {
  await expect.poll(() => page.evaluate(async () => {
    const { listMyDatasets } = await import('/assets/js/app/library/my-datasets.js');
    return (await listMyDatasets())[0]?.name ?? null;
  })).toBe(name);
}

function offer(page, text) {
  return page.locator('#notification-center .notification').filter({ hasText: text });
}

/** How many restores were announced as complete in this page. */
async function restores(page) {
  const { notifications } = await readRecord(page);
  return new Set(notifications.filter(entry => /Session fully restored/.test(entry.text)).map(entry => entry.id)).size;
}

test('a file picked in the empty viewer is first there at the next visit, and its click reopens it', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  await answerPickers(page);
  const productErrors = await observePage(page);
  await publishSite(page);
  await visitSite(page);
  await startWays(page).locator('.start-open-file').click();
  await expectSettledOn(page, H5AD);
  // The picker shows every file: a filter would hide those whose ending it refuses (a session file's).
  expect(await page.evaluate(() => window.__pickerAsked)).toEqual([null]);
  await expectFileToReopen(page);

  const first = startWays(page).locator('.start-recent-row').first();
  await visitSite(page);
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
  await expect(page.locator('#dataset-name')).toHaveText(NONE.name);
  await expect(first).toContainText(H5AD.name);
  await first.click();
  await expectSettledOn(page, H5AD);
  // Asked once, for reading, inside the click.
  expect(await page.evaluate(() => window.__reopenAsked)).toEqual([{ mode: 'read', inClick: true }]);

  // Pressed while the page still starts, it is asked in that click too, and the file opens once the page can.
  const start = await holdStart(page);
  await visitSite(page);
  await first.click();
  await expect.poll(() => page.evaluate(() => window.__reopenAsked)).toEqual([{ mode: 'read', inClick: true }]);
  await start.goOn();
  await expectSettledOn(page, H5AD);
  expect(await page.evaluate(() => window.__reopenAsked)).toHaveLength(1);

  // A storage that answers later than anybody waits for it: the start waits no longer, and the click works once it does.
  await silenceDatabases(page, { only: 'cellucid-local-files' });
  await visitSite(page);
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
  await expect(first).toContainText(H5AD.name);
  await databasesAnswer(page);
  await expect(first).not.toContainText('choose it again');
  await first.click();
  await expectSettledOn(page, H5AD);
  await expectNoFailureAnnounced(page);

  await test.step('while that storage gives no answer, what would forget the file says so, and forgets nothing; then it is forgotten', async () => {
    await visitSite(page);
    await expectStarted(page);
    const NO_ANSWER = 'This browser\'s storage gives no answer yet';
    await page.locator('#kept-stores-manage-btn').click();
    await expect(page.locator('#kept-stores-dialog')).toBeVisible();
    await page.locator('#kept-stores-list [data-library-remove]').click();
    const question = page.getByRole('dialog', { name: /My datasets/ });
    await question.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(question).toBeHidden();
    await expect(page.locator('#kept-stores-status')).toContainText(`Not everything could be removed: ${NO_ANSWER}`);
    await expect(page.locator('#kept-stores-list [data-library-remove]')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.locator('#kept-stores-dialog')).toBeHidden();
    await page.locator('#my-datasets-btn').click();
    await page.locator('[data-my-datasets-all]').click();
    const row = page.locator('#my-datasets-dialog .library-row').filter({ hasText: H5AD.name });
    const forget = async () => {
      await row.locator('[data-library-action="forget"]').click();
      await page.locator('#my-datasets-dialog [data-library-action="forget-confirmed"]').click();
    };
    await forget();
    await expect(page.locator('#my-datasets-dialog-status')).toContainText(`${H5AD.name} could not be forgotten: ${NO_ANSWER}`);
    await expect(row).toHaveCount(1);
    await databasesAnswer(page);
    await forget();
    await expect(page.locator('#my-datasets-dialog-status')).toContainText(`Forgot ${H5AD.name}.`);
    await expect(row).toHaveCount(0);
    expect(await keptHandles(page)).toEqual([]);
  });
  // The dialog says why in the console too.
  expect(productErrors.filter(error => !/Forgetting failed/.test(JSON.stringify(error)))).toEqual([]);
});

test('a session saved on a picked file reopens it with one click, then applies; once allowed, without one', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  await answerPickers(page);
  const productErrors = await openStarted(page);
  await pickWithFileItem(page);
  await expectSettledOn(page, H5AD);
  const download = page.waitForEvent('download');
  await clickSaveSession(page);
  const sessionPath = testInfo.outputPath('picked.cellucid-session');
  await (await download).saveAs(sessionPath);

  // The handle is what the page after the reload reopens the file by.
  await expectFileToReopen(page);
  await reload(page);
  await chooseSessionFile(page, sessionPath);
  const reopen = offer(page, SESSION_OFFER);
  await expect(reopen).toHaveCount(1);
  // Nothing is applied before the file is open.
  await expectSettledOn(page, START);
  await reopen.getByRole('button', { name: `Reopen ${NAME}` }).click();
  await expectSettledOn(page, H5AD);
  await expect.poll(() => restores(page)).toBe(1);
  expect(await page.evaluate(() => window.__reopenAsked)).toEqual([{ mode: 'read', inClick: true }]);

  // Another dataset open, the browser already lets the file be read: the
  // session opens it without asking, then applies.
  await page.locator('#dataset-select').selectOption(START.select);
  await expectSettledOn(page, START);
  await chooseSessionFile(page, sessionPath);
  await expectSettledOn(page, H5AD);
  await expect.poll(() => restores(page)).toBe(2);
  expect(await page.evaluate(() => window.__reopenAsked)).toHaveLength(1);
  await expect(offer(page, SESSION_OFFER)).toHaveCount(0);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('a real folder dropped on the viewer keeps its handle, and a session reads the folder again through it', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  const productErrors = await openStarted(page);
  const client = await page.context().newCDPSession(page);
  const box = await page.locator('#glcanvas').boundingBox();
  const data = { items: [], files: [ZARR_FOLDER.path], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await client.send('Input.dispatchDragEvent', {
      type, x: box.x + box.width / 2, y: box.y + box.height / 2, data,
    });
  }
  await expectSettledOn(page, ZARR_FOLDER);
  await openCollapsedPanels(page);
  await expectFileToReopen(page);
  const download = page.waitForEvent('download');
  await clickSaveSession(page);
  const sessionPath = testInfo.outputPath('dropped.cellucid-session');
  await (await download).saveAs(sessionPath);

  await page.locator('#dataset-select').selectOption(START.select);
  await expectSettledOn(page, START);
  await chooseSessionFile(page, sessionPath);
  // Dropped in this page, the folder may be read: no click is asked for.
  await expectSettledOn(page, ZARR_FOLDER);
  await expect.poll(() => restores(page)).toBe(1);

  // The browser still lets it be read at the next visit: it opens by itself.
  await expectKeptAsLast(page, ZARR_FOLDER.name);
  await publishSite(page);
  await visitSite(page);
  await expectSettledOn(page, ZARR_FOLDER);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});

test('without handles, Open… uses the file inputs, and the next visit says the file is chosen again', async ({ page, browserName }) => {
  test.skip(browserName === 'chromium', WITHOUT_HANDLES);
  const productErrors = await openStarted(page);
  await openCollapsedPanels(page);
  // File… takes one file, of the endings the input-format registry opens one file of.
  const accept = await page.evaluate(async () => (await import('/assets/js/data/input-formats.js')).filePickerAccept());
  await expect(page.locator('#user-data-file-input')).toHaveAttribute('accept', accept);
  await page.locator('#user-data-open-btn').click();
  await expect(page.locator('#user-data-open-menu [role="menuitem"] .open-menu-item-label')).toHaveText(['File…', 'Folder…']);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#user-data-file-item').click();
  expect((await chooser).isMultiple()).toBe(false);
  await (await chooser).setFiles(H5AD_PATH);
  await expectSettledOn(page, H5AD);
  await expectKeptAsLast(page, H5AD.name);
  expect(await keptHandles(page)).toEqual([]);

  await publishSite(page);
  await visitSite(page);
  await expect(page.locator('html')).toHaveAttribute('data-startup-phase', 'ready');
  await expect(page.locator('#dataset-name')).toHaveText(NONE.name);
  const row = startWays(page).locator('.start-recent-row').first();
  await expect(row).toContainText(H5AD.name);
  await expect(row).toContainText('File · choose it again');
  const again = page.waitForEvent('filechooser');
  await row.click();
  await (await again).setFiles(H5AD_PATH);
  await expectSettledOn(page, H5AD);

  // Pressed while the page still starts, it asks for the file at once: the browser opens that dialog only shortly after a press.
  const start = await holdStart(page);
  await visitSite(page);
  const early = page.waitForEvent('filechooser');
  await row.click();
  await (await early).setFiles(H5AD_PATH);
  await start.goOn();
  await expectSettledOn(page, H5AD);
  await expectNoFailureAnnounced(page);
  expect(productErrors).toEqual([]);
});
