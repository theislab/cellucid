/**
 * The computed store: where the elements a computation made are kept in
 * this browser, so that a result is computed once and read like stored
 * data from then on. What a kept result is (its layout, its digests, what
 * it is filed under) is `computed-format.js`; this module keeps the
 * results: it writes them, records them in the catalog of kept data
 * (`catalog.js`), finds and opens them, and lets them go. What the page
 * needs of them without writing any (their place in the storage, their
 * listing and removal) is `computed-results.js`.
 *
 * **One result, one blob.** A result's arrays are one file of the
 * origin-private file system, `cellucid-computed/<dataset>/<id>.bin`,
 * written through a synchronous access handle by the one writer there is:
 * the reader worker of the open dataset (`createComputedStore`). Its Zarr
 * documents and small arrays are its `entries` in the catalog. A result
 * whose bytes come to less than `INLINE_RESULT_BYTES` has no file: its blob
 * is kept with its entries (a file that small is counted as a megabyte or
 * more by one engine: measured, 40_decisions_compute.md).
 *
 * **Writing** (`claim` → `put` … → `finish`, or `abort`). `claim(id)` takes
 * the result's writing lock, so two tabs asked for the same result make it
 * once: the second waits and is answered the first one's record. Each `put`
 * stores one element from arrays in hand or handed over by the engine
 * (`handoff.js`: as it arrives over a port; never held whole here), a piece
 * at a time. `finish` writes the record last, so a record names bytes
 * written whole, and a tab that dies before it leaves an intent the idle
 * collection settles (`room.js`).
 *
 * **Room.** Before an element of known size is written the browser's
 * estimate is read, and when it says the bytes do not fit, copies that only
 * spare later work make room (`makeRoomByEstimate`). A write the browser
 * refuses is the limit: room is made in full order and the write made once
 * more; refused again, the result is kept in memory for as long as this
 * store lives (what was written is read back, its file removed) and its
 * record says so (`memory: true`, no `path`). A realm without storage that
 * lasts (no origin-private file system, no IndexedDB) keeps every result
 * that way.
 *
 * **Who holds what.** This store holds the lock of each result it wrote,
 * found or opened (`locks.js`: its path) until `release`, `close`, or the
 * result's removal, so nothing a dataset shows is removed under it; a
 * result is kept by reference (`byReference`): the catalog's holders say
 * which results kept histories and open tabs refer to, and what nothing
 * refers to goes at once (`room.js`). A dataset whose identity names no
 * version keeps its results for this store's life only: they are removed
 * when it closes, or by the idle collection once its tab is gone.
 *
 * **Reading.** `open(id)` answers a result's store root (a Zarr group read
 * through the page checksums, each array on scope rows); a page that does
 * not match its checksum forgets the result, and the read refuses as a
 * read of any result that is not here does (`ComputedNotMade`,
 * `not-made.js`): it is then made again. `read(id, element)` answers one
 * element whole, arrays apart from what names them, for a session file.
 *
 * **References.** `refer(holder, ids, scopes)` says which results of this
 * dataset a holder refers to from now on (a tab: every result a step of
 * its open history names; a saved state: those its kept steps name) and
 * the scopes they are computed on, and removes what it let go that nothing
 * else refers to and no tab holds.
 *
 * **A scope's cells** are kept exactly as long as something names the
 * scope. In the catalog: beside the first result computed on it, or beside
 * the reference of a holder that names it (a result of a session opened as
 * recipes is not made yet, and a reload must still find its cells); the
 * catalog removes a scope with the last record or reference that names it
 * (`catalog.js`). In this store's memory (`scopes`, counted in the working
 * set): only what the catalog does not hold and something still needs
 * here: a scope told for work that has not ended (`noteScope` with
 * `told`: until its result is written, a holder names it, or
 * `releaseScopes` says the work ended without one), one a result kept in
 * memory is computed on, and, where nothing lasts, one the open history
 * names. Whatever ends one of these settles the scope (`settleScope`):
 * written to the catalog when a holder names it, and let go here.
 *
 * @module data/kept/computed-store
 */

import { blobReader, mappedStore, openZarr } from '../../formats/zarr/index.js';
import { KeptCopyDamage, PageChecksums, checkedRead, pageChecksumsOf } from '../../formats/io/page-checks.js';
import { requireHeld, writeAt } from '../../formats/io/sync-access.js';
import { HANDOFF_PIECE_BYTES } from '../../numerics/engine/handoff.js';
import { cancel, isCancellation, throwIfAborted } from '../../utils/abort.js';
import { formatCountOf } from '../../utils/format-units.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { booleanFlags } from '../anndata-value-kinds.js';
import { attributeValue, encodingType } from '../anndata/elements.js';
import { elementPath, slotOf } from '../anndata/element-slots.js';
import { keptAbout } from '../anndata/transcode/kept-format.js';
import { AnnDataStoreWriter } from '../anndata/transcode/zarr-writer.js';
import { encodingAttributes as encoding } from '../anndata/write/element-writer.js';
import { zarrV2Dtype } from '../../formats/zarr/format-v2.js';
import { isArrayNode, isGroup } from '../../formats/store.js';
import { setWorkingSet } from '../memory-budget.js';
import { keptCatalog } from './catalog.js';
import {
  COMPUTED_DIRECTORY, CodeFacts, RESULT_BLOB, ValueFacts, arrayDigest, blobSums, directoryPath, elementDigest, filedUnder,
  isSource, nextArrayStart, requireElementSpec, requireResultId, resultPath, sameElement, sourceLength, sourceType, unsLeaf,
} from './computed-format.js';
import { readSource } from './handoff.js';
import { RESULT_FORMAT, methodFingerprint } from './computed-results.js';
import { ComputedNotMade } from './not-made.js';
import { heldLocks, holdLock, holdShared, storageRoot, whileUnheld, writingLock } from './locks.js';
import { forgetKept, makeRoom, makeRoomByEstimate, removeKept, removeKeptNow, removeUnreferred, storageLeft, writtenByOtherCode } from './room.js';

/**
 * Bytes under which a result's blob is kept with its entries in the
 * catalog, not as a file: a placement, never a bound on a result (measured:
 * 40_decisions_compute.md).
 */
export const INLINE_RESULT_BYTES = 2 ** 20;

