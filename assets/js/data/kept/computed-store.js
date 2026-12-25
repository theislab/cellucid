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
 * origin-private file system, `cellucid-computed/<dataset>/<name>.bin`
 * (the hash of its id and its code, below),
 * written through a synchronous access handle by the one writer there is:
 * the reader worker of the open dataset (`createComputedStore`). Its Zarr
 * documents and small arrays are its `entries` in the catalog. A result
 * whose bytes come to less than `INLINE_RESULT_BYTES` has no file: its blob
 * is kept with its entries (a file that small is counted as a megabyte or
 * more by one engine: measured, developer doc 40, the computed store).
 *
 * **One result, once a code.** A result's id is what was asked; the code
 * behind its values (`result-code.js`: every method behind them with its
 * fingerprint) is what answered. Values are kept under both, so those of a
 * method mended since stand beside the ones made again: a state goes on
 * showing the values it was made with, and an undo after a run again finds
 * them. A claim, a run's question, is answered by the values of the code it
 * asks for and by no others; an opening, a state's, by those it names, else
 * by what is kept of the result, those of today's code first (a state whose
 * values travelled as its recipe shows what was made of it here).
 *
 * A result is found by what it is filed under (the dataset's file, its id
 * and its code), and read where its record says its bytes are: a folder of this
 * computer a save wrote into has another identity, and its results are
 * filed under it with their bytes where they were (`refile`).
 *
 * **Writing** (`claim` → `put` … → `finish`, or `abort`). `claim(id, code)`
 * takes the writing lock of those values, so two tabs asked for the same make
 * them once: the second waits and is answered the first one's record. Each `put`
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
 * record says so (`memory: true`, no `path`; `noRoom: true`, which a run
 * tells the person). The catalog's part, a result's intent and its record,
 * takes the last of the room as a file does, and a full browser may refuse
 * even to open it: it is answered the same (`room.js` `writeWithRoom`). A
 * realm without storage that lasts (no origin-private file system, no
 * IndexedDB) keeps every result
 * that way.
 *
 * **A storage that gives no answer** (`utils/storage-wait.js`) holds up no
 * run: the result is kept in memory, its record says that it waits (`waits:
 * true`), and it is written as soon as the storage answers, whatever else is
 * asked meanwhile (`keep`). Its record is then the one of any kept
 * result, and `onSettled` is told. Until then it goes with the visit, which its
 * row says and the page asks about before it is left. What this store holds it
 * finds meanwhile (`inHand`); of any other, nobody knows whether it is kept, and
 * `onAnswered` is told once the storage answers, for whoever looked to look again.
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
 * **Reading.** `open(id, {code})` answers a result's store root (a Zarr group
 * read through the page checksums, each array on scope rows); a page that
 * does not match its checksum forgets those values, and the read refuses as
 * a read of any result that is not here does (`ComputedNotMade`,
 * `not-made.js`): it is then made again. `read(id, element, {code})` answers
 * one element whole, arrays apart from what names them, for a session file.
 *
 * **References.** `refer(holder, ids, scopes)` says which results of this
 * dataset a holder refers to from now on (a tab: every result a step of
 * its open history names; a saved state: those its kept steps name), each
 * by its id, whatever codes it is kept by, and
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
 * **A run's scratch** (`spill`, `streamSpill`, `dropSpill`). A run that
 * cannot hold an array a later step of it reads (Palantir's waypoint × cell
 * distances, `app/worker-pool/kernel-run.js`, an output stream spilled)
 * hands it here as it is written, and reads it back, rows at a time, as
 * often as the later step reads it. It is no element of any result: one
 * file of the origin-private file system in a folder of its own
 * (`RUN_SCRATCH_DIRECTORY`), apart from every kept thing, so nothing lists,
 * copies, saves or collects it; this store holds its lock while the run
 * holds it, and removes it when the run lets it go (`dropSpill`, at its
 * end, a stop or a failure), when the dataset closes, and, for one a tab
 * left behind when it died, when a dataset is next opened here (the first
 * spill of a store removes every scratch file whose lock nobody holds).
 * Room is made for it as for a result, from what nothing needs; where the
 * browser keeps no files for this page, or refuses the room, the spill is
 * refused (`SPILL_REFUSED`), its bytes removed: it is never kept in memory,
 * which is what it was to spare.
 *
 * @module data/kept/computed-store
 */

