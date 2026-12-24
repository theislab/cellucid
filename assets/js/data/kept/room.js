/**
 * Room in this browser's storage, and what leaves it: the one removal of a
 * kept thing, the one order in which kept things make room for new work,
 * and the work that keeps the catalog (`catalog.js`) and the storage true
 * to each other when no opening waits for it.
 *
 * **Places.** Whoever keeps things under a folder of the storage registers
 * it (`registerKeptPlace`): how to list what is there by name, how to tell
 * a record written by other code, and how to take a thing the catalog does
 * not know back into it (`adopt`). `transcode/space.js` registers
 * `cellucid-transcoded`, `column-store-placement.js` `cellucid-column-index`.
 * The saved states, which are in a database of their own, are a place too
 * (`app/history/autosave.js`), for what a person removes while a tab uses it.
 *
 * **Removed while a tab uses it** (`removeOnceFree`): nothing is taken from
 * under a tab, and a person who removed what is kept can walk away: the thing
 * is marked, stays as it is while a tab holds it, and goes once none does,
 * whether that tab was closed or ended with the browser. The start of the app
 * forgets it before a dataset opens (`forgetLeft`), and a list or an offer of
 * a place meets none of it (`leavingPaths`).
 *
 * **Making room** (`makeRoom`). Candidates are the catalog's records no tab
 * holds (one `navigator.locks.query()`), in this order: those stamped by
 * other code (never read again); those kept by reference that no holder
 * refers to; then the app's own files (`code-cache.js`), which are nobody's
 * data; rank 0 (copies that only spare later work) before rank 1;
 * within a rank the cheapest to make again per byte first, then the least
 * recently used. What making a thing again costs per byte is compared by
 * its order of magnitude (`costClass`: seconds a gigabyte against minutes
 * a gigabyte, a cost not known the dearest), so that between two things
 * about as dear to make again the one not opened for longer goes, and a
 * few milliseconds of difference between two passes decide nothing. A thing
 * that cannot be made again (a person's own library file) is no candidate
 * while a holder refers to it (`unlessReferred`).
 * `upTo` is the costliest rank work may remove: a copy that only spares
 * later work removes only its like, work under way removes any.
 *
 * **The estimate and the refusal.** `navigator.storage.estimate()` is read
 * before a write whose size is known; when it says the bytes do not fit,
 * only rank 0 makes room (`makeRoomByEstimate`): WebKit's `usage` does not
 * fall when files are removed and counts megabytes for a small one
 * (measured: 23_decisions_partial_reading.md), so an estimate never costs
 * a converted store or a download. The write is then made, and a write the
 * browser refuses (`QuotaExceededError`) is the limit: its caller makes
 * room in full order (`makeRoom`) and writes once more.
 *
 * **What a person made comes first** (`writeMade`): a step of the history, a
 * saved state, what My datasets says of a dataset, a list of genes of their
 * own. Refused for room, its write is made again after something that can
 * be worked out again went, until it fits: one thing first, then each time
 * as many bytes as went so far. A refused write takes room itself until the
 * browser tidies up (measured: 23_decisions_partial_reading.md), which one
 * small thing at a time may never get ahead of. One kind gives at a time:
 * the copies that only spare later work and no tab uses; then those a tab
 * uses and goes on without (`KeptRecord.gives`, `Pending.gives`: asked for,
 * `locks.js` `whileGiven`), the last written first; then converted files
 * and downloads no tab uses; and last a gene index on disk that did not fit
 * in memory. A result a saved state names, and a file that cannot be made
 * again, are what a person made too: they never go for it. What an open tab
 * cannot read its dataset without (a converted file, a download) is not
 * asked for. When nothing is left to go, the write is refused, and
 * `largestKept` says what takes the most room.
 *
 * **When idle** (`collectKept`, the page, after its first view):
 * `sweepPending` finishes what closed tabs left (an intent whose lock
 * nobody holds), holders of closed tabs are dropped, what nothing refers to
 * and what other code wrote is removed, and once a day the names in the
 * storage are compared with the catalog (`reconcileNames`). **One rule for
 * a thing the catalog does not know** (written before a catalog existed,
 * or a catalog cleared alone, or a writer that died before its record): it
 * is adopted when its place says it is whole and this code's, else
 * removed. No opening does any of this.
 *
 * @module data/kept/room
 */

