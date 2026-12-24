/**
 * Bytes of a remote file kept beyond one reader: the worker side.
 *
 * Opening the same file again in a new reader worker (another cell subset of
 * it, read as a new dataset generation while the old one stays shown) would
 * fetch again every byte the old one fetched: the file's structure, its
 * chunk indexes, the chunks both subsets share. The page's range cache keeps
 * the ranges its readers fetched (`data/byte-range-cache.js`, bounded by the
 * page's memory budget), in a worker of its own
 * (`data/byte-range-cache-worker.js`), and each reader worker reaches it
 * through a `MessagePort` (`adoptRangeCachePort`, posted before the worker
 * opens a host's files, `data/byte-range-cache-client.js`). A source read
 * through it (`withRangeCache`) asks the cache for the bytes it holds of a
 * range first, fetches only the parts it does not hold, and hands those to
 * the cache to keep.
 *
 * A file is kept under a key that names its bytes exactly (`rangeCacheKey`:
 * its identity's key and version, or its link's identity with its size and
 * strong `ETag`, `formats/io/identity.js`); a file known by no version is
 * not kept, so bytes of two versions are never mixed. Its address
 * (`rangeCacheAddress`) names it whatever its version: a reader opening a
 * version tells the cache to drop the others (`forgetOtherVersionsInMemory`),
 * and one whose file changed on its host while open to drop every version
 * (`forgetFileInMemory`).
 *
 * The cache answers from a thread that does nothing else, so its answer
 * comes within a message's crossing, however busy the page is. In WebKit
 * the page's thread hands a worker's messages to another worker over, and a
 * worker's requests to their hosts: a busy page holds both, so waiting there
 * costs nothing that fetching would not (`silence.js`). A read asks only for
 * ranges it is known to hold: the worker asks once a file which ranges the
 * cache holds of it (`holds`), and adds the ranges it hands the cache itself;
 * a read that touches none of them is fetched at once (opening a file nothing
 * read before would wait for an answer at each of its dependent reads). A
 * read that touches them waits for the cache's pieces. The cache says what it
 * lets go of (`dropped`), so a matrix larger than it is not asked for piece by
 * piece on its next traversal, and a price knows what a read would find
 * (`inMemory`, `holdsWhole`).
 *
 * The cache is asked only while it is known to answer (`answers`). One the
 * page has only just started holds nothing yet, and its script may still be
 * on its way: it is asked once it has said that it runs. One that stays
 * silent for as long as a host may before its request is taken for stalled
 * (`ResponseClock`; `ask`) has ended, and is asked and handed nothing more
 * until it speaks (`silent`): what is posted to a cache that is gone stays in
 * memory, read by nobody. The reads it left unanswered, and those made
 * meanwhile, are fetched. Without a link the cache is not asked. A read's cancellation ends
 * its wait at once.
 *
 * @module formats/io/range-cache
 */

import { SharedWork, onAbort, throwIfAborted } from '../../utils/abort.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { planMergeGap } from './byte-reader.js';
import { linkIdentity } from './link-credentials.js';
import { persistsAcrossVisits, strongEtag } from './identity.js';
import { ContractError } from '../../utils/errors.js';

/**
 * The channel to the page's range cache: its port, the questions waiting for
 * an answer by id, whether the cache is known to answer, whether it left a
 * question unanswered (`ask`), and how many messages came from it.
 *
 * @type {{port: MessagePort, answers: boolean, silent: boolean, heard: number, next: number, waiting: Map<number, (pieces: Array<{start: number, bytes: Uint8Array}>) => void>}|null}
 */
let channel = null;

/**
 * Reach the page's range cache through `port` (null: no longer). Requests
 * waiting on an earlier port are answered empty.
 *
 * @param {MessagePort|null} port
 * @param {{running?: boolean}} [options] - `running`: whether the cache has
 *   run already (false: only just started, and says so on `port` once it runs)
 */
