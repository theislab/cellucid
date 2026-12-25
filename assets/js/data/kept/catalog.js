/**
 * The catalog of what is kept in this browser: one small record for every
 * kept thing (a converted store, a file downloaded whole, a journal of a
 * file's downloaded parts, a run of a gene index, a computed result), in the
 * IndexedDB database `cellucid-kept`. The bytes of a kept thing are in the
 * origin-private file system; every question about what is kept (what is
 * there of this file, of another version of it, what the Stored dialog
 * lists, what makes room, what a closed tab left) is answered from these
 * records, so no question opens a file per kept thing and none costs more
 * as more is kept (measured: 23_decisions_partial_reading.md).
 *
 * **Stores** (`utils/indexed-db-database.js`: array keys, prefix ranges,
 * each transaction its reads first and then all its writes at once):
 *
 * - `kept`, key `[address ?? 'local', fileKey, kind, id]` (`keptKey`): a
 *   {@link KeptRecord}. Everything kept of one version of one file is one
 *   range (`ofFile`), everything of every version of one address another
 *   (`atAddress`).
 * - `paths`, key the kept thing's path in the storage: its `kept` key
 *   (`byPath`; a removal knows a path, not what it is of).
 * - `pending`, key the path: {@link Pending}, an intent written before the
 *   bytes it is about: work under way (`write`), a removal not finished
 *   (`remove`; its record stays while it waits for a tab that uses it,
 *   `mark`), a thing that goes with its tab (`tab`). `lock` names the
 *   Web Lock whose holder is doing the work or using the thing: an intent
 *   whose lock nobody holds was left by a tab that is gone, and is settled
 *   by whoever sweeps next (`room.js` `sweepPending`).
 * - `entries`, key `[fileKey, id]`: what a computed result's bytes are
 *   laid out as (written by the computed store with the record).
 * - `scopes`, key `[fileKey, digest]`: the cells a scope names, kept for as
 *   long as something names the scope and no longer: a kept result
 *   computed on it (written with its record), or a holder (a result its
 *   history names that is not made yet: written with the reference). The
 *   transaction that removes the last record or reference that names a
 *   scope removes the scope (`sweepScopes`); nothing else does, and no
 *   scope is listed on its own. A holder told of the same dataset under
 *   another file key (a host that names no version of a file gives it a new
 *   one at every opening) has its scopes under the key it was told of: a
 *   scope's digest says its cells, so they are found there (`scopeNamed`),
 *   and a holder told anew takes them with it (`setRefs`).
 * - `refs`, key the holder's id: {@link Holder}, the results a kept history
 *   or an open tab refers to, and the scopes they are computed on.
 * - `meta`, key a name: a value (`reconciledAt`).
 *
 * **Catalog and bytes, whatever becomes of the tab.** Made: `begin` (the
 * intent), then the bytes, then `complete` (one transaction: the record,
 * its path, the intent gone). Removed: `remove` (one transaction: the
 * record and its path gone, a `remove` intent put), then the bytes, then
 * `settled`. So a record names bytes that were written whole, bytes
 * without a record have an intent that names them, and a tab that dies
 * between any two steps leaves an intent the next sweep finishes.
 *
 * **Without IndexedDB** (a realm that has none, or whose database does not
 * open) the same catalog is held in memory (`utils/memory-database.js`) and
 * `lasts()` answers false: nothing is kept in the storage under it, since
 * no later visit, and no other thread of this one, would know of it.
 *
 * @module data/kept/catalog
 */

import { indexedDbDatabase } from '../../utils/indexed-db-database.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { memoryDatabase } from '../../utils/memory-database.js';

export const KEPT_DATABASE = 'cellucid-kept';
const KEPT_DATABASE_VERSION = 1;
const STORES = Object.freeze(['kept', 'paths', 'pending', 'entries', 'scopes', 'refs', 'meta']);

/** What stands for the address of a file on this computer in a record's key (it has none: `formats/io/identity.js` `addressOf`). */
const LOCAL = 'local';

/** The kind of the record of a link to a dataset (`link-copies.js`): it says what the link opened and holds none of its bytes. */
export const LINK_KIND = 'link';

