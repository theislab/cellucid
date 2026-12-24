/**
 * Writing the files of a Zarr store into a folder of this computer, through
 * its `FileSystemDirectoryHandle` (the File System Access API): the key sink
 * of a store writer (`writer.js` `ZarrStoreWriter`) and what a writer into a
 * folder needs besides, each a whole file.
 *
 * - `put(key, bytes)`: the file at `key`, made with the folders above it,
 *   written whole: a writable stream (`utils/file-writable.js`, which hands
 *   every engine exactly the bytes) is written and closed, and the browser
 *   replaces the file only when it closes (Chromium writes a swap file
 *   beside it), so the file holds its old bytes or its new bytes, never
 *   part of them. A write that fails is aborted, which leaves the old file.
 * - `replace(key, bytes)`: the file written whole under a name beside it
 *   (`<name>.cellucid-replacing`), then moved over it (a file's `move()`;
 *   a folder has none in Chromium): what a document a reader reads first
 *   (consolidated metadata) is replaced by, so the replacement is one
 *   rename on the disk however the browser writes a stream.
 * - `remove(key)`: a file, or a folder with everything in it; one that is
 *   not there is no error (a save finishing an interrupted one removes what
 *   may be gone).
 * - `file(key)`: the file as it is now (a `File`: its bytes, size and time),
 *   or null.
 *
 * Keys are paths below the store's root, `/` between names (`obs/a/.zarray`,
 * `X/data/c/0`), written exactly as given: a name is never normalized
 * (`data/anndata/write/names.js` chooses names). The folder handles of
 * paths already walked are kept, so a store's many chunk files under one
 * array walk its path once. Calls are made one at a time by the writer;
 * two calls in flight at once never share a folder being made.
 *
 * @module formats/zarr/stores/folder-writer
 */

import { openFileWritable } from '../../../utils/file-writable.js';
import { ContractError } from '../../../utils/errors.js';

/** The suffix of the file a replacement is written to before it is moved over its key's. */
export const REPLACING_SUFFIX = '.cellucid-replacing';

/**
 * @typedef {Object} FolderStoreWriter
 * @property {(key: string, bytes: Uint8Array) => Promise<void>} put
 * @property {(key: string, bytes: Uint8Array) => Promise<void>} replace
 * @property {(key: string) => Promise<boolean>} remove - Whether there was something to remove
 * @property {(key: string) => Promise<File|null>} file
 */

/**
 * @param {FileSystemDirectoryHandle} root - The store's root folder
 * @returns {FolderStoreWriter}
 */
export function folderStoreWriter(root) {
  if (root === null || typeof root !== 'object' || root.kind !== 'directory' || typeof root.getDirectoryHandle !== 'function') {
    throw new ContractError('zarr-folder-handle', 'A Zarr store is written into a folder through its directory handle.');
  }
  /** Folder handles by path below the root (`''` the root), each a promise while it is found or made. */
  const folders = new Map([['', Promise.resolve(root)]]);

  function folderOf(path, create) {
    const known = folders.get(path);
    if (known !== undefined) return known;
    const slash = path.lastIndexOf('/');
    const parent = slash < 0 ? '' : path.slice(0, slash);
    const name = path.slice(slash + 1);
    const folder = folderOf(parent, create).then(handle => handle.getDirectoryHandle(name, { create }));
    folders.set(path, folder);
    // A folder not found (or not made) is looked for again the next time.
    folder.catch(() => folders.delete(path));
    return folder;
  }

  /** The folder holding a key's file, and the file's name. */
  async function placeOf(key, create) {
    const names = key.split('/');
    if (names.some(name => name === '' || name === '.' || name === '..')) throw new ContractError('zarr-folder-key', `'${key}' is not a key of a store's file.`);
    const name = names.pop();
    return { folder: await folderOf(names.join('/'), create), name };
  }

  async function writeWhole(folder, name, bytes) {
    const handle = await folder.getFileHandle(name, { create: true });
    const writable = await openFileWritable(handle);
    try {
      await writable.write(bytes);
      await writable.close();
    } catch (error) {
      // An aborted stream leaves the file as it was; the failure is its reason.
      await writable.abort(error).catch(() => {});
      throw error;
    }
    return handle;
  }

  return Object.freeze({
    async put(key, bytes) {
      const { folder, name } = await placeOf(key, true);
      await writeWhole(folder, name, bytes);
    },

    async replace(key, bytes) {
      const { folder, name } = await placeOf(key, true);
      const written = await writeWhole(folder, name + REPLACING_SUFFIX, bytes);
      if (typeof written.move !== 'function') throw new ContractError('zarr-folder-move-unavailable', 'This browser cannot move a file in a folder, which replacing one needs.');
      await written.move(name);
    },

    async remove(key) {
      let place;
      try {
        place = await placeOf(key, false);
        await place.folder.removeEntry(place.name, { recursive: true });
      } catch (error) {
        if (error?.name === 'NotFoundError') return false;
        throw error;
      }
      // A folder removed takes the handles kept of it and of every folder inside it.
      for (const path of folders.keys()) if (path === key || path.startsWith(`${key}/`)) folders.delete(path);
      return true;
    },

    async file(key) {
      try {
        const { folder, name } = await placeOf(key, false);
        return await (await folder.getFileHandle(name)).getFile();
      } catch (error) {
        if (error?.name === 'NotFoundError' || error?.name === 'TypeMismatchError') return null;
        throw error;
      }
    },
  });
}
