/**
 * What every store backend shares: the backend interface, a concurrency
 * limit, and finding the store root inside a zipped or picked folder.
 *
 * A store backend serves the keys of one Zarr store (`zarr.json`,
 * `obs/.zarray`, `X/c/0/1`, ...):
 *
 * - `get(key, options)` → the bytes, or null when the key is absent (an
 *   absent chunk reads as the fill value);
 * - `getMany(keys, options)` → the same for many keys, fetched together;
 * - `getRanges(key, ranges, options)` → byte ranges of one key
 *   (`{offset, length}`, or `{suffix}` for the last bytes), or null when the
 *   key is absent: a sharded array reads a shard's index and only the inner
 *   chunks it needs;
 * - `storedSize(key)` → the key's stored bytes, 0 when absent, or null when
 *   the backend cannot tell without fetching (a web host);
 * - `objectRequests` (a web host's folder): true when each key is fetched
 *   by a request of its own, so a run of chunks is as many requests as it
 *   has chunks; left out where keys are ranges of one object a reader
 *   joins (a ZIP archive) or no request is made (this machine's files);
 * - `inMemory(key)` (a web host's folder, an archive read from one): whether
 *   this page's memory holds the key as an earlier read fetched it; and
 *   `keepsInMemory()`: whether it keeps what the store fetches at all;
 * - `list()` (when the backend can list) → every key;
 * - `stats()` → `{requests, bytes}` fetched so far;
 * - `close()` (a web host's folder, an archive): the store is read no more:
 *   what this browser keeps of what it fetched is completed and let go.
 *
 * `options` is `{signal, activity, required}`: the signal cancels,
 * `activity` (`{fetched(bytes, requests), ...}`) hears about every transfer,
 * and `required` says an absent object is, or may be, a piece this copy
 * lacks (`array.js` `ChunkAbsence`): it is never remembered as absent, and
 * its next read asks for it again.
 *
 * @module formats/zarr/stores/common
 */

import { isMacOSMetadata } from '../../zip/names.js';
import { SharedWork, abortReason } from '../../../utils/abort.js';
import { onNextMacrotask } from '../../../utils/yield-macrotask.js';

/** Files that mark the root of a Zarr store. */
const ROOT_MARKERS = Object.freeze(['zarr.json', '.zgroup', '.zarray', '.zmetadata', '.zattrs']);

/** A first-in first-out queue: O(1) at both ends, however long it grows. */
class Fifo {
  constructor() {
    this.items = [];
    this.head = 0;
  }

  get size() {
    return this.items.length - this.head;
  }

  push(item) {
    this.items.push(item);
  }

  peek() {
    return this.items[this.head];
  }

  shift() {
    const item = this.items[this.head];
    this.items[this.head++] = undefined;
    if (this.head > 1024 && this.head * 2 > this.items.length) {
      this.items = this.items.slice(this.head);
      this.head = 0;
    }
    return item;
  }
}

/**
 * Run at most `limit` tasks at once; the rest wait in order. A task of
 * background work (its `activity` is marked `background`, as an index built
 * ahead of need) waits while any other task waits, and never takes the last
 * free slot: a read a view waits for starts at once, however much background
 * work is queued (the byte reader's rule, for stores that fetch on their own).
 * An activity can stop being background while its tasks wait (a view starts
 * waiting for the index): from then on its tasks are served as any other, in
 * the order they were asked for.
 *
 * Waiting tasks are kept per activity, so choosing the next one costs a look
 * at each waiting activity, never a pass over every waiting task: a read of
 * 25,000 chunk files queues 25,000 tasks.
 *
 * `limit` is a number, or a link (`formats/io/link.js`) whose concurrency
 * follows the protocol in use, whose background concurrency bounds the
 * background tasks, and which is told how many tasks wait.
 *
 * With `bytesInFlight`, each task says the bytes it reads, and the running
 * tasks hold at most that many between them: the next task in line waits
 * while it would pass it, unless nothing runs (a read longer than the bound
 * runs alone). Nothing is refused or cut for its size: only how many reads
 * run together follows it.
 *
 * @param {number|{concurrency: number, backgroundConcurrency: number, waiting: (count: number) => void}} limit
 * @param {{bytesInFlight?: number}} [options]
 * @returns {<T>(task: () => Promise<T>, signal?: AbortSignal|null, activity?: {background?: boolean}|null, bytes?: number) => Promise<T>}
 */