/** The channel every tab and worker of this site tells the others on that what is kept changed. */
const KEPT_CHANNEL = 'cellucid-kept';

/**
 * @typedef {Object} KeptRecord - One kept thing
 * @property {string} kind - `converted`, `download`, `parts`, `gene-index`, `computed`, `library`, `link`, `dataset-list`; open to others
 * @property {string} id - Its own name among the things of its kind kept of its file (a directory's name, a result's id)
 * @property {string} [code] - The code behind its values, where one name is kept once a code (a computed result,
 *   `result-code.js`): part of its key
 * @property {string} path - Where its bytes are, from the storage's root: also the name of the lock whoever uses it holds
 * @property {string} key - The digest of the identity it is filed under (`kept-format.js` `identityDigest`)
 * @property {string} fileKey - The digest of the file it is of, version included
 * @property {string|null} address - The digest of the file's address, whatever its version; null for a file on this computer
 * @property {boolean} persist - Kept for later visits; else for the tab that made it (`tab`)
 * @property {string} [tab]
 * @property {string} codeFingerprint - The fingerprint of the code that wrote it
 * @property {number} bytes - What it takes
 * @property {number|null} saves - What it spares the next opening, in bytes not downloaded, when its kind knows
 * @property {number} used - When it was last opened (ms since the epoch)
 * @property {number} createdAt
 * @property {{ms: number|null}} cost - What making it took, so what making it again costs; null when not known
 * @property {0|1} rank - What may make room from it: 0, a copy that only spares later work; 1, anything else
 * @property {boolean} [byReference] - Kept only while a holder refers to it (`setRefs`)
 * @property {boolean} [unlessReferred] - Never removed to make room while a holder refers to it: it cannot be made again
 * @property {boolean} [gives] - A tab that uses it goes on without it when asked for it (`locks.js` `onAskedFor`)
 * @property {string} item - What the Stored dialog lists it under (several records may be one item)
 * @property {string} file - The file the Stored dialog lists it under
 * @property {Object|null} about - What it is, for a person: the file's name and host, never a link
 */

/**
 * @typedef {Object} Pending - An intent
 * @property {string} path
 * @property {'write'|'remove'|'tab'} op
 * @property {string} lock - The Web Lock whose holder does the work, or uses the thing
 * @property {boolean} [gives] - Its holder goes on without it when asked for it (`locks.js` `onAskedFor`)
 * @property {boolean} [leaving] - Of a write: removed meanwhile, so what it makes goes once nobody holds it (`mark`)
 * @property {number} at
 */

/**
 * @typedef {Object} Holder - What refers to kept results
 * @property {string} id - `history:<saved state>`, `tab:<tab>`
 * @property {'history'|'tab'} kind
 * @property {string} fileKey - The file its results are of
 * @property {string|null} address
 * @property {string[]} ids - The results it refers to
 * @property {string[]} [scopes] - The scopes (digests) those results are computed on
 * @property {string|null} lock - A tab's: the lock it holds for its life; null for a holder that lasts
 * @property {number} at
 */

/** The key of a record in `kept`: with its code last, where it has one. */
export function keptKey({ address = null, fileKey, kind, id, code = undefined }) {
  return [address ?? LOCAL, fileKey, kind, id, ...(code === undefined ? [] : [code])];
}

/** The key of a kept thing's `entries`, likewise. */
const entriesKey = ({ fileKey, id, code = undefined }) => [fileKey, id, ...(code === undefined ? [] : [code])];

function requireRecord(record) {
  for (const name of ['kind', 'id', 'path', 'key', 'fileKey', 'codeFingerprint', 'item', 'file']) {
    if (typeof record?.[name] !== 'string' || record[name] === '') throw new TypeError(`A kept record names its ${name}.`);
  }
  if (record.address !== null && typeof record.address !== 'string') throw new TypeError('A kept record names its address, or null.');
  if (!Number.isFinite(record.bytes) || record.bytes < 0) throw new TypeError('A kept record says what it takes, in bytes.');
  if (record.rank !== 0 && record.rank !== 1) throw new TypeError('A kept record is ranked 0 or 1.');
  if (typeof record.persist !== 'boolean') throw new TypeError('A kept record says whether it is kept for later visits.');
}

