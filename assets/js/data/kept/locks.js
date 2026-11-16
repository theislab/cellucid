/**
 * The Web Locks of what is kept in this browser, and the one removal of a
 * kept thing.
 *
 * A kept thing is a directory or a file of the origin-private file system,
 * named by its **path** from the storage's root (`cellucid-transcoded/<directory>`),
 * which is also the name of the lock whoever uses it holds, shared
 * (`holdShared`): a reader worker while it writes and reads it, a page for
 * as long as its tab shows it. A tab itself holds one lock for its life
 * (`tabLock`). Two locks go with one path:
 *
 * - the path itself: who uses it. **Whoever reads a file of a kept thing
 *   holds it, for as long as the read lasts**, and a removal asks for it
 *   only if it is free (`whileUnheld`), so nothing is removed under a read:
 *   WebKit logs a read of a file removed after the read began as a failed
 *   load, whatever the caller does with the error (measured:
 *   23_decisions_partial_reading.md; the browser test is
 *   `kept-parts.spec.mjs`). No question about every kept thing reads a
 *   file of one (the catalog answers it), so no reader is without a hold;
 * - `<path>#writing` (`writingLock`): held exclusive by the one writer of a
 *   thing written as it grows (a journal), for as long as it writes.
 *
 * Who holds what is asked of the browser once, for every lock
 * (`heldLocks`, `navigator.locks.query()`), where a question about every
 * kept thing would otherwise ask for a lock a thing.
 *
 * @module data/kept/locks
 */

/**
 * Hold a Web Lock until the returned `release()` is called: resolves once it
 * is granted, and rejects with the browser's reason when the request is
 * refused (a document that is not fully active, a context denied storage),
 * so the caller keeps its data in memory instead of waiting forever. Where
 * there are no Web Locks, nothing is held. `release()` answers a promise
 * that settles once the browser has let the lock go (a lock is free some
 * tasks after its holder says so): whoever removes what it held next waits
 * for it.
 *
 * @param {LockManager|undefined} locks
 * @param {string} name
 * @param {LockOptions} [options]
 * @returns {Promise<() => Promise<void>>}
 */
export function holdLock(locks, name, options = {}) {
  if (typeof locks?.request !== 'function') return Promise.resolve(() => Promise.resolve());
  return new Promise((granted, refused) => {
    let letGo = () => {};
    /** @type {Promise<void>} */
    const gone = new Promise(resolve => {
      letGo = resolve;
    });
    locks.request(name, options, () => new Promise(release => granted(() => {
      release(undefined);
      return gone;
    }))).then(letGo, error => {
      refused(error);
      letGo();
    });
  });
}

/** Hold the lock of whoever uses the kept thing at `path`, shared, until `release()` is called (`holdLock`). */
export function holdShared(locks, path) {
  return holdLock(locks, path, { mode: 'shared' });
}

/**
 * The lock a tab holds for as long as it lives (`holdTab`): what refers to
 * kept things on a tab's behalf (a holder of results, a thing kept for the
 * tab only) names it, and whoever finds it free knows the tab is gone.
 */
export const tabLock = tab => `cellucid-tab/${tab}`;

/** The tabs of this realm that hold their lock, each with the promise of it. */
const tabsHeld = new Map();

/**
 * Hold `tab`'s lock (`tabLock`) for the life of this realm; resolves once
 * it is held. Asked any number of times, held once. Rejects when the
 * browser refuses the lock (`holdLock`).
 *
 * @param {string} tab
 * @param {Object} [environment]
 * @returns {Promise<void>}
 */
export function holdTab(tab, environment = globalThis) {
  let held = tabsHeld.get(tab);
  if (held === undefined) {
    held = holdLock(environment?.navigator?.locks, tabLock(tab), { mode: 'shared' }).then(() => {});
    tabsHeld.set(tab, held);
    held.catch(() => tabsHeld.delete(tab));
  }
  return held;
}

/** The lock the one writer of the kept thing at `path` holds while it writes. */
export const writingLock = path => `${path}#writing`;

/**
 * Run `remove` only if nobody holds the lock `name` (ifAvailable grants it
 * only then); true when it ran.
 *
 * @param {LockManager|undefined} locks
 * @param {string} name
 * @param {() => unknown} remove
 * @returns {Promise<boolean>}
 */
export async function whileUnheld(locks, name, remove) {
  if (typeof locks?.request !== 'function') return false;
  let ran = false;
  await locks.request(name, { ifAvailable: true }, async lock => {
    if (lock === null) return;
    ran = true;
    await remove();
  });
  return ran;
}

/** Whether anybody holds the lock `name`, asked of that lock alone: granted to this request, nobody does. */
export async function isHeld(locks, name) {
  if (typeof locks?.request !== 'function') return false;
  let held = false;
  await locks.request(name, { ifAvailable: true }, async lock => {
    held = lock === null;
  });
  return held;
}

/**
 * How many holders each held lock of this site has, by name, in every tab
 * and worker: one question of the browser, whatever the number of locks.
 * Empty where there are no Web Locks (nothing is held).
 *
 * @param {LockManager|undefined} locks
 * @returns {Promise<Map<string, number>>}
 */
export async function heldLocks(locks) {
  const holders = new Map();
  if (typeof locks?.query !== 'function') return holders;
  const { held = [] } = await locks.query();
  for (const { name } of held) holders.set(name, (holders.get(name) ?? 0) + 1);
  return holders;
}

/** The kept things a worker of this page holds, by path, each as many times as it was noted. */
const heldHere = new Map();

/**
 * A worker of this page holds the kept thing at `path` (a reader's computed
 * result): the page, which lists what is kept, says "this tab" of it and
 * not "another". Returns what takes the note back.
 *
 * @param {string} path
 * @returns {() => void}
 */
export function noteHeldHere(path) {
  heldHere.set(path, (heldHere.get(path) ?? 0) + 1);
  let noted = true;
  return () => {
    if (!noted) return;
    noted = false;
    const count = heldHere.get(path) ?? 0;
    if (count <= 1) heldHere.delete(path);
    else heldHere.set(path, count - 1);
  };
}

/** Whether a worker of this page holds the kept thing at `path` (`noteHeldHere`). */
export const isHeldHere = path => heldHere.has(path);

/** The storage's root directory, or null where this context has none. */
export async function storageRoot(environment) {
  const storage = environment?.navigator?.storage;
  if (typeof storage?.getDirectory !== 'function') return null;
  try {
    return await storage.getDirectory();
  } catch {
    return null;
  }
}

/** The directory holding the entry at `path`, and the entry's name; null when a directory on the way is not there. */
async function parentOf(root, path) {
  const parts = path.split('/');
  let folder = root;
  try {
    for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part);
  } catch {
    return null;
  }
  return { folder, name: parts.at(-1) };
}

/**
 * Remove what the storage holds at `path` (a directory with everything in
 * it, or a file). Whoever calls it has settled that nobody uses it (it
 * holds the path's lock alone, or nobody else has found the thing yet). True when nothing is there any more (removed
 * now, or gone already); false when the storage refused.
 *
 * @param {Object} environment
 * @param {string} path
 * @returns {Promise<boolean>}
 */
export async function removeEntryAt(environment, path) {
  const root = await storageRoot(environment);
  if (root === null) return true;
  const at = await parentOf(root, path);
  if (at === null) return true;
  try {
    await at.folder.removeEntry(at.name, { recursive: true });
    return true;
  } catch (error) {
    return error?.name === 'NotFoundError';
  }
}