export function createLimiter(limit, { bytesInFlight = Infinity } = {}) {
  const link = typeof limit === 'number' ? null : limit;
  // A host that said it is busy runs fewer at once (`LinkMeter.admitted`).
  const slots = link === null ? () => limit : () => link.admitted ?? link.concurrency;
  const backgroundSlots = link === null ? () => Math.max(1, limit - 1) : () => link.backgroundConcurrency;
  let running = 0;
  let runningBackground = 0;
  let runningBytes = 0;
  let waitingCount = 0;
  let order = 0;
  /** Tasks of no background activity (they never become background). */
  const foreground = new Fifo();
  /** Tasks of each background activity, by activity, until it is served. */
  const byActivity = new Map();

  /** The earliest waiting queue whose head may start now (null: none may). */
  function chooseQueue() {
    let best = foreground.size > 0 ? foreground : null;
    let bestBackground = null;
    for (const [activity, queue] of byActivity) {
      if (queue.size === 0) {
        byActivity.delete(activity);
        continue;
      }
      if (activity.background !== true) {
        if (best === null || queue.peek().order < best.peek().order) best = queue;
      } else if (bestBackground === null || queue.peek().order < bestBackground.peek().order) {
        bestBackground = queue;
      }
    }
    if (best !== null) return best;
    // Only background work waits: it may use every slot but one.
    if (bestBackground !== null && runningBackground < backgroundSlots()) return bestBackground;
    return null;
  }

  const next = () => {
    while (running < slots() && waitingCount > 0) {
      const queue = chooseQueue();
      if (queue === null) break;
      if (running > 0 && runningBytes + queue.peek().bytes > bytesInFlight) break;
      const job = queue.shift();
      waitingCount--;
      if (job.signal?.aborted) {
        job.reject(abortReason(job.signal));
        continue;
      }
      const background = job.activity?.background === true;
      running++;
      runningBytes += job.bytes;
      if (background) runningBackground++;
      job.task().then(job.resolve, job.reject).finally(() => {
        running--;
        runningBytes -= job.bytes;
        if (background) runningBackground--;
        next();
      });
    }
    link?.waiting(waitingCount);
  };
  return (task, signal = null, activity = null, bytes = 0) => new Promise((resolve, reject) => {
    const job = { task, resolve, reject, signal, activity, bytes, order: order++ };
    if (activity?.background === true) {
      let queue = byActivity.get(activity);
      if (queue === undefined) byActivity.set(activity, queue = new Fifo());
      queue.push(job);
    } else {
      foreground.push(job);
    }
    waitingCount++;
    next();
  });
}

/**
 * The longest slice ranges of a file on this computer (a picked folder's
 * file, a kept copy's blob) are merged into. Merging saves a read's
 * fixed cost; a longer slice only delays decoding its first chunk until its
 * last byte has arrived. A scheduling choice (measured: 21_decisions_decoders_and_codecs.md).
 */
export const LOCAL_MERGED_READ_BYTES = 1024 * 1024;

/**
 * Ranges of one object asked for in the same task, by any number of reads,
 * planned together: neighbors at most `gap(object)` bytes apart (what one more
 * request costs on the store's link: the same rule for a folder on this
 * computer, a kept copy and a web host) are read as one range of at most
 * `maxBytes(object)`, so the reads of many genes' few entries in one chunk file
 * cost one read of it, not one each. A merged read is shared by the reads it
 * serves (`SharedWork`): canceled only once every one of them withdrew;
 * a read canceled before its task's plan is not asked for.
 *
 * @template O
 * @param {{read: (object: O, start: number, end: number, options: {signal: AbortSignal, activity: Object|null}) => Promise<Uint8Array|null>,
 *   gap: (object: O) => number, maxBytes: (object: O) => number}} plan
 *   `read` reads one merged range of `object` (null: the object is absent);
 *   `gap` and `maxBytes` are priced on the object's link
 * @returns {(object: O, offset: number, length: number, options?: {signal?: AbortSignal|null, activity?: Object|null}) => Promise<Uint8Array|null>}
 */
