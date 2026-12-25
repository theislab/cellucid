/**
 * The parts of a remote file downloaded before, kept in this browser across
 * visits: whoever opens the same version of the same file again (another
 * day, another tab) downloads none of the bytes any reader of it fetched
 * before (its structure, chunk indexes, embeddings, obs columns, the chunks
 * a gene read), only what no earlier reading fetched -- however short the
 * visit that fetched them.
 *
 * **What is kept, and under what.** Every byte a reader fetches of a
 * remote file is written through to the origin-private file system as it
 * arrives, kept as the kept-store machinery keeps converted stores and gene
 * indexes (`data/anndata/transcode/space.js`: a shared Web Lock while it is
 * used, removal under the browser's real quota, the Session panel's Stored
 * list), as **journals** (`space.js` `openKeptJournal`): a directory whose
 * manifest is written first, so it is kept from its first byte; each piece
 * fetched is appended to its bytes, then a record of where it is of the
 * file, framed by its length and CRC-32 and carrying the piece's page
 * checksums (`formats/io/page-checks.js`). A reader's journal is closed --
 * never appended to again, so another reader may read it -- once its reads
 * go quiet for the link's retransmission timeout, when the page is hidden
 * or left, and when the reader closes; the next piece begins a new one.
 * The journals an opening finds of its file are merged into one once its
 * reads went quiet (`_merge`: their kept ranges copied into a new journal,
 * the old ones let go), so the journals a file's first byte waits for do
 * not grow with the visits made to it; a journal larger than every smaller
 * one together stays as it is, so what is copied over the visits stays
 * near what was kept (measured: 23_decisions_partial_reading.md). A read
 * does not wait for its write, and a write is the operating system's once it
 * returns, so a visit of any length keeps what it fetched: a tab closed at once,
 * a worker ended, a browser that crashes loses at most the pieces still waiting
 * to be written, which the next visit fetches again; a machine that stops (power lost)
 * may lose what the disk had not yet stored, whose records then do not read
 * whole or do not match their checksums, and are not used. The page asks
 * its reader workers to have the disk hold what they wrote when it is
 * hidden or left (`flushKeptParts`, `data/anndata-reader-client.js`).
 * Every journal of a file is filed under `{parts: identity, size}`: the
 * file's identity (its key and the version its host or provider stated for
 * this opening; signature and token query parameters never part of it,
 * `kept-format.js` `cacheKey`) and its exact size, so a file that grew or shrank
 * is another file. Only a file whose identity names a version is kept
 * (`formats/io/identity.js` `persistsAcrossVisits`): a file known by its size alone may
 * change under it, and nothing of it is kept. Nothing is kept of a file
 * read from this machine or a notebook kernel (`sameMachine`: a loopback
 * address, `cellucid serve`, the widget's host) or of a store a Python or R
 * server serves (`keptParts: false`): a copy spares no download, and a
 * served store made from an object in memory is named anew every run. The
 * bytes of a file a transcoder reads whole (an R object) are not kept as
 * parts: its converted store is what is kept of it; nor are bytes read once
 * (a cell export's, a copy of the dataset's: `keepInMemory: false`), which
 * no view reads again. A store folder on a web
 * host keeps its objects only under a version that names its content (the
 * commit a provider reads it at: `data/anndata/open.js`).
 *
 * **How a read uses it.** The byte reader (`byte-reader.js`) answers a read
 * from its own memory first (cached metadata, surplus of merged requests),
 * then from the kept parts (a read of this machine's disk, never a request),
 * and fetches only what neither holds -- through the page's memory of
 * other readers' bytes (`range-cache.js`) and, past it, the host. Its plans
 * treat kept bytes as present: no request asks for them, and two ranges
 * are never merged across kept bytes (a merged request would fetch them
 * again). The kept ranges of a file are held in order (`SortedRanges`), so
 * finding them at an opening and every lookup cost a sort and a search,
 * whatever their number: an atlas whose analyses read a hundred thousand
 * ranges opens again at once.
 *
 * **A storage that does not answer** holds up no read: the first read waits
 * for what is kept of the file no longer than anything a person asked for
 * waits for the storage (`ready`, `utils/storage-wait.js`), and the file is
 * then read from its host as if nothing were kept. What the storage answers
 * later (`answered`) is used from then on, and what was fetched meanwhile is
 * kept then: held in memory until the answer, counted with the other fetched
 * bytes and within their budget (`memory-budget.js` `fetchedRanges`). Over
 * it, the latest are not held: a next opening begins with the first.
 *
 * **What a kept part is checked against before it is used** (`answered`):
 *
 * - the file's version: its journals are filed under the identity this
 *   opening established from its host or provider (`data/sources`: a
 *   content name where the source has one -- a census build, a checksum, a
 *   commit or revision; else its exact size with its Last-Modified date and
 *   strong ETag). A journal of another version is never found, and opening
 *   a file removes what is kept of its other versions, of every kind
 *   (`space.js` `forgetOtherVersions`, called by `data/anndata/open.js`
 *   before anything kept is used);
 * - every journal's manifest is stamped with the code fingerprint of kept
 *   parts (`space.js` `codeFingerprintOf`: a digest of the code that says
 *   what a journal is, `kept-format.js`, `kept-journal.js` and the page
 *   checksums; a journal stamped by other code is removed, never read) and
 *   is of this identity, and its records are read only as far as they are
 *   whole, match their CRC-32s and name bytes its file holds; a journal
 *   still being written (by another tab: its writer holds its writing
 *   lock) is left to the next opening;
 * - every read of kept bytes checks each 16 KiB page it touches against its
 *   CRC-32; a page that does not match is damage: the journal is forgotten
 *   (its ranges are no longer used, its directory removed once nobody holds
 *   it) and the read fetches those bytes from the host. Its checksums say
 *   what was written, not that the host sent it so: a piece that breaks its
 *   format when it is decoded is read again from the host, and a journal
 *   that holds other bytes for it is forgotten too (`replace`,
 *   `formats/io/anew.js`).
 *
 * **It gives way to what a person made** (`room.js` `writeMade`): a journal
 * asked for is read no more, and goes once the reads under way have ended;
 * its ranges are fetched from the host again, and nothing more is kept of
 * the file in that opening (`_give`).
 *
 * A file that changes while it is open is refused by its byte source
 * (`byte-source.js`, `CHANGED`); the kept parts then forget every kept copy
 * of the file (`onChanged`) and the read fails with that message: reopening
 * reads the new version. A file whose reads cannot name the version they
 * read (Google Drive's public reads: no validator) keeps its pieces only
 * once its provider confirms that the version it was opened as still holds
 * (`confirm`, `sources/access.js`): asked once its reads go quiet for the
 * link's retransmission timeout and when the page is hidden, and recorded
 * in the journal; a later opening uses only the pieces a confirmation
 * follows, and a version that no longer holds is a changed file.
 *
 * **What makes a kept copy stale** is an answer that is the file's own and
 * names or shows another version: another validator, another size, other
 * bytes, a provider's other checksum. No answer, a refusal (401, 403), a
 * file not found (404, 410), a failing server (5xx) and a web page in the
 * file's place (a network's sign-in, a site's own page for a path it has
 * nothing at) say nothing of the version: the read fails and says why, and
 * everything kept stays.
 *
 * @module data/kept/kept-parts
 */