/** Bytes of an array in hand that are held with a result's entries (as the transcoders' writer holds them), not laid in its blob. */
const HELD_ARRAY_BYTES = 64 * 1024;

/** The working-set part the results this thread keeps in memory are counted under. */
const MEMORY_PART = 'computed results in memory';
/** The working-set part of the scopes told to a store that no record of the catalog holds yet (`noteScope`). */
const SCOPES_PART = 'computed scopes';

/** What a kept result is called in a message about its bytes. */
const LABEL = 'A computed result';

/**
 * A result's blob while it is written: bytes appended in order, each array
 * from a page boundary. Held in memory while it is small; once it passes
 * `INLINE_RESULT_BYTES` it is a file (`openFile`), or stays in memory where
 * there is none or the browser refuses it room twice.
 */
class ResultBlob {
  /**
   * @param {{openFile: (() => Promise<{access: any, remove: () => Promise<void>}|null>)|null,
   *   makeRoom: (bytes: number) => Promise<number>}} storage
   */
  constructor({ openFile, makeRoom: room }) {
    this._openFile = openFile;
    this._makeRoom = room;
    /** @type {'small'|'file'|'memory'} */
    this.mode = 'small';
    this.end = 0;
    /** Its bytes while it is small (copies), or as Blobs once it is kept in memory. */
    this._parts = [];
    this._file = null;
  }

  /** Append `bytes` (a view of any buffer; copied on the way). */
  async append(bytes) {
    if (bytes.length === 0) return;
    if (this.mode === 'small' && this.end + bytes.length >= INLINE_RESULT_BYTES) await this._outgrow();
    if (this.mode === 'small') this._parts.push(bytes.slice());
    else if (this.mode === 'memory') this._parts.push(new Blob([bytes.slice()]));
    else await this._write(bytes, this.end);
    this.end += bytes.length;
  }

  /** Zeros up to the next page boundary: where the next array starts. */
  async pad() {
    const start = nextArrayStart(this.end);
    if (start > this.end) await this.append(new Uint8Array(start - this.end));
  }

  /** No longer small: to a file where there is one, else kept in memory. */
  async _outgrow() {
    const parts = this._parts;
    this._parts = [];
    const open = async () => {
      try {
        return await this._openFile();
      } catch (error) {
        if (error?.name !== 'QuotaExceededError') return null;
        // A file the browser has no room to make: room is made, and it is asked once more.
        await this._makeRoom(INLINE_RESULT_BYTES);
        return this._openFile().catch(() => null);
      }
    };
    this._file = this._openFile === null ? null : await open();
    if (this._file === null) {
      this.mode = 'memory';
      this._parts = parts.map(part => new Blob([part]));
      return;
    }
    this.mode = 'file';
    let at = 0;
    for (const part of parts) {
      await this._write(part, at);
      at += part.length;
      if (this.mode !== 'file') {
        // Refused twice meanwhile: what was written was read back, the rest joins it.
        this._parts.push(...parts.slice(parts.indexOf(part) + 1).map(rest => new Blob([rest])));
        return;
      }
    }
  }

  /** `bytes` at `at` of the file, a piece at a time; a write refused twice moves the blob to memory. */
  async _write(bytes, at) {
    for (let from = 0; from < bytes.length; from += HANDOFF_PIECE_BYTES) {
      const piece = bytes.subarray(from, Math.min(bytes.length, from + HANDOFF_PIECE_BYTES));
      const write = () => {
        writeAt(this._file.access, piece, at + from);
        requireHeld(this._file.access, at + from + piece.length, at + from);
      };
      try {
        write();
      } catch (error) {
        if (error?.name !== 'QuotaExceededError') throw error;
        // The browser's real bound: what nobody holds makes room, and the write is made once more.
        await this._makeRoom(bytes.length - from);
        try {
          write();
        } catch (again) {
          if (again?.name !== 'QuotaExceededError') throw again;
          await this._toMemory(at + from);
          this._parts.push(new Blob([bytes.slice(from)]));
          return;
        }
      }
    }
  }

  /** The file's first `written` bytes read back into memory, and the file removed. */
  async _toMemory(written) {
    const { access, remove } = this._file;
    const parts = [];
    for (let at = 0; at < written; at += HANDOFF_PIECE_BYTES) {
      const piece = new Uint8Array(Math.min(HANDOFF_PIECE_BYTES, written - at));
      access.read(piece, { at });
      parts.push(new Blob([piece]));
    }
    access.close();
    await remove().catch(() => {});
    this._file = null;
    this._parts = parts;
    this.mode = 'memory';
  }

  /**
   * The blob is whole: what reads it back, by how it is kept. `inline`:
   * its bytes, to keep with its entries; `file`: its file, written whole and
   * closed; `memory`: a Blob.
   *
   * @returns {Promise<{mode: 'inline'|'file'|'memory', size: number, inline: Uint8Array|null, blob: Blob|null}>}
   */
  async finish() {
    const size = this.end;
    if (this.mode === 'small') {
      const inline = new Uint8Array(size);
      let at = 0;
      for (const part of this._parts) {
        inline.set(part, at);
        at += part.length;
      }
      this._parts = [];
      return { mode: 'inline', size, inline, blob: null };
    }
    if (this.mode === 'memory') return { mode: 'memory', size, inline: null, blob: new Blob(this._parts) };
    const { access } = this._file;
    requireHeld(access, size);
    access.flush();
    access.close();
    return { mode: 'file', size, inline: null, blob: null };
  }

  /** Stop: its file, if it has one, is closed and removed. */
  async discard() {
    this._parts = [];
    if (this._file === null) return;
    try {
      this._file.access.close();
    } catch {
      // Closed already.
    }
    await this._file.remove().catch(() => {});
    this._file = null;
  }
}

/** A reader of `size` bytes held in memory. */
const bytesReader = bytes => ({ size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) });

/** Entries as the catalog keeps them (a plain record), and back. */
const entriesRecord = entries => Object.fromEntries(entries);
const entriesMap = record => new Map(Object.entries(record));

/**
 * The computed store of one open dataset.
 *
 * @param {{identity: Object|null, opening: string, about?: {name: string|null, host: string|null}|null, environment?: Object,
 *   betweenPieces?: () => Promise<void>}} dataset -
 *   `identity`: the dataset's (null: none, its results are kept in memory); `opening`: the opening's own
 *   name (what a dataset without a version is filed under); `about`: what the file is, for the Stored
 *   dialog (`keptAbout`: its name and host, never a link); `betweenPieces`: awaited after each piece of an
 *   array is stored, so that what this thread is also asked for runs meanwhile (by default, the next task)
 */