export function batchedRanges({ read, gap, maxBytes }) {
  let batch = null;
  function flush() {
    const planned = batch;
    batch = null;
    for (const [object, asks] of planned) {
      for (const merged of mergeRanges(asks, gap(object), maxBytes(object))) {
        const members = [];
        for (const index of merged.members) {
          const ask = asks[index];
          if (ask.signal?.aborted) ask.reject(abortReason(ask.signal));
          else members.push(ask);
        }
        if (members.length === 0) continue;
        let start = Infinity;
        let end = -Infinity;
        for (const ask of members) {
          start = Math.min(start, ask.offset);
          end = Math.max(end, ask.offset + ask.length);
        }
        const activity = members.find(ask => ask.activity?.background !== true)?.activity ?? members[0].activity;
        const shared = new SharedWork(signal => read(object, start, end, { signal, activity }));
        for (const ask of members) {
          shared.join(ask.signal).then(
            bytes => ask.resolve(bytes === null ? null : bytes.subarray(ask.offset - start, ask.offset - start + ask.length)),
            ask.reject
          );
        }
      }
    }
  }
  return (object, offset, length, { signal = null, activity = null } = {}) => {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    return new Promise((resolve, reject) => {
      if (batch === null) {
        batch = new Map();
        onNextMacrotask(flush);
      }
      let asks = batch.get(object);
      if (asks === undefined) batch.set(object, asks = []);
      asks.push({ offset, length, signal, activity, resolve, reject });
    });
  };
}

/**
 * Normalize a relative path: `/` separators, no leading `./` or `/`.
 *
 * @param {string} path
 */
export function normalizeKey(path) {
  return String(path).replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, '');
}

/**
 * The folder prefix (`''` or `'name/'`) under which `keys` hold a Zarr store:
 * the top level when a root marker is there, else the one folder every key
 * lies in when the marker is inside it (a zipped or picked `.zarr` folder).
 *
 * @param {Iterable<string>} keys
 * @returns {string|null} null when no store root is found
 */
export function storeRootPrefix(keys) {
  const all = [...keys].filter(key => !isMacOSMetadata(key));
  const set = new Set(all);
  if (ROOT_MARKERS.some(marker => set.has(marker))) return '';
  let folder = null;
  for (const key of all) {
    const slash = key.indexOf('/');
    if (slash <= 0) return null;
    const first = key.slice(0, slash);
    if (folder === null) folder = first;
    else if (folder !== first) return null;
  }
  if (folder === null) return null;
  const prefix = `${folder}/`;
  return ROOT_MARKERS.some(marker => set.has(prefix + marker)) ? prefix : null;
}

/**
 * The folders among `keys` that are Zarr stores themselves, none inside
 * another: what a folder that is no store holds of them.
 *
 * @param {Iterable<string>} keys
 * @returns {string[]} Without a `/` at their end, in the order of their names
 */
export function storeFoldersOf(keys) {
  const folders = [];
  for (const key of keys) {
    const slash = key.lastIndexOf('/');
    if (slash > 0 && !isMacOSMetadata(key) && ROOT_MARKERS.includes(key.slice(slash + 1))) folders.push(key.slice(0, slash));
  }
  const outer = [];
  for (const folder of [...new Set(folders)].sort()) if (!outer.some(store => folder.startsWith(`${store}/`))) outer.push(folder);
  return outer;
}

/**
 * Merge byte ranges into requests: ranges closer than `gap` share one, and
 * no request grows past `maxBytes`. Returns requests `{start, end, members}`
 * where members are indexes of `ranges`.
 *
 * @param {Array<{offset: number, length: number}>} ranges
 * @param {number} gap
 * @param {number} maxBytes
 */
function mergeRanges(ranges, gap, maxBytes) {
  const order = ranges.map((range, index) => index).sort((a, b) => ranges[a].offset - ranges[b].offset);
  const requests = [];
  let current = null;
  for (const index of order) {
    const { offset, length } = ranges[index];
    const end = offset + length;
    if (current !== null && offset - current.end <= gap && Math.max(end, current.end) - current.start <= maxBytes) {
      current.end = Math.max(current.end, end);
      current.members.push(index);
    } else {
      current = { start: offset, end, members: [index] };
      requests.push(current);
    }
  }
  return requests;
}