import { isLoopbackHostname } from '../../utils/loopback.js';
import { KeptCopyDamage } from '../../formats/io/page-checks.js';
import { BYTE_SOURCE_FAILURES, ByteSourceError, fetchOnce, httpByteSource, requireFileAnswer } from '../../formats/io/byte-source.js';
import { routedFetch } from '../../formats/io/host-fetch.js';
import { MIN_STALL_TIMEOUT_MS } from '../../formats/io/link.js';
import { EMBEDDED_HOST_ORIGIN } from '../../formats/io/host-fetch.js';
import {
  THIS_TAB,
  findKeptStores,
  forgetKeptFile,
  heldByOneOnly,
  onDirectoryAskedFor,
  openKeptJournal,
} from '../anndata/transcode/space.js';
import { identityDigest, keptAbout } from '../anndata/transcode/kept-format.js';
import { keptPartsIdentity } from '../anndata/transcode/kept-journal.js';
import { persistsAcrossVisits } from '../../formats/io/identity.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { settleQuietly } from '../../utils/errors.js';
import { askForKept, askStorage } from '../../utils/storage-wait.js';
import { debounce } from '../../utils/debounce.js';
import { measureOf } from '../../utils/machine.js';
import { noteMemoryChanged, registerResidentHolder, residencyBudgetBytes } from '../memory-budget.js';

/** The kept parts in this realm that write a journal: what `flushKeptParts` asks to hold. */
const live = new Set();
/** The kept parts in this realm being closed, each until it holds nothing (`flushKeptParts` waits for them). @type {Set<Promise<void>>} */
const closing = new Set();

/**
 * What this realm's readers fetched before the storage answered, oldest
 * first: `keep` keeps it once it has.
 * @type {Set<{parts: KeptParts, bytes: number, keep: () => void}>}
 */
const awaiting = new Set();

const awaitingBytes = () => [...awaiting].reduce((sum, { bytes }) => sum + bytes, 0);

/** Stops counting them in this realm's memory; null while there are none. @type {(() => void)|null} */
let stopCounting = null;

/** Hold `pieces` no more. */
function letGoAwaiting(pieces) {
  for (const piece of pieces) awaiting.delete(piece);
  if (awaiting.size > 0 || stopCounting === null) return;
  stopCounting();
  stopCounting = null;
}

/** Let the latest of them go until at most `budget` bytes are held. */
function trimAwaiting(budget) {
  let over = awaitingBytes() - budget;
  if (over <= 0) return null;
  const latest = [];
  for (const piece of [...awaiting].reverse()) {
    if (over <= 0) break;
    latest.push(piece);
    over -= piece.bytes;
  }
  letGoAwaiting(latest);
  return 'fetched bytes waiting for the browser\'s storage';
}

/** What this realm's writes through to kept parts wrote, and the milliseconds they took (`keptWriteBytesPerMs`). */
const writing = { bytes: 0, ms: 0 };

/**
 * The bytes a millisecond this realm writes a fetched piece through to the
 * kept parts at (each piece's range and record appended to its journal,
 * page checksums included), over every write since it started; null before
 * the first. What a run that fetches parts of a versioned file adds to its
 * first traversal is priced at it (`data/anndata/subsample-plan.js`
 * `passReadMs`). Read as `utils/machine.js` names it.
 *
 * @returns {number|null}
 */
export function keptWriteBytesPerMs() {
  return measureOf('keptWriteBytesPerMs', () => (writing.ms > 0 ? writing.bytes / writing.ms : null));
}

/** The most of a kept range one read of a merge holds in memory while it is copied (a scheduling choice). */
const MERGE_PIECE_BYTES = 16 * 1024 * 1024;

/**
 * Have the disk hold what every reader of this realm wrote (the page is
 * hidden or being left: `data/anndata-reader-client.js` asks its reader
 * workers on `visibilitychange` and `pagehide`), once every write asked for
 * so far is made; a source whose reads name no version asks its provider to
 * confirm them. Resolves once each is done or let go, and every reader
 * closing has let go of what it held. Never throws.
 *
 * @returns {Promise<void>}
 */
export function flushKeptParts() {
  return Promise.all([...[...live].map(parts => parts.flush()), ...closing]).then(() => {});
}

/** Whether the parts of a file with this identity are kept at all: only under a version. */
function keepsParts(identity) {
  return persistsAcrossVisits(identity);
}

/** Entries a block of `SortedRanges` holds before it is split in two (a structure choice: a search, then a shift within one block). */
const BLOCK_ENTRIES = 512;

/**
 * The kept ranges of one object, sorted by start and disjoint
 * (`{start, end, ...}`), in blocks: finding the first that ends after an
 * offset is two binary searches, and an insertion shifts one block, so
 * neither grows with how many ranges are kept.
 */
class SortedRanges {
  constructor() {
    /** @type {Array<Array<{start: number, end: number}>>} */
    this._blocks = [];
    this.size = 0;
  }

  /**
   * Ranges in any order, overlapping or not, as sorted disjoint ranges: a
   * byte two of them hold is the first's (by start); a range cut by another
   * keeps the rest, its `offset` moved with its start.
   *
   * @param {Array<{start: number, end: number, offset: number}>} entries
   * @returns {SortedRanges}
   */
  static of(entries) {
    const sorted = [...entries].sort((a, b) => a.start - b.start || b.end - a.end);
    const out = new SortedRanges();
    let block = [];
    let at = -Infinity;
    for (const entry of sorted) {
      const start = Math.max(entry.start, at);
      if (start >= entry.end) continue;
      block.push(start === entry.start ? entry : { ...entry, start, offset: entry.offset + (start - entry.start) });
      at = entry.end;
      if (block.length === BLOCK_ENTRIES) {
        out._blocks.push(block);
        block = [];
      }
    }
    if (block.length > 0) out._blocks.push(block);
    out.size = out._blocks.reduce((sum, item) => sum + item.length, 0);
    return out;
  }