import { keptCatalog } from './catalog.js';
import { codeCacheBytes, removeCodeCaches } from './code-cache.js';
import { heldLocks, isHeld, lockHolders, removeEntryAt, storageRoot, whileGiven, whileUnheld } from './locks.js';
import { realmHosts } from '../../formats/io/hosts.js';
import { log10 } from '../../numerics/det-math.js';

/** The rank of a copy kept only to spare later work, and the most such a copy may remove to make room for itself. */
export const OPTIONAL_COPY_RANK = 0;

/** How long the names in the storage go unchecked against the catalog while the page idles (a scheduling choice). */
const RECONCILE_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * @typedef {Object} KeptPlace - A folder of the storage kept things live under
 * @property {(environment: Object) => Promise<string[]>} paths - The path of every thing there, from names alone (no file is opened)
 * @property {(record: import('./catalog.js').KeptRecord) => boolean} stale - Whether other code wrote the record's bytes
 * @property {((environment: Object, path: string) => Promise<import('./catalog.js').KeptRecord|null>)|null} adopt - The
 *   record of a whole thing of this code at `path` that the catalog does not know, or null (it is then removed)
 * @property {(environment: Object, path: string) => Promise<boolean>} [remove] - Removes what is at `path`, where that is
 *   not in the origin-private file system (a saved state, `app/history/autosave.js`); true once it is gone
 */

/** @type {Map<string, KeptPlace>} */
const places = new Map();

/**
 * Register the folder `parent` of the storage as a place kept things live.
 *
 * @param {string} parent
 * @param {KeptPlace} place
 */
export function registerKeptPlace(parent, place) {
  places.set(parent, place);
}

const placeOf = path => places.get(path.slice(0, path.indexOf('/'))) ?? null;

/**
 * Whether other code wrote the record's bytes, as its place says: never
 * read again, never listed, and the first to go.
 *
 * @param {import('./catalog.js').KeptRecord} record
 * @returns {boolean}
 */
export function writtenByOtherCode(record) {
  return placeOf(record.path)?.stale(record) === true;
}

/** The storage this browser says it has left, in bytes, or null when it does not say. */
export async function storageLeft(environment = globalThis) {
  try {
    const estimate = await environment.navigator?.storage?.estimate?.();
    if (!estimate || !(estimate.quota > 0)) return null;
    return Math.max(0, estimate.quota - (estimate.usage ?? 0));
  } catch {
    return null;
  }
}

/** Remove what is at `path`, as its place does. @returns {Promise<boolean>} true once it is gone */
const removeAt = (environment, path) => (placeOf(path)?.remove ?? removeEntryAt)(environment, path);

/** Remove the bytes at `path` and settle their intent; whoever calls it has settled that nobody uses them. */
async function removeBytes(environment, catalog, path, remove = removeAt) {
  try {
    await catalog.remove([path]);
  } catch (error) {
    // A storage with no room even for the intent: the bytes go first and make it. A page that goes away between
    // the two leaves a record of nothing, which `reconcileNames` forgets.
    if (!isRefusedForRoom(error) || !await remove(environment, path)) throw error;
    try {
      await catalog.remove([path]);
    } catch (stillFull) {
      if (!isRefusedForRoom(stillFull)) throw stillFull;
      return;
    }
  }
  if (await remove(environment, path)) await catalog.settled([path]);
}

/**
 * Remove the kept thing at `path`, record and bytes, now: its caller has
 * settled that nobody uses it (it holds its lock exclusively, or it is the
 * writer of a thing nobody else has found). Never throws.
 *
 * @param {Object} environment
 * @param {string} path
 */
export async function removeKeptNow(environment, path) {
  try {
    await removeBytes(environment, keptCatalog(environment), path);
  } catch {
    // Its intent stays for the next sweep.
  }
}

/**
 * Remove the kept thing at `path`, record and bytes, if no tab uses it;
 * true when it is gone. Where a context has no Web Locks nobody can hold
 * it, and it goes. Never throws.
 *
 * @param {Object} environment
 * @param {string} path
 * @returns {Promise<boolean>}
 */
