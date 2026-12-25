/**
 * The State panel's way to a session file, as a person takes it: Save… ›
 * Save file writes one (the history, as the dialog opens: every history
 * with its main and shown branches, notes, no conversations), and Open… ›
 * Open a session file… opens the file chooser (inside the click). A session
 * is read back once it is whole (`whenSessionWhole`).
 */
import { expect } from './test.mjs';
import { notificationsMark, notificationsShown } from './what-pages-said.mjs';

/** Where a page's record of its notifications stood when its last session file was asked for. @type {WeakMap<import('@playwright/test').Page, object>} */
const askedAt = new WeakMap();

/** Save… › Save file. Wait for the page's `download` before calling. */
export async function clickSaveSession(page, { chats = false } = {}) {
  await page.locator('#history-share-btn').click();
  await expect(page.locator('#history-share-dialog')).toBeVisible();
  if (chats) await page.locator('#history-share-chats').check();
  await page.locator('#history-share-save').click();
}

/** Open… › Open a session file…. Wait for the page's `filechooser` before calling. */
export async function clickLoadSession(page) {
  askedAt.set(page, await notificationsMark(page));
  await page.locator('#history-load-btn').click();
  await page.locator('#load-state-btn').click();
}

/**
 * Resolves once the session the page puts back is whole: the file asked for
 * last with `clickLoadSession`, or in a document where none was, the work
 * Continue brings back. It is put back part by part (a coloring is there
 * before a filter, a result before the view it colors), and it is no action
 * a page at rest waits for. "Session fully restored" is the load's last
 * word; one that leaves a part out says that instead, and is not waited for
 * here. It waits as long as the test does.
 *
 * @param {import('@playwright/test').Page} page
 */
export async function whenSessionWhole(page) {
  await expect.poll(async () => (await notificationsShown(page, { since: askedAt.get(page) ?? null }))
    .some(({ states }) => states.some(({ text }) => text.includes('Session fully restored'))), { message: 'the session put back is whole', timeout: 0 }).toBe(true);
}