  /** The block and the place in it of the first range that ends after `offset` (past the last: `[blocks, 0]`). */
  _find(offset) {
    const blocks = this._blocks;
    let low = 0;
    let high = blocks.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (blocks[middle][blocks[middle].length - 1].end <= offset) low = middle + 1;
      else high = middle;
    }
    if (low === blocks.length) return [low, 0];
    const block = blocks[low];
    let first = 0;
    let last = block.length;
    while (first < last) {
      const middle = (first + last) >>> 1;
      if (block[middle].end <= offset) first = middle + 1;
      else last = middle;
    }
    return [low, first];
  }

  /** The ranges that end after `offset`, in order. */
  *from(offset) {
    let [b, i] = this._find(offset);
    for (; b < this._blocks.length; b++, i = 0) {
      const block = this._blocks[b];
      for (; i < block.length; i++) yield block[i];
    }
  }

  *[Symbol.iterator]() {
    for (const block of this._blocks) yield* block;
  }

  /** Insert a range no kept range overlaps. */
  insert(entry) {
    this.size++;
    if (this._blocks.length === 0) {
      this._blocks.push([entry]);
      return;
    }
    let [b, i] = this._find(entry.start);
    if (b === this._blocks.length) {
      b = this._blocks.length - 1;
      i = this._blocks[b].length;
    }
    const block = this._blocks[b];
    block.splice(i, 0, entry);
    if (block.length > 2 * BLOCK_ENTRIES) this._blocks.splice(b, 1, block.slice(0, BLOCK_ENTRIES), block.slice(BLOCK_ENTRIES));
  }

  /** Keep only the ranges `keep` says to. */
  retain(keep) {
    this._blocks = this._blocks.map(block => block.filter(keep)).filter(block => block.length > 0);
    this.size = this._blocks.reduce((sum, block) => sum + block.length, 0);
  }
}

/**
 * The kept parts of one remote file, or of the objects of one store folder
 * on a web host (`formats/zarr/stores/http.js`), for one reader: what this
 * browser holds of it, read and written as the reader reads. Each object
 * (`''` for a file: its bytes) has its kept ranges and, when known, its
 * exact size and the validator its host answered it with. Made by
 * `keptPartsOf`.
 */
class KeptParts {
  /**
   * @param {Object} identity - The file's or folder's identity (it names a version: `keepsParts`)
   * @param {number|null} size - The file's exact size (null: a folder of objects)
   * @param {{environment?: Object, tab?: string, about?: ReturnType<typeof keptAbout>|null,
   *   onStore?: ((store: {directory: string, state: string}) => (void|Promise<void>))|null,
   *   onChanged?: (() => void)|null, confirm?: (() => Promise<boolean>)|null}} [options] - `onStore`: told of
   *   each journal found or begun (`complete`: kept from then on): the page
   *   holds it for its tab's life (the reader worker's `transcoding.onStore`),
   *   and this reader lets its own hold go on one found once it does;
   *   `confirm()`: whether the version the file was opened as still holds
   *   (a source whose reads name no version, `sources/access.js`); it
   *   rejects where nothing says
   */
  constructor(identity, size, { environment = globalThis, tab = THIS_TAB, about = null, onStore = null, onChanged = null, confirm = null } = {}) {
    this.identity = identity;
    this.size = size;
    this.filed = keptPartsIdentity(identity, size);
    this._environment = environment;
    this._tab = tab;
    this._about = about ?? keptAbout();
    this._onStore = onStore;
    this._onChanged = onChanged;
    this._confirm = confirm;
    /** The link the reads are measured on, once one read names it: its timeout is the confirmation's quiet window. */
    this._clock = null;
    /** Kept ranges of each object (`SortedRanges`): `{start, end, blob, offset, batch}`. */
    this._objects = new Map();
    /** What is known of each object: `{size: number|null, validator: string|null}`. */
    this._info = new Map();
    if (size !== null) this._info.set('', { size, validator: null });
    /** The objects of a folder its host answered as absent (under a content name they stay so). */
    this._absent = new Set();
    /**
     * Every journal whose ranges are used (`_use`): `{directory, release, discard, own: boolean, found?: boolean,
     * hearNoMore}` (`found`: by this opening, kept by an earlier one; `hearNoMore`: it can be asked for no more).
     */
    this._batches = new Set();
    /** This reader's own journal, once one is begun (a promise of it; null inside when none can be kept). */
    this._journal = null;
    /** Writes run one after another. */
    this._queue = Promise.resolve();
    /** Whether new bytes are still kept (false once storage refused them or needs its room, or the file changed). */
    this._keeping = true;
    /** Pieces written since the provider last confirmed the version (a source whose reads name none). */
    this._unconfirmed = 0;
    /** Closes the journal once the reads went quiet for the link's retransmission timeout (`_quietMs`). */
    this._closeWhenQuiet = debounce(() => void this.flush(), () => this._quietMs(), { unref: true });
    /** Merges the journals found once neither a read of kept bytes nor a write came for that long (`_merge`). */
    this._mergeWhenQuiet = debounce(() => {
      this._queue = this._queue.then(() => this._merge()).catch(() => {});
    }, () => this._quietMs(), { unref: true });
    /** The reads of kept bytes under way: a merged journal's files go only once those that began before it are done. */
    this._reading = new Set();
    this._stats = { keptReads: 0, keptBytes: 0, written: 0 };
    /** Whether a read waits for the kept parts no more: they are known, or the storage gives no answer. */
    this.loaded = false;
    /** Settles once `loaded`. @type {Promise<void>|null} */
    this.ready = null;
    /** Settles once the storage has answered what is kept of the file, however late. @type {Promise<void>|null} */
    this.answered = null;
    /** Whether it has: nothing is kept before, since no journal is known to begin. */
    this._answered = false;
  }

  /** How long the reads must have fetched nothing before the provider is asked to confirm: the link's retransmission timeout. */
  _quietMs() {
    return this._clock?.timeoutMs ?? MIN_STALL_TIMEOUT_MS;
  }

  /** The link the reads of the file are measured on (`ResponseClock`): its timeout times the quiet window. */
  measuredBy(clock) {
    if (clock != null && typeof clock.timeoutMs === 'number') this._clock ??= clock;
  }

  /**
   * Find what is kept of the file (under its version, `keptPartsIdentity`)
   * and read every journal's records; resolves once reads may go on: the
   * kept parts are known (or none are), or the storage gives no answer in
   * time, and they are used once it does (a file that only this browser has
   * waits for that answer: `askForKept`). Never rejects. Once.
   *
   * @returns {Promise<void>}
   */
  open() {
    if (this.ready === null) {
      const answered = this._open().catch(() => {
        this._objects.clear();
      }).finally(() => {
        this._answered = true;
        for (const { keep } of this._noLongerAwaiting()) keep();
      });
      this.answered = answered;
      this.ready = askForKept(this._environment, () => answered, undefined).finally(() => {
        this.loaded = true;
      });
    }
    return this.ready;
  }