export async function removeKept(environment, path) {
  const catalog = keptCatalog(environment);
  const locks = environment?.navigator?.locks;
  try {
    if (typeof locks?.request !== 'function') {
      await removeBytes(environment, catalog, path);
      return true;
    }
    return await whileUnheld(locks, path, () => removeBytes(environment, catalog, path));
  } catch {
    return false;
  }
}

/**
 * Remove the kept thing at `path` as soon as no tab uses it: now (then
 * true), or, while one does, once that tab lets it go: it is kept, listed
 * and used until then, and an intent says that it goes, which outlasts the
 * tab and this page (`sweepPending`). What a person removes goes this way.
 * `lock`: the lock whose holder it waits for, its own by default. Never
 * throws.
 *
 * @param {Object} environment
 * @param {string} path
 * @param {{lock?: string}} [options]
 * @returns {Promise<boolean>}
 */
export async function removeOnceFree(environment, path, { lock = path } = {}) {
  if (lock === path && await removeKept(environment, path)) return true;
  await goesOnceFree(environment, path, { lock });
  // Let go between the two.
  return !await isHeld(environment?.navigator?.locks, lock) && removeKept(environment, path);
}

/**
 * Mark the thing at `path`, which a tab uses, to go once nobody holds `lock`
 * (its own by default). Never throws: one the storage refuses to mark stays
 * as it is.
 *
 * @param {Object} environment
 * @param {string} path
 * @param {{lock?: string}} [options]
 */
export async function goesOnceFree(environment, path, { lock = path } = {}) {
  try {
    // What a person asked for: a full browser gives it the room of what can be made again.
    await writeMade(() => keptCatalog(environment).mark(path, lock), environment);
  } catch {
    // The person can remove it again once its tab has closed.
  }
}

/**
 * The paths that go once nobody uses them (`removeOnceFree`) and that
 * somebody still does, of the place `parent`. Those nobody uses any more are
 * removed first: whoever lists or offers what is kept there meets none of
 * them, however the tab that used them ended. Empty where the catalog cannot
 * be read; never throws.
 *
 * @param {Object} environment
 * @param {string} parent
 * @param {Omit<Parameters<typeof sweepPending>[1], 'parent'>} [options]
 * @returns {Promise<Set<string>>}
 */
export async function leavingPaths(environment, parent, options = {}) {
  await sweepPending(environment, { ...options, parent });
  return markedPaths(environment, parent);
}

/** The paths with an intent to remove them, under `parent` (all, by default). @returns {Promise<Set<string>>} */
export async function markedPaths(environment = globalThis, parent = '') {
  const pending = await keptCatalog(environment).pending().catch(() => []);
  return new Set(pending.filter(intent => goes(intent) && isUnder(parent, intent.path)).map(intent => intent.path));
}

/** Whether what the intent names was removed: it goes, and nothing of it is taken back into the catalog. */
const goes = intent => intent.op === 'remove' || intent.leaving === true;

const isUnder = (parent, path) => parent === '' || path.startsWith(`${parent}/`);

/**
 * Forget what was to go once no tab used it and no tab does (`removeOnceFree`):
 * its record goes now, so no opening finds it again; its bytes go when the
 * page idles (`collectKept`). What the page does as it starts, before it opens
 * a dataset. Never throws.
 *
 * @param {Object} [environment]
 */
export async function forgetLeft(environment = globalThis) {
  try {
    const catalog = keptCatalog(environment);
    const marked = (await catalog.pending()).filter(goes);
    if (marked.length === 0) return;
    const held = await heldLocks(environment?.navigator?.locks);
    await catalog.remove(marked.filter(intent => !held.has(intent.lock) && !held.has(intent.path)).map(intent => intent.path));
  } catch {
    // The idle collection settles them.
  }
}

/**
 * Forget the kept thing at `path`: its record goes now, so no opening finds
 * it again, and its bytes as soon as no tab uses them (now, or when a sweep
 * finds its intent unheld). Never throws.
 *
 * @param {Object} environment
 * @param {string} path
 */
export async function forgetKept(environment, path) {
  const catalog = keptCatalog(environment);
  try {
    await catalog.remove([path]);
    await whileUnheld(environment?.navigator?.locks, path, async () => {
      if (await removeEntryAt(environment, path)) await catalog.settled([path]);
    });
  } catch {
    // Its intent stays for the next sweep.
  }
}

