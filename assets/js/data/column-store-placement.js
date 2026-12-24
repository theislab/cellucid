/**
 * @fileoverview Where the AnnData reader worker keeps a gene-column index:
 * the memory budget it may use (a residency policy, never a limit on what
 * can be opened) and the disk it spills to (the origin-private file system,
 * through synchronous access handles, available in dedicated workers).
 *
 * Each index owns one OPFS directory under `cellucid-column-index/`, held by
 * a Web Lock for as long as the reader lives, and named by an intent in the
 * catalog of kept data (`kept/catalog.js`, op `tab`: it goes with its tab).
 * A directory whose lock nobody holds belongs to a closed or crashed tab and
 * is removed when a page idles (`kept/room.js` `sweepPending`), so a
 * crashed tab's spill never lingers on disk.
 *
 * An index on disk gives way to what a person made (`kept/room.js`
 * `writeMade`), last of all that can be worked out again: asked for, its
 * directory goes, and the reader places no other on disk from then on. Its
 * genes are then read from an index in memory, where the browser grants one,
 * or by a scan of the matrix.
 *
 * @module data/column-store-placement
 */

import { createColumnStoreFactory } from './sparse-column-index.js';
import { residencyBudgetBytes } from './memory-budget.js';
import { keptCatalog } from './kept/catalog.js';
import { holdLock, onAskedFor, removeEntryAt } from './kept/locks.js';
import { makeRoomByEstimate, registerKeptPlace, roomToMake } from './kept/room.js';
import { openSyncAccess } from '../formats/io/sync-access.js';
import { askStorage } from '../utils/storage-wait.js';

const INDEX_DIRECTORY = 'cellucid-column-index';
/**
 * The memory one column index may hold before it spills to disk: the
 * `columnIndex` residency budget (a share of the reported device memory).
 *
 * @param {Object} [environment]
 * @returns {number}
 */
export function columnIndexMemoryBudget(environment = globalThis) {
  return residencyBudgetBytes('columnIndex', environment);
}

/** The path of an index's directory from the storage's root: its intent's name, and its lock's. */
const pathOf = directory => `${INDEX_DIRECTORY}/${directory}`;

// A spill is never kept past its reader: one the catalog does not know (its
// intent was lost) is removed, never adopted.
registerKeptPlace(INDEX_DIRECTORY, {
  async paths(environment) {
    const found = [];
    try {
      const parent = await (await environment.navigator.storage.getDirectory()).getDirectoryHandle(INDEX_DIRECTORY);
      for await (const [name] of parent.entries()) found.push(pathOf(name));
    } catch {
      // No index was ever spilled from this origin.
    }
    return found;
  },
  stale: () => false,
  adopt: null,
});

/**
 * Open synchronous access handles for one new index, or null when this
 * context has no usable OPFS.
 *
 * With the handles by name comes `release()`, called once every handle is
 * closed (a file with an open access handle cannot be removed): it removes
 * the index's directory, settles its intent and lets its lock go, and
 * resolves once all three are done, to true; to false when the storage or
 * the catalog refused, and the intent then stays for the sweep, the same
 * recovery as a crashed tab's. It never rejects, so a reader that ends
 * need not wait for it. And `whenAsked(give)`: what the index does when the
 * directory is asked for (`kept/locks.js` `onAskedFor`): closes its handles
 * and calls `release`.
 *
 * @param {string[]} names
 * @param {Object} [environment]
 * @returns {Promise<Object|null>}
 */