  async _open() {
    let found;
    try {
      found = await findKeptStores(this.filed, this._environment, { tab: this._tab });
    } catch {
      return;
    }
    /** Every kept range of every journal, by object, put in order at once below. */
    const pieces = new Map();
    for (const candidate of found) {
      // Answered after the file changed on its host, or its reader closed.
      if (!this._keeping) {
        candidate.release();
        continue;
      }
      const { manifest, journal } = candidate;
      // `listed`: a catalog's listing wrote it (`keptAbout` `listing`), read only for the picker's counts.
      const batch = { directory: candidate.directory, release: candidate.release, discard: candidate.discard, own: false, found: true, listed: manifest?.about?.listing === true };
      const ranges = journal == null ? null : manifest.confirms === true ? journal.ranges.slice(0, journal.confirmed) : journal.ranges;
      // Not a journal of this file's parts, damaged, or holding nothing (its
      // writer stopped before its first piece; pieces never confirmed): removed.
      if (manifest?.kind !== 'parts' || manifest.size !== this.size || ranges === null ||
          (ranges.length === 0 && journal.objects.size === 0 && journal.absent.size === 0) ||
          ![...journal.objects].every(([key, info]) => this._wellFormed(key, info.size, 0, 0)) ||
          ![...journal.absent].every(key => this._wellFormed(key, null, 0, 0)) ||
          !ranges.every(range => this._wellFormed(range.key, journal.objects.get(range.key)?.size ?? null, range.start, range.length))) {
        await settleQuietly(candidate.discard(), 'removing a damaged parts journal');
        continue;
      }
      this._use(batch);
      for (const [key, info] of journal.objects) this._learn(key, info);
      for (const key of journal.absent) this._absent.add(key);
      for (const range of ranges) {
        let list = pieces.get(range.key);
        if (list === undefined) {
          list = [];
          pieces.set(range.key, list);
        }
        list.push({ start: range.start, end: range.start + range.length, blob: range, offset: 0, batch });
      }
      // The page holds it for the tab's life; this reader's hold goes once it does.
      await this._handOver(batch);
    }
    if (!this._keeping) {
      for (const batch of [...this._batches]) {
        this._drop(batch);
        batch.release();
      }
      return;
    }
    for (const [key, list] of pieces) this._objects.set(key, SortedRanges.of(list));
    // More than one journal found, or one a listing wrote: one of this
    // opening's, once its reads went quiet. A catalog's listing reads a few
    // objects and leaves: merging is an opening's, and a journal a listing
    // merged would say an opened dataset was only listed.
    if (this._about.listing !== true && (this._batches.size > 1 || [...this._batches].some(batch => batch.listed))) this._mergeWhenQuiet();
  }

  /**
   * Merge the journals of this file this opening found, when only this tab
   * uses them, into one (what this visit writes is merged by a later one): every kept range they hold is copied into a new journal (through
   * its page checksums, a piece at a time), the ranges then read from it,
   * and the old journals are let go (the page told `replaced`,
   * `space.js` `letGoTranscodedStore`) once the reads that began on them
   * are done. A journal larger than all the smaller ones together stays
   * out, but one a catalog's listing wrote is merged however small (alone
   * too): the opening's journal then holds what it read, and the file reads
   * as opened (`space.js` `KeptItem.listed`). Nothing changes when a copy
   * fails, the file changed meanwhile, or another tab uses one of them.
   * Never throws.
   */
  async _merge() {
    if (!this._keeping) return;
    // The journals this opening found: one this reader wrote and closed since is still held by it and by the page.
    const held = new Map();
    for (const batch of this._batches) if (batch.found === true) held.set(batch, 0);
    for (const ranges of this._objects.values()) {
      for (const entry of ranges) if (held.has(entry.batch)) held.set(entry.batch, held.get(entry.batch) + entry.end - entry.start);
    }
    // Largest first; one that outweighs the rest together is left as it is.
    const order = [...held.keys()].sort((a, b) => held.get(b) - held.get(a));
    let rest = order.reduce((sum, batch) => sum + held.get(batch), 0);
    let from = 0;
    for (; from < order.length; from++) {
      rest -= held.get(order[from]);
      if (held.get(order[from]) <= rest) break;
    }
    const merged = new Set(order.slice(from));
    for (const batch of order) if (batch.listed) merged.add(batch);
    const listed = [...merged].some(batch => batch.listed);
    if ((merged.size < 2 && !listed) || !(await heldByOneOnly([...merged].map(batch => batch.directory), this._environment))) return;
    const writer = await openKeptJournal(this.filed, {
      environment: this._environment,
      tab: this._tab,
      manifest: await this._journalManifest(),
      merges: [...merged].map(batch => batch.directory),
    }).catch(() => null);
    if (writer === null) return;
    const moved = [];
    try {
      for (const [key, info] of this._info) if (key !== '') await writer.appendObject(key, info);
      for (const key of this._absent) await writer.appendAbsent(key);
      for (const [key, ranges] of this._objects) {
        for (const entry of ranges) {
          if (!merged.has(entry.batch)) continue;
          let offset = null;
          for (let at = entry.start; at < entry.end; at += MERGE_PIECE_BYTES) {
            const length = Math.min(MERGE_PIECE_BYTES, entry.end - at);
            const bytes = await entry.blob.read(entry.offset + (at - entry.start), length);
            if (bytes.length !== length) throw new KeptCopyDamage('The downloaded parts of a file', 0);
            // Pieces of one range follow one another in the journal's bytes: the range stays one.
            const placed = await writer.appendRange(key, at, bytes);
            offset ??= placed;
          }
          moved.push({ entry, offset });
        }
      }
      // Every range copied was usable, so confirmed where the source needs it.
      if (this._confirm !== null) await writer.appendConfirmed();
      await writer.close();
      const blob = await writer.reader();
      if (!this._keeping || [...merged].some(batch => !this._batches.has(batch))) throw new Error('The kept parts changed while they were merged.');
      const batch = { directory: writer.directory, release: () => writer.release(), discard: () => writer.discard(), own: false };
      this._use(batch);
      const before = [...this._reading];
      for (const { entry, offset } of moved) {
        entry.blob = blob;
        entry.offset = offset;
        entry.batch = batch;
      }
      for (const old of merged) this._drop(old);
      await this._handOver(batch);
      // A read that began on an old journal ends before its files go.
      await Promise.allSettled(before);
      for (const old of merged) {
        old.release();
        if (this._onStore === null) await settleQuietly(old.discard(), 'removing a merged parts journal');
        else await settleQuietly(Promise.resolve(this._onStore({ directory: old.directory, state: 'replaced' })), 'letting a merged parts journal go');
      }
    } catch {
      await settleQuietly(writer.discard(), 'discarding a merge of parts journals that did not finish');
    }
  }

