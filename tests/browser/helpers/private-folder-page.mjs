/**
 * The page's side of a Zarr folder of this computer opened as a person opens
 * a folder (Open… › Folder…), with no test runner in it, so the browser specs
 * (`private-folder.mjs`) and the documentation's capture tool
 * (`cellucid-python/docs/_tooling/screenshots/`) share one: the folder written
 * into the origin-private file system, the folder picker handing the page its
 * handle (the interface a local folder's has), the folder copied back out
 * file by file, and removed. A real folder's read-write permission cannot be
 * granted under automation, so the browser's question is answered here, each
 * request recorded (`window.__folderAsked`) with whether the page had the
 * click's user activation then.
 *
 * A folder of this computer lasts; the private file system of Chromium's
 * off-the-record context (a test context, an Incognito window) loses its
 * files after ten minutes in which nothing uses it. A spec standing a folder
 * here runs in a context that keeps it on the disk
 * (`test.use({ persistentStorage: true })`, `helpers/test.mjs`).
 *
 * Each function takes a Playwright page and imports nothing from the test
 * runner: a caller that is no spec (a scenario of the capture tool) imports
 * this module by its path in the web repository.
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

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

/** Every file of the folder at `root` on this machine, by its path below it. */
export async function filesBelow(root, at = '') {
  const out = [];
  for (const entry of await readdir(path.join(root, at), { withFileTypes: true })) {
    const relative = at === '' ? entry.name : `${at}/${entry.name}`;
    if (entry.isDirectory()) out.push(...await filesBelow(root, relative));
    else out.push(relative);
  }
  return out;
}
