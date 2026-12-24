/**
 * Bytes of remote files kept for the page's reader workers: the cache that
 * `formats/io/range-cache.js` asks.
 *
 * The page keeps one, in a worker of its own (`byte-range-cache-worker.js`,
 * started by `byte-range-cache-client.js`), and every reader worker that
 * opens a host's files is handed a port to it. A worker reading a remote
 * file asks it for the bytes it holds of a range, fetches the rest, and
 * hands what it fetched back. So a reader of the same file in a new worker
 * (another cell subset, opened as a new dataset generation while the old one
 * stays shown) fetches nothing the old one fetched: the file's structure,
 * its chunk indexes, the chunks both subsets hold.
 *
 * What is kept is bounded by the page's share of memory for it
 * (`residencyBudgetBytes('fetchedRanges')`, `memory-budget.js`, as it is
 * whenever a range is kept): ranges are dropped least recently used first,
 * whichever file they belong to, and the memory model trims them when the
 * share shrinks or the page is hidden (`trim`). A file
 * is kept under a key naming its bytes exactly (`rangeCacheKey`), and
 * under its address (the same file whatever its version: `rangeCacheAddress`):
 * opening a version of a file drops what is kept of its other versions, and
 * a file that changed on its host while open drops every version
 * (`forgetVersions`); the ranges a reader found broken go alone
 * (`forgetRange`, `formats/io/anew.js`). A store whose every object is a file of its own (a
 * Zarr folder on a web host) is kept object by object under a prefix naming
 * the store's version (`storeObjectsKey`), and a worker asks once a store
 * which of its objects are held (`holds` by prefix), not once an object.
 *
 * @module data/byte-range-cache
 */

/**
 * A cache of byte ranges by file key, within `budgetBytes`.
 *
 * @param {{budgetBytes: number|(() => number), onChange?: () => void}} options -
 *   A fixed budget, or a function read whenever a range is kept; `onChange`
 *   is called whenever the bytes kept change (the cache's worker reports them
 *   to the page's memory model, `noteMemoryChanged`)
 */