  /** What a journal of this file says of itself in its manifest. */
  async _journalManifest() {
    return {
      kind: 'parts',
      // The file it is of, by its identity's digest: the Session panel lists a file once.
      source: await identityDigest(this.identity),
      about: this._about,
      size: this.size,
      // Its pieces are used only as far as a confirmation follows them.
      ...(this._confirm === null ? {} : { confirms: true }),
    };
  }

  /** Whether a kept range of an object (or what is known of the object, `length` 0) fits it: its key and its bytes in the object. */
  _wellFormed(key, objectSize, start, length) {
    if (typeof key !== 'string' || (this.size === null) === (key === '')) return false;
    const size = key === '' ? this.size : objectSize;
    if (key === '' && objectSize !== null && objectSize !== this.size) return false;
    return Number.isSafeInteger(start) && Number.isSafeInteger(length) && start >= 0 && length >= 0 && (size === null || start + length <= size);
  }

  /** Record what is known of an object (a size or a validator learnt keeps the one known); whether anything new was learnt. */
  _learn(key, { size = null, validator = null }) {
    const known = this._info.get(key) ?? { size: null, validator: null };
    const next = { size: known.size ?? size, validator: validator ?? known.validator };
    this._info.set(key, next);
    return next.size !== known.size || next.validator !== known.validator;
  }

  /** What is known of an object: its exact size and the validator its host answered it with, each null when not known. */
  objectInfo(key = '') {
    return this._info.get(key) ?? null;
  }

  /** Whether the host answered an object of the folder as absent (404, 410) when it was read before, under this version. */
  isAbsent(key) {
    return this._absent.has(key);
  }

  /** Keep that the host answered an object of the folder as absent: a later opening of this version asks for it no more. */
  keepAbsent(key) {
    if (!this._keeping || typeof key !== 'string' || key === '' || this.size !== null || this._absent.has(key)) return;
    if (!this._answered) {
      this._keepOnceAnswered(0, () => this.keepAbsent(key));
      return;
    }
    this._absent.add(key);
    live.add(this);
    this._queue = this._queue.then(() => this._write([], null, key)).catch(() => {});
  }

  /** The page holds a found journal for its tab's life; this reader lets its own hold go then. */
  async _handOver(batch) {
    if (this._onStore === null) return;
    try {
      await this._onStore({ directory: batch.directory, state: 'complete' });
    } finally {
      batch.release();
      batch.release = () => {};
    }
  }

  /** Forget every kept copy of the file (every kind, every version: `space.js` `forgetKeptFile`). */
  async _forgetAll() {
    this._keeping = false;
    this._closeWhenQuiet.cancel();
    this._mergeWhenQuiet.cancel();
    this._objects.clear();
    this._noLongerAwaiting();
    for (const batch of [...this._batches]) {
      this._drop(batch);
      batch.release();
    }
    const journal = this._journal;
    this._journal = null;
    live.delete(this);
    // The kept file is forgotten first: a discard that fails cannot keep it.
    await settleQuietly(forgetKeptFile(this.identity, this._environment), 'forgetting the kept copies of a changed file');
    await settleQuietly(journal?.then(open => open?.writer.discard()), 'discarding the parts journal of a changed file');
  }

  /** The kept ranges of an object, made on first need. */
  _rangesOf(key) {
    let ranges = this._objects.get(key);
    if (ranges === undefined) {
      ranges = new SortedRanges();
      this._objects.set(key, ranges);
    }
    return ranges;
  }

  /** Insert one entry of an object (bytes another entry holds are left to it). */
  _insert(key, entry) {
    const ranges = this._rangesOf(key);
    for (const [start, end] of this.missing(entry.start, entry.end, key)) {
      ranges.insert(start === entry.start && end === entry.end ? entry : { ...entry, start, end, offset: entry.offset + (start - entry.start) });
    }
  }

  /** The parts of `[start, end)` of an object no kept range holds, as `[start, end)` pairs, ascending. */
  missing(start, end, key = '') {
    const ranges = this._objects.get(key);
    const out = [];
    let at = start;
    if (ranges !== undefined) {
      for (const entry of ranges.from(start)) {
        if (entry.start >= end || at >= end) break;
        if (entry.start > at) out.push([at, entry.start]);
        at = Math.max(at, entry.end);
      }
    }
    if (at < end) out.push([at, end]);
    return out;
  }

  /** Whether any byte of `[start, end)` of an object is kept. */
  touches(start, end, key = '') {
    const ranges = this._objects.get(key);
    if (ranges === undefined) return false;
    for (const entry of ranges.from(start)) return entry.start < end;
    return false;
  }

  /** The bytes of `[start, end)` of an object still to fetch: those no kept range holds. */
  bytesToFetch(start, end, key = '') {
    let bytes = 0;
    for (const [from, to] of this.missing(start, end, key)) bytes += to - from;
    return bytes;
  }

  /** Every kept byte. */
  keptBytes() {
    let bytes = 0;
    for (const ranges of this._objects.values()) for (const entry of ranges) bytes += entry.end - entry.start;
    return bytes;
  }

  /**
   * The kept bytes `[offset, offset + length)` of an object (every one of
   * them kept: `missing` is empty). A damaged page forgets its journal and
   * rejects with `KeptCopyDamage`: the caller fetches the bytes instead.
   */
  read(offset, length, key = '') {
    // A merge waiting for quiet waits for the reads too.
    if (this._mergeWhenQuiet.pending) this._mergeWhenQuiet();
    const reading = this._read(offset, length, key);
    this._reading.add(reading);
    const done = () => this._reading.delete(reading);
    reading.then(done, done);
    return reading;
  }

  async _read(offset, length, key) {
    const end = offset + length;
    const pieces = [];
    const ranges = this._objects.get(key);
    if (ranges !== undefined) {
      for (const entry of ranges.from(offset)) {
        if (entry.start >= end) break;
        pieces.push({ entry, from: Math.max(offset, entry.start), to: Math.min(end, entry.end) });
      }
    }
    const covered = pieces.reduce((sum, piece) => sum + piece.to - piece.from, 0);
    if (covered !== length) throw new KeptCopyDamage('The downloaded parts of a file', 0);
    const parts = await Promise.all(pieces.map(async ({ entry, from, to }) => {
      try {
        const bytes = await entry.blob.read(entry.offset + (from - entry.start), to - from);
        if (bytes.length !== to - from) throw new KeptCopyDamage('The downloaded parts of a file', 0);
        return bytes;
      } catch (error) {
        void this._forgetBatch(entry.batch);
        throw error instanceof KeptCopyDamage ? error : new KeptCopyDamage('The downloaded parts of a file', 0);
      }
    }));
    this._stats.keptReads++;
    this._stats.keptBytes += length;
    if (parts.length === 1) return parts[0];
    const out = allocateTypedArray(Uint8Array, length, 'Kept bytes');
    pieces.forEach((piece, i) => out.set(parts[i], piece.from - offset));
    return out;
  }

