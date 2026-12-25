/**
 * A folder of this disk, or of the memory volume (`volume.mjs`), behind a
 * `FileSystemDirectoryHandle` that behaves as Chromium's does, for the writers that write into a folder
 * (`formats/zarr/stores/folder-writer.js`, `data/anndata/write/in-place.js`):
 *
 * - `getDirectoryHandle` and `getFileHandle` find an entry, or make it with
 *   `{create: true}`; a name Chromium refuses is refused;
 * - a file's writable stream writes into a swap file beside it
 *   (`<name>.crswap`) and moves it over the file on `close()`, so the file
 *   holds its old bytes or its new ones; `abort()` removes the swap file;
 * - a file moves (`move(name)`, over a file of that name); a folder has no
 *   `move()`;
 * - `removeEntry(name, {recursive})` removes a file, or a folder with what it
 *   holds, entry by entry, innermost first, as a disk does; a file a writable
 *   stream of the page has open, or a folder holding one, is not removed
 *   (`NoModificationAllowedError`: the stream locks its file, as Chromium's
 *   does);
 *
 * **A failure, or a crash, at any operation.** `diskOperations({crashAt})`
 * makes the `n`-th operation that changes the disk (an entry made, a stream
 * opened, a write, a close, an abort, a move, one entry removed) throw, and
 * every operation after it, a read too: what a page that died there leaves,
 * with nothing after it run. `fail(kind, name)`, when set, is asked before
 * each such operation and may throw: one operation fails, and the page goes
 * on. `operations()` counts the operations a run made.
 *
 * @module tests/helpers/folder-handle
 */
import { tmpdir } from 'node:os';
import path from 'node:path';