export function createByteRangeCache({ budgetBytes: budget, onChange = () => {} }) {
  if (typeof budget !== 'function' && (!Number.isSafeInteger(budget) || budget < 0)) throw new TypeError('A byte range cache budget is a whole number of bytes.');
  const budgetBytes = typeof budget === 'function' ? budget : () => budget;
  /** key -> ranges `{key, start, end, bytes}`, sorted by start. */
  const files = new Map();
  /** Every range, least recently used first. */
  const order = new Set();
  let bytesKept = 0;
  /** Ports of the reader workers whose channels have not ended. */
  const ports = new Set();
  /** Ranges let go of that the readers have not been told of yet, each `[key, start, end]`. */
  let dropped = [];

  /** Tell every reader what was let go of, so none asks for it (`formats/io/range-cache.js`). */
  function tellDropped() {
    if (dropped.length === 0) return;
    const told = dropped;
    dropped = [];
    for (const port of ports) port.postMessage({ dropped: told });
  }

  /**
   * The index of the first range of `ranges` that starts at or after
   * `start`. No range holds another (`keep`), so ranges sorted by start are
   * sorted by end too, and a binary search finds where any range lies: an
   * export of tens of thousands of scattered chunks would keep each in a scan of
   * every range kept (measured: 25_decisions_exports.md).
   */
  function firstFrom(ranges, start) {
    let low = 0;
    let high = ranges.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (ranges[middle].start < start) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /** Let a range go; `replaced`: by one that holds it whole, so its bytes are kept still. */
  function drop(range, { replaced = false } = {}) {
    const ranges = files.get(range.key);
    if (ranges === undefined) return;
    const index = firstFrom(ranges, range.start);
    if (ranges[index] === range) ranges.splice(index, 1);
    if (ranges.length === 0) {
      files.delete(range.key);
      addresses.delete(range.key);
    }
    order.delete(range);
    bytesKept -= range.bytes.length;
    if (!replaced) dropped.push([range.key, range.start, range.end]);
    onChange();
  }

  function touch(range) {
    order.delete(range);
    order.add(range);
  }

  /** The kept pieces of `[offset, offset + length)` of `key`, each its own copy. */
  function lookup(key, offset, length) {
    const ranges = files.get(key);
    if (ranges === undefined) return [];
    const end = offset + length;
    const pieces = [];
    // The range before the first starting at `offset` may reach into it.
    for (let index = Math.max(0, firstFrom(ranges, offset) - 1); index < ranges.length; index++) {
      const range = ranges[index];
      if (range.start >= end) break;
      if (range.end <= offset) continue;
      const from = Math.max(offset, range.start);
      const to = Math.min(end, range.end);
      pieces.push({ start: from, bytes: range.bytes.slice(from - range.start, to - range.start) });
      touch(range);
    }
    return pieces;
  }

  /** Each file key's address (`rangeCacheAddress`), for `forgetVersions`. */
  const addresses = new Map();

  /**
   * Drop every range of the files at `address` whose key is not `keep`
   * (null: every one of them).
   */
  function forgetVersions(address, keep) {
    for (const [key, at] of [...addresses]) {
      if (at !== address || key === keep) continue;
      addresses.delete(key);
      for (const range of (files.get(key) ?? []).slice()) drop(range);
    }
    tellDropped();
  }

  /**
   * Let go of the bytes `[start, end)` of `key` (end null: to its end), found
   * broken by the reader on `asker`; what is kept around them stays. The
   * other readers are told. The asker let go of them as it asked, and may
   * have kept those that took their place since: told, it would forget these.
   */
  function forgetRange(key, start, end, asker) {
    const stop = end ?? Infinity;
    const address = addresses.get(key) ?? null;
    for (const range of (files.get(key) ?? []).filter(kept => kept.end > start && kept.start < stop)) {
      drop(range, { replaced: true });
      if (range.start < start) keep(key, range.start, range.bytes.slice(0, start - range.start), address);
      if (range.end > stop) keep(key, stop, range.bytes.slice(stop - range.start), address);
    }
    for (const port of ports) if (port !== asker) port.postMessage({ dropped: [[key, start, stop]] });
  }

  /** Keep `bytes` of `key` at `start`, unless ranges kept already hold them. */
  function keep(key, start, bytes, address = null) {
    const limit = budgetBytes();
    if (!(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > limit || !Number.isSafeInteger(start) || start < 0) return;
    const end = start + bytes.length;
    if (address !== null) addresses.set(key, address);
    let ranges = files.get(key);
    if (ranges === undefined) {
      ranges = [];
      files.set(key, ranges);
    }
    // One that holds the new range whole makes it a repeat (the last
    // starting at or before it, the one reaching furthest); ranges it holds
    // whole (those starting in it and ending by its end, one after
    // another) are replaced by it. No range holds another.
    let at = firstFrom(ranges, start);
    const before = at < ranges.length && ranges[at].start === start ? ranges[at] : ranges[at - 1];
    if (before !== undefined && before.start <= start && before.end >= end) {
      touch(before);
      return;
    }
    let past = at;
    while (past < ranges.length && ranges[past].end <= end) past++;
    for (const held of ranges.slice(at, past)) drop(held, { replaced: true });
    ranges = files.get(key) ?? [];
    if (!files.has(key)) files.set(key, ranges);
    // (Dropping a file's last range forgets its address: told again.)
    if (address !== null) addresses.set(key, address);
    const range = { key, start, end, bytes };
    at = firstFrom(ranges, start);
    ranges.splice(at, 0, range);
    order.add(range);
    bytesKept += bytes.length;
    onChange();
    trim(limit);
  }

  /** Drop ranges, least recently used first, until no more than `target` bytes are kept. */
  function trim(target) {
    const before = bytesKept;
    for (const oldest of order) {
      if (bytesKept <= target) break;
      drop(oldest);
    }
    tellDropped();
    return bytesKept < before ? 'fetched bytes of remote files' : null;
  }

  return Object.freeze({
    lookup,
    keep,
    trim,
    /**
     * Answer one reader worker through `port` until the returned function
     * is called (the worker ended): it closes the port. The reader is told
     * first that the cache runs (`{running: true}`): one connected while the
     * cache's worker still started asks nothing before.
     */
    connect(port) {
      port.onmessage = event => {
        const message = event.data ?? {};
        // The reader left (`endRangeCachePort`): every range it told this
        // cache to keep came before, so the channel closes now.
        if (message.end === true) {
          close();
          return;
        }
        if (message.keep !== undefined) {
          keep(message.keep.key, message.keep.start, message.keep.bytes, message.keep.address ?? null);
          return;
        }
        if (message.forget !== undefined) {
          const { key, start, end, address, keep: version = null } = message.forget;
          if (key !== undefined) forgetRange(key, start, end, port);
          else forgetVersions(address, version);
          return;
        }
        if (message.holds !== undefined) {
          // A store's objects (a Zarr folder on a web host) are asked for
          // together, by the prefix naming the store's version: each held
          // range as its key and bounds.
          const { prefix } = message.holds;
          if (typeof prefix === 'string') {
            const held = [];
            for (const [key, ranges] of files) {
              if (key.startsWith(prefix)) for (const range of ranges) held.push([key, range.start, range.end]);
            }
            port.postMessage({ id: message.id, held });
            return;
          }
          const ranges = files.get(message.holds.key) ?? [];
          port.postMessage({ id: message.id, held: ranges.map(range => [range.start, range.end]) });
          return;
        }
        if (message.lookup !== undefined) {
          const { key, offset, length } = message.lookup;
          const pieces = lookup(key, offset, length);
          port.postMessage({ id: message.id, pieces }, pieces.map(piece => piece.bytes.buffer));
        }
      };
      port.start?.();
      port.postMessage({ running: true });
      // As in a browser, where a port keeps nothing alive (its worker is what
      // holds resources, and the reader closes the channel with it): Node's
      // ports would otherwise keep a process running past its last reader.
      port.unref?.();
      ports.add(port);
      let open = true;
      const close = () => {
        if (!open) return;
        open = false;
        ports.delete(port);
        port.onmessage = null;
        port.close();
      };
      return close;
    },
    stats: () => ({ bytes: bytesKept, ranges: order.size, files: files.size, channels: ports.size }),
    clear() {
      trim(0);
    },
  });
}