/**
 * What making a record's bytes again costs per byte it frees, as an order
 * of magnitude: the power of ten of its milliseconds a mebibyte. A cost
 * not known is the dearest; a thing made in no time at all the cheapest.
 */
function costClass(record) {
  const ms = record.cost?.ms;
  if (!Number.isFinite(ms) || !(record.bytes > 0)) return Infinity;
  return ms > 0 ? Math.floor(log10(ms / (record.bytes / 2 ** 20))) : -Infinity;
}

/**
 * What the catalog holds: its records, its intents and who refers to
 * results. A browser with no room left may refuse even to open the catalog's
 * database (WebKit asks for room at each open): then what is found in the
 * storage itself, each whole thing a place can say the record of
 * (`KeptPlace.adopt`), but no result, since who refers to one is not known.
 */
async function whatIsKept(environment) {
  const catalog = keptCatalog(environment);
  try {
    const [records, pending, holders] = await Promise.all([catalog.list(), catalog.pending(), catalog.holders()]);
    return { records, pending, holders };
  } catch (error) {
    if (!isRefusedForRoom(error)) throw error;
  }
  const records = [];
  for (const { paths, adopt } of places.values()) {
    if (adopt === null) continue;
    for (const path of await paths(environment)) {
      const record = await adopt(environment, path);
      if (record !== null && record.byReference !== true) records.push(record);
    }
  }
  return { records, pending: [], holders: [] };
}

/**
 * Remove kept things nobody holds until they freed `deficit` bytes (what
 * their records say they take) or none is left to remove, in the module's
 * order, none ranked above `upTo` (what other code wrote, and what nothing
 * refers to, go whatever their rank; the app's own files rank as copies that
 * only spare later work). `forMade`: the room is for what a person made,
 * so nothing a person made goes for it; the paths of what went for it
 * already, which are passed over and added to. `dryRun`: nothing is removed; the
 * bytes it would free. Resolves to the bytes freed; 0 without storage or
 * Web Locks; never throws.
 *
 * @param {Object} [environment]
 * @param {number} [deficit]
 * @param {{upTo?: number, forMade?: Set<string>|null, dryRun?: boolean}} [options]
 * @returns {Promise<number>}
 */
export async function makeRoom(environment = globalThis, deficit = Infinity, { upTo = Infinity, forMade = null, dryRun = false } = {}) {
  if (!(deficit > 0)) return 0;
  const locks = environment?.navigator?.locks;
  if (typeof locks?.request !== 'function') return 0;
  try {
    const [{ records, holders }, held] = await Promise.all([whatIsKept(environment), heldLocks(locks)]);
    const referred = new Set(holders.flatMap(holder => holder.ids.map(id => `${holder.fileKey} ${id}`)));
    const candidates = [];
    for (const record of records) {
      if (!record.persist || forMade?.has(record.path)) continue;
      const stale = writtenByOtherCode(record);
      const named = referred.has(`${record.fileKey} ${record.id}`);
      if (!stale && (forMade !== null ? named || record.unlessReferred === true : named && record.unlessReferred === true)) continue;
      const unreferred = record.byReference === true && !named;
      if (!stale && !unreferred && record.rank > upTo) continue;
      candidates.push({ record, order: stale ? 0 : unreferred ? 1 : 2, cost: costClass(record) });
    }
    candidates.sort((a, b) => a.order - b.order || a.record.rank - b.record.rank || (a.cost === b.cost ? 0 : a.cost < b.cost ? -1 : 1)
      || a.record.used - b.record.used || (a.record.path < b.record.path ? -1 : 1));
    let freed = 0;
    const free = async within => {
      for (const { record } of within) {
        if (freed >= deficit) break;
        if (held.has(record.path)) continue;
        if (!dryRun && !await removeKept(environment, record.path)) continue;
        forMade?.add(record.path);
        freed += record.bytes;
      }
    };
    await free(candidates.filter(candidate => candidate.order < 2));
    if (freed < deficit && upTo >= OPTIONAL_COPY_RANK) freed += await (dryRun ? codeCacheBytes : removeCodeCaches)(environment);
    await free(candidates.filter(candidate => candidate.order === 2));
    return freed;
  } catch {
    return 0;
  }
}