/** Whoever shows what is kept, in this realm. */
const listeners = createListenerSet('what is kept in this browser');

/** The channel of each realm's environment, once it listens or tells. */
const channels = new WeakMap();

function channelOf(environment) {
  if (typeof environment?.BroadcastChannel !== 'function') return null;
  let channel = channels.get(environment);
  if (channel === undefined) {
    channel = new environment.BroadcastChannel(KEPT_CHANNEL);
    channel.onmessage = () => listeners.notify();
    // A channel that only listens keeps no process waiting for it (Node).
    channel.unref?.();
    channels.set(environment, channel);
  }
  return channel;
}

/**
 * Hear when what is kept in this browser changed: here, in a worker of this
 * page, or in another tab. Returns what stops it.
 *
 * @param {() => void} listener
 * @param {Object} [environment]
 * @returns {() => void}
 */
export function onKeptChange(listener, environment = globalThis) {
  channelOf(environment);
  return listeners.add(listener);
}

/**
 * The catalog over one database (`indexedDbDatabase`'s, or
 * `memoryDatabase`'s of the same stores).
 *
 * @param {import('../../utils/indexed-db-database.js').Database} database
 * @param {{lasting?: boolean, environment?: Object|null, now?: () => number}} [options] - `lasting`: the
 *   database outlives the realm; `environment`: whose other threads and tabs are told of a change
 */