export function adoptRangeCachePort(port, { running = true } = {}) {
  if (port !== null && (typeof port !== 'object' || typeof port.postMessage !== 'function')) {
    throw new ContractError('range-cache-port', 'A range cache port is a MessagePort or null.');
  }
  if (channel !== null) {
    const old = channel;
    channel = null;
    letGo(old);
    old.port.onmessage = null;
    // The cache closes its end once it has every range told on this one
    // (`endRangeCachePort`), as when the reader leaves.
    endChannel(old);
    old.port.close?.();
  }
  channel = null;
  if (port === null) return;
  const own = { port, answers: running, silent: false, heard: 0, next: 1, waiting: new Map(), files: new Map(), stores: new Map() };
  port.onmessage = event => {
    own.answers = true;
    own.silent = false;
    own.heard++;
    const { id, pieces, held, dropped } = event.data ?? {};
    // What the cache let go of: known to be held no longer, so no read waits for it.
    if (Array.isArray(dropped)) {
      for (const [key, start, end] of dropped) removeRange(own.files.get(key), start, end);
      return;
    }
    // The waiter settles itself (and stops its watch); a late answer of
    // pieces finds none. A late answer of what the cache holds is still
    // learned.
    const waiter = own.waiting.get(id);
    if (waiter !== undefined) {
      own.late.delete(id);
      waiter(Array.isArray(held) ? held : Array.isArray(pieces) ? pieces : []);
    }
    else if (Array.isArray(held)) own.late.get(id)?.(held);
  };
  own.late = new Map();
  // The cache ended the channel (its reader closed): nothing more is asked of it.
  port.addEventListener?.('close', () => {
    if (channel === own) adoptRangeCachePort(null);
  });
  port.start?.();
  // As in a browser, a port keeps nothing alive (`data/byte-range-cache.js`).
  port.unref?.();
  channel = own;
}

/**
 * The channel this realm reaches the page's range cache through now, as a
 * handle for `endRangeCachePort`; null when it reaches none.
 *
 * @returns {object|null}
 */
export function rangeCacheChannel() {
  return channel;
}

/**
 * The reader leaves (`{leave: true}`, `anndata-reader-worker.js`): the cache
 * is told it may close its end of `own` (`{end: true}`, a handle taken with
 * `rangeCacheChannel` as the reader was asked to leave), after every range
 * this reader told it to keep (`keep`) on the same port, so none is dropped
 * by a cache that closed the channel as the reader closed. Nothing more is
 * asked of it; the worker ends itself next, and its port with it. A
 * channel adopted since (a realm hosting another reader, as tests run them
 * in one thread) is not this reader's and stays.
 *
 * @param {object|null} own
 */
export function endRangeCachePort(own) {
  if (own === null || own === undefined) return;
  if (channel === own) {
    channel = null;
    letGo(own);
  }
  endChannel(own);
}

/** Tell the cache one channel has ended (`{end: true}`), once. */
function endChannel(own) {
  if (own.ended === true) return;
  own.ended = true;
  try {
    own.port.postMessage({ end: true });
  } catch {
    // The cache's end is gone already.
  }
}

/**
 * The key a remote file's ranges are kept under, or null when nothing names
 * its version (it may change under the same address and size).
 *
 * @param {{url: string, size: number, identity?: Object|null, head?: {etag?: string|null}|null}} file
 * @returns {string|null}
 */
export function rangeCacheKey(file) {
  const identity = file?.identity ?? null;
  if (identity?.kind === 'remote' && typeof identity.key === 'string' && persistsAcrossVisits(identity)) {
    return JSON.stringify(['remote', identity.key, identity.version, file.size]);
  }
  // Only a strong ETag names the bytes (`strongEtag`); the link by its identity, never its credentials.
  const etag = strongEtag(file?.head?.etag ?? null);
  if (etag !== null && typeof file?.url === 'string') return JSON.stringify(['url', linkIdentity(file.url), file.size, etag]);
  return null;
}

