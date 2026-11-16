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
 * @module data/column-store-placement
 */

import { createColumnStoreFactory } from './sparse-column-index.js';
import { residencyBudgetBytes } from './memory-budget.js';
import { keptCatalog } from './kept/catalog.js';
import { holdLock } from './kept/locks.js';
import { makeRoomByEstimate, registerKeptPlace, roomToMake } from './kept/room.js';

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
 * @param {string[]} names
 * @param {Object} [environment]
 * @returns {Promise<Object|null>}
 */
export async function openIndexFiles(names, environment = globalThis) {
  const storage = environment?.navigator?.storage;
  const locks = environment?.navigator?.locks;
  if (typeof storage?.getDirectory !== 'function') return null;
  const catalog = keptCatalog(environment);
  let releaseLock = () => {};
  try {
    // Without a catalog that lasts nothing would name the spill to whoever sweeps after a crash: it stays in memory.
    if (!(await catalog.lasts())) return null;
    const root = await storage.getDirectory();
    const parent = await root.getDirectoryHandle(INDEX_DIRECTORY, { create: true });
    const directory = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    // Refused, it rejects, and the index stays in memory (null).
    releaseLock = await holdLock(locks, pathOf(directory));
    await catalog.begin({ path: pathOf(directory), op: 'tab' });
    const folder = await parent.getDirectoryHandle(directory, { create: true });
    const handles = {};
    for (const name of names) {
      const file = await folder.getFileHandle(name, { create: true });
      if (typeof file.createSyncAccessHandle !== 'function') {
        releaseLock();
        return null;
      }
      handles[name] = await file.createSyncAccessHandle();
    }
    handles.release = () => {
      parent.removeEntry(directory, { recursive: true })
        .then(() => catalog.settled([pathOf(directory)]))
        .catch(() => {})
        .finally(() => releaseLock());
    };
    return handles;
  } catch {
    // What was made of the directory is swept once its lock goes.
    releaseLock();
    return null;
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
 * The store factory the reader worker's indexes use.
 *
 * @returns {Object}
 */
export function createWorkerColumnStoreFactory() {
  return createColumnStoreFactory({
    memoryBudgetBytes: columnIndexMemoryBudget(),
    openDiskFiles: names => openIndexFiles(names),
    diskFreeBytes: (needed, options) => diskFreeBytes(globalThis, needed, options),
  });
}
