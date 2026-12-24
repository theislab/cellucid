/**
 * The origin-private file system and Web Locks a dedicated worker (or a
 * page) has, for Node: directories and files on disk under one temporary
 * folder, files written through synchronous access handles (a worker) or
 * writable streams (a page), shared/exclusive locks with `ifAvailable`, and
 * the channels its tabs talk on. Enough for the transcode space
 * (`assets/js/data/anndata/transcode/space.js`) to run as it does in a
 * browser.
 *
 * A file's open handles lock it as a browser's do: a synchronous access
 * handle exclusively, a writable stream shared (the File System standard's
 * locks), and an entry is not removed while it, or anything under it, is
 * locked: `removeEntry` rejects with `NoModificationAllowedError`, as
 * Chromium and Firefox do (the standard's `removeEntry` names no error for
 * it).
 */
import { closeSync, existsSync, mkdirSync, mkdtempSync, openAsBlob, openSync, readdirSync, readSync, rmSync, rmdirSync, statSync, writeSync, ftruncateSync, fsyncSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createFakeIndexedDB, FakeKeyRange } from './fake-indexeddb.mjs';

/** The file a storage's IndexedDB is kept in, in its folder: not an entry of the file system it stands for. */
const INDEXED_DB_FILE = '.indexeddb';

function notFound(name) {
  return new DOMException(`'${name}' was not found.`, 'NotFoundError');
}

function locked(name) {
  return new DOMException(`'${name}' is locked by an open handle.`, 'NoModificationAllowedError');
}

/** Lock `file` (exclusive: a synchronous access handle; shared: a writable stream), as a browser does; what unlocks it. */
function lockFile(context, file, mode) {
  const current = context.locked.get(file);
  if (current !== undefined && (mode === 'exclusive' || current.mode === 'exclusive')) throw locked(path.basename(file));
  if (current === undefined) context.locked.set(file, { mode, count: 1 });
  else current.count++;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const lock = context.locked.get(file);
    if (--lock.count === 0) context.locked.delete(file);
  };
}

/**
 * Open `file` for a handle and lock it (`lockFile`); what closes and unlocks
 * it. A file removed after its `FileSystemFileHandle` was taken opens nothing
 * and fails as a browser's does (`NotFoundError`), with nothing left locked:
 * a file made again at its path, and its folder, stay free.
 */
function openLocked(context, file, mode) {
  const unlock = lockFile(context, file, mode);
  let fd;
  try {
    fd = openSync(file, 'r+');
  } catch (error) {
    unlock();
    throw error?.code === 'ENOENT' ? notFound(path.basename(file)) : error;
  }
  let closed = false;
  return {
    fd,
    close() {
      if (!closed) closeSync(fd);
      closed = true;
      unlock();
    },
  };
}

/** Whether `target`, or a file under it, is locked by an open handle. */
function lockedUnder(context, target) {
  for (const file of context.locked.keys()) if (file === target || file.startsWith(target + path.sep)) return true;
  return false;
}

/** The bytes of every file under `folder` (the storage's IndexedDB aside): what a browser counts as used. */
function bytesUnder(folder) {
  let total = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name === INDEXED_DB_FILE) continue;
    const target = path.join(folder, entry.name);
    total += entry.isDirectory() ? bytesUnder(target) : statSync(target).size;
  }
  return total;
}

/** Refuse a write of `bytes` more that the storage's quota does not hold, as a browser refuses it. */
function chargeQuota(context, bytes) {
  if (context.quota.bytes === null) return;
  if (bytesUnder(context.root) + bytes > context.quota.bytes) {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  }
}

/**
 * A writable stream over one file, as a page's `createWritable()` gives: it
 * takes bytes, a Blob, an `ArrayBuffer` or text. `wholeBuffer`: handed a
 * view, it writes the whole buffer under it, as WebKit's does
 * (`assets/js/utils/file-writable.js`).
 */