  /** Use a journal from now on: asked for, it is let go (`_give`). */
  _use(batch) {
    this._batches.add(batch);
    batch.hearNoMore = onDirectoryAskedFor(batch.directory, () => this._give(batch), this._environment);
  }

  /** Use a journal no more; whether it was. */
  _drop(batch) {
    batch.hearNoMore?.();
    return this._batches.delete(batch);
  }

  /** `_drop`, and its ranges are fetched from the host from now on. */
  _dropRanges(batch) {
    if (!this._drop(batch)) return false;
    for (const ranges of this._objects.values()) ranges.retain(entry => entry.batch !== batch);
    return true;
  }

  /** A journal asked for: the module's note. After the writes asked for so far, and the reads that began on it. */
  _give(batch) {
    this._keeping = false;
    this._queue = this._queue.then(async () => {
      if (!this._dropRanges(batch)) return;
      await Promise.allSettled(this._reading);
      if (batch.own) {
        const journal = this._journal;
        this._journal = null;
        await settleQuietly(journal?.then(open => open?.writer.discard()), 'letting go of a parts journal asked for');
      } else {
        batch.release();
      }
      await this._onStore?.({ directory: batch.directory, state: 'replaced' });
    }).catch(() => {});
  }

  /** A journal found damaged: its ranges are not used again, and it is removed once nobody holds it. Resolves once no opening finds it. */
  async _forgetBatch(batch) {
    if (!this._dropRanges(batch)) return;
    if (batch.own) {
      // This reader's own: what is kept from here on goes to a new journal.
      const journal = this._journal;
      this._journal = null;
      await settleQuietly(journal?.then(open => open?.writer.discard()), 'discarding a damaged parts journal');
      return;
    }
    await settleQuietly(batch.discard?.(), 'discarding a damaged parts journal');
  }

  /**
   * Keep bytes fetched of an object at `start` (only those no kept range
   * holds), with what its host said of the object (`size`: its exact size,
   * when known; `validator`: its ETag or Last-Modified). Written in the
   * background as they arrive, one write after another, those fetched
   * before the storage answered once it has; never throws.
   */
  keep(start, bytes, key = '', { size = null, validator = null } = {}) {
    if (!this._keeping || !(bytes instanceof Uint8Array) || bytes.length === 0) return;
    if (!this._answered) {
      if (awaitingBytes() + bytes.length > residencyBudgetBytes('fetchedRanges')) return;
      const held = bytes.slice();
      this._keepOnceAnswered(held.length, () => this.keep(start, held, key, { size, validator }));
      return;
    }
    const learnt = this._learn(key, { size, validator }) && key !== '';
    const pieces = this.missing(start, start + bytes.length, key)
      .map(([from, to]) => ({ key, start: from, bytes: bytes.slice(from - start, to - start) }));
    if (pieces.length === 0 && !learnt) return;
    // A write asked for is one `flushKeptParts` waits for.
    live.add(this);
    this._queue = this._queue.then(() => this._write(pieces, learnt ? key : null)).catch(() => {});
  }

  /**
   * Bytes read again from the host (`formats/io/anew.js`): a journal that
   * holds others for them kept a damaged piece, and is forgotten as one with
   * a damaged page is; these are kept in its place. After the writes asked
   * for before it, the damaged piece's among them.
   */
  replace(start, bytes, key = '', facts = {}) {
    if (!this._keeping) return;
    const own = bytes.slice();
    if (!this._answered) {
      if (awaitingBytes() + own.length <= residencyBudgetBytes('fetchedRanges')) this._keepOnceAnswered(own.length, () => this.replace(start, own, key, facts));
      return;
    }
    live.add(this);
    this._queue = this._queue.then(async () => {
      const end = start + own.length;
      const damaged = new Set();
      for (const entry of this._objects.get(key)?.from(start) ?? []) {
        if (entry.start >= end) break;
        const from = Math.max(start, entry.start);
        const to = Math.min(end, entry.end);
        const held = await entry.blob.read(entry.offset + (from - entry.start), to - from).catch(() => null);
        if (held?.length !== to - from || held.some((byte, at) => byte !== own[from - start + at])) damaged.add(entry.batch);
      }
      for (const batch of damaged) void this._forgetBatch(batch);
      this.keep(start, own, key, facts);
    }).catch(() => {});
  }

  /** Forget every journal of the file, those still to be written among them, and go on keeping: what was read of it broke its format. */
  letGo() {
    this._noLongerAwaiting();
    this._queue = this._queue.then(async () => {
      await Promise.all([...this._batches].map(batch => this._forgetBatch(batch)));
    }).catch(() => {});
    return this._queue;
  }

  /** `keep`, holding `bytes` bytes, once the storage has answered. */
  _keepOnceAnswered(bytes, keep) {
    awaiting.add({ parts: this, bytes, keep });
    stopCounting ??= registerResidentHolder('fetchedRanges', { label: 'fetched bytes waiting for storage', bytes: awaitingBytes, trim: trimAwaiting });
    noteMemoryChanged();
  }

  /** What this reader fetched before the storage answered, held no more. */
  _noLongerAwaiting() {
    const own = [...awaiting].filter(({ parts }) => parts === this);
    if (own.length > 0) {
      letGoAwaiting(own);
      noteMemoryChanged();
    }
    return own;
  }

  /** This reader's journal, begun on first need; null inside when nothing more can be kept here. */
  _ownJournal() {
    if (!this._keeping) return Promise.resolve(null);
    this._journal ??= (async () => {
      const writer = await openKeptJournal(this.filed, {
        environment: this._environment,
        tab: this._tab,
        manifest: await this._journalManifest(),
      }).catch(() => null);
      if (writer === null) {
        this._keeping = false;
        return null;
      }
      // The file changed (every kept copy forgotten) while it was begun.
      if (!this._keeping) {
        await settleQuietly(writer.discard(), 'discarding a journal begun as its file changed');
        return null;
      }
      const batch = { directory: writer.directory, release: () => writer.release(), discard: () => writer.discard(), own: true };
      this._use(batch);
      // Kept from its manifest on: the page holds it for its tab's life
      // beside this writer, which holds it until it closes.
      void Promise.resolve(this._onStore?.({ directory: writer.directory, state: 'complete' })).catch(() => {});
      return { writer, batch, reader: { read: async (offset, length) => writer.read(offset, length) } };
    })();
    return this._journal;
  }