import { blobReader, mappedStore, openZarr } from '../../formats/zarr/index.js';
import { KeptCopyDamage, PageChecksums, checkedRead, pageChecksumsOf } from '../../formats/io/page-checks.js';
import { openSyncAccess, readWhole, requireHeld, writeAt } from '../../formats/io/sync-access.js';
import { HANDOFF_PIECE_BYTES, fillStream, handoffType, rowsSource } from '../../numerics/engine/handoff.js';
import { cancel, isCancellation, throwIfAborted } from '../../utils/abort.js';
import { formatBytes, formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { createOpaqueId } from '../../utils/opaque-id.js';
import { yieldToMacrotask } from '../../utils/yield-macrotask.js';
import { booleanFlags } from '../anndata-value-kinds.js';
import { attributeValue, encodingType } from '../anndata/elements.js';
import { elementPath, isGeneColumnSlot } from '../anndata/element-slots.js';
import { keptAbout } from '../anndata/transcode/kept-format.js';
import { AnnDataStoreWriter } from '../anndata/transcode/zarr-writer.js';
import { encodingAttributes as encoding } from '../anndata/write/element-writer.js';
import { itemSizeOf, zarrV2Dtype } from '../../formats/zarr/format-v2.js';
import { isArrayNode, isGroup } from '../../formats/store.js';
import { setWorkingSet } from '../memory-budget.js';
import { keptCatalog, keptKey } from './catalog.js';
import {
  COMPUTED_DIRECTORY, CodeFacts, FrameBlocks, MADE_BY, RESULT_BLOB, ValueFacts, arrayDigest, blobSums, directoryPath, elementDigest, filedUnder, frameChunks,
  isSource, isStoredArray, madeKindOf, nextArrayStart, requireElementSpec, requireResultId, resultPath, sameElement, sourceLength, sourceType, unsLeaf, valuesName,
} from './computed-format.js';
import { readSource } from './handoff.js';
import { RESULT_FORMAT } from './computed-results.js';
import { otherCodeOf, partsMissingIn, requireResultCode } from './result-code.js';
import { ComputedNotMade } from './not-made.js';
import { heldLocks, holdLock, holdShared, storageRoot, whileUnheld, writingLock } from './locks.js';
import { forgetKept, makeRoomByEstimate, removeKept, removeKeptNow, removeUnreferred, storageLeft, writeWithRoom, writtenByOtherCode } from './room.js';
import { ContractError } from '../../utils/errors.js';
import { askOnPress, askStorage, storageWaitOf } from '../../utils/storage-wait.js';

/**
 * Bytes under which a result's blob is kept with its entries in the
 * catalog, not as a file: a placement, never a bound on a result (measured:
 * developer doc 40, the computed store).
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
 * The folder of the origin-private file system a run's scratch lies in (the
 * module's note): apart from the kept folders, so no listing, copy, save or
 * collection of kept things ever meets a file of it.
 */
export const RUN_SCRATCH_DIRECTORY = 'cellucid-run-scratch';

/**
 * The `code` of the error a spill is refused with (`spill`): this browser
 * keeps no files for the page, or gave no room for its bytes. The run that
 * spilled ends; its caller says why in words a person can act on.
 */
export const SPILL_REFUSED = 'spill-refused';

/** What writes a result's metadata: the app's Zarr writer, and the frames, kept in blocks (`computed-format.js` `FrameBlocks`). */
class ResultWriter extends AnnDataStoreWriter {
  /**
   * @param {string} path
   * @param {{values?: any, region?: import('../anndata/transcode/space.js').Region, dtype: string, shape: number[], columns: string[]}} frame -
   *   Its blocks, one after another
   */
  async frame(path, { values = null, region = null, dtype, shape, columns }) {
    const chunks = frameChunks(shape);
    this._arrayMeta(path, { shape, chunks, dtype, order: 'F' }, { ...encoding('array', '0.2.0'), columns });
    const bytes = chunks[0] * shape[1] * itemSizeOf(dtype);
    if (bytes === 0) return;
    const source = region ?? await this._source(values);
    for (let block = 0; block * chunks[0] < shape[0]; block++) this._chunk(path, `${block}.0`, source, block * bytes, bytes, bytes);
  }
}

/**
 * A result's blob while it is written: bytes appended in order, each array
 * from a page boundary. Held in memory while it is small; once it passes
 * `INLINE_RESULT_BYTES` it is a file (`openFile`), or stays in memory where
 * there is none or the browser refuses it room twice.
 */
class ResultBlob {
  /**
   * @param {{openFile: (() => Promise<{access: any, reopen: () => Promise<any>, remove: () => Promise<void>}|null>)|null,
   *   environment: Object}} storage
   */
  constructor({ openFile, environment }) {
    this._openFile = openFile;
    this._environment = environment;
    /** @type {'small'|'file'|'memory'} */
    this.mode = 'small';
    this.end = 0;
    /** Its bytes while it is small (copies), or as Blobs once it is kept in memory. */
    this._parts = [];
    this._file = null;
    /** Whether it stays in memory because the browser refused it room. */
    this.noRoom = false;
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
    if (this._openFile !== null) {
      // Refused for another reason than room, it is kept in memory too.
      const opened = await writeWithRoom(this._openFile, INLINE_RESULT_BYTES, this._environment).catch(() => null);
      this.noRoom = opened?.written === false;
      this._file = opened?.written === true ? opened.value : null;
    }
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
      const { written } = await writeWithRoom(() => {
        writeAt(this._file.access, piece, at + from);
        requireHeld(this._file.access, at + from + piece.length, at + from);
      }, bytes.length - from, this._environment);
      if (!written) {
        this.noRoom = true;
        await this._toMemory(at + from);
        this._parts.push(new Blob([bytes.slice(from)]));
        return;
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

  /** Finished, and to stay in memory after all: what its file holds is read back, and the file removed. */
  async recall() {
    this._file.access = await this._file.reopen();
    await this._toMemory(this.end);
    return new Blob(this._parts);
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

/** Where the bytes of a result are read from, as the line of a read says it. */
const FROM_STORAGE = 'this browser\'s storage';
const FROM_MEMORY = 'this tab\'s memory';

/** Entries as the catalog keeps them (a plain record), and back. */
const entriesRecord = entries => Object.fromEntries(entries);
const entriesMap = record => new Map(Object.entries(record));

/**
 * Cells' original positions as they pass, each checked (a whole number from
 * 0), as the unsigned 32-bit integers every original position is
 * (`../cell-identity.js`), whatever integers they were handed as: one
 * element has one digest however its kernel typed it.
 *
 * @param {ArrayLike<number>} values
 * @param {string} what - The element, for a refusal
 * @returns {Uint32Array}
 */
function originalPositions(values, what) {
  const out = values instanceof Uint32Array ? values : allocateTypedArray(Uint32Array, values.length, 'Computed cells');
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (!(value >= 0 && value <= 0xffffffff)) throw Object.assign(new RangeError(`${what} names a cell by ${value}, which is no original position.`), { code: 'computed-cell-position' });
    out[i] = value;
  }
  return out;
}

/**
 * The computed store of one open dataset.
 *
 * @param {{identity: Object|null, opening: string, about?: {name: string|null, host: string|null}|null, environment?: Object,
 *   betweenPieces?: () => Promise<void>, onSettled?: (record: Object) => void, onAnswered?: () => void}} dataset -
 *   `identity`: the dataset's (null: none, its results are kept in memory); `opening`: the opening's own
 *   name (what a dataset without a version is filed under); `about`: what the file is, for the Stored
 *   dialog (`keptAbout`: its name and host, never a link); `betweenPieces`: awaited after each piece of an
 *   array is stored, so that what this thread is also asked for runs meanwhile (by default, the next task);
 *   `onSettled`: told the record of a result that waited for the storage, once it no longer does: it is kept, or there is no room;
 *   `onAnswered`: told once the storage answers after results were looked for while it did not
 */
export function createComputedStore({ identity, opening, about = null, environment = globalThis, betweenPieces = yieldToMacrotask, onSettled = () => {}, onAnswered = () => {} }) {
  const locks = environment?.navigator?.locks;
  const catalog = keptCatalog(environment);
  /** What the storage says of where the dataset's results are (`placed`), once it is asked. @type {ReturnType<typeof placeOf>|null} */
  let filing = null;
  /** The writes under way, by token. */
  const writes = new Map();
  let nextWrite = 1;
  /**
   * The results this store has in hand, by their values' name (`valuesName`): those kept in memory, and those kept in the
   * storage that it holds and has open, so the storage is asked nothing about them again. Each `{record, stored, reader,
   * from, held, keeping}`: `from` where `reader` reads (`FROM_MEMORY`, `FROM_STORAGE`); `held`, of one in memory, whether
   * this store is to hold it once it is in the storage, as `held` below holds those that are; `keeping`: its writing
   * there, while it is under way (`keep`), else null.
   * @type {Map<string, {record: any, stored: any, reader: {read: Function}, from: string, held: boolean, keeping: Promise<void>|null}>}
   */
  const inHand = new Map();
  /** The lock of each kept result this store holds, by its values' name: what lets it go. */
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
  /**
   * The runs' scratch this store holds (the module's note), by id: its file's access, how to remove it and let its
   * lock go, and its elements' type and count.
   * @type {Map<string, {access: any, remove: () => Promise<void>, release: () => Promise<void>, Type: any, length: number}>}
   */
  const spills = new Map();
  /** The removal of the scratch a dead tab left, made once a store, before its first spill. @type {Promise<void>|null} */
  let swept = null;
  /** The streams filled from scratch now, by their wire's id: what hears the gang's release and landings. @type {Map<string, {free?: (upTo: number) => void, landed?: (upTo: number) => void}>} */
  const spillStreams = new Map();

  const countMemory = () => {
    let bytes = 0;
    for (const { record, from } of inHand.values()) if (from === FROM_MEMORY) bytes += record.bytes;
    setWorkingSet(MEMORY_PART, bytes);
  };
  const countScopes = () => {
    let bytes = 0;
    for (const { scope } of scopes.values()) bytes += scope.cells?.byteLength ?? 0;
    setWorkingSet(SCOPES_PART, bytes);
  };

  /** What the dataset's results are filed under, with no folder to write them in: they are kept in memory. */
  const placeInMemory = async () => ({
    noRoom: false,
    ...(identity === null || identity === undefined
      ? { fileKey: null, address: null, persist: false, directory: null, file: null }
      : await filedUnder(identity, opening)),
    folder: null,
    release: () => Promise.resolve(),
  });
  /** Where results are filed, with the folder they are written in and this store's hold on it; `folder` null where nothing lasts, or (`noRoom`) where the browser is too full to open the catalog. */
  const placeOf = async () => {
    const inMemory = await placeInMemory();
    if (inMemory.directory === null) return inMemory;
    if (!(await catalog.lasts())) {
      const opened = await writeWithRoom(() => catalog.byPath(''), INLINE_RESULT_BYTES, environment).catch(() => null);
      if (opened?.written !== true) return { ...inMemory, noRoom: opened !== null };
      if (!(await catalog.lasts())) return inMemory;
    }
    const root = await storageRoot(environment);
    if (root === null) return inMemory;
    try {
      // Held for this store's life: a folder somebody writes or reads in is not removed for being empty.
      const release = await holdShared(locks, directoryPath(inMemory.directory));
      const folder = await (await root.getDirectoryHandle(COMPUTED_DIRECTORY, { create: true })).getDirectoryHandle(inMemory.directory, { create: true });
      return { ...inMemory, folder, release };
    } catch {
      // A context that may hold no lock, or write no folder: its results are kept in memory.
      return inMemory;
    }
  };
  const placed = async () => {
    const asked = filing ??= placeOf();
    const where = await asked;
    // Asked again by the next result, when there may be room.
    if (where.noRoom && filing === asked) filing = null;
    return where;
  };
  /** `placed`, or as in memory (`silent`) for as long as the storage gives no answer. */
  const filed = async () => await askStorage(environment, placed, null) ?? { ...await placeInMemory(), silent: true };
  /** Whether results were looked for while the storage gave no answer, and it has given none since. */
  let missed = false;
  /** `filed`, to look for what is kept there: looked for in vain because the storage is silent, `onAnswered` is told once it answers. */
  const filedToLook = async () => {
    const where = await filed();
    if (where.silent === true && where.persist && !missed) {
      missed = true;
      Promise.all([placed(), storageWaitOf(environment).answers()]).then(([{ folder }]) => {
        missed = false;
        if (!closed && folder !== null) onAnswered();
      }).catch(() => { missed = false; });
    }
    return where;
  };

  const requireOpen = () => {
    if (closed) throw Object.assign(new Error('The dataset these results are of is no longer open.'), { code: 'computed-dataset-closed' });
  };

  const writeOf = token => {
    const write = writes.get(token);
    if (write === undefined) throw Object.assign(new Error('This result is no longer being written (it was finished, stopped, or its dataset closed).'), { code: 'computed-write-ended' });
    // An element that failed part-way left bytes of its own in the result: the result is written again from its start.
    if (write.broken) throw Object.assign(new Error('An element of this result failed while it was stored: stop this write and store the result again.'), { code: 'computed-element-failed' });
    return write;
  };

  /**
   * The record of the values of `code` of the result `id`, null where they
   * are not kept, undefined where the storage gives no answer: one
   * read of the catalog, none for one in hand. The store's first question, like its first write,
   * also files it (`filed`: the catalog's database, the storage's root, and
   * its folder with this store's hold on it), once for all that follow.
   * `filedWhere`: who is asked where the dataset's results are.
   */
  async function recordOf(id, code, filedWhere = filedToLook) {
    const name = valuesName(id, code);
    if (inHand.has(name)) return inHand.get(name).record;
    const record = await filedRecord(id, code, filedWhere);
    return record && writtenByOtherCode(record) ? null : record;
  }

  /**
   * The catalog's record of the values of `code` of the result `id` of this
   * dataset, whatever code laid them out, or null, or undefined where the storage gives no answer: found by what they are
   * filed under (the dataset, the id and the code), not by where their bytes
   * are (a result filed anew under a folder's later identity keeps its bytes
   * where they were: `refile`).
   */
  async function filedRecord(id, code, filedWhere = filedToLook) {
    const where = await filedWhere();
    if (where.silent === true) return undefined;
    if (where.folder === null) return null;
    const record = await catalog.byKey(keptKey({ address: where.address, fileKey: where.fileKey, kind: 'computed', id, code }));
    return record !== null && typeof record.path === 'string' ? record : null;
  }

  /** Every record of the result `id` there is here, whatever its code and whatever laid it out. */
  async function recordsNamed(id, filedWhere = filedToLook) {
    const here = [...inHand.values()].map(({ record }) => record).filter(record => record.id === id);
    const where = await filedWhere();
    const kept = where.folder === null ? [] : await catalog.named({ address: where.address, fileKey: where.fileKey, kind: 'computed', id });
    return here.concat(/** @type {any[]} */ (kept).filter(({ code }) => !here.some(record => record.code === code)));
  }

  /** The records of the result `id` that this code reads, whatever the code of their values: those of today's code first, then the newest. */
  async function recordsOf(id, filedWhere = filedToLook) {
    const readable = (await recordsNamed(id, filedWhere)).filter(record => record.memory === true || !writtenByOtherCode(record));
    const today = record => Number(otherCodeOf(record.code).length === 0);
    return readable.sort((a, b) => today(b) - today(a) || b.createdAt - a.createdAt || (a.code < b.code ? -1 : 1));
  }

  /** The file of a kept result's bytes, at its record's path (`resultPath`) from the storage's root. */
  async function resultFile(path) {
    const [, directory, name] = path.split('/');
    const root = await storageRoot(environment);
    return (await (await (await root.getDirectoryHandle(COMPUTED_DIRECTORY)).getDirectoryHandle(directory)).getFileHandle(name)).getFile();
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
    for (const { record } of inHand.values()) if (record.path === null && record.recipe?.scope?.cells === digest) return;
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

  /**
   * The dataset's identity is `to` from now on: a folder of this computer
   * a save wrote into (`data/anndata/write/in-place.js`; its identity is
   * every file's name, size and time) holds what it held, so every result
   * kept of it is still its own. Each is filed under `to` with its entries,
   * the scopes they name and every holder of them (`catalog.refile`, one
   * transaction), its bytes where they are; the store files under `to` from
   * then on and writes new results in the folder it holds. Every question
   * asked of the store meanwhile waits for it, as long as the storage
   * answers. Resolves to how many results
   * were filed anew; one the catalog could not file leaves the store as it
   * was.
   *
   * @param {Object} to
   * @returns {Promise<number>}
   */
  async function refile(to) {
    requireOpen();
    let count = 0;
    const before = placed();
    const refiled = (async () => {
      const where = await before;
      if (where.folder === null || to === null || to === undefined) return where;
      try {
        const under = await filedUnder(to, opening);
        if (under.fileKey === where.fileKey) return where;
        const records = new Map();
        for (const record of await catalog.ofFile(where)) {
          if (record.kind !== 'computed') continue;
          records.set(record.path, { ...record, key: under.fileKey, fileKey: under.fileKey, address: under.address, item: `computed:${under.fileKey}`, file: under.file });
        }
        count = await catalog.refile(where, under, records, { results: true });
        identity = to;
        return { ...where, fileKey: under.fileKey, address: under.address, persist: under.persist, file: under.file };
      } catch {
        return where;
      }
    })();
    filing = refiled;
    await askStorage(environment, () => refiled, null);
    return count;
  }

  /** Hold the kept values `name` (`valuesName`) at `path` for this store (once). */
  async function hold(name, path) {
    if (!held.has(name)) held.set(name, await holdShared(locks, path));
  }

  /**
   * A write of the values of `code` of the result `id` begins, in the folder of `where` at `path` (null: in memory),
   * holding the two locks: its token. `noRoom`, `waits`: why it is in memory, where the browser refused it room or
   * gave no answer.
   */
  function beginWrite(where, id, code, path, release, releaseWriting, { noRoom = false, waits = false } = {}) {
    const token = nextWrite++;
    const blob = new ResultBlob({
      openFile: path === null ? null : async () => {
        const file = path.slice(path.lastIndexOf('/') + 1);
        const handle = await where.folder.getFileHandle(file, { create: true });
        if (typeof handle.createSyncAccessHandle !== 'function') return null;
        const access = await openSyncAccess(handle);
        // Bytes a forgotten result left under this name (found damaged while a tab held it) are not this one's.
        access.truncate(0);
        return { access, reopen: () => openSyncAccess(handle), remove: () => where.folder.removeEntry(file) };
      },
      environment,
    });
    const write = { id, code, path, noRoom, waits, blob, release, releaseWriting, elements: [], arrays: new Map(), groups: new Set(), sums: [], held: 0, began: Date.now(), busy: false, broken: false };
    // Arrays the element writer lays in the blob itself (text past what it holds) go through the same pages.
    write.writer = new ResultWriter(/** @type {any} */ ({ put: async bytes => (await layArray(write, bytes)).region }));
    write.writer.group('', {});
    writes.set(token, write);
    return { write: token };
  }

  /**
   * Start writing the values of `code` of the result `id`, or answer the
   * record of the ones kept: those of another code answer nothing here.
   *
   * @param {string} id
   * @param {string} code - The code behind the values asked for (`result-code.js`)
   * @returns {Promise<{record: Object}|{write: number}>}
   */
  async function claim(id, code) {
    requireOpen();
    requireResultId(id);
    requireResultCode(code);
    const name = valuesName(id, code);
    if (inHand.has(name)) return { record: inHand.get(name).record };
    const where = await filed();
    const begin = (path, ...how) => beginWrite(where, id, code, path, ...how);
    // Read with parts of the file missing: no later visit has a use for it, whose reading is another.
    if (partsMissingIn(code).length > 0) return begin(null, () => {}, () => {});
    // A dataset whose results last no longer than it is open loses nothing in memory: only one of a later visit waits.
    if (where.folder === null) return begin(null, () => {}, () => {}, { noRoom: where.noRoom, waits: where.silent === true && where.persist });
    // The catalog is asked and told in the room there is: a full browser may refuse even to open it.
    const claimed = await writeWithRoom(() => claimKept(where, id, code, begin), INLINE_RESULT_BYTES, environment);
    // No room even to say what is written: nothing is written.
    return claimed.written ? claimed.value : begin(null, () => {}, () => {}, { noRoom: true });
  }

  /** `claim` where there is storage: the record kept, or a write its intent is noted for (`begin`: how a write starts). */
  async function claimKept(where, id, code, begin) {
    const name = valuesName(id, code);
    // Kept already in the folder of an identity the dataset was filed under before (`refile`): read where it is.
    const path = resultPath(where.directory, id, code);
    const found = await filedRecord(id, code) ?? null;
    if (found !== null && found.path !== path) {
      if (!writtenByOtherCode(found)) {
        await hold(name, found.path);
        await catalog.touch([found.path]).catch(() => {});
        return { record: found };
      }
      // Laid out by other code: made again in this store's folder, unless a tab of that code still reads it.
      if (((await heldLocks(locks)).get(found.path) ?? 0) > 0) return begin(null, () => {}, () => {});
      await removeKeptNow(environment, found.path);
    }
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
      if (kept !== null && !writtenByOtherCode(kept)) {
        releaseWriting();
        if (held.has(name)) release();
        else held.set(name, release);
        await catalog.touch([path]).catch(() => {});
        return { record: kept };
      }
      if (kept !== null) {
        // Laid out by other code: made again in its place, unless a tab of that code still reads it.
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

  /** What a record says of where its result is: at `path` of the storage, filed as `where` says, or in memory (`path` null). */
  const filedAt = (where, path) => ({
    path,
    key: where.fileKey,
    fileKey: where.fileKey,
    address: where.address,
    persist: path !== null && where.persist,
    ...(path !== null && !where.persist ? { tab: opening } : {}),
    item: `computed:${where.fileKey}`,
    file: where.file,
  });

  /** The bytes of `record`'s result are whole: it is written, with its entries and its scope. False where the browser has no room for it. */
  async function complete(where, record, stored) {
    const scope = scopes.get(record.recipe?.scope?.cells)?.scope ?? null;
    const { written } = await writeWithRoom(
      // Kept for this store's life only when its dataset names no version: the intent names the folder this store holds.
      () => catalog.complete(record, { entries: stored, scope, ...(where.persist ? {} : { lock: directoryPath(where.directory) }) }),
      record.bytes - stored.size + (stored.inline?.length ?? 0), environment);
    // The catalog holds the scope from now on, beside this record: found there by whoever asks.
    if (written && scope !== null && scopes.delete(scope.digest)) countScopes();
    return written;
  }

  /**
   * Write to the storage, once it answers, what was kept in memory because it
   * did not (`entry` of `inHand`), byte for byte as it was laid out. Nobody
   * waits for the storage here, so it takes as long as it takes. A result
   * there is no room for stays in memory, and its record says so; one whose
   * writing failed for another reason waits on, and is written with the next
   * result. Never throws.
   */
  async function keep(entry) {
    const { id, code } = entry.record;
    const name = valuesName(id, code);
    const here = () => !closed && inHand.get(name) === entry;
    const { memory: _memory, waits: _waits, ...said } = entry.record;
    const settled = record => {
      entry.record = record;
      onSettled(record);
    };
    /** The write under way. @type {number|null} */
    let token = null;
    try {
      const where = await placed();
      if (!here()) return;
      if (where.folder === null) {
        settled({ ...said, memory: true, ...(where.noRoom ? { noRoom: true } : {}) });
        return;
      }
      const claimed = await writeWithRoom(() => claimKept(where, id, code, (...how) => beginWrite(where, id, code, ...how)), INLINE_RESULT_BYTES, environment);
      const { record: theirs = null, write: begun = null } = claimed.written ? claimed.value : {};
      token = begun;
      const write = token === null ? null : writes.get(token);
      if (!here()) {
        if (write === null) await letGo(name);
        return;
      }
      // Another tab kept the same values meanwhile: a next opening reads those, and what is open here is what it was.
      let kept = theirs === null ? null : { ...theirs, elements: said.elements };
      let noRoom = !claimed.written;
      if (write !== null && write.path !== null) {
        const { size } = entry.stored;
        for (let at = 0; at < size; at += HANDOFF_PIECE_BYTES) {
          await write.blob.append(await entry.reader.read(at, Math.min(HANDOFF_PIECE_BYTES, size - at)));
          await betweenPieces();
          if (!here()) return;
        }
        const { mode } = await write.blob.finish();
        if (!here()) return;
        const record = { ...said, ...filedAt(where, write.path), used: Date.now() };
        noRoom = write.blob.noRoom || (mode !== 'memory' && !(await complete(where, record, entry.stored)));
        if (mode !== 'memory' && !noRoom) {
          kept = record;
          if (held.has(name)) write.release();
          else held.set(name, write.release);
          end(token, write);
          // What reads it now reads its file: its bytes in memory go.
          if (mode === 'file') Object.assign(entry, { reader: blobReader(await resultFile(write.path)), from: FROM_STORAGE });
        }
      }
      if (kept !== null) {
        settled(kept);
        countMemory();
        if (!entry.held) await letGo(name);
        // Kept by another tab, its scope's cells are here still, held for the result in memory.
        const scope = kept.recipe?.scope?.cells ?? null;
        if (scope !== null) await settleScope(scope);
      } else if (noRoom) settled({ ...said, memory: true, noRoom: true });
    } catch {
      // Kept in memory still, and waiting.
    } finally {
      if (token !== null) await abort(token).catch(() => {});
    }
  }

  /** Every result that waits for the storage and is not being written there: `keep`. */
  function keepWaiting() {
    for (const entry of inHand.values()) {
      if (entry.record.waits !== true || entry.keeping !== null) continue;
      entry.keeping = keep(entry).finally(() => { entry.keeping = null; });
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
   * narrow it, or through `blocks`, which keeps a frame column after column),
   * or handed to the element writer to hold when it is small and in hand.
   *
   * @returns {Promise<{part: Object, dtype: string, length: number, bytes: number, sums: Uint32Array}>} `part`: what the
   *   element writer takes (`{region, dtype}`, or the values in hand)
   */
  async function storeArray(write, source, { row = 1, convert = null, dtype = null, blocks = null, signal = null } = {}) {
    if (ArrayBuffer.isView(source) && source.byteLength <= HELD_ARRAY_BYTES) {
      const values = blocks !== null ? blocks.whole(source) : convert === null ? source : convert(source);
      const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
      write.held += bytes.length;
      return { part: values, dtype: dtype ?? zarrV2Dtype(values), length: sourceLength(/** @type {any} */ (source)), bytes: bytes.length, sums: pageChecksumsOf(bytes) };
    }
    await write.blob.pad();
    const offset = write.blob.end;
    const sums = new PageChecksums();
    let type = dtype;
    const lay = async made => {
      type ??= zarrV2Dtype(made);
      const bytes = new Uint8Array(made.buffer, made.byteOffset, made.byteLength);
      sums.add(bytes);
      await write.blob.append(bytes);
    };
    const length = await readSource(source, async values => {
      if (blocks === null) await lay(convert === null ? values : convert(values));
      else for (const block of blocks.add(values)) await lay(block);
      // Between pieces the reader's other work runs: a view is read while a result is stored.
      await betweenPieces();
    }, { signal, row });
    if (blocks !== null) for (const block of blocks.end()) await lay(block);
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

  /**
   * A sparse matrix's arrays stored, and what is said of it: its written spec, its digest parts, its bytes. One it
   * shares with an element of the same result (`computed-format.js` `sharingArrays`) is that one's.
   */
  async function storeSparse(write, sparse, signal, element = null) {
    const nameOf = ({ slot, key, part }) => JSON.stringify([slot, key, part]);
    const rows = async part => {
      const source = sparse[part];
      const array = isStoredArray(source) ? write.arrays.get(nameOf(source.stored)) : await storeArray(write, source, { signal });
      if (array === undefined) throw new ContractError('computed-array-not-stored', `This result holds no ${source.stored.part} of ${source.stored.slot}['${source.stored.key}'].`);
      if (element !== null) write.arrays.set(nameOf({ ...element, part }), array);
      return array;
    };
    const indptr = await rows('indptr');
    const indices = await rows('indices');
    const data = await storeArray(write, sparse.data, { signal });
    if (indices.length !== data.length) throw Object.assign(new RangeError(`A sparse matrix has ${formatCountOf(indices.length, 'index', 'indices')} for ${formatCountOf(data.length, 'value')}.`), { code: 'computed-sparse-lengths' });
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
      if (shape.reduce((product, extent) => product * extent, 1) !== stored.length) throw Object.assign(new RangeError(`uns '${path}' has ${formatCountOf(stored.length, 'value')} for a shape of ${shape.join(' × ')}.`), { code: 'computed-uns-shape' });
      await write.writer.array(path, { ...partOf(stored), dtype: stored.dtype, shape });
      return { said: { encoding: 'array', values: await arrayDigest({ dtype: stored.dtype, shape, sums: stored.sums }) }, bytes: stored.bytes, json: numbers };
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype) {
      write.writer.dict(path);
      const said = {};
      let bytes = 0;
      let json = true;
      for (const [name, item] of Object.entries(value)) {
        const stored = await storeUns(write, `${path}/${name}`, item, signal);
        said[name] = stored.said;
        bytes += stored.bytes;
        json &&= stored.json;
      }
      return { said: { encoding: 'dict', items: said }, bytes, json };
    }
    // JSON leaves, null among them (anndata's null element, `element-writer.js` `nullElement`, as scanpy's `None`).
    await write.writer.unsValue(path, value);
    return { said: { encoding: 'json', value }, bytes: 0, json: true };
  }

  /**
   * A table stored a column an array, under a group of its own: numbers as
   * they are, text and labels as codes into the texts they name, checked as
   * a categorical's are, none missing. Its index is not kept: it counts the
   * rows, and whoever presents the table counts them again.
   */
  async function storeTable(write, spec, what, signal) {
    const { path, table: { columns }, labeling } = spec;
    write.writer.group(path, { ...encoding('dataframe', '0.2.0'), 'column-order': columns.map(({ name }) => name) });
    const said = [];
    const dtypes = [];
    let bytes = 0;
    let rows = null;
    for (const { name, kind, ...held } of columns) {
      const at = `${path}/${name}`;
      const which = `${what}: its column '${name}'`;
      const names = kind === 'labels' ? labeling.categories : held.texts;
      const facts = kind === 'numbers' ? null : new CodeFacts(names.length, which);
      const stored = await storeArray(write, facts === null ? held.values : held.codes, { convert: facts === null ? null : codes => facts.narrow(codes), signal });
      if (rows !== null && stored.length !== rows) throw Object.assign(new RangeError(`${which} holds ${formatCountOf(stored.length, 'row')} for the ${formatCountOf(rows, 'row')} of the columns before it.`), { code: 'computed-table-rows' });
      if (facts !== null && facts.missing > 0) throw Object.assign(new RangeError(`${which} names nothing in ${formatCountOf(facts.missing, 'row')}: a row with no text names the empty one.`), { code: 'computed-table-text-missing' });
      rows = stored.length;
      await write.writer.column(at, facts === null ? { kind: 'numbers', ...partOf(stored) } : { kind: 'categorical', codes: stored.part, categories: names, ordered: false });
      const values = await arrayDigest({ dtype: stored.dtype, shape: [rows], sums: stored.sums });
      said.push(kind === 'text' ? { name, kind, texts: names, values } : { name, kind, values });
      dtypes.push(facts === null ? stored.dtype : null);
      bytes += stored.bytes;
    }
    const names = columns.map(({ name }) => name);
    const about = { encoding: 'dataframe', shape: [rows, columns.length], columns: names, dtypes, labels: names.filter((_, at) => columns[at].kind === 'labels') };
    if (labeling === undefined) return { said: { encoding: 'table', columns: said }, bytes, about };
    // The categories its rows name are part of what it is, as a value's by them are (`put`).
    return { said: { encoding: 'table', columns: said, labeling }, bytes, about: { ...about, groups: labeling.key, categories: labeling.categories } };
  }

  /**
   * Store one element of the result being written.
   *
   * @param {number} token - `claim`'s `write`
   * @param {import('./computed-format.js').ElementSpec} raw
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<import('./computed-format.js').ResultElement>}
   */
  async function put(token, raw, { signal = null } = {}) {
    requireOpen();
    const write = writeOf(token);
    const spec = requireElementSpec(raw);
    const what = `${spec.slot}['${spec.key}']`;
    if (write.elements.some(element => sameElement(element, spec))) throw Object.assign(new Error(`${what} is already part of this result.`), { code: 'computed-element-twice' });
    if (write.busy) throw Object.assign(new Error('A result is written one element at a time.'), { code: 'computed-element-one-at-a-time' });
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
        collect(spec[spec.form]);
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
          about = { encoding: 'array', dtype: values.dtype, shape: [values.length], ...facts.finish(), ...(isGeneColumnSlot(spec.slot) ? { highest: facts.highest } : {}) };
        } else {
          const flags = piece => booleanFlags(piece, what);
          const nullable = column.kind !== 'booleans';
          const integers = column.kind === 'nullable-integer';
          const values = await storeArray(write, column.values, { convert: integers ? null : flags, dtype: integers ? null : '|b1', signal });
          const mask = nullable ? await storeArray(write, column.mask, { convert: flags, dtype: '|b1', signal }) : null;
          if (mask !== null && mask.length !== values.length) throw Object.assign(new RangeError(`${what} has a mask of ${formatCountOf(mask.length, 'value')} for its ${formatCountOf(values.length, 'value')}.`), { code: 'computed-mask-length' });
          await write.writer.column(spec.path, nullable ? { kind: column.kind, values: values.part, mask: mask.part } : { kind: 'booleans', values: values.part }, 'cell');
          const digestOf = array => arrayDigest({ dtype: array.dtype, shape: [array.length], sums: array.sums });
          said = { encoding: nullable ? column.kind : 'array', values: await digestOf(values), ...(mask === null ? {} : { mask: await digestOf(mask) }) };
          bytes = values.bytes + (mask?.bytes ?? 0);
          about = { encoding: nullable ? column.kind : 'array', dtype: values.dtype, shape: [values.length] };
        }
      } else if (spec.form === 'array' || spec.form === 'frame') {
        // A frame is its rows as one array, its column names an attribute of it: its index is the object's names,
        // which whoever writes the object writes (the mounted view presents it as a data frame of the base's).
        const { shape } = spec[spec.form];
        const columns = spec.form === 'frame' ? spec.frame.columns : null;
        const { values: source } = spec[spec.form];
        const blocks = columns === null ? null : new FrameBlocks(shape, sourceType(source));
        const values = await storeArray(write, source, { row: Math.max(1, shape[1]), blocks, signal });
        if (values.length !== shape[0] * shape[1]) throw Object.assign(new RangeError(`${what} has ${formatCountOf(values.length, 'value')} for a shape of ${shape.join(' × ')}.`), { code: 'computed-values-shape' });
        if (columns === null) await write.writer.array(spec.path, { ...partOf(values), dtype: values.dtype, shape, attrs: encoding('array', '0.2.0') });
        else await write.writer.frame(spec.path, { ...partOf(values), dtype: values.dtype, shape, columns });
        const digest = await arrayDigest({ dtype: values.dtype, shape, sums: values.sums });
        said = columns === null ? { encoding: 'array', values: digest } : { encoding: 'dataframe', columns, values: digest };
        bytes = values.bytes;
        about = columns === null ? { encoding: 'array', dtype: values.dtype, shape } : { encoding: 'dataframe', dtype: values.dtype, shape, columns };
      } else if (spec.form === 'cell') {
        // An original position is JSON alone: its record says it whole, so it is placed while its result is not here.
        await write.writer.unsValue(spec.path, spec.cell);
        said = { encoding: 'cell', position: spec.cell };
        bytes = 0;
        about = { encoding: 'numeric-scalar', value: spec.cell };
      } else if (spec.form === 'cells') {
        const positions = await storeArray(write, spec.cells, { convert: piece => originalPositions(piece, what), signal });
        await write.writer.array(spec.path, { ...partOf(positions), dtype: positions.dtype, shape: [positions.length], attrs: encoding('array', '0.2.0') });
        said = { encoding: 'cells', values: await arrayDigest({ dtype: positions.dtype, shape: [positions.length], sums: positions.sums }) };
        bytes = positions.bytes;
        about = { encoding: 'string-array', shape: [positions.length] };
      } else if (spec.form === 'matrix') {
        // A matrix made of another is what names its parts, JSON alone: its record says it whole. Its values are
        // other ones when a part's are, so its digest says the parts', which are written before it.
        const parts = Object.entries(MADE_BY[/** @type {'corrected'|'normalized'} */ (madeKindOf(spec.matrix))]).map(([part, slot]) => {
          const written = write.elements.find(each => each.slot === slot && each.key === spec.matrix[part] && each.modality === spec.modality);
          if (written === undefined) throw new ContractError('computed-matrix-order', `${what} is written after its ${part}, ${slot}['${spec.matrix[part]}'].`);
          return [part, written.digest];
        });
        await write.writer.unsValue(spec.path, spec.matrix);
        said = { encoding: 'matrix', ...spec.matrix, parts: Object.fromEntries(parts) };
        bytes = 0;
        about = { encoding: 'matrix', dtype: '<f4', value: spec.matrix };
      } else if (spec.form === 'table') {
        ({ said, bytes, about } = await storeTable(write, spec, what, signal));
      } else if (spec.form === 'sparse') {
        const stored = await storeSparse(write, spec.sparse, signal, spec);
        await write.writer.sparse(spec.path, stored.written);
        ({ said, bytes, about } = stored);
      } else {
        const stored = await storeUns(write, spec.path, spec.value, signal);
        bytes = stored.bytes;
        // A value that is JSON alone is all there is of it: a list says it whole, bytes or none.
        about = stored.json ? { encoding: stored.said.encoding === 'dict' ? 'dict' : 'value', value: spec.value } : { encoding: stored.said.encoding === 'dict' ? 'dict' : stored.said.encoding };
        // The categories a value's entries are by are part of what it is: the same numbers by other groups are another value.
        const { labeling } = spec;
        said = labeling === undefined ? stored.said : { ...stored.said, labeling };
        if (labeling !== undefined) about = { ...about, groups: labeling.key, categories: labeling.categories };
      }
      const element = { slot: spec.slot, key: spec.key, modality: spec.modality, role: spec.role, form: spec.form, digest: await elementDigest(said), bytes, about };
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
    if (write.busy) throw Object.assign(new Error('A result is finished once its last element is stored.'), { code: 'computed-finish-unstored' });
    if (typeof method !== 'string' || method === '') throw new ContractError('computed-method-unnamed', 'A computed result names its method.');
    if (write.elements.length === 0) throw Object.assign(new Error('A computed result holds at least one element.'), { code: 'computed-no-element' });
    const where = await filed();
    /** What this result is from now on: in memory, the entry whose record changes once it is kept after all. @type {{record: any, keeping?: Promise<void>|null}} */
    let finished;
    try {
      const { mode, size, inline, blob } = await write.blob.finish();
      const { entries } = write.writer.finish();
      const sums = Uint32Array.from(write.sums);
      const now = Date.now();
      const { remakeMs, ...took } = made;
      const ms = Number.isFinite(took.ms) ? took.ms : null;
      // What it takes: its blob (a file, or kept with its entries), every document and small array its entries hold,
      // and its blob's table of page checksums, kept beside them.
      let heldBytes = sums.byteLength;
      for (const entry of entries.values()) if (entry.bytes !== undefined) heldBytes += entry.bytes.length;
      let noRoom = write.noRoom || write.blob.noRoom;
      /** @returns {import('./computed-format.js').ResultRecord} */
      const recordOf = kept => ({
        kind: 'computed',
        id: write.id,
        ...filedAt(where, kept ? write.path : null),
        codeFingerprint: RESULT_FORMAT,
        format: RESULT_FORMAT,
        code: write.code,
        bytes: size + heldBytes,
        saves: null,
        used: now,
        createdAt: now,
        // What making it again costs (what the room weighs it by): nothing for values a notebook pushed, which are
        // read back from where they came; else what the run said it would, or what it took.
        cost: { ms: method === 'pushed' ? 0 : Number.isFinite(remakeMs) ? remakeMs : ms },
        rank: method === 'pushed' || write.elements.every(element => element.role === 'intermediate') ? 0 : 1,
        byReference: true,
        about: about ?? keptAbout(),
        method,
        recipe,
        elements: write.elements,
        summary,
        made: { ...took, ms, at: now },
        ...(mode === 'inline' ? { inline: true } : {}),
        ...(kept ? {} : { memory: true, ...(noRoom ? { noRoom: true } : {}), ...(write.waits ? { waits: true } : {}) }),
      });
      const stored = { entries: entriesRecord(entries), sums, size, inline };
      let record = recordOf(true);
      const kept = write.path !== null && mode !== 'memory' && await complete(where, record, stored);
      if (kept) {
        finished = { record };
        const name = valuesName(write.id, write.code);
        if (held.has(name)) write.release();
        else held.set(name, write.release);
      } else {
        // Kept in memory: no record names bytes the storage does not hold. One whole in the storage was refused its record.
        noRoom ||= write.path !== null && mode !== 'memory';
        record = recordOf(false);
        const whole = mode === 'file' ? await write.blob.recall() : blob;
        if (write.path !== null) {
          await catalog.settled([write.path]).catch(() => {});
          write.release();
        }
        const entry = { record, stored, reader: inline !== null ? bytesReader(inline) : blobReader(/** @type {Blob} */ (whole)), from: FROM_MEMORY, held: true, keeping: null };
        inHand.set(valuesName(write.id, write.code), entry);
        finished = entry;
        countMemory();
      }
      end(token, write);
    } catch (error) {
      await abort(token);
      throw error;
    }
    keepWaiting();
    // The storage answers again: the run ends as any other does, its result kept.
    if (where.silent !== true) await finished.keeping;
    return finished.record;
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
   * its record, held by this store until `release(id, record.code)`: the
   * values of `code`, else the first of those kept of the result
   * (`recordsOf`). Null when none is
   * kept (never made here, removed for room, laid out by other code, or
   * found damaged): it is then made again.
   *
   * @param {string} id
   * @param {{code?: string|null, signal?: AbortSignal|null, onDamage?: ((code: string) => void)|null}} [options] - `code`: the
   *   code behind the values asked for (null: any); `onDamage`: told once, with the code of the values
   *   opened, when a page read through this root does not match its checksum (those values are
   *   forgotten then, and that read refuses with `ComputedNotMade`)
   * @returns {Promise<{record: Object, root: Object}|null>}
   */
  async function open(id, { code = null, ...options } = {}) {
    requireOpen();
    requireResultId(id);
    const named = code === null ? null : await openValues(id, requireResultCode(code), options);
    if (named !== null) return named;
    for (const record of await recordsOf(id)) {
      const newest = record.code === code ? null : await openValues(id, record.code, options);
      if (newest !== null) return newest;
    }
    return null;
  }

  /** `open`, of the values of `code` alone. */
  async function openValues(id, code, { signal = null, onDamage = null }) {
    const name = valuesName(id, code);
    const here = inHand.get(name);
    if (here !== undefined) {
      here.held = true;
      if (here.record.path !== null) void catalog.touch([here.record.path]).catch(() => {});
      return { record: here.record, root: await rootOf(id, code, here, signal, onDamage) };
    }
    const record = await recordOf(id, code) ?? null;
    if (record === null) return null;
    const wasHeld = held.has(name);
    await hold(name, record.path);
    try {
      // Read again under the hold: a removal between the two is seen here.
      const stored = (await catalog.byPath(record.path)) === null ? null : await catalog.entries(record.fileKey, id, code);
      if (stored === null) throw Object.assign(new Error('The result was removed.'), { code: 'computed-removed' });
      let reader;
      if (stored.inline !== null) reader = bytesReader(stored.inline);
      else {
        const file = await resultFile(record.path);
        if (file.size < stored.size) throw Object.assign(new Error('The result\'s bytes are shorter than its record says.'), { code: 'computed-bytes-short' });
        reader = blobReader(file);
      }
      const source = { record, stored, reader, from: FROM_STORAGE, held: true, keeping: null };
      const root = await rootOf(id, code, source, signal, onDamage);
      await catalog.touch([record.path]).catch(() => {});
      // In hand for as long as it is held here (`letGo`).
      if (held.has(name) && !closed) inHand.set(name, source);
      return { record, root };
    } catch (error) {
      if (signal?.aborted) {
        if (!wasHeld) await release(id, code);
        throw error;
      }
      // Not what its record says: forgotten (its bytes go once nobody holds them), and made again.
      await release(id, code);
      await forgetKept(environment, record.path);
      return null;
    }
  }

  /**
   * A result's store root over what reads its blob, each read checked against its page's checksum. `source`:
   * `{record, stored, reader, from}`, as it is at each read (one in memory is read from its file once it is kept: `keep`).
   */
  function rootOf(id, code, source, signal, onDamage) {
    const { stored } = source;
    let told = false;
    // Bytes that are not what was written forget the result: its record goes, so it is found as not made and made again.
    const damaged = () => {
      const name = valuesName(id, code);
      if (inHand.get(name) === source) inHand.delete(name);
      if (source.record.path !== null) void forgetKept(environment, source.record.path);
      else {
        const scope = source.record.recipe?.scope?.cells ?? null;
        countMemory();
        if (scope !== null) void settleScope(scope);
      }
      if (!told) onDamage?.(code);
      told = true;
    };
    const read = checkedRead((offset, length) => source.reader.read(offset, length), { size: stored.size, sums: stored.sums, label: LABEL, onDamage: damaged });
    const checked = {
      size: stored.size,
      // A page that does not match its checksum, and bytes the browser can no longer read (the file
      // changed or went under the read), refuse as a result that is not here does: one answer for all.
      read: (offset, length, options) => read(offset, length, options).then(bytes => {
        options?.activity?.readFrom?.(source.from);
        return bytes;
      }).catch(error => {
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
   * Let go of this store's hold on the values of `code` of a result (they
   * are no longer shown here). Resolves once the browser has let their lock
   * go: a removal of them waits for it.
   */
  const release = (id, code) => letGo(valuesName(id, code));

  /** `release`, by the values' name. */
  function letGo(name) {
    const hold = held.get(name);
    held.delete(name);
    const entry = inHand.get(name);
    if (entry !== undefined) {
      entry.held = false;
      // Kept in the storage, another tab may remove it from now on: it is asked for again.
      if (entry.record.path !== null) inHand.delete(name);
    }
    return Promise.resolve(hold?.());
  }

  /**
   * One element of a kept result, whole: its arrays by name (`parts`,
   * each an array of its own) and what names them (`literals`), as
   * `computed-format.js` `specOfRead` puts them together again. Of a table,
   * some of its columns or a run of its rows may be asked for: what is read
   * is a table of those, and of its bytes only the pages that hold them.
   *
   * @param {string} id
   * @param {{slot: string, key: string, modality?: string|null}} element
   * @param {{code?: string|null, signal?: AbortSignal|null, columns?: ReadonlyArray<string>|null, rows?: [number, number]|null}} [options] -
   *   `code`: the code behind the values to read, as `open` takes it. Of a table: `columns`, those read, in the order
   *   given (null: every one, in its own); `rows`, from the first to before the second (null: every one)
   * @returns {Promise<{parts: Record<string, ArrayBufferView>, literals: Object}>}
   */
  async function read(id, element, { code = null, signal = null, columns = null, rows = null } = {}) {
    const holding = new Set([...held.keys(), ...[...inHand].filter(([, entry]) => entry.held).map(([name]) => name)]);
    const opened = await open(id, { code, signal });
    if (opened === null) throw new ComputedNotMade({ id, slot: element.slot, key: element.key });
    try {
      const listed = opened.record.elements.find(item => sameElement(item, element));
      if (listed === undefined) throw Object.assign(new Error(`This result has no ${element.slot}['${element.key}'].`), { code: 'computed-no-such-element' });
      // Where `put` wrote it (`elementPath`, as `requireElementSpec` gives it: `raw/var/<key>` for raw's genes), read
      // by the form it was given as.
      const path = elementPath(listed).split('/');
      const { form } = listed;
      if (form !== 'table' && (columns !== null || rows !== null)) throw new ContractError('computed-read-table-only', `${element.slot}['${element.key}'] is read whole: only a table is read by its columns and rows.`);
      let node = opened.root;
      for (const name of path) node = isGroup(node) ? node.get(name) : null;
      if (node === null || node === undefined) throw Object.assign(new Error(`${element.slot}['${element.key}'] is missing from its result.`), { code: 'computed-element-missing' });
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
        if (kind === 'null') return null;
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
      if (form === 'matrix') return { parts, literals: { form: 'matrix', matrix: listed.about.value } };
      if (form === 'value') {
        const value = await unsOf(node, '');
        // The labeling it is by is kept in its record, beside its bytes (`put`).
        const { groups, categories } = listed.about;
        return { parts, literals: typeof groups === 'string' ? { form: 'value', value, labeling: { key: groups, categories: [...categories] } } : { form: 'value', value } };
      }
      if (form === 'table') {
        const { columns: names, labels, shape: [count], groups, categories } = listed.about;
        const [from, to] = rows ?? [0, count];
        if (!(Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from <= to && to <= count)) {
          throw Object.assign(new RangeError(`${element.slot}['${element.key}'] has ${formatCountOf(count, 'row')}: rows ${from} to ${to} are not among them.`), { code: 'computed-table-rows-asked' });
        }
        const read = [];
        for (const name of columns ?? names) {
          if (!names.includes(name)) throw Object.assign(new RangeError(`${element.slot}['${element.key}'] has no column '${name}': its columns are ${names.join(', ')}.`), { code: 'computed-table-column-asked' });
          const column = node.get(name);
          const held = isGroup(column) ? column.get('codes') : column;
          parts[name] = await held.read([[from, to]], options);
          if (labels.includes(name)) read.push({ name, kind: 'labels' });
          else if (isGroup(column)) read.push({ name, kind: 'text', texts: Array.from(await column.get('categories').read(undefined, options)) });
          else read.push({ name, kind: 'numbers' });
        }
        const table = { form: 'table', columns: read };
        // By the labeling still, where one of its columns is read.
        return { parts, literals: read.some(({ kind }) => kind === 'labels') ? { ...table, labeling: { key: groups, categories: [...categories] } } : table };
      }
      if (!isArrayNode(node)) throw Object.assign(new Error(`${element.slot}['${element.key}'] is not the array its result says.`), { code: 'computed-element-array' });
      if (form === 'cell') {
        const value = await node.read(undefined, options);
        return { parts, literals: { form: 'cell', cell: Number(ArrayBuffer.isView(value) ? value[0] : value) } };
      }
      parts.values = await whole(node);
      if (form === 'cells') return { parts, literals: { form: 'cells' } };
      if (form === 'frame') return { parts, literals: { form: 'frame', shape: [...node.shape], columns: Array.from(attributeValue(node, 'columns'), String) } };
      return { parts, literals: { form: 'array', shape: [...node.shape] } };
    } finally {
      opened.root.close?.();
      if (!holding.has(valuesName(id, opened.record.code))) await release(id, opened.record.code);
    }
  }

  /** The folder of the runs' scratch, made where missing; null where this realm keeps no files. */
  async function scratchFolder() {
    const root = await storageRoot(environment);
    if (root === null) return null;
    try {
      return await root.getDirectoryHandle(RUN_SCRATCH_DIRECTORY, { create: true });
    } catch {
      return null;
    }
  }

  /**
   * A scratch file of a run's own, locked: `access` to write it (null where
   * this realm writes no file), and `letGo`, which removes it and lets its
   * lock go. Null where this realm keeps no files.
   */
  async function scratchFile() {
    swept ??= sweepScratch();
    await swept;
    const folder = await scratchFolder();
    if (folder === null) return null;
    const id = createOpaqueId();
    const name = `${id}.bin`;
    // Locked before it is made: no sweep of another store meets it unlocked.
    const release = await holdShared(locks, `${RUN_SCRATCH_DIRECTORY}/${name}`);
    /** @type {any} */
    let access = null;
    const remove = () => folder.removeEntry(name).catch(() => {});
    const letGo = async () => {
      try {
        access?.close();
      } catch {
        // Closed already.
      }
      await remove();
      await release();
    };
    try {
      const handle = await folder.getFileHandle(name, { create: true });
      if (typeof handle.createSyncAccessHandle === 'function') access = await openSyncAccess(handle);
    } catch (error) {
      await letGo();
      throw error;
    }
    return { id, access, remove, release, letGo };
  }

  /**
   * Every scratch file whose lock nobody holds, removed: what a tab left that
   * died while a run of it held a spill (the module's note). A file is
   * locked from before it is made to after it is removed, so one a run
   * holds is never met unlocked. Never throws.
   */
  async function sweepScratch() {
    try {
      const folder = await scratchFolder();
      if (folder === null) return;
      const names = [];
      for await (const [name] of folder.entries()) names.push(name);
      for (const name of names) await whileUnheld(locks, `${RUN_SCRATCH_DIRECTORY}/${name}`, () => folder.removeEntry(name).catch(() => {}));
    } catch {
      // Left for the next open.
    }
  }

  /** A spill refused (`SPILL_REFUSED`), saying why. */
  const spillRefused = (words, cause = undefined) => Object.assign(new Error(words, cause === undefined ? undefined : { cause }), { code: SPILL_REFUSED });

  /**
   * Keep a run's array aside while the run goes on (the module's note): its
   * elements, as they come over `handoff`'s port, written in order to a
   * scratch file of their own. Answers once the array is whole there.
   * Stopped (`signal`, or the dataset closed) or failed, its file is
   * removed before it rejects; refused room, or a file, or an answer, it
   * rejects with `SPILL_REFUSED`.
   *
   * @param {import('../../numerics/engine/handoff.js').ArrayHandoff} handoff - What the run hands over
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{spill: string, bytes: number, writeMs: number}>} `spill`: its id, what `streamSpill` and
   *   `dropSpill` take; `writeMs`: what writing its pieces took this thread
   */
  async function spill(handoff, { signal = null } = {}) {
    requireOpen();
    signal = signal === null ? life.signal : AbortSignal.any([signal, life.signal]);
    const Type = handoffType(handoff);
    const bytes = handoff.length * Type.BYTES_PER_ELEMENT;
    const kept = `so the ${formatBytes(bytes)} this computation keeps aside while it runs cannot be kept.`;
    const scratch = await askStorage(environment, scratchFile, undefined, late => late?.letGo());
    if (scratch === undefined) throw spillRefused(`This browser's storage gives no answer, ${kept}`);
    if (scratch === null) throw spillRefused(`This browser keeps no files for this page, ${kept}`);
    const { id, access, remove, release, letGo } = scratch;
    try {
      if (access === null) throw spillRefused(`This browser writes no file of this page from here, ${kept}`);
      // Room as the browser's estimate says it, from what nothing needs; the write itself is the limit.
      const left = await storageLeft(environment);
      if (left !== null && left < bytes) await makeRoomByEstimate(environment, bytes - left);
      let writeMs = 0;
      const length = await readSource(handoff, async (values, offset) => {
        const from = performance.now();
        const at = offset * Type.BYTES_PER_ELEMENT;
        const piece = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
        const laid = await writeWithRoom(() => writeAt(access, piece, at), bytes - at, environment);
        if (laid.written === false) throw spillRefused(`This browser gave no room in its storage for the ${formatBytes(bytes)} this computation keeps aside while it runs.`, laid.refusal);
        writeMs += performance.now() - from;
      }, { signal, row: handoff.row });
      if (length !== handoff.length) throw Object.assign(new RangeError(`A run kept ${formatCountOf(length, 'element')} aside where it said ${handoff.length}.`), { code: 'computed-spill-length' });
      requireHeld(access, bytes);
      access.flush();
      spills.set(id, { access, remove, release, Type, length });
      return { spill: id, bytes, writeMs };
    } catch (error) {
      await letGo();
      throw error;
    }
  }

  /**
   * Elements `[from, to)` of the scratch `id` keeps (`spill`), read now: an
   * array of their type of its own (what `streamSpill` posts).
   *
   * @param {string} id
   * @param {number} from
   * @param {number} to
   * @returns {Float32Array|Float64Array|Int32Array|Uint32Array|Uint8Array}
   */
  function readSpill(id, from, to) {
    requireOpen();
    const kept = spills.get(id);
    if (kept === undefined) throw Object.assign(new Error('This computation\'s scratch is no longer kept (its run ended, or its dataset closed).'), { code: 'computed-scratch-gone' });
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from || to > kept.length) throw Object.assign(new RangeError(`The scratch holds ${formatCountOf(kept.length, 'element')}, not [${from}, ${to}).`), { code: 'computed-scratch-range' });
    const out = new kept.Type(to - from);
    readWhole(kept.access, new Uint8Array(out.buffer), from * kept.Type.BYTES_PER_ELEMENT);
    return out;
  }

  /**
   * Fill a run's stream from the scratch `id` keeps (`spill`): every block
   * its wire says (traversal after traversal, or a resident stream's first),
   * each block's rows read from the file as it is written, cut as `cut`
   * says (the output stream's, `numerics/program.js` `outputCutOf`), each
   * piece posted (`post`) to whoever passes it on to the gang. The gang's
   * release and landings reach it through `spillStreamFree` and
   * `spillStreamLanded`, by the wire's id. `signal` stops it.
   *
   * @param {string} id
   * @param {{cut: import('../../numerics/program.js').StreamRun, wire: import('../../numerics/engine/handoff.js').StreamWire,
   *   post: (message: Object, transfer: Transferable[]) => void, signal?: AbortSignal|null}} options
   * @returns {Promise<import('../../numerics/engine/handoff.js').StreamFill>} With `readMs`: what reading its rows took
   */
  async function streamSpill(id, { cut, wire, post, signal = null }) {
    requireOpen();
    if (!spills.has(id)) throw Object.assign(new Error('This computation\'s scratch is no longer kept (its run ended, or its dataset closed).'), { code: 'computed-scratch-gone' });
    const { row } = cut.integers;
    const rows = Object.keys(wire.parts).find(part => part !== wire.head);
    let readMs = 0;
    const read = (first, end) => {
      const from = performance.now();
      const values = readSpill(id, first * row, end * row);
      readMs += performance.now() - from;
      return values;
    };
    /** @type {{wire: Object, deliver: Function, free?: (upTo: number) => void, landed?: (upTo: number) => void}} */
    const target = { wire, deliver: post };
    spillStreams.set(wire.id, target);
    try {
      const fill = await fillStream(/** @type {any} */ (target), rowsSource(read, cut, { head: wire.head, rows: /** @type {string} */ (rows) }), signal);
      return { ...fill, readMs };
    } finally {
      spillStreams.delete(wire.id);
    }
  }

  /**
   * Let the scratch `id` go: its file removed and its lock released. A
   * scratch no longer kept is let go already. Never throws.
   *
   * @param {string} id
   */
  async function dropSpill(id) {
    const kept = spills.get(id);
    if (kept === undefined) return;
    spills.delete(id);
    try {
      kept.access.close();
    } catch {
      // Closed already.
    }
    await kept.remove();
    await kept.release();
  }

  return Object.freeze({
    claim,
    put,
    finish,
    abort,
    open,
    read,
    release,
    spill,
    streamSpill,
    /** The gang freed every block up to `upTo` of the stream filled from scratch with the wire `wireId` (`streamSpill`). */
    spillStreamFree: (wireId, upTo) => spillStreams.get(wireId)?.free?.(upTo),
    /** Every block up to `upTo` of that stream is in every member it was posted to. */
    spillStreamLanded: (wireId, upTo) => spillStreams.get(wireId)?.landed?.(upTo),
    dropSpill,
    /**
     * The record of the values of `code` of a kept result, or null: one read of the catalog, and no hold of them
     * (`recordOf`); without a code, the first of those kept of it (`recordsOf`). Undefined where the storage gives no
     * answer: nobody knows then whether it is kept. `pressed`: for what a person pressed and what ends without it
     * (`utils/storage-wait.js` `askOnPress`).
     */
    async record(id, code = null, { pressed = false } = {}) {
      const look = async filedWhere => {
        if (code !== null) return recordOf(id, code, filedWhere);
        const where = await filedWhere();
        return (await recordsOf(id, async () => where))[0] ?? (where.silent === true ? undefined : null);
      };
      const found = await look(filedToLook);
      return found === undefined && pressed ? askOnPress(() => look(placed), undefined) : found;
    },
    /** The records of a kept result, one a code (`recordsOf`). */
    records: recordsOf,
    /** Whether the result `id` is kept here as other code laid it out: never read, made again. */
    async writtenByOtherCode(id) {
      return (await recordsNamed(requireResultId(id))).some(record => record.memory !== true && writtenByOtherCode(record));
    },
    refile,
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
      if (typeof id !== 'string' || id === '' || (kind !== 'tab' && kind !== 'history')) throw new ContractError('computed-holder', 'A holder of results is named, and is a tab or a history.');
      const referred = [...ids].map(requireResultId);
      const digests = new Set(scopeDigests);
      for (const digest of digests) if (typeof digest !== 'string' || digest === '') throw new ContractError('computed-holder-scope', 'A holder names each scope by the digest of its cells.');
      const before = namedBy.get(id) ?? new Set();
      namedBy.set(id, digests);
      const keep = async where => {
        let letGo = 0;
        if (where.folder !== null) {
          const cells = [...digests].flatMap(digest => (scopes.has(digest) ? [scopes.get(digest).scope] : []));
          const gone = await catalog.setRefs({ id, kind, fileKey: where.fileKey, address: where.address, lock }, referred, { named: digests, cells });
          await removeUnreferred(environment, gone);
          letGo = gone.ids.length;
          // What it names is beside its reference now: whatever told it need not hold it here any longer.
          for (const digest of digests) if (scopes.has(digest)) scopes.get(digest).tells = 0;
        }
        // What it named before may be nobody's any more.
        for (const digest of new Set([...digests, ...before])) await settleScope(digest);
        return letGo;
      };
      // Told while the storage gives no answer, it is kept once there is one, unless it named others since.
      const where = await askStorage(environment, placed, null, late => (closed || namedBy.get(id) !== digests ? null : keep(late)));
      return keep(where ?? await placeInMemory());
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
    /** The scope `digest` names: held here, else as the catalog keeps it, for this file or beside a holder told of it under another key; null when neither. */
    async scope(digest) {
      if (scopes.has(digest)) return scopes.get(digest).scope;
      const where = await filed();
      return where.folder === null ? null : await catalog.scope(where.fileKey, digest) ?? catalog.scopeNamed(digest);
    },
    /**
     * The dataset is no longer open here: writes under way stop, every
     * hold goes, what was kept in memory goes, every run's scratch goes, and
     * the results of a dataset without a version are removed with it.
     * Never throws.
     */
    async close() {
      if (closed) return;
      closed = true;
      cancel(life, 'closed', 'The dataset these results are of is no longer open.');
      for (const token of [...writes.keys()]) await abort(token).catch(() => {});
      for (const id of [...spills.keys()]) await dropSpill(id);
      await Promise.all([...held.keys()].map(letGo));
      inHand.clear();
      countMemory();
      scopes.clear();
      namedBy.clear();
      countScopes();
      if (filing === null) return;
      // A storage that gives no answer holds up nobody's leaving: the hold it grants later is let go.
      const where = await askStorage(environment, () => filing, null, late => late.release()).catch(() => null);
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