function writableStream(file, context) {
  const { wholeBuffer } = context;
  const opened = openLocked(context, file, 'shared');
  const { fd } = opened;
  ftruncateSync(fd, 0);
  let at = 0;
  return {
    async write(data) {
      let view;
      if (data instanceof Blob) view = new Uint8Array(await data.arrayBuffer());
      else if (typeof data === 'string') view = new TextEncoder().encode(data);
      else if (ArrayBuffer.isView(data)) view = wholeBuffer ? new Uint8Array(data.buffer) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      else view = new Uint8Array(data);
      chargeQuota(context, view.length);
      at += writeSync(fd, view, 0, view.length, at);
    },
    async close() {
      opened.close();
    },
    async abort() {
      opened.close();
    },
  };
}

/**
 * `answer()` after `meanwhile(name)`, for a file whose handle is still held
 * then: one let go before its answer came gets none here, which is stricter
 * than any browser is known to be.
 */
async function answerOfHeld(asked, name, meanwhile, answer) {
  await meanwhile(name);
  return asked.deref() === undefined ? new Promise(() => {}) : answer();
}

function fileHandle(file, name, context) {
  const { handles } = context;
  const handle = {
    kind: 'file',
    name,
    async createSyncAccessHandle() {
      const opened = openLocked(context, file, 'exclusive');
      const { fd } = opened;
      return {
        write(view, { at = 0 } = {}) {
          // What a write adds past the file's end counts against the quota.
          chargeQuota(context, Math.max(0, at + view.length - statSync(file).size));
          return writeSync(fd, view, 0, view.length, at);
        },
        read(buffer, { at = 0 } = {}) {
          return readSync(fd, buffer, 0, buffer.length, at);
        },
        truncate(size) {
          ftruncateSync(fd, size);
        },
        getSize() {
          return statSync(file).size;
        },
        flush() {
          fsyncSync(fd);
        },
        close() {
          opened.close();
        },
      };
    },
    async getFile() {
      const blob = await openAsBlob(file);
      return new File([blob], name, { lastModified: statSync(file).mtimeMs });
    },
    async createWritable() {
      return writableStream(file, context);
    },
  };
  // A worker has synchronous access handles; a page writable streams; a
  // page of Safari before 26 neither.
  if (handles !== 'worker') delete handle.createSyncAccessHandle;
  else if (context.meanwhile !== null) {
    const answer = handle.createSyncAccessHandle;
    handle.createSyncAccessHandle = function createSyncAccessHandle() {
      return answerOfHeld(new WeakRef(this), name, context.meanwhile, answer);
    };
  }
  if (handles !== 'page') delete handle.createWritable;
  return handle;
}

function directoryHandle(folder, name, context) {
  return {
    kind: 'directory',
    name,
    async getDirectoryHandle(child, { create = false } = {}) {
      const target = path.join(folder, child);
      try {
        if (!statSync(target).isDirectory()) throw notFound(child);
      } catch (error) {
        if (error instanceof DOMException) throw error;
        if (!create) throw notFound(child);
        mkdirSync(target);
      }
      return directoryHandle(target, child, context);
    },
    async getFileHandle(child, { create = false } = {}) {
      const target = path.join(folder, child);
      try {
        statSync(target);
      } catch {
        if (!create) throw notFound(child);
        closeSync(openSync(target, 'w'));
      }
      return fileHandle(target, child, context);
    },
    async removeEntry(child, { recursive = false } = {}) {
      const target = path.join(folder, child);
      if (!existsSync(target)) throw notFound(child);
      if (lockedUnder(context, target)) throw locked(child);
      if (recursive || !statSync(target).isDirectory()) {
        rmSync(target, { recursive, force: false });
        return;
      }
      // A directory removed without `recursive` goes only when it is empty.
      if (readdirSync(target).length > 0) throw new DOMException(`'${child}' is not empty.`, 'InvalidModificationError');
      rmdirSync(target);
    },
    async *entries() {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (entry.name === INDEXED_DB_FILE) continue;
        const target = path.join(folder, entry.name);
        yield [entry.name, entry.isDirectory() ? directoryHandle(target, entry.name, context) : fileHandle(target, entry.name, context)];
      }
    },
  };
}