  async _write(pieces, infoKey, absentKey = null) {
    if (!this._keeping) return;
    const journal = await this._ownJournal();
    if (journal === null || !this._keeping || !this._batches.has(journal.batch)) return;
    const { writer, batch, reader } = journal;
    try {
      if (absentKey !== null) await writer.appendAbsent(absentKey);
      if (infoKey !== null) await writer.appendObject(infoKey, this._info.get(infoKey));
      for (const piece of pieces) {
        // Kept since it was asked for (another read of the same bytes): only what is still missing.
        for (const [from, to] of this.missing(piece.start, piece.start + piece.bytes.length, piece.key)) {
          const started = performance.now();
          const offset = await writer.appendRange(piece.key, from, piece.bytes.subarray(from - piece.start, to - piece.start));
          writing.ms += performance.now() - started;
          writing.bytes += to - from;
          this._stats.written += to - from;
          this._unconfirmed++;
          this._insert(piece.key, { start: from, end: to, blob: reader, offset, batch });
        }
      }
    } catch {
      // Refused for room (or the journal was let go): what is written is kept, nothing more.
      this._keeping = false;
      return;
    }
    // Once the reads go quiet for the link's retransmission timeout, the
    // journal is closed: another reader (a tab, the next generation of this
    // dataset in another worker) reads a journal only once its writer closed it.
    this._closeWhenQuiet();
    if (this._mergeWhenQuiet.pending) this._mergeWhenQuiet();
  }

  /**
   * After every write asked for so far, close this reader's journal: a
   * source whose reads name no version has its provider confirm the version
   * still holds first (recorded in the journal: a later opening uses only
   * what a confirmation follows), the disk is asked to hold what is written,
   * and the journal is never appended to again (another reader may read it
   * now: its bytes do not change under it); the next piece fetched begins a
   * new one. Asked once the reads go quiet, when the page is hidden or left
   * (`flushKeptParts`) and when the reader closes. Where the provider cannot
   * be asked, the journal stays this reader's and the next flush asks again;
   * the `last` one lets what nothing confirmed go. Never throws.
   */
  flush({ last = false } = {}) {
    const run = this._queue.then(() => this._closeOwn(last));
    this._queue = run.catch(() => {});
    return run.catch(() => {});
  }

  async _closeOwn(last) {
    this._closeWhenQuiet.cancel();
    const pending = this._journal;
    const journal = await pending;
    if (journal == null || this._journal !== pending) return;
    this._journal = null;
    if (!this._batches.has(journal.batch)) return;
    if (this._confirm !== null && this._unconfirmed > 0) {
      // A version only its provider can vouch for is kept once it does.
      const holds = await this._confirm().catch(() => null);
      if (holds === null && !last) {
        if (this._keeping && this._batches.has(journal.batch)) this._journal ??= pending;
        return;
      }
      if (holds !== true) {
        void this._forgetBatch(journal.batch);
        await settleQuietly(journal.writer.discard(), 'discarding parts of a version its provider did not confirm');
        if (holds === false) this.changed();
        return;
      }
      await journal.writer.appendConfirmed().catch(() => {});
      this._unconfirmed = 0;
    }
    await journal.writer.close();
    // Its bytes are read from its file from now on; it is no longer this reader's to write.
    const blob = await journal.writer.reader().catch(() => null);
    const { batch } = journal;
    batch.own = false;
    batch.discard = () => journal.writer.discard();
    if (blob === null) {
      void this._forgetBatch(batch);
      return;
    }
    for (const ranges of this._objects.values()) for (const entry of ranges) if (entry.batch === batch) entry.blob = blob;
  }

  /** The file changed on its host while open: every kept copy of it is stale. */
  changed() {
    if (!this._keeping && this.keptBytes() === 0) return;
    void settleQuietly(this._forgetAll(), 'forgetting the kept copies of a changed file');
    this._onChanged?.();
  }

  /** Have every write made and held, close the journal, stop keeping, and let every hold go (the reader closed). */
  close() {
    const closed = this._close().catch(() => {}).finally(() => closing.delete(closed));
    closing.add(closed);
    return closed;
  }

  async _close() {
    // What it fetched is kept once the storage has answered (`keep`): a reader that needed little (a catalog's
    // listing of a small file) closes before that.
    await ([...awaiting].some(({ parts }) => parts === this) ? this.answered : this.ready);
    await this.flush({ last: true });
    this._keeping = false;
    this._closeWhenQuiet.cancel();
    this._mergeWhenQuiet.cancel();
    live.delete(this);
    for (const batch of this._batches) {
      batch.hearNoMore();
      batch.release();
    }
  }

  /** What this reader read from and wrote to the kept parts. */
  stats() {
    return { ...this._stats, held: this.keptBytes() };
  }
}

/**
 * Whether a link is read from this machine (a loopback address: `cellucid
 * serve`, a tunnel to it) or a notebook kernel (`EMBEDDED_HOST_ORIGIN`): a
 * copy of what it answers spares no download, and costs a second copy on
 * the same disk.
 */
function sameMachine(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.origin === EMBEDDED_HOST_ORIGIN || url.protocol === 'file:') return true;
  return isLoopbackHostname(url.hostname);
}

/**
 * Whether this browser keeps what is read of a remote file or store: not
 * where its identity names no version (`keepsParts`), it is read from this
 * machine or a notebook kernel (`sameMachine`), or its source says so
 * (`keptParts: false`: a store a Python or R server serves, whose version
 * may be new for every run). The one rule: what keeps the parts asks it
 * (`keptPartsOf`), and so does what prices reading them again
 * (`anndata-reader-worker.js` `passRepeats`).
 *
 * @param {{url?: string, identity?: Object|null, keptParts?: boolean}} file
 * @returns {boolean}
 */
export function keepsFile({ url = '', identity = null, keptParts = true }) {
  return keptParts !== false && !sameMachine(url) && keepsParts(identity);
}

/**
 * The kept parts of one remote file, or null when nothing of it is kept
 * (`keepsFile`), or `keep` is false (a file a transcoder
 * reads whole: its converted store is kept instead).
 *
 * @param {{url: string, size: number|null, name?: string, identity?: Object|null, keptParts?: boolean}} file - `size`
 *   null: a store folder on a web host, whose objects are kept
 * @param {{keep?: boolean, environment?: Object, tab?: string,
 *   onStore?: ((store: {directory: string, state: string}) => void|Promise<void>)|null,
 *   onChanged?: (() => void)|null, confirm?: (() => Promise<boolean>)|null,
 *   said?: import('../anndata/transcode/kept-format.js').DatasetSaid|null}} [options]
 *   `confirm`: a provider's check that the version opened still holds (`KeptParts`);
 *   `said`: what the reader says of the dataset besides its file (`keptAbout`)
 * @returns {KeptParts|null}
 */