/**
 * What names a remote file whatever its version: its identity's key, or
 * its URL's identity (`linkIdentity`: no credential); null when neither does.
 *
 * @param {{url?: string, identity?: Object|null}} file
 * @returns {string|null}
 */
export function rangeCacheAddress(file) {
  const identity = file?.identity ?? null;
  if (typeof identity?.key === 'string') return JSON.stringify(['remote', identity.key]);
  return typeof file?.url === 'string' ? JSON.stringify(['url', linkIdentity(file.url)]) : null;
}

/** Tell the cache to drop what it keeps of the file at `address` under any key but `keep` (null: all). */
function forgetInMemory(address, keep) {
  const own = channel;
  if (own === null || address === null) return;
  for (const [key, file] of own.files) if (key !== keep && file.address === address) own.files.delete(key);
  try {
    own.port.postMessage({ forget: { address, keep } });
  } catch {
    // The cache is gone: nothing is kept.
  }
}

/** Opening this version of `file`: the cache drops what it keeps of its other versions. */
export function forgetOtherVersionsInMemory(file) {
  forgetInMemory(rangeCacheAddress(file), rangeCacheKey(file));
}

/** `file` changed on its host while open: the cache drops what it keeps of every version of it. */
export function forgetFileInMemory(file) {
  forgetInMemory(rangeCacheAddress(file), null);
}

/**
 * The bytes `[start, end)` of `key` broke their format (`anew.js`): the cache
 * lets them go (end null: all it holds of it).
 */
function forgetRange(key, start = 0, end = null) {
  const own = channel;
  if (own === null) return;
  removeRange(own.files.get(key), start, end ?? Infinity);
  try {
    own.port.postMessage({ forget: { key, start, end } });
  } catch {
    // The cache is gone: nothing is kept.
  }
}

/** Let every question waiting on `own` go, answered with nothing. */
function letGo(own) {
  for (const answer of [...own.waiting.values()]) answer([]);
  own.waiting.clear();
}

/**
 * Ask the cache through `own`; resolves its answer, or `[]` when it is not
 * known to answer, stays silent or `signal` aborts first. It is silent once
 * nothing came from it for as long as the host of the link read may stay
 * silent (`clock`, its `ResponseClock`), the time a busy page held the
 * question or its answer not counted (`silence.js`). Every question waiting
 * is then let go (a port answers in order), and the cache is asked nothing
 * more until it speaks (`answers`), so a cache that ended costs its readers
 * one such wait.
 */
function ask(own, message, clock, signal) {
  if (!own.answers || clock === null || signal?.aborted) return Promise.resolve([]);
  return new Promise(resolve => {
    const id = own.next++;
    let stopSignal = () => {};
    let heard = own.heard;
    let heardAt = -Infinity;
    const silence = clock.watchSilence({
      allowedMs: () => clock.timeoutMs,
      heardAt: () => {
        // An answer to any question says that the cache answers.
        if (own.heard !== heard) {
          heard = own.heard;
          heardAt = clock.now();
        }
        return heardAt;
      },
      onSilent: () => {
        own.answers = false;
        own.silent = true;
        letGo(own);
      },
    });
    const finish = pieces => {
      if (!own.waiting.has(id)) return;
      own.waiting.delete(id);
      silence.stop();
      stopSignal();
      resolve(pieces);
    };
    own.waiting.set(id, finish);
    stopSignal = onAbort(signal, () => finish([]));
    try {
      own.port.postMessage({ id, ...message });
    } catch {
      finish([]);
    }
  });
}

/** What times a read over `link`: the cache may stay silent for as long as its host (null without a link: not asked). */
function clockOf(link) {
  return link?.responses ?? null;
}

/**
 * What this worker knows the cache holds of `key`: ranges `[start, end)`,
 * sorted and joined. Asked of the cache once, when it is known to
 * answer (`holds`; an answer nothing waits for any more is learned when it
 * comes), then grown by the ranges this worker hands it and cut by those the
 * cache says it let go of (`dropped`).
 */