/**
 * What a tab uses and goes on without, in the order it is asked for: a copy
 * being written, then the copies whole, each the last written first (of a
 * gene index in parts, its last part). With no network, no downloaded parts:
 * they cannot be downloaded again now. `given`: what went already.
 */
async function askedInTurn(environment, holders, given) {
  const kept = await whatIsKept(environment);
  const records = kept.records.filter(({ path }) => !given.has(path));
  const offline = !realmHosts.online();
  const lastFirst = (things, at) => things.sort((a, b) => at(b) - at(a));
  const asked = kept.pending.filter(intent => intent.gives === true && !given.has(intent.path) && holders.has(intent.path));
  return {
    copies: [
      ...lastFirst(asked.filter(intent => intent.op === 'write'), intent => intent.at),
      ...lastFirst(records.filter(record => record.gives === true && holders.has(record.path) && !(offline && record.kind === 'parts')), record => record.createdAt),
    ],
    spills: lastFirst(asked.filter(intent => intent.op === 'tab'), intent => intent.at),
  };
}

/**
 * Ask for one of `things` after the other, and remove each that is let go, until `deficit` bytes are; the bytes that
 * were. One still being written has no size yet, and is enough. A holder that answered nothing is asked for nothing more.
 */
async function askFor(environment, things, deficit, holders, given) {
  const catalog = keptCatalog(environment);
  const silent = new Set();
  let freed = 0;
  for (const { path, bytes = deficit } of things) {
    if (freed >= deficit) break;
    const holding = holders.get(path);
    if (holding.some(holder => silent.has(holder))) continue;
    if (await whileGiven(environment, path, () => removeBytes(environment, catalog, path)).catch(() => false)) {
      given.add(path);
      freed += bytes;
      continue;
    }
    for (const holder of holding) silent.add(holder);
  }
  return freed;
}

/**
 * What can be worked out again gives way to what a person made (the module's note): `deficit` bytes of the first kind
 * that has any, or all it has. What went is added to `given`; resolves to its bytes, 0 when nothing is left to go.
 */
async function giveWay(environment, deficit, given) {
  const spares = await makeRoom(environment, deficit, { upTo: OPTIONAL_COPY_RANK, forMade: given });
  if (spares > 0) return spares;
  try {
    const holders = await lockHolders(environment?.navigator?.locks);
    const { copies, spills } = await askedInTurn(environment, holders, given);
    return await askFor(environment, copies, deficit, holders, given)
      || await makeRoom(environment, deficit, { forMade: given })
      || await askFor(environment, spills, deficit, holders, given);
  } catch {
    return 0;
  }
}

/** Whether an error is the browser's refusal of a write for room. */
export function isRefusedForRoom(error) {
  return error?.name === 'QuotaExceededError' || error?.inner?.name === 'QuotaExceededError';
}

/**
 * Write what a person made (`write`), which comes before everything that can
 * be worked out again: the module's note. Reading it needs room too where
 * its database is not open yet. Rejects as `write` does, for room only once
 * nothing is left to go; made again, `write` begins from the start.
 *
 * @template T
 * @param {() => Promise<T>} write
 * @param {Object} [environment]
 * @returns {Promise<T>}
 */
export async function writeMade(write, environment = globalThis) {
  /** What went for it, by path, each once: a catalog with no room to note a removal still lists the thing. @type {Set<string>} */
  const given = new Set();
  let freed = 0;
  try {
    for (;;) {
      try {
        return await write();
      } catch (error) {
        const more = isRefusedForRoom(error) ? await giveWay(environment, Math.max(1, freed), given) : 0;
        if (more === 0) throw error;
        freed += more;
      }
    }
  } finally {
    if (given.size > 0) await forgetGone(environment, [...given]);
  }
}

/**
 * Write what can be worked out again (`write`: a computed result, what a
 * run keeps aside). Refused for room, it is written once more after `bytes`
 * were made of what nobody holds (`makeRoom`, in full order); refused
 * again, that is the answer, and its caller goes on without a copy in the
 * storage. Any other failure rejects as `write` does; made again, `write`
 * begins from the start.
 *
 * @template T
 * @param {() => T|Promise<T>} write
 * @param {number} bytes - What it takes
 * @param {Object} [environment]
 * @returns {Promise<{written: true, value: T}|{written: false, refusal: unknown}>}
 */