export async function openIndexFiles(names, environment = globalThis) {
  const storage = environment?.navigator?.storage;
  if (typeof storage?.getDirectory !== 'function') return null;
  const catalog = keptCatalog(environment);
  const directory = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const path = pathOf(directory);
  let releaseLock = null;
  let hearNoMore = () => {};
  /** Remove the directory and settle its intent (gone already counts as removed), then let the lock go. */
  const letGo = async () => {
    try {
      if (!(await removeEntryAt(environment, path))) return false;
      await catalog.settled([path]);
      return true;
    } catch {
      // The catalog refused: the intent stays, and the sweep finds the directory gone and settles it.
      return false;
    } finally {
      hearNoMore();
      await releaseLock();
    }
  };
  const handles = {};
  /** What failed to open: the handles opened so far closed first, then let go (null: the index stays in memory). */
  const refuse = async () => {
    for (const handle of Object.values(handles)) handle.close();
    if (releaseLock !== null) await letGo();
    return null;
  };
  try {
    // Without a catalog that lasts nothing would name the spill to whoever sweeps after a crash: it stays in memory.
    if (!(await catalog.lasts())) return null;
    const root = await storage.getDirectory();
    const parent = await root.getDirectoryHandle(INDEX_DIRECTORY, { create: true });
    // Refused, it rejects, and the index stays in memory (null).
    releaseLock = await holdLock(environment.navigator.locks, path);
    await catalog.begin({ path, op: 'tab', gives: true });
    const folder = await parent.getDirectoryHandle(directory, { create: true });
    for (const name of names) {
      const file = await folder.getFileHandle(name, { create: true });
      if (typeof file.createSyncAccessHandle !== 'function') return await refuse();
      handles[name] = await openSyncAccess(file);
    }
    return { ...handles, release: letGo, whenAsked: give => { hearNoMore = onAskedFor(environment, path, give); } };
  } catch {
    return await refuse();
  }
}

/**
 * The bytes this origin may still store (`navigator.storage.estimate()`:
 * its quota less its usage), or null when the browser does not say. Given
 * `needed`, the bytes of a gene index about to be built (live work, which
 * comes before every copy kept only to spare later work): when they do not
 * fit, the copies that only spare later work and that no open tab holds
 * count as free (gene index runs, downloaded parts; an estimate never
 * costs a converted store or a download: `kept/room.js`), and with
 * `makeRoom` they are removed for it (the index is being placed; a plan
 * asked ahead removes nothing).
 *
 * @param {Object} [environment]
 * @param {number} [needed]
 * @param {{makeRoom?: boolean}} [options]
 * @returns {Promise<number|null>}
 */
export async function diskFreeBytes(environment = globalThis, needed = 0, { makeRoom = false } = {}) {
  const storage = environment?.navigator?.storage;
  if (typeof storage?.estimate !== 'function') return null;
  const { quota, usage } = await storage.estimate();
  if (!Number.isFinite(quota) || !Number.isFinite(usage)) return null;
  const free = Math.max(0, quota - usage);
  if (!(needed > free)) return free;
  return free + await (makeRoom ? makeRoomByEstimate(environment, needed - free) : roomToMake(environment, needed - free));
}

/**
 * The store factory the reader worker's indexes use. A gene waits for its
 * index: where the storage gives no answer in time (`utils/storage-wait.js`)
 * the index is placed in memory, and files opened later are let go. Once
 * one of its indexes on disk was asked for, no storage is left to the others.
 *
 * @param {Object} [environment]
 * @returns {Object}
 */
export function createWorkerColumnStoreFactory(environment = globalThis) {
  let asked = false;
  /** Files whose index gives them up, and no other index on disk after it. */
  const answering = files => files && {
    ...files,
    whenAsked: give => files.whenAsked(() => {
      asked = true;
      return give();
    }),
  };
  return createColumnStoreFactory({
    memoryBudgetBytes: columnIndexMemoryBudget(environment),
    openDiskFiles: async names => (asked ? null : answering(await askStorage(environment, () => openIndexFiles(names, environment), null, late => {
      if (late === null) return;
      for (const name of names) late[name].close();
      return late.release();
    }))),
    diskFreeBytes: async (needed, options) => (asked ? 0 : askStorage(environment, () => diskFreeBytes(environment, needed, options), null)),
  });
}