function heldRanges(own, key, clock, signal) {
  let file = own.files.get(key);
  if (file === undefined) {
    file = { ranges: [], asked: null };
    own.files.set(key, file);
  }
  // Asked once for every read of the file (`SharedWork`): the question is
  // let go only once every read waiting for it withdrew, and is then asked
  // again by the next read.
  if (file.asked === null || file.asked.abandoned) {
    if (!own.answers) return Promise.resolve(file.ranges);
    const learn = held => {
      for (const range of held) {
        if (Array.isArray(range) && Number.isSafeInteger(range[0]) && Number.isSafeInteger(range[1]) && range[1] > range[0]) addRange(file, range[0], range[1]);
      }
    };
    file.asked = new SharedWork(askSignal => {
      const id = own.next;
      own.late.set(id, held => {
        own.late.delete(id);
        learn(held);
      });
      return ask(own, { holds: { key } }, clock, askSignal).then(learn);
    });
  }
  return file.asked.join(signal).then(() => file.ranges);
}

/** Join `[start, end)` into a file's known ranges. */
function addRange(file, start, end) {
  const ranges = file.ranges;
  let at = 0;
  while (at < ranges.length && ranges[at][1] < start) at++;
  let last = at;
  while (last < ranges.length && ranges[last][0] <= end) {
    start = Math.min(start, ranges[last][0]);
    end = Math.max(end, ranges[last][1]);
    last++;
  }
  ranges.splice(at, last - at, [start, end]);
}

/** Cut `[start, end)` out of a file's known ranges (undefined: nothing is known of it). */
function removeRange(file, start, end) {
  if (file === undefined) return;
  file.ranges = file.ranges.flatMap(([from, to]) => (to <= start || from >= end ? [[from, to]] : [[from, start], [end, to]].filter(([a, b]) => b > a)));
}

/** Whether `ranges` hold all of `[start, end)`. */
const covers = (ranges, start, end) => ranges.some(range => range[0] <= start && range[1] >= end);

/** Whether `[offset, offset + length)` touches any of `ranges`. */
function touches(ranges, offset, length) {
  const end = offset + length;
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (ranges[middle][1] <= offset) low = middle + 1;
    else high = middle;
  }
  return low < ranges.length && ranges[low][0] < end;
}

/**
 * The pieces of `[offset, offset + length)` the cache holds of `key`, or none
 * when this realm reaches no cache, it is not known to hold any of them, does
 * not answer (`ask`), or `signal` aborts first.
 */
async function lookup(key, offset, length, clock, signal) {
  const own = channel;
  if (own === null || clock === null || signal?.aborted) return [];
  const ranges = await heldRanges(own, key, clock, signal);
  if (!touches(ranges, offset, length)) return [];
  return ask(own, { lookup: { key, offset, length } }, clock, signal);
}

/** Hand bytes fetched of `key` (at `address`) at `start` to the cache (a copy of exactly them), unless it fell silent. */
function keep(key, start, bytes, address) {
  const own = channel;
  if (own === null || own.silent || bytes.length === 0) return;
  const file = own.files.get(key);
  if (file !== undefined) {
    addRange(file, start, start + bytes.length);
    file.address = address;
  }
  const copy = bytes.slice();
  try {
    own.port.postMessage({ keep: { key, start, bytes: copy, address } }, [copy.buffer]);
  } catch {
    // The cache is gone: nothing is kept.
  }
}

/**
 * `source`, read through the page's range cache under `key`: each read is
 * answered from the bytes the cache holds where it holds them, and fetched
 * from `source` where it does not (only those parts), which the cache then
 * keeps. Without a cache in this realm, or without a key, `source` itself.
 *
 * @param {import('./byte-source.js').ByteSource} source
 * @param {string|null} key - `rangeCacheKey` of the file
 * @param {string|null} [address] - `rangeCacheAddress` of the file
 * @returns {import('./byte-source.js').ByteSource}
 */
