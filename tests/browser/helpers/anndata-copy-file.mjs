/**
 * "Save AnnData with this state…" taken as a person takes it (the History
 * ⋯ menu, by the keyboard), and the bytes of the copy it wrote: where the
 * browser gives the page a save dialog (Chromium) the dialog is stubbed
 * with a file of this origin's private storage, elsewhere the copy is a
 * download.
 */
import { readFile } from 'node:fs/promises';

import { expect } from './test.mjs';
import { whenNotified } from './what-pages-said.mjs';

/**
 * The next "Save AnnData with this state…" `page` starts, armed before it
 * starts (a person's choice of the menu item, an agent's or a host's call):
 * `ended()` resolves once that save's dispatch has ended, after its job told
 * the outcome on its card ("Saved …", or why not), with null when it was
 * done and its failure's words when it failed. A save takes as long as
 * reading and writing what it saves takes on this machine (a copy is every
 * byte of the dataset), so the save's own end is what a spec waits for, as a
 * person waits for its card, never a fixed time.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<() => Promise<string|null>>}
 */
export async function nextSaveEnd(page) {
  await page.evaluate(() => {
    // The page's own registry, which a page running its bundle (a deployed site) has too.
    const actions = window._cellucidActions;
    let started = null;
    window.__cellucidSaveEnded = new Promise(resolve => {
      const off = actions.subscribe(event => {
        if (event.type !== 'history.anndata.save') return;
        if (started === null) {
          if (event.kind === 'start') started = event.meta;
          return;
        }
        if (event.meta !== started || (event.kind !== 'done' && event.kind !== 'failed')) return;
        off();
        resolve(event.kind === 'done' ? null : String(event.error?.message ?? event.error));
      });
    });
  });
  return () => page.evaluate(() => window.__cellucidSaveEnded);
}

/**
 * @param {import('@playwright/test').Page} page - a page whose dataset is open and at rest
 * @param {string} browserName
 * @returns {Promise<Buffer>} the `.zarr.zip`
 */
export async function saveAnnDataCopy(page, browserName) {
  await page.locator('#state-section').evaluate(section => { section.open = true; });
  const dialog = browserName === 'chromium';
  if (dialog) {
    await page.evaluate(() => {
      window.__copyNames = [];
      window.showSaveFilePicker = async ({ suggestedName }) => {
        window.__copyNames.push(suggestedName);
        return (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true });
      };
    });
  }
  const downloaded = dialog ? null : page.waitForEvent('download');
  const ended = await nextSaveEnd(page);
  const button = page.locator('#history-menu-btn');
  await expect(button).toBeEnabled();
  await button.focus();
  await page.keyboard.press('Enter');
  const item = page.getByRole('menuitem', { name: 'Save AnnData with this state…' });
  await expect(item).toBeVisible();
  await item.focus();
  await page.keyboard.press('Enter');
  // Where: a dataset that is no folder of this computer is saved as a new file, chosen already; Save has focus.
  const where = page.locator('dialog.save-anndata-dialog[open]');
  await expect(where.getByRole('radio', { name: 'As a new file (.zarr.zip)' })).toBeChecked();
  await expect(where.getByRole('button', { name: 'Save', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await ended(), 'the save ended without a failure').toBeNull();
  await whenNotified(page, /Saved .*\.zarr\.zip/);
  if (!dialog) return readFile(await (await downloaded).path());
  const base64 = await page.evaluate(async () => {
    const name = window.__copyNames.at(-1);
    const directory = await navigator.storage.getDirectory();
    const bytes = new Uint8Array(await (await (await directory.getFileHandle(name)).getFile()).arrayBuffer());
    await directory.removeEntry(name);
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  });
  return Buffer.from(base64, 'base64');
}

/**
 * What a copy holds under each element named, read with the app's own
 * opener in `page`: `null` when it is not there, else its anndata encoding
 * and its shape (a column: its length).
 *
 * @param {import('@playwright/test').Page} page
 * @param {Buffer} bytes
 * @param {Array<{slot: string, key: string}>} elements
 * @returns {Promise<Array<{encoding: string, shape: number[]}|null>>}
 */
export function copyElements(page, bytes, elements) {
  return page.evaluate(async ({ base64, elements }) => {
    const { openDatasetStore } = await import('/assets/js/data/anndata/open.js');
    const copy = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const { root } = await openDatasetStore({ source: { file: new File([copy], 'copy.zarr.zip') } }, { decodedChunkCacheBytes: 64 * 1024 * 1024 });
    await root.load();
    return elements.map(({ slot, key }) => {
      const node = root.get(`${slot}/${key}`);
      if (node === null || node === undefined) return null;
      const encoding = node.attrs?.['encoding-type'] ?? null;
      const shape = Array.from(node.attrs?.shape ?? node.shape ?? node.get?.('codes')?.shape ?? []);
      return { encoding, shape };
    });
  }, { base64: bytes.toString('base64'), elements });
}