export function createComputedStore({ identity, opening, about = null, environment = globalThis, betweenPieces = yieldToMacrotask }) {
  const locks = environment?.navigator?.locks;
  const catalog = keptCatalog(environment);
  /** What the dataset's results are filed under, and the folder they are in (null: kept in memory only). */
  let filing = null;
  /** The writes under way, by token. */
  const writes = new Map();
  let nextWrite = 1;
  /** The results kept in memory: `{record, entries, sums, reader}` by id. */
  const memory = new Map();
  /** The lock of each kept result this store holds, by id: what lets it go. */
  const held = new Map();
  /**
   * The scopes this store holds the cells of, by digest (the module's
   * note): `{scope, tells}`, `tells` how many times work that has not ended
   * told it.
   */
  const scopes = new Map();
  /** The scopes each holder told through this store names, by the holder's id (`refer`). */
  const namedBy = new Map();
  const named = digest => [...namedBy.values()].some(digests => digests.has(digest));
  let closed = false;
  /** Ends with this store: an array awaited over a port is awaited no longer than the dataset is open. */
  const life = new AbortController();

  const countMemory = () => {
    let bytes = 0;
    for (const { record } of memory.values()) bytes += record.bytes;
    setWorkingSet(MEMORY_PART, bytes);
  };
  const countScopes = () => {
    let bytes = 0;
    for (const { scope } of scopes.values()) bytes += scope.cells?.byteLength ?? 0;
    setWorkingSet(SCOPES_PART, bytes);
  };

  /** Where results are filed, with the folder they are written in and this store's hold on it; `folder` null where nothing lasts. */
  const filed = () => {
    filing ??= (async () => {
      const none = () => Promise.resolve();
      if (identity === null || identity === undefined) return { fileKey: null, address: null, persist: false, directory: null, file: null, folder: null, release: none };
      const under = await filedUnder(identity, opening);
      const root = (await catalog.lasts()) ? await storageRoot(environment) : null;
      if (root === null) return { ...under, folder: null, release: none };
      try {
        // Held for this store's life: a folder somebody writes or reads in is not removed for being empty.
        const release = await holdShared(locks, directoryPath(under.directory));
        const folder = await (await root.getDirectoryHandle(COMPUTED_DIRECTORY, { create: true })).getDirectoryHandle(under.directory, { create: true });
        return { ...under, folder, release };
      } catch {
        // A context that may hold no lock, or write no folder: its results are kept in memory.
        return { ...under, folder: null, release: none };
      }
    })();
    return filing;
  };

  const requireOpen = () => {
    if (closed) throw new Error('The dataset these results are of is no longer open.');
  };

  const writeOf = token => {
    const write = writes.get(token);
    if (write === undefined) throw new Error('This result is no longer being written (it was finished, stopped, or its dataset closed).');
    // An element that failed part-way left bytes of its own in the result: the result is written again from its start.
    if (write.broken) throw new Error('An element of this result failed while it was stored: stop this write and store the result again.');
    return write;
  };

  /**
   * The record of the kept result `id` that this code reads, or null: one
   * read of the catalog. The store's first question, like its first write,
   * also files it (`filed`: the catalog's database, the storage's root, and
   * its folder with this store's hold on it), once for all that follow.
   */
  async function recordOf(id) {
    if (memory.has(id)) return memory.get(id).record;
    const where = await filed();
    if (where.folder === null) return null;
    const record = await catalog.byPath(resultPath(where.directory, id));
    return record !== null && record.id === id && !writtenByOtherCode(record) ? record : null;
  }

  /**
   * Settle the scope `digest` this store holds the cells of (the module's
   * note): nothing happens while work that told it has not ended, or a
   * result kept in memory is computed on it. Else its cells are written to
   * the catalog when a holder names it and the catalog lacks them, and this
   * store's copy goes: unless nothing lasts here and the open history
   * still names it. Never throws.
   */
  async function settleScope(digest) {
    const entry = scopes.get(digest);
    if (entry === undefined || entry.tells > 0) return;
    for (const { record } of memory.values()) if (record.recipe?.scope?.cells === digest) return;
    try {
      const where = await filed();
      if (where.folder === null) {
        if (named(digest)) return;
      } else if (named(digest) && await catalog.scope(where.fileKey, digest) === null) {
        // Named by a holder told before these cells were here: beside its reference from now on.
        for (const [id, digests] of namedBy) {
          if (digests.has(digest)) await catalog.keepScope({ id, fileKey: where.fileKey }, entry.scope);
        }
      }
    } catch {
      // The catalog could not be asked: the cells stay here, settled the next time.
      return;
    }
    // Told again meanwhile, or another copy: what is here now is not what was settled.
    if (scopes.get(digest) === entry && entry.tells === 0 && scopes.delete(digest)) countScopes();
  }

  /** Hold the kept result at `path` for this store (once). */
  async function hold(id, path) {
    if (!held.has(id)) held.set(id, await holdShared(locks, path));
  }

  /**
   * Start writing the result `id`, or answer the record of the one kept.
   *
   * @param {string} id
   * @returns {Promise<{record: Object}|{write: number}>}
   */
  async function claim(id) {
    requireOpen();
    requireResultId(id);
    if (memory.has(id)) return { record: memory.get(id).record };
    const where = await filed();
    const begin = (path, release, releaseWriting) => {
      const token = nextWrite++;
      const blob = new ResultBlob({
        openFile: path === null ? null : async () => {
          const name = path.slice(path.lastIndexOf('/') + 1);
          const handle = await where.folder.getFileHandle(name, { create: true });
          if (typeof handle.createSyncAccessHandle !== 'function') return null;
          const access = await handle.createSyncAccessHandle();
          // Bytes a forgotten result left under this name (found damaged while a tab held it) are not this one's.
          access.truncate(0);
          return { access, remove: () => where.folder.removeEntry(name) };
        },
        makeRoom: bytes => makeRoom(environment, Math.max(1, bytes)),
      });
      const write = { id, path, blob, release, releaseWriting, elements: [], groups: new Set(), sums: [], held: 0, began: Date.now(), busy: false, broken: false };
      // Arrays the element writer lays in the blob itself (text past what it holds) go through the same pages.
      write.writer = new AnnDataStoreWriter(/** @type {any} */ ({ put: async bytes => (await layArray(write, bytes)).region }));
      write.writer.group('', {});
      writes.set(token, write);
      return { write: token };
    };
    if (where.folder === null) return begin(null, () => {}, () => {});
    const path = resultPath(where.directory, id);
    let release = () => {};
    let releaseWriting = () => {};
    try {
      release = await holdShared(locks, path);
      // Another tab writing the same result holds this: its record answers once it is done.
      releaseWriting = await holdLock(locks, writingLock(path), { mode: 'exclusive' });
    } catch {
      release();
      return begin(null, () => {}, () => {});
    }
    try {
      const kept = await catalog.byPath(path);
      if (kept !== null && kept.id === id && !writtenByOtherCode(kept)) {
        releaseWriting();
        if (held.has(id)) release();
        else held.set(id, release);
        await catalog.touch([path]).catch(() => {});
        return { record: kept };
      }
      if (kept !== null) {
        // Written by other code: made again in its place, unless a tab of that code still reads it.
        const holders = (await heldLocks(locks)).get(path) ?? 0;
        if (holders > 1) {
          releaseWriting();
          release();
          return begin(null, () => {}, () => {});
        }
        await removeKeptNow(environment, path);
      }
      await catalog.begin({ path });
      return begin(path, release, releaseWriting);
    } catch (error) {
      releaseWriting();
      release();
      throw error;
    }
  }

  /** Lay `bytes` in a write's blob as one array, from a page boundary: its region and its page checksums. */
  async function layArray(write, bytes) {
    await write.blob.pad();
    const offset = write.blob.end;
    const sums = pageChecksumsOf(bytes);
    await write.blob.append(bytes);
    await write.blob.pad();
    for (const sum of blobSums(sums, bytes.length)) write.sums.push(sum);
    return { region: { store: RESULT_BLOB, offset, byteLength: bytes.length }, sums };
  }

  /**
   * Store one array of an element from its source: laid in the blob a piece
   * at a time as it is read (each piece through `convert`, which may
   * narrow it), or handed to the element writer to hold when it is small
   * and in hand.
   *
   * @returns {Promise<{part: Object, dtype: string, length: number, bytes: number, sums: Uint32Array}>} `part`: what the
   *   element writer takes (`{region, dtype}`, or the values in hand)
   */
  async function storeArray(write, source, { row = 1, convert = null, dtype = null, signal = null } = {}) {
    if (ArrayBuffer.isView(source) && source.byteLength <= HELD_ARRAY_BYTES) {
      const values = convert === null ? source : convert(source);
      const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
      write.held += bytes.length;
      return { part: values, dtype: dtype ?? zarrV2Dtype(values), length: values.length, bytes: bytes.length, sums: pageChecksumsOf(bytes) };
    }
    await write.blob.pad();
    const offset = write.blob.end;
    const sums = new PageChecksums();
    let type = dtype;
    const length = await readSource(source, async values => {
      const made = convert === null ? values : convert(values);
      type ??= zarrV2Dtype(made);
      const bytes = new Uint8Array(made.buffer, made.byteOffset, made.byteLength);
      sums.add(bytes);
      await write.blob.append(bytes);
      // Between pieces the reader's other work runs: a view is read while a result is stored.
      await betweenPieces();
    }, { signal, row });
    const byteLength = write.blob.end - offset;
    await write.blob.pad();
    const own = sums.finish();
    for (const sum of blobSums(own, byteLength)) write.sums.push(sum);
    type ??= zarrV2Dtype(new (sourceType(source))(0));
    return { part: { region: { store: RESULT_BLOB, offset, byteLength }, dtype: type }, dtype: type, length, bytes: byteLength, sums: own };
  }

  /** The groups an element's path lies under, made once a write. */
  function parents(write, path, kind) {
    const names = path.split('/').slice(0, -1);
    let at = '';
    for (const name of names) {
      at = at === '' ? name : `${at}/${name}`;
      if (write.groups.has(at)) continue;
      write.groups.add(at);
      // The slot an element is in is a mapping (`obsm`, `obsp`, `varm`, `uns`); every other folder on the way is a plain group.
      if (at === names.join('/') && kind !== 'column') write.writer.dict(at);
      else write.writer.group(at, {});
    }
  }

  /** A sparse matrix's arrays stored, and what is said of it: its written spec, its digest parts, its bytes. */
  async function storeSparse(write, sparse, signal) {
    const indptr = await storeArray(write, sparse.indptr, { signal });
    const indices = await storeArray(write, sparse.indices, { signal });
    const data = await storeArray(write, sparse.data, { signal });
    if (indices.length !== data.length) throw new RangeError(`A sparse matrix has ${formatCountOf(indices.length, 'index', 'indices')} for ${formatCountOf(data.length, 'value')}.`);
    const digestOf = array => arrayDigest({ dtype: array.dtype, shape: [array.length], sums: array.sums });
    return {
      written: { format: sparse.format, shape: sparse.shape, indptr: partOf(indptr), indices: partOf(indices), data: partOf(data) },
      said: { encoding: `${sparse.format}_matrix`, shape: sparse.shape, indptr: await digestOf(indptr), indices: await digestOf(indices), data: await digestOf(data) },
      bytes: indptr.bytes + indices.bytes + data.bytes,
      about: { encoding: `${sparse.format}_matrix`, dtype: data.dtype, shape: sparse.shape, nnz: data.length },
    };
  }

  /** What the element writer's `sparse` and `array` take of a stored array: its region with its dtype, or its values in hand. */
  const partOf = stored => (ArrayBuffer.isView(stored.part) ? { values: stored.part } : stored.part);

  /**
   * An `uns` value written under `path`: records as mappings, JSON leaves as
   * the element writer writes them, arrays and sparse matrices stored as
   * they are. What is said of it for its digest, its bytes, and whether it
   * is JSON alone.
   */
  async function storeUns(write, path, value, signal) {
    const leaf = unsLeaf(value, `uns '${path}'`);
    if (leaf?.sparse !== undefined) {
      const stored = await storeSparse(write, leaf.sparse, signal);
      await write.writer.sparse(path, stored.written);
      return { said: stored.said, bytes: stored.bytes, json: false };
    }
    // A list of numbers is an array of them, as the element writer writes one.
    const numbers = Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'number');
    if (leaf?.array !== undefined || numbers) {
      const source = numbers ? Float64Array.from(value) : leaf.array;
      const shape = numbers ? [value.length] : leaf.shape;
      const stored = await storeArray(write, source, { row: shape.slice(1).reduce((product, extent) => product * extent, 1) || 1, signal });
      if (shape.reduce((product, extent) => product * extent, 1) !== stored.length) throw new RangeError(`uns '${path}' has ${formatCountOf(stored.length, 'value')} for a shape of ${shape.join(' × ')}.`);
      await write.writer.array(path, { ...partOf(stored), dtype: stored.dtype, shape });
      return { said: { encoding: 'array', values: await arrayDigest({ dtype: stored.dtype, shape, sums: stored.sums }) }, bytes: stored.bytes, json: numbers };
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype) {
      write.writer.dict(path);
      const said = {};
      let bytes = 0;
      let json = true;
      for (const [name, item] of Object.entries(value)) {
        if (item === null || item === undefined) continue;
        const stored = await storeUns(write, `${path}/${name}`, item, signal);
        said[name] = stored.said;
        bytes += stored.bytes;
        json &&= stored.json;
      }
      return { said: { encoding: 'dict', items: said }, bytes, json };
    }
    await write.writer.unsValue(path, value);
    return { said: { encoding: 'json', value }, bytes: 0, json: true };
  }

  /**
   * Store one element of the result being written.
   *
   * @param {number} token - `claim`'s `write`
   * @param {import('./computed-format.js').ElementSpec} raw
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{slot: string, key: string, modality: string|null, role: string, digest: string, bytes: number, about: Object}>}
   */
  async function put(token, raw, { signal = null } = {}) {
    requireOpen();
    const write = writeOf(token);
    const spec = requireElementSpec(raw);
    const what = `${spec.slot}['${spec.key}']`;
    if (write.elements.some(element => sameElement(element, spec))) throw new Error(`${what} is already part of this result.`);
    if (write.busy) throw new Error('A result is written one element at a time.');
    write.busy = true;
    // The caller's signal, and the store's own: a handed array is waited for under both.
    signal = signal === null ? life.signal : AbortSignal.any([signal, life.signal]);
    try {
      throwIfAborted(signal);
      write.broken = true;
      // Room for what is known of its size, as the browser's estimate says it (the write itself is the limit).
      if (write.path !== null) {
        const sources = [];
        const collect = value => {
          if (value === null || typeof value !== 'object') return;
          if (isSource(value)) sources.push(value);
          else for (const item of Object.values(value)) collect(item);
        };
        collect(spec.column ?? spec.array ?? spec.sparse ?? spec.value);
        const needed = sources.reduce((sum, source) => sum + sourceLength(source) * sourceType(source).BYTES_PER_ELEMENT, 0);
        const left = needed > 0 ? await storageLeft(environment) : null;
        if (left !== null && left < needed) await makeRoomByEstimate(environment, needed - left);
      }
      parents(write, spec.path, spec.form);
      let said;
      let bytes;
      let about;
      if (spec.form === 'column') {
        const { column } = spec;
        if (column.kind === 'categorical') {
          const facts = new CodeFacts(column.categories.length, what);
          const codes = await storeArray(write, column.codes, { convert: values => facts.narrow(values), signal });
          await write.writer.column(spec.path, { kind: 'categorical', codes: codes.part, categories: column.categories, ordered: column.ordered }, 'cell');
          said = { encoding: 'categorical', ordered: column.ordered, categories: column.categories, codes: await arrayDigest({ dtype: codes.dtype, shape: [codes.length], sums: codes.sums }) };
          bytes = codes.bytes;
          about = { encoding: 'categorical', dtype: codes.dtype, shape: [codes.length], categories: column.categories, ordered: column.ordered, sizes: facts.sizes, missing: facts.missing };
        } else if (column.kind === 'numbers') {
          const facts = new ValueFacts();
          const values = await storeArray(write, column.values, { convert: piece => (facts.add(piece), piece), signal });
          await write.writer.column(spec.path, ArrayBuffer.isView(values.part) ? { kind: 'numbers', values: values.part } : { kind: 'numbers', ...values.part }, 'cell');
          said = { encoding: 'array', values: await arrayDigest({ dtype: values.dtype, shape: [values.length], sums: values.sums }) };
          bytes = values.bytes;
          about = { encoding: 'array', dtype: values.dtype, shape: [values.length], ...facts.finish() };
        } else {
          const flags = piece => booleanFlags(piece, what);
          const nullable = column.kind !== 'booleans';
          const integers = column.kind === 'nullable-integer';
          const values = await storeArray(write, column.values, { convert: integers ? null : flags, dtype: integers ? null : '|b1', signal });
          const mask = nullable ? await storeArray(write, column.mask, { convert: flags, dtype: '|b1', signal }) : null;
          if (mask !== null && mask.length !== values.length) throw new RangeError(`${what} has a mask of ${formatCountOf(mask.length, 'value')} for its ${formatCountOf(values.length, 'value')}.`);
          await write.writer.column(spec.path, nullable ? { kind: column.kind, values: values.part, mask: mask.part } : { kind: 'booleans', values: values.part }, 'cell');
          const digestOf = array => arrayDigest({ dtype: array.dtype, shape: [array.length], sums: array.sums });
          said = { encoding: nullable ? column.kind : 'array', values: await digestOf(values), ...(mask === null ? {} : { mask: await digestOf(mask) }) };
          bytes = values.bytes + (mask?.bytes ?? 0);
          about = { encoding: nullable ? column.kind : 'array', dtype: values.dtype, shape: [values.length] };
        }
      } else if (spec.form === 'array') {
        const { shape } = spec.array;
        const values = await storeArray(write, spec.array.values, { row: Math.max(1, shape[1]), signal });
        if (values.length !== shape[0] * shape[1]) throw new RangeError(`${what} has ${formatCountOf(values.length, 'value')} for a shape of ${shape.join(' × ')}.`);
        await write.writer.array(spec.path, { ...partOf(values), dtype: values.dtype, shape, attrs: encoding('array', '0.2.0') });
        said = { encoding: 'array', values: await arrayDigest({ dtype: values.dtype, shape, sums: values.sums }) };
        bytes = values.bytes;
        about = { encoding: 'array', dtype: values.dtype, shape };
      } else if (spec.form === 'sparse') {
        const stored = await storeSparse(write, spec.sparse, signal);
        await write.writer.sparse(spec.path, stored.written);
        ({ said, bytes, about } = stored);
      } else {
        const stored = await storeUns(write, spec.path, spec.value, signal);
        said = stored.said;
        bytes = stored.bytes;
        // A value that is JSON alone is all there is of it: a list says it whole, bytes or none.
        about = stored.json ? { encoding: stored.said.encoding === 'dict' ? 'dict' : 'value', value: spec.value } : { encoding: stored.said.encoding === 'dict' ? 'dict' : stored.said.encoding };
      }
      const element = { slot: spec.slot, key: spec.key, modality: spec.modality, role: spec.role, digest: await elementDigest(said), bytes, about };
      write.elements.push(element);
      write.broken = false;
      return element;
    } finally {
      write.busy = false;
    }
  }

  /** A write's locks and its place among the writes under way, let go. */
  function end(token, write) {
    writes.delete(token);
    write.releaseWriting();
  }

  /**
   * The result is whole: its record is written, and answered.
   *
   * @param {number} token
   * @param {{recipe: Object, method: string, summary?: Object, made?: Object}} said - `recipe`: what the values
   *   depend on (its canonical JSON's SHA-256 is the id); `summary`: the numbers a person and an agent read;
   *   `made`: what making it took (`{ms, workers, transport, memoryBits}`), and what making it again would
   *   (`remakeMs`, where that is not what it took: a run that read kept parts of its file, which may be gone
   *   by the time it is made again)
   * @returns {Promise<Object>} Its record
   */
  async function finish(token, { recipe, method, summary = {}, made = {} }) {
    requireOpen();
    const write = writeOf(token);
    if (write.busy) throw new Error('A result is finished once its last element is stored.');
    if (typeof method !== 'string' || method === '') throw new TypeError('A computed result names its method.');
    if (write.elements.length === 0) throw new Error('A computed result holds at least one element.');
    const where = await filed();
    try {
      const { mode, size, inline, blob } = await write.blob.finish();
      const { entries } = write.writer.finish();
      const sums = Uint32Array.from(write.sums);
      const now = Date.now();
      const { remakeMs, ...took } = made;
      const ms = Number.isFinite(took.ms) ? took.ms : null;
      let heldBytes = 0;
      for (const entry of entries.values()) if (entry.bytes !== undefined) heldBytes += entry.bytes.length;
      const kept = mode !== 'memory' && write.path !== null;
      /** @type {import('./computed-format.js').ResultRecord} */
      const record = {
        kind: 'computed',
        id: write.id,
        path: kept ? write.path : null,
        key: where.fileKey,
        fileKey: where.fileKey,
        address: where.address,
        persist: kept && where.persist,
        ...(kept && !where.persist ? { tab: opening } : {}),
        codeFingerprint: RESULT_FORMAT,
        format: RESULT_FORMAT,
        code: methodFingerprint(method),
        bytes: size + heldBytes,
        saves: null,
        used: now,
        createdAt: now,
        // What making it again costs (what the room weighs it by): nothing for values a notebook pushed, which are
        // read back from where they came; else what the run said it would, or what it took.
        cost: { ms: method === 'pushed' ? 0 : Number.isFinite(remakeMs) ? remakeMs : ms },
        rank: method === 'pushed' || write.elements.every(element => element.role === 'intermediate') ? 0 : 1,
        byReference: true,
        item: `computed:${where.fileKey}`,
        file: where.file,
        about: about ?? keptAbout(),
        method,
        recipe,
        elements: write.elements,
        summary,
        made: { ...took, ms, at: now },
        ...(mode === 'inline' ? { inline: true } : {}),
        ...(kept ? {} : { memory: true }),
      };
      const stored = { entries: entriesRecord(entries), sums, size, inline };
      if (kept) {
        const scope = scopes.get(recipe?.scope?.cells)?.scope ?? null;
        // Kept for this store's life only when its dataset names no version: the intent names the folder this store holds.
        await catalog.complete(/** @type {import('./catalog.js').KeptRecord} */ (record), { entries: stored, scope, ...(where.persist ? {} : { lock: directoryPath(where.directory) }) });
        // The catalog holds the scope from now on, beside this record: found there by whoever asks.
        if (scope !== null && scopes.delete(scope.digest)) countScopes();
        if (held.has(write.id)) write.release();
        else held.set(write.id, write.release);
      } else {
        // Kept in memory: no record names bytes the storage does not hold.
        if (write.path !== null) {
          await catalog.settled([write.path]).catch(() => {});
          write.release();
        }
        memory.set(write.id, { record, stored, reader: inline !== null ? bytesReader(inline) : blobReader(/** @type {Blob} */ (blob)) });
        countMemory();
      }
      end(token, write);
      return record;
    } catch (error) {
      await abort(token);
      throw error;
    }
  }

  /** Stop writing a result: what was written of it is removed. Never throws. */
  async function abort(token) {
    const write = writes.get(token);
    if (write === undefined) return;
    writes.delete(token);
    try {
      await write.blob.discard();
      if (write.path !== null) await removeKeptNow(environment, write.path);
    } finally {
      write.releaseWriting();
      write.release();
    }
  }

  /**
   * Open a kept result: its store root (a Zarr group, each element under
   * its AnnData path, each per-cell array on the result's scope rows) and
   * its record, held by this store until `release(id)`. Null when it is not
   * kept (never made here, removed for room, written by other code, or
   * found damaged): it is then made again.
   *
   * @param {string} id
   * @param {{signal?: AbortSignal|null, onDamage?: (() => void)|null}} [options] - `onDamage`: told once
   *   when a page of the result read through this root does not match its checksum (the result is
   *   forgotten then, and that read refuses with `ComputedNotMade`)
   * @returns {Promise<{record: Object, root: Object}|null>}
   */
  async function open(id, { signal = null, onDamage = null } = {}) {
    requireOpen();
    requireResultId(id);
    const inMemory = memory.get(id);
    if (inMemory !== undefined) return { record: inMemory.record, root: await rootOf(id, inMemory.stored, inMemory.reader, null, signal, onDamage) };
    const record = await recordOf(id);
    if (record === null) return null;
    const wasHeld = held.has(id);
    await hold(id, record.path);
    try {
      // Read again under the hold: a removal between the two is seen here.
      const stored = (await catalog.byPath(record.path)) === null ? null : await catalog.entries(record.fileKey, id);
      if (stored === null) throw new Error('The result was removed.');
      let reader;
      if (stored.inline !== null) reader = bytesReader(stored.inline);
      else {
        const where = await filed();
        const file = await (await where.folder.getFileHandle(record.path.slice(record.path.lastIndexOf('/') + 1))).getFile();
        if (file.size < stored.size) throw new Error('The result\'s bytes are shorter than its record says.');
        reader = blobReader(file);
      }
      const root = await rootOf(id, stored, reader, record.path, signal, onDamage);
      await catalog.touch([record.path]).catch(() => {});
      return { record, root };
    } catch (error) {
      if (signal?.aborted) {
        if (!wasHeld) await release(id);
        throw error;
      }
      // Not what its record says: forgotten (its bytes go once nobody holds them), and made again.
      await release(id);
      await forgetKept(environment, record.path);
      return null;
    }
  }

  /** A result's store root over what reads its blob, each read checked against its page's checksum. */
  function rootOf(id, stored, reader, path, signal, onDamage) {
    let told = false;
    // Bytes that are not what was written forget the result: its record goes, so it is found as not made and made again.
    const damaged = () => {
      if (path !== null) void forgetKept(environment, path);
      else {
        const scope = memory.get(id)?.record.recipe?.scope?.cells ?? null;
        memory.delete(id);
        countMemory();
        if (scope !== null) void settleScope(scope);
      }
      if (!told) onDamage?.();
      told = true;
    };
    const read = checkedRead((offset, length) => reader.read(offset, length), { size: stored.size, sums: stored.sums, label: LABEL, onDamage: damaged });
    const checked = {
      size: stored.size,
      // A page that does not match its checksum, and bytes the browser can no longer read (the file
      // changed or went under the read), refuse as a result that is not here does: one answer for all.
      read: (offset, length, options) => read(offset, length, options).catch(error => {
        if (options?.signal?.aborted || isCancellation(error)) throw error;
        if (!(error instanceof KeptCopyDamage)) damaged();
        throw Object.assign(new ComputedNotMade({ id }), { cause: error });
      }),
    };
    const store = mappedStore(entriesMap(stored.entries), new Map([[RESULT_BLOB, checked]]), { name: 'A computed result' });
    // Its chunks are slices of a file on this computer: none is kept decoded.
    return openZarr(store, { decodedChunkCacheBytes: 0, signal });
  }

  /**
   * Let go of this store's hold on a kept result (it is no longer shown
   * here). Resolves once the browser has let its lock go: a removal of the
   * result waits for it.
   */
  function release(id) {
    const letGo = held.get(id);
    held.delete(id);
    return Promise.resolve(letGo?.());
  }

  /**
   * One element of a kept result, whole: its arrays by name (`parts`,
   * each an array of its own) and what names them (`literals`), as
   * `computed-format.js` `specOfRead` puts them together again.
   *
   * @param {string} id
   * @param {{slot: string, key: string, modality?: string|null}} element
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{parts: Record<string, ArrayBufferView>, literals: Object}>}
   */
  async function read(id, element, { signal = null } = {}) {
    const wasHeld = held.has(id);
    const opened = await open(id, { signal });
    if (opened === null) throw new ComputedNotMade({ id, slot: element.slot, key: element.key });
    try {
      const listed = opened.record.elements.find(item => sameElement(item, element));
      if (listed === undefined) throw new Error(`This result has no ${element.slot}['${element.key}'].`);
      // Where `put` wrote it (`elementPath`, as `requireElementSpec` gives it: `raw/var/<key>` for raw's genes), read
      // by the form its slot takes, as it was written.
      const path = elementPath(listed).split('/');
      const { form } = slotOf(listed.slot);
      let node = opened.root;
      for (const name of path) node = isGroup(node) ? node.get(name) : null;
      if (node === null || node === undefined) throw new Error(`${element.slot}['${element.key}'] is missing from its result.`);
      /** @type {Record<string, any>} */
      const parts = {};
      const options = { signal };
      // Each array as it was stored, in the dtype it was made in: no element holds 64-bit whole numbers
      // (`computed-format.js` refuses them), and the element writer's 64-bit scalars are read as numbers below.
      const whole = array => array.read(undefined, options);
      const sparseOf = async (group, prefix) => {
        for (const name of ['indptr', 'indices', 'data']) parts[`${prefix}${name}`] = await whole(group.get(name));
        return { format: encodingType(group) === 'csc_matrix' ? 'csc' : 'csr', shape: Array.from(attributeValue(group, 'shape'), Number) };
      };
      const unsOf = async (item, name) => {
        const kind = encodingType(item);
        if (isGroup(item)) {
          if (kind === 'csr_matrix' || kind === 'csc_matrix') return { $sparse: name, ...await sparseOf(item, `${name}/`) };
          const record = {};
          for (const child of item.keys()) record[child] = await unsOf(item.get(child), name === '' ? child : `${name}/${child}`);
          return record;
        }
        const values = await item.read(undefined, options);
        if (kind === 'string') return Array.isArray(values) ? values[0] : values;
        if (kind === 'numeric-scalar') return item.dtype.kind === 'bool' ? Boolean(ArrayBuffer.isView(values) ? values[0] : values) : Number(ArrayBuffer.isView(values) ? values[0] : values);
        if (kind === 'string-array') return Array.from(values);
        if (item.dtype.kind === 'bool') return Array.from(values, Boolean);
        parts[name === '' ? 'values' : name] = values;
        return { $part: name === '' ? 'values' : name, shape: [...item.shape] };
      };
      if (form === 'column') {
        const kind = encodingType(node);
        if (kind === 'categorical') {
          parts.codes = await whole(node.get('codes'));
          return { parts, literals: { form: 'column', kind: 'categorical', categories: Array.from(await node.get('categories').read(undefined, options)), ordered: attributeValue(node, 'ordered') === true } };
        }
        if (kind === 'nullable-integer' || kind === 'nullable-boolean') {
          parts.values = await whole(node.get('values'));
          parts.mask = await whole(node.get('mask'));
          return { parts, literals: { form: 'column', kind } };
        }
        parts.values = await whole(node);
        return { parts, literals: { form: 'column', kind: node.dtype.kind === 'bool' ? 'booleans' : 'numbers' } };
      }
      if (form === 'sparse') return { parts, literals: { form: 'sparse', ...await sparseOf(node, '') } };
      if (form === 'value') return { parts, literals: { form: 'value', value: await unsOf(node, '') } };
      if (!isArrayNode(node)) throw new Error(`${element.slot}['${element.key}'] is not the array its result says.`);
      parts.values = await whole(node);
      return { parts, literals: { form: 'array', shape: [...node.shape] } };
    } finally {
      opened.root.close?.();
      if (!wasHeld) await release(id);
    }
  }

  return Object.freeze({
    claim,
    put,
    finish,
    abort,
    open,
    read,
    release,
    /** The record of a kept result, or null: one read of the catalog, and no hold of the result (`recordOf`). */
    record: recordOf,
    /** Whether the result `id` is kept here by other code (another layout, another kernel of its method): never read, made again. */
    async writtenByOtherCode(id) {
      const where = await filed();
      if (where.folder === null) return false;
      const record = await catalog.byPath(resultPath(where.directory, requireResultId(id)));
      return record !== null && writtenByOtherCode(record);
    },
    /**
     * What `holder` refers to from now on: the results `ids` of this
     * dataset, computed on the scopes `scopeDigests`. `holder`: `{id, kind:
     * 'tab'|'history', lock}`, `lock` the lock a tab holds for its life
     * (`locks.js` `tabLock`; null for a holder that lasts). What it
     * referred to before that no holder refers to any more is removed,
     * unless a tab holds it; the cells of a scope it names that this store
     * holds are written beside its reference (a result that is not made
     * yet is then made on a later visit too), and a scope nothing names any
     * more goes with what named it last. For a dataset whose results are
     * kept in memory nothing is recorded: the scopes it names stay here
     * while it names them. Resolves to how many results it let go.
     *
     * @param {{id: string, kind: 'tab'|'history', lock?: string|null}} holder
     * @param {Iterable<string>} ids
     * @param {Iterable<string>} [scopeDigests]
     * @returns {Promise<number>}
     */
    async refer({ id, kind, lock = null }, ids, scopeDigests = []) {
      requireOpen();
      if (typeof id !== 'string' || id === '' || (kind !== 'tab' && kind !== 'history')) throw new TypeError('A holder of results is named, and is a tab or a history.');
      const referred = [...ids].map(requireResultId);
      const digests = new Set(scopeDigests);
      for (const digest of digests) if (typeof digest !== 'string' || digest === '') throw new TypeError('A holder names each scope by the digest of its cells.');
      const before = namedBy.get(id) ?? new Set();
      namedBy.set(id, digests);
      const where = await filed();
      let letGo = 0;
      if (where.folder !== null) {
        const cells = [...digests].flatMap(digest => (scopes.has(digest) ? [scopes.get(digest).scope] : []));
        const gone = await catalog.setRefs({ id, kind, fileKey: where.fileKey, address: where.address, lock }, referred, { named: digests, cells });
        await removeUnreferred(environment, gone);
        letGo = gone.ids.length;
      }
      // What it names is beside its reference now: whatever told it need not hold it here any longer.
      if (where.folder !== null) for (const digest of digests) if (scopes.has(digest)) scopes.get(digest).tells = 0;
      // What it named before may be nobody's any more.
      for (const digest of new Set([...digests, ...before])) await settleScope(digest);
      return letGo;
    },
    /**
     * A scope this dataset's results are computed on (`{digest, nObs, n,
     * cells}`: its cells as a cell set's bytes): held here, counted in the
     * working set, until it is settled (the module's note). `told`: by work
     * that will end (a computation's plan, a push, a session's results
     * being stored), which says so with `releaseScopes`; without it, cells
     * a request gave for a scope something names already.
     *
     * @param {{digest: string, nObs: number, n: number, cells: Uint8Array}} scope
     * @param {{told?: boolean}} [options]
     */
    noteScope(scope, { told = false } = {}) {
      const entry = scopes.get(scope.digest) ?? { scope, tells: 0 };
      if (told) entry.tells++;
      scopes.set(scope.digest, entry);
      countScopes();
      if (!told) void settleScope(scope.digest);
    },
    /**
     * Work that told each of `digests` once (`noteScope` with `told`) has
     * ended, with a result or without: each is settled once no other work
     * that told it is under way.
     *
     * @param {Iterable<string>} digests
     */
    async releaseScopes(digests) {
      const released = new Set();
      for (const digest of digests) {
        const entry = scopes.get(digest);
        if (entry === undefined) continue;
        entry.tells = Math.max(0, entry.tells - 1);
        released.add(digest);
      }
      for (const digest of released) await settleScope(digest);
    },
    /** The scope `digest` names: held here, else as the catalog keeps it; null when neither. */
    async scope(digest) {
      if (scopes.has(digest)) return scopes.get(digest).scope;
      const where = await filed();
      return where.folder === null ? null : catalog.scope(where.fileKey, digest);
    },
    /**
     * The dataset is no longer open here: writes under way stop, every
     * hold goes, what was kept in memory goes, and the results of a
     * dataset without a version are removed with it. Never throws.
     */
    async close() {
      if (closed) return;
      closed = true;
      cancel(life, 'closed', 'The dataset these results are of is no longer open.');
      for (const token of [...writes.keys()]) await abort(token).catch(() => {});
      await Promise.all([...held.keys()].map(release));
      memory.clear();
      countMemory();
      scopes.clear();
      namedBy.clear();
      countScopes();
      if (filing === null) return;
      const where = await filing.catch(() => null);
      if (where === null || where.folder === null) return;
      try {
        if (!where.persist) for (const record of await catalog.ofFile(where)) if (record.kind === 'computed') await removeKept(environment, record.path);
      } catch {
        // Left for the idle collection: its intent names this store's folder.
      }
      await where.release();
      // The folder goes when this was the last to use it and it holds nothing (a folder costs room of its own in one engine).
      await whileUnheld(locks, directoryPath(where.directory), async () => {
        const parent = await (await storageRoot(environment))?.getDirectoryHandle(COMPUTED_DIRECTORY);
        await parent?.removeEntry(where.directory);
      }).catch(() => {});
    },
  });
}