export function keptPartsOf(file, { keep = true, environment = globalThis, tab = THIS_TAB, onStore = null, onChanged = null, confirm = null, said = null } = {}) {
  const identity = file?.identity ?? null;
  // A folder of objects has no size of its own (`size` null).
  const size = file?.size ?? null;
  if (!keep || !keepsFile(file ?? {}) ||
      (size !== null && !(Number.isSafeInteger(size) && size > 0))) return null;
  return new KeptParts(identity, size, {
    environment,
    tab,
    about: keptAbout({ name: file.name ?? null, url: file.url ?? null, ...said }),
    onStore,
    onChanged,
    confirm,
  });
}

/**
 * Whether a read failed because its answer named or showed another version
 * of the file. A revision its host no longer finds (404) fails the read as
 * changed too, but shows no other version: the next opening names the
 * file's version, and what is kept of another is forgotten then.
 *
 * @param {unknown} error
 */
function showsAnotherVersion(error) {
  const { code, details } = /** @type {any} */ (error ?? {});
  return code === BYTE_SOURCE_FAILURES.CHANGED && details?.status !== 404;
}

/**
 * `source` (a remote file's byte source), its kept parts written through:
 * every range it fetches is kept (`KeptParts.keep`), and its `kept` is what
 * the byte reader reads kept bytes from, and plans around
 * (`byte-reader.js`). A read refused because the file changed on its host
 * (`showsAnotherVersion`) forgets every kept copy of the file first. Without
 * kept parts, `source` itself.
 *
 * @param {import('../../formats/io/byte-source.js').ByteSource} source
 * @param {KeptParts|null} parts
 * @param {{head?: Uint8Array|null}} [options] - The file's first bytes, read
 *   from its host for this opening (beside the probe of its size): kept too
 * @returns {import('../../formats/io/byte-source.js').ByteSource}
 */
export function withKeptParts(source, parts, { head = null } = {}) {
  if (parts === null) return source;
  parts.open();
  if (head !== null) parts.keep(0, head);
  const read = async (offset, length, options = {}) => {
    parts.measuredBy(options.link?.responses);
    let bytes;
    try {
      bytes = await source.read(offset, length, options);
    } catch (error) {
      if (showsAnotherVersion(error)) parts.changed();
      throw error;
    }
    // Bytes read once (a cell export's, a copy of the dataset's: `keepInMemory`
    // false, `ReadActivity.readOnce`) are kept neither in the page's memory
    // nor here: a whole-file pass would fill this browser's room with what
    // no view reads again, and push out what views do.
    if (options.keepInMemory !== false) parts.keep(offset, bytes);
    return bytes;
  };
  const readAnew = source.readAnew === undefined ? undefined : async (offset, length, options = {}) => {
    const bytes = await source.readAnew(offset, length, options);
    parts.replace(offset, bytes);
    return bytes;
  };
  const letGoOfCopies = async () => {
    await Promise.all([parts.letGo(), source.letGoOfCopies?.()]);
  };
  return Object.freeze({ ...source, read, readAnew, letGoOfCopies, kept: parts });
}

/**
 * Ask a remote file's source for its version now, before anything kept of
 * it is used: what a reader opened again without a new description of the
 * file runs (a dataset read again after its reader was ended -- no longer
 * shown, the page back from the back/forward cache -- from the description
 * of its first opening). An opening from a source's own description needs
 * none: the description is that check, made in the same opening (the probe
 * or the provider's answer, `data/sources`). One small request:
 *
 * - a source whose reads name no version (Google Drive's public reads, a
 *   OneDrive download address: `access.confirmVersion`) asks its provider;
 * - a file served only whole (`downloaded`) asks its host for its validators
 *   (a `HEAD`), which must be those it was described with, where the answer
 *   is the file's (`requireFileAnswer`);
 * - any other reads its first byte from the host, past every kept copy and
 *   the page's memory, under the validators it was described with
 *   (`httpByteSource`: another `ETag`, `Last-Modified` or size is `CHANGED`;
 *   a revision gone, `access.isChanged`).
 *
 * A version that no longer holds forgets every kept copy of the file
 * (`forgetKeptFile`) and fails as `CHANGED`: opened again, the file is
 * described anew. A check that could not be made fails as what stopped it,
 * and forgets nothing.
 *
 * @param {{url: string, size: number, name?: string, identity?: Object|null, etag?: string|null,
 *   lastModified?: string|null, head?: {etag?: string|null}|null, downloaded?: Blob}} file
 * @param {{access?: Object|null, environment?: Object, signal?: AbortSignal|null, fetch?: typeof fetch,
 *   onChanged?: (() => void)|null}} [options]
 *   `access`: the file's access (`sourceAccess`), when it names one
 * @returns {Promise<number|null>} How long the host took to answer the
 *   check, in milliseconds (null: its provider was asked): a fresh measure
 *   of the link the file is read over
 */
export async function confirmFileVersion(file, { access = null, environment = globalThis, signal = null, fetch: fetchImpl = routedFetch, onChanged = null } = {}) {
  const name = file.name ?? file.url;
  const changed = async () => {
    await askStorage(environment, () => forgetKeptFile(file.identity ?? null, environment), undefined).catch(() => {});
    onChanged?.();
    return new ByteSourceError(
      BYTE_SOURCE_FAILURES.CHANGED,
      `${name} changed on its host since it was opened; open it again to read the new version.`,
      { url: file.url }
    );
  };
  if (typeof access?.confirmVersion === 'function') {
    if (!(await access.confirmVersion())) throw await changed();
    return null;
  }
  const started = performance.now();
  const etag = file.head?.etag ?? file.etag ?? null;
  const lastModified = file.lastModified ?? null;
  if (file.downloaded !== undefined) {
    const { response } = await fetchOnce(file.url, { method: 'HEAD', cache: 'no-store' }, { fetchImpl, signal, wantsBody: () => false });
    requireFileAnswer(response, file);
    // Compared as a whole download's are (`downloadRemoteFile`): its date,
    // else its ETag without a weak mark.
    const strip = value => value.replace(/^W\//i, '');
    const tag = response.headers.get('ETag');
    const modified = response.headers.get('Last-Modified');
    const moved = lastModified !== null
      ? modified !== null && modified !== lastModified
      : etag !== null && tag !== null && strip(tag) !== strip(etag);
    if (moved) throw await changed();
    return performance.now() - started;
  }
  try {
    await httpByteSource(
      { url: file.url, size: file.size, name: file.name, identity: file.identity ?? null, etag, lastModified },
      { fetch: fetchImpl, ...(access === null ? {} : { access }) }
    ).read(0, Math.min(1, file.size), { signal });
  } catch (error) {
    if (showsAnotherVersion(error)) throw await changed();
    throw error;
  }
  return performance.now() - started;
}
