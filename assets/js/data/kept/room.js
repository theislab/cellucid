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
 *
 * **Making room** (`makeRoom`). Candidates are the catalog's records no tab
 * holds (one `navigator.locks.query()`), in this order: those stamped by
 * other code (never read again); those kept by reference that no holder
 * refers to; rank 0 (copies that only spare later work) before rank 1;
 * within a rank the cheapest to make again per byte first, then the least
 * recently used. What making a thing again costs per byte is compared by
 * its order of magnitude (`costClass`: seconds a gigabyte against minutes
 * a gigabyte, a cost not known the dearest), so that between two things
 * about as dear to make again the one not opened for longer goes, and a
 * few milliseconds of difference between two passes decide nothing.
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
import { heldLocks, removeEntryAt, storageRoot, whileUnheld } from './locks.js';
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

/** Remove the bytes at `path` and settle their intent; whoever calls it has settled that nobody uses them. */
async function removeBytes(environment, catalog, path) {
  await catalog.remove([path]);
  if (await removeEntryAt(environment, path)) await catalog.settled([path]);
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
 * Remove kept things nobody holds until they freed `deficit` bytes (what
 * their records say they take) or none is left to remove, in the module's
 * order, none ranked above `upTo` (what other code wrote, and what nothing
 * refers to, go whatever their rank). `dryRun`: nothing is removed; the
 * bytes it would free. Resolves to the bytes freed; 0 without storage or
 * Web Locks; never throws.
 *
 * @param {Object} [environment]
 * @param {number} [deficit]
 * @param {{upTo?: number, dryRun?: boolean}} [options]
 * @returns {Promise<number>}
 */
export async function makeRoom(environment = globalThis, deficit = Infinity, { upTo = Infinity, dryRun = false } = {}) {
  if (!(deficit > 0)) return 0;
  const locks = environment?.navigator?.locks;
  if (typeof locks?.request !== 'function') return 0;
  try {
    const catalog = keptCatalog(environment);
    const [records, holders, held] = await Promise.all([catalog.list(), catalog.holders(), heldLocks(locks)]);
    const referred = new Set(holders.flatMap(holder => holder.ids.map(id => `${holder.fileKey} ${id}`)));
    const candidates = [];
    for (const record of records) {
      if (!record.persist) continue;
      const stale = writtenByOtherCode(record);
      const unreferred = record.byReference === true && !referred.has(`${record.fileKey} ${record.id}`);
      if (!stale && !unreferred && record.rank > upTo) continue;
      candidates.push({ record, order: stale ? 0 : unreferred ? 1 : 2, cost: costClass(record) });
    }
    candidates.sort((a, b) => a.order - b.order || a.record.rank - b.record.rank || (a.cost === b.cost ? 0 : a.cost < b.cost ? -1 : 1)
      || a.record.used - b.record.used || (a.record.path < b.record.path ? -1 : 1));
    let freed = 0;
    for (const { record } of candidates) {
      if (freed >= deficit) break;
      if (held.has(record.path)) continue;
      if (dryRun || await removeKept(environment, record.path)) freed += record.bytes;
    }
    return freed;
  } catch {
    return 0;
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
 * @returns {Promise<number>}
 */
export async function sweepPending(environment = globalThis) {
  let settled = 0;
  try {
    const catalog = keptCatalog(environment);
    const locks = environment?.navigator?.locks;
    if (typeof locks?.request !== 'function') return 0;
    const pending = await catalog.pending();
    if (pending.length === 0) return 0;
    const held = await heldLocks(locks);
    for (const intent of pending) {
      if (held.has(intent.lock) || held.has(intent.path)) continue;
      const finish = async () => {
        const record = intent.op === 'write' ? await placeOf(intent.path)?.adopt?.(environment, intent.path) ?? null : null;
        if (record !== null) await catalog.complete(record);
        else await removeBytes(environment, catalog, intent.path);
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
 * touched. Never throws.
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
          const record = adopt ? await place.adopt?.(environment, path) ?? null : null;
          if (record !== null) await catalog.complete(record);
          else await removeBytes(environment, catalog, path);
        });
      }
      for (const path of known) {
        if (!path.startsWith(`${parent}/`) || there.has(path)) continue;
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