export function withRangeCache(source, key, address = null) {
  if (key === null || channel === null) return source;
  const read = async (offset, length, options = {}) => {
    if (length === 0) return source.read(offset, length, options);
    const pieces = (await lookup(key, offset, length, clockOf(options.link), options.signal ?? null))
      .filter(piece => Number.isSafeInteger(piece?.start) && piece.bytes instanceof Uint8Array &&
        piece.start >= offset && piece.start + piece.bytes.length <= offset + length)
      .sort((left, right) => left.start - right.start);
    throwIfAborted(options.signal);
    // The parts no piece holds, fetched at once.
    let parts = [];
    let at = offset;
    const held = [];
    for (const piece of pieces) {
      if (piece.start + piece.bytes.length <= at) continue;
      if (piece.start > at) parts.push({ start: at, end: piece.start });
      const from = Math.max(at, piece.start);
      held.push({ start: from, bytes: piece.bytes.subarray(from - piece.start) });
      at = piece.start + piece.bytes.length;
    }
    if (at < offset + length) parts.push({ start: at, end: offset + length });
    // Each part is a request of its own, and a held piece between two parts
    // splits them: one smaller than the gap worth fetching to save a request
    // on this link (`planMergeGap`, as the byte reader prices its plans) is
    // fetched again with its neighbors. Held chunks scattered through a
    // read (a gene read before, the first view's cells) would otherwise turn
    // one request into as many as there are pieces, a round trip each.
    if (parts.length > 1 && options.link?.measured) {
      const worth = planMergeGap(parts, options.link, options.link.maxRequestBytes);
      const joined = [parts[0]];
      for (const part of parts.slice(1)) {
        const last = joined[joined.length - 1];
        if (part.start - last.end <= worth) last.end = part.end;
        else joined.push(part);
      }
      parts = joined;
    }
    // The request's round trip starts now, not when the cache was asked.
    options.onFetch?.();
    // A read made once (a cell export, `keepInMemory: false`) keeps nothing.
    const keeping = options.keepInMemory !== false;
    if (held.length === 0) {
      const bytes = await source.read(offset, length, options);
      if (keeping) keep(key, offset, bytes, address);
      return bytes;
    }
    options.onHeld?.(length - parts.reduce((sum, part) => sum + part.end - part.start, 0));
    const fetched = await Promise.all(parts.map(part => source.read(part.start, part.end - part.start, options)));
    const out = allocateTypedArray(Uint8Array, length, 'Read bytes');
    for (const piece of held) out.set(piece.bytes, piece.start - offset);
    parts.forEach((part, index) => {
      out.set(fetched[index], part.start - offset);
      if (keeping) keep(key, part.start, fetched[index], address);
    });
    return out;
  };
  const readAnew = source.readAnew === undefined ? undefined : async (offset, length, options = {}) => {
    const bytes = await source.readAnew(offset, length, options);
    forgetRange(key, offset, offset + length);
    if (options.keepInMemory !== false) keep(key, offset, bytes, address);
    return bytes;
  };
  const letGoOfCopies = () => {
    forgetRange(key);
    return source.letGoOfCopies?.();
  };
  /** Whether the cache is known to hold all of `[start, end)` now, without asking it. */
  const inMemory = (start, end) => covers(channel?.files.get(key)?.ranges ?? [], start, end);
  return Object.freeze({ ...source, read, readAnew, letGoOfCopies, inMemory, keepsInMemory: () => channel !== null });
}

/**
 * The prefix a store's objects are kept under in the cache (a Zarr folder on
 * a web host, `formats/zarr/stores/http.js`: every object a file of its
 * own), or null when nothing names the store's version: its address by its
 * link's identity (never its credentials) and the validator its host gave
 * its consolidated metadata (`validatorOf`: a strong `ETag`, a
 * `Last-Modified`), which a rewritten store changes. Tab-only, as a file's
 * ranges are: across visits a store is kept only under a content name
 * (`kept-parts.js`).
 *
 * @param {string} url - The store's URL
 * @param {string|null} version
 * @returns {string|null}
 */
