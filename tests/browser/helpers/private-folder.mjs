/**
 * A Zarr folder of the datasets checkout opened as a person opens a folder
 * of this computer (Open… › Folder…), for the specs that save into it in
 * place: the folder is written into the origin-private file system and the
 * folder picker hands the page its handle, the interface a local folder's
 * has. A real folder's read-write permission cannot be granted under
 * automation, so the browser's question is answered here, each request
 * recorded (`window.__folderAsked`) with whether the page had the click's
 * user activation then.
 *
 * And the way back out: the folder as the save left it, copied file by file
 * to this machine's disk, where anndata reads it; and the History ⋯ menu's
 * "Save AnnData with this state…" into it, as a person saves.
 *
 * The specs remove the folder from the private file system after each test
 * (`removeFolder`).
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect } from './test.mjs';
import { openCollapsedPanels } from './panels.mjs';
import { waitForHistory } from './state-history.mjs';
import { waitForPageAtRest, whenActionsDone } from './dataset-ready.mjs';

/**
 * The documents a save into a folder rewrites, by their path in the folder (`data/anndata/write/in-place.js`): the
 * consolidated metadata, `obs`'s column order, and Cellucid's records in `uns['cellucid']`. Every other file the folder
 * held keeps its bytes.
 */
const REWRITTEN = [/^\.zmetadata$/, /^obs\/\.zattrs$/, /^uns\/cellucid\//];

/** Files handed to the page, or taken from it, in one evaluation: a measured choice that keeps each message small. */
const FILES_AT_ONCE = 100;

/**
 * The folder at `source` on this machine written into the origin-private file system under the name `folder`.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} source
 * @param {string} folder
 */
export async function writeFolder(page, source, folder) {
  const names = await filesBelow(source);
  for (let start = 0; start < names.length; start += FILES_AT_ONCE) {
    const batch = await Promise.all(names.slice(start, start + FILES_AT_ONCE).map(async relative => [relative, (await readFile(path.join(source, relative))).toString('base64')]));
    await page.evaluate(async ({ folder: name, files }) => {
      const root = await navigator.storage.getDirectory();
      for (const [relative, base64] of files) {
        let directory = await root.getDirectoryHandle(name, { create: true });
        const parts = relative.split('/');
        for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part, { create: true });
        const writable = await (await directory.getFileHandle(parts.at(-1), { create: true })).createWritable();
        await writable.write(Uint8Array.from(atob(base64), character => character.charCodeAt(0)));
        await writable.close();
      }
    }, { folder, files: batch });
  }
}

/**
 * Every file the private folder `folder` holds now, written below `to` on this machine by its path in the folder.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} folder
 * @param {string} to
 */
export async function copyFolderOut(page, folder, to) {
  const names = await page.evaluate(async name => {
    const out = [];
    const walk = async (directory, at) => {
      for await (const [entry, handle] of directory.entries()) {
        const relative = at === '' ? entry : `${at}/${entry}`;
        if (handle.kind === 'directory') await walk(handle, relative);
        else out.push(relative);
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name), '');
    return out;
  }, folder);
  for (let start = 0; start < names.length; start += FILES_AT_ONCE) {
    const batch = await page.evaluate(async ({ folder: name, relatives }) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
      const out = [];
      for (const relative of relatives) {
        const parts = relative.split('/');
        let directory = root;
        for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
        const bytes = new Uint8Array(await (await (await directory.getFileHandle(parts.at(-1))).getFile()).arrayBuffer());
        let text = '';
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        out.push([relative, btoa(text)]);
      }
      return out;
    }, { folder, relatives: names.slice(start, start + FILES_AT_ONCE) });
    for (const [relative, base64] of batch) {
      const at = path.join(to, ...relative.split('/'));
      await mkdir(path.dirname(at), { recursive: true });
      await writeFile(at, Buffer.from(base64, 'base64'));
    }
  }
}

/** The private folder `folder` removed, whatever it holds; nothing when there is none. */
export async function removeFolder(page, folder) {
  await page.evaluate(async name => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(name, { recursive: true }).catch(() => {});
  }, folder).catch(() => {});
}

/**
 * Folder… answered with the private folder's handle; leave to read it given,
 * leave to write it given once asked, each request recorded with whether the
 * page had the click's user activation then (`window.__folderAsked`).
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} folder
 */
export async function answerFolderPicker(page, folder) {
  await page.addInitScript(name => {
    const asked = window.__folderAsked = [];
    let writable = false;
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    FileSystemHandle.prototype.queryPermission = async function queryPermission({ mode } = {}) {
      return mode === 'readwrite' && !writable ? 'prompt' : 'granted';
    };
    FileSystemHandle.prototype.requestPermission = async function requestPermission({ mode } = {}) {
      asked.push({ mode, inClick: navigator.userActivation.isActive });
      if (mode === 'readwrite') writable = true;
      return 'granted';
    };
  }, folder);
}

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
 * handed the question before it is answered.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} folder
 * @param {{inspect?: (question: import('@playwright/test').Locator) => Promise<void>}} [options]
 */
export async function saveIntoFolder(page, folder, { inspect = async () => {} } = {}) {
  await (await chooseSave(page)).getByRole('button', { name: 'Save', exact: true }).click();
  const question = page.locator('dialog.save-anndata-dialog[open]');
  await expect(question.locator('.confirm-dialog-title')).toHaveText(`Save into ${folder}?`);
  await inspect(question);
  await question.getByRole('button', { name: 'Save into the folder' }).click();
}

/** Every file of the folder at `root` on this machine, by its path below it. */
async function filesBelow(root, at = '') {
  const out = [];
  for (const entry of await readdir(path.join(root, at), { withFileTypes: true })) {
    const relative = at === '' ? entry.name : `${at}/${entry.name}`;
    if (entry.isDirectory()) out.push(...await filesBelow(root, relative));
    else out.push(relative);
  }
  return out;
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