/**
 * Web Locks: shared and exclusive, granted in order, `ifAvailable`, `signal`. `lettingGo`: a moment a released lock is
 * held on, as a browser's is. `of(clientId)`: the same locks as another tab or worker asks for them (`query` says who holds one).
 */
export function createLocks({ lettingGo = null } = {}) {
  const held = new Map();
  const waiting = [];
  const compatible = (name, mode) => {
    const current = held.get(name);
    return current === undefined || (mode === 'shared' && current.mode === 'shared');
  };
  const take = (name, mode, client) => {
    const current = held.get(name);
    if (current === undefined) held.set(name, { mode, clients: [client] });
    else current.clients.push(client);
  };
  const give = (name, client) => {
    const { clients } = held.get(name);
    clients.splice(clients.indexOf(client), 1);
    if (clients.length === 0) held.delete(name);
    for (let i = 0; i < waiting.length; i++) {
      const item = waiting[i];
      if (compatible(item.name, item.mode)) {
        waiting.splice(i--, 1);
        item.grant();
      }
    }
  };
  const of = client => ({
    held,
    of,
    /** Every lock held, one entry a holder, as `navigator.locks.query()` answers. */
    async query() {
      return {
        held: [...held].flatMap(([name, { mode, clients }]) => clients.map(clientId => ({ name, mode, clientId }))),
        pending: waiting.map(({ name, mode, clientId }) => ({ name, mode, clientId })),
      };
    },
    request(name, options, callback) {
      if (typeof options === 'function') {
        callback = options;
        options = {};
      }
      const mode = options.mode ?? 'exclusive';
      const run = () => {
        take(name, mode, client);
        return Promise.resolve().then(() => callback({ name, mode })).finally(async () => {
          if (lettingGo !== null) await lettingGo();
          give(name, client);
        });
      };
      if (options.signal?.aborted) return Promise.reject(options.signal.reason);
      if (compatible(name, mode)) return run();
      if (options.ifAvailable) return Promise.resolve().then(() => callback(null));
      return new Promise((resolve, reject) => {
        const asked = { name, mode, clientId: client, grant: () => run().then(resolve, reject) };
        waiting.push(asked);
        options.signal?.addEventListener('abort', () => {
          if (!waiting.includes(asked)) return;
          waiting.splice(waiting.indexOf(asked), 1);
          reject(options.signal.reason);
        });
      });
    },
  });
  return of('node');
}

/** The channels of one site (`BroadcastChannel`): what one of its tabs or workers says, every other hears a task later. */
function createChannels() {
  const open = new Set();
  return class {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      open.add(this);
    }

    postMessage(data) {
      for (const channel of open) if (channel !== this && channel.name === this.name) setImmediate(() => channel.onmessage?.({ data }));
    }

    close() {
      open.delete(this);
    }
  };
}

/** The IndexedDB of each storage folder made here, for as long as the process lives: a later visit of it, in this process, finds what an earlier one recorded. */
const databases = new Map();

/**
 * An environment whose `navigator` has OPFS (on disk) and Web Locks, with
 * the IndexedDB of the same storage (`helpers/fake-indexeddb.mjs`; kept on
 * disk beside the files when the folder was given, so a later process finds
 * it too).
 *
 * @param {{handles?: 'worker'|'page'|'none', root?: string|null, wholeBufferWrites?: boolean, meanwhile?: ((name: string) => Promise<void>|void)|null}} [options] - How
 *   its files are written: synchronous access handles (a dedicated worker, the default),
 *   writable streams (a page), or neither (a page of Safari before 26);
 *   `root`: the folder the storage is in (else a new temporary one);
 *   `wholeBufferWrites`: its writable streams write the whole buffer under a
 *   view handed to them, as WebKit's do;
 *   `meanwhile(name)`: runs between a file's being asked for a synchronous access handle and the answer, which
 *   comes once it is done, and only where the file's handle is still held (`answerOfHeld`)
 * @returns {{environment: Object, root: string, as: (handles: 'worker'|'page'|'none', clientId?: string) => Object, setQuota: (bytes: number|null) => void,
 *   installAsGlobal: () => (() => void), cleanup: () => void}}
 *   `setQuota(bytes)`: from then on the storage holds `bytes` at most: its estimate says so
 *   (its usage what is on disk), and a write past it is refused (`QuotaExceededError`); null: no bound
 */