export async function writeWithRoom(write, bytes, environment = globalThis) {
  try {
    return { written: true, value: await write() };
  } catch (error) {
    if (!isRefusedForRoom(error)) throw error;
  }
  await makeRoom(environment, Math.max(1, bytes));
  try {
    return { written: true, value: await write() };
  } catch (refusal) {
    if (!isRefusedForRoom(refusal)) throw refusal;
    return { written: false, refusal };
  }
}

/** Forget the records of things removed while the catalog may have had no room to; what it still refuses, `reconcileNames` forgets. */
async function forgetGone(environment, paths) {
  try {
    const catalog = keptCatalog(environment);
    await catalog.remove(paths);
    await catalog.settled(paths);
  } catch {
    // Listed until the names are compared.
  }
}

/**
 * The file of whose kept things this browser holds the most, as the Stored
 * dialog lists them (everything kept of one file together): what to remove
 * by hand once nothing more goes by itself. Null when nothing is kept, or
 * the browser cannot say.
 *
 * @param {Object} [environment]
 * @returns {Promise<{name: string|null, bytes: number}|null>}
 */
export async function largestKept(environment = globalThis) {
  try {
    /** @type {Map<string, {name: string|null, bytes: number}>} */
    const files = new Map();
    const { records } = await whatIsKept(environment);
    // A thing removed while the catalog had no room to note it is still listed: only what the storage holds counts.
    const there = new Set((await Promise.all([...places.values()].filter(({ adopt }) => adopt !== null).map(({ paths }) => paths(environment)))).flat());
    for (const { file, about, bytes } of records.filter(({ path }) => placeOf(path)?.adopt == null || there.has(path))) {
      const known = files.get(file) ?? { name: null, bytes: 0 };
      files.set(file, { name: known.name ?? about?.name ?? null, bytes: known.bytes + bytes });
    }
    return [...files.values()].sort((a, b) => b.bytes - a.bytes)[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Room for a write the browser's estimate says does not fit: only copies
 * that spare later work go for an estimate (the module's note). The bytes
 * freed.
 *
 * @param {Object} environment
 * @param {number} deficit
 * @param {{upTo?: number}} [options]
 * @returns {Promise<number>}
 */
export function makeRoomByEstimate(environment, deficit, { upTo = Infinity } = {}) {
  return makeRoom(environment, deficit, { upTo: Math.min(upTo, OPTIONAL_COPY_RANK) });
}

/**
 * The bytes `makeRoomByEstimate` would free for `deficit` now, without
 * removing anything: what a plan of work, made from the browser's estimate,
 * may count as free.
 *
 * @param {Object} [environment]
 * @param {number} [deficit]
 * @returns {Promise<number>}
 */
export function roomToMake(environment = globalThis, deficit = Infinity) {
  return makeRoom(environment, Math.max(1, deficit), { upTo: OPTIONAL_COPY_RANK, dryRun: true });
}

/**
 * Finish what closed tabs left: every intent whose lock nobody holds. A
 * write whose place says its bytes are whole and this code's is adopted
 * (its record written); any other write, a removal not finished and a
 * thing that went with its tab are removed. One read of the intents and one
 * question of the locks when nothing was left; beyond that, work for what
 * was left only. Resolves to how many intents it settled. Never throws.
 *
 * @param {Object} [environment]
 * @param {{parent?: string|null, locks?: LockManager, remove?: (environment: Object, path: string) => Promise<boolean>}} [options] -
 *   `parent`: only the removals of this place, whose things `remove` removes (as the place says, by default)
 * @returns {Promise<number>}
 */
export async function sweepPending(environment = globalThis, { parent = null, locks = environment?.navigator?.locks, remove = removeAt } = {}) {
  let settled = 0;
  try {
    const catalog = keptCatalog(environment);
    if (typeof locks?.request !== 'function') return 0;
    const pending = (await catalog.pending()).filter(intent => parent === null || (goes(intent) && isUnder(parent, intent.path)));
    if (pending.length === 0) return 0;
    const held = await heldLocks(locks);
    for (const intent of pending) {
      if (held.has(intent.lock) || held.has(intent.path)) continue;
      const finish = async () => {
        const record = intent.op === 'write' && !goes(intent) ? await placeOf(intent.path)?.adopt?.(environment, intent.path) ?? null : null;
        if (record !== null) await catalog.complete(record);
        else await removeBytes(environment, catalog, intent.path, remove);
        settled++;
      };
      // Under the lock the intent names and, when that is another (a tab's own), the thing's too.
      await whileUnheld(locks, intent.lock, () => (intent.lock === intent.path ? finish() : whileUnheld(locks, intent.path, finish)));
    }
  } catch {
    // What could not be settled now stays an intent for the next sweep.
  }
  return settled;
}

/**
 * Compare the names in the storage with the catalog: a thing no record and
 * no intent names is adopted when its place says it is whole and this
 * code's (`adopt` false: never), else removed; a record whose bytes are
 * gone goes. Names only, of the registered places; nothing a tab holds is
 * touched, nor what is written while they are compared. Never throws.
 *
 * @param {Object} [environment]
 * @param {{adopt?: boolean, now?: number}} [options]
 */
export async function reconcileNames(environment = globalThis, { adopt = true, now = Date.now() } = {}) {
  try {
    const catalog = keptCatalog(environment);
    const locks = environment?.navigator?.locks;
    if (typeof locks?.request !== 'function' || (await storageRoot(environment)) === null) return;
    const known = await catalog.knownPaths();
    for (const [parent, place] of places) {
      const there = new Set(await place.paths(environment));
      for (const path of there) {
        if (known.has(path)) continue;
        await whileUnheld(locks, path, async () => {
          // Recorded since `known` was read (a result finished and let go, a person's own list): the catalog knows it.
          if (await catalog.byPath(path) !== null) return;
          const record = adopt ? await place.adopt?.(environment, path) ?? null : null;
          if (record !== null) await catalog.complete(record);
          else await removeBytes(environment, catalog, path);
        });
      }
      for (const [path, recorded] of known) {
        // An intent alone says nothing of bytes: what it began may be whole by now, and what was left is `sweepPending`'s.
        if (!recorded || !path.startsWith(`${parent}/`) || there.has(path)) continue;
        await whileUnheld(locks, path, () => removeBytes(environment, catalog, path));
      }
    }
    await catalog.setMeta('reconciledAt', now);
  } catch {
    // Storage that cannot be listed now is compared another day.
  }
}

/**
 * Remove what a holder let go (`catalog.setRefs` and `dropHolder` answer
 * it: results of one file no holder refers to any more), where it is kept
 * by reference and no tab holds it. Never throws.
 *
 * @param {Object} environment
 * @param {{fileKey: string, address?: string|null, ids: Iterable<string>}|null} letGo
 */
export async function removeUnreferred(environment, letGo) {
  const wanted = new Set(letGo?.ids ?? []);
  if (wanted.size === 0) return;
  try {
    for (const record of await keptCatalog(environment).ofFile(letGo)) {
      if (record.byReference === true && wanted.has(record.id)) await removeKept(environment, record.path);
    }
  } catch {
    // Left for the idle collection.
  }
}

/**
 * What the page does about kept data when nothing waits for it (after its
 * first view): the module's note. Never throws.
 *
 * @param {Object} [environment]
 * @param {{now?: number}} [options]
 */
export async function collectKept(environment = globalThis, { now = Date.now() } = {}) {
  try {
    const catalog = keptCatalog(environment);
    if (!(await catalog.lasts())) return;
    await sweepPending(environment);
    const locks = environment?.navigator?.locks;
    if (typeof locks?.request !== 'function') return;
    const [holders, held] = await Promise.all([catalog.holders(), heldLocks(locks)]);
    for (const holder of holders) {
      if (holder.lock === null || held.has(holder.lock)) continue;
      await catalog.dropHolder(holder.id);
    }
    // What other code wrote and what nothing refers to: `makeRoom`'s first two classes, whatever they take.
    await makeRoom(environment, Infinity, { upTo: -1 });
    const reconciledAt = Number(await catalog.meta('reconciledAt')) || 0;
    if (now - reconciledAt >= RECONCILE_EVERY_MS) await reconcileNames(environment, { now });
  } catch {
    // Another idle moment collects.
  }
}
