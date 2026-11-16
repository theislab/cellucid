/**
 * A storage (`opfs-on-disk.mjs`) that counts what is asked of it: every
 * call of its file system by name (`getDirectoryHandle`, `getFileHandle`,
 * `getFile`, `entries`, `removeEntry`, ...), every request of its IndexedDB
 * by kind with its transactions, and every question of its locks. What a
 * test of how a walk's cost grows compares between a storage that keeps
 * little and one that keeps much.
 */

const DIRECTORY_CALLS = ['getDirectoryHandle', 'getFileHandle', 'removeEntry'];
const FILE_CALLS = ['getFile', 'createSyncAccessHandle', 'createWritable'];

/**
 * @param {{environment: Object}} disk - `opfsOnDisk()`'s
 * @returns {{environment: Object, during: <T>(work: () => Promise<T>) => Promise<{result: T, calls: Object}>}}
 *   `during(work)`: what `work` asked of the storage: `{files, database, locks}`, each a count by name
 */
export function countingStorage(disk) {
  const files = {};
  const locks = {};
  const note = (tally, name) => {
    tally[name] = (tally[name] ?? 0) + 1;
  };
  const file = handle => {
    const counted = { ...handle };
    for (const name of FILE_CALLS) {
      if (typeof handle[name] === 'function') counted[name] = (...args) => (note(files, name), handle[name](...args));
    }
    return counted;
  };
  const directory = handle => ({
    ...handle,
    getDirectoryHandle: async (...args) => (note(files, 'getDirectoryHandle'), directory(await handle.getDirectoryHandle(...args))),
    getFileHandle: async (...args) => (note(files, 'getFileHandle'), file(await handle.getFileHandle(...args))),
    removeEntry: (...args) => (note(files, 'removeEntry'), handle.removeEntry(...args)),
    // One listing, however many names it yields: names cost nothing a file read costs.
    async *entries() {
      note(files, 'entries');
      for await (const [name, child] of handle.entries()) yield [name, child.kind === 'directory' ? directory(child) : file(child)];
    },
  });
  const base = disk.environment;
  const environment = {
    ...base,
    navigator: {
      storage: {
        ...base.navigator.storage,
        getDirectory: async () => (note(files, 'getDirectory'), directory(await base.navigator.storage.getDirectory())),
        estimate: () => (note(files, 'estimate'), base.navigator.storage.estimate()),
      },
      locks: {
        request: (...args) => (note(locks, 'request'), base.navigator.locks.request(...args)),
        query: () => (note(locks, 'query'), base.navigator.locks.query()),
      },
    },
  };
  const stats = base.indexedDB.stats;
  return {
    environment,
    async during(work) {
      for (const tally of [files, locks]) for (const name of Object.keys(tally)) delete tally[name];
      const before = { transactions: stats.transactions, ...stats.requests };
      const result = await work();
      const database = { transactions: stats.transactions - before.transactions };
      for (const [kind, count] of Object.entries(stats.requests)) {
        if (count - (before[kind] ?? 0) > 0) database[kind] = count - (before[kind] ?? 0);
      }
      return { result, calls: { files: { ...files }, database, locks: { ...locks } } };
    },
  };
}