export function createKeptCatalog(database, { lasting = false, environment = null, now = () => Date.now() } = {}) {
  let told = false;
  /** Tell whoever shows what is kept, once for every change of one task. */
  const announce = () => {
    if (told) return;
    told = true;
    queueMicrotask(() => {
      told = false;
      listeners.notify();
      try {
        channelOf(environment)?.postMessage({ changed: true });
      } catch {
        // A channel closed with its realm: nobody is left to tell.
      }
    });
  };
  const read = (stores, work) => database.transaction(stores, 'readonly', work);
  const write = (stores, work) => database.transaction(stores, 'readwrite', work);
  let lasts = null;

  /** Every holder with its id, read inside `tx`. */
  const holdersIn = async tx => {
    const ids = await tx.getAllKeys('refs');
    const values = /** @type {Holder[]} */ (await tx.getAll('refs'));
    return values.map((value, i) => ({ ...value, id: String(ids[i]) }));
  };
  /** The results of `fileKey` some holder among `holders` refers to. */
  const referredTo = (holders, fileKey) => {
    const referred = new Set();
    for (const holder of holders) if (holder.fileKey === fileKey) for (const id of holder.ids) referred.add(id);
    return referred;
  };
  /** The scope a kept record is computed on (a result's), or null. */
  const scopeOf = record => (record.kind === 'computed' ? /** @type {any} */ (record).recipe?.scope?.cells ?? null : null);
  /**
   * What `sweepScopes` deletes of one file's scopes, read inside `tx`
   * before its writes: those no kept result of the file is computed on
   * (`gone`: the paths of records this transaction removes) and no holder
   * among `holders` names (the holders as this transaction leaves them).
   * One range of scope keys and, when the file has any, one range of its
   * results: what the file keeps, never what the browser does.
   */
  const unnamedScopes = async (tx, { address, fileKey }, holders, gone = new Set()) => {
    const keys = /** @type {Array<[string, string]>} */ (await tx.getAllKeys('scopes', { prefix: [fileKey] }));
    if (keys.length === 0) return [];
    const named = new Set();
    for (const holder of holders) if (holder.fileKey === fileKey) for (const digest of holder.scopes ?? []) named.add(digest);
    for (const record of /** @type {KeptRecord[]} */ (await tx.getAll('kept', { prefix: [address ?? LOCAL, fileKey, 'computed'] }))) {
      const digest = gone.has(record.path) ? null : scopeOf(record);
      if (digest !== null) named.add(digest);
    }
    return keys.filter(([, digest]) => !named.has(digest));
  };
  /** The cells of the scope `digest` beside whichever of `holders` names it, under the file key that holder was told of; or null. */
  const scopeBeside = async (tx, holders, digest) => {
    for (const holder of holders) {
      const scope = (holder.scopes ?? []).includes(digest) ? await tx.get('scopes', [holder.fileKey, digest]) : undefined;
      if (scope !== undefined) return /** @type {{digest: string}} */ (scope);
    }
    return null;
  };
  /** Delete the scopes `unnamedScopes` found (after the transaction's reads). */
  const sweepScopes = (tx, keys) => {
    for (const key of keys) tx.delete('scopes', key);
  };

  return Object.freeze({
    /**
     * Whether what this catalog records is there on a later visit, and for
     * every thread of this one: it is over IndexedDB and its database
     * opens. Asked once, and answered once the browser has said so, however
     * long it takes: a storage that is silent has not said "no", so whoever
     * asks before something a person waits for asks through
     * `utils/storage-wait.js`. A "no" for want of room is asked again: what a
     * person made has room made for it (`room.js` `writeMade`).
     *
     * @returns {Promise<boolean>}
     */
    lasts() {
      lasts ??= lasting ? database.answered().then(() => read(['meta'], tx => tx.get('meta', 'reconciledAt'))).then(() => true, error => {
        if (error?.name === 'QuotaExceededError') lasts = null;
        return false;
      }) : Promise.resolve(false);
      return lasts;
    },

    /** Everything kept of one version of one file. @returns {Promise<KeptRecord[]>} */
    ofFile({ address = null, fileKey }) {
      return read(['kept'], tx => /** @type {Promise<KeptRecord[]>} */ (tx.getAll('kept', { prefix: [address ?? LOCAL, fileKey] })));
    },

    /** Everything kept of every version of the file at `address` (a digest). @returns {Promise<KeptRecord[]>} */
    atAddress(address) {
      return read(['kept'], tx => /** @type {Promise<KeptRecord[]>} */ (tx.getAll('kept', { prefix: [address] })));
    },

    /** Whether anything of the file at `address` is kept, of any version: a link's record holds nothing of it. @returns {Promise<boolean>} */
    hasAddress(address) {
      return read(['kept'], async tx => (await tx.getAllKeys('kept', { prefix: [address] })).some(key => key[2] !== LINK_KIND));
    },

    /** Every record. @returns {Promise<KeptRecord[]>} */
    list() {
      return read(['kept'], tx => /** @type {Promise<KeptRecord[]>} */ (tx.getAll('kept')));
    },

    /** The record of the kept thing at `path`, or null. @returns {Promise<KeptRecord|null>} */
    byPath(path) {
      return read(['paths', 'kept'], async tx => {
        const key = await tx.get('paths', path);
        return key === undefined ? null : /** @type {KeptRecord|null} */ (await tx.get('kept', /** @type {IDBValidKey} */ (key)) ?? null);
      });
    },

    /** The record kept under `key` (`keptKey`), or null. @returns {Promise<KeptRecord|null>} */
    byKey(key) {
      return read(['kept'], async tx => /** @type {KeptRecord|null} */ (await tx.get('kept', key) ?? null));
    },

    /** Every record of one kind and name of a file, whatever its code. @returns {Promise<KeptRecord[]>} */
    named({ address = null, fileKey, kind, id }) {
      return read(['kept'], tx => /** @type {Promise<KeptRecord[]>} */ (tx.getAll('kept', { prefix: [address ?? LOCAL, fileKey, kind, id] })));
    },

    /**
     * File kept things of one version of a file under another version
     * (a folder of this computer a save wrote into: its identity is every
     * file's name, size and time, `transcode/space.js` `refileKept`): in one
     * transaction each record of `records` (by its path, the record it is
     * now) leaves the key it was under for the one it makes, its path with
     * it, its bytes where they are. With `results`, the computed results of
     * the file follow too: their entries, the scopes they name, and every
     * holder of them (`kept/computed-store.js` `refile`). Resolves to how
     * many records were filed anew (a path no record is at any more is
     * passed over).
     *
     * @param {{address: string|null, fileKey: string}} from
     * @param {{address: string|null, fileKey: string}} to
     * @param {Map<string, KeptRecord>} records
     * @param {{results?: boolean}} [options]
     * @returns {Promise<number>}
     */
    async refile(from, to, records, { results = false } = {}) {
      for (const record of records.values()) {
        requireRecord(record);
        if (record.fileKey !== to.fileKey || (record.address ?? null) !== (to.address ?? null)) throw new TypeError('A kept thing is filed anew under the file it is filed to.');
      }
      const stores = results ? ['paths', 'kept', 'entries', 'scopes', 'refs'] : ['paths', 'kept'];
      const moved = await write(stores, async tx => {
        const found = [];
        for (const [path, record] of records) {
          const key = /** @type {IDBValidKey|undefined} */ (await tx.get('paths', path));
          if (key !== undefined) found.push({ path, key, record });
        }
        const of = async store => {
          const keys = /** @type {Array<[string, ...string[]]>} */ (await tx.getAllKeys(store, { prefix: [from.fileKey] }));
          const values = await tx.getAll(store, { prefix: [from.fileKey] });
          return keys.map((key, i) => ({ key, value: values[i] }));
        };
        const entries = results ? await of('entries') : [];
        const scopes = results ? await of('scopes') : [];
        const holders = results ? (await holdersIn(tx)).filter(holder => holder.fileKey === from.fileKey) : [];
        for (const { path, key, record } of found) {
          tx.delete('kept', key);
          const now = keptKey(record);
          tx.put('kept', now, record);
          tx.put('paths', path, now);
        }
        const move = (store, moving) => {
          for (const { key, value } of moving) {
            tx.delete(store, key);
            tx.put(store, [to.fileKey, ...key.slice(1)], value);
          }
        };
        move('entries', entries);
        move('scopes', scopes);
        for (const { id, ...holder } of holders) tx.put('refs', id, { ...holder, fileKey: to.fileKey, address: to.address ?? null });
        return found.length;
      });
      if (moved > 0) announce();
      return moved;
    },

    /**
     * Say what is about to be written at `path`, before a byte of it is:
     * `lock` is the lock the writer holds while it writes (its path's, by
     * default).
     *
     * @param {{path: string, op?: 'write'|'tab', lock?: string, gives?: boolean}} intent
     */
    begin({ path, op = 'write', lock = path, gives = false }) {
      return write(['pending'], async tx => {
        tx.put('pending', path, { path, op, lock, ...(gives ? { gives } : {}), at: now() });
      });
    },

    /**
     * The bytes at `record.path` are whole: the record is put with its path
     * (and a result's `entries` and `scope`), and its intent goes; a record
     * kept for its tab only keeps an intent, `tab`, under the lock its tab
     * holds on it (`lock`: its path's by default), and one removed while it
     * was written the intent of that removal (`mark`).
     *
     * @param {KeptRecord} record
     * @param {{entries?: unknown, scope?: {digest: string}|null, lock?: string}} [beside]
     */
    async complete(record, { entries = null, scope = null, lock = record.path } = {}) {
      requireRecord(record);
      const key = keptKey(record);
      await write(['kept', 'paths', 'pending', 'entries', 'scopes'], async tx => {
        const intent = /** @type {Pending|undefined} */ (await tx.get('pending', record.path));
        tx.put('kept', key, record);
        tx.put('paths', record.path, key);
        if (entries !== null) tx.put('entries', entriesKey(record), entries);
        if (scope !== null) tx.put('scopes', [record.fileKey, scope.digest], scope);
        if (!record.persist) tx.put('pending', record.path, { path: record.path, op: 'tab', lock, at: now() });
        else if (intent?.op === 'write' && intent.leaving === true) tx.put('pending', record.path, { path: record.path, op: 'remove', lock: record.path, at: now() });
        else tx.delete('pending', record.path);
      });
      announce();
    },

    /**
     * Change the record at `path` (`change(record)` answers the new one);
     * false when there is none.
     *
     * @param {string} path
     * @param {(record: KeptRecord) => KeptRecord} change
     * @returns {Promise<boolean>}
     */
    async update(path, change) {
      const changed = await write(['paths', 'kept'], async tx => {
        const key = /** @type {IDBValidKey|undefined} */ (await tx.get('paths', path));
        const record = key === undefined ? undefined : /** @type {KeptRecord|undefined} */ (await tx.get('kept', key));
        if (key === undefined || record === undefined) return false;
        tx.put('kept', key, change(record));
        return true;
      });
      if (changed) announce();
      return changed;
    },

    /** The kept things at `paths` were opened now (what is used least recently makes room first). */
    touch(paths, at = now()) {
      return write(['paths', 'kept'], async tx => {
        const found = [];
        for (const path of paths) {
          const key = /** @type {IDBValidKey|undefined} */ (await tx.get('paths', path));
          const record = key === undefined ? undefined : /** @type {KeptRecord|undefined} */ (await tx.get('kept', key));
          if (key !== undefined && record !== undefined) found.push({ key, record });
        }
        for (const { key, record } of found) tx.put('kept', key, { ...record, used: at });
      });
    },

    /**
     * Forget the kept things at `paths` before their bytes are removed: in
     * one transaction each record and its path go and a `remove` intent is
     * put, under the lock of whoever still uses the bytes (the path's), and
     * a scope the results among them were the last to name goes too. A
     * path the catalog holds no record of gets the intent alone. Resolves
     * to the records that went.
     *
     * @param {Iterable<string>} paths
     * @returns {Promise<KeptRecord[]>}
     */
    async remove(paths) {
      const wanted = [...paths];
      if (wanted.length === 0) return [];
      const removed = await write(['paths', 'kept', 'pending', 'entries', 'scopes', 'refs'], async tx => {
        const found = [];
        for (const path of wanted) {
          const key = /** @type {IDBValidKey|undefined} */ (await tx.get('paths', path));
          const record = key === undefined ? undefined : /** @type {KeptRecord|undefined} */ (await tx.get('kept', key));
          found.push({ path, key, record });
        }
        // The scopes the results that go were computed on go with the last thing that names each.
        const files = new Map();
        for (const { record } of found) if (record !== undefined && scopeOf(record) !== null) files.set(`${record.address ?? LOCAL} ${record.fileKey}`, record);
        const unnamed = [];
        if (files.size > 0) {
          const holders = await holdersIn(tx);
          const gone = new Set(wanted);
          for (const file of files.values()) unnamed.push(...await unnamedScopes(tx, file, holders, gone));
        }
        sweepScopes(tx, unnamed);
        for (const { path, key, record } of found) {
          if (key !== undefined) tx.delete('kept', key);
          tx.delete('paths', path);
          if (record !== undefined) tx.delete('entries', entriesKey(record));
          tx.put('pending', path, { path, op: 'remove', lock: path, at: now() });
        }
        return found.flatMap(({ record }) => (record === undefined ? [] : [record]));
      });
      announce();
      return removed;
    },

    /**
     * Have the thing at `path`, which a tab uses, go once nobody holds
     * `lock` (its own by default): it is kept as it is until then, and the
     * intent to remove it stays for whoever sweeps next (`room.js`
     * `sweepPending`). One still being written is written whole first, for
     * the tab that needs it.
     *
     * @param {string} path
     * @param {string} [lock]
     */
    async mark(path, lock = path) {
      await write(['pending'], async tx => {
        const intent = /** @type {Pending|undefined} */ (await tx.get('pending', path));
        tx.put('pending', path, intent?.op === 'write' ? { ...intent, leaving: true } : { path, op: 'remove', lock, at: now() });
      });
      announce();
    },

    /** The bytes at `paths` are gone (or were never written): their intents go. */
    async settled(paths) {
      const done = [...paths];
      if (done.length === 0) return;
      await write(['pending'], async tx => {
        for (const path of done) tx.delete('pending', path);
      });
      announce();
    },

    /** Every intent. @returns {Promise<Pending[]>} */
    pending() {
      return read(['pending'], tx => /** @type {Promise<Pending[]>} */ (tx.getAll('pending')));
    },

    /** Every path a record or an intent names, and whether a record does. @returns {Promise<Map<string, boolean>>} */
    knownPaths() {
      return read(['paths', 'pending'], async tx => {
        const recorded = await tx.getAllKeys('paths');
        const intended = await tx.getAllKeys('pending');
        return new Map([...intended.map(path => /** @type {[string, boolean]} */ ([String(path), false])), ...recorded.map(path => /** @type {[string, boolean]} */ ([String(path), true]))]);
      });
    },

    /** What the bytes of a kept thing are laid out as (`complete`), or null; `code`: where its record names one. */
    entries(fileKey, id, code = undefined) {
      return read(['entries'], async tx => (await tx.get('entries', entriesKey({ fileKey, id, code }))) ?? null);
    },

    /** The cells a scope of `fileKey` names (`complete`, `setRefs`), or null. */
    scope(fileKey, digest) {
      return read(['scopes'], async tx => (await tx.get('scopes', [fileKey, digest])) ?? null);
    },

    /** The cells of the scope `digest` that a holder names, whatever file key it was told of, or null. */
    scopeNamed(digest) {
      return read(['refs', 'scopes'], async tx => scopeBeside(tx, await holdersIn(tx), digest));
    },

    /** The digests of the scopes kept of `fileKey`. @returns {Promise<string[]>} */
    scopes(fileKey) {
      return read(['scopes'], async tx => (/** @type {Array<[string, string]>} */ (await tx.getAllKeys('scopes', { prefix: [fileKey] }))).map(([, digest]) => digest));
    },

    /**
     * What `holder` refers to from now on (`ids`, results of `fileKey`; a
     * tab that opens another dataset refers to that one's from then on),
     * and the scopes those results are computed on (`scopes.named`, their
     * digests): a scope it names is kept while it does, so a result that is
     * not made yet can be made on a later visit. `scopes.cells` are the
     * cells of named scopes the catalog may not hold yet, written here; one
     * it holds beside another holder, or this one, under another file key
     * is written under this one too.
     * Resolves to what it let go: the results it referred to before that no
     * holder refers to any more, with the file they are of. Its caller
     * removes them (`room.js` `removeUnreferred`). A scope that nothing
     * names once this is written goes in the same transaction.
     *
     * @param {{id: string, kind: 'history'|'tab', fileKey: string, address?: string|null, lock?: string|null}} holder -
     *   `lock`: a tab's, the lock it holds for its life (`locks.js` `tabLock`): a holder whose lock nobody
     *   holds is dropped when a page idles; null for a holder that lasts (a kept history)
     * @param {Iterable<string>} ids
     * @param {{named?: Iterable<string>, cells?: Iterable<{digest: string}>}} [scopes]
     * @returns {Promise<{fileKey: string, address: string|null, ids: string[]}>}
     */
    setRefs({ id, kind, fileKey, address = null, lock = null }, ids, { named = [], cells = [] } = {}) {
      const referred = [...new Set(ids)];
      const scopes = [...new Set(named)];
      const given = [...cells].filter(scope => scopes.includes(scope.digest));
      return write(['refs', 'scopes', 'kept'], async tx => {
        const before = await holdersIn(tx);
        const mine = before.find(holder => holder.id === id) ?? null;
        const value = { kind, fileKey, address, ids: referred, scopes, lock, at: now() };
        const after = [...before.filter(holder => holder.id !== id), { ...value, id }];
        const wanted = scopes.filter(digest => !given.some(scope => scope.digest === digest));
        if (wanted.length > 0) {
          const here = new Set((/** @type {Array<[string, string]>} */ (await tx.getAllKeys('scopes', { prefix: [fileKey] }))).map(([, digest]) => digest));
          for (const digest of wanted) {
            const scope = here.has(digest) ? null : await scopeBeside(tx, before, digest);
            if (scope !== null) given.push(scope);
          }
        }
        // The file it refers to now, and the one it referred to before when that is another.
        const unnamed = await unnamedScopes(tx, { address, fileKey }, after);
        if (mine !== null && mine.fileKey !== fileKey) unnamed.push(...await unnamedScopes(tx, { address: mine.address ?? null, fileKey: mine.fileKey }, after));
        tx.put('refs', id, value);
        for (const scope of given) tx.put('scopes', [fileKey, scope.digest], scope);
        sweepScopes(tx, unnamed);
        if (mine === null) return { fileKey, address, ids: [] };
        const still = referredTo(after, mine.fileKey);
        return { fileKey: mine.fileKey, address: mine.address ?? null, ids: mine.ids.filter(result => !still.has(result)) };
      });
    },

    /**
     * Keep the cells of a scope the holder `id` names (`setRefs`) and the
     * catalog does not hold yet: cells that came to hand after the holder
     * was told. Written only while the holder still names the scope for
     * that file, in the transaction that sees it does. Resolves to whether
     * they are kept.
     *
     * @param {{id: string, fileKey: string}} holder
     * @param {{digest: string}} scope
     * @returns {Promise<boolean>}
     */
    keepScope({ id, fileKey }, scope) {
      return write(['refs', 'scopes'], async tx => {
        const holder = /** @type {Holder|undefined} */ (await tx.get('refs', id));
        if (holder === undefined || holder.fileKey !== fileKey || !(holder.scopes ?? []).includes(scope.digest)) return false;
        tx.put('scopes', [fileKey, scope.digest], scope);
        return true;
      });
    },

    /**
     * The holder `id` is gone (a saved state removed, a tab closed).
     * Resolves to what it referred to (`{fileKey, address, ids}`: those no
     * holder refers to any more), or null when there was no such holder. A
     * scope only it named goes in the same transaction.
     *
     * @param {string} id
     * @returns {Promise<{fileKey: string, address: string|null, ids: string[]}|null>}
     */
    dropHolder(id) {
      return write(['refs', 'scopes', 'kept'], async tx => {
        const before = await holdersIn(tx);
        const mine = before.find(holder => holder.id === id) ?? null;
        if (mine === null) return null;
        const after = before.filter(holder => holder.id !== id);
        const unnamed = await unnamedScopes(tx, { address: mine.address ?? null, fileKey: mine.fileKey }, after);
        tx.delete('refs', id);
        sweepScopes(tx, unnamed);
        const still = referredTo(after, mine.fileKey);
        return { fileKey: mine.fileKey, address: mine.address ?? null, ids: mine.ids.filter(result => !still.has(result)) };
      });
    },

    /** Every holder. @returns {Promise<Holder[]>} */
    holders() {
      return read(['refs'], holdersIn);
    },


    /** One value the catalog keeps about itself, or null. */
    meta(name) {
      return read(['meta'], async tx => (await tx.get('meta', name)) ?? null);
    },

    setMeta(name, value) {
      return write(['meta'], async tx => {
        tx.put('meta', name, value);
      });
    },
  });
}

/** @typedef {ReturnType<typeof createKeptCatalog>} KeptCatalog */

/** The catalog of each environment, by its IndexedDB (or by itself when it has none); a Map: `utils/storage-wait.js` `budgets`. */
const catalogs = new Map();

/**
 * The catalog of what is kept in `environment`'s storage: over its
 * IndexedDB, else in memory for as long as the realm lives (`lasts()` then
 * answers false).
 *
 * @param {Object} [environment]
 * @returns {KeptCatalog}
 */
export function keptCatalog(environment = globalThis) {
  let factory = null;
  try {
    factory = environment?.indexedDB ?? null;
  } catch {
    // A realm that refuses the very mention of its IndexedDB keeps in memory.
    factory = null;
  }
  const owner = factory !== null && typeof factory === 'object' ? factory : environment;
  let catalog = catalogs.get(owner);
  if (catalog === undefined) {
    const database = factory === null ? null
      : indexedDbDatabase(KEPT_DATABASE, { version: KEPT_DATABASE_VERSION, stores: [...STORES] }, factory, environment?.IDBKeyRange);
    catalog = createKeptCatalog(database ?? memoryDatabase([...STORES]), { lasting: database !== null, environment });
    catalogs.set(owner, catalog);
  }
  return catalog;
}