export function storeObjectsKey(url, version) {
  if (typeof url !== 'string' || typeof version !== 'string' || version === '') return null;
  return JSON.stringify(['store', linkIdentity(url), version]);
}

/** What the cache keeps for an object a store's host answered as absent (`storeObjects`). */
const ABSENT_MARK = Uint8Array.of(0);

/** A file entry of the worker side known without asking the cache (`stores`). */
const KNOWN = Object.freeze({ abandoned: false, join: () => Promise.resolve() });

function knownFile(own, key) {
  let file = own.files.get(key);
  if (file === undefined) {
    file = { ranges: [], asked: KNOWN };
    own.files.set(key, file);
  }
  return file;
}

/**
 * Ask the cache once a store which of its objects it holds (`holds` by
 * prefix), however many objects are read: a store has thousands, and
 * asking each would cost each first read of an object a wait for it.
 */
function storeHeld(own, prefix, clock, signal) {
  let store = own.stores.get(prefix);
  if (store === undefined) {
    store = { asked: null };
    own.stores.set(prefix, store);
  }
  if (store.asked === null || store.asked.abandoned) {
    if (!own.answers) return Promise.resolve();
    const learn = held => {
      for (const entry of held) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[0].startsWith(prefix)) continue;
        const [key, start, end] = entry;
        if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start) addRange(knownFile(own, key), start, end);
      }
    };
    store.asked = new SharedWork(askSignal => {
      const id = own.next;
      own.late.set(id, held => {
        own.late.delete(id);
        learn(held);
      });
      return ask(own, { holds: { prefix } }, clock, askSignal).then(learn);
    });
  }
  return store.asked.join(signal);
}

/**
 * The objects of one store version kept in the cache (`storeObjectsKey`):
 * an object read whole is kept as itself, and byte ranges of an object (a
 * shard's inner chunks) as its ranges. A read asks the cache only for what
 * it holds, and waits for the cache's answer as `withRangeCache` does; what
 * it fetches it hands the cache.
 *
 * An object the host answered as absent (a chunk a Zarr writer left out, as
 * it holds only the fill value) is kept as such (`keepAbsent`), so the
 * store's other openings of this version do not ask for it again (`absent`:
 * known from what the cache holds of the store, without a further question).
 *
 * Null when the store names no version or this realm reaches no cache.
 *
 * @param {string|null} prefix - `storeObjectsKey`
 * @returns {{whole: Function, range: Function, suffix: Function, absent: Function, holdsWhole: (key: string) => boolean, keepWhole: Function, keepRange: Function, keepSuffix: Function, keepAbsent: Function, forget: (key: string) => void, letGo: () => void}|null}
 */
