/**
 * A Zarr folder of the datasets checkout opened as a person opens a folder
 * of this computer (Open… › Folder…), for the specs that save into it in
 * place: the folder is written into the origin-private file system and the
 * folder picker hands the page its handle (`private-folder-page.mjs`, the
 * page's side, which the documentation's capture tool shares), then opened
 * here from the Open… menu.
 *
 * And the way back out: the History ⋯ menu's "Save AnnData with this
 * state…" into the folder, as a person saves, and the folder as the save
 * left it, its own files held to their bytes once copied out
 * (`copyFolderOut`) to this machine's disk, where anndata reads it.
 *
 * The specs remove the folder from the private file system after each test
 * (`removeFolder`).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { expect } from './test.mjs';
import { openCollapsedPanels } from './panels.mjs';
import { waitForHistory } from './state-history.mjs';
import { waitForPageAtRest, whenActionsDone } from './dataset-ready.mjs';
import { filesBelow } from './private-folder-page.mjs';
import { nextSaveEnd } from './anndata-copy-file.mjs';

/**
 * The documents a save into a folder rewrites, by their path in the folder (`data/anndata/write/in-place.js`): the
 * consolidated metadata, `obs`'s column order, and Cellucid's records in `uns['cellucid']`. Every other file the folder
 * held keeps its bytes.
 */
const REWRITTEN = [/^\.zmetadata$/, /^obs\/\.zattrs$/, /^uns\/cellucid\//];

/**
 * Open… › Folder…, as a person does: the dataset `name` opens from the folder, its `cells` cells loaded, at rest.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{name: string, cells: number}} dataset
 */
export async function openFolder(page, { name, cells }) {
  await openCollapsedPanels(page);
  await page.locator('#user-data-open-btn').click();
  await page.locator('#user-data-folder-item').click();
  await expect(page.locator('#dataset-name')).toHaveText(name, { timeout: 120_000 });
  await expect.poll(() => page.evaluate(() => window._cellucidState.pointCount), { timeout: 120_000 }).toBe(cells);
  await waitForHistory(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
}

/** The History ⋯ menu's "Save AnnData with this state…", with the keyboard: its dialog. */
export async function chooseSave(page) {
  await page.locator('#state-section').evaluate(section => { section.open = true; });
  const button = page.locator('#history-menu-btn');
  await expect(button).toBeEnabled();
  await button.focus();
  await page.keyboard.press('Enter');
  const item = page.getByRole('menuitem', { name: 'Save AnnData with this state…' });
  await expect(item).toBeVisible();
  await item.focus();
  await page.keyboard.press('Enter');
  return page.locator('dialog.save-anndata-dialog[open]');
}

/**
 * Save into the folder `folder` from the dialogs, as a person does: Save, then Save into the folder; `inspect` is
 * handed the question before it is answered. Answers once the save has ended (`nextSaveEnd`: its card tells the
 * outcome by then): null when it was done, else its failure's words.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} folder
 * @param {{inspect?: (question: import('@playwright/test').Locator) => Promise<void>}} [options]
 * @returns {Promise<string|null>}
 */
export async function saveIntoFolder(page, folder, { inspect = async () => {} } = {}) {
  const ended = await nextSaveEnd(page);
  await (await chooseSave(page)).getByRole('button', { name: 'Save', exact: true }).click();
  const question = page.locator('dialog.save-anndata-dialog[open]');
  await expect(question.locator('h2')).toHaveText(`Save into ${folder}?`);
  await inspect(question);
  await question.getByRole('button', { name: 'Save into the folder' }).click();
  return ended();
}

/**
 * Every file the folder `source` held is in `saved` (the folder copied out after a save into it) with its bytes, but
 * the documents a save into a folder rewrites.
 *
 * @param {string} source
 * @param {string} saved
 */
export async function expectOwnFilesKept(source, saved) {
  const changed = [];
  for (const relative of await filesBelow(source)) {
    const [was, is] = await Promise.all([readFile(path.join(source, relative)), readFile(path.join(saved, relative)).catch(() => null)]);
    if (is === null || !was.equals(is)) changed.push(relative);
  }
  expect(changed.filter(relative => !REWRITTEN.some(pattern => pattern.test(relative))), 'every file of the folder\'s own keeps its bytes').toEqual([]);
}