import { relativePath } from '../../scripts/lib/relative-path.mjs';
import { MEMORY_ROOT, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from './volume.mjs';

/** A disk's error, as Chromium names it. */
function domError(name, message) {
  return new DOMException(message, name);
}

/** Chromium refuses these names for an entry of a folder. */
function checkName(name) {
  if (typeof name !== 'string' || name === '' || name === '.' || name === '..' || /[/\\]/.test(name)) {
    throw new TypeError(`Name is not allowed: '${name}'.`);
  }
}

/**
 * The operations of a folder's handles, counted, with a crash at one of
 * them (none by default) and a failure where `fail` throws.
 *
 * @param {{crashAt?: number|null, fail?: ((kind: string, name: string) => void)|null}} [options]
 */
export function diskOperations({ crashAt = null, fail = null } = {}) {
  let count = 0;
  let dead = false;
  return {
    fail,
    /** The page's open writable streams, by the path of the file each writes. */
    streams: new Map(),
    /** Before an operation that changes the disk: its kind and the entry's name. */
    change(kind, name) {
      const what = `${kind} ${name}`;
      if (dead) throw domError('InvalidStateError', `The page is gone (${what}).`);
      count++;
      if (crashAt !== null && count === crashAt) {
        dead = true;
        throw Object.assign(domError('AbortError', `Crashed at operation ${count} (${what}).`), { crashedAt: count });
      }
      this.fail?.(kind, name);
    },
    /** Before an operation that only reads. */
    read(what) {
      if (dead) throw domError('InvalidStateError', `The page is gone (${what}).`);
    },
    operations: () => count,
    get crashed() { return dead; },
  };
}

/**
 * A `FileSystemDirectoryHandle` over `directory`.
 *
 * @param {string} directory
 * @param {ReturnType<typeof diskOperations>} [disk]
 */
export function folderHandle(directory, disk = diskOperations()) {
  return {
    kind: 'directory',
    name: path.basename(directory),
    async getDirectoryHandle(name, { create = false } = {}) {
      checkName(name);
      disk.read(`find ${name}`);
      const target = path.join(directory, name);
      let stats = null;
      try { stats = statSync(target); } catch { /* absent */ }
      if (stats !== null && !stats.isDirectory()) throw domError('TypeMismatchError', `${name} is a file.`);
      if (stats === null) {
        if (!create) throw domError('NotFoundError', `${name} is not there.`);
        disk.change('make folder', name);
        mkdirSync(target);
      }
      return folderHandle(target, disk);
    },
    async getFileHandle(name, { create = false } = {}) {
      checkName(name);
      disk.read(`find ${name}`);
      const target = path.join(directory, name);
      let stats = null;
      try { stats = statSync(target); } catch { /* absent */ }
      if (stats !== null && stats.isDirectory()) throw domError('TypeMismatchError', `${name} is a folder.`);
      if (stats === null) {
        if (!create) throw domError('NotFoundError', `${name} is not there.`);
        disk.change('make file', name);
        writeFileSync(target, new Uint8Array(0));
      }
      return fileHandle(directory, name, disk);
    },
    async removeEntry(name, { recursive = false } = {}) {
      checkName(name);
      disk.read(`find ${name}`);
      const target = path.join(directory, name);
      let stats;
      try { stats = statSync(target); } catch { throw domError('NotFoundError', `${name} is not there.`); }
      if (stats.isDirectory() && !recursive && readdirSync(target).length > 0) throw domError('InvalidModificationError', `${name} is not empty.`);
      for (const [file, open] of disk.streams) {
        if (open > 0 && (file === target || file.startsWith(`${target}${path.sep}`))) {
          throw domError('NoModificationAllowedError', `${name} is locked by an open writable stream (${relativePath(directory, file)}).`);
        }
      }
      removeTree(target, disk);
    },
    async *entries() {
      disk.read('list');
      for (const name of readdirSync(directory)) {
        const full = path.join(directory, name);
        yield [name, statSync(full).isDirectory() ? folderHandle(full, disk) : fileHandle(directory, name, disk)];
      }
    },
  };
}

/** Remove a file, or a folder entry by entry, innermost first: each entry one operation. */
function removeTree(target, disk) {
  if (statSync(target).isDirectory()) {
    for (const name of readdirSync(target)) removeTree(path.join(target, name), disk);
    disk.change('remove folder', path.basename(target));
    rmdirSync(target);
  } else {
    disk.change('remove', path.basename(target));
    unlinkSync(target);
  }
}

function fileHandle(directory, initialName, disk) {
  let name = initialName;
  return {
    kind: 'file',
    get name() { return name; },
    async getFile() {
      disk.read(`read ${name}`);
      const target = path.join(directory, name);
      return new File([readFileSync(target)], name, { lastModified: Math.trunc(statSync(target).mtimeMs) });
    },
    async createWritable() {
      disk.change('open', name);
      const target = path.join(directory, name);
      const swap = `${target}.crswap`;
      const parts = [];
      let open = true;
      writeFileSync(swap, new Uint8Array(0));
      disk.streams.set(target, (disk.streams.get(target) ?? 0) + 1);
      const release = () => disk.streams.set(target, disk.streams.get(target) - 1);
      return {
        async write(data) {
          disk.change('write', name);
          const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
          parts.push(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
          writeFileSync(swap, Buffer.concat(parts));
        },
        async close() {
          if (!open) throw new TypeError('The stream is closed.');
          disk.change('close', name);
          open = false;
          release();
          renameSync(swap, target);
        },
        async abort() {
          disk.change('abort', name);
          if (open) release();
          open = false;
          rmSync(swap, { force: true });
        },
      };
    },
    async move(newName) {
      checkName(newName);
      disk.change('move', name);
      renameSync(path.join(directory, name), path.join(directory, newName));
      name = newName;
    },
  };
}

/**
 * Every file below `directory` as its bytes, by its path with `/`, but a
 * swap file a stream of the browser's left (`*.crswap`, which no reader
 * takes for a file of the store).
 *
 * @param {string} directory
 * @returns {Map<string, Uint8Array>}
 */
export function filesOf(directory) {
  const out = new Map();
  const walk = (folder, prefix) => {
    for (const name of readdirSync(folder).sort()) {
      const full = path.join(folder, name);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
      else if (!name.endsWith('.crswap')) out.set(`${prefix}${name}`, new Uint8Array(readFileSync(full)));
    }
  };
  walk(directory, '');
  return out;
}

/**
 * Every file below `directory` as the app's folder reading lists it: a
 * `File` with its size and time, by its path with `/` (the store's root the
 * folder itself).
 *
 * @param {string} directory
 * @returns {Map<string, File>}
 */
export function folderFiles(directory) {
  const out = new Map();
  for (const [key, bytes] of filesOf(directory)) {
    out.set(key, new File([bytes], path.basename(key), { lastModified: Math.trunc(statSync(path.join(directory, key)).mtimeMs) }));
  }
  return out;
}

/**
 * A new empty folder in the scratch space, removed after the test. The scratch space is the file's own under the
 * runner (`scripts/run-web-tests.mjs` gives each file its `TMPDIR`), removed with the file however it ends: what a
 * stopped or interrupted test left there goes too.
 */
export function scratchFolder(t, prefix = 'cellucid-folder-') {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/**
 * A new empty folder on the memory volume (`volume.mjs`), removed after the test: for a folder only the writers
 * and the app's reader read, which a test copies, crashes and reads again many times.
 */
export function memoryFolder(t, prefix = 'cellucid-folder-') {
  const directory = mkdtempSync(path.join(MEMORY_ROOT, prefix));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** A copy of the folder `from` at `to` (made). */
export function copyFolder(from, to) {
  cpSync(from, to, { recursive: true });
  return to;
}