export function storeObjects(prefix) {
  if (prefix === null || channel === null) return null;
  // Whole objects and ranges of objects apart: a range held from an
  // object's start is not the object.
  const wholeKey = key => `${prefix}\u0000${key}`;
  const rangeKey = key => `${prefix}\u0001${key}`;
  // An object's last bytes, asked for by their count (a shard's index, read
  // before its object's size is known): kept as an object of their own.
  const suffixKey = (key, length) => `${prefix}\u0002${length}\u0000${key}`;
  // An object answered as absent: one byte under a key of its own (the cache
  // keeps bytes, and what it holds is what the worker learns of the store).
  const absentKey = key => `${prefix}\u0003${key}`;
  /** The cache's bytes `[start, end)` under `key` when it holds them all, else null. */
  const piece = async (own, key, start, end, clock, signal) => {
    const pieces = await ask(own, { lookup: { key, offset: start, length: end - start } }, clock, signal);
    const found = pieces.find(candidate => Number.isSafeInteger(candidate?.start) && candidate.bytes instanceof Uint8Array &&
      candidate.start <= start && candidate.start + candidate.bytes.length >= end);
    return found === undefined ? null : found.bytes.subarray(start - found.start, end - found.start);
  };
  /** What the cache holds of the store, once known: null when it cannot be asked. */
  const known = async (link, signal) => {
    const own = channel;
    const clock = clockOf(link);
    if (own === null || clock === null || signal?.aborted) return null;
    await storeHeld(own, prefix, clock, signal);
    return channel === own ? { own, clock } : null;
  };
  return Object.freeze({
    /** Object `key` whole, when the cache holds it; else null. */
    async whole(key, { link = null, signal = null } = {}) {
      const at = await known(link, signal);
      const range = at?.own.files.get(wholeKey(key))?.ranges[0];
      if (range === undefined || range[0] !== 0) return null;
      return piece(at.own, wholeKey(key), 0, range[1], at.clock, signal);
    },
    /** Bytes `[start, end)` of object `key`, when the cache holds them (the object whole, or those bytes); else null. */
    async range(key, start, end, { link = null, signal = null } = {}) {
      const at = await known(link, signal);
      if (at === null) return null;
      for (const kept of [wholeKey(key), rangeKey(key)]) {
        const ranges = at.own.files.get(kept)?.ranges ?? [];
        if (covers(ranges, start, end)) {
          const bytes = await piece(at.own, kept, start, end, at.clock, signal);
          if (bytes !== null) return bytes;
        }
      }
      return null;
    },
    /** The last `length` bytes of object `key`, when the cache holds them; else null. */
    async suffix(key, length, { link = null, signal = null } = {}) {
      const at = await known(link, signal);
      const range = at?.own.files.get(suffixKey(key, length))?.ranges[0];
      if (range === undefined || range[0] !== 0 || range[1] !== length) return null;
      return piece(at.own, suffixKey(key, length), 0, length, at.clock, signal);
    },
    /** Whether the cache knows object `key` as absent from this version. */
    async absent(key, { link = null, signal = null } = {}) {
      const at = await known(link, signal);
      return (at?.own.files.get(absentKey(key))?.ranges.length ?? 0) > 0;
    },
    /** Whether the cache is known to hold object `key` whole now, without asking it. */
    holdsWhole: key => (channel?.files.get(wholeKey(key))?.ranges ?? []).some(range => range[0] === 0),
    /** Tell the cache object `key` is absent from this version. */
    keepAbsent(key) {
      if (channel === null) return;
      knownFile(channel, absentKey(key));
      keep(absentKey(key), 0, ABSENT_MARK, null);
    },
    /** Hand the cache the last `bytes.length` bytes of object `key`. */
    keepSuffix(key, bytes) {
      if (channel === null) return;
      knownFile(channel, suffixKey(key, bytes.length));
      keep(suffixKey(key, bytes.length), 0, bytes, null);
    },
    /** Hand the cache object `key`, fetched whole. */
    keepWhole(key, bytes) {
      if (channel === null) return;
      knownFile(channel, wholeKey(key));
      keep(wholeKey(key), 0, bytes, null);
    },
    /** Hand the cache bytes of object `key` fetched at `start`. */
    keepRange(key, start, bytes) {
      if (channel === null) return;
      knownFile(channel, rangeKey(key));
      keep(rangeKey(key), start, bytes, null);
    },
    /** Object `key` broke its format (`anew.js`): the cache drops all it holds of it. */
    forget(key) {
      for (const held of [...channel?.files.keys() ?? []]) {
        if (held === wholeKey(key) || held === rangeKey(key) || (held.startsWith(`${prefix}\u0002`) && held.endsWith(`\u0000${key}`))) forgetRange(held);
      }
    },
    /** The cache drops all it holds of the store. */
    letGo() {
      for (const held of [...channel?.files.keys() ?? []]) if (held.startsWith(prefix)) forgetRange(held);
    },
  });
}