// The temporary folders made here, removed when the process exits: a test that
// never calls cleanup() leaves nothing behind in the temporary folder.
const madeRoots = new Set();
process.on('exit', () => {
  for (const root of madeRoots) rmSync(root, { recursive: true, force: true });
});

export function opfsOnDisk({ handles = 'worker', root: given = null, wholeBufferWrites = false, meanwhile = null } = {}) {
  // A folder given is kept (a later process opens the same storage: a later visit).
  const root = given ?? mkdtempSync(path.join(tmpdir(), 'cellucid-opfs-'));
  if (given === null) madeRoots.add(root);
  mkdirSync(root, { recursive: true });
  if (!databases.has(root)) databases.set(root, createFakeIndexedDB({ acrossMicrotasks: true, file: given === null ? null : path.join(root, INDEXED_DB_FILE) }));
  const indexedDB = databases.get(root);
  const quota = { bytes: null };
  // The files open handles lock, by path: one storage's, whichever context opened them.
  const lockedFiles = new Map();
  const contextOf = how => ({ handles: how, wholeBuffer: wholeBufferWrites, meanwhile, root, quota, locked: lockedFiles });
  const BroadcastChannel = createChannels();
  const environment = {
    indexedDB,
    IDBKeyRange: FakeKeyRange,
    BroadcastChannel,
    navigator: {
      storage: {
        getDirectory: async () => directoryHandle(root, '', contextOf(handles)),
        estimate: async () => (quota.bytes === null ? { quota: 1e12, usage: 0 } : { quota: quota.bytes, usage: bytesUnder(root) }),
      },
      locks: createLocks(),
    },
  };
  // The same storage and locks as another context sees them: the page and
  // its reader worker write the same files, one way each.
  const as = (other, clientId = 'node') => ({
    indexedDB,
    IDBKeyRange: FakeKeyRange,
    BroadcastChannel,
    navigator: {
      storage: { ...environment.navigator.storage, getDirectory: async () => directoryHandle(root, '', contextOf(other)) },
      get locks() {
        return environment.navigator.locks.of?.(clientId) ?? environment.navigator.locks;
      },
    },
  });
  const cleanup = () => {
    rmSync(root, { recursive: true, force: true });
    madeRoots.delete(root);
    databases.delete(root);
  };
  const setQuota = bytes => {
    quota.bytes = bytes;
  };
  /**
   * Make this storage the realm's own (`globalThis.navigator`'s storage and
   * locks, `globalThis.indexedDB`), as code that names no environment
   * finds a browser's; returns what puts the realm back as it was.
   */
  const installAsGlobal = () => {
    const names = ['navigator', 'indexedDB', 'IDBKeyRange'];
    const before = names.map(name => Object.getOwnPropertyDescriptor(globalThis, name));
    const own = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', { value: { ...own, storage: environment.navigator.storage, get locks() { return environment.navigator.locks; } }, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'indexedDB', { value: indexedDB, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'IDBKeyRange', { value: FakeKeyRange, configurable: true, writable: true });
    return () => names.forEach((name, i) => {
      if (before[i] === undefined) delete globalThis[name];
      else Object.defineProperty(globalThis, name, before[i]);
    });
  };
  return { environment, root, as, setQuota, installAsGlobal, cleanup };
}
